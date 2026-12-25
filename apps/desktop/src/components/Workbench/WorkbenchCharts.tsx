import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FilePlus2, FileText, Flame } from 'lucide-react';
import type { Lang } from '../../i18n';
import type { EdgeKindCountsDto, KeyCountDto, NoteWritingStatDto, TagCount } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import {
  CHART_PALETTE,
  type DateBasis,
  aggregateDailyStats,
  buildCumulativeTrendSeries,
  buildDonutSlices,
  buildLengthBuckets,
  buildRecentBarSeries,
  computeMonthCalendarCells,
  computeWritingStreak,
  formatCompactNumber,
  toLocalDateKey,
} from './writingAnalytics';

const WEEKDAYS_ZH = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAYS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function BasisToggle({
  basis,
  onChange,
  lang,
}: {
  basis: DateBasis;
  onChange: (b: DateBasis) => void;
  lang: Lang;
}) {
  return (
    <div className="yd-wb-seg">
      <button
        type="button"
        className={basis === 'mtime' ? 'active' : ''}
        onClick={() => onChange('mtime')}
      >
        {lang === 'zh-CN' ? '修改' : 'Edited'}
      </button>
      <button
        type="button"
        className={basis === 'created' ? 'active' : ''}
        onClick={() => onChange('created')}
      >
        {lang === 'zh-CN' ? '创建' : 'Created'}
      </button>
    </div>
  );
}

export function WritingCalendarWidget({
  notes,
  lang,
  onOpenNote,
}: {
  notes: NoteWritingStatDto[];
  lang: Lang;
  onOpenNote: (relPath: string) => void;
}) {
  const openDailyNote = useAppStore((s) => s.openDailyNote);
  const now = new Date();
  const todayKey = toLocalDateKey(now.getTime());
  const [basis, setBasis] = useState<DateBasis>('mtime');
  const [ym, setYm] = useState<{ year: number; month0: number }>({
    year: now.getFullYear(),
    month0: now.getMonth(),
  });
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);

  const dailyMap = useMemo(() => aggregateDailyStats(notes, basis), [notes, basis]);
  const cells = useMemo(
    () => computeMonthCalendarCells(ym.year, ym.month0, dailyMap, todayKey),
    [ym.year, ym.month0, dailyMap, todayKey],
  );
  const streak = useMemo(() => computeWritingStreak(dailyMap, todayKey), [dailyMap, todayKey]);

  const monthStats = useMemo(() => {
    const prefix = `${ym.year}-${String(ym.month0 + 1).padStart(2, '0')}-`;
    let activeDays = 0;
    let totalChars = 0;
    let totalNotes = 0;
    for (const [k, b] of dailyMap.entries()) {
      if (k.startsWith(prefix)) {
        activeDays++;
        totalChars += b.charCount;
        totalNotes += b.noteCount;
      }
    }
    return { activeDays, totalChars, totalNotes };
  }, [dailyMap, ym.year, ym.month0]);

  const selectedBucket = dailyMap.get(selectedKey) ?? null;

  const shiftMonth = (delta: number) => {
    const d = new Date(ym.year, ym.month0 + delta, 1);
    setYm({ year: d.getFullYear(), month0: d.getMonth() });
  };

  return (
    <div className="yd-wb-cal-layout" data-testid="wb-calendar-content">
      {/* Left: Calendar Grid */}
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="yd-wb-icon-btn"
              aria-label="Prev month"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="text-xs font-semibold text-[var(--text-primary)] min-w-[78px] text-center">
              {ym.year}-{String(ym.month0 + 1).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="yd-wb-icon-btn"
              aria-label="Next month"
            >
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setYm({ year: now.getFullYear(), month0: now.getMonth() });
                setSelectedKey(todayKey);
              }}
              className="ml-1 px-1.5 py-0.5 rounded text-[10.5px] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {lang === 'zh-CN' ? '今天' : 'Today'}
            </button>
          </div>
          <BasisToggle basis={basis} onChange={setBasis} lang={lang} />
        </div>

        <div className="grid grid-cols-7 gap-1 mb-1">
          {(lang === 'zh-CN' ? WEEKDAYS_ZH : WEEKDAYS_EN).map((w, idx) => (
            <div
              key={`${w}-${idx}`}
              className="text-center text-[10.5px] font-medium text-[var(--text-muted)] py-0.5"
            >
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell) => {
            const isSel = cell.dateKey === selectedKey;
            const title = cell.bucket
              ? `${cell.dateKey}: ${cell.bucket.noteCount} 篇 · ${cell.bucket.charCount.toLocaleString()} 字`
              : `${cell.dateKey}: ${lang === 'zh-CN' ? '未写作' : 'No entries'}`;
            return (
              <button
                key={cell.dateKey}
                type="button"
                title={title}
                data-cal-date={cell.dateKey}
                data-cal-level={cell.level}
                onClick={() => setSelectedKey(cell.dateKey)}
                className={`yd-cal-cell level-${cell.level}${cell.inMonth ? '' : ' is-out'}${cell.isToday ? ' is-today' : ''}${isSel ? ' is-selected' : ''}`}
              >
                <span className="text-[11px] leading-none">{cell.day}</span>
                {cell.bucket && (
                  <span className="text-[9px] leading-none opacity-80 font-mono mt-0.5">
                    {formatCompactNumber(cell.bucket.charCount)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)] flex-wrap">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 text-[var(--accent)] font-medium">
              <Flame size={11} />
              {lang === 'zh-CN' ? `连续 ${streak.currentStreak} 天` : `${streak.currentStreak}d streak`}
            </span>
            <span>
              {lang === 'zh-CN'
                ? `本月 ${monthStats.activeDays} 天 · ${formatCompactNumber(monthStats.totalChars)} 字`
                : `${monthStats.activeDays}d · ${formatCompactNumber(monthStats.totalChars)} chars`}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span>{lang === 'zh-CN' ? '少' : 'Less'}</span>
            {[0, 1, 2, 3, 4].map((lv) => (
              <span key={lv} className={`yd-cal-swatch level-${lv}`} />
            ))}
            <span>{lang === 'zh-CN' ? '多' : 'More'}</span>
          </div>
        </div>
      </div>

      {/* Right: Selected Day Detail */}
      <div className="yd-wb-cal-detail">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold font-mono text-[var(--text-primary)]">
            {selectedKey}
          </span>
          {selectedBucket ? (
            <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono">
              {selectedBucket.noteCount} {lang === 'zh-CN' ? '篇' : 'n'} ·{' '}
              {formatCompactNumber(selectedBucket.charCount)}
            </span>
          ) : (
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {lang === 'zh-CN' ? '未写作' : 'No activity'}
            </span>
          )}
        </div>
        {!selectedBucket ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2.5 text-center text-xs text-[var(--text-muted)]">
            <span>{lang === 'zh-CN' ? '当天暂无新增或修改记录' : 'No notes recorded on this day'}</span>
            <button
              type="button"
              data-testid="wb-cal-create-daily"
              onClick={() => void openDailyNote(selectedKey)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] text-[11.5px] font-medium hover:opacity-90 cursor-pointer"
            >
              <FilePlus2 size={12} />
              <span>{lang === 'zh-CN' ? '创建当日日记' : 'Create daily note'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-1 flex-1 max-h-[256px] overflow-y-auto pr-0.5">
            {selectedBucket.notes.map((n) => (
              <button
                key={n.rel_path}
                type="button"
                onClick={() => onOpenNote(n.rel_path)}
                className="yd-wb-list-row"
              >
                <span className="flex items-center gap-1.5 min-w-0 truncate">
                  <FileText size={12} className="text-[var(--text-muted)] shrink-0" />
                  <span className="truncate text-[var(--text-primary)] text-xs">{n.title}</span>
                </span>
                <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                  {formatCompactNumber(n.char_count)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function WritingBarChartWidget({
  notes,
  lang,
}: {
  notes: NoteWritingStatDto[];
  lang: Lang;
}) {
  const [basis, setBasis] = useState<DateBasis>('mtime');
  const [days, setDays] = useState<14 | 30>(14);
  const [metric, setMetric] = useState<'chars' | 'notes'>('chars');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const dailyMap = useMemo(() => aggregateDailyStats(notes, basis), [notes, basis]);
  const series = useMemo(() => buildRecentBarSeries(dailyMap, days), [dailyMap, days]);
  const values = series.map((d) => (metric === 'chars' ? d.charCount : d.noteCount));
  const maxVal = Math.max(1, ...values);
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const totalSum = values.reduce((s, v) => s + v, 0);

  return (
    <div data-testid="wb-bar-chart">
      <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
        <div className="text-xs text-[var(--text-secondary)]">
          {lang === 'zh-CN' ? '合计 ' : 'Total '}
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            {metric === 'chars' ? formatCompactNumber(totalSum) : totalSum}
          </span>
          {metric === 'chars' ? (lang === 'zh-CN' ? ' 字' : ' chars') : lang === 'zh-CN' ? ' 篇' : ' notes'}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="yd-wb-seg">
            <button type="button" className={metric === 'chars' ? 'active' : ''} onClick={() => setMetric('chars')}>
              {lang === 'zh-CN' ? '字数' : 'Chars'}
            </button>
            <button type="button" className={metric === 'notes' ? 'active' : ''} onClick={() => setMetric('notes')}>
              {lang === 'zh-CN' ? '篇数' : 'Notes'}
            </button>
          </div>
          <div className="yd-wb-seg">
            <button type="button" className={days === 14 ? 'active' : ''} onClick={() => setDays(14)}>
              14d
            </button>
            <button type="button" className={days === 30 ? 'active' : ''} onClick={() => setDays(30)}>
              30d
            </button>
          </div>
          <BasisToggle basis={basis} onChange={setBasis} lang={lang} />
        </div>
      </div>

      <div className="relative h-[168px]">
        <svg viewBox="0 0 420 156" className="w-full h-full overflow-visible">
          {[0.25, 0.5, 0.75, 1].map((r) => (
            <line
              key={r}
              x1="0"
              x2="420"
              y1={132 - r * 116}
              y2={132 - r * 116}
              stroke="var(--border-subtle)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          ))}
          {series.map((d, i) => {
            const slotW = 420 / series.length;
            const barW = Math.max(4, slotW * 0.62);
            const v = metric === 'chars' ? d.charCount : d.noteCount;
            const h = v > 0 ? Math.max(4, (v / maxVal) * 114) : 2;
            const x = i * slotW + (slotW - barW) / 2;
            const y = 132 - h;
            const isHover = hoverIdx === i;
            return (
              <g
                key={d.dateKey}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <rect x={i * slotW} y={0} width={slotW} height={140} fill="transparent" />
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx={Math.min(4, barW / 2)}
                  fill={v > 0 ? (isHover ? 'var(--accent-hover)' : 'var(--accent)') : 'var(--bg-subtle)'}
                  opacity={v > 0 ? (hoverIdx === null || isHover ? 0.92 : 0.45) : 0.7}
                />
                {(days === 14
                  ? (i % 2 === 0 && i < days - 2) || i === days - 1
                  : (i % 5 === 0 && i < days - 3) || i === days - 1) && (
                  <text
                    x={x + barW / 2}
                    y={149}
                    textAnchor="middle"
                    fill="var(--text-muted)"
                    fontSize="9.5"
                    fontFamily="var(--font-mono)"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {hovered && (
          <div className="yd-wb-tooltip">
            <span className="font-mono">{hovered.dateKey}</span>
            <span>
              {hovered.noteCount} {lang === 'zh-CN' ? '篇' : 'n'} · {hovered.charCount.toLocaleString()}{' '}
              {lang === 'zh-CN' ? '字' : 'c'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function DistributionPieWidget({
  notes,
  tags,
  lang,
  onSearchTag,
}: {
  notes: NoteWritingStatDto[];
  tags: TagCount[];
  lang: Lang;
  onSearchTag: (tag: string) => void;
}) {
  const [mode, setMode] = useState<'folder' | 'tag' | 'length'>('folder');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const slices = useMemo(() => {
    if (mode === 'folder') {
      const counts = new Map<string, number>();
      for (const n of notes) {
        const k = n.folder || (lang === 'zh-CN' ? '根目录' : 'Root');
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      return buildDonutSlices(
        Array.from(counts.entries()).map(([label, value]) => ({ label, value })),
        6,
        lang === 'zh-CN' ? '其他' : 'Other',
      );
    }
    if (mode === 'tag') {
      return buildDonutSlices(
        tags.map((t) => ({ label: t.tag, value: t.count })),
        6,
        lang === 'zh-CN' ? '其他' : 'Other',
      );
    }
    return buildDonutSlices(buildLengthBuckets(notes, lang === 'en-US'), 6, lang === 'zh-CN' ? '其他' : 'Other');
  }, [mode, notes, tags, lang]);

  const total = slices.reduce((s, x) => s + x.value, 0);
  const r = 46;
  const cx = 64;
  const cy = 64;
  const circumference = 2 * Math.PI * r;
  let acc = 0;

  return (
    <div data-testid="wb-pie-chart">
      <div className="flex items-center justify-end mb-2.5">
        <div className="yd-wb-seg">
          <button type="button" className={mode === 'folder' ? 'active' : ''} onClick={() => setMode('folder')}>
            {lang === 'zh-CN' ? '目录' : 'Folders'}
          </button>
          <button type="button" className={mode === 'tag' ? 'active' : ''} onClick={() => setMode('tag')}>
            {lang === 'zh-CN' ? '标签' : 'Tags'}
          </button>
          <button type="button" className={mode === 'length' ? 'active' : ''} onClick={() => setMode('length')}>
            {lang === 'zh-CN' ? '字数' : 'Length'}
          </button>
        </div>
      </div>

      {slices.length === 0 ? (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">
          {lang === 'zh-CN' ? '暂无统计数据' : 'No data yet'}
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <div className="relative w-[128px] h-[128px] shrink-0">
            <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
              {slices.map((sl, idx) => {
                const frac = total > 0 ? sl.value / total : 0;
                const dash = Math.max(0, frac * circumference - (slices.length > 1 ? 2 : 0));
                const offset = -acc * circumference;
                acc += frac;
                const active = hoverIdx === idx;
                return (
                  <circle
                    key={sl.label}
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill="none"
                    stroke={sl.color}
                    strokeWidth={active ? 21 : 17}
                    strokeDasharray={`${dash} ${circumference}`}
                    strokeDashoffset={offset}
                    opacity={hoverIdx === null || active ? 1 : 0.45}
                    className="transition-all duration-150 cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <div className="text-base font-bold text-[var(--text-primary)] leading-none">
                {hoverIdx !== null ? slices[hoverIdx]?.value : total}
              </div>
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5 truncate max-w-[68px]">
                {hoverIdx !== null
                  ? `${slices[hoverIdx]?.percent}%`
                  : mode === 'tag'
                    ? lang === 'zh-CN'
                      ? '标签引用'
                      : 'tag refs'
                    : lang === 'zh-CN'
                      ? '篇笔记'
                      : 'notes'}
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            {slices.map((sl, idx) => (
              <button
                key={sl.label}
                type="button"
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                onClick={() => {
                  if (mode === 'tag' && sl.label !== '其他' && sl.label !== 'Other') {
                    onSearchTag(sl.label);
                  }
                }}
                className={`w-full flex items-center justify-between gap-2 text-xs rounded px-1.5 py-0.5 transition-colors ${
                  hoverIdx === idx ? 'bg-[var(--bg-hover)]' : ''
                } ${mode === 'tag' ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className="flex items-center gap-1.5 min-w-0 truncate">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: sl.color }} />
                  <span className="truncate text-[var(--text-primary)]">{sl.label}</span>
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                  {sl.value} ({sl.percent}%)
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function GrowthTrendWidget({
  notes,
  lang,
}: {
  notes: NoteWritingStatDto[];
  lang: Lang;
}) {
  const [basis, setBasis] = useState<DateBasis>('created');
  const [days, setDays] = useState<30 | 90 | 180>(90);
  const [metric, setMetric] = useState<'notes' | 'chars'>('notes');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const dailyMap = useMemo(() => aggregateDailyStats(notes, basis), [notes, basis]);
  const series = useMemo(() => buildCumulativeTrendSeries(dailyMap, days), [dailyMap, days]);
  const vals = series.map((d) => (metric === 'notes' ? d.cumNotes : d.cumChars));
  const minV = Math.min(...vals);
  const maxV = Math.max(minV + 1, ...vals);

  const pts = series.map((d, i) => {
    const x = series.length > 1 ? (i / (series.length - 1)) * 420 : 210;
    const v = metric === 'notes' ? d.cumNotes : d.cumChars;
    const y = 128 - ((v - minV) / (maxV - minV)) * 108;
    return { x, y, d, v };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L420,132 L0,132 Z`;
  const hovered = hoverIdx !== null ? pts[hoverIdx] : null;

  return (
    <div data-testid="wb-trend-chart">
      <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
        <div className="text-xs text-[var(--text-secondary)]">
          {lang === 'zh-CN' ? '累计 ' : 'Total '}
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            {formatCompactNumber(vals[vals.length - 1] ?? 0)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="yd-wb-seg">
            <button type="button" className={metric === 'notes' ? 'active' : ''} onClick={() => setMetric('notes')}>
              {lang === 'zh-CN' ? '篇数' : 'Notes'}
            </button>
            <button type="button" className={metric === 'chars' ? 'active' : ''} onClick={() => setMetric('chars')}>
              {lang === 'zh-CN' ? '字数' : 'Chars'}
            </button>
          </div>
          <div className="yd-wb-seg">
            {([30, 90, 180] as const).map((d) => (
              <button key={d} type="button" className={days === d ? 'active' : ''} onClick={() => setDays(d)}>
                {d}d
              </button>
            ))}
          </div>
          <BasisToggle basis={basis} onChange={setBasis} lang={lang} />
        </div>
      </div>

      <div className="relative h-[168px]">
        <svg viewBox="0 0 420 156" className="w-full h-full overflow-visible">
          <defs>
            <linearGradient id="ydTrendGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((r) => (
            <line
              key={r}
              x1="0"
              x2="420"
              y1={132 - r * 112}
              y2={132 - r * 112}
              stroke="var(--border-subtle)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          ))}
          <path d={areaPath} fill="url(#ydTrendGrad)" />
          <path d={linePath} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" />
          {hovered && (
            <>
              <line x1={hovered.x} x2={hovered.x} y1={12} y2={132} stroke="var(--accent)" strokeDasharray="2 2" strokeWidth="1" />
              <circle cx={hovered.x} cy={hovered.y} r="4" fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth="2" />
            </>
          )}
          <rect
            x="0"
            y="0"
            width="420"
            height="136"
            fill="transparent"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverIdx(Math.round(ratio * (pts.length - 1)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          />
          <text x="0" y="149" fill="var(--text-muted)" fontSize="9.5" fontFamily="var(--font-mono)">
            {series[0]?.label}
          </text>
          <text x="210" y="149" textAnchor="middle" fill="var(--text-muted)" fontSize="9.5" fontFamily="var(--font-mono)">
            {series[Math.floor(series.length / 2)]?.label}
          </text>
          <text x="420" y="149" textAnchor="end" fill="var(--text-muted)" fontSize="9.5" fontFamily="var(--font-mono)">
            {series[series.length - 1]?.label}
          </text>
        </svg>

        {hovered && (
          <div className="yd-wb-tooltip">
            <span className="font-mono">{hovered.d.dateKey}</span>
            <span>
              {hovered.d.cumNotes} {lang === 'zh-CN' ? '篇' : 'n'} · {formatCompactNumber(hovered.d.cumChars)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function RelationBreakdownWidget({
  edgeCounts,
  topRelationKeys,
  lang,
}: {
  edgeCounts: EdgeKindCountsDto;
  topRelationKeys: KeyCountDto[];
  lang: Lang;
}) {
  const parts = [
    { key: 'wikilink', label: lang === 'zh-CN' ? '双链' : 'Wikilink', count: edgeCounts.wikilink, color: CHART_PALETTE[0] },
    { key: 'relation', label: lang === 'zh-CN' ? '语义关系' : 'Relation', count: edgeCounts.relation, color: CHART_PALETTE[1] },
    { key: 'embed', label: lang === 'zh-CN' ? '嵌入' : 'Embed', count: edgeCounts.embed, color: CHART_PALETTE[2] },
    { key: 'unresolved', label: lang === 'zh-CN' ? '待建概念' : 'Ghost', count: edgeCounts.unresolved, color: CHART_PALETTE[5] },
  ];
  const total = Math.max(1, parts.reduce((s, p) => s + p.count, 0));
  const maxRel = Math.max(1, ...topRelationKeys.map((r) => r.count));

  return (
    <div className="space-y-3" data-testid="wb-link-breakdown">
      {/* Stacked ratio bar */}
      <div className="h-3.5 rounded-full overflow-hidden flex bg-[var(--bg-subtle)]">
        {parts
          .filter((p) => p.count > 0)
          .map((p) => (
            <div
              key={p.key}
              style={{ width: `${(p.count / total) * 100}%`, background: p.color }}
              title={`${p.label}: ${p.count}`}
            />
          ))}
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-xs">
        {parts.map((p) => (
          <div
            key={p.key}
            className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1"
          >
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ background: p.color }} />
              <span className="text-[var(--text-secondary)]">{p.label}</span>
            </span>
            <span className="font-mono font-semibold text-[var(--text-primary)]">{p.count}</span>
          </div>
        ))}
      </div>

      {topRelationKeys.length > 0 && (
        <div className="pt-1 space-y-1.5 border-t border-[var(--border-subtle)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">
            {lang === 'zh-CN' ? '高频语义关系' : 'Top Semantic Relations'}
          </div>
          {topRelationKeys.slice(0, 5).map((r) => (
            <div key={r.key}>
              <div className="flex items-center justify-between text-xs mb-0.5">
                <span className="text-[var(--text-primary)] truncate">{r.key}::</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">{r.count}</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--graph-c1)]"
                  style={{ width: `${Math.max(8, (r.count / maxRel) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
