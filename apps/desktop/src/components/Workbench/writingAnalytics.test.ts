import { describe, expect, it } from 'vitest';
import {
  aggregateDailyStats,
  buildCumulativeTrendSeries,
  buildDonutSlices,
  buildLengthBuckets,
  buildRecentBarSeries,
  computeMonthCalendarCells,
  computeWritingStreak,
} from './writingAnalytics';

const sampleNotes = [
  { rel_path: 'a/1.md', title: '一', folder: 'a', mtime_ms: new Date(2026, 11, 25, 10).getTime(), created_date: '2026-12-23', char_count: 1200, word_count: 600 },
  { rel_path: 'a/2.md', title: '二', folder: 'a', mtime_ms: new Date(2026, 11, 24, 9).getTime(), created_date: '2026-12-24', char_count: 400, word_count: 200 },
  { rel_path: 'b/3.md', title: '三', folder: 'b', mtime_ms: new Date(2026, 11, 24, 15).getTime(), created_date: '2026-12-24', char_count: 3500, word_count: 1800 },
  { rel_path: 'b/4.md', title: '四', folder: 'b', mtime_ms: new Date(2026, 11, 20, 8).getTime(), created_date: '2026-12-20', char_count: 9000, word_count: 4000 },
];

describe('writingAnalytics', () => {
  it('aggregates daily stats by mtime vs created date and computes streak', () => {
    const byMtime = aggregateDailyStats(sampleNotes, 'mtime');
    expect(byMtime.get('2026-12-24')?.noteCount).toBe(2);
    expect(byMtime.get('2026-12-24')?.charCount).toBe(3900);

    const streak = computeWritingStreak(byMtime, '2026-12-25');
    expect(streak.currentStreak).toBe(2);
    expect(streak.longestStreak).toBe(2);
    expect(streak.activeDays30).toBe(3);

    const byCreated = aggregateDailyStats(sampleNotes, 'created');
    expect(byCreated.get('2026-12-23')?.noteCount).toBe(1);
    expect(computeWritingStreak(byCreated, '2026-12-25').currentStreak).toBe(2);
  });

  it('builds 42-cell month calendar grid and bar/trend series', () => {
    const daily = aggregateDailyStats(sampleNotes, 'mtime');
    const cells = computeMonthCalendarCells(2026, 11, daily, '2026-12-25');
    expect(cells).toHaveLength(42);
    const dec24 = cells.find((c) => c.dateKey === '2026-12-24');
    expect(dec24?.inMonth).toBe(true);
    expect(dec24?.level).toBeGreaterThan(0);
    const dec25 = cells.find((c) => c.dateKey === '2026-12-25');
    expect(dec25?.isToday).toBe(true);

    const bars = buildRecentBarSeries(daily, 7, '2026-12-25');
    expect(bars).toHaveLength(7);
    expect(bars[6].charCount).toBe(1200);

    const trend = buildCumulativeTrendSeries(daily, 7, '2026-12-25');
    expect(trend).toHaveLength(7);
    expect(trend[6].cumNotes).toBe(4);
    expect(trend[6].cumChars).toBe(14100);
  });

  it('groups donut slices and note length buckets accurately', () => {
    const slices = buildDonutSlices(
      [
        { label: 'A', value: 50 },
        { label: 'B', value: 30 },
        { label: 'C', value: 10 },
        { label: 'D', value: 5 },
        { label: 'E', value: 3 },
        { label: 'F', value: 2 },
      ],
      4,
      '其他',
    );
    expect(slices).toHaveLength(4);
    expect(slices[3].label).toBe('其他');
    expect(slices[3].value).toBe(10);

    const bins = buildLengthBuckets(sampleNotes);
    expect(bins.reduce((s, b) => s + b.value, 0)).toBe(4);
  });
});
