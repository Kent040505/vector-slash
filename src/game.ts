// src/game.ts
import { SynthAudioEngine } from './core/audio';
import { formatCompactScore, formatExactScore } from './core/format';
import {
  I18N,
  type Lang,
  loadSavedLang,
  saveLang,
} from './core/i18n';
import { PointerInputController } from './core/input';
import {
  fetchTopScores,
  type LeaderboardMode,
  loadCallsign,
  saveCallsign,
  submitRunScore,
  subscribeLeaderboard,
} from './core/leaderboard';
import { DualClockLoop } from './core/loop';
import {
  SeededRNG,
  getTodayUtcDateString,
  hashStringToSeed,
} from './core/rng';
import {
  type RunShareData,
  prepareRunCard,
  shareOrCopyRunCard,
} from './core/shareCard';
import {
  type PlayerRecords,
  adminResetUnlocks,
  adminUnlockAll,
  loadRecords,
  recordEnemyKill,
  recordFusionUnlock,
  recordSingleDashKills,
  saveRunResult,
  setEquippedSkin,
} from './core/storage';
import {
  type EnemyEntity,
  findBlockingBossPlate,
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
  FUSION_RECIPES,
  MAX_CORE_SLOTS,
  type PlayerBuildStats,
  SKIN_CATALOG,
  type SkinId,
  UPGRADE_POOL,
  type UpgradeDef,
  computeBuildStats,
  getFusionCompletionsForSkill,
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
  breakBefore?: boolean;
}

interface ThrustWaveRing {
  x: number;
  y: number;
  dir: Vec2;
  tension: number;
  life: number;
  maxLife: number;
  color: string;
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
  streakLen?: number;
  color?: string;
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

interface LightningArc {
  points: Vec2[];
  life: number;
  maxLife: number;
}

interface RailBeam {
  from: Vec2;
  to: Vec2;
  life: number;
  maxLife: number;
  arcCooldown: number;
}

interface VoidVortex {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  angle: number;
}

interface AttractVector {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  size: number;
  color: string;
}

interface MenuSimBot {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
  angle: number;
  phase: 'AIM' | 'DASH';
  timer: number;
  trail: { x: number; y: number; alpha: number }[];
  sparks: { x: number; y: number; vx: number; vy: number; life: number; color: string }[];
  rings: { x: number; y: number; radius: number; life: number; color: string }[];
}

interface XpOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  value: number;
  age: number;
  autoVacuum: boolean;
}

const LOGICAL_SIZE = 900;
const ARENA_MARGIN = 36;
const PLAYER_HURT_RADIUS = 16;
const GLIDE_INITIAL_SPEED = 360;
const BUFFER_WINDOW_SEC = 0.16;
const AIM_SMOOTHING_RATE = 32;
const MAGNETISM_PADDING_PX = 8;
const SLINGSHOT_DEADZONE_PX = 16;
const SLINGSHOT_MAX_PULL_PX = 88;
const XP_MAGNET_IDLE_RADIUS = 145;
const XP_MAGNET_DASH_RADIUS = 265;
const XP_PICKUP_RADIUS = 24;

export function xpRequiredForLevel(level: number): number {
  const n = Math.max(1, level) - 1;
  return 55 + n * 30 + Math.floor(Math.pow(n, 1.65) * 8);
}

export function comboScoreMultiplier(combo: number): number {
  const c = Math.max(1, combo);
  if (c <= 250) return c;
  return 250 + Math.floor(Math.sqrt(c - 250) * 6);
}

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

  // Seed, Language, Leaderboard & Persistence
  private lang: Lang = loadSavedLang();
  private callsign: string = loadCallsign();
  private leaderboardTab: LeaderboardMode = 'DAILY';
  private unsubscribeRealtime: (() => void) | null = null;
  private lastSubmittedRun = false;
  private isDailyMode = false;
  private todayUtc = getTodayUtcDateString();
  private rng = new SeededRNG(Date.now());
  private records: PlayerRecords = loadRecords(this.todayUtc);

  // Roguelite build & XP level state
  private ownedUpgrades = new Map<string, number>();
  private build: PlayerBuildStats = computeBuildStats(this.ownedUpgrades);
  private currentDraftChoices: UpgradeDef[] = [];
  private armorCharges = 0;
  private hitInvulnTimer = 0;
  private dashGraceTimer = 0;

  private playerLevel = 1;
  private currentXp = 0;
  private pendingLevelUps = 0;
  private xpOrbs: XpOrb[] = [];
  private waveClearVacuumActive = false;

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
  private slingshotTension = 0;
  private launchSnapTimer = 0;
  private thrustPulseRings: ThrustWaveRing[] = [];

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

  // Active skill timers & world FX
  private orbitalAngle = 0;
  private chronoFreezeTimer = 0;
  private enemies: EnemyEntity[] = [];
  private trail: SlashTrailPoint[] = [];
  private thermalNodes: ThermalNode[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private particles: BurstParticle[] = [];
  private floatingTexts: FloatingText[] = [];
  private lightningArcs: LightningArc[] = [];
  private railBeams: RailBeam[] = [];
  private voidVortices: VoidVortex[] = [];
  private attractVectors: AttractVector[] = [];
  private attractRadarAngle = 0;
  private menuParallax: Vec2 = { x: 0, y: 0 };
  private menuBot: MenuSimBot = {
    x: 420,
    y: 320,
    fromX: 420,
    fromY: 320,
    targetX: 680,
    targetY: 240,
    angle: 0,
    phase: 'AIM',
    timer: 0.7,
    trail: [],
    sparks: [],
    rings: [],
  };
  private streakBannerTimer = 0;
  private gameoverAnimTimer = 0;
  private shakeOffset: Vec2 = { x: 0, y: 0 };
  private shakeIntensity = 0;

  // DOM refs
  private readonly scoreEl = document.getElementById('score-label')!;
  private readonly bestEl = document.getElementById('best-label')!;
  private readonly waveEl = document.getElementById('wave-label')!;
  private readonly comboEl = document.getElementById('combo-label')!;
  private readonly stateEl = document.getElementById('state-label')!;
  private readonly focusEl = document.getElementById('focus-fill')!;
  private readonly levelLabelEl = document.getElementById('level-label')!;
  private readonly xpFillEl = document.getElementById('xp-fill')!;
  private readonly xpTextEl = document.getElementById('xp-text')!;
  private readonly bossHudEl = document.getElementById('boss-hud')!;
  private readonly bossNameLblEl = document.getElementById('boss-name-lbl')!;
  private readonly bossHpLblEl = document.getElementById('boss-hp-lbl')!;
  private readonly bossHpFillEl = document.getElementById('boss-hp-fill')!;
  private readonly langBtnEl = document.getElementById('lang-btn')!;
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
 private readonly appEl = document.getElementById('app')!;
  private readonly mainMenuEl = document.getElementById('main-menu')!;
  private readonly menuBgCanvas = document.getElementById(
    'menu-bg-canvas'
  ) as HTMLCanvasElement;
  private readonly menuBgCtx: CanvasRenderingContext2D;
  private readonly modeCardStandardEl =
    document.getElementById('mode-card-standard')!;
  private readonly modeCardDailyEl = document.getElementById('mode-card-daily')!;
  private readonly menuCallsignBtnEl =
    document.getElementById('menu-callsign-btn')!;
  private readonly menuRankBtnEl = document.getElementById('menu-rank-btn')!;
  private readonly menuLangBtnEl = document.getElementById('menu-lang-btn')!;
  private readonly menuMuteBtnEl = document.getElementById('menu-mute-btn')!;
  private readonly menuArmoryBtnEl =
    document.getElementById('menu-armory-btn')!;
  private readonly armoryOverlayEl = document.getElementById('armory-overlay')!;
  private readonly armoryContentEl = document.getElementById('armory-content')!;
  private readonly armoryProgressBadgeEl = document.getElementById(
    'armory-progress-badge'
  )!;
  private readonly armoryTabFusionsEl =
    document.getElementById('armory-tab-fusions')!;
  private readonly armoryTabModulesEl =
    document.getElementById('armory-tab-modules')!;
  private readonly armoryTabHostilesEl =
    document.getElementById('armory-tab-hostiles')!;
  private armoryTab: 'FUSIONS' | 'MODULES' | 'HOSTILES' = 'FUSIONS';
  private hasUnseenArmoryUnlock = false;
  private readonly armoryAdminBarEl =
    document.getElementById('armory-admin-bar')!;
  private adminModeEnabled =
    new URLSearchParams(window.location.search).get('admin') === '1';
  private readonly draftSlotStatusEl =
    document.getElementById('draft-slot-status')!;
  private readonly draftEquippedRowEl =
    document.getElementById('draft-equipped-row')!;
  private readonly menuIntelBtnEl = document.getElementById('menu-intel-btn')!;
  private readonly menuIntelDrawerEl =
    document.getElementById('menu-intel-drawer')!;
  private readonly pauseMenuBtnEl = document.getElementById('pause-menu-btn')!;
  private readonly gameoverMenuBtnEl =
    document.getElementById('gameover-menu-btn')!;
  private readonly pauseBtnEl = document.getElementById('pause-btn')!;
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
  private readonly rankBtnEl = document.getElementById('rank-btn')!;
  private readonly leaderboardOverlayEl = document.getElementById(
    'leaderboard-overlay'
  )!;
  private readonly closeLeaderboardBtnEl = document.getElementById(
    'close-leaderboard-btn'
  )!;
  private readonly tabDailyBtnEl = document.getElementById('tab-daily-btn')!;
  private readonly tabStandardBtnEl =
    document.getElementById('tab-standard-btn')!;
  private readonly callsignInputEl = document.getElementById(
    'callsign-input'
  ) as HTMLInputElement;
  private readonly saveCallsignBtnEl =
    document.getElementById('save-callsign-btn')!;
  private readonly rankTbodyEl = document.getElementById('rank-tbody')!;
  private readonly gameoverSyncStatusEl = document.getElementById(
    'gameover-sync-status'
  )!;
  private readonly gameoverNameRowEl =
    document.getElementById('gameover-name-row')!;
  private readonly gameoverCallsignInputEl = document.getElementById(
    'gameover-callsign-input'
  ) as HTMLInputElement;
  private readonly gameoverSubmitBtnEl = document.getElementById(
    'gameover-submit-btn'
  )!;
  private readonly gameoverRankBtnEl =
    document.getElementById('gameover-rank-btn')!;
  private readonly gameoverShareBtnEl =
    document.getElementById('gameover-share-btn')!;
  private readonly gameoverGradeEl =
    document.getElementById('gameover-grade')!;
  private shareResetTimer: number | null = null;
  private isSharing = false;
  private readonly streakBannerEl =
    document.getElementById('streak-banner')!;
  private readonly dangerVignetteEl =
    document.getElementById('danger-vignette')!;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable');
    this.ctx = context;

    const sCtx = this.slingshotCanvas.getContext('2d');
    if (!sCtx) throw new Error('Slingshot 2D context unavailable');
    this.slingshotCtx = sCtx;

    const mCtx = this.menuBgCanvas.getContext('2d');
    if (!mCtx) throw new Error('Menu background 2D context unavailable');
    this.menuBgCtx = mCtx;

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());
    window.addEventListener('pointermove', (e) => {
      if (this.state !== 'TITLE') return;
      this.menuParallax.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 26;
      this.menuParallax.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 26;
    });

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
      this.audio.playUiClick();
      this.startFromTitle();
    });
    this.modeCardStandardEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      if (this.isDailyMode) {
        this.isDailyMode = false;
        this.resetRun(false);
      }
    });
    this.modeCardDailyEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      if (!this.isDailyMode) {
        this.isDailyMode = true;
        this.resetRun(false);
      }
    });
    this.menuCallsignBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.openLeaderboard();
      window.setTimeout(() => this.callsignInputEl.focus(), 50);
    });
    this.menuArmoryBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.openArmory();
    });
    document
      .getElementById('close-armory-btn')
      ?.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.armoryOverlayEl.classList.add('hidden');
      });
    this.armoryOverlayEl.addEventListener('click', (e) => {
      if (e.target === this.armoryOverlayEl) {
        this.armoryOverlayEl.classList.add('hidden');
      }
    });
    this.armoryTabFusionsEl.addEventListener('click', () => {
      this.armoryTab = 'FUSIONS';
      this.renderArmoryContent();
    });
    this.armoryTabModulesEl.addEventListener('click', () => {
      this.armoryTab = 'MODULES';
      this.renderArmoryContent();
    });
    this.armoryTabHostilesEl.addEventListener('click', () => {
      this.armoryTab = 'HOSTILES';
      this.renderArmoryContent();
    });
    document
      .getElementById('admin-unlock-all-btn')
      ?.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.runAdminUnlockAll();
      });
    document
      .getElementById('admin-reset-locks-btn')
      ?.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.runAdminResetLocks();
      });

    (
      window as unknown as {
        vectorAdmin?: {
          unlockAll: () => void;
          resetLocks: () => void;
          grantUpgrade: (upgradeId: string) => void;
        };
      }
    ).vectorAdmin = {
      unlockAll: () => this.runAdminUnlockAll(),
      resetLocks: () => this.runAdminResetLocks(),
      grantUpgrade: (upgradeId: string) => this.runAdminGrantUpgrade(upgradeId),
    };
    this.menuRankBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.openLeaderboard();
    });
    this.menuLangBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.toggleLanguage();
    });
    this.menuMuteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      this.syncHud();
    });
    this.menuIntelBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.menuIntelDrawerEl.classList.remove('hidden');
    });
    const closeIntelModal = (): void => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.menuIntelDrawerEl.classList.add('hidden');
    };
    document
      .getElementById('close-intel-btn')
      ?.addEventListener('click', closeIntelModal);
    this.menuIntelDrawerEl.addEventListener('click', (e) => {
      if (e.target === this.menuIntelDrawerEl) {
        closeIntelModal();
      }
    });
    this.pauseMenuBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.resetRun(false);
    });
    this.gameoverMenuBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.resetRun(false);
    });
    this.restartBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.resetRun(true);
    });
    this.langBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      this.toggleLanguage();
    });
    this.muteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      this.syncHud();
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
    this.rankBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.openLeaderboard();
    });
    this.closeLeaderboardBtnEl.addEventListener('click', () => {
      this.closeLeaderboard();
    });
    this.tabDailyBtnEl.addEventListener('click', () => {
      this.leaderboardTab = 'DAILY';
      void this.refreshLeaderboardTable();
    });
    this.tabStandardBtnEl.addEventListener('click', () => {
      this.leaderboardTab = 'STANDARD';
      void this.refreshLeaderboardTable();
    });
    this.saveCallsignBtnEl.addEventListener('click', () => {
      this.callsign = saveCallsign(this.callsignInputEl.value);
      this.callsignInputEl.value = this.callsign;
      void this.syncLocalRecordsToCloud().then(() =>
        this.refreshLeaderboardTable()
      );
    });
    this.gameoverSubmitBtnEl.addEventListener('click', () => {
      this.callsign = saveCallsign(this.gameoverCallsignInputEl.value);
      this.callsignInputEl.value = this.callsign;
      void this.tryUploadCurrentRun().then(() =>
        this.syncLocalRecordsToCloud()
      );
    });
    this.gameoverRankBtnEl.addEventListener('click', () => {
      this.openLeaderboard(this.isDailyMode ? 'DAILY' : 'STANDARD');
    });
    this.gameoverShareBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playUiClick();
      void this.handleShareRun();
    });

    window.addEventListener('blur', () => this.pauseGame());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pauseGame();
    });

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT') {
        if (e.key === 'Enter') {
          if (target === this.callsignInputEl) {
            this.callsign = saveCallsign(this.callsignInputEl.value);
            void this.syncLocalRecordsToCloud().then(() =>
              this.refreshLeaderboardTable()
            );
          } else if (target === this.gameoverCallsignInputEl) {
            this.callsign = saveCallsign(this.gameoverCallsignInputEl.value);
            void this.tryUploadCurrentRun().then(() =>
              this.syncLocalRecordsToCloud()
            );
          }
        }
        return;
      }

      this.audio.unlock();
      if (e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        if (
          this.state === 'TITLE' ||
          !this.armoryOverlayEl.classList.contains('hidden')
        ) {
          e.preventDefault();
          this.adminModeEnabled = !this.adminModeEnabled;
          this.armoryAdminBarEl.classList.toggle(
            'hidden',
            !this.adminModeEnabled
          );
          if (
            this.adminModeEnabled &&
            this.armoryOverlayEl.classList.contains('hidden')
          ) {
            this.openArmory();
          }
          return;
        }
      }
      if (e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        if (
          this.state === 'TITLE' ||
          !this.armoryOverlayEl.classList.contains('hidden')
        ) {
          e.preventDefault();
          this.adminModeEnabled = !this.adminModeEnabled;
          this.armoryAdminBarEl.classList.toggle(
            'hidden',
            !this.adminModeEnabled
          );
          if (
            this.adminModeEnabled &&
            this.armoryOverlayEl.classList.contains('hidden')
          ) {
            this.openArmory();
          }
          return;
        }
      }
      if (e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        if (
          this.state === 'TITLE' ||
          !this.armoryOverlayEl.classList.contains('hidden')
        ) {
          e.preventDefault();
          this.adminModeEnabled = !this.adminModeEnabled;
          this.armoryAdminBarEl.classList.toggle(
            'hidden',
            !this.adminModeEnabled
          );
          if (
            this.adminModeEnabled &&
            this.armoryOverlayEl.classList.contains('hidden')
          ) {
            this.openArmory();
          }
          return;
        }
      }
      if (!this.armoryOverlayEl.classList.contains('hidden')) {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.armoryOverlayEl.classList.add('hidden');
        }
        return;
      }
      if (!this.menuIntelDrawerEl.classList.contains('hidden')) {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.menuIntelDrawerEl.classList.add('hidden');
        }
        return;
      }
      if (!this.leaderboardOverlayEl.classList.contains('hidden')) {
        if (e.key === 'Escape') {
          e.preventDefault();
          this.closeLeaderboard();
        }
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        if (this.state === 'TITLE') {
          this.toggleSeedMode();
        }
        return;
      }
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        this.togglePause();
        return;
      }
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

    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(480, window.innerHeight);
    this.menuBgCanvas.width = vw * dpr;
    this.menuBgCanvas.height = vh * dpr;
    this.menuBgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private toggleLanguage(): void {
    this.lang = this.lang === 'en' ? 'zh' : 'en';
    saveLang(this.lang);
    this.applyStaticTranslations();
    this.syncSeedButton();
    this.syncBuildPills();
    this.syncHud();

    if (this.state === 'PAUSED') {
      this.syncPauseOverlay();
    } else if (this.state === 'DRAFTING') {
      this.renderDraftCards();
    } else if (this.state === 'DEAD') {
      const t = I18N[this.lang];
      this.finalModeEl.textContent = this.isDailyMode
        ? `${t.protocolDaily} (${this.todayUtc})`
        : t.protocolStandard;
    }
  }

  private applyStaticTranslations(): void {
    const t = I18N[this.lang];
    this.langBtnEl.textContent = t.langBtn;
    this.pauseBtnEl.textContent = t.pauseBtn;
    this.jamBannerEl.textContent = t.jamBanner;
    this.waveBannerEl.textContent = t.overdriveBanner;

    const isZh = this.lang === 'zh';
    document.getElementById('title-kicker')!.textContent = isZh
      ? '矢量弹射动作街机'
      : 'SLINGSHOT VECTOR ACTION';
    document.getElementById('menu-tagline')!.textContent = isZh
      ? '拉弦减速 · 折射斩击 · 构筑觉醒'
      : 'PULL BACK · BEND TIME · RICOCHET';
    document.getElementById('mode-std-title')!.textContent = isZh
      ? '标准模式'
      : 'STANDARD';
    document.getElementById('mode-daily-title')!.textContent = isZh
      ? '每日挑战'
      : 'DAILY';
    document.getElementById('menu-daily-date')!.textContent = this.todayUtc.slice(5);
    document.getElementById('title-best-standard-lbl')!.textContent = isZh
      ? '最高'
      : 'BEST';
    document.getElementById('title-best-daily-lbl')!.textContent = isZh
      ? '今日'
      : 'BEST';
    document.getElementById('intel-modal-title')!.textContent = isZh
      ? '玩法说明'
      : 'HOW TO PLAY';
    document.getElementById('close-intel-btn')!.textContent = isZh
      ? '知道了'
      : 'GOT IT';
    document.getElementById('brief-ctrl-tag')!.textContent =
      t.briefingControlsTag;
    document.getElementById('brief-ctrl-desc')!.innerHTML =
      t.briefingControlsDesc;
    document.getElementById('brief-aegis-tag')!.textContent =
      t.briefingAegisTag;
    document.getElementById('brief-aegis-desc')!.innerHTML =
      t.briefingAegisDesc;
    document.getElementById('brief-threat-tag')!.textContent =
      t.briefingThreatsTag;
    document.getElementById('brief-threat-desc')!.innerHTML =
      t.briefingThreatsDesc;
    document.getElementById('start-btn-text')!.textContent = isZh
      ? '开始游戏'
      : 'PLAY';
    const armoryLabelEl = document.getElementById('menu-armory-label');
    if (armoryLabelEl) {
      armoryLabelEl.textContent = t.armoryBtn;
    }
    this.syncMenuArmoryIndicator();
    document.getElementById('armory-kicker')!.textContent = t.armoryKicker;
    document.getElementById('armory-title')!.textContent = t.armoryTitle;
    this.armoryTabFusionsEl.textContent = t.armoryTabFusions;
    this.armoryTabModulesEl.textContent = t.armoryTabModules;
    this.armoryTabHostilesEl.textContent = t.armoryTabHostiles;
    this.menuIntelBtnEl.textContent = isZh ? '玩法说明' : 'HOW TO PLAY';
    this.menuRankBtnEl.textContent = isZh ? '排行榜' : 'RANK';
    this.menuLangBtnEl.textContent = t.langBtn;
    if (!this.armoryOverlayEl.classList.contains('hidden')) {
      this.renderArmoryContent();
    }
    this.pauseMenuBtnEl.textContent = isZh ? '返回主菜单' : 'MAIN MENU';
    this.gameoverMenuBtnEl.textContent = isZh ? '返回主菜单' : 'MAIN MENU';

    document.getElementById('pause-kicker')!.textContent = t.pauseKicker;
    document.getElementById('pause-title')!.textContent = t.pauseTitle;
    document.getElementById('pause-wave-lbl')!.textContent = t.pauseWave;
    document.getElementById('pause-score-lbl')!.textContent = t.pauseScore;
    document.getElementById('pause-combo-lbl')!.textContent = t.pauseCombo;
    this.resumeBtnEl.textContent = t.resumeBtn;
    this.pauseRestartBtnEl.textContent = t.pauseRestartBtn;

    document.getElementById('draft-kicker')!.textContent = t.draftKicker;
    document.getElementById('draft-title')!.textContent = t.draftTitle;

    this.newRecordBadgeEl.textContent = t.newRecordBadge;
    document.getElementById('gameover-kicker')!.textContent = t.gameOverKicker;
    document.getElementById('gameover-title')!.textContent = t.gameOverTitle;
    document.getElementById('grade-lbl')!.textContent = t.gradeLabel;
    document.getElementById('final-score-lbl')!.textContent = t.finalScore;
    document.getElementById('final-wave-lbl')!.textContent = t.finalWave;
    document.getElementById('final-combo-lbl')!.textContent = t.finalCombo;
    document.getElementById('final-kills-lbl')!.textContent = t.finalKills;
    document.getElementById('seed-protocol-lbl')!.textContent = t.seedProtocol;
    this.restartBtnEl.textContent = t.restartBtn;

    this.rankBtnEl.textContent = t.rankBtn;
    document.getElementById('rank-kicker')!.textContent = t.rankKicker;
    document.getElementById('rank-title')!.textContent = t.rankTitle;
    document.getElementById('callsign-lbl')!.textContent = t.callsignLabel;
    this.callsignInputEl.placeholder = t.callsignPlaceholder;
    this.gameoverCallsignInputEl.placeholder = t.callsignPlaceholder;
    this.saveCallsignBtnEl.textContent = t.saveCallsignBtn;
    this.tabDailyBtnEl.textContent = t.tabDaily;
    this.tabStandardBtnEl.textContent = t.tabStandard;
    document.getElementById('col-rank')!.textContent = t.colRank;
    document.getElementById('col-player')!.textContent = t.colPlayer;
    document.getElementById('col-score')!.textContent = t.colScore;
    document.getElementById('col-wave')!.textContent = t.colWave;
    document.getElementById('col-combo')!.textContent = t.colCombo;
    document.getElementById('live-badge-lbl')!.textContent = t.liveBadge;
    this.gameoverSubmitBtnEl.textContent = t.submitScoreBtn;
    this.gameoverRankBtnEl.textContent = t.rankTitle;
    this.gameoverShareBtnEl.textContent = t.shareRunBtn;
    this.gameoverShareBtnEl.classList.remove('share-success');
    this.closeLeaderboardBtnEl.textContent = t.closeBtn;

    document.getElementById('slingshot-hint')!.textContent = t.slingshotHint;
    document.getElementById('footer-hint')!.textContent = t.footerHint;
  }

  private openLeaderboard(initialTab?: LeaderboardMode): void {
    if (
      this.state === 'IDLE' ||
      this.state === 'AIMING' ||
      this.state === 'DASHING' ||
      this.state === 'RECOVERING'
    ) {
      this.pauseGame();
    }

    if (initialTab) {
      this.leaderboardTab = initialTab;
    } else {
      this.leaderboardTab = this.isDailyMode ? 'DAILY' : 'STANDARD';
    }
    this.callsignInputEl.value = this.callsign;
    this.leaderboardOverlayEl.classList.remove('hidden');
    void this.syncLocalRecordsToCloud().then(() =>
      this.refreshLeaderboardTable()
    );

    if (!this.unsubscribeRealtime) {
      this.unsubscribeRealtime = subscribeLeaderboard(() => {
        if (!this.leaderboardOverlayEl.classList.contains('hidden')) {
          void this.refreshLeaderboardTable();
        }
      });
    }
  }

  private closeLeaderboard(): void {
    this.leaderboardOverlayEl.classList.add('hidden');
    if (this.unsubscribeRealtime) {
      this.unsubscribeRealtime();
      this.unsubscribeRealtime = null;
    }
  }

  private async refreshLeaderboardTable(): Promise<void> {
    const t = I18N[this.lang];
    this.tabDailyBtnEl.classList.toggle(
      'active',
      this.leaderboardTab === 'DAILY'
    );
    this.tabStandardBtnEl.classList.toggle(
      'active',
      this.leaderboardTab === 'STANDARD'
    );

    this.rankTbodyEl.innerHTML = `<tr><td colspan="5" class="rank-empty">${t.loadingScores}</td></tr>`;

    const { entries, error } = await fetchTopScores(
      this.leaderboardTab,
      this.todayUtc,
      10
    );

    if (error) {
      this.rankTbodyEl.innerHTML = `<tr><td colspan="5" class="rank-empty">${this.escapeHtml(error)}</td></tr>`;
      return;
    }

    if (entries.length === 0) {
      this.rankTbodyEl.innerHTML = `<tr><td colspan="5" class="rank-empty">${t.noScoresYet}</td></tr>`;
      return;
    }

    const myNameLower = this.callsign.toLowerCase();
    this.rankTbodyEl.innerHTML = entries
      .map((row, index) => {
        const rankNum = index + 1;
        const isSelf =
          myNameLower.length > 0 &&
          row.player_name.toLowerCase() === myNameLower;
        const rowClass = [
          rankNum <= 3 ? `rank-${rankNum}` : '',
          isSelf ? 'self-row' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return `<tr class="${rowClass}">
          <td>#${rankNum}</td>
          <td>${this.escapeHtml(row.player_name)}</td>
          <td title="${formatExactScore(row.score)}">${formatCompactScore(row.score)}</td>
          <td>${row.wave}</td>
          <td>x${row.max_combo}</td>
        </tr>`;
      })
      .join('');
  }

  private escapeHtml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private async tryUploadCurrentRun(): Promise<void> {
    const t = I18N[this.lang];
    if (this.lastSubmittedRun || this.score <= 0) return;

    if (!this.callsign) {
      this.gameoverSyncStatusEl.textContent = t.enterNameToPost;
      this.gameoverSyncStatusEl.classList.remove('error');
      this.gameoverNameRowEl.classList.remove('hidden');
      return;
    }

    this.gameoverNameRowEl.classList.add('hidden');
    this.gameoverSyncStatusEl.textContent = t.loadingScores;
    this.gameoverSyncStatusEl.classList.remove('error');

    const res = await submitRunScore({
      player_name: this.callsign,
      score: this.score,
      wave: this.director.wave,
      max_combo: this.maxCombo,
      kills: this.totalRunKills,
      mode: this.isDailyMode ? 'DAILY' : 'STANDARD',
      daily_date: this.isDailyMode ? this.todayUtc : null,
    });

    if (res.ok) {
      this.lastSubmittedRun = true;
      this.gameoverSyncStatusEl.textContent = `${t.scoreSynced} (${this.callsign})`;
      this.gameoverSyncStatusEl.classList.remove('error');
    } else {
      this.gameoverSyncStatusEl.textContent = res.error
        ? `${t.scoreSyncFailed} (${res.error})`
        : t.scoreSyncFailed;
      this.gameoverSyncStatusEl.classList.add('error');
      this.gameoverNameRowEl.classList.remove('hidden');
    }
  }

  private async syncLocalRecordsToCloud(): Promise<void> {
    if (!this.callsign) return;

    if (this.records.highScore > 0) {
      await submitRunScore({
        player_name: this.callsign,
        score: this.records.highScore,
        wave: 1,
        max_combo: 0,
        kills: 0,
        mode: 'STANDARD',
        daily_date: null,
      });
    }

    if (this.records.dailyBestScore > 0) {
      await submitRunScore({
        player_name: this.callsign,
        score: this.records.dailyBestScore,
        wave: 1,
        max_combo: 0,
        kills: 0,
        mode: 'DAILY',
        daily_date: this.todayUtc,
      });
    }
  }

  private toggleSeedMode(): void {
    if (this.state !== 'TITLE') return;
    this.isDailyMode = !this.isDailyMode;
    this.resetRun(false);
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
    const t = I18N[this.lang];
    this.pauseWaveEl.textContent = String(this.director.wave);
    this.pauseScoreEl.textContent = formatCompactScore(this.score);
    this.pauseScoreEl.title = formatExactScore(this.score);
    this.pauseComboEl.textContent = `x${this.combo}`;
    this.pauseMuteBtnEl.textContent = this.audio.isMuted()
      ? t.pauseMuteOff
      : t.pauseMuteOn;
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

    this.playerLevel = 1;
    this.currentXp = 0;
    this.pendingLevelUps = 0;
    this.xpOrbs = [];
    this.waveClearVacuumActive = false;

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
    this.lastSubmittedRun = false;
    this.anchorJamActive = false;
    this.waveBannerTimer = 0;
    this.dangerProximity = 0;

    this.orbitalAngle = 0;
    this.chronoFreezeTimer = 0;
    this.slingshotTension = 0;
    this.launchSnapTimer = 0;
    this.thrustPulseRings = [];
    this.enemies = [];
    this.trail = [];
    this.thermalNodes = [];
    this.shockwaves = [];
    this.particles = [];
    this.floatingTexts = [];
    this.lightningArcs = [];
    this.railBeams = [];
    this.voidVortices = [];
    this.streakBannerTimer = 0;
    this.gameoverAnimTimer = 0;
    this.streakBannerEl.classList.add('hidden');
    this.dangerVignetteEl.style.boxShadow =
      'inset 0 0 42px rgba(255, 42, 84, 0)';
    this.initAttractVectors();

    this.titleBestStandardEl.textContent = formatCompactScore(
      this.records.highScore
    );
    this.titleBestStandardEl.title = formatExactScore(this.records.highScore);
    this.titleBestDailyEl.textContent = formatCompactScore(
      this.records.dailyBestScore
    );
    this.titleBestDailyEl.title = formatExactScore(this.records.dailyBestScore);

    this.mainMenuEl.classList.toggle('hidden', autoStart);
    this.appEl.classList.toggle('hidden', !autoStart);
    this.pauseOverlayEl.classList.add('hidden');
    if (autoStart) {
      this.handleResize();
    }
    this.draftOverlayEl.classList.add('hidden');
    this.gameoverOverlayEl.classList.add('hidden');
    this.newRecordBadgeEl.classList.add('hidden');

    this.applyStaticTranslations();
    this.syncSeedButton();
    this.syncBuildPills();
    this.director.reset(this.rng);
    this.syncHud();
  }

  private initAttractVectors(): void {
    const palette = ['#00F0FF', '#FF2A54', '#FFB800', '#A855F7'];
    this.attractVectors = Array.from({ length: 14 }, (_, idx) => {
      const angle = (Math.PI * 2 * idx) / 14;
      const speed = 26 + (idx % 4) * 14;
      return {
        x: 90 + ((idx * 137) % (LOGICAL_SIZE - 180)),
        y: 90 + ((idx * 251) % (LOGICAL_SIZE - 180)),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        angle,
        spin: (idx % 2 === 0 ? 1 : -1) * (0.6 + (idx % 3) * 0.35),
        size: 10 + (idx % 3) * 4,
        color: palette[idx % palette.length],
      };
    });
  }

  private computeRunGrade(): { grade: string; color: string } {
    if (this.score >= 45000 || this.director.wave >= 15) {
      return { grade: 'S+', color: '#FFB800' };
    }
    if (this.score >= 25000 || this.director.wave >= 11) {
      return { grade: 'S', color: '#FFB800' };
    }
    if (this.score >= 12000 || this.director.wave >= 7) {
      return { grade: 'A', color: '#00F0FF' };
    }
    if (this.score >= 5000 || this.director.wave >= 4) {
      return { grade: 'B', color: '#A855F7' };
    }
    if (this.score >= 1500 || this.director.wave >= 2) {
      return { grade: 'C', color: '#E2E8F0' };
    }
    return { grade: 'D', color: '#94A3B8' };
  }

  private buildRunShareData(): RunShareData {
    const evalResult = this.computeRunGrade();
    const buildLabels: string[] = [];

    for (const [id, count] of this.ownedUpgrades.entries()) {
      const def = UPGRADE_POOL.find((u) => u.id === id);
      if (!def) continue;
      const label = this.lang === 'zh' ? def.nameZh : def.name;
      buildLabels.push(count > 1 ? `${label} x${count}` : label);
    }

    return {
      score: this.score,
      wave: this.director.wave,
      maxCombo: this.maxCombo,
      kills: this.totalRunKills,
      grade: evalResult.grade,
      gradeColor: evalResult.color,
      isDailyMode: this.isDailyMode,
      todayUtc: this.todayUtc,
      callsign: this.callsign,
      lang: this.lang,
      buildLabels,
    };
  }

  private async handleShareRun(): Promise<void> {
    if (this.isSharing) return;
    this.isSharing = true;

    try {
      const t = I18N[this.lang];
      const outcome = await shareOrCopyRunCard(this.buildRunShareData());

      if (this.shareResetTimer !== null) {
        window.clearTimeout(this.shareResetTimer);
      }

      this.gameoverShareBtnEl.textContent =
        outcome === 'SHARED'
          ? t.shareShared
          : outcome === 'COPIED_IMAGE'
            ? t.shareCopiedImg
            : t.shareSavedImg;
      this.gameoverShareBtnEl.classList.add('share-success');

      this.shareResetTimer = window.setTimeout(() => {
        this.gameoverShareBtnEl.textContent = I18N[this.lang].shareRunBtn;
        this.gameoverShareBtnEl.classList.remove('share-success');
        this.shareResetTimer = null;
      }, 2200);
    } finally {
      this.isSharing = false;
    }
  }

  private syncSeedButton(): void {
    const t = I18N[this.lang];
    if (this.isDailyMode) {
      this.seedModeBtnEl.textContent = `${t.modeDaily} (${this.todayUtc.slice(5)})`;
      this.seedModeBtnEl.classList.add('daily-active');
    } else {
      this.seedModeBtnEl.textContent = t.modeStandard;
      this.seedModeBtnEl.classList.remove('daily-active');
    }
    this.modeCardStandardEl.classList.toggle('active', !this.isDailyMode);
    this.modeCardDailyEl.classList.toggle('active', this.isDailyMode);
  }

  private startFromTitle(): void {
    if (this.state !== 'TITLE') return;
    this.mainMenuEl.classList.add('hidden');
    this.appEl.classList.remove('hidden');
    this.state = 'IDLE';
    this.handleResize();
  }


  private getActiveFusions() {
    return FUSION_RECIPES.filter(
      (r) =>
        (this.ownedUpgrades.get(r.components[0]) ?? 0) > 0 &&
        (this.ownedUpgrades.get(r.components[1]) ?? 0) > 0
    );
  }

  private syncBuildPills(): void {
    const t = I18N[this.lang];
    this.buildPillsEl.innerHTML = '';

    const usedSlots = this.ownedUpgrades.size;
    const counter = document.createElement('span');
    counter.className = `slot-counter-badge${usedSlots >= MAX_CORE_SLOTS ? ' full' : ''}`;
    counter.textContent = `${t.slotsLabel} ${usedSlots}/${MAX_CORE_SLOTS}`;
    this.buildPillsEl.appendChild(counter);

    const activeFusions = this.getActiveFusions();
    for (const f of activeFusions) {
      const pill = document.createElement('span');
      pill.className = 'build-pill fusion-pill';
      pill.textContent =
        this.lang === 'zh' ? `★ ${f.nameZh}` : `★ ${f.name}`;
      this.buildPillsEl.appendChild(pill);
    }

    const entries = Array.from(this.ownedUpgrades.entries());
    for (let slotIdx = 0; slotIdx < MAX_CORE_SLOTS; slotIdx++) {
      const entry = entries[slotIdx];
      const pill = document.createElement('span');
      if (!entry) {
        pill.className = 'build-pill empty-slot';
        pill.textContent = `[ ${t.emptySlotLabel} ]`;
      } else {
        const [id, count] = entry;
        const def = UPGRADE_POOL.find((u) => u.id === id);
        const label = def
          ? this.lang === 'zh'
            ? def.nameZh
            : def.name
          : id;
        const maxS = def?.maxStacks ?? count;
        const pips = '▪'.repeat(count) + '▫'.repeat(Math.max(0, maxS - count));
        pill.className = 'build-pill';
        pill.innerHTML = `${this.escapeHtml(label)}<span class="rank-pips">${pips}</span>`;
      }
      this.buildPillsEl.appendChild(pill);
    }
  }

  private syncMenuArmoryIndicator(): void {
    const equippedId = this.records?.equippedSkin ?? 'VECTOR_CYAN';
    const unlockedCount = this.records?.unlockedFusions.length ?? 0;
    const skin =
      SKIN_CATALOG.find((s) => s.id === equippedId) ?? SKIN_CATALOG[0];

    const swatchEl = document.getElementById('menu-armory-swatch');
    const badgeEl = document.getElementById('menu-armory-badge');
    if (swatchEl) {
      swatchEl.style.background = skin.accentColor;
      swatchEl.style.boxShadow = `0 0 8px ${skin.accentColor}`;
    }
    if (badgeEl) {
      badgeEl.textContent = this.hasUnseenArmoryUnlock
        ? 'NEW'
        : `${unlockedCount}/${FUSION_RECIPES.length}`;
      badgeEl.classList.toggle('is-new', this.hasUnseenArmoryUnlock);
    }
  }

  private runAdminUnlockAll(): void {
    this.records = adminUnlockAll(this.todayUtc);
    this.hasUnseenArmoryUnlock = false;
    this.syncMenuArmoryIndicator();
    if (!this.armoryOverlayEl.classList.contains('hidden')) {
      this.renderArmoryContent();
    }
  }

  private runAdminResetLocks(): void {
    this.records = adminResetUnlocks(this.todayUtc);
    this.hasUnseenArmoryUnlock = false;
    this.syncMenuArmoryIndicator();
    if (!this.armoryOverlayEl.classList.contains('hidden')) {
      this.renderArmoryContent();
    }
  }

  private runAdminGrantUpgrade(upgradeId: string): void {
    const def = UPGRADE_POOL.find((u) => u.id === upgradeId);
    if (!def) return;
    const prev = this.ownedUpgrades.get(def.id) ?? 0;
    this.ownedUpgrades.set(def.id, Math.min(def.maxStacks, prev + 1));
    this.build = computeBuildStats(this.ownedUpgrades);
    if (def.id === 'AEGIS_REACTOR') {
      this.armorCharges = Math.min(
        this.build.maxArmorCharges,
        this.armorCharges + 1
      );
    }
    this.syncBuildPills();
  }

  private openArmory(): void {
    this.records = loadRecords(this.todayUtc);
    this.hasUnseenArmoryUnlock = false;
    this.armoryAdminBarEl.classList.toggle('hidden', !this.adminModeEnabled);
    this.syncMenuArmoryIndicator();
    this.renderArmoryContent();
    this.armoryOverlayEl.classList.remove('hidden');
  }

  private renderArmoryContent(): void {
    const t = I18N[this.lang];
    const isZh = this.lang === 'zh';

    this.armoryTabFusionsEl.classList.toggle(
      'active',
      this.armoryTab === 'FUSIONS'
    );
    this.armoryTabModulesEl.classList.toggle(
      'active',
      this.armoryTab === 'MODULES'
    );
    this.armoryTabHostilesEl.classList.toggle(
      'active',
      this.armoryTab === 'HOSTILES'
    );

    this.armoryProgressBadgeEl.textContent = `${this.records.unlockedFusions.length} / ${FUSION_RECIPES.length}`;

    if (this.armoryTab === 'FUSIONS') {
      const fusionCards = FUSION_RECIPES.map((recipe) => {
        const unlocked = this.records.unlockedFusions.includes(recipe.id);
        const compA = UPGRADE_POOL.find((u) => u.id === recipe.components[0]);
        const compB = UPGRADE_POOL.find((u) => u.id === recipe.components[1]);
        const compALabel = compA ? (isZh ? compA.nameZh : compA.name) : recipe.components[0];
        const compBLabel = compB ? (isZh ? compB.nameZh : compB.name) : recipe.components[1];
        const skin = SKIN_CATALOG.find((s) => s.id === recipe.rewardSkinId)!;
        const skinUnlocked = this.records.unlockedSkins.includes(skin.id);
        const isEquipped = this.records.equippedSkin === skin.id;

        const title = unlocked
          ? isZh
            ? recipe.nameZh
            : recipe.name
          : '??? // ENCRYPTED';
        const desc = unlocked
          ? isZh
            ? recipe.descZh
            : recipe.desc
          : isZh
            ? '在单局内同时持有以上两项核心模组即可自动合成并永久解锁该配方与专属拖尾特效。'
            : 'Equip both core modules in a single run to synthesize and permanently unlock this fusion & trail FX.';

        return `<div class="armory-card ${unlocked ? 'unlocked' : 'locked'}">
          <div class="armory-card-head">
            <span class="armory-card-title">${this.escapeHtml(title)}</span>
            <span class="armory-formula">${this.escapeHtml(compALabel)} + ${this.escapeHtml(compBLabel)}</span>
          </div>
          <p class="armory-desc">${this.escapeHtml(desc)}</p>
          <div class="armory-fx-bar">
            <span>
              <i class="skin-swatch" style="background:${skin.accentColor};box-shadow:0 0 8px ${skin.accentColor}"></i>
              ${isZh ? `奖励拖尾：${skin.nameZh}` : `REWARD FX: ${skin.name}`}
            </span>
            ${
              skinUnlocked
                ? `<button type="button" class="hud-btn ${isEquipped ? 'rank-highlight' : ''}" data-equip-skin="${skin.id}">
                    ${isEquipped ? t.skinEquippedLabel : t.skinEquipBtn}
                  </button>`
                : `<span style="color:#64748b">${t.skinLockedLabel}</span>`
            }
          </div>
        </div>`;
      }).join('');

      const defaultSkin = SKIN_CATALOG[0];
      const isDefaultEquipped = this.records.equippedSkin === 'VECTOR_CYAN';
      const defaultCard = `<div class="armory-card unlocked">
        <div class="armory-card-head">
          <span class="armory-card-title">
            <i class="skin-swatch" style="background:${defaultSkin.accentColor};box-shadow:0 0 8px ${defaultSkin.accentColor}"></i>
            ${isZh ? defaultSkin.nameZh : defaultSkin.name}
          </span>
          <button type="button" class="hud-btn ${isDefaultEquipped ? 'rank-highlight' : ''}" data-equip-skin="VECTOR_CYAN">
            ${isDefaultEquipped ? t.skinEquippedLabel : t.skinEquipBtn}
          </button>
        </div>
        <p class="armory-desc">${isZh ? defaultSkin.unlockHintZh : defaultSkin.unlockHint}</p>
      </div>`;

      this.armoryContentEl.innerHTML = defaultCard + fusionCards;
      this.armoryContentEl
        .querySelectorAll<HTMLButtonElement>('[data-equip-skin]')
        .forEach((btn) => {
          btn.addEventListener('click', () => {
            const skinId = btn.dataset.equipSkin as SkinId | undefined;
            if (!skinId) return;
            this.audio.unlock();
            this.audio.playUiClick();
            this.records = setEquippedSkin(skinId, this.todayUtc);
            this.syncMenuArmoryIndicator();
            this.renderArmoryContent();
          });
        });
      return;
    }

    if (this.armoryTab === 'MODULES') {
      this.armoryContentEl.innerHTML = UPGRADE_POOL.map((mod) => {
        const title = isZh ? mod.nameZh : mod.name;
        const desc = isZh ? mod.descZh : mod.desc;
        const pairings = FUSION_RECIPES.filter((r) =>
          r.components.includes(mod.id)
        )
          .map((r) => (isZh ? r.nameZh : r.name))
          .join(' · ');

        return `<div class="armory-card unlocked">
          <div class="armory-card-head">
            <span class="armory-card-title">${this.escapeHtml(title)}</span>
            <span class="armory-formula">${t.rarity[mod.rarity]} · MAX ${mod.maxStacks}</span>
          </div>
          <p class="armory-desc">${this.escapeHtml(desc)}</p>
          <div class="armory-fx-bar">
            <span style="color:var(--cyan)">${isZh ? `可合成：${pairings}` : `FUSES INTO: ${pairings}`}</span>
          </div>
        </div>`;
      }).join('');
      return;
    }

    const hostiles = [
      {
        key: 'DRONE',
        nameEn: 'VECTOR DRONE',
        nameZh: '矢量追踪体',
        descEn: 'Standard pursuit unit. Intercept directly or chain multiple drones in a single dash.',
        descZh: '基础追踪单位，直线逼近玩家。适合作为连击跳板一串多收割。',
      },
      {
        key: 'AEGIS',
        nameEn: 'AEGIS GUARD',
        nameZh: '神盾装甲兵',
        descEn: 'Frontal amber shield deflects dashes. Strike the shield once to shatter it with zero stun, or wall-bank behind.',
        descZh: '正面金色护盾可格挡斩击。正面劈砍一击震碎护盾且无硬直，也可利用墙壁反弹绕背击杀。',
      },
      {
        key: 'SNIPER',
        nameEn: 'RAIL SNIPER',
        nameZh: '激光狙击手',
        descEn: 'Locks a crimson sightline across the arena before firing. Cut before lock completes.',
        descZh: '锁定红色激光瞄准线后瞬间狙击，需在激光锁定完成前优先斩杀。',
      },
      {
        key: 'SPLITTER',
        nameEn: 'MITOSIS SPLITTER',
        nameZh: '分裂增殖体',
        descEn: 'Divides into two high-speed mini shards upon destruction. Keep dash momentum to sweep shards.',
        descZh: '被斩杀后会分裂出两枚高速小碎片，建议保留高连击或利用范围技能清扫。',
      },
      {
        key: 'ANCHOR',
        nameEn: 'NULL ANCHOR',
        nameZh: '干扰力场锚点',
        descEn: 'Projects a jamming field that disables bullet-time slow-mo while you aim inside its perimeter.',
        descZh: '释放白色干扰力场，身处圈内拉弦瞄准时子弹时间减速效果将完全失效。',
      },
      {
        key: 'BOSS',
        nameEn: 'WARDEN / OVERLORD CORE',
        nameZh: '波次首领核心',
        descEn: 'Spawns every 5 waves with rotating armor plates and phase-2 overdrive.',
        descZh: '每 5 波降临的巨型首领，拥有旋转装甲板与半血暴走二阶段。',
      },
    ];

    this.armoryContentEl.innerHTML = hostiles
      .map((h) => {
        const count = this.records.enemyKills[h.key] ?? 0;
        return `<div class="armory-card unlocked">
          <div class="armory-card-head">
            <span class="armory-card-title">${isZh ? h.nameZh : h.nameEn}</span>
            <span class="armory-formula">${isZh ? `累计击杀：${count}` : `KILLS: ${count}`}</span>
          </div>
          <p class="armory-desc">${isZh ? h.descZh : h.descEn}</p>
        </div>`;
      })
      .join('');
  }

  private spawnXpOrbs(origin: Vec2, totalXp: number): void {
    if (totalXp <= 0) return;
    const orbCount = totalXp >= 100 ? 8 : totalXp >= 30 ? 3 : totalXp >= 20 ? 2 : 1;
    const baseVal = Math.floor(totalXp / orbCount);
    const remainder = totalXp % orbCount;

    for (let i = 0; i < orbCount; i++) {
      const angle = (Math.PI * 2 * i) / orbCount + Math.random() * 0.8;
      const speed = 75 + Math.random() * 110;
      this.xpOrbs.push({
        x: origin.x,
        y: origin.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        value: baseVal + (i < remainder ? 1 : 0),
        age: 0,
        autoVacuum: false,
      });
    }
  }

  private updateXpOrbs(simDt: number): void {
    if (this.xpOrbs.length === 0) return;

    const magnetRadius =
      this.state === 'DASHING' ? XP_MAGNET_DASH_RADIUS : XP_MAGNET_IDLE_RADIUS;

    for (let i = this.xpOrbs.length - 1; i >= 0; i--) {
      const orb = this.xpOrbs[i];
      orb.age += simDt;

      const dx = this.playerPos.x - orb.x;
      const dy = this.playerPos.y - orb.y;
      const dist = Math.hypot(dx, dy) || 1;

      if (orb.autoVacuum || (orb.age >= 0.14 && dist <= magnetRadius)) {
        const pullSpeed = orb.autoVacuum
          ? 980
          : 540 + (1 - Math.min(1, dist / magnetRadius)) * 380;
        orb.vx = (dx / dist) * pullSpeed;
        orb.vy = (dy / dist) * pullSpeed;
      } else {
        const friction = Math.pow(0.015, simDt);
        orb.vx *= friction;
        orb.vy *= friction;
      }

      orb.x = Math.max(
        this.bounds.minX,
        Math.min(this.bounds.maxX, orb.x + orb.vx * simDt)
      );
      orb.y = Math.max(
        this.bounds.minY,
        Math.min(this.bounds.maxY, orb.y + orb.vy * simDt)
      );

      if (dist <= XP_PICKUP_RADIUS) {
        this.grantXp(orb.value);
        this.xpOrbs.splice(i, 1);
      }
    }
  }

  private grantXp(amount: number): void {
    this.currentXp += amount;
    let leveledUp = false;

    while (this.currentXp >= xpRequiredForLevel(this.playerLevel)) {
      this.currentXp -= xpRequiredForLevel(this.playerLevel);
      this.playerLevel++;
      this.pendingLevelUps++;
      leveledUp = true;
    }

    if (leveledUp) {
      this.audio.playDraftPick();
      this.spawnShockwave(this.playerPos, 110, '#10B981');
      this.spawnFloatingText(
        this.playerPos,
        I18N[this.lang].levelUpPopup(this.playerLevel),
        '#34D399',
        26
      );
    }
  }

  private openLevelUpDraft(): void {
    if (this.pendingLevelUps <= 0) return;

    const choices = rollUpgradeChoices(this.rng, this.ownedUpgrades, 3);
    if (choices.length === 0) {
      this.pendingLevelUps = 0;
      return;
    }

    this.state = 'DRAFTING';
    this.input.forceClear();
    this.clearSlingshotState();
    this.loop.timeScale = 1.0;
    this.audio.setTimeScale(1.0);
    this.currentDraftChoices = choices;
    this.renderDraftCards();
    this.draftOverlayEl.classList.remove('hidden');
  }

  private renderDraftCards(): void {
    const t = I18N[this.lang];
    const isZh = this.lang === 'zh';
    this.draftCardsEl.innerHTML = '';

    const usedSlots = this.ownedUpgrades.size;
    const isFull = usedSlots >= MAX_CORE_SLOTS;
    this.draftSlotStatusEl.className = `draft-slot-status${isFull ? ' full' : ''}`;
    this.draftSlotStatusEl.textContent = isFull
      ? `${t.slotsLabel} ${usedSlots} / ${MAX_CORE_SLOTS} · ${t.slotsFullTag}`
      : `${t.slotsLabel} ${usedSlots} / ${MAX_CORE_SLOTS}`;

    this.draftEquippedRowEl.innerHTML = '';
    const entries = Array.from(this.ownedUpgrades.entries());
    for (let s = 0; s < MAX_CORE_SLOTS; s++) {
      const entry = entries[s];
      const chip = document.createElement('span');
      if (!entry) {
        chip.className = 'build-pill empty-slot';
        chip.textContent = `[ ${t.emptySlotLabel} ]`;
      } else {
        const def = UPGRADE_POOL.find((u) => u.id === entry[0]);
        const label = def ? (isZh ? def.nameZh : def.name) : entry[0];
        chip.className = 'build-pill';
        chip.textContent = `${label} Lv.${entry[1]}`;
      }
      this.draftEquippedRowEl.appendChild(chip);
    }

    this.currentDraftChoices.forEach((upg, idx) => {
      const ownedCount = this.ownedUpgrades.get(upg.id) ?? 0;
      const title = isZh ? upg.nameZh : upg.name;
      const desc = isZh ? upg.descZh : upg.desc;
      const footerText = upg.isRepeatableOverclock
        ? `${t.lvlPrefix} ${this.playerLevel}`
        : `${t.rankLabel} ${ownedCount + 1} / ${upg.maxStacks}`;

      const completedFusions = upg.isRepeatableOverclock
        ? []
        : getFusionCompletionsForSkill(upg.id, this.ownedUpgrades);
      const fusionTagHtml =
        completedFusions.length > 0
          ? `<div class="fusion-callout">${t.fusionSynergyTag}: ${completedFusions
              .map((f) => (isZh ? f.nameZh : f.name))
              .join(' / ')}</div>`
          : '';

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `draft-card rarity-${upg.rarity}${completedFusions.length > 0 ? ' fusion-ready' : ''}`;
      card.innerHTML = `
        <div>
          <div class="card-top-row">
            <span class="card-rarity">${t.rarity[upg.rarity]}</span>
            <span class="card-hotkey">[${idx + 1}]</span>
          </div>
          <div class="card-name">${title}</div>
          <p class="card-desc">${desc}</p>
          ${fusionTagHtml}
        </div>
        <div class="card-stack">${footerText}</div>
      `;
      card.addEventListener('click', () => this.selectUpgrade(upg));
      this.draftCardsEl.appendChild(card);
    });
  }

  private selectUpgrade(upg: UpgradeDef): void {
    if (this.state !== 'DRAFTING') return;

    this.audio.playDraftPick();
    this.pendingLevelUps = Math.max(0, this.pendingLevelUps - 1);

    if (upg.isRepeatableOverclock) {
      if (upg.id === 'OC_SCORE_SURGE') {
        this.score += 4500;
        this.focus = this.build.focusMax;
      } else if (upg.id === 'OC_EMERGENCY_SHIELD') {
        this.armorCharges = Math.min(3, this.armorCharges + 1);
        this.score += 2000;
      } else if (upg.id === 'OC_CHRONO_NOVA') {
        this.chronoFreezeTimer = Math.max(this.chronoFreezeTimer, 2.2);
        this.score += 2500;
        this.spawnShockwave(this.playerPos, 260, '#00F0FF');
      }
    } else {
      const prevStacks = this.ownedUpgrades.get(upg.id) ?? 0;
      this.ownedUpgrades.set(upg.id, prevStacks + 1);
      this.build = computeBuildStats(this.ownedUpgrades);

      for (const fusion of this.getActiveFusions()) {
        const res = recordFusionUnlock(
          fusion.id,
          fusion.rewardSkinId,
          this.todayUtc
        );
        this.records = res.records;
        if (res.newlyUnlocked) {
          this.hasUnseenArmoryUnlock = true;
          this.syncMenuArmoryIndicator();
          const fName = this.lang === 'zh' ? fusion.nameZh : fusion.name;
          this.spawnShockwave(this.playerPos, 210, '#FFB800');
          this.spawnFloatingText(
            this.playerPos,
            I18N[this.lang].fusionUnlockedPopup(fName),
            '#FDE047',
            22
          );
        }
      }

      if (upg.id === 'AEGIS_REACTOR') {
        this.armorCharges = Math.min(
          this.build.maxArmorCharges,
          this.armorCharges + 1
        );
        this.focus = Math.min(this.build.focusMax, this.focus + 25);
      }
    }

    this.syncBuildPills();
    this.draftOverlayEl.classList.add('hidden');
    this.currentDraftChoices = [];

    if (this.pendingLevelUps > 0) {
      this.openLevelUpDraft();
    } else {
      this.state = 'IDLE';
      this.syncHud();
    }
  }

  private advanceToNextWave(): void {
    const t = I18N[this.lang];
    this.spawnFloatingText(
      this.playerPos,
      t.waveClearPopup(this.director.wave),
      '#00F0FF',
      28
    );

    const nextWave = this.director.wave + 1;

    if (
      this.build.maxArmorCharges > 0 &&
      nextWave % 2 === 0 &&
      this.armorCharges < this.build.maxArmorCharges
    ) {
      this.armorCharges++;
    }

    if (nextWave === 16) {
      this.waveBannerTimer = 3.5;
    } else if (this.director.isBossWave(nextWave)) {
      this.spawnFloatingText(
        { x: LOGICAL_SIZE / 2, y: 240 },
        t.bossIncomingPopup,
        '#FFB800',
        26
      );
    }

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
      this.spawnFloatingText(
        this.playerPos,
        I18N[this.lang].armorBlockPopup,
        '#00F0FF',
        28
      );
      this.focus = Math.min(this.build.focusMax, this.focus + 50);

      if (this.build.shieldNovaRadius > 0) {
        this.spawnShockwave(
          this.playerPos,
          this.build.shieldNovaRadius,
          '#FFB800'
        );
        if (this.build.hasSolarFlareFusion) {
          for (let k = 0; k < 8; k++) {
            const a = (Math.PI * 2 * k) / 8;
            this.thermalNodes.push({
              x: Math.max(
                this.bounds.minX,
                Math.min(this.bounds.maxX, this.playerPos.x + Math.cos(a) * 68)
              ),
              y: Math.max(
                this.bounds.minY,
                Math.min(this.bounds.maxY, this.playerPos.y + Math.sin(a) * 68)
              ),
              life: this.build.thermalLife,
              maxLife: this.build.thermalLife,
            });
          }
        }
        for (const target of this.enemies) {
          if (!target.alive || target.type === 'BOSS') continue;
          if (
            Math.hypot(
              target.pos.x - this.playerPos.x,
              target.pos.y - this.playerPos.y
            ) <=
            this.build.shieldNovaRadius + target.radius
          ) {
            this.killEnemy(target, { x: 0, y: -1 }, false);
          }
        }
      }

      this.enemies.forEach((e, idx) => {
        if (!e.alive || e.type === 'BOSS') return;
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

    this.finalScoreEl.textContent = formatCompactScore(this.score, 100_000_000);
    this.finalScoreEl.title = formatExactScore(this.score);
    this.finalWaveEl.textContent = String(this.director.wave);
    prepareRunCard(this.buildRunShareData());
    this.finalComboEl.textContent = `x${this.maxCombo}`;
    this.finalKillsEl.textContent = String(this.totalRunKills);
    const t = I18N[this.lang];
    this.finalModeEl.textContent = this.isDailyMode
      ? `${t.protocolDaily} (${this.todayUtc})`
      : t.protocolStandard;

    const evalResult = this.computeRunGrade();
    this.gameoverGradeEl.textContent = evalResult.grade;
    this.gameoverGradeEl.style.color = evalResult.color;
    this.gameoverGradeEl.parentElement!.style.borderColor = evalResult.color;

    this.gameoverAnimTimer = this.score > 0 ? 0.65 : 0;
    if (this.score > 0) {
      this.finalScoreEl.textContent = '0';
    }

    this.gameoverCallsignInputEl.value = this.callsign;
    this.gameoverOverlayEl.classList.remove('hidden');

    if (this.score > 0) {
      void this.tryUploadCurrentRun();
    } else {
      this.gameoverSyncStatusEl.textContent = t.noScoresYet;
      this.gameoverNameRowEl.classList.add('hidden');
    }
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
     this.queuedHoldAim = true;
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

      const pullX = pos.x - this.slingshotAnchor.x;
      const pullY = pos.y - this.slingshotAnchor.y;
      const dist = Math.hypot(pullX, pullY);
      this.slingshotPullDist = dist;

      if (dist >= SLINGSHOT_DEADZONE_PX) {
        this.slingshotDir = { x: -pullX / dist, y: -pullY / dist };
      } else {
        this.slingshotDir = null;
      }

      if (this.state === 'IDLE' && this.queuedHoldAim && dist >= SLINGSHOT_DEADZONE_PX) {
     this.enterAimState();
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

    const releaseTension = this.slingshotTension;
    this.slingshotTension = 0;
    this.launchSnapTimer = 0.18;

    const skinColor = this.getEquippedSkinColor();
    this.dashDir = { ...dir };
    this.facingDir = { ...dir };
    this.dashDistRemaining = this.build.dashMaxDist;
    this.dashKills = 0;

    this.addShake(dir, 7 + releaseTension * 7);
    this.spawnShockwave(
      this.playerPos,
      85 + releaseTension * 65,
      releaseTension >= 0.85 ? '#FFB800' : skinColor
    );
    this.spawnShockwave(this.playerPos, 46 + releaseTension * 24, '#FFFFFF');
    this.thrustPulseRings.push({
      x: this.playerPos.x,
      y: this.playerPos.y,
      dir: { ...dir },
      tension: Math.max(0.35, releaseTension),
      life: 0.24,
      maxLife: 0.24,
      color: releaseTension >= 0.85 ? '#FFB800' : skinColor,
    });
    this.spawnLaunchExhaust(this.playerPos, dir, releaseTension, skinColor);

    if (this.build.phantomSideAngles.length > 0) {
      const baseAngle = Math.atan2(dir.y, dir.x);
      for (const deg of this.build.phantomSideAngles) {
        const phantomAngle = baseAngle + (deg * Math.PI) / 180;
        const phantomDir = {
          x: Math.cos(phantomAngle),
          y: Math.sin(phantomAngle),
        };
        const phantomStep = advanceUntilWall(
          this.playerPos,
          phantomDir,
          this.build.dashMaxDist * 0.78,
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
          const ratio = s / steps;
          this.trail.push({
            x:
              this.playerPos.x +
              (phantomStep.endPos.x - this.playerPos.x) * ratio,
            y:
              this.playerPos.y +
              (phantomStep.endPos.y - this.playerPos.y) * ratio,
            alpha: 0.75,
            breakBefore: s === 0,
          });
        }
      }
    }
  }

  private transitionToIdle(): void {
    if (this.state === 'DEAD' || this.state === 'DRAFTING') return;
    this.state = 'IDLE';

    if (this.pendingLevelUps > 0 && !this.waveClearVacuumActive) {
      this.openLevelUpDraft();
      return;
    }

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
            : e.type === 'BOSS' &&
                e.bossShieldAngles.length > 0 &&
                !this.build.hasAegisBreaker
              ? (dir: Vec2) => findBlockingBossPlate(e, dir) !== -1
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
      if (!enemy.alive || enemy.type === 'BOSS') continue;
      const dist = Math.hypot(enemy.pos.x - origin.x, enemy.pos.y - origin.y);
      if (dist <= radius + enemy.radius) {
        enemy.laserTargetEnd = null;
        this.killEnemy(enemy, { x: 0, y: -1 });
      }
    }
  }

  private triggerArcLightning(origin: Vec2, maxTargets: number): void {
    let currentOrigin = { ...origin };
    const hitIds = new Set<number>();

    for (let hop = 0; hop < maxTargets; hop++) {
      let closest: EnemyEntity | null = null;
      let bestDist = 215;

      for (const candidate of this.enemies) {
        if (!candidate.alive || hitIds.has(candidate.id)) continue;
        const d = Math.hypot(
          candidate.pos.x - currentOrigin.x,
          candidate.pos.y - currentOrigin.y
        );
        if (d < bestDist) {
          bestDist = d;
          closest = candidate;
        }
      }

      if (!closest) break;
      hitIds.add(closest.id);

      const pts: Vec2[] = [{ ...currentOrigin }];
      for (let s = 1; s <= 3; s++) {
        const t = s / 4;
        const midX = currentOrigin.x + (closest.pos.x - currentOrigin.x) * t;
        const midY = currentOrigin.y + (closest.pos.y - currentOrigin.y) * t;
        pts.push({
          x: midX + (Math.random() - 0.5) * 34,
          y: midY + (Math.random() - 0.5) * 34,
        });
      }
      pts.push({ ...closest.pos });
      this.lightningArcs.push({ points: pts, life: 0.24, maxLife: 0.24 });

      currentOrigin = { ...closest.pos };
      if (closest.type === 'BOSS') {
        this.damageBossCore(closest, { x: 0, y: -1 }, 1);
      } else {
        this.killEnemy(closest, { x: 0, y: -1 }, false);
      }
    }
  }

  private damageBossCore(
    boss: EnemyEntity,
    impactDir: Vec2,
    damage: number
  ): void {
    if (!boss.alive || boss.type !== 'BOSS') return;
    if (boss.spawnGrace > 0) return;

    boss.hp = Math.max(0, boss.hp - damage);
    boss.spawnGrace = 0.28;
    this.dashKills++;
    this.combo += this.build.comboPerKill;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    this.spawnXpOrbs(boss.pos, 15);
    this.spawnShockwave(boss.pos, 95, '#FF2A54');
    this.spawnBurst(boss.pos, 'GLOW_CRIMSON', 16);
    this.addShake(impactDir, 15);
    this.loop.triggerHitStop(0.055);

    if (boss.hp <= 0) {
      this.killEnemy(boss, impactDir, false);
      return;
    }

    this.audio.playShieldBreak();
    const hitScore = 250 * comboScoreMultiplier(this.combo);
    this.score += hitScore;
    this.spawnFloatingText(
      boss.pos,
      `-${damage} HP  +${formatCompactScore(hitScore, 10_000)}`,
      '#FFB800',
      24
    );

    if (
      !boss.bossPhase2Triggered &&
      boss.hp <= Math.ceil(boss.maxHp / 2)
    ) {
      boss.bossPhase2Triggered = true;
      boss.bossShieldAngles.push(boss.facingAngle);
      this.spawnShockwave(boss.pos, 180, '#FFB800');
      this.spawnFloatingText(
        { x: boss.pos.x, y: boss.pos.y - 36 },
        I18N[this.lang].bossPhase2Popup,
        '#FFB800',
        26
      );

      if (boss.bossTier >= 2) {
        const adds = spawnSplitterChildren(boss, this.playerPos);
        this.enemies.push(...adds);
      }
    }
  }

  private killEnemy(
    enemy: EnemyEntity,
    impactDir: Vec2,
    canChainLightning = true
  ): void {
    if (!enemy.alive) return;
    enemy.alive = false;
    this.dashKills++;
    this.totalRunKills++;
    this.combo += this.build.comboPerKill;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    const enemyKey = ['AEGIS', 'SNIPER', 'SPLITTER', 'ANCHOR', 'BOSS'].includes(
      enemy.type
    )
      ? enemy.type
      : 'DRONE';
    recordEnemyKill(enemyKey, this.todayUtc);
    const dashStatRes = recordSingleDashKills(this.dashKills, this.todayUtc);
    this.records = dashStatRes.records;
    if (dashStatRes.unlockedCrimson) {
      this.hasUnseenArmoryUnlock = true;
      this.syncMenuArmoryIndicator();
    }

    this.audio.playKill(this.combo, this.dashKills);
    this.spawnXpOrbs(enemy.pos, enemy.xpValue);

    if (
      this.build.hasChronoExecution &&
      this.dashKills === 2 &&
      this.chronoFreezeTimer <= 0
    ) {
      this.chronoFreezeTimer = this.build.chronoFreezeDuration;
      this.focus = this.build.focusMax;
      this.spawnShockwave(this.playerPos, 240, '#00F0FF');
      this.spawnFloatingText(
        this.playerPos,
        I18N[this.lang].chronoFreezePopup,
        '#00F0FF',
        26
      );
    }

    const multiBonus =
      this.dashKills >= 2 ? 1 + this.build.multiKillScoreBonus : 1;
    const earned = Math.round(
      enemy.points * comboScoreMultiplier(this.combo) * multiBonus
    );
    this.score += earned;
    this.focus = Math.min(
      this.build.focusMax,
      this.focus + this.build.focusOnKill
    );

    const isMulti = this.dashKills >= 2;
    if (isMulti) {
      this.streakBannerTimer = 1.35;
      this.streakBannerEl.textContent = I18N[this.lang].streakPopup(
        this.dashKills
      );
      this.streakBannerEl.classList.remove('hidden');
    }

    const label = isMulti
      ? `+${formatCompactScore(earned, 10_000)} x${this.dashKills}!`
      : `+${formatCompactScore(earned, 10_000)}`;
    const fontSize =
      enemy.type === 'BOSS'
        ? 36
        : isMulti
          ? Math.min(36, 26 + this.dashKills * 2)
          : earned >= 2000
            ? 25
            : 22;
    this.spawnFloatingText(
      enemy.pos,
      label,
      isMulti || enemy.type === 'BOSS' ? '#FFB800' : '#FFFFFF',
      fontSize
    );

    this.addShake(impactDir, enemy.type === 'BOSS' ? 22 : 12);
    const burstSprite: SpriteKey =
      enemy.type === 'SNIPER'
        ? 'GLOW_PURPLE'
        : enemy.type === 'ANCHOR'
          ? 'GLOW_WHITE'
          : 'GLOW_CRIMSON';
    this.spawnBurst(enemy.pos, burstSprite, enemy.type === 'BOSS' ? 36 : 16);
    if (enemy.type === 'BOSS') {
      this.spawnShockwave(enemy.pos, 260, '#FFB800');
    }
    this.loop.triggerHitStop(
      enemy.type === 'BOSS' ? 0.09 : this.dashKills > 1 ? 0.055 : 0.032
    );

    if (canChainLightning && this.build.arcLightningTargets > 0) {
      this.triggerArcLightning(enemy.pos, this.build.arcLightningTargets);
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

    this.updateXpOrbs(simDt);

    if (this.waveClearVacuumActive) {
      if (this.xpOrbs.length === 0) {
        this.waveClearVacuumActive = false;
        this.advanceToNextWave();
        if (this.pendingLevelUps > 0 && this.state === 'IDLE') {
          this.openLevelUpDraft();
        }
      }
      this.syncHud();
      return;
    }

    const waveCleared = this.director.update(
      simDt,
      this.enemies,
      this.playerPos,
      this.bounds,
      this.rng
    );

    if (waveCleared) {
      if (this.xpOrbs.length > 0) {
        for (const orb of this.xpOrbs) {
          orb.autoVacuum = true;
        }
        this.waveClearVacuumActive = true;
      } else {
        this.advanceToNextWave();
        if (this.pendingLevelUps > 0 && this.state === 'IDLE') {
          this.openLevelUpDraft();
        }
      }
      this.syncHud();
      return;
    }

    if (this.state === 'IDLE' && this.pendingLevelUps > 0) {
      this.openLevelUpDraft();
      this.syncHud();
      return;
    }

    const isInvulnerable =
      this.state === 'DASHING' ||
      this.dashGraceTimer > 0 ||
      this.hitInvulnTimer > 0;

    if (this.chronoFreezeTimer > 0) {
      this.chronoFreezeTimer = Math.max(0, this.chronoFreezeTimer - simDt);
    }
    const enemySimDt = this.chronoFreezeTimer > 0 ? simDt * 0.08 : simDt;

    const enemyOutcome = updateEnemies(
      this.enemies,
      this.playerPos,
      PLAYER_HURT_RADIUS,
      isInvulnerable,
      this.bounds,
      enemySimDt
    );
    this.anchorJamActive = enemyOutcome.anchorJamActive;

    // 1. Orbital Sawblades rotation & contact shredding (+ Chrono Blade fusion)
if (this.build.orbitalBladeCount > 0) {
 const chronoActive =
   this.build.hasChronoBladeFusion && this.chronoFreezeTimer > 0;
 this.orbitalAngle += simDt * (chronoActive ? 8.6 : 4.8);
 const orbitRadius = chronoActive ? 68 : 56;
 const bladeHitRadius = chronoActive ? 20 : 14;
      for (let b = 0; b < this.build.orbitalBladeCount; b++) {
        const a =
          this.orbitalAngle + (Math.PI * 2 * b) / this.build.orbitalBladeCount;
        const bx = this.playerPos.x + Math.cos(a) * orbitRadius;
        const by = this.playerPos.y + Math.sin(a) * orbitRadius;
        for (const enemy of this.enemies) {
          if (!enemy.alive || enemy.spawnGrace > 0) continue;
          if (
            Math.hypot(enemy.pos.x - bx, enemy.pos.y - by) <=
            enemy.radius + bladeHitRadius
          ) {
            if (enemy.type === 'AEGIS' && enemy.shieldActive) {
              enemy.shieldActive = false;
              enemy.spawnGrace = 0.2;
              this.audio.playShieldBreak();
              this.spawnBurst(enemy.pos, 'GLOW_AMBER', 10);
            } else if (enemy.type === 'BOSS') {
              if (enemy.bossShieldAngles.length > 0) {
                enemy.bossShieldAngles.pop();
                enemy.spawnGrace = 0.25;
                this.audio.playShieldBreak();
                this.spawnBurst(enemy.pos, 'GLOW_AMBER', 12);
              } else {
                this.damageBossCore(enemy, { x: Math.cos(a), y: Math.sin(a) }, 1);
              }
            } else {
              this.killEnemy(enemy, { x: Math.cos(a), y: Math.sin(a) }, false);
            }
          }
        }
      }
    }

    // 2. Lingering Rail-Lance Laser Beams
    for (let i = this.railBeams.length - 1; i >= 0; i--) {
      const beam = this.railBeams[i];
      beam.life -= simDt;
      if (beam.life <= 0) {
        this.railBeams.splice(i, 1);
        continue;
      }
      beam.arcCooldown -= simDt;
      if (this.build.hasArcLanceFusion && beam.arcCooldown <= 0) {
        beam.arcCooldown = 0.24;
        const midPt = {
          x: (beam.from.x + beam.to.x) * 0.5,
          y: (beam.from.y + beam.to.y) * 0.5,
        };
        this.triggerArcLightning(midPt, 2);
      }
      for (const enemy of this.enemies) {
        if (!enemy.alive || enemy.spawnGrace > 0) continue;
        if (
          intersectSegmentCircle(
            beam.from,
            beam.to,
            enemy.pos,
            enemy.radius + 16
          ) !== null
        ) {
          if (enemy.type === 'BOSS') {
            this.damageBossCore(enemy, { x: 0, y: -1 }, 1);
          } else {
            this.killEnemy(enemy, { x: 0, y: -1 }, false);
          }
        }
      }
    }

    // 3. Void Singularity Black Holes (suction + final implosion)
    for (let i = this.voidVortices.length - 1; i >= 0; i--) {
      const v = this.voidVortices[i];
      v.life -= simDt;
      v.angle += simDt * 6.5;

      for (const enemy of this.enemies) {
        if (!enemy.alive || enemy.type === 'BOSS') continue;
        const dx = v.x - enemy.pos.x;
        const dy = v.y - enemy.pos.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 36 && dist <= v.radius) {
          const pull = 280 * simDt;
          enemy.pos.x += (dx / dist) * pull;
          enemy.pos.y += (dy / dist) * pull;
        }
      }

      if (v.life <= 0) {
        this.spawnShockwave({ x: v.x, y: v.y }, v.radius * 0.9, '#A855F7');
        this.spawnBurst({ x: v.x, y: v.y }, 'GLOW_PURPLE', 18);
        if (this.build.hasEventHorizonFusion) {
          const dirs = [
            { x: 1, y: 0 },
            { x: -1, y: 0 },
            { x: 0, y: 1 },
            { x: 0, y: -1 },
          ];
          for (const d of dirs) {
            this.railBeams.push({
              from: { x: v.x, y: v.y },
              to: {
                x: Math.max(
                  this.bounds.minX,
                  Math.min(this.bounds.maxX, v.x + d.x * 230)
                ),
                y: Math.max(
                  this.bounds.minY,
                  Math.min(this.bounds.maxY, v.y + d.y * 230)
                ),
              },
              life: 0.4,
              maxLife: 0.4,
              arcCooldown: 0.5,
            });
          }
        }
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          if (
            Math.hypot(enemy.pos.x - v.x, enemy.pos.y - v.y) <=
            v.radius * 0.85 + enemy.radius
          ) {
            if (enemy.type === 'BOSS') {
              this.damageBossCore(enemy, { x: 0, y: -1 }, 1);
            } else {
              this.killEnemy(enemy, { x: 0, y: -1 }, false);
            }
          }
        }
        this.voidVortices.splice(i, 1);
      }
    }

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
        if (!enemy.alive || enemy.spawnGrace > 0 || enemy.type === 'BOSS') continue;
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
     const fireVec = this.effectiveAimDir ?? this.smoothedAimDir;
     this.input.forceClear();
     this.clearSlingshotState();
     if (fireVec && this.slingshotPullDist >= SLINGSHOT_DEADZONE_PX) {
       this.executeDash(fireVec);
     } else {
       this.handleAimCancel();
     }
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

        const reboundTriggered = this.resolveSweptCollisions(
          this.playerPos,
          sub.endPos,
          this.dashDir,
          false
        );

        if (this.build.hasRailLance) {
          this.railBeams.push({
            from: { ...this.playerPos },
            to: { ...sub.endPos },
            life: 0.55,
            maxLife: 0.55,
            arcCooldown: 0.12,
          });
        }

        this.trail.push({
          x: this.playerPos.x,
          y: this.playerPos.y,
          alpha: 0.85,
        });

        if (this.build.hasThermalWake) {
          this.thermalNodes.push({
            x: this.playerPos.x,
            y: this.playerPos.y,
            life: this.build.thermalLife,
            maxLife: this.build.thermalLife,
          });
        }

        if (reboundTriggered) {
          this.glideVel = {
            x: -this.dashDir.x * 240,
            y: -this.dashDir.y * 240,
          };
          this.dashDistRemaining = 0;
          this.dashGraceTimer = 0.22;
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
          } else if (this.build.hasSolarFlareFusion && this.armorCharges > 0) {
            this.triggerEmpBounce(sub.endPos, 165);
          }
          if (this.build.hasSingularityRicochetFusion) {
            this.voidVortices.push({
              x: sub.endPos.x,
              y: sub.endPos.y,
              radius: 135,
              life: 0.9,
              maxLife: 0.9,
              angle: 0,
            });
          }
          bounceGuard++;
        } else {
          break;
        }
      }

      if (this.state === 'DASHING' && this.dashDistRemaining <= 0.1) {
        if (this.trail.length > 0) {
          this.trail[this.trail.length - 1].breakBefore = true;
        }
        this.glideVel = {
          x: this.dashDir.x * GLIDE_INITIAL_SPEED,
          y: this.dashDir.y * GLIDE_INITIAL_SPEED,
        };

        if (this.build.voidVortexRadius > 0) {
          const vortexRadius =
            this.build.voidVortexRadius +
            (this.build.hasSingularityRicochetFusion ? 35 : 0);
          this.spawnShockwave(this.playerPos, vortexRadius, '#A855F7');
          this.voidVortices.push({
            x: this.playerPos.x,
            y: this.playerPos.y,
            radius: vortexRadius,
            life: 1.3,
            maxLife: 1.3,
            angle: 0,
          });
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
        this.spawnFloatingText(
          enemy.pos,
          I18N[this.lang].shieldBreakPopup,
          '#FFB800',
          26
        );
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

      if (enemy.type === 'BOSS') {
        const plateIdx = this.build.hasAegisBreaker
          ? -1
          : findBlockingBossPlate(enemy, slashDir);

        if (plateIdx !== -1) {
          enemy.bossShieldAngles.splice(plateIdx, 1);
          enemy.spawnGrace = 0.24;
          this.score += 150;
          this.spawnXpOrbs(enemy.pos, 15);
          this.audio.playShieldBreak();
          this.spawnFloatingText(
            enemy.pos,
            I18N[this.lang].bossPlateBreakPopup,
            '#FFB800',
            24
          );
          this.spawnShockwave(enemy.pos, 84, '#FFB800');
          this.spawnBurst(enemy.pos, 'GLOW_AMBER', 18);
          this.addShake({ x: -slashDir.x, y: -slashDir.y }, 14);
          this.loop.triggerHitStop(0.048);
        } else {
          const dmg = this.build.railBossDamage;
          this.damageBossCore(enemy, slashDir, dmg);
          if (!enemy.alive && !isPhantom) {
            return false;
          }
        }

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
      if (isPhantom && this.build.hasPrismStormFusion) {
        this.triggerArcLightning(enemy.pos, 1);
      }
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

    if (this.launchSnapTimer > 0) {
      this.launchSnapTimer = Math.max(0, this.launchSnapTimer - realDt);
    }

    const rawPullRatio =
      this.state === 'AIMING'
        ? Math.max(
            0,
            Math.min(
              1,
              (this.slingshotPullDist - SLINGSHOT_DEADZONE_PX) /
                (SLINGSHOT_MAX_PULL_PX - SLINGSHOT_DEADZONE_PX)
            )
          )
        : 0;
    const tensionBlend = 1 - Math.exp(-26 * realDt);
    this.slingshotTension += (rawPullRatio - this.slingshotTension) * tensionBlend;
    if (this.slingshotTension < 0.005) this.slingshotTension = 0;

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

    for (let i = this.thrustPulseRings.length - 1; i >= 0; i--) {
      this.thrustPulseRings[i].life -= realDt;
      if (this.thrustPulseRings[i].life <= 0) {
        this.thrustPulseRings.splice(i, 1);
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

    if (this.state === 'TITLE') {
      const vw = Math.max(320, window.innerWidth);
      const vh = Math.max(480, window.innerHeight);
      this.attractRadarAngle += realDt * 0.65;

      for (const v of this.attractVectors) {
        v.x += v.vx * realDt;
        v.y += v.vy * realDt;
        v.angle += v.spin * realDt;
        if (v.x < 30) { v.x = 30; v.vx = Math.abs(v.vx); }
        if (v.x > vw - 30) { v.x = vw - 30; v.vx = -Math.abs(v.vx); }
        if (v.y < 30) { v.y = 30; v.vy = Math.abs(v.vy); }
        if (v.y > vh - 30) { v.y = vh - 30; v.vy = -Math.abs(v.vy); }
      }

      const bot = this.menuBot;
      bot.timer -= realDt;

      if (bot.phase === 'AIM') {
        bot.angle = Math.atan2(bot.targetY - bot.y, bot.targetX - bot.x);
        if (bot.timer <= 0) {
          bot.phase = 'DASH';
          bot.timer = 0.22;
          bot.fromX = bot.x;
          bot.fromY = bot.y;
          bot.rings.push({
            x: bot.x,
            y: bot.y,
            radius: 10,
            life: 0.45,
            color: '#00F0FF',
          });
        }
      } else {
        const p = Math.min(1, 1 - bot.timer / 0.22);
        const eased = 1 - Math.pow(1 - p, 3);
        bot.x = bot.fromX + (bot.targetX - bot.fromX) * eased;
        bot.y = bot.fromY + (bot.targetY - bot.fromY) * eased;
        bot.trail.push({ x: bot.x, y: bot.y, alpha: 0.9 });

        if (bot.timer <= 0) {
          bot.rings.push({
            x: bot.x,
            y: bot.y,
            radius: 14,
            life: 0.55,
            color: '#FFB800',
          });
          for (let s = 0; s < 14; s++) {
            const a = (Math.PI * 2 * s) / 14 + Math.random() * 0.3;
            const spd = 120 + Math.random() * 240;
            bot.sparks.push({
              x: bot.x,
              y: bot.y,
              vx: Math.cos(a) * spd,
              vy: Math.sin(a) * spd,
              life: 0.45 + Math.random() * 0.25,
              color: s % 3 === 0 ? '#FFB800' : '#00F0FF',
            });
          }

          const picked =
            this.attractVectors[
              Math.floor(Math.random() * this.attractVectors.length)
            ];
          if (picked) {
            bot.targetX = Math.max(120, Math.min(vw - 90, picked.x));
            bot.targetY = Math.max(100, Math.min(vh - 100, picked.y));
            picked.x = Math.random() * (vw - 80) + 40;
            picked.y = Math.random() * (vh - 80) + 40;
          } else {
            bot.targetX = vw * (0.45 + Math.random() * 0.45);
            bot.targetY = vh * (0.2 + Math.random() * 0.6);
          }
          bot.phase = 'AIM';
          bot.timer = 0.65;
        }
      }

      for (let i = bot.trail.length - 1; i >= 0; i--) {
        bot.trail[i].alpha -= realDt * 2.4;
        if (bot.trail[i].alpha <= 0) bot.trail.splice(i, 1);
      }
      for (let i = bot.sparks.length - 1; i >= 0; i--) {
        const sp = bot.sparks[i];
        sp.life -= realDt;
        if (sp.life <= 0) {
          bot.sparks.splice(i, 1);
          continue;
        }
        sp.x += sp.vx * realDt;
        sp.y += sp.vy * realDt;
        sp.vx *= 0.93;
        sp.vy *= 0.93;
      }
      for (let i = bot.rings.length - 1; i >= 0; i--) {
        const rg = bot.rings[i];
        rg.life -= realDt;
        rg.radius += 190 * realDt;
        if (rg.life <= 0) bot.rings.splice(i, 1);
      }
    }

    if (this.streakBannerTimer > 0) {
      this.streakBannerTimer = Math.max(0, this.streakBannerTimer - realDt);
      if (this.streakBannerTimer === 0) {
        this.streakBannerEl.classList.add('hidden');
      }
    }

    if (this.state === 'DEAD' && this.gameoverAnimTimer > 0) {
      this.gameoverAnimTimer = Math.max(0, this.gameoverAnimTimer - realDt);
      const progress = 1 - this.gameoverAnimTimer / 0.65;
      const eased = 1 - Math.pow(1 - progress, 3);
      this.finalScoreEl.textContent = formatCompactScore(
        Math.round(this.score * eased),
        100_000_000
      );
    }

    const vignetteAlpha =
      this.state === 'TITLE' || this.state === 'DEAD'
        ? 0
        : this.anchorJamActive
          ? 0.34
          : Math.min(0.32, this.dangerProximity * 0.32);
    this.dangerVignetteEl.style.boxShadow = `inset 0 0 46px rgba(255, 42, 84, ${vignetteAlpha.toFixed(3)})`;

    for (let i = this.lightningArcs.length - 1; i >= 0; i--) {
      this.lightningArcs[i].life -= realDt;
      if (this.lightningArcs[i].life <= 0) {
        this.lightningArcs.splice(i, 1);
      }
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

  private getEquippedSkinColor(): string {
    const activeSkin = this.records?.equippedSkin ?? 'VECTOR_CYAN';
    const found = SKIN_CATALOG.find((s) => s.id === activeSkin);
    return found ? found.accentColor : '#00F0FF';
  }

  private spawnLaunchExhaust(
    origin: Vec2,
    launchDir: Vec2,
    tension: number,
    skinColor: string
  ): void {
    const backAngle = Math.atan2(-launchDir.y, -launchDir.x);
    const count = 18 + Math.round(tension * 14);
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 0.95;
      const angle = backAngle + spread;
      const speed = (360 + Math.random() * 580) * (0.75 + tension * 0.55);
      const maxLife = 0.2 + Math.random() * 0.18;
      this.particles.push({
        x: origin.x - launchDir.x * 14 + (Math.random() - 0.5) * 14,
        y: origin.y - launchDir.y * 14 + (Math.random() - 0.5) * 14,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: maxLife,
        maxLife,
        sprite: 'GLOW_CYAN',
        streakLen: 18 + tension * 22 + Math.random() * 14,
        color: i % 4 === 0 ? '#FFFFFF' : i % 3 === 0 ? '#FFB800' : skinColor,
      });
    }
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
    const t = I18N[this.lang];
    const displayedBest = this.isDailyMode
      ? Math.max(this.records.dailyBestScore, this.score)
      : Math.max(this.records.highScore, this.score);

    this.scoreEl.textContent = `${t.score} ${formatCompactScore(this.score)}`;
    this.scoreEl.title = formatExactScore(this.score);
    this.bestEl.textContent = `${t.best} ${formatCompactScore(displayedBest)}`;
    this.bestEl.title = formatExactScore(displayedBest);
    this.waveEl.textContent =
      this.director.wave > 15
        ? `${t.overdrive} ${this.director.wave}`
        : `${t.wave} ${this.director.wave}/15`;
    this.comboEl.textContent = `${t.combo} x${this.combo}`;
    const stateLabel = t.states[this.state] ?? this.state;
    this.stateEl.textContent = this.queuedHoldAim
      ? `${stateLabel}+`
      : stateLabel;
    this.stateEl.style.color =
      this.state === 'DEAD' || this.state === 'AIMING'
        ? '#FF2A54'
        : this.state === 'RECOVERING' ||
            this.state === 'DRAFTING' ||
            this.state === 'PAUSED'
          ? '#FFB800'
          : '#00F0FF';
    this.focusEl.style.transform = `scaleX(${this.focus / this.build.focusMax})`;

    // Sync XP Bar
    const xpNeeded = xpRequiredForLevel(this.playerLevel);
    const hasPending = this.pendingLevelUps > 0;
    this.levelLabelEl.textContent = `${t.lvlPrefix} ${this.playerLevel}`;
    this.levelLabelEl.classList.toggle('ready', hasPending);
    this.xpFillEl.classList.toggle('ready', hasPending);
    this.xpFillEl.style.transform = `scaleX(${
      hasPending ? 1 : Math.min(1, this.currentXp / xpNeeded)
    })`;
    this.xpTextEl.textContent = hasPending
      ? `${t.xpReady} (+${this.pendingLevelUps})`
      : `${this.currentXp} / ${xpNeeded} XP`;

    // Sync Boss HP Bar
    const activeBoss = this.enemies.find((e) => e.alive && e.type === 'BOSS');
    if (activeBoss) {
      this.bossHudEl.classList.remove('hidden');
      const tierKey = Math.min(3, activeBoss.bossTier);
      const baseName = t.bossNames[tierKey] ?? t.bossNames[3];
      this.bossNameLblEl.textContent =
        activeBoss.bossTier > 3
          ? `${baseName} MK-${activeBoss.bossTier}`
          : baseName;
      this.bossHpLblEl.textContent = `${activeBoss.hp} / ${activeBoss.maxHp}`;
      this.bossHpFillEl.style.transform = `scaleX(${Math.max(
        0,
        activeBoss.hp / activeBoss.maxHp
      )})`;
    } else {
      this.bossHudEl.classList.add('hidden');
    }

    const sfxLabel = this.audio.isMuted() ? t.sfxOff : t.sfxOn;
    this.muteBtnEl.textContent = sfxLabel;
    this.menuMuteBtnEl.textContent = sfxLabel;
    const pilotName = this.callsign || (this.lang === 'zh' ? '游客' : 'GUEST');
    this.menuCallsignBtnEl.textContent =
      this.lang === 'zh' ? `代号: ${pilotName}` : `PILOT: ${pilotName}`;

    this.armorLabelEl.classList.toggle('hidden', this.armorCharges <= 0);
    if (this.armorCharges > 0) {
      this.armorLabelEl.textContent = `${t.armor} x${this.armorCharges}`;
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

    // 2b. Dropped XP Orbs (Emerald Diamond Crystals)
    for (const orb of this.xpOrbs) {
      const pulse = 1 + Math.sin(orb.age * 10) * 0.18;
      const r = (orb.value >= 20 ? 7.5 : 5.5) * pulse;
      ctx.save();
      ctx.translate(orb.x, orb.y);
      ctx.fillStyle = '#10B981';
      ctx.strokeStyle = '#A7F3D0';
      ctx.shadowColor = '#10B981';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.78, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.78, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3. Ground Spawn Telegraphs
    renderSpawnTelegraphs(ctx, this.director.getTelegraphs());

    // 3b. Tactical Corner Brackets & Title Attract-Mode Vectors
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.32)';
    ctx.lineWidth = 2;
    const bLen = 18;
    const pad = 12;
    ctx.beginPath();
    ctx.moveTo(pad, pad + bLen);
    ctx.lineTo(pad, pad);
    ctx.lineTo(pad + bLen, pad);
    ctx.moveTo(LOGICAL_SIZE - pad - bLen, pad);
    ctx.lineTo(LOGICAL_SIZE - pad, pad);
    ctx.lineTo(LOGICAL_SIZE - pad, pad + bLen);
    ctx.moveTo(pad, LOGICAL_SIZE - pad - bLen);
    ctx.lineTo(pad, LOGICAL_SIZE - pad);
    ctx.lineTo(pad + bLen, LOGICAL_SIZE - pad);
    ctx.moveTo(LOGICAL_SIZE - pad - bLen, LOGICAL_SIZE - pad);
    ctx.lineTo(LOGICAL_SIZE - pad, LOGICAL_SIZE - pad);
    ctx.lineTo(LOGICAL_SIZE - pad, LOGICAL_SIZE - pad - bLen);
    ctx.stroke();

    if (this.state === 'TITLE') {
      const cx = LOGICAL_SIZE / 2;
      const cy = LOGICAL_SIZE / 2;
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 180, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + Math.cos(this.attractRadarAngle) * 260,
        cy + Math.sin(this.attractRadarAngle) * 260
      );
      ctx.stroke();

      for (const v of this.attractVectors) {
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.rotate(v.angle);
        ctx.strokeStyle = v.color;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(v.size, 0);
        ctx.lineTo(-v.size * 0.75, v.size * 0.65);
        ctx.lineTo(-v.size * 0.45, 0);
        ctx.lineTo(-v.size * 0.75, -v.size * 0.65);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();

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

    // 5b. Void Singularity Black Holes, Rail-Lance Beams & Chain Lightning
    for (const v of this.voidVortices) {
      const alpha = Math.min(1, v.life / 0.3);
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(v.angle);
      ctx.globalAlpha = alpha * 0.7;
      ctx.strokeStyle = '#A855F7';
      ctx.lineWidth = 2;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, v.radius * 0.65, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#07090D';
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#C084FC';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    for (const beam of this.railBeams) {
      const ratio = Math.max(0, beam.life / beam.maxLife);
      ctx.save();
      ctx.globalAlpha = ratio;
      ctx.strokeStyle = '#00F0FF';
      ctx.lineWidth = 18 * ratio;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(beam.from.x, beam.from.y);
      ctx.lineTo(beam.to.x, beam.to.y);
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 5 * ratio;
      ctx.beginPath();
      ctx.moveTo(beam.from.x, beam.from.y);
      ctx.lineTo(beam.to.x, beam.to.y);
      ctx.stroke();
      ctx.restore();
    }

    for (const arc of this.lightningArcs) {
      const ratio = Math.max(0, arc.life / arc.maxLife);
      ctx.save();
      ctx.globalAlpha = ratio;
      ctx.strokeStyle = '#00F0FF';
      ctx.shadowColor = '#00F0FF';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 3;
      ctx.beginPath();
      arc.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.restore();
    }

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

    // 7. Continuous Tapered Vector Slash Ribbon & Directional Exhaust Sparks
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const activeSkin = this.records.equippedSkin;

    for (let idx = 1; idx < this.trail.length; idx++) {
      const prev = this.trail[idx - 1];
      const curr = this.trail[idx];
      if (curr.breakBefore) continue;

      const fxColor =
        activeSkin === 'PRISM_SPECTRUM'
          ? `hsl(${(idx * 32) % 360}, 95%, 60%)`
          : this.getEquippedSkinColor();
      const width = this.build.slashRadius * (0.35 + curr.alpha * 1.15);

      // Outer neon slash glow
      ctx.strokeStyle = fxColor;
      ctx.lineWidth = width;
      ctx.globalAlpha = curr.alpha * 0.42;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();

      // Razor-sharp inner white core
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, width * 0.34);
      ctx.globalAlpha = curr.alpha * 0.85;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    for (const p of this.particles) {
      const ratio = Math.max(0, p.life / p.maxLife);
      if (p.streakLen && p.color) {
        const speed = Math.hypot(p.vx, p.vy) || 1;
        const nx = p.vx / speed;
        const ny = p.vy / speed;
        const len = p.streakLen * (0.35 + ratio * 0.65);

        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5 * ratio + 0.8;
        ctx.globalAlpha = ratio * 0.9;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - nx * len, p.y - ny * len);
        ctx.stroke();
      } else {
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
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // 8. Player Blade & Rings
    if (this.state !== 'DEAD') {
      ctx.save();
      ctx.translate(this.playerPos.x, this.playerPos.y);

      // Subtle XP magnet pull aura
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, XP_MAGNET_IDLE_RADIUS, 0, Math.PI * 2);
      ctx.stroke();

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
      const tension = this.state === 'AIMING' ? this.slingshotTension : 0;
      const nowSec = performance.now() * 0.001;

      // 8a. 释放瞬间的后向推进器压缩激波弧
      for (const pulse of this.thrustPulseRings) {
        const p = 1 - pulse.life / pulse.maxLife;
        const backAngle = Math.atan2(-pulse.dir.y, -pulse.dir.x);
        const driftDist = p * (36 + pulse.tension * 28);
        const arcRadius = 18 + p * (34 + pulse.tension * 22);

        ctx.save();
        ctx.strokeStyle = pulse.color;
        ctx.shadowColor = pulse.color;
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3.2 * (1 - p);
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.beginPath();
        ctx.arc(
          pulse.x - pulse.dir.x * driftDist,
          pulse.y - pulse.dir.y * driftDist,
          arcRadius,
          backAngle - 0.85,
          backAngle + 0.85
        );
        ctx.stroke();
        ctx.restore();
      }

      // 8b. 高张力后拉位移 + 满弦高频微颤
      const minVis = ARENA_MARGIN + 20;
      const maxVis = LOGICAL_SIZE - ARENA_MARGIN - 20;
      const pullbackDist =
        tension > 0 ? 44 * (1 - Math.exp(-2.6 * tension)) : 0;

      const vibAmp = tension > 0.2 ? Math.pow(tension, 1.5) * 4.2 : 0;
      const perpX = -this.facingDir.y;
      const perpY = this.facingDir.x;
      const vibLat = Math.sin(nowSec * 92) * vibAmp;
      const vibAxial = Math.cos(nowSec * 124) * vibAmp * 0.55;

      const renderX = Math.max(
        minVis,
        Math.min(
          maxVis,
          this.playerPos.x -
            this.facingDir.x * (pullbackDist + vibAxial) +
            perpX * vibLat
        )
      );
      const renderY = Math.max(
        minVis,
        Math.min(
          maxVis,
          this.playerPos.y -
            this.facingDir.y * (pullbackDist + vibAxial) +
            perpY * vibLat
        )
      );

      // 8c. 原位幽灵战机轮廓 + 尾部推进器压缩激波弧
      if (tension > 0.02) {
        const fullCharge = tension >= 0.92;
        const chargeColor = fullCharge ? '#FFB800' : this.getEquippedSkinColor();
        const backAngle = angle + Math.PI;

        ctx.save();

        // 1) 起跳原位幽灵战机残影 (Ghost Origin)
        ctx.save();
        ctx.translate(this.playerPos.x, this.playerPos.y);
        ctx.rotate(angle);
        ctx.strokeStyle = chargeColor;
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = 0.28 + tension * 0.34;
        ctx.setLineDash([4, 3]);
        const ghostSize = 18;
        ctx.beginPath();
        ctx.moveTo(ghostSize, 0);
        ctx.lineTo(-ghostSize * 0.78, ghostSize * 0.65);
        ctx.lineTo(-ghostSize * 0.45, 0);
        ctx.lineTo(-ghostSize * 0.78, -ghostSize * 0.65);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();

        // 2) 原位到当前后拉位置的中心轴向张力虚线
        ctx.strokeStyle = chargeColor;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.35 + tension * 0.45;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(this.playerPos.x, this.playerPos.y);
        ctx.lineTo(renderX, renderY);
        ctx.stroke();
        ctx.setLineDash([]);

        // 3) 战机尾部 3 道随拉力向喷口压缩的能量激波弧
        ctx.shadowColor = chargeColor;
        ctx.shadowBlur = fullCharge ? 14 : 7;
        for (let ringIdx = 0; ringIdx < 3; ringIdx++) {
          const wavePhase = ((nowSec * 3.6 + ringIdx * 0.33) % 1);
          const standOff = (1 - wavePhase) * (14 + tension * 18) + 6;
          const arcR = (10 + ringIdx * 5) * (0.72 + tension * 0.45);
          const span = 0.72 - ringIdx * 0.1;

          ctx.strokeStyle = ringIdx === 0 ? '#FFFFFF' : chargeColor;
          ctx.lineWidth = ringIdx === 0 ? 2.2 : 1.7;
          ctx.globalAlpha =
            (0.25 + tension * 0.65) * (0.35 + wavePhase * 0.65);
          ctx.beginPath();
          ctx.arc(
            renderX - this.facingDir.x * standOff,
            renderY - this.facingDir.y * standOff,
            arcR,
            backAngle - span,
            backAngle + span
          );
          ctx.stroke();
        }

        // 4) 喷口核心蓄能亮点
        const nozzleX = renderX - this.facingDir.x * 13;
        const nozzleY = renderY - this.facingDir.y * 13;
        ctx.fillStyle = '#FFFFFF';
        ctx.globalAlpha = 0.55 + tension * 0.45;
        ctx.beginPath();
        ctx.arc(nozzleX, nozzleY, 2.4 + tension * 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }

      // 8d. 蓄力紧绷略微压缩 -> 释放瞬间超音速锐化拉长
      let scaleX = 1;
      let scaleY = 1;
      if (tension > 0) {
        scaleX = 1 - 0.1 * tension;
        scaleY = 1 + 0.12 * tension;
      } else if (this.launchSnapTimer > 0) {
        const snapRatio = this.launchSnapTimer / 0.18;
        scaleX = 1.65 + 0.35 * snapRatio;
        scaleY = 0.58 - 0.14 * snapRatio;
      } else if (isDashing) {
        scaleX = 1.48;
        scaleY = 0.65;
      }

      this.sprites.drawCentered(
        ctx,
        this.state === 'RECOVERING' ? 'PLAYER_AMBER' : 'PLAYER_CYAN',
        renderX,
        renderY,
        angle,
        scaleX,
        scaleY,
        this.hitInvulnTimer > 0 && Math.floor(this.hitInvulnTimer * 20) % 2 === 0
          ? 0.45
          : 1
      );
    }

    // 8b. Orbital Sawblades
    if (this.state !== 'DEAD' && this.build.orbitalBladeCount > 0) {
      const orbitRadius = 56;
      for (let b = 0; b < this.build.orbitalBladeCount; b++) {
        const a =
          this.orbitalAngle + (Math.PI * 2 * b) / this.build.orbitalBladeCount;
        const bx = this.playerPos.x + Math.cos(a) * orbitRadius;
        const by = this.playerPos.y + Math.sin(a) * orbitRadius;

        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(this.orbitalAngle * 2.5);
        ctx.strokeStyle = '#00F0FF';
        ctx.fillStyle = 'rgba(0, 240, 255, 0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const r = k % 2 === 0 ? 12 : 5;
          const sa = (Math.PI * 2 * k) / 6;
          if (k === 0) ctx.moveTo(Math.cos(sa) * r, Math.sin(sa) * r);
          else ctx.lineTo(Math.cos(sa) * r, Math.sin(sa) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 9. Floating Combat Callouts
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const ft of this.floatingTexts) {
      const elapsed = ft.maxLife - ft.life;
      const lifeRatio = Math.max(0, ft.life / ft.maxLife);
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

    if (this.state === 'TITLE') {
      this.renderMenuBackground();
      return;
    }

    this.renderSlingshotPad();
  }

  private renderMenuBackground(): void {
    const mCtx = this.menuBgCtx;
    const vw = Math.max(320, window.innerWidth);
    const vh = Math.max(480, window.innerHeight);

    mCtx.fillStyle = '#05070c';
    mCtx.fillRect(0, 0, vw, vh);

    mCtx.save();
    mCtx.translate(this.menuParallax.x, this.menuParallax.y);

    // 1. 战术网格与交点十字准星
    const step = 64;
    mCtx.strokeStyle = 'rgba(26, 38, 58, 0.42)';
    mCtx.lineWidth = 1;
    for (let x = -step; x <= vw + step; x += step) {
      mCtx.beginPath();
      mCtx.moveTo(x, -step);
      mCtx.lineTo(x, vh + step);
      mCtx.stroke();
    }
    for (let y = -step; y <= vh + step; y += step) {
      mCtx.beginPath();
      mCtx.moveTo(-step, y);
      mCtx.lineTo(vw + step, y);
      mCtx.stroke();
    }

    // 2. 右侧巨型雷达扫描环
    const radarX = vw * 0.72;
    const radarY = vh * 0.48;
    const radarR = Math.min(vw, vh) * 0.34;
    mCtx.strokeStyle = 'rgba(0, 240, 255, 0.11)';
    mCtx.lineWidth = 1.5;
    mCtx.beginPath();
    mCtx.arc(radarX, radarY, radarR, 0, Math.PI * 2);
    mCtx.stroke();
    mCtx.beginPath();
    mCtx.arc(radarX, radarY, radarR * 0.58, 0, Math.PI * 2);
    mCtx.stroke();

    mCtx.beginPath();
    mCtx.moveTo(radarX, radarY);
    mCtx.lineTo(
      radarX + Math.cos(this.attractRadarAngle) * radarR,
      radarY + Math.sin(this.attractRadarAngle) * radarR
    );
    mCtx.stroke();

    // 3. 游弋的多边形敌群
    for (const v of this.attractVectors) {
      mCtx.save();
      mCtx.translate(v.x, v.y);
      mCtx.rotate(v.angle);
      mCtx.strokeStyle = v.color;
      mCtx.globalAlpha = 0.52;
      mCtx.lineWidth = 1.8;
      mCtx.beginPath();
      mCtx.moveTo(v.size, 0);
      mCtx.lineTo(-v.size * 0.75, v.size * 0.68);
      mCtx.lineTo(-v.size * 0.42, 0);
      mCtx.lineTo(-v.size * 0.75, -v.size * 0.68);
      mCtx.closePath();
      mCtx.stroke();
      mCtx.restore();
    }

    // 4. AI 猎手自动弹射轨迹、瞄准虚线与斩击火花
    const bot = this.menuBot;
    for (const tr of bot.trail) {
      mCtx.fillStyle = `rgba(0, 240, 255, ${tr.alpha * 0.28})`;
      mCtx.beginPath();
      mCtx.arc(tr.x, tr.y, 12 * tr.alpha, 0, Math.PI * 2);
      mCtx.fill();
    }

    if (bot.phase === 'AIM') {
      mCtx.save();
      mCtx.setLineDash([8, 8]);
      mCtx.strokeStyle = 'rgba(255, 184, 0, 0.55)';
      mCtx.lineWidth = 2;
      mCtx.beginPath();
      mCtx.moveTo(bot.x, bot.y);
      mCtx.lineTo(bot.targetX, bot.targetY);
      mCtx.stroke();
      mCtx.restore();
    }

    for (const rg of bot.rings) {
      mCtx.strokeStyle = rg.color;
      mCtx.globalAlpha = Math.max(0, rg.life * 1.6);
      mCtx.lineWidth = 2;
      mCtx.beginPath();
      mCtx.arc(rg.x, rg.y, rg.radius, 0, Math.PI * 2);
      mCtx.stroke();
    }
    mCtx.globalAlpha = 1;

    for (const sp of bot.sparks) {
      mCtx.fillStyle = sp.color;
      mCtx.globalAlpha = Math.min(1, sp.life * 2);
      mCtx.fillRect(sp.x - 2, sp.y - 2, 4, 4);
    }
    mCtx.globalAlpha = 1;

    // 渲染主菜单背景上的猎手战机本体
    this.sprites.drawCentered(
      mCtx,
      'PLAYER_CYAN',
      bot.x,
      bot.y,
      bot.angle,
      bot.phase === 'DASH' ? 1.45 : 1.05,
      bot.phase === 'DASH' ? 0.68 : 1.05,
      0.95
    );

    mCtx.restore();
  }

  private renderSlingshotPad(): void {
    const sCtx = this.slingshotCtx;
    const rect = this.slingshotPadEl.getBoundingClientRect();
    const w = rect.width || 600;
    const h = rect.height || 132;

    sCtx.clearRect(0, 0, w, h);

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

      if (this.bufferedQuickDir && this.bufferedQuickTimer > 0) {
        sCtx.strokeStyle = 'rgba(0, 240, 255, 0.7)';
        sCtx.lineWidth = 2;
        sCtx.beginPath();
        sCtx.arc(cx, cy, 24, 0, Math.PI * 2);
        sCtx.stroke();
      }
      return;
    }

    const ax = this.slingshotAnchor.x;
    const ay = this.slingshotAnchor.y;
    const armed = this.slingshotPullDist >= SLINGSHOT_DEADZONE_PX;
    const pullPct = Math.max(
      0,
      Math.min(
        1,
        (this.slingshotPullDist - SLINGSHOT_DEADZONE_PX) /
          (SLINGSHOT_MAX_PULL_PX - SLINGSHOT_DEADZONE_PX)
      )
    );
    const padVib = pullPct > 0.25 ? Math.pow(pullPct, 1.5) * 3.2 : 0;
    const tSec = performance.now() * 0.001;
    const cx = this.slingshotCurrent.x + Math.sin(tSec * 92) * padVib;
    const cy = this.slingshotCurrent.y + Math.cos(tSec * 116) * padVib;
    const bandColor =
      pullPct >= 0.92 ? '#FFB800' : armed ? this.getEquippedSkinColor() : '#00F0FF';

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

    if (pullPct > 0) {
      sCtx.strokeStyle = '#FFB800';
      sCtx.lineWidth = 3.5;
      sCtx.beginPath();
      sCtx.arc(
        ax,
        ay,
        34,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * pullPct
      );
      sCtx.stroke();
    }

    const launchDir = this.effectiveAimDir ?? this.slingshotDir;
    sCtx.strokeStyle = bandColor;
    sCtx.lineWidth = 2.5 + pullPct * 1.2;
    sCtx.beginPath();
    sCtx.moveTo(ax, ay);
    sCtx.lineTo(cx, cy);
    sCtx.stroke();

    sCtx.fillStyle = bandColor;
    sCtx.beginPath();
    sCtx.arc(cx, cy, 7 + pullPct * 2, 0, Math.PI * 2);
    sCtx.fill();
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