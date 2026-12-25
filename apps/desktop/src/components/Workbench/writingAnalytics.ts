import type { NoteWritingStatDto } from '../../lib/types';

export type DateBasis = 'mtime' | 'created';

export interface DailyWritingBucket {
  dateKey: string;
  noteCount: number;
  charCount: number;
  wordCount: number;
  notes: NoteWritingStatDto[];
}

export interface CalendarCell {
  dateKey: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  level: 0 | 1 | 2 | 3 | 4;
  bucket: DailyWritingBucket | null;
}

export interface WritingStreak {
  currentStreak: number;
  longestStreak: number;
  activeDays30: number;
}

export interface BarDatum {
  dateKey: string;
  label: string;
  noteCount: number;
  charCount: number;
}

export interface TrendDatum {
  dateKey: string;
  label: string;
  cumNotes: number;
  cumChars: number;
}

export interface DonutSlice {
  label: string;
  value: number;
  percent: number;
  color: string;
}

export const CHART_PALETTE = [
  'var(--graph-c0)',
  'var(--graph-c1)',
  'var(--graph-c2)',
  'var(--graph-c3)',
  'var(--graph-c4)',
  'var(--graph-c5)',
  'var(--graph-c6)',
  'var(--graph-c7)',
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function toLocalDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map((s) => Number.parseInt(s, 10));
  return new Date(y, (m || 1) - 1, d || 1);
}

export function shiftDateKey(key: string, deltaDays: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + deltaDays);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatCompactNumber(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function resolveNoteDateKey(note: NoteWritingStatDto, basis: DateBasis): string {
  if (basis === 'created' && note.created_date && /^\d{4}-\d{2}-\d{2}$/.test(note.created_date)) {
    return note.created_date;
  }
  return toLocalDateKey(note.mtime_ms || Date.now());
}

export function aggregateDailyStats(
  notes: NoteWritingStatDto[],
  basis: DateBasis,
): Map<string, DailyWritingBucket> {
  const map = new Map<string, DailyWritingBucket>();
  for (const n of notes) {
    const key = resolveNoteDateKey(n, basis);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { dateKey: key, noteCount: 0, charCount: 0, wordCount: 0, notes: [] };
      map.set(key, bucket);
    }
    bucket.noteCount += 1;
    bucket.charCount += n.char_count;
    bucket.wordCount += n.word_count;
    bucket.notes.push(n);
  }
  for (const b of map.values()) {
    b.notes.sort((a, c) => c.char_count - a.char_count);
  }
  return map;
}

export function intensityLevel(charCount: number, maxChars: number): 0 | 1 | 2 | 3 | 4 {
  if (charCount <= 0) return 0;
  const denom = Math.max(1, maxChars);
  const ratio = charCount / denom;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.78) return 3;
  return 4;
}

/** Build a Monday-first 42-cell (6-week) calendar grid for the given `(year, month0)`. */
export function computeMonthCalendarCells(
  year: number,
  month0: number,
  dailyMap: Map<string, DailyWritingBucket>,
  todayKey = toLocalDateKey(Date.now()),
): CalendarCell[] {
  const first = new Date(year, month0, 1);
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(year, month0, 1 - startOffset);

  let monthMaxChars = 0;
  const prefix = `${year}-${pad2(month0 + 1)}-`;
  for (const [k, b] of dailyMap.entries()) {
    if (k.startsWith(prefix) && b.charCount > monthMaxChars) {
      monthMaxChars = b.charCount;
    }
  }

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`;
    const bucket = dailyMap.get(key) ?? null;
    cells.push({
      dateKey: key,
      day: cur.getDate(),
      inMonth: cur.getMonth() === month0,
      isToday: key === todayKey,
      level: bucket ? intensityLevel(bucket.charCount, monthMaxChars) : 0,
      bucket,
    });
  }
  return cells;
}

export function computeWritingStreak(
  dailyMap: Map<string, DailyWritingBucket>,
  todayKey = toLocalDateKey(Date.now()),
): WritingStreak {
  const activeKeys = Array.from(dailyMap.entries())
    .filter(([, b]) => b.noteCount > 0)
    .map(([k]) => k)
    .sort();
  if (activeKeys.length === 0) {
    return { currentStreak: 0, longestStreak: 0, activeDays30: 0 };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < activeKeys.length; i++) {
    if (shiftDateKey(activeKeys[i - 1], 1) === activeKeys[i]) {
      run++;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  let current = 0;
  let cursor = dailyMap.has(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
  while (dailyMap.has(cursor) && (dailyMap.get(cursor)?.noteCount ?? 0) > 0) {
    current++;
    cursor = shiftDateKey(cursor, -1);
  }

  const cutoff30 = shiftDateKey(todayKey, -29);
  const activeDays30 = activeKeys.filter((k) => k >= cutoff30 && k <= todayKey).length;

  return { currentStreak: current, longestStreak: longest, activeDays30 };
}

export function buildRecentBarSeries(
  dailyMap: Map<string, DailyWritingBucket>,
  days: number,
  todayKey = toLocalDateKey(Date.now()),
): BarDatum[] {
  const out: BarDatum[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = shiftDateKey(todayKey, -i);
    const b = dailyMap.get(key);
    out.push({
      dateKey: key,
      label: key.slice(5), // MM-DD
      noteCount: b?.noteCount ?? 0,
      charCount: b?.charCount ?? 0,
    });
  }
  return out;
}

export function buildCumulativeTrendSeries(
  dailyMap: Map<string, DailyWritingBucket>,
  days: number,
  todayKey = toLocalDateKey(Date.now()),
): TrendDatum[] {
  const startKey = shiftDateKey(todayKey, -(days - 1));
  let cumNotes = 0;
  let cumChars = 0;
  for (const [k, b] of dailyMap.entries()) {
    if (k < startKey) {
      cumNotes += b.noteCount;
      cumChars += b.charCount;
    }
  }

  const out: TrendDatum[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = shiftDateKey(todayKey, -i);
    const b = dailyMap.get(key);
    if (b) {
      cumNotes += b.noteCount;
      cumChars += b.charCount;
    }
    out.push({
      dateKey: key,
      label: key.slice(5),
      cumNotes,
      cumChars,
    });
  }
  return out;
}

export function buildLengthBuckets(
  notes: NoteWritingStatDto[],
  isEn = false,
): Array<{ label: string; value: number }> {
  const bins = [
    { label: isEn ? '<300' : '<300字', value: 0 },
    { label: isEn ? '300-1k' : '300-1k', value: 0 },
    { label: isEn ? '1k-3k' : '1k-3k', value: 0 },
    { label: isEn ? '3k-8k' : '3k-8k', value: 0 },
    { label: isEn ? '>8k' : '>8k字', value: 0 },
  ];
  for (const n of notes) {
    const c = n.char_count;
    if (c < 300) bins[0].value++;
    else if (c < 1000) bins[1].value++;
    else if (c < 3000) bins[2].value++;
    else if (c < 8000) bins[3].value++;
    else bins[4].value++;
  }
  return bins.filter((b) => b.value > 0);
}

export function buildDonutSlices(
  items: Array<{ label: string; value: number }>,
  maxSlices = 6,
  otherLabel = '其他',
): DonutSlice[] {
  const sorted = items
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);
  const total = sorted.reduce((s, i) => s + i.value, 0);
  if (total <= 0) return [];

  let grouped = sorted;
  if (sorted.length > maxSlices) {
    const head = sorted.slice(0, maxSlices - 1);
    const otherSum = sorted.slice(maxSlices - 1).reduce((s, i) => s + i.value, 0);
    grouped = [...head, { label: otherLabel, value: otherSum }];
  }

  return grouped.map((item, idx) => ({
    label: item.label,
    value: item.value,
    percent: Math.round((item.value / total) * 1000) / 10,
    color: CHART_PALETTE[idx % CHART_PALETTE.length],
  }));
}
