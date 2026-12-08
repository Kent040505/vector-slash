// src/core/shareCard.ts
import { formatCompactScore, formatExactScore } from './format';
import type { Lang } from './i18n';

export interface RunShareData {
  score: number;
  wave: number;
  maxCombo: number;
  kills: number;
  grade: string;
  gradeColor: string;
  isDailyMode: boolean;
  todayUtc: string;
  callsign: string;
  lang: Lang;
  buildLabels: string[];
}

export type ShareOutcome = 'SHARED' | 'COPIED_IMAGE' | 'DOWNLOADED_AND_COPIED';

interface CachedRunCard {
  key: string;
  blob: Blob;
  dataUrl: string;
}

let cachedCard: CachedRunCard | null = null;
let prewarmTimer: number | null = null;

function buildCacheKey(data: RunShareData): string {
  return [
    data.score,
    data.wave,
    data.maxCombo,
    data.kills,
    data.grade,
    data.isDailyMode ? '1' : '0',
    data.todayUtc,
    data.callsign,
    data.lang,
    data.buildLabels.join(','),
  ].join('|');
}

function getGameShareUrl(): string {
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string') {
    const assetsIdx = import.meta.url.indexOf('/assets/');
    if (assetsIdx !== -1) {
      return import.meta.url.slice(0, assetsIdx + 1);
    }
  }

  if (typeof window === 'undefined' || !window.location) return '';

  const baseUrl =
    typeof import.meta !== 'undefined' ? import.meta.env?.BASE_URL : undefined;
  if (baseUrl && baseUrl !== '/' && baseUrl !== './') {
    const normalizedBase = baseUrl.startsWith('/') ? baseUrl : `/${baseUrl}`;
    return `${window.location.origin}${normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`}`;
  }

  const cleanPath = window.location.pathname.replace(/\/index\.html$/i, '/');
  return `${window.location.origin}${cleanPath}`;
}

function getGameDisplayUrl(): string {
  const fullUrl = getGameShareUrl();
  if (!fullUrl) return 'vector-slash';
  return fullUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderRunCardCanvas(data: RunShareData): HTMLCanvasElement {
  const width = 720;
  const height = 405;
  // 1.5x (1080x608) cuts PNG pixel count by 44% vs 2x while staying sharp on mobile
  const dpr = 1.5;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(dpr, dpr);

  const isZh = data.lang === 'zh';

  // 1. Deep void background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#090E18');
  bgGrad.addColorStop(0.55, '#0C1424');
  bgGrad.addColorStop(1, '#070B12');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient glow behind grade badge
  const glow = ctx.createRadialGradient(615, 92, 10, 615, 92, 190);
  glow.addColorStop(0, 'rgba(0, 240, 255, 0.14)');
  glow.addColorStop(1, 'rgba(0, 240, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 2. Arena tactical grid (single batched path for fast rasterization)
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 36; x < width; x += 36) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 36; y < height; y += 36) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  // Outer frame + corner brackets
  ctx.strokeStyle = '#22314A';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, width - 28, height - 28);

  ctx.strokeStyle = '#00F0FF';
  ctx.lineWidth = 2.5;
  const bLen = 18;
  const p = 14;
  ctx.beginPath();
  ctx.moveTo(p, p + bLen);
  ctx.lineTo(p, p);
  ctx.lineTo(p + bLen, p);
  ctx.moveTo(width - p - bLen, p);
  ctx.lineTo(width - p, p);
  ctx.lineTo(width - p, p + bLen);
  ctx.moveTo(p, height - p - bLen);
  ctx.lineTo(p, height - p);
  ctx.lineTo(p + bLen, height - p);
  ctx.moveTo(width - p - bLen, height - p);
  ctx.lineTo(width - p, height - p);
  ctx.lineTo(width - p, height - p - bLen);
  ctx.stroke();

  // 3. Header: Game Title, Mode Tag & Pilot Callsign
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = '900 26px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#F8FAFC';
  ctx.fillText('VECTOR SLASH', 36, 56);

  const modeText = data.isDailyMode
    ? isZh
      ? `每日挑战 · ${data.todayUtc}`
      : `DAILY CHALLENGE · ${data.todayUtc}`
    : isZh
      ? '标准模式'
      : 'STANDARD MODE';

  const pilotText = data.callsign ? `  ·  ${data.callsign}` : '';
  ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = data.isDailyMode ? '#FFB800' : '#00F0FF';
  ctx.fillText(`${modeText}${pilotText}`, 36, 80);

  // 4. Right-side Grade Stamp Box
  const boxX = width - 122;
  const boxY = 32;
  const boxSize = 86;
  drawRoundRect(ctx, boxX, boxY, boxSize, boxSize, 10);
  ctx.fillStyle = '#070B12';
  ctx.fill();
  ctx.strokeStyle = data.gradeColor;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = '800 11px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(isZh ? '综合评级' : 'RANK', boxX + boxSize / 2, boxY + 22);

  ctx.font = '900 40px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = data.gradeColor;
  ctx.fillText(data.grade, boxX + boxSize / 2, boxY + 67);

  // 5. Hero Score Section
  ctx.textAlign = 'left';
  ctx.font = '800 12px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(isZh ? '最终得分' : 'FINAL SCORE', 36, 122);

  const compactScore = formatCompactScore(data.score, 100_000_000);
  const exactScore = formatExactScore(data.score);

  ctx.font = '900 54px "Consolas", "Menlo", monospace';
  ctx.fillStyle = '#00F0FF';
  ctx.fillText(compactScore, 36, 174);

  if (compactScore !== exactScore) {
    ctx.font = '700 13px "Consolas", "Menlo", monospace';
    ctx.fillStyle = '#64748B';
    ctx.fillText(`(${exactScore})`, 38, 195);
  }

  // 6. 3-Column Combat Stat Boxes
  const cardY = 212;
  const cardH = 76;
  const gap = 12;
  const cardW = (width - 72 - gap * 2) / 3;

  const stats = [
    {
      label: isZh ? '抵达波次' : 'WAVE',
      value:
        data.wave > 15
          ? `${data.wave} (${isZh ? '超载' : 'OD'})`
          : `${data.wave}`,
      color: '#F8FAFC',
    },
    {
      label: isZh ? '最高连击' : 'MAX COMBO',
      value: `x${data.maxCombo}`,
      color: '#FFB800',
    },
    {
      label: isZh ? '累计击杀' : 'KILLS',
      value: `${data.kills.toLocaleString('en-US')}`,
      color: '#F8FAFC',
    },
  ];

  stats.forEach((st, idx) => {
    const cx = 36 + idx * (cardW + gap);
    drawRoundRect(ctx, cx, cardY, cardW, cardH, 8);
    ctx.fillStyle = 'rgba(8, 12, 20, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.fillText(st.label, cx + 14, cardY + 25);

    ctx.font = '900 26px "Consolas", "Menlo", monospace';
    ctx.fillStyle = st.color;
    ctx.fillText(st.value, cx + 14, cardY + 58);
  });

  // 7. Build Upgrade Pills
  const pillY = 304;
  if (data.buildLabels.length > 0) {
    let cursorX = 36;
    const shown = data.buildLabels.slice(0, 4);
    const extraCount = data.buildLabels.length - shown.length;
    const tags = extraCount > 0 ? [...shown, `+${extraCount}`] : shown;

    ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
    for (const tag of tags) {
      const textW = ctx.measureText(tag).width;
      const pillW = textW + 20;
      if (cursorX + pillW > width - 36) break;

      drawRoundRect(ctx, cursorX, pillY, pillW, 26, 5);
      ctx.fillStyle = 'rgba(0, 240, 255, 0.1)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#67F7FF';
      ctx.fillText(tag, cursorX + 10, pillY + 17);
      cursorX += pillW + 8;
    }
  } else {
    ctx.textAlign = 'left';
    ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.fillText(
      isZh ? '无强化通关 · 纯净刀锋' : 'NO UPGRADES · PURE BLADE',
      36,
      pillY + 17
    );
  }

  // 8. Footer divider & challenge line
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(36, 346);
  ctx.lineTo(width - 36, 346);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = '700 12px "Consolas", "Menlo", monospace';
  ctx.fillStyle = '#64748B';
  ctx.fillText(getGameDisplayUrl(), 36, 372);

  ctx.textAlign = 'right';
  ctx.font = '800 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#CBD5E1';
  ctx.fillText(
    isZh ? '你能打到第几波？' : 'Can you beat this run?',
    width - 36,
    372
  );

  return canvas;
}

function canvasToPngSync(canvas: HTMLCanvasElement): {
  blob: Blob;
  dataUrl: string;
} {
  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    blob: new Blob([bytes], { type: 'image/png' }),
    dataUrl,
  };
}

function getOrCreateRunCard(data: RunShareData): CachedRunCard {
  const key = buildCacheKey(data);
  if (cachedCard && cachedCard.key === key) {
    return cachedCard;
  }
  const canvas = renderRunCardCanvas(data);
  const { blob, dataUrl } = canvasToPngSync(canvas);
  cachedCard = { key, blob, dataUrl };
  return cachedCard;
}

/**
 * Pre-renders and caches the share card off the click critical path
 * (e.g. right after Game Over triggers) so tapping Share opens instantly.
 */
export function prepareRunCard(data: RunShareData): void {
  const key = buildCacheKey(data);
  if (cachedCard && cachedCard.key === key) return;

  if (prewarmTimer !== null) {
    window.clearTimeout(prewarmTimer);
  }

  prewarmTimer = window.setTimeout(() => {
    prewarmTimer = null;
    try {
      getOrCreateRunCard(data);
    } catch {
      // Safe to ignore; click handler will encode on demand if needed
    }
  }, 180);
}

function buildTextSummary(data: RunShareData): string {
  const scoreStr = formatCompactScore(data.score, 100_000_000);
  const url = getGameShareUrl();

  if (data.lang === 'zh') {
    const mode = data.isDailyMode ? `每日挑战(${data.todayUtc})` : '标准模式';
    return `【VECTOR SLASH】${mode}｜评级 ${data.grade}｜得分 ${scoreStr}｜第 ${data.wave} 波｜最高连击 x${data.maxCombo} — 你能打到第几波？ ${url}`.trim();
  }

  const mode = data.isDailyMode ? `Daily (${data.todayUtc})` : 'Standard';
  return `VECTOR SLASH [${mode}] — Rank ${data.grade} | Score ${scoreStr} | Wave ${data.wave} | Max Combo x${data.maxCombo} — Can you beat this run? ${url}`.trim();
}

function isMobileOrTablet(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const hasTouchPoints = (navigator.maxTouchPoints ?? 0) > 0;
  const uaMobile =
    /Android|iPhone|iPad|iPod|HarmonyOS|Mobile|Tablet/i.test(
      navigator.userAgent
    );
  return hasCoarsePointer || hasTouchPoints || uaMobile;
}

function showMobileImageLightbox(dataUrl: string, lang: Lang): void {
  const existing = document.getElementById('vs-share-lightbox');
  if (existing) existing.remove();

  const isZh = lang === 'zh';
  const overlay = document.createElement('div');
  overlay.id = 'vs-share-lightbox';
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999;background:rgba(4,7,13,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:18px;backdrop-filter:blur(8px);';

  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = 'Vector Slash Run Card';
  img.style.cssText =
    'width:min(94vw,540px);height:auto;border-radius:10px;border:1.5px solid #00F0FF;box-shadow:0 16px 48px rgba(0,0,0,0.85);user-select:auto;-webkit-user-select:auto;-webkit-touch-callout:default;';

  const hint = document.createElement('div');
  hint.textContent = isZh
    ? '长按上方战绩图即可直接保存或转发给好友'
    : 'Long-press the image above to save or forward';
  hint.style.cssText =
    'color:#CBD5E1;font-size:13px;font-weight:700;text-align:center;';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = isZh ? '关闭预览' : 'CLOSE';
  closeBtn.style.cssText =
    'background:#131C2E;color:#F8FAFC;border:1px solid #2B3B55;border-radius:6px;padding:9px 22px;font-size:12px;font-weight:800;letter-spacing:0.06em;cursor:pointer;';

  const cleanup = (): void => overlay.remove();
  closeBtn.addEventListener('click', cleanup);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) cleanup();
  });

  overlay.appendChild(img);
  overlay.appendChild(hint);
  overlay.appendChild(closeBtn);
  document.body.appendChild(overlay);
}

export async function shareOrCopyRunCard(
  data: RunShareData
): Promise<ShareOutcome> {
  const { blob, dataUrl } = getOrCreateRunCard(data);
  const summary = buildTextSummary(data);
  const shareUrl = getGameShareUrl();

  const mobile = isMobileOrTablet();

  // 1. Mobile / Tablet: invoke native OS share sheet immediately from cached Blob
  if (mobile && typeof navigator.share === 'function') {
    const file = new File([blob], `vector-slash-w${data.wave}.png`, {
      type: 'image/png',
    });

    const canShareFiles =
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] });

    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: 'VECTOR SLASH',
          text: summary,
        });
        return 'SHARED';
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          return 'SHARED';
        }
        try {
          await navigator.share({ files: [file] });
          return 'SHARED';
        } catch (err2) {
          if ((err2 as Error)?.name === 'AbortError') {
            return 'SHARED';
          }
        }
      }
    }

    try {
      await navigator.share({
        title: 'VECTOR SLASH',
        text: summary,
        url: shareUrl,
      });
      return 'SHARED';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'SHARED';
      }
    }
  }

  // 2. Touch devices where navigator.share is blocked (e.g. WeChat WebView)
  if (mobile) {
    showMobileImageLightbox(dataUrl, data.lang);
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(summary);
      } catch {
        // Ignore clipboard restriction
      }
    }
    return 'SHARED';
  }

  // 3. Desktop clipboard PNG write
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      return 'COPIED_IMAGE';
    } catch {
      // Fall through to PNG download + text copy
    }
  }

  // 4. Desktop fallback: download PNG + copy text summary
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `vector-slash-w${data.wave}-${formatCompactScore(data.score)}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(summary);
    } catch {
      // Ignore text copy restriction
    }
  }

  return 'DOWNLOADED_AND_COPIED';
}