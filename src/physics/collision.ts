// src/physics/collision.ts
export interface Vec2 {
  x: number;
  y: number;
}

export interface ArenaBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SegmentBounceResult {
  endPos: Vec2;
  endDir: Vec2;
  bounced: boolean;
  hitPoint: Vec2 | null;
  normal: Vec2 | null;
  distanceTraveled: number;
}

export function intersectSegmentCircle(
  p0: Vec2,
  p1: Vec2,
  center: Vec2,
  radius: number
): number | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const fx = p0.x - center.x;
  const fy = p0.y - center.y;

  const a = dx * dx + dy * dy;
  if (a < 1e-8) {
    return fx * fx + fy * fy <= radius * radius ? 0 : null;
  }

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;

  if (c <= 0) return 0;

  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;

  const sqrtDisc = Math.sqrt(discriminant);
  const t1 = (-b - sqrtDisc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;

  const t2 = (-b + sqrtDisc) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;

  return null;
}

export function distancePointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-8) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq)
  );
  const projX = a.x + t * abx;
  const projY = a.y + t * aby;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function rayArenaExit(
  origin: Vec2,
  dir: Vec2,
  bounds: ArenaBounds
): Vec2 {
  const step = advanceUntilWall(origin, dir, 2000, bounds);
  return step.endPos;
}

export function advanceUntilWall(
  start: Vec2,
  dir: Vec2,
  distance: number,
  bounds: ArenaBounds
): SegmentBounceResult {
  let tMin = 1;
  let normal: Vec2 | null = null;

  const vx = dir.x * distance;
  const vy = dir.y * distance;

  if (vx < -1e-6 && start.x + vx < bounds.minX) {
    const t = (bounds.minX - start.x) / vx;
    if (t >= 0 && t < tMin) {
      tMin = t;
      normal = { x: 1, y: 0 };
    }
  } else if (vx > 1e-6 && start.x + vx > bounds.maxX) {
    const t = (bounds.maxX - start.x) / vx;
    if (t >= 0 && t < tMin) {
      tMin = t;
      normal = { x: -1, y: 0 };
    }
  }

  if (vy < -1e-6 && start.y + vy < bounds.minY) {
    const t = (bounds.minY - start.y) / vy;
    if (t >= 0 && t < tMin) {
      tMin = t;
      normal = { x: 0, y: 1 };
    }
  } else if (vy > 1e-6 && start.y + vy > bounds.maxY) {
    const t = (bounds.maxY - start.y) / vy;
    if (t >= 0 && t < tMin) {
      tMin = t;
      normal = { x: 0, y: -1 };
    }
  }

  const endPos: Vec2 = {
    x: start.x + vx * tMin,
    y: start.y + vy * tMin,
  };

  if (!normal) {
    return {
      endPos,
      endDir: { ...dir },
      bounced: false,
      hitPoint: null,
      normal: null,
      distanceTraveled: distance,
    };
  }

  const dot = dir.x * normal.x + dir.y * normal.y;
  const endDir: Vec2 = {
    x: dir.x - 2 * dot * normal.x,
    y: dir.y - 2 * dot * normal.y,
  };

  endPos.x += normal.x * 0.01;
  endPos.y += normal.y * 0.01;

  return {
    endPos,
    endDir,
    bounced: true,
    hitPoint: { ...endPos },
    normal,
    distanceTraveled: distance * tMin,
  };
}