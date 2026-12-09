// src/core/leaderboard.ts
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://tbivxdndvrllobgcxwrh.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_LU-1wHfF3DMTOZ3L9gwxxg_OZfm3vx7';

const CALLSIGN_STORAGE_KEY = 'vector_slash_callsign_v1';

export type LeaderboardMode = 'DAILY' | 'STANDARD';

export interface LeaderboardEntry {
  id: number;
  player_name: string;
  score: number;
  wave: number;
  max_combo: number;
  kills: number;
  mode: LeaderboardMode;
  daily_date: string | null;
  created_at: string;
}

export interface SubmitScorePayload {
  player_name: string;
  score: number;
  wave: number;
  max_combo: number;
  kills: number;
  mode: LeaderboardMode;
  daily_date: string | null;
}

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

export function sanitizeCallsign(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 16);
}

export function loadCallsign(): string {
  try {
    return sanitizeCallsign(localStorage.getItem(CALLSIGN_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function saveCallsign(raw: string): string {
  const clean = sanitizeCallsign(raw);
  try {
    if (clean) {
      localStorage.setItem(CALLSIGN_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(CALLSIGN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
  return clean;
}

export async function fetchTopScores(
  mode: LeaderboardMode,
  dailyDate: string,
  limit = 10
): Promise<{ entries: LeaderboardEntry[]; error: string | null }> {
  let query = supabase
    .from('leaderboard')
    .select(
      'id, player_name, score, wave, max_combo, kills, mode, daily_date, created_at'
    )
    .eq('mode', mode)
    .order('score', { ascending: false })
    .order('wave', { ascending: false })
    .limit(limit);

  if (mode === 'DAILY') {
    query = query.eq('daily_date', dailyDate);
  }

  const { data, error } = await query;
  if (error) {
    return { entries: [], error: error.message };
  }
  return { entries: (data ?? []) as LeaderboardEntry[], error: null };
}

export async function submitRunScore(
  payload: SubmitScorePayload
): Promise<{ ok: boolean; error?: string }> {
  if (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  ) {
    return { ok: true };
  }

  const cleanName = sanitizeCallsign(payload.player_name);
  if (!cleanName) {
    return { ok: false, error: 'Missing callsign' };
  }
  if (
    !Number.isFinite(payload.score) ||
    payload.score <= 0 ||
    payload.score > Number.MAX_SAFE_INTEGER
  ) {
    return { ok: false, error: 'Score out of valid range' };
  }

  const roundedScore = Math.round(payload.score);
  const roundedWave = Math.max(1, Math.min(100000, Math.round(payload.wave)));
  const roundedCombo = Math.max(0, Math.min(1000000, Math.round(payload.max_combo)));
  const roundedKills = Math.max(0, Math.min(10000000, Math.round(payload.kills)));
  const dailyDate = payload.mode === 'DAILY' ? payload.daily_date : null;

  let existingQuery = supabase
    .from('leaderboard')
    .select('id, score')
    .ilike('player_name', cleanName)
    .eq('mode', payload.mode)
    .limit(1);

  existingQuery =
    payload.mode === 'DAILY' && dailyDate
      ? existingQuery.eq('daily_date', dailyDate)
      : existingQuery.is('daily_date', null);

  const { data: existingRows, error: fetchError } = await existingQuery;
  if (fetchError) {
    return { ok: false, error: fetchError.message };
  }

  const existing = existingRows?.[0];
  if (existing) {
    if (roundedScore <= existing.score) {
      return { ok: true };
    }

    const { error: updateError } = await supabase
      .from('leaderboard')
      .update({
        player_name: cleanName,
        score: roundedScore,
        wave: roundedWave,
        max_combo: roundedCombo,
        kills: roundedKills,
      })
      .eq('id', existing.id);

    if (updateError) {
      return { ok: false, error: updateError.message };
    }
    return { ok: true };
  }

  const { error: insertError } = await supabase.from('leaderboard').insert({
    player_name: cleanName,
    score: roundedScore,
    wave: roundedWave,
    max_combo: roundedCombo,
    kills: roundedKills,
    mode: payload.mode,
    daily_date: dailyDate,
  });

  if (insertError) {
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}

export function subscribeLeaderboard(onChange: () => void): () => void {
  const channel: RealtimeChannel = supabase
    .channel(`leaderboard-live-${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'leaderboard',
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}