// src/systems/director.ts
import type { SeededRNG } from '../core/rng';
import {
  type EnemyEntity,
  type EnemyType,
  type SpawnTelegraph,
  createEnemy,
} from '../entities/enemies';
import type { ArenaBounds, Vec2 } from '../physics/collision';

const TELEGRAPH_DURATION = 0.85;
const BATCH_COOLDOWN = 3.2;
const MIN_ENEMY_COST = 2;

export class WaveDirector {
  public wave = 1;
  private remainingBudget = 0;
  private spawnCooldown = 0;
  private telegraphs: SpawnTelegraph[] = [];
  private nextTelegraphId = 1;

  public reset(rng: SeededRNG): void {
    this.wave = 1;
    this.telegraphs = [];
    this.startWave(1, rng);
  }

  public getTelegraphs(): readonly SpawnTelegraph[] {
    return this.telegraphs;
  }

  public isBossWave(waveNumber = this.wave): boolean {
    return waveNumber > 0 && waveNumber % 5 === 0;
  }

  public startWave(waveNumber: number, _rng: SeededRNG): void {
    this.wave = waveNumber;
    this.telegraphs = [];

    if (this.isBossWave(waveNumber)) {
      const bossTier = Math.floor(waveNumber / 5);
      this.telegraphs.push({
        id: this.nextTelegraphId++,
        type: 'BOSS',
        pos: { x: 450, y: 210 },
        timer: 1.15,
        duration: 1.15,
        bossTier,
      });
      this.remainingBudget = 4 + bossTier * 4;
      this.spawnCooldown = 2.4;
      return;
    }

    this.remainingBudget =
      10 + 4 * waveNumber + Math.floor(0.35 * waveNumber * waveNumber);
    this.spawnCooldown = 0.15;
  }

  public update(
    simDt: number,
    enemies: EnemyEntity[],
    playerPos: Vec2,
    bounds: ArenaBounds,
    rng: SeededRNG
  ): boolean {
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      const t = this.telegraphs[i];
      t.timer -= simDt;
      if (t.timer <= 0) {
        const spawnPos =
          t.type === 'BOSS' && Math.hypot(t.pos.x - playerPos.x, t.pos.y - playerPos.y) < 160
            ? { x: 450, y: playerPos.y < 450 ? 690 : 210 }
            : t.pos;
        enemies.push(
          createEnemy(
            t.type,
            spawnPos,
            playerPos,
            { x: 0, y: 0 },
            t.type === 'BOSS' ? 0.35 : 0,
            t.bossTier ?? 1
          )
        );
        this.telegraphs.splice(i, 1);
      }
    }

    const activeCount =
      enemies.filter((e) => e.alive).length + this.telegraphs.length;

    if (this.remainingBudget >= MIN_ENEMY_COST) {
      this.spawnCooldown -= simDt;
      if (this.spawnCooldown <= 0 || activeCount <= 1) {
        const batchBudget = Math.min(
          this.remainingBudget,
          Math.max(6, Math.ceil(this.remainingBudget * 0.6))
        );
        this.queueSpawnBatch(batchBudget, enemies, playerPos, bounds, rng);
        this.spawnCooldown = BATCH_COOLDOWN;
      }
      return false;
    }

    if (activeCount === 0) {
      this.remainingBudget = 0;
      return true;
    }

    return false;
  }

  private queueSpawnBatch(
    budgetToSpend: number,
    enemies: readonly EnemyEntity[],
    playerPos: Vec2,
    bounds: ArenaBounds,
    rng: SeededRNG
  ): void {
    let spent = 0;

    while (spent < budgetToSpend && this.remainingBudget >= MIN_ENEMY_COST) {
      const activeAegisCount =
        enemies.filter((e) => e.alive && e.type === 'AEGIS').length +
        this.telegraphs.filter((t) => t.type === 'AEGIS').length;
      const maxAegis = this.wave <= 2 ? 2 : 3;

      const pool = this.getArchetypePoolForWave(this.wave).filter(
        (item) =>
          item.cost <= this.remainingBudget &&
          (item.type !== 'AEGIS' || activeAegisCount < maxAegis)
      );
      if (pool.length === 0) break;

      const pick = rng.pick(pool);
      const pos = this.findSafeSpawnPos(playerPos, bounds, rng);

      this.telegraphs.push({
        id: this.nextTelegraphId++,
        type: pick.type,
        pos,
        timer: TELEGRAPH_DURATION,
        duration: TELEGRAPH_DURATION,
      });

      this.remainingBudget -= pick.cost;
      spent += pick.cost;
    }
  }

  private getArchetypePoolForWave(
    wave: number
  ): { type: EnemyType; cost: number }[] {
    const pool: { type: EnemyType; cost: number }[] = [
      { type: 'DRIFTER', cost: 2 },
    ];
    if (wave >= 2) pool.push({ type: 'AEGIS', cost: 5 });
    if (wave >= 3) pool.push({ type: 'SNIPER', cost: 4 });
    if (wave >= 4) pool.push({ type: 'SPLITTER', cost: 5 });
    if (wave >= 5) pool.push({ type: 'ANCHOR', cost: 5 });
    return pool;
  }

  private findSafeSpawnPos(
    playerPos: Vec2,
    bounds: ArenaBounds,
    rng: SeededRNG
  ): Vec2 {
    const pad = 42;
    for (let attempt = 0; attempt < 30; attempt++) {
      const candidate: Vec2 = {
        x: rng.range(bounds.minX + pad, bounds.maxX - pad),
        y: rng.range(bounds.minY + pad, bounds.maxY - pad),
      };
      if (
        Math.hypot(candidate.x - playerPos.x, candidate.y - playerPos.y) >= 175
      ) {
        return candidate;
      }
    }
    return {
      x: playerPos.x < 450 ? bounds.maxX - 60 : bounds.minX + 60,
      y: playerPos.y < 450 ? bounds.maxY - 60 : bounds.minY + 60,
    };
  }
}