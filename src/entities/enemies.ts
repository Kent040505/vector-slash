// src/entities/enemies.ts
import {
  type ArenaBounds,
  type Vec2,
  distancePointToSegment,
  rayArenaExit,
} from '../physics/collision';
import type { TargetCircle } from '../physics/raycast';
import type { GlowSpriteCache } from '../render/sprites';

export type EnemyType =
  | 'DRIFTER'
  | 'AEGIS'
  | 'SNIPER'
  | 'SPLITTER'
  | 'MINI_DRIFTER'
  | 'ANCHOR'
  | 'BOSS';

export interface EnemyEntity extends TargetCircle {
  type: EnemyType;
  alive: boolean;
  shieldActive: boolean;
  facingAngle: number;
  vel: Vec2;
  points: number;
  xpValue: number;
  hp: number;
  maxHp: number;
  spawnGrace: number;

  // Sniper & Boss laser state
  sniperPhase: 'MOVE' | 'AIMING' | 'FIRING';
  sniperTimer: number;
  laserTargetEnd: Vec2 | null;
  bossLaserEnds: Vec2[];

  // Boss multi-phase mechanics
  bossTier: number;
  bossShieldAngles: number[];
  bossPhase2Triggered: boolean;

  // Anchor pulse animation
  pulsePhase: number;
}

export interface SpawnTelegraph {
  id: number;
  type: EnemyType;
  pos: Vec2;
  timer: number;
  duration: number;
  bossTier?: number;
}

export const ANCHOR_AURA_RADIUS = 165;
export const BOSS_PLATE_HALF_ARC = 0.42;
const SNIPER_AIM_DURATION = 1.4;
const SNIPER_LOCK_FREEZE_AT = 0.42;
const SNIPER_FIRE_DURATION = 0.16;

let nextEntityId = 1;

export function resetEntityIds(): void {
  nextEntityId = 1;
}

function normalizeAngleDiff(a: number, b: number): number {
  let diff = a - b;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function isBlockedByAegisShield(
  enemy: EnemyEntity,
  dashDir: Vec2
): boolean {
  if (enemy.type !== 'AEGIS' || !enemy.shieldActive) return false;
  const shieldNormalX = Math.cos(enemy.facingAngle);
  const shieldNormalY = Math.sin(enemy.facingAngle);
  const dot = dashDir.x * shieldNormalX + dashDir.y * shieldNormalY;
  return dot < -0.2;
}

export function findBlockingBossPlate(
  enemy: EnemyEntity,
  dashDir: Vec2
): number {
  if (enemy.type !== 'BOSS' || enemy.bossShieldAngles.length === 0) return -1;
  const hitNormalAngle = Math.atan2(-dashDir.y, -dashDir.x);
  for (let i = 0; i < enemy.bossShieldAngles.length; i++) {
    const plateAngle = enemy.bossShieldAngles[i];
    if (Math.abs(normalizeAngleDiff(hitNormalAngle, plateAngle)) <= BOSS_PLATE_HALF_ARC) {
      return i;
    }
  }
  return -1;
}

export function createEnemy(
  type: EnemyType,
  pos: Vec2,
  playerPos: Vec2,
  initialVel: Vec2 = { x: 0, y: 0 },
  spawnGrace = 0,
  bossTier = 1
): EnemyEntity {
  const angleToPlayer = Math.atan2(playerPos.y - pos.y, playerPos.x - pos.x);

  const specs: Record<
    EnemyType,
    { radius: number; points: number; xpValue: number }
  > = {
    DRIFTER: { radius: 18, points: 100, xpValue: 12 },
    MINI_DRIFTER: { radius: 12, points: 60, xpValue: 8 },
    AEGIS: { radius: 22, points: 200, xpValue: 22 },
    SNIPER: { radius: 19, points: 220, xpValue: 24 },
    SPLITTER: { radius: 24, points: 250, xpValue: 24 },
    ANCHOR: { radius: 21, points: 280, xpValue: 28 },
    BOSS: {
      radius: 44,
      points: 1500 * bossTier,
      xpValue: bossTier === 1 ? 110 : bossTier === 2 ? 175 : 250,
    },
  };

  const bossMaxHp =
    type === 'BOSS'
      ? bossTier === 1
        ? 6
        : bossTier === 2
          ? 10
          : 14 + (bossTier - 3) * 4
      : 1;

  const plateCount =
    type === 'BOSS' ? Math.min(4, 1 + bossTier) : 0;
  const bossShieldAngles = Array.from(
    { length: plateCount },
    (_, idx) => (Math.PI * 2 * idx) / plateCount
  );

  const entity: EnemyEntity = {
    id: nextEntityId++,
    type,
    pos: { ...pos },
    radius: specs[type].radius,
    points: specs[type].points,
    xpValue: specs[type].xpValue,
    hp: bossMaxHp,
    maxHp: bossMaxHp,
    alive: true,
    shieldActive: type === 'AEGIS',
    facingAngle: angleToPlayer,
    vel: { ...initialVel },
    spawnGrace,
    sniperPhase: 'MOVE',
    sniperTimer: type === 'BOSS' ? 1.8 : 1.35,
    laserTargetEnd: null,
    bossLaserEnds: [],
    bossTier,
    bossShieldAngles,
    bossPhase2Triggered: false,
    pulsePhase: 0,
  };

  if (type === 'AEGIS') {
    entity.isBlocked = (incomingDir: Vec2) =>
      isBlockedByAegisShield(entity, incomingDir);
  } else if (type === 'BOSS') {
    entity.isBlocked = (incomingDir: Vec2) =>
      findBlockingBossPlate(entity, incomingDir) !== -1;
  }

  return entity;
}

export function spawnSplitterChildren(
  parent: EnemyEntity,
  playerPos: Vec2
): EnemyEntity[] {
  const perpAngle = parent.facingAngle + Math.PI / 2;
  const burstSpeed = 240;
  const children: EnemyEntity[] = [];

  for (const sign of [-1, 1]) {
    const a = perpAngle + (sign === 1 ? 0 : Math.PI);
    const offsetPos = {
      x: parent.pos.x + Math.cos(a) * 22,
      y: parent.pos.y + Math.sin(a) * 22,
    };
    const burstVel = {
      x: Math.cos(a) * burstSpeed,
      y: Math.sin(a) * burstSpeed,
    };
    children.push(
      createEnemy('MINI_DRIFTER', offsetPos, playerPos, burstVel, 0.42)
    );
  }
  return children;
}

export interface EnemyUpdateResult {
  playerHitByHazard: boolean;
  anchorJamActive: boolean;
}

function buildBossLaserFan(
  origin: Vec2,
  centerAngle: number,
  tier: number,
  bounds: ArenaBounds
): Vec2[] {
  const spreadOffsets =
    tier === 1
      ? [-0.36, 0.36]
      : tier === 2
        ? [-0.46, 0, 0.46]
        : [-0.6, -0.2, 0.2, 0.6];

  return spreadOffsets.map((offset) => {
    const a = centerAngle + offset;
    return rayArenaExit(origin, { x: Math.cos(a), y: Math.sin(a) }, bounds);
  });
}

export function updateEnemies(
  enemies: EnemyEntity[],
  playerPos: Vec2,
  playerRadius: number,
  playerIsDashing: boolean,
  bounds: ArenaBounds,
  simDt: number
): EnemyUpdateResult {
  let playerHitByHazard = false;
  let anchorJamActive = false;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e.alive) continue;

    if (e.spawnGrace > 0) {
      e.spawnGrace = Math.max(0, e.spawnGrace - simDt);
    }
    e.pulsePhase += simDt * 3.5;

    const toPlayerX = playerPos.x - e.pos.x;
    const toPlayerY = playerPos.y - e.pos.y;
    const distToPlayer = Math.hypot(toPlayerX, toPlayerY) || 1;
    const dirX = toPlayerX / distToPlayer;
    const dirY = toPlayerY / distToPlayer;
    const targetAngle = Math.atan2(dirY, dirX);

    switch (e.type) {
      case 'DRIFTER': {
        e.facingAngle = targetAngle;
        const speed = 115;
        e.pos.x += dirX * speed * simDt;
        e.pos.y += dirY * speed * simDt;
        break;
      }

      case 'MINI_DRIFTER': {
        e.facingAngle = targetAngle;
        const speed = 175;
        e.pos.x += (dirX * speed + e.vel.x) * simDt;
        e.pos.y += (dirY * speed + e.vel.y) * simDt;
        e.vel.x *= Math.pow(0.01, simDt);
        e.vel.y *= Math.pow(0.01, simDt);
        break;
      }

      case 'AEGIS': {
        if (!playerIsDashing && e.spawnGrace <= 0) {
          const diff = normalizeAngleDiff(targetAngle, e.facingAngle);
          const maxTurn = 1.25 * simDt;
          e.facingAngle += Math.max(-maxTurn, Math.min(maxTurn, diff));
        }

        if (e.spawnGrace <= 0) {
          const speed = e.shieldActive ? 68 : 105;
          e.pos.x += Math.cos(e.facingAngle) * speed * simDt;
          e.pos.y += Math.sin(e.facingAngle) * speed * simDt;
        }
        e.pos.x += e.vel.x * simDt;
        e.pos.y += e.vel.y * simDt;
        e.vel.x *= Math.pow(0.002, simDt);
        e.vel.y *= Math.pow(0.002, simDt);
        break;
      }

      case 'SPLITTER': {
        e.facingAngle += simDt * 1.2;
        const speed = 82;
        e.pos.x += dirX * speed * simDt;
        e.pos.y += dirY * speed * simDt;
        break;
      }

      case 'ANCHOR': {
        const speed = 52;
        e.pos.x += dirX * speed * simDt;
        e.pos.y += dirY * speed * simDt;
        if (distToPlayer <= ANCHOR_AURA_RADIUS) {
          anchorJamActive = true;
        }
        break;
      }

      case 'SNIPER': {
        e.sniperTimer -= simDt;
        if (e.sniperPhase === 'MOVE') {
          e.facingAngle = targetAngle;
          const moveSign = distToPlayer < 260 ? -1 : 0.35;
          e.pos.x += dirX * 55 * moveSign * simDt;
          e.pos.y += dirY * 55 * moveSign * simDt;

          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'AIMING';
            e.sniperTimer = SNIPER_AIM_DURATION;
            e.laserTargetEnd = rayArenaExit(e.pos, { x: dirX, y: dirY }, bounds);
          }
        } else if (e.sniperPhase === 'AIMING') {
          if (e.sniperTimer > SNIPER_LOCK_FREEZE_AT) {
            e.facingAngle = targetAngle;
            e.laserTargetEnd = rayArenaExit(
              e.pos,
              { x: Math.cos(e.facingAngle), y: Math.sin(e.facingAngle) },
              bounds
            );
          }
          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'FIRING';
            e.sniperTimer = SNIPER_FIRE_DURATION;
          }
        } else if (e.sniperPhase === 'FIRING') {
          if (e.laserTargetEnd && !playerIsDashing) {
            const beamDist = distancePointToSegment(
              playerPos,
              e.pos,
              e.laserTargetEnd
            );
            if (beamDist <= playerRadius + 4) {
              playerHitByHazard = true;
            }
          }
          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'MOVE';
            e.sniperTimer = 1.85;
            e.laserTargetEnd = null;
          }
        }
        break;
      }

      case 'BOSS': {
        // Freeze plate rotation while player is dashing so bank shots stay deterministic
        if (!playerIsDashing) {
          const spinRate = (e.bossPhase2Triggered ? 1.25 : 0.85) * simDt;
          for (let p = 0; p < e.bossShieldAngles.length; p++) {
            e.bossShieldAngles[p] += spinRate;
          }
        }

        if (e.bossTier >= 3 && distToPlayer <= 135) {
          anchorJamActive = true;
        }

        e.sniperTimer -= simDt;
        if (e.sniperPhase === 'MOVE') {
          e.facingAngle = targetAngle;
          const speed = e.bossPhase2Triggered ? 68 : 46;
          e.pos.x += dirX * speed * simDt;
          e.pos.y += dirY * speed * simDt;

          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'AIMING';
            e.sniperTimer = 1.5;
            e.bossLaserEnds = buildBossLaserFan(
              e.pos,
              targetAngle,
              e.bossTier,
              bounds
            );
          }
        } else if (e.sniperPhase === 'AIMING') {
          if (e.sniperTimer > 0.48) {
            e.facingAngle = targetAngle;
            e.bossLaserEnds = buildBossLaserFan(
              e.pos,
              targetAngle,
              e.bossTier,
              bounds
            );
          }
          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'FIRING';
            e.sniperTimer = 0.2;
          }
        } else if (e.sniperPhase === 'FIRING') {
          if (!playerIsDashing) {
            for (const endPt of e.bossLaserEnds) {
              const beamDist = distancePointToSegment(playerPos, e.pos, endPt);
              if (beamDist <= playerRadius + 5) {
                playerHitByHazard = true;
                break;
              }
            }
          }
          if (e.sniperTimer <= 0) {
            e.sniperPhase = 'MOVE';
            e.sniperTimer = e.bossPhase2Triggered ? 1.45 : 2.05;
            e.bossLaserEnds = [];
          }
        }
        break;
      }
    }

    for (let j = i + 1; j < enemies.length; j++) {
      const other = enemies[j];
      if (!other.alive) continue;
      const sx = e.pos.x - other.pos.x;
      const sy = e.pos.y - other.pos.y;
      const d = Math.hypot(sx, sy);
      const minSep = e.radius + other.radius + 10;
      if (d > 0.01 && d < minSep) {
        const push = ((minSep - d) / minSep) * 140 * simDt;
        const nx = sx / d;
        const ny = sy / d;
        const eWeight = e.type === 'BOSS' ? 0.15 : 1;
        const oWeight = other.type === 'BOSS' ? 0.15 : 1;
        e.pos.x += nx * push * eWeight;
        e.pos.y += ny * push * eWeight;
        other.pos.x -= nx * push * oWeight;
        other.pos.y -= ny * push * oWeight;
      }
    }

    const edgePad = e.type === 'BOSS' ? 32 : 0;
    e.pos.x = Math.max(bounds.minX + edgePad, Math.min(bounds.maxX - edgePad, e.pos.x));
    e.pos.y = Math.max(bounds.minY + edgePad, Math.min(bounds.maxY - edgePad, e.pos.y));

    if (
      !playerIsDashing &&
      e.spawnGrace <= 0 &&
      distToPlayer <= playerRadius + e.radius - 3
    ) {
      playerHitByHazard = true;
    }
  }

  return { playerHitByHazard, anchorJamActive };
}

export function renderSpawnTelegraphs(
  ctx: CanvasRenderingContext2D,
  telegraphs: readonly SpawnTelegraph[]
): void {
  for (const t of telegraphs) {
    const progress = 1 - Math.max(0, t.timer / t.duration);
    const outerRadius = t.type === 'BOSS' ? 54 : 26;

    ctx.save();
    ctx.translate(t.pos.x, t.pos.y);

    ctx.strokeStyle =
      t.type === 'BOSS'
        ? 'rgba(255, 184, 0, 0.5)'
        : 'rgba(255, 42, 84, 0.35)';
    ctx.lineWidth = t.type === 'BOSS' ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = t.type === 'BOSS' ? '#FFB800' : '#FF2A54';
    ctx.lineWidth = t.type === 'BOSS' ? 3 : 2;
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius * (1.35 - progress * 0.85), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 42, 84, 0.6)';
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();
  }
}

export function renderEnemies(
  ctx: CanvasRenderingContext2D,
  enemies: readonly EnemyEntity[],
  lockedIds: readonly number[],
  blockedIds: readonly number[],
  sprites: GlowSpriteCache
): void {
  // Pass 1: Auras & Sniper / Boss sightlines
  for (const e of enemies) {
    if (!e.alive) continue;

    if (e.type === 'ANCHOR' || (e.type === 'BOSS' && e.bossTier >= 3)) {
      const auraRadius = e.type === 'BOSS' ? 135 : ANCHOR_AURA_RADIUS;
      const pulse = 0.14 + Math.sin(e.pulsePhase) * 0.04;
      ctx.save();
      ctx.fillStyle = `rgba(255, 255, 255, ${pulse * 0.35})`;
      ctx.strokeStyle = `rgba(255, 255, 255, ${pulse + 0.18})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, auraRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (e.type === 'SNIPER' && e.laserTargetEnd) {
      ctx.save();
      if (e.sniperPhase === 'AIMING') {
        const locked = e.sniperTimer <= SNIPER_LOCK_FREEZE_AT;
        ctx.strokeStyle = locked
          ? 'rgba(255, 42, 84, 0.85)'
          : 'rgba(192, 132, 252, 0.45)';
        ctx.lineWidth = locked ? 2 : 1.25;
        if (!locked) ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(e.pos.x, e.pos.y);
        ctx.lineTo(e.laserTargetEnd.x, e.laserTargetEnd.y);
        ctx.stroke();
      } else if (e.sniperPhase === 'FIRING') {
        ctx.strokeStyle = '#FF2A54';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(e.pos.x, e.pos.y);
        ctx.lineTo(e.laserTargetEnd.x, e.laserTargetEnd.y);
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(e.pos.x, e.pos.y);
        ctx.lineTo(e.laserTargetEnd.x, e.laserTargetEnd.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (e.type === 'BOSS' && e.bossLaserEnds.length > 0) {
      ctx.save();
      for (const endPt of e.bossLaserEnds) {
        if (e.sniperPhase === 'AIMING') {
          const locked = e.sniperTimer <= 0.48;
          ctx.strokeStyle = locked
            ? 'rgba(255, 42, 84, 0.9)'
            : 'rgba(255, 184, 0, 0.48)';
          ctx.lineWidth = locked ? 2.4 : 1.5;
          if (!locked) ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(e.pos.x, e.pos.y);
          ctx.lineTo(endPt.x, endPt.y);
          ctx.stroke();
        } else if (e.sniperPhase === 'FIRING') {
          ctx.strokeStyle = '#FF2A54';
          ctx.lineWidth = 12;
          ctx.beginPath();
          ctx.moveTo(e.pos.x, e.pos.y);
          ctx.lineTo(endPt.x, endPt.y);
          ctx.stroke();

          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(e.pos.x, e.pos.y);
          ctx.lineTo(endPt.x, endPt.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  // Pass 2: Pre-cached Neon Enemy Sprites, Boss Geometry & Lock Rings
  for (const e of enemies) {
    if (!e.alive) continue;
    const isLocked = lockedIds.includes(e.id);
    const isBlocked = blockedIds.includes(e.id);
    const alpha = e.spawnGrace > 0 ? 0.45 : 1;

    switch (e.type) {
      case 'DRIFTER':
        sprites.drawCentered(
          ctx,
          'DRIFTER',
          e.pos.x,
          e.pos.y,
          e.facingAngle,
          1,
          1,
          alpha
        );
        break;

      case 'MINI_DRIFTER':
        sprites.drawCentered(
          ctx,
          'MINI_DRIFTER',
          e.pos.x,
          e.pos.y,
          e.facingAngle,
          1,
          1,
          alpha
        );
        break;

      case 'AEGIS':
        sprites.drawCentered(
          ctx,
          e.shieldActive ? 'AEGIS_SHIELDED' : 'AEGIS_EXPOSED',
          e.pos.x,
          e.pos.y,
          e.facingAngle,
          1,
          1,
          alpha
        );
        break;

      case 'SNIPER':
        sprites.drawCentered(
          ctx,
          'SNIPER',
          e.pos.x,
          e.pos.y,
          e.facingAngle,
          1,
          1,
          alpha
        );
        break;

      case 'SPLITTER':
        sprites.drawCentered(
          ctx,
          'SPLITTER',
          e.pos.x,
          e.pos.y,
          e.facingAngle,
          1,
          1,
          alpha
        );
        break;

      case 'ANCHOR':
        sprites.drawCentered(
          ctx,
          'ANCHOR',
          e.pos.x,
          e.pos.y,
          0,
          1,
          1,
          alpha
        );
        break;

      case 'BOSS': {
        ctx.save();
        ctx.translate(e.pos.x, e.pos.y);
        ctx.globalAlpha = alpha;

        // Outer crimson core octagon
        ctx.fillStyle = '#180912';
        ctx.strokeStyle = e.bossPhase2Triggered ? '#FFB800' : '#FF2A54';
        ctx.shadowColor = e.bossPhase2Triggered ? '#FFB800' : '#FF2A54';
        ctx.shadowBlur = 18;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (Math.PI * 2 * k) / 8 + e.pulsePhase * 0.12;
          const r = e.radius;
          if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner pulsing reactor ring
        const innerR = 16 + Math.sin(e.pulsePhase * 1.4) * 3;
        ctx.strokeStyle = '#00F0FF';
        ctx.shadowColor = '#00F0FF';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, innerR, 0, Math.PI * 2);
        ctx.stroke();

        // Rotating Aegis Armor Plates
        ctx.strokeStyle = '#FFB800';
        ctx.shadowColor = '#FFB800';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        for (const plateAngle of e.bossShieldAngles) {
          ctx.beginPath();
          ctx.arc(
            0,
            0,
            e.radius + 11,
            plateAngle - BOSS_PLATE_HALF_ARC,
            plateAngle + BOSS_PLATE_HALF_ARC
          );
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
    }

    if (isBlocked || isLocked) {
      ctx.save();
      ctx.translate(e.pos.x, e.pos.y);
      if (isBlocked) {
        ctx.strokeStyle = '#00F0FF';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 15, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isLocked) {
        ctx.strokeStyle = '#FFB800';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 12, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}