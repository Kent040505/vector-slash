// src/core/format.ts

const SUFFIXES: ReadonlyArray<{ value: number; symbol: string }> = [
  { value: 1e15, symbol: 'Q' },
  { value: 1e12, symbol: 'T' },
  { value: 1e9, symbol: 'B' },
  { value: 1e6, symbol: 'M' },
  { value: 1e3, symbol: 'K' },
];

export function formatExactScore(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatCompactScore(
  value: number,
  compactThreshold = 1_000_000
): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);

  if (abs < compactThreshold) {
    return rounded.toLocaleString('en-US');
  }

  for (const { value: unit, symbol } of SUFFIXES) {
    if (abs >= unit) {
      const scaled = rounded / unit;
      const decimals = Math.abs(scaled) >= 100 ? 1 : 2;
      const formatted = scaled
        .toFixed(decimals)
        .replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
      return `${formatted}${symbol}`;
    }
  }

  return rounded.toLocaleString('en-US');
}