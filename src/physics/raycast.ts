// src/physics/raycast.ts
import {
  type ArenaBounds,
  type Vec2,
  advanceUntilWall,
  intersectSegmentCircle,
} from './collision';

export interface RaySegment {
  from: Vec2;
  to: Vec2;
}

export interface AimPreview {
  segments: RaySegment[];
  bouncePoint: Vec2 | null;
  lockedTargetIds: number[];
  blockedTargetIds: number[];
}

export interface TargetCircle {
  id: number;
  pos: Vec2;
  radius: number;
  isBlocked?: (incomingDir: Vec2) => boolean;
}

export function computeAimPreview(
  origin: Vec2,
  dir: Vec2,
  maxDistance: number,
  maxBounces: number,
  bounds: ArenaBounds,
  playerRadius: number,
  targets: readonly TargetCircle[]
): AimPreview {
  const segments: RaySegment[] = [];
  const lockedTargetIds: number[] = [];
  const blockedTargetIds: number[] = [];
  let bouncePoint: Vec2 | null = null;

  let currPos = { ...origin };
  let currDir = { ...dir };
  let remaining = maxDistance;
  let bounces = 0;

  while (remaining > 0.5 && bounces <= maxBounces) {
    const step = advanceUntilWall(currPos, currDir, remaining, bounds);

    // Check if an Aegis shield blocks this segment earliest
    let earliestBlock: { id: number; t: number } | null = null;
    const segmentHits: { id: number; t: number; blocked: boolean }[] = [];

    for (const target of targets) {
      if (
        lockedTargetIds.includes(target.id) ||
        blockedTargetIds.includes(target.id)
      ) {
        continue;
      }
      const t = intersectSegmentCircle(
        currPos,
        step.endPos,
        target.pos,
        playerRadius + target.radius
      );
      if (t !== null) {
        const blocked = target.isBlocked ? target.isBlocked(currDir) : false;
        segmentHits.push({ id: target.id, t, blocked });
        if (blocked && (!earliestBlock || t < earliestBlock.t)) {
          earliestBlock = { id: target.id, t };
        }
      }
    }

    if (earliestBlock) {
      const stopPos: Vec2 = {
        x: currPos.x + (step.endPos.x - currPos.x) * earliestBlock.t,
        y: currPos.y + (step.endPos.y - currPos.y) * earliestBlock.t,
      };
      segments.push({ from: { ...currPos }, to: stopPos });
      blockedTargetIds.push(earliestBlock.id);

      // Register any unblocked kills that occur BEFORE hitting the shield
      for (const hit of segmentHits) {
        if (!hit.blocked && hit.t < earliestBlock.t) {
          lockedTargetIds.push(hit.id);
        }
      }
      break;
    }

    segments.push({ from: { ...currPos }, to: { ...step.endPos } });
    for (const hit of segmentHits) {
      if (!hit.blocked) {
        lockedTargetIds.push(hit.id);
      }
    }

    remaining -= step.distanceTraveled;
    currPos = step.endPos;
    currDir = step.endDir;

    if (step.bounced) {
      if (bounces === 0 && step.hitPoint) {
        bouncePoint = step.hitPoint;
      }
      bounces++;
    } else {
      break;
    }
  }

  return { segments, bouncePoint, lockedTargetIds, blockedTargetIds };
}