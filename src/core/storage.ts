// src/core/storage.ts
import { FUSION_RECIPES, type SkinId } from '../systems/upgrades';

export interface PlayerRecords {
  version: number;
  highScore: number;
  bestWave: number;
  maxCombo: number;
  totalKills: number;
  dailyDate: string;
  dailyBestScore: number;
  unlockedFusions: string[];
  unlockedSkins: SkinId[];
  equippedSkin: SkinId;
  enemyKills: Record<string, number>;
  maxSingleDashKills: number;
}

const STORAGE_KEY = 'vector_slash_records_v1';

const VALID_SKINS: readonly SkinId[] = [
  'VECTOR_CYAN',
  'ARC_STORM',
  'VOID_RIFT',
  'CHRONO_GOLD',
  'PRISM_SPECTRUM',
  'CRIMSON_KATANA',
];

function createDefaultRecords(today: string): PlayerRecords {
  return {
    version: 2,
    highScore: 0,
    bestWave: 1,
    maxCombo: 0,
    totalKills: 0,
    dailyDate: today,
    dailyBestScore: 0,
    unlockedFusions: [],
    unlockedSkins: ['VECTOR_CYAN'],
    equippedSkin: 'VECTOR_CYAN',
    enemyKills: {},
    maxSingleDashKills: 0,
  };
}

function writeRecords(records: PlayerRecords): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors in private browsing modes
  }
}

export function loadRecords(todayUtc: string): PlayerRecords {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultRecords(todayUtc);
    const parsed = JSON.parse(raw) as Partial<PlayerRecords>;
    const isSameDay = parsed.dailyDate === todayUtc;

    const unlockedSkinsRaw = Array.isArray(parsed.unlockedSkins)
      ? parsed.unlockedSkins.filter((s): s is SkinId =>
          VALID_SKINS.includes(s as SkinId)
        )
      : [];
    if (!unlockedSkinsRaw.includes('VECTOR_CYAN')) {
      unlockedSkinsRaw.unshift('VECTOR_CYAN');
    }

    const equippedSkin: SkinId =
      parsed.equippedSkin && unlockedSkinsRaw.includes(parsed.equippedSkin)
        ? parsed.equippedSkin
        : 'VECTOR_CYAN';

    const unlockedFusions = Array.isArray(parsed.unlockedFusions)
      ? parsed.unlockedFusions.filter((id): id is string => typeof id === 'string')
      : [];

    const enemyKills: Record<string, number> = {};
    if (parsed.enemyKills && typeof parsed.enemyKills === 'object') {
      for (const [k, v] of Object.entries(parsed.enemyKills)) {
        enemyKills[k] = Math.max(0, Number(v) || 0);
      }
    }

    return {
      version: 2,
      highScore: Number(parsed.highScore) || 0,
      bestWave: Math.max(1, Number(parsed.bestWave) || 1),
      maxCombo: Number(parsed.maxCombo) || 0,
      totalKills: Number(parsed.totalKills) || 0,
      dailyDate: todayUtc,
      dailyBestScore: isSameDay ? Number(parsed.dailyBestScore) || 0 : 0,
      unlockedFusions,
      unlockedSkins: unlockedSkinsRaw,
      equippedSkin,
      enemyKills,
      maxSingleDashKills: Math.max(0, Number(parsed.maxSingleDashKills) || 0),
    };
  } catch {
    return createDefaultRecords(todayUtc);
  }
}

export function saveRunResult(params: {
  score: number;
  wave: number;
  maxCombo: number;
  kills: number;
  isDaily: boolean;
  todayUtc: string;
}): { records: PlayerRecords; isNewBest: boolean } {
  const current = loadRecords(params.todayUtc);
  const isNewGlobalBest = params.score > current.highScore && params.score > 0;
  const isNewDailyBest =
    params.isDaily &&
    params.score > current.dailyBestScore &&
    params.score > 0;

  const updated: PlayerRecords = {
    ...current,
    version: 2,
    highScore: Math.max(current.highScore, params.score),
    bestWave: Math.max(current.bestWave, params.wave),
    maxCombo: Math.max(current.maxCombo, params.maxCombo),
    totalKills: current.totalKills + params.kills,
    dailyDate: params.todayUtc,
    dailyBestScore: params.isDaily
      ? Math.max(current.dailyBestScore, params.score)
      : current.dailyBestScore,
  };

  writeRecords(updated);

  return {
    records: updated,
    isNewBest: params.isDaily ? isNewDailyBest : isNewGlobalBest,
  };
}

export function recordFusionUnlock(
  fusionId: string,
  rewardSkinId: SkinId,
  todayUtc: string
): { records: PlayerRecords; newlyUnlocked: boolean } {
  const current = loadRecords(todayUtc);
  let newlyUnlocked = false;

  if (!current.unlockedFusions.includes(fusionId)) {
    current.unlockedFusions.push(fusionId);
    newlyUnlocked = true;
  }
  if (!current.unlockedSkins.includes(rewardSkinId)) {
    current.unlockedSkins.push(rewardSkinId);
    newlyUnlocked = true;
  }

  if (newlyUnlocked) {
    writeRecords(current);
  }
  return { records: current, newlyUnlocked };
}

export function recordEnemyKill(enemyKey: string, todayUtc: string): void {
  const current = loadRecords(todayUtc);
  current.enemyKills[enemyKey] = (current.enemyKills[enemyKey] ?? 0) + 1;
  writeRecords(current);
}

export function recordSingleDashKills(
  dashKills: number,
  todayUtc: string
): { records: PlayerRecords; unlockedCrimson: boolean } {
  const current = loadRecords(todayUtc);
  let changed = false;
  let unlockedCrimson = false;

  if (dashKills > current.maxSingleDashKills) {
    current.maxSingleDashKills = dashKills;
    changed = true;
  }
  if (
    dashKills >= 5 &&
    !current.unlockedSkins.includes('CRIMSON_KATANA')
  ) {
    current.unlockedSkins.push('CRIMSON_KATANA');
    unlockedCrimson = true;
    changed = true;
  }

  if (changed) {
    writeRecords(current);
  }
  return { records: current, unlockedCrimson };
}

export function setEquippedSkin(
  skinId: SkinId,
  todayUtc: string
): PlayerRecords {
  const current = loadRecords(todayUtc);
  if (current.unlockedSkins.includes(skinId)) {
    current.equippedSkin = skinId;
    writeRecords(current);
  }
  return current;
}

export function adminUnlockAll(todayUtc: string): PlayerRecords {
  const current = loadRecords(todayUtc);
  const allFusionIds = FUSION_RECIPES.map((r) => r.id);
  const enemyKeys = ['DRONE', 'AEGIS', 'SNIPER', 'SPLITTER', 'ANCHOR', 'BOSS'];
  const populatedKills = { ...current.enemyKills };
  for (const key of enemyKeys) {
    if (!populatedKills[key] || populatedKills[key] < 1) {
      populatedKills[key] = 1;
    }
  }

  const updated: PlayerRecords = {
    ...current,
    unlockedFusions: allFusionIds,
    unlockedSkins: [...VALID_SKINS],
    enemyKills: populatedKills,
    maxSingleDashKills: Math.max(current.maxSingleDashKills, 5),
  };

  writeRecords(updated);
  return updated;
}

export function adminResetUnlocks(todayUtc: string): PlayerRecords {
  const current = loadRecords(todayUtc);
  const updated: PlayerRecords = {
    ...current,
    unlockedFusions: [],
    unlockedSkins: ['VECTOR_CYAN'],
    equippedSkin: 'VECTOR_CYAN',
    maxSingleDashKills: 0,
  };

  writeRecords(updated);
  return updated;
}