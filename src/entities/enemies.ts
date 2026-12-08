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
  | 'ANCHOR';

export interface EnemyEntity extends TargetCircle {
  type: EnemyType;
  alive: boolean;
  shieldActive: boolean;
  facingAngle: number;
  vel: Vec2;
  points: number;
  spawnGrace: number;

  // Sniper state
  sniperPhase: 'MOVE' | 'AIMING' | 'FIRING';
  sniperTimer: number;
  laserTargetEnd: Vec2 | null;

  // Anchor pulse animation
  pulsePhase: number;
}

export interface SpawnTelegraph {
  id: number;
  type: EnemyType;
  pos: Vec2;
  timer: number;
  duration: number;
}

export const ANCHOR_AURA_RADIUS = 165;
const SNIPER_AIM_DURATION = 1.4;
const SNIPER_LOCK_FREEZE_AT = 0.42;
const SNIPER_FIRE_DURATION = 0.16;

let nextEntityId = 1;

export function resetEntityIds(): void {
  nextEntityId = 1;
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

export function createEnemy(
  type: EnemyType,
  pos: Vec2,
  playerPos: Vec2,
  initialVel: Vec2 = { x: 0, y: 0 },
  spawnGrace = 0
): EnemyEntity {
  const angleToPlayer = Math.atan2(playerPos.y - pos.y, playerPos.x - pos.x);

  const specs: Record<EnemyType, { radius: number; points: number }> = {
    DRIFTER: { radius: 18, points: 100 },
    MINI_DRIFTER: { radius: 12, points: 60 },
    AEGIS: { radius: 22, points: 200 },
    SNIPER: { radius: 19, points: 220 },
    SPLITTER: { radius: 24, points: 250 },
    ANCHOR: { radius: 21, points: 280 },
  };

  const entity: EnemyEntity = {
    id: nextEntityId++,
    type,
    pos: { ...pos },
    radius: specs[type].radius,
    points: specs[type].points,
    alive: true,
    shieldActive: type === 'AEGIS',
    facingAngle: angleToPlayer,
    vel: { ...initialVel },
    spawnGrace,
    sniperPhase: 'MOVE',
    sniperTimer: 1.35,
    laserTargetEnd: null,
    pulsePhase: 0,
  };

  if (type === 'AEGIS') {
    entity.isBlocked = (incomingDir: Vec2) =>
      isBlockedByAegisShield(entity, incomingDir);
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
        // Freeze shield rotation while player is dashing so bank shots stay true
        if (!playerIsDashing && e.spawnGrace <= 0) {
          let diff = targetAngle - e.facingAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 1.25 * simDt;
          e.facingAngle += Math.max(-maxTurn, Math.min(maxTurn, diff));
        }

        // Advance faster once shield is broken, or recoil smoothly during stagger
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
        e.pos.x += nx * push;
        e.pos.y += ny * push;
        other.pos.x -= nx * push;
        other.pos.y -= ny * push;
      }
    }

    e.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, e.pos.x));
    e.pos.y = Math.max(bounds.minY, Math.min(bounds.maxY, e.pos.y));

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
    const outerRadius = 26;

    ctx.save();
    ctx.translate(t.pos.x, t.pos.y);

    ctx.strokeStyle = 'rgba(255, 42, 84, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#FF2A54';
    ctx.lineWidth = 2;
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
  // Pass 1: Auras & Sniper sightlines
  for (const e of enemies) {
    if (!e.alive) continue;

    if (e.type === 'ANCHOR') {
      const pulse = 0.14 + Math.sin(e.pulsePhase) * 0.04;
      ctx.save();
      ctx.fillStyle = `rgba(255, 255, 255, ${pulse * 0.35})`;
      ctx.strokeStyle = `rgba(255, 255, 255, ${pulse + 0.18})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, ANCHOR_AURA_RADIUS, 0, Math.PI * 2);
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
  }

  // Pass 2: Pre-cached Neon Enemy Sprites & Lock Rings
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
    }

    if (isBlocked || isLocked) {
      ctx.save();
      ctx.translate(e.pos.x, e.pos.y);
      if (isBlocked) {
        ctx.strokeStyle = '#00F0FF';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 9, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isLocked) {
        ctx.strokeStyle = '#FFB800';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}