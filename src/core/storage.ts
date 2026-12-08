// src/core/storage.ts
export interface PlayerRecords {
  version: number;
  highScore: number;
  bestWave: number;
  maxCombo: number;
  totalKills: number;
  dailyDate: string;
  dailyBestScore: number;
}

const STORAGE_KEY = 'vector_slash_records_v1';

function createDefaultRecords(today: string): PlayerRecords {
  return {
    version: 1,
    highScore: 0,
    bestWave: 1,
    maxCombo: 0,
    totalKills: 0,
    dailyDate: today,
    dailyBestScore: 0,
  };
}

export function loadRecords(todayUtc: string): PlayerRecords {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultRecords(todayUtc);
    const parsed = JSON.parse(raw) as Partial<PlayerRecords>;
    const isSameDay = parsed.dailyDate === todayUtc;

    return {
      version: 1,
      highScore: Number(parsed.highScore) || 0,
      bestWave: Math.max(1, Number(parsed.bestWave) || 1),
      maxCombo: Number(parsed.maxCombo) || 0,
      totalKills: Number(parsed.totalKills) || 0,
      dailyDate: todayUtc,
      dailyBestScore: isSameDay ? Number(parsed.dailyBestScore) || 0 : 0,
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
    version: 1,
    highScore: Math.max(current.highScore, params.score),
    bestWave: Math.max(current.bestWave, params.wave),
    maxCombo: Math.max(current.maxCombo, params.maxCombo),
    totalKills: current.totalKills + params.kills,
    dailyDate: params.todayUtc,
    dailyBestScore: params.isDaily
      ? Math.max(current.dailyBestScore, params.score)
      : current.dailyBestScore,
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors in private browsing modes
  }

  return {
    records: updated,
    isNewBest: params.isDaily ? isNewDailyBest : isNewGlobalBest,
  };
}