import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { Lang } from '../../i18n';
import type { DatabaseRow, DatabaseSpec, PropertyValue, ViewSpec } from '../../lib/types';

interface CalendarViewProps {
  rows: DatabaseRow[];
  spec: DatabaseSpec;
  view: ViewSpec;
  lang: Lang;
  onOpenNote: (relPath: string) => void;
  onCreateDatedRow: (dateKey: string, dateField: string | null) => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toMonthKey(d: Date): { year: number; month: number } {
  return { year: d.getFullYear(), month: d.getMonth() };
}

function rowDateString(row: DatabaseRow, dateField: string | null): string | null {
  if (!dateField) return null;
  const v: PropertyValue | undefined = row.values[dateField];
  if (!v) return null;
  if (v.type === 'date' || v.type === 'text') {
    const m = v.value.trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  }
  return null;
}

export function CalendarView({
  rows,
  spec,
  view,
  lang,
  onOpenNote,
  onCreateDatedRow,
}: CalendarViewProps) {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  const [cursor, setCursor] = useState(() => toMonthKey(today));

  const dateField =
    view.date_field ||
    Object.entries(spec.properties).find(([, s]) => s.type === 'date')?.[0] ||
    null;

  const statusField =
    Object.entries(spec.properties).find(([, s]) => s.type === 'select')?.[0] || null;

  const chipClass = (row: DatabaseRow): string => {
    if (!statusField) return 'bg-[var(--accent-soft)] text-[var(--accent)]';
    const sv = row.values[statusField];
    const key = sv?.type === 'text' ? sv.value : '';
    const color = spec.properties[statusField]?.options.find((o) => o.value === key)?.color;
    if (color === 'green') return 'bg-[var(--success-soft)] text-[var(--success)]';
    if (color === 'amber' || color === 'yellow') return 'bg-[var(--warning-soft)] text-[var(--warning)]';
    if (color === 'red') return 'bg-[var(--danger-soft)] text-[var(--danger)]';
    if (color === 'gray') return 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]';
    return 'bg-[var(--accent-soft)] text-[var(--accent)]';
  };

  const { byDate, undated } = useMemo(() => {
    const map = new Map<string, DatabaseRow[]>();
    const noDate: DatabaseRow[] = [];
    for (const row of rows) {
      const dk = rowDateString(row, dateField);
      if (!dk) {
        noDate.push(row);
      } else {
        const list = map.get(dk) ?? [];
        list.push(row);
        map.set(dk, list);
      }
    }
    return { byDate: map, undated: noDate };
  }, [rows, dateField]);

  const cells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday first
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
    const total = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    const list: Array<{ day: number | null; key: string }> = [];
    for (let i = 0; i < total; i++) {
      const dayNum = i - startOffset + 1;
      if (dayNum < 1 || dayNum > daysInMonth) {
        list.push({ day: null, key: `pad-${i}` });
      } else {
        const dk = `${cursor.year}-${pad2(cursor.month + 1)}-${pad2(dayNum)}`;
        list.push({ day: dayNum, key: dk });
      }
    }
    return list;
  }, [cursor]);

  const weekdays =
    lang === 'zh-CN'
      ? ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
      : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const shiftMonth = (delta: number) => {
    const next = new Date(cursor.year, cursor.month + delta, 1);
    setCursor(toMonthKey(next));
  };

  return (
    <div data-testid="db-calendar-view" className="flex flex-col h-full overflow-hidden p-4 gap-3">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="p-1.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="Previous month"
          >
            <ChevronLeft size={14} />
          </button>
          <h3 className="text-[14px] font-semibold font-mono min-w-[92px] text-center">
            {cursor.year}-{pad2(cursor.month + 1)}
          </h3>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            className="p-1.5 rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="Next month"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setCursor(toMonthKey(today))}
            className="px-2 py-1 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {lang === 'zh-CN' ? '今天' : 'Today'}
          </button>
        </div>
        <div className="text-xs text-[var(--text-muted)]">
          {dateField
            ? `${lang === 'zh-CN' ? '日期字段' : 'Date field'}: ${spec.properties[dateField]?.label || dateField}`
            : lang === 'zh-CN'
              ? '未配置 date 属性，所有记录列于下方'
              : 'No date property configured'}
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 shrink-0 text-[11px] font-medium text-[var(--text-muted)] px-1">
        {weekdays.map((w) => (
          <div key={w} className="text-center py-0.5">
            {w}
          </div>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-7 auto-rows-fr gap-1">
        {cells.map((cell) => {
          if (cell.day === null) {
            return (
              <div
                key={cell.key}
                className="rounded-lg border border-transparent bg-[var(--bg-subtle)]/35 min-h-[78px]"
              />
            );
          }
          const items = byDate.get(cell.key) ?? [];
          const isToday = cell.key === todayKey;
          return (
            <div
              key={cell.key}
              className={`group flex flex-col gap-1 rounded-lg border p-1.5 min-h-[78px] overflow-hidden ${
                isToday
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/35'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-mono ${
                    isToday ? 'font-bold text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {cell.day}
                </span>
                <button
                  type="button"
                  onClick={() => onCreateDatedRow(cell.key, dateField)}
                  title={lang === 'zh-CN' ? `在 ${cell.key} 新建记录` : `Add record on ${cell.key}`}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <Plus size={11} />
                </button>
              </div>
              <div className="space-y-1 overflow-y-auto">
                {items.map((row) => (
                  <button
                    key={row.rel_path}
                    type="button"
                    onClick={() => onOpenNote(row.rel_path)}
                    className={`w-full text-left truncate rounded px-1.5 py-0.5 text-[11px] hover:opacity-85 cursor-pointer ${chipClass(row)}`}
                  >
                    {row.title}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {undated.length > 0 && (
        <div className="shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-2 flex flex-wrap items-center gap-1.5 text-xs max-h-20 overflow-y-auto">
          <span className="text-[11px] text-[var(--text-muted)] shrink-0 mr-1">
            {lang === 'zh-CN' ? `未设日期 (${undated.length})` : `Undated (${undated.length})`}:
          </span>
          {undated.map((row) => (
            <button
              key={row.rel_path}
              type="button"
              onClick={() => onOpenNote(row.rel_path)}
              className="rounded px-2 py-0.5 text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] cursor-pointer truncate max-w-[160px]"
            >
              {row.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
