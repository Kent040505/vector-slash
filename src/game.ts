// src/game.ts
import { SynthAudioEngine } from './core/audio';
import { PointerInputController } from './core/input';
import { DualClockLoop } from './core/loop';
import {
  SeededRNG,
  getTodayUtcDateString,
  hashStringToSeed,
} from './core/rng';
import {
  type PlayerRecords,
  loadRecords,
  saveRunResult,
} from './core/storage';
import {
  type EnemyEntity,
  isBlockedByAegisShield,
  renderEnemies,
  renderSpawnTelegraphs,
  resetEntityIds,
  spawnSplitterChildren,
  updateEnemies,
} from './entities/enemies';
import {
  type ArenaBounds,
  type Vec2,
  advanceUntilWall,
  intersectSegmentCircle,
} from './physics/collision';
import {
  type AimPreview,
  type TargetCircle,
  computeAimPreview,
} from './physics/raycast';
import { GlowSpriteCache, type SpriteKey } from './render/sprites';
import { WaveDirector } from './systems/director';
import {
  type PlayerBuildStats,
  UPGRADE_POOL,
  type UpgradeDef,
  computeBuildStats,
  rollUpgradeChoices,
} from './systems/upgrades';

type PlayerState =
  | 'TITLE'
  | 'IDLE'
  | 'AIMING'
  | 'DASHING'
  | 'RECOVERING'
  | 'DRAFTING'
  | 'PAUSED'
  | 'DEAD';

interface SlashTrailPoint {
  x: number;
  y: number;
  alpha: number;
}

interface ThermalNode {
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

interface ShockwaveRing {
  x: number;
  y: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  sprite: SpriteKey;
}

interface FloatingText {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  glowColor: string;
  baseSize: number;
  life: number;
  maxLife: number;
}

const LOGICAL_SIZE = 900;
const ARENA_MARGIN = 36;
const PLAYER_HURT_RADIUS = 16;
const GLIDE_INITIAL_SPEED = 360;
const BUFFER_WINDOW_SEC = 0.16;
const AIM_SMOOTHING_RATE = 32;
const MAGNETISM_PADDING_PX = 8;
const SLINGSHOT_DEADZONE_PX = 16;

export class VectorSlashGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bounds: ArenaBounds = {
    minX: ARENA_MARGIN + PLAYER_HURT_RADIUS,
    minY: ARENA_MARGIN + PLAYER_HURT_RADIUS,
    maxX: LOGICAL_SIZE - ARENA_MARGIN - PLAYER_HURT_RADIUS,
    maxY: LOGICAL_SIZE - ARENA_MARGIN - PLAYER_HURT_RADIUS,
  };

  private readonly loop: DualClockLoop;
  private readonly input: PointerInputController;
  private readonly director = new WaveDirector();
  private readonly audio = new SynthAudioEngine();
  private readonly sprites = new GlowSpriteCache();

  // Seed & Persistence
  private isDailyMode = false;
  private todayUtc = getTodayUtcDateString();
  private rng = new SeededRNG(Date.now());
  private records: PlayerRecords = loadRecords(this.todayUtc);

  // Roguelite build state
  private ownedUpgrades = new Map<string, number>();
  private build: PlayerBuildStats = computeBuildStats(this.ownedUpgrades);
  private currentDraftChoices: UpgradeDef[] = [];
  private armorCharges = 0;
  private hitInvulnTimer = 0;
  private dashGraceTimer = 0;

// Player state
  private state: PlayerState = 'TITLE';
  private pausedFromState: 'IDLE' | 'RECOVERING' | null = null;
  private playerPos: Vec2 = { x: LOGICAL_SIZE / 2, y: LOGICAL_SIZE / 2 };
  private facingDir: Vec2 = { x: 0, y: -1 };
  private glideVel: Vec2 = { x: 0, y: 0 };

 // Aiming, magnetism & bottom slingshot pad
  private targetAimDir: Vec2 | null = null;
  private smoothedAimDir: Vec2 | null = null;
  private effectiveAimDir: Vec2 | null = null;
  private slingshotPointerId: number | null = null;
  private slingshotAnchor: Vec2 | null = null;
  private slingshotCurrent: Vec2 | null = null;
  private slingshotPullDist = 0;
  private slingshotDir: Vec2 | null = null;

  // Input buffering
  private queuedHoldAim = false;
  private bufferedQuickDir: Vec2 | null = null;
  private bufferedQuickTimer = 0;

  // Dash & recovery
  private dashDir: Vec2 = { x: 0, y: -1 };
  private dashDistRemaining = 0;
  private dashKills = 0;
  private recoveryTimer = 0;

  // Resources & scoring
  private focus = 100;
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private totalRunKills = 0;
  private anchorJamActive = false;
  private waveBannerTimer = 0;
  private dangerProximity = 0;

  // World entities & FX
  private enemies: EnemyEntity[] = [];
  private trail: SlashTrailPoint[] = [];
  private thermalNodes: ThermalNode[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private particles: BurstParticle[] = [];
  private floatingTexts: FloatingText[] = [];
  private shakeOffset: Vec2 = { x: 0, y: 0 };
  private shakeIntensity = 0;

  // DOM refs
  private readonly scoreEl = document.getElementById('score-label')!;
  private readonly bestEl = document.getElementById('best-label')!;
  private readonly waveEl = document.getElementById('wave-label')!;
  private readonly comboEl = document.getElementById('combo-label')!;
  private readonly stateEl = document.getElementById('state-label')!;
  private readonly focusEl = document.getElementById('focus-fill')!;
  private readonly muteBtnEl = document.getElementById('mute-btn')!;
  private readonly seedModeBtnEl = document.getElementById('seed-mode-btn')!;
  private readonly slingshotPadEl = document.getElementById('slingshot-pad')!;
  private readonly slingshotCanvas = document.getElementById(
    'slingshot-canvas'
  ) as HTMLCanvasElement;
  private readonly slingshotCtx: CanvasRenderingContext2D;
  private readonly armorLabelEl = document.getElementById('armor-label')!;
  private readonly buildPillsEl = document.getElementById('build-pills')!;
  private readonly jamBannerEl = document.getElementById('jam-banner')!;
  private readonly waveBannerEl = document.getElementById('wave-banner')!;
  private readonly draftOverlayEl = document.getElementById('draft-overlay')!;
  private readonly draftCardsEl = document.getElementById('draft-cards')!;
  private readonly gameoverOverlayEl =
    document.getElementById('gameover-overlay')!;
  private readonly newRecordBadgeEl =
    document.getElementById('new-record-badge')!;
  private readonly finalScoreEl = document.getElementById('final-score')!;
  private readonly finalWaveEl = document.getElementById('final-wave')!;
  private readonly finalComboEl = document.getElementById('final-combo')!;
  private readonly finalKillsEl = document.getElementById('final-kills')!;
  private readonly finalModeEl = document.getElementById('final-mode')!;
  private readonly restartBtnEl = document.getElementById('restart-btn')!;
  private readonly pauseBtnEl = document.getElementById('pause-btn')!;
  private readonly titleOverlayEl = document.getElementById('title-overlay')!;
  private readonly titleBestStandardEl = document.getElementById(
    'title-best-standard'
  )!;
  private readonly titleBestDailyEl =
    document.getElementById('title-best-daily')!;
  private readonly startBtnEl = document.getElementById('start-btn')!;
  private readonly pauseOverlayEl = document.getElementById('pause-overlay')!;
  private readonly pauseWaveEl = document.getElementById('pause-wave')!;
  private readonly pauseScoreEl = document.getElementById('pause-score')!;
  private readonly pauseComboEl = document.getElementById('pause-combo')!;
  private readonly resumeBtnEl = document.getElementById('resume-btn')!;
  private readonly pauseMuteBtnEl = document.getElementById('pause-mute-btn')!;
  private readonly pauseRestartBtnEl =
    document.getElementById('pause-restart-btn')!;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable');
    this.ctx = context;

    const sCtx = this.slingshotCanvas.getContext('2d');
    if (!sCtx) throw new Error('Slingshot 2D context unavailable');
    this.slingshotCtx = sCtx;

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());

    this.input = new PointerInputController(canvas, LOGICAL_SIZE, 22, {
      onPointerDown: () => this.audio.unlock(),
      onPointerMove: () => {},
      onPointerUp: () => {},
      onAimCancel: () => this.handleAimCancel(),
      onModeToggle: () => {},
      onResetKey: () => this.resetRun(true),
    });

    this.bindSlingshotEvents();

    this.startBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.startFromTitle();
    });
    this.restartBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.resetRun(true);
    });
    this.muteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      this.syncHud();
    });
    this.seedModeBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.toggleSeedMode();
    });
    this.pauseBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.togglePause();
    });
    this.resumeBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.resumeGame();
    });
    this.pauseMuteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      this.syncPauseOverlay();
    });
    this.pauseRestartBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.resetRun(true);
    });

    window.addEventListener('blur', () => this.pauseGame());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pauseGame();
    });

    window.addEventListener('keydown', (e) => {
      this.audio.unlock();
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        this.togglePause();
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        this.audio.toggleMute();
        if (this.state === 'PAUSED') this.syncPauseOverlay();
        return;
      }
      if (this.state === 'PAUSED') {
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          this.resetRun(true);
        }
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        this.toggleSeedMode();
        return;
      }
      if (this.state === 'TITLE') {
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          this.startFromTitle();
        }
        return;
      }
      if (this.state === 'DRAFTING') {
        if (e.key === '1' && this.currentDraftChoices[0]) {
          this.selectUpgrade(this.currentDraftChoices[0]);
        } else if (e.key === '2' && this.currentDraftChoices[1]) {
          this.selectUpgrade(this.currentDraftChoices[1]);
        } else if (e.key === '3' && this.currentDraftChoices[2]) {
          this.selectUpgrade(this.currentDraftChoices[2]);
        }
        return;
      }
      if ((e.code === 'Space' || e.key === 'Enter') && this.state === 'DEAD') {
        e.preventDefault();
        this.resetRun(true);
      }
    });

   this.loop = new DualClockLoop(
      (simDt) => this.fixedUpdate(simDt),
      (realDt) => this.visualUpdate(realDt),
      () => this.render()
    );

    this.resetRun(false);
  }

  public start(): void {
    this.loop.start();
  }

 private handleResize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = LOGICAL_SIZE * dpr;
    this.canvas.height = LOGICAL_SIZE * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rect = this.slingshotPadEl.getBoundingClientRect();
    const padW = Math.max(240, Math.round(rect.width || 600));
    const padH = Math.max(110, Math.round(rect.height || 132));
    this.slingshotCanvas.width = padW * dpr;
    this.slingshotCanvas.height = padH * dpr;
    this.slingshotCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private toggleSeedMode(): void {
    const stayOnTitle = this.state === 'TITLE';
    this.isDailyMode = !this.isDailyMode;
    this.resetRun(!stayOnTitle);
  }

  private startFromTitle(): void {
    if (this.state !== 'TITLE') return;
    this.titleOverlayEl.classList.add('hidden');
    this.state = 'IDLE';
  }

  private togglePause(): void {
    if (this.state === 'PAUSED') {
      this.resumeGame();
    } else {
      this.pauseGame();
    }
  }

  private pauseGame(): void {
    if (
      this.state !== 'IDLE' &&
      this.state !== 'AIMING' &&
      this.state !== 'DASHING' &&
      this.state !== 'RECOVERING'
    ) {
      return;
    }

    // Cancel active aiming/dash state so resuming never triggers a phantom dash
    this.pausedFromState =
      this.state === 'RECOVERING' ? 'RECOVERING' : 'IDLE';
 this.input.forceClear();
    this.clearSlingshotState();
    this.targetAimDir = null;
    this.smoothedAimDir = null;
    this.effectiveAimDir = null;
    this.queuedHoldAim = false;
    this.bufferedQuickDir = null;

    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.audio.setPaused(true);

    this.state = 'PAUSED';
    this.syncPauseOverlay();
    this.pauseOverlayEl.classList.remove('hidden');
  }

  private resumeGame(): void {
    if (this.state !== 'PAUSED') return;
    this.input.forceClear();
    this.state = this.pausedFromState ?? 'IDLE';
    this.pausedFromState = null;
    this.pauseOverlayEl.classList.add('hidden');
    this.audio.setPaused(false);
  }

  private syncPauseOverlay(): void {
    this.pauseWaveEl.textContent = String(this.director.wave);
    this.pauseScoreEl.textContent = this.score.toLocaleString();
    this.pauseComboEl.textContent = `x${this.combo}`;
    this.pauseMuteBtnEl.textContent = this.audio.isMuted()
      ? 'AUDIO: MUTED [M]'
      : 'AUDIO: ON [M]';
  }

  private resetRun(autoStart = false): void {
  this.input.forceClear();
    this.clearSlingshotState();
    resetEntityIds();

    this.todayUtc = getTodayUtcDateString();
    this.records = loadRecords(this.todayUtc);

    const seed = this.isDailyMode
      ? hashStringToSeed(`VECTOR_SLASH_${this.todayUtc}`)
      : (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    this.rng = new SeededRNG(seed);

    this.ownedUpgrades.clear();
    this.build = computeBuildStats(this.ownedUpgrades);
    this.currentDraftChoices = [];
    this.armorCharges = 0;
    this.hitInvulnTimer = 0;
    this.dashGraceTimer = 0;
    this.pausedFromState = null;

    this.state = autoStart ? 'IDLE' : 'TITLE';
    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.audio.setPaused(false);
    this.playerPos = { x: LOGICAL_SIZE / 2, y: LOGICAL_SIZE / 2 };
    this.glideVel = { x: 0, y: 0 };
    this.targetAimDir = null;
    this.smoothedAimDir = null;
    this.effectiveAimDir = null;
    this.queuedHoldAim = false;
    this.bufferedQuickDir = null;

    this.focus = this.build.focusMax;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.totalRunKills = 0;
    this.anchorJamActive = false;
    this.waveBannerTimer = 0;
    this.dangerProximity = 0;

    this.enemies = [];
    this.trail = [];
    this.thermalNodes = [];
    this.shockwaves = [];
    this.particles = [];
    this.floatingTexts = [];

    this.titleBestStandardEl.textContent =
      this.records.highScore.toLocaleString();
    this.titleBestDailyEl.textContent =
      this.records.dailyBestScore.toLocaleString();

    this.titleOverlayEl.classList.toggle('hidden', autoStart);
    this.pauseOverlayEl.classList.add('hidden');
    this.draftOverlayEl.classList.add('hidden');
    this.gameoverOverlayEl.classList.add('hidden');
    this.newRecordBadgeEl.classList.add('hidden');

    this.syncSeedButton();
    this.syncBuildPills();
    this.director.reset(this.rng);
  }

  private syncSeedButton(): void {
    if (this.isDailyMode) {
      this.seedModeBtnEl.textContent = `MODE: DAILY (${this.todayUtc})`;
      this.seedModeBtnEl.classList.add('daily-active');
    } else {
      this.seedModeBtnEl.textContent = 'MODE: STANDARD';
      this.seedModeBtnEl.classList.remove('daily-active');
    }
  }

  private syncBuildPills(): void {
    this.buildPillsEl.innerHTML = '';
    for (const [id, count] of this.ownedUpgrades.entries()) {
      const def = UPGRADE_POOL.find((u) => u.id === id);
      if (!def) continue;
      const pill = document.createElement('span');
      pill.className = 'build-pill';
      pill.textContent = count > 1 ? `${def.name} x${count}` : def.name;
      this.buildPillsEl.appendChild(pill);
    }
  }

  private openDraftOverlay(): void {
   this.spawnFloatingText(
  this.playerPos,
  `WAVE ${this.director.wave} CLEAR`,
  '#00F0FF', 
  30
);
    const choices = rollUpgradeChoices(this.rng, this.ownedUpgrades, 3);
    if (choices.length === 0) {
      this.advanceToNextWave();
      return;
    }

    this.state = 'DRAFTING';
    this.input.forceClear();
    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.currentDraftChoices = choices;
    this.draftCardsEl.innerHTML = '';

    choices.forEach((upg, idx) => {
      const ownedCount = this.ownedUpgrades.get(upg.id) ?? 0;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `draft-card rarity-${upg.rarity}`;
      card.innerHTML = `
        <div>
          <div class="card-top-row">
            <span class="card-rarity">${upg.rarity}</span>
            <span class="card-hotkey">[${idx + 1}]</span>
          </div>
   <div class="card-name">${upg.name}</div>
          <p class="card-desc">${upg.desc}</p>
        </div>
        <div class="card-stack">RANK ${ownedCount + 1} / ${upg.maxStacks}</div>
      `;
      card.addEventListener('click', () => this.selectUpgrade(upg));
      this.draftCardsEl.appendChild(card);
    });

    this.draftOverlayEl.classList.remove('hidden');
  }

  private selectUpgrade(upg: UpgradeDef): void {
    if (this.state !== 'DRAFTING') return;

    this.audio.playDraftPick();
    const prevStacks = this.ownedUpgrades.get(upg.id) ?? 0;
    this.ownedUpgrades.set(upg.id, prevStacks + 1);
    this.build = computeBuildStats(this.ownedUpgrades);

    if (upg.id === 'PLATED_HULL') {
      this.armorCharges = Math.min(
        this.build.maxArmorCharges,
        this.armorCharges + 1
      );
    }
    if (upg.id === 'CAPACITOR_CELL') {
      this.focus = Math.min(this.build.focusMax, this.focus + 30);
    }
    if (upg.id === 'OVERDRIVE_CORE') {
      this.focus = this.build.focusMax;
    }

    this.syncBuildPills();
    this.draftOverlayEl.classList.add('hidden');
    this.currentDraftChoices = [];
    this.advanceToNextWave();
  }

  private advanceToNextWave(): void {
    const nextWave = this.director.wave + 1;

    if (
      this.build.maxArmorCharges > 0 &&
      nextWave % 3 === 0 &&
      this.armorCharges < this.build.maxArmorCharges
    ) {
      this.armorCharges++;
    }

    if ((this.ownedUpgrades.get('OVERDRIVE_CORE') ?? 0) > 0) {
      this.focus = this.build.focusMax;
    }

    if (nextWave === 16) {
      this.waveBannerTimer = 3.5;
    }

    this.state = 'IDLE';
    this.director.startWave(nextWave, this.rng);
  }

  private absorbHitOrDie(): void {
    if (this.hitInvulnTimer > 0 || this.state === 'DEAD') return;

    if (this.armorCharges > 0) {
      this.armorCharges--;
      this.hitInvulnTimer = 1.25;
      this.audio.playArmorBreak();
      this.loop.triggerHitStop(0.06);
      this.addShake({ x: 0, y: -1 }, 18);
      this.spawnShockwave(this.playerPos, 195, '#00F0FF');
      this.spawnBurst(this.playerPos, 'GLOW_CYAN', 24);
      this.spawnFloatingText(this.playerPos, 'ARMOR BLOCK!', '#00F0FF', 28);

      this.enemies.forEach((e, idx) => {
        if (!e.alive) return;
        const dx = e.pos.x - this.playerPos.x;
        const dy = e.pos.y - this.playerPos.y;
        const d = Math.hypot(dx, dy);
        if (d < 220) {
          const angle = d > 1 ? Math.atan2(dy, dx) : (Math.PI * 2 * idx) / 6;
          const push = Math.max(115, 165 - d);
          e.pos.x = Math.max(
            this.bounds.minX,
            Math.min(this.bounds.maxX, e.pos.x + Math.cos(angle) * push)
          );
          e.pos.y = Math.max(
            this.bounds.minY,
            Math.min(this.bounds.maxY, e.pos.y + Math.sin(angle) * push)
          );
          e.spawnGrace = Math.max(e.spawnGrace, 0.35);
        }
      });
      return;
    }

    this.triggerGameOver();
  }

  private triggerGameOver(): void {
    if (this.state === 'DEAD') return;
    this.state = 'DEAD';
    this.input.forceClear();
    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.audio.playGameOver();
    this.addShake(this.facingDir, 20);
    this.spawnBurst(this.playerPos, 'GLOW_CYAN', 26);
    this.spawnBurst(this.playerPos, 'GLOW_CRIMSON', 20);

    const saved = saveRunResult({
      score: this.score,
      wave: this.director.wave,
      maxCombo: this.maxCombo,
      kills: this.totalRunKills,
      isDaily: this.isDailyMode,
      todayUtc: this.todayUtc,
    });
    this.records = saved.records;

    this.finalScoreEl.textContent = this.score.toLocaleString();
    this.finalWaveEl.textContent = String(this.director.wave);
    this.finalComboEl.textContent = `x${this.maxCombo}`;
    this.finalKillsEl.textContent = String(this.totalRunKills);
    this.finalModeEl.textContent = this.isDailyMode
      ? `DAILY (${this.todayUtc})`
      : 'STANDARD';
    this.gameoverOverlayEl.classList.remove('hidden');
  }

  private clearSlingshotState(): void {
    this.slingshotPointerId = null;
    this.slingshotAnchor = null;
    this.slingshotCurrent = null;
    this.slingshotPullDist = 0;
    this.slingshotDir = null;
    this.slingshotPadEl.classList.remove('active');
  }

  private getPadLocalPos(e: PointerEvent): Vec2 {
    const rect = this.slingshotPadEl.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private bindSlingshotEvents(): void {
    this.slingshotPadEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.clearSlingshotState();
      this.handleAimCancel();
    });

    this.slingshotPadEl.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        this.clearSlingshotState();
        this.handleAimCancel();
        return;
      }
      this.audio.unlock();
      if (
        this.state === 'DEAD' ||
        this.state === 'DRAFTING' ||
        this.state === 'PAUSED' ||
        this.state === 'TITLE'
      ) {
        return;
      }
      if (this.slingshotPointerId !== null) return;

      this.slingshotPointerId = e.pointerId;
      this.slingshotPadEl.setPointerCapture(e.pointerId);
      this.slingshotPadEl.classList.add('active');

      const pos = this.getPadLocalPos(e);
      this.slingshotAnchor = { ...pos };
      this.slingshotCurrent = { ...pos };
      this.slingshotPullDist = 0;
      this.slingshotDir = null;

      if (this.state === 'IDLE') {
        this.enterAimState();
      } else {
        this.queuedHoldAim = true;
      }
    });

    this.slingshotPadEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.slingshotPointerId || !this.slingshotAnchor) {
        return;
      }
      const pos = this.getPadLocalPos(e);
      this.slingshotCurrent = pos;

      // Pull vector = finger - anchor; Slingshot launch = opposite (-pull)
      const pullX = pos.x - this.slingshotAnchor.x;
      const pullY = pos.y - this.slingshotAnchor.y;
      const dist = Math.hypot(pullX, pullY);
      this.slingshotPullDist = dist;

      if (dist >= SLINGSHOT_DEADZONE_PX) {
        this.slingshotDir = { x: -pullX / dist, y: -pullY / dist };
      } else {
        this.slingshotDir = null;
      }

      if (this.state === 'AIMING') {
        this.targetAimDir = this.slingshotDir;
      }
    });

    const releaseSlingshot = (e: PointerEvent, cancelled: boolean): void => {
      if (e.pointerId !== this.slingshotPointerId) return;
      if (this.slingshotPadEl.hasPointerCapture(e.pointerId)) {
        this.slingshotPadEl.releasePointerCapture(e.pointerId);
      }

      const fireDir = cancelled
        ? null
        : (this.effectiveAimDir ?? this.smoothedAimDir ?? this.slingshotDir);
      const wasArmed =
        !cancelled && this.slingshotPullDist >= SLINGSHOT_DEADZONE_PX;

      this.clearSlingshotState();
      this.queuedHoldAim = false;

      if (this.state === 'AIMING') {
        if (!wasArmed || !fireDir) {
          this.handleAimCancel();
          return;
        }
        this.executeDash(fireDir);
        return;
      }

      if (
        wasArmed &&
        fireDir &&
        (this.state === 'DASHING' || this.state === 'RECOVERING')
      ) {
        this.bufferedQuickDir = fireDir;
        this.bufferedQuickTimer = BUFFER_WINDOW_SEC;
      }
    };

    this.slingshotPadEl.addEventListener('pointerup', (e) =>
      releaseSlingshot(e, false)
    );
    this.slingshotPadEl.addEventListener('pointercancel', (e) =>
      releaseSlingshot(e, true)
    );
  }

  private handleAimCancel(): void {
    this.queuedHoldAim = false;
    this.bufferedQuickDir = null;
    if (this.state === 'AIMING') {
      this.state = 'IDLE';
      this.targetAimDir = null;
      this.smoothedAimDir = null;
      this.effectiveAimDir = null;
      this.loop.timeScale = 1.0;
      this.audio.setTimeScale(1.0);
    }
  }

  private enterAimState(): void {
    if (this.focus <= 2 || this.state === 'DEAD' || this.state === 'DRAFTING') {
      return;
    }
    this.state = 'AIMING';
    const scale = this.anchorJamActive ? 1.0 : 0.15;
    this.loop.timeScale = scale;
    this.audio.setTimeScale(scale);
    this.audio.playAimEnter();

    this.queuedHoldAim = false;
    this.bufferedQuickDir = null;

    const initialDir = this.slingshotDir;
    this.targetAimDir = initialDir;
    this.smoothedAimDir = initialDir ? { ...initialDir } : null;
    this.effectiveAimDir = initialDir
      ? this.applyTargetMagnetism(initialDir)
      : null;

    if (this.effectiveAimDir) {
      this.facingDir = { ...this.effectiveAimDir };
    }
  }

  private executeDash(dir: Vec2): void {
    if (
      this.state === 'RECOVERING' ||
      this.state === 'DEAD' ||
      this.state === 'DRAFTING'
    ) {
      return;
    }
    this.state = 'DASHING';
    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.audio.playDash();

    this.glideVel = { x: 0, y: 0 };
    this.targetAimDir = null;
    this.smoothedAimDir = null;
    this.effectiveAimDir = null;
    this.bufferedQuickDir = null;

    this.dashDir = { ...dir };
    this.facingDir = { ...dir };
    this.dashDistRemaining = this.build.dashMaxDist;
    this.dashKills = 0;
    this.addShake(dir, 5);

    if (this.build.hasSplitPhantom) {
      const baseAngle = Math.atan2(dir.y, dir.x);
      const phantomAngle = baseAngle + (20 * Math.PI) / 180;
      const phantomDir = {
        x: Math.cos(phantomAngle),
        y: Math.sin(phantomAngle),
      };
      const phantomStep = advanceUntilWall(
        this.playerPos,
        phantomDir,
        this.build.dashMaxDist * 0.72,
        this.bounds
      );
      this.resolveSweptCollisions(
        this.playerPos,
        phantomStep.endPos,
        phantomDir,
        true
      );
      this.spawnShockwave(phantomStep.endPos, 42, '#00F0FF');
      const steps = 10;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        this.trail.push({
          x: this.playerPos.x + (phantomStep.endPos.x - this.playerPos.x) * t,
          y: this.playerPos.y + (phantomStep.endPos.y - this.playerPos.y) * t,
          alpha: 0.75,
        });
      }
    }
  }

  private transitionToIdle(): void {
    if (this.state === 'DEAD' || this.state === 'DRAFTING') return;
    this.state = 'IDLE';

  if (this.queuedHoldAim && this.slingshotPointerId !== null) {
      this.enterAimState();
      return;
    }

    if (this.bufferedQuickDir && this.bufferedQuickTimer > 0) {
      const dir = this.bufferedQuickDir;
      this.bufferedQuickDir = null;
      this.executeDash(dir);
    }
  }

  private getPreviewTargets(): TargetCircle[] {
    return this.enemies
      .filter((e) => e.alive && e.spawnGrace <= 0)
      .map((e) => ({
        id: e.id,
        pos: e.pos,
        radius: e.radius,
        isBlocked:
          e.type === 'AEGIS' && e.shieldActive && !this.build.hasAegisBreaker
            ? (dir: Vec2) => isBlockedByAegisShield(e, dir)
            : undefined,
      }));
  }

  private applyTargetMagnetism(baseDir: Vec2): Vec2 {
    const targets = this.getPreviewTargets();
    if (targets.length === 0) return baseDir;

    const exactPreview = computeAimPreview(
      this.playerPos,
      baseDir,
      this.build.previewMaxDist,
      this.build.previewMaxBounces,
      this.bounds,
      this.build.slashRadius,
      targets
    );
    if (exactPreview.lockedTargetIds.length > 0) {
      return baseDir;
    }

    const baseAngle = Math.atan2(baseDir.y, baseDir.x);
    const maxOffsetRad = (3.2 * Math.PI) / 180;
    const steps = 6;

    for (let s = 1; s <= steps; s++) {
      const delta = (maxOffsetRad * s) / steps;
      for (const sign of [-1, 1]) {
        const testAngle = baseAngle + sign * delta;
        const testDir = { x: Math.cos(testAngle), y: Math.sin(testAngle) };
        const testPreview = computeAimPreview(
          this.playerPos,
          testDir,
          this.build.previewMaxDist,
          this.build.previewMaxBounces,
          this.bounds,
          this.build.slashRadius + MAGNETISM_PADDING_PX * 0.5,
          targets
        );
        if (testPreview.lockedTargetIds.length > 0) {
          return testDir;
        }
      }
    }

    return baseDir;
  }

  private triggerEmpBounce(origin: Vec2, radius: number): void {
    this.audio.playEmpShockwave();
    this.spawnShockwave(origin, radius, '#00F0FF');
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dist = Math.hypot(enemy.pos.x - origin.x, enemy.pos.y - origin.y);
      if (dist <= radius + enemy.radius) {
        enemy.laserTargetEnd = null;
        this.killEnemy(enemy, { x: 0, y: -1 });
      }
    }
  }

  private triggerSingularityPull(center: Vec2, radius: number): void {
    this.spawnShockwave(center, radius, '#A855F7');
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = center.x - enemy.pos.x;
      const dy = center.y - enemy.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 95 && dist <= radius) {
        const pullDist = Math.min(dist - 95, 105);
        enemy.pos.x += (dx / dist) * pullDist;
        enemy.pos.y += (dy / dist) * pullDist;
        enemy.spawnGrace = Math.max(enemy.spawnGrace, 0.28);
      }
    }
  }

  private killEnemy(enemy: EnemyEntity, impactDir: Vec2): void {
    if (!enemy.alive) return;
    enemy.alive = false;
    this.dashKills++;
    this.totalRunKills++;
    this.combo += this.build.comboPerKill;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    this.audio.playKill(this.combo, this.dashKills);

    const multiBonus =
      this.dashKills >= 2 ? 1 + this.build.multiKillScoreBonus : 1;
    const earned = Math.round(
      enemy.points * Math.max(1, this.combo) * multiBonus
    );
    this.score += earned;
    this.focus = Math.min(
      this.build.focusMax,
      this.focus + this.build.focusOnKill
    );

    const isMulti = this.dashKills >= 2;
    const label = isMulti
      ? `+${earned.toLocaleString()} x${this.dashKills}!`
      : `+${earned.toLocaleString()}`;
    const fontSize = isMulti
      ? Math.min(36, 26 + this.dashKills * 2)
      : earned >= 2000
        ? 25
        : 22;
    this.spawnFloatingText(
      enemy.pos,
      label,
      isMulti ? '#FFB800' : '#FFFFFF',
      fontSize
    );

    this.addShake(impactDir, 12);
    const burstSprite: SpriteKey =
      enemy.type === 'SNIPER'
        ? 'GLOW_PURPLE'
        : enemy.type === 'ANCHOR'
          ? 'GLOW_WHITE'
          : 'GLOW_CRIMSON';
    this.spawnBurst(enemy.pos, burstSprite, 16);
    this.loop.triggerHitStop(this.dashKills > 1 ? 0.055 : 0.032);

    if (this.build.hasChainOverload && this.dashKills >= 2) {
      this.spawnShockwave(enemy.pos, 115, '#FFB800');
      for (const other of this.enemies) {
        if (!other.alive || other.id === enemy.id) continue;
        if (
          Math.hypot(other.pos.x - enemy.pos.x, other.pos.y - enemy.pos.y) <=
          115 + other.radius
        ) {
          other.alive = false;
          this.totalRunKills++;
          const splashEarned = other.points * Math.max(1, this.combo);
          this.score += splashEarned;
          this.spawnFloatingText(
            other.pos,
            `+${splashEarned.toLocaleString()}`,
            '#FFB800',
            22
          );
          this.spawnBurst(other.pos, 'GLOW_AMBER', 10);
        }
      }
    }
    if (enemy.type === 'SPLITTER') {
      const children = spawnSplitterChildren(enemy, this.playerPos);
      this.enemies.push(...children);
      this.spawnBurst(enemy.pos, 'GLOW_CYAN', 10);
    }
  }

  private fixedUpdate(simDt: number): void {
    if (
      this.state === 'DEAD' ||
      this.state === 'DRAFTING' ||
      this.state === 'PAUSED' ||
      this.state === 'TITLE'
    ) {
      this.syncHud();
      return;
    }

    if (this.hitInvulnTimer > 0) {
      this.hitInvulnTimer = Math.max(0, this.hitInvulnTimer - simDt);
    }
    if (this.dashGraceTimer > 0) {
      this.dashGraceTimer = Math.max(0, this.dashGraceTimer - simDt);
    }

    const waveCleared = this.director.update(
      simDt,
      this.enemies,
      this.playerPos,
      this.bounds,
      this.rng
    );

    if (waveCleared) {
      this.openDraftOverlay();
      this.syncHud();
      return;
    }

    const isInvulnerable =
      this.state === 'DASHING' ||
      this.dashGraceTimer > 0 ||
      this.hitInvulnTimer > 0;

    const enemyOutcome = updateEnemies(
      this.enemies,
      this.playerPos,
      PLAYER_HURT_RADIUS,
      isInvulnerable,
      this.bounds,
      simDt
    );
    this.anchorJamActive = enemyOutcome.anchorJamActive;

    // Measure closest active threat for edge danger pulse
    let minThreatGap = Infinity;
    if (!isInvulnerable) {
      for (const e of this.enemies) {
        if (!e.alive || e.spawnGrace > 0) continue;
        const gap =
          Math.hypot(e.pos.x - this.playerPos.x, e.pos.y - this.playerPos.y) -
          (PLAYER_HURT_RADIUS + e.radius);
        if (gap < minThreatGap) minThreatGap = gap;
      }
    }
    this.dangerProximity =
      minThreatGap < 72 ? Math.max(0, 1 - minThreatGap / 72) : 0;

    if (enemyOutcome.playerHitByHazard) {
      this.absorbHitOrDie();
      this.syncHud();
      return;
    }

    for (let i = this.thermalNodes.length - 1; i >= 0; i--) {
      const node = this.thermalNodes[i];
      node.life -= simDt;
      if (node.life <= 0) {
        this.thermalNodes.splice(i, 1);
        continue;
      }
      for (const enemy of this.enemies) {
        if (!enemy.alive || enemy.spawnGrace > 0) continue;
        if (
          Math.hypot(enemy.pos.x - node.x, enemy.pos.y - node.y) <=
          enemy.radius + 14
        ) {
          this.killEnemy(enemy, { x: 0, y: -1 });
        }
      }
    }

    if (this.state === 'AIMING') {
      const activeScale = this.anchorJamActive ? 1.0 : 0.15;
      this.loop.timeScale = activeScale;
      this.audio.setTimeScale(activeScale);
      this.focus = Math.max(
        0,
        this.focus - this.build.focusDrainPerSec * (simDt / activeScale)
      );
      if (this.focus <= 0) {
        const fireVec =
          this.effectiveAimDir ?? this.smoothedAimDir ?? this.facingDir;
        this.input.forceClear();
        this.executeDash(fireVec);
      }
    } else {
      this.focus = Math.min(
        this.build.focusMax,
        this.focus + this.build.focusRegenPerSec * simDt
      );
    }

    if (this.state === 'RECOVERING') {
      this.recoveryTimer -= simDt;
      if (this.recoveryTimer <= 0) {
        this.transitionToIdle();
      }
    }

    if (this.state !== 'DASHING') {
      const glideSpeed = Math.hypot(this.glideVel.x, this.glideVel.y);
      if (glideSpeed > 4) {
        const glideDir = {
          x: this.glideVel.x / glideSpeed,
          y: this.glideVel.y / glideSpeed,
        };
        const step = advanceUntilWall(
          this.playerPos,
          glideDir,
          glideSpeed * simDt,
          this.bounds
        );
        this.playerPos = step.endPos;
        if (step.bounced) {
          this.glideVel.x = step.endDir.x * glideSpeed * 0.5;
          this.glideVel.y = step.endDir.y * glideSpeed * 0.5;
        }
        const decay = Math.pow(0.0008, simDt);
        this.glideVel.x *= decay;
        this.glideVel.y *= decay;
      } else {
        this.glideVel.x = 0;
        this.glideVel.y = 0;
      }
    }

    if (this.state === 'DASHING') {
      let stepBudget = Math.min(
        this.build.dashSpeed * simDt,
        this.dashDistRemaining
      );
      let bounceGuard = 0;

      while (stepBudget > 0.01 && bounceGuard < 4) {
        const sub = advanceUntilWall(
          this.playerPos,
          this.dashDir,
          stepBudget,
          this.bounds
        );

        const shieldShattered = this.resolveSweptCollisions(
          this.playerPos,
          sub.endPos,
          this.dashDir,
          false
        );

        this.trail.push({
          x: this.playerPos.x,
          y: this.playerPos.y,
          alpha: 0.85,
        });

        if (this.build.hasThermalWake) {
          this.thermalNodes.push({
            x: this.playerPos.x,
            y: this.playerPos.y,
            life: 1.6,
            maxLife: 1.6,
          });
        }

      if (shieldShattered) {
          this.glideVel = {
            x: -this.dashDir.x * 230,
            y: -this.dashDir.y * 230,
          };
          this.dashDistRemaining = 0;
          this.dashGraceTimer = 0.16;
          this.transitionToIdle();
          break;
        }

        this.playerPos = sub.endPos;
        this.dashDir = sub.endDir;
        this.facingDir = sub.endDir;
        this.dashDistRemaining -= sub.distanceTraveled;
        stepBudget -= sub.distanceTraveled;

        if (sub.bounced && sub.normal) {
          this.audio.playWallBounce();
          this.addShake({ x: -sub.normal.x, y: -sub.normal.y }, 9);
          this.spawnBurst(sub.endPos, 'GLOW_AMBER', 8);

          if (this.build.empBounceRadius > 0) {
            this.triggerEmpBounce(sub.endPos, this.build.empBounceRadius);
          }
          bounceGuard++;
        } else {
          break;
        }
      }

      if (this.state === 'DASHING' && this.dashDistRemaining <= 0.1) {
        this.glideVel = {
          x: this.dashDir.x * GLIDE_INITIAL_SPEED,
          y: this.dashDir.y * GLIDE_INITIAL_SPEED,
        };

        if (this.build.singularityPullRadius > 0) {
          this.triggerSingularityPull(
            this.playerPos,
            this.build.singularityPullRadius
          );
        }

        if (this.dashKills > 0) {
          this.dashGraceTimer = 0.22;
          this.transitionToIdle();
        } else {
          this.state = 'RECOVERING';
          this.recoveryTimer = this.build.recoveryDuration;
          this.combo = 0;
        }
      }
    }

    this.enemies = this.enemies.filter((e) => e.alive);
    this.syncHud();
  }

  private resolveSweptCollisions(
    from: Vec2,
    to: Vec2,
    slashDir: Vec2,
    isPhantom: boolean
  ): boolean {
    const hits: { enemy: EnemyEntity; t: number }[] = [];

    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.spawnGrace > 0) continue;
      const t = intersectSegmentCircle(
        from,
        to,
        enemy.pos,
        this.build.slashRadius + enemy.radius
      );
      if (t !== null) {
        hits.push({ enemy, t });
      }
    }

    hits.sort((a, b) => a.t - b.t);

    for (const { enemy, t } of hits) {
      if (!enemy.alive) continue;

      if (
        !this.build.hasAegisBreaker &&
        isBlockedByAegisShield(enemy, slashDir)
      ) {
        enemy.shieldActive = false;
        enemy.spawnGrace = 0.25;
        enemy.vel = {
          x: slashDir.x * 380,
          y: slashDir.y * 380,
        };
        this.score += 50;

        this.audio.playShieldBreak();
        this.spawnFloatingText(enemy.pos, 'SHIELD BREAK +50', '#FFB800', 26);
        this.spawnShockwave(enemy.pos, 64, '#FFB800');
        this.spawnBurst(enemy.pos, 'GLOW_AMBER', 14);
        this.spawnBurst(enemy.pos, 'GLOW_CYAN', 10);
        this.addShake({ x: -slashDir.x, y: -slashDir.y }, 13);
        this.loop.triggerHitStop(0.042);

        if (isPhantom) {
          return true;
        }

        this.playerPos = {
          x: from.x + (to.x - from.x) * Math.max(0, t - 0.02),
          y: from.y + (to.y - from.y) * Math.max(0, t - 0.02),
        };
        return true;
      }

      this.killEnemy(enemy, slashDir);
    }

    return false;
  }

  private visualUpdate(realDt: number): void {
    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer = Math.max(0, this.waveBannerTimer - realDt);
    }

    if (this.bufferedQuickTimer > 0) {
      this.bufferedQuickTimer = Math.max(0, this.bufferedQuickTimer - realDt);
      if (this.bufferedQuickTimer === 0) {
        this.bufferedQuickDir = null;
      }
    }

   if (this.state === 'AIMING') {
      if (!this.targetAimDir) {
        this.smoothedAimDir = null;
        this.effectiveAimDir = null;
      } else if (!this.smoothedAimDir) {
        this.smoothedAimDir = { ...this.targetAimDir };
        this.effectiveAimDir = this.applyTargetMagnetism(this.smoothedAimDir);
        this.facingDir = { ...this.effectiveAimDir };
      } else {
        const currAngle = Math.atan2(
          this.smoothedAimDir.y,
          this.smoothedAimDir.x
        );
        const targetAngle = Math.atan2(
          this.targetAimDir.y,
          this.targetAimDir.x
        );
        let diff = targetAngle - currAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        const blend = 1 - Math.exp(-AIM_SMOOTHING_RATE * realDt);
        const nextAngle = currAngle + diff * blend;
        this.smoothedAimDir = {
          x: Math.cos(nextAngle),
          y: Math.sin(nextAngle),
        };
        this.effectiveAimDir = this.applyTargetMagnetism(this.smoothedAimDir);
        this.facingDir = { ...this.effectiveAimDir };
      }
    }

    if (this.shakeIntensity > 0.1) {
      this.shakeIntensity *= Math.pow(0.0015, realDt);
      const jitter = (Math.random() - 0.5) * 2;
      this.shakeOffset.x += jitter * this.shakeIntensity * 0.35;
      this.shakeOffset.y += jitter * this.shakeIntensity * 0.35;
      this.shakeOffset.x *= 0.75;
      this.shakeOffset.y *= 0.75;
    } else {
      this.shakeOffset.x = 0;
      this.shakeOffset.y = 0;
    }

    for (let i = this.trail.length - 1; i >= 0; i--) {
      this.trail[i].alpha -= realDt * 4.5;
      if (this.trail[i].alpha <= 0) {
        this.trail.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= realDt;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= realDt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * realDt;
      p.y += p.vy * realDt;
      p.vx *= 0.92;
      p.vy *= 0.92;
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= realDt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      ft.x += ft.vx * realDt;
      ft.y += ft.vy * realDt;
      ft.vx *= 0.9;
      ft.vy *= 0.92;
    }
  }

  private spawnFloatingText(
    origin: Vec2,
    text: string,
    color: string,
    baseSize = 22
  ): void {
    const clampedX = Math.max(
      ARENA_MARGIN + 75,
      Math.min(LOGICAL_SIZE - ARENA_MARGIN - 75, origin.x)
    );
    const clampedY = Math.max(
      ARENA_MARGIN + 38,
      Math.min(LOGICAL_SIZE - ARENA_MARGIN - 24, origin.y - 20)
    );

    this.floatingTexts.push({
      x: clampedX,
      y: clampedY,
      vx: (Math.random() - 0.5) * 42,
      vy: -92,
      text,
      color,
      glowColor: color === '#FFFFFF' ? '#00F0FF' : color,
      baseSize,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  private spawnShockwave(origin: Vec2, maxRadius: number, color: string): void {
    this.shockwaves.push({
      x: origin.x,
      y: origin.y,
      maxRadius,
      life: 0.28,
      maxLife: 0.28,
      color,
    });
  }

  private addShake(dir: Vec2, impulse: number): void {
    this.shakeOffset.x += dir.x * impulse;
    this.shakeOffset.y += dir.y * impulse;
    this.shakeIntensity = Math.min(24, this.shakeIntensity + impulse);
  }

  private spawnBurst(origin: Vec2, sprite: SpriteKey, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 160 + Math.random() * 340;
      const maxLife = 0.22 + Math.random() * 0.18;
      this.particles.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: maxLife,
        maxLife,
        sprite,
      });
    }
  }

  private syncHud(): void {
    const displayedBest = this.isDailyMode
      ? Math.max(this.records.dailyBestScore, this.score)
      : Math.max(this.records.highScore, this.score);

    this.scoreEl.textContent = `SCORE ${this.score.toLocaleString()}`;
    this.bestEl.textContent = `BEST ${displayedBest.toLocaleString()}`;
    this.waveEl.textContent =
      this.director.wave > 15
        ? `OVERDRIVE ${this.director.wave}`
        : `WAVE ${this.director.wave}/15`;
    this.comboEl.textContent = `COMBO x${this.combo}`;
    this.stateEl.textContent = this.queuedHoldAim
      ? `${this.state} [QUEUED]`
      : this.state;
   this.stateEl.style.color =
      this.state === 'DEAD' || this.state === 'AIMING'
        ? '#FF2A54'
        : this.state === 'RECOVERING' ||
            this.state === 'DRAFTING' ||
            this.state === 'PAUSED'
          ? '#FFB800'
          : '#00F0FF';
    this.focusEl.style.transform = `scaleX(${this.focus / this.build.focusMax})`;

 this.muteBtnEl.textContent = this.audio.isMuted() ? 'SFX: OFF' : 'SFX: ON';

    this.armorLabelEl.classList.toggle('hidden', this.armorCharges <= 0);
    if (this.armorCharges > 0) {
      this.armorLabelEl.textContent = `ARMOR x${this.armorCharges}`;
    }

    this.jamBannerEl.classList.toggle('hidden', !this.anchorJamActive);
    this.waveBannerEl.classList.toggle('hidden', this.waveBannerTimer <= 0);
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#0B0E14';
    ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    ctx.translate(this.shakeOffset.x, this.shakeOffset.y);

    // 1. Arena grid & perimeter
    ctx.strokeStyle = '#151B26';
    ctx.lineWidth = 1;
    for (let g = ARENA_MARGIN; g <= LOGICAL_SIZE - ARENA_MARGIN; g += 52) {
      ctx.beginPath();
      ctx.moveTo(g, ARENA_MARGIN);
      ctx.lineTo(g, LOGICAL_SIZE - ARENA_MARGIN);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(ARENA_MARGIN, g);
      ctx.lineTo(LOGICAL_SIZE - ARENA_MARGIN, g);
      ctx.stroke();
    }

    ctx.strokeStyle =
      this.dangerProximity > 0
        ? `rgba(255, 42, 84, ${0.35 + this.dangerProximity * 0.65})`
        : '#263245';
    ctx.lineWidth = this.dangerProximity > 0 ? 4 : 3;
    ctx.strokeRect(
      ARENA_MARGIN,
      ARENA_MARGIN,
      LOGICAL_SIZE - ARENA_MARGIN * 2,
      LOGICAL_SIZE - ARENA_MARGIN * 2
    );

    // Subtle audio status indicator inside arena top-left
    ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.font = '600 11px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      this.audio.isMuted() ? '[M] AUDIO: MUTED' : '[M] AUDIO: ON',
      ARENA_MARGIN + 10,
      ARENA_MARGIN + 18
    );

    // 2. Thermal Wake ground nodes
    for (const node of this.thermalNodes) {
      const ratio = Math.max(0, node.life / node.maxLife);
      this.sprites.drawCentered(
        ctx,
        'GLOW_AMBER',
        node.x,
        node.y,
        0,
        0.55 * ratio + 0.25,
        0.55 * ratio + 0.25,
        ratio * 0.55
      );
    }

    // 3. Ground Spawn Telegraphs
    renderSpawnTelegraphs(ctx, this.director.getTelegraphs());

   // 4. Raycast Aim Preview
    let preview: AimPreview | null = null;
    if (this.state === 'AIMING') {
      if (this.effectiveAimDir) {
        preview = computeAimPreview(
          this.playerPos,
          this.effectiveAimDir,
          this.build.previewMaxDist,
          this.build.previewMaxBounces,
          this.bounds,
          this.build.slashRadius,
          this.getPreviewTargets()
        );

        ctx.save();
        ctx.setLineDash([10, 8]);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle =
          preview.lockedTargetIds.length > 0 ? '#FFB800' : '#00F0FF';

        for (const seg of preview.segments) {
          ctx.beginPath();
          ctx.moveTo(seg.from.x, seg.from.y);
          ctx.lineTo(seg.to.x, seg.to.y);
          ctx.stroke();
        }
        ctx.restore();

        if (preview.bouncePoint) {
          ctx.fillStyle = '#FFB800';
          ctx.beginPath();
          ctx.arc(
            preview.bouncePoint.x,
            preview.bouncePoint.y,
            5,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
    }

    // 5. Enemies, Auras, Sightlines, Lock & Shield-Break Rings
    renderEnemies(
      ctx,
      this.enemies,
      preview?.lockedTargetIds ?? [],
      preview?.blockedTargetIds ?? [],
      this.sprites
    );

    // 6. Expanding Shockwaves
    for (const sw of this.shockwaves) {
      const progress = 1 - sw.life / sw.maxLife;
      ctx.save();
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.maxRadius * progress, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Additive Neon Afterimage Trail & Glow Particles
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const trailScale = (this.build.slashRadius * 1.6) / 30;
    for (const pt of this.trail) {
      this.sprites.drawCentered(
        ctx,
        'GLOW_CYAN',
        pt.x,
        pt.y,
        0,
        trailScale,
        trailScale,
        pt.alpha * 0.45
      );
    }

    for (const p of this.particles) {
      const ratio = Math.max(0, p.life / p.maxLife);
      this.sprites.drawCentered(
        ctx,
        p.sprite,
        p.x,
        p.y,
        0,
        0.38 * ratio + 0.12,
        0.38 * ratio + 0.12,
        ratio
      );
    }
    ctx.restore();

    // 8. Player Blade & Rings
    if (this.state !== 'DEAD') {
      ctx.save();
      ctx.translate(this.playerPos.x, this.playerPos.y);

      if (this.dangerProximity > 0) {
        ctx.strokeStyle = `rgba(255, 42, 84, ${0.25 + this.dangerProximity * 0.65})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          0,
          0,
          PLAYER_HURT_RADIUS + 20 + this.dangerProximity * 8,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }

      if (this.armorCharges > 0) {
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, PLAYER_HURT_RADIUS + 14, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(
        0,
        0,
        PLAYER_HURT_RADIUS + 9,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * (this.focus / this.build.focusMax)
      );
      ctx.stroke();
      ctx.restore();

      const angle = Math.atan2(this.facingDir.y, this.facingDir.x);
      const isDashing = this.state === 'DASHING';
      this.sprites.drawCentered(
        ctx,
        this.state === 'RECOVERING' ? 'PLAYER_AMBER' : 'PLAYER_CYAN',
        this.playerPos.x,
        this.playerPos.y,
        angle,
        isDashing ? 1.45 : 1,
        isDashing ? 0.68 : 1,
        this.hitInvulnTimer > 0 && Math.floor(this.hitInvulnTimer * 20) % 2 === 0
          ? 0.45
          : 1
      );
    }

    // 9. Floating Combat Callouts
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const ft of this.floatingTexts) {
      const elapsed = ft.maxLife - ft.life;
      const lifeRatio = Math.max(0, ft.life / ft.maxLife);

      // Punch-in scale from 1.45x -> 1.0x over first 0.14s
      const popT = Math.min(1, elapsed / 0.14);
      const scale = 1 + 0.45 * Math.pow(1 - popT, 2);

      ctx.globalAlpha = Math.min(1, lifeRatio * 2.4);

      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.scale(scale, scale);
      ctx.font = `900 ${ft.baseSize}px monospace`;

      ctx.strokeStyle = '#0B0E14';
      ctx.lineWidth = 5;
      ctx.strokeText(ft.text, 0, 0);

      ctx.shadowColor = ft.glowColor;
      ctx.shadowBlur = 10;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();

    ctx.restore();

    this.renderSlingshotPad();
  }

  private renderSlingshotPad(): void {
    const sCtx = this.slingshotCtx;
    const rect = this.slingshotPadEl.getBoundingClientRect();
    const w = rect.width || 600;
    const h = rect.height || 132;

    sCtx.clearRect(0, 0, w, h);

    // Subtle tactical grid inside pad
    sCtx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
    sCtx.lineWidth = 1;
    for (let x = 28; x < w; x += 28) {
      sCtx.beginPath();
      sCtx.moveTo(x, 0);
      sCtx.lineTo(x, h);
      sCtx.stroke();
    }
    for (let y = 28; y < h; y += 28) {
      sCtx.beginPath();
      sCtx.moveTo(0, y);
      sCtx.lineTo(w, y);
      sCtx.stroke();
    }

    if (!this.slingshotAnchor || !this.slingshotCurrent) {
      // Idle center reticle
      const cx = w / 2;
      const cy = h * 0.44;
      sCtx.strokeStyle = 'rgba(0, 240, 255, 0.28)';
      sCtx.lineWidth = 1.5;
      sCtx.beginPath();
      sCtx.arc(cx, cy, 18, 0, Math.PI * 2);
      sCtx.stroke();

      sCtx.fillStyle = 'rgba(0, 240, 255, 0.45)';
      sCtx.beginPath();
      sCtx.arc(cx, cy, 3, 0, Math.PI * 2);
      sCtx.fill();
      return;
    }

    const ax = this.slingshotAnchor.x;
    const ay = this.slingshotAnchor.y;
    const cx = this.slingshotCurrent.x;
    const cy = this.slingshotCurrent.y;
    const armed = this.slingshotPullDist >= SLINGSHOT_DEADZONE_PX;
    const bandColor = armed ? '#FFB800' : '#00F0FF';

    // Cancel deadzone ring & outer anchor ring
    sCtx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    sCtx.lineWidth = 1.5;
    sCtx.setLineDash([4, 4]);
    sCtx.beginPath();
    sCtx.arc(ax, ay, SLINGSHOT_DEADZONE_PX, 0, Math.PI * 2);
    sCtx.stroke();
    sCtx.setLineDash([]);

    sCtx.strokeStyle = bandColor;
    sCtx.lineWidth = 2;
    sCtx.beginPath();
    sCtx.arc(ax, ay, 28, 0, Math.PI * 2);
    sCtx.stroke();

    // Stretched rubber band (anchor -> finger)
    sCtx.strokeStyle = bandColor;
    sCtx.lineWidth = 3;
    sCtx.beginPath();
    sCtx.moveTo(ax, ay);
    sCtx.lineTo(cx, cy);
    sCtx.stroke();

    // Finger pull handle
    sCtx.fillStyle = bandColor;
    sCtx.beginPath();
    sCtx.arc(cx, cy, 7, 0, Math.PI * 2);
    sCtx.fill();

    // Forward launch arrow (opposite direction) when armed
    const launchDir = this.effectiveAimDir ?? this.slingshotDir;
    if (armed && launchDir) {
      const arrowLen = Math.min(54, Math.max(32, this.slingshotPullDist * 0.75));
      const tipX = ax + launchDir.x * arrowLen;
      const tipY = ay + launchDir.y * arrowLen;
      const angle = Math.atan2(launchDir.y, launchDir.x);

      sCtx.strokeStyle = '#00F0FF';
      sCtx.lineWidth = 2.5;
      sCtx.beginPath();
      sCtx.moveTo(ax, ay);
      sCtx.lineTo(tipX, tipY);
      sCtx.stroke();

      sCtx.fillStyle = '#00F0FF';
      sCtx.beginPath();
      sCtx.moveTo(tipX, tipY);
      sCtx.lineTo(
        tipX - Math.cos(angle - 0.45) * 10,
        tipY - Math.sin(angle - 0.45) * 10
      );
      sCtx.lineTo(
        tipX - Math.cos(angle + 0.45) * 10,
        tipY - Math.sin(angle + 0.45) * 10
      );
      sCtx.closePath();
      sCtx.fill();
    }
  }
}