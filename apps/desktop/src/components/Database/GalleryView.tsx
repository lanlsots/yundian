import { CalendarDays, FileText, Plus, Trash2 } from 'lucide-react';
import type { Lang } from '../../i18n';
import type { DatabaseRow, DatabaseSpec, PropertyValue, ViewSpec } from '../../lib/types';
import { badgeClass } from './CellEditor';

interface GalleryViewProps {
  rows: DatabaseRow[];
  spec: DatabaseSpec;
  view: ViewSpec;
  lang: Lang;
  onOpenNote: (relPath: string) => void;
  onDeleteRow: (relPath: string) => void;
  onCreateRow: () => void;
}

function accentColorForOption(color?: string | null): string {
  switch (color) {
    case 'blue': return '#4f6ef7';
    case 'green': return '#16803d';
    case 'amber':
    case 'yellow': return '#c27803';
    case 'red': return '#d93f4c';
    case 'purple': return '#7e22ce';
    default: return 'var(--border-strong)';
  }
}

function renderFieldValue(val: PropertyValue | undefined): string {
  if (!val || val.type === 'null') return '';
  if (val.type === 'bool') return val.value ? '✓' : '—';
  if (val.type === 'list' || val.type === 'relation') return val.value.join(', ');
  return String(val.value);
}

export function GalleryView({
  rows,
  spec,
  view,
  lang,
  onOpenNote,
  onDeleteRow,
  onCreateRow,
}: GalleryViewProps) {
  const statusField =
    view.group_by ||
    Object.entries(spec.properties).find(([, s]) => s.type === 'select')?.[0] ||
    null;
  const displayFields =
    view.card_fields.length > 0
      ? view.card_fields
      : Object.keys(spec.properties).slice(0, 4);

  return (
    <div
      data-testid="db-gallery-view"
      className="h-full overflow-y-auto p-4 grid gap-3 content-start"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
    >
      {rows.map((row) => {
        const statusVal = statusField ? row.values[statusField] : undefined;
        const statusKey = statusVal?.type === 'text' ? statusVal.value : '';
        const statusSchema = statusField ? spec.properties[statusField] : undefined;
        const statusOpt = statusSchema?.options.find((o) => o.value === statusKey);
        const stripColor = accentColorForOption(statusOpt?.color);

        return (
          <div
            key={row.rel_path}
            onClick={() => onOpenNote(row.rel_path)}
            className="group relative flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden hover:border-[var(--accent-border)] hover:shadow-[var(--shadow-sm)] transition-all cursor-pointer"
          >
            <div className="h-1.5 w-full shrink-0" style={{ background: stripColor }} />
            <div className="p-3.5 flex flex-col gap-2.5 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <FileText size={13.5} className="shrink-0 text-[var(--text-muted)]" />
                  <span className="text-[13.5px] font-semibold text-[var(--text-primary)] truncate">
                    {row.title}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteRow(row.rel_path);
                  }}
                  title={lang === 'zh-CN' ? '移入回收站' : 'Move to trash'}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              <div className="space-y-1.5 text-[11.5px]">
                {displayFields.map((fieldKey) => {
                  const schema = spec.properties[fieldKey];
                  if (!schema) return null;
                  const val = row.values[fieldKey];
                  if (!val || val.type === 'null') return null;
                  const label = schema.label || fieldKey;

                  if (schema.type === 'select' && val.type === 'text') {
                    const opt = schema.options.find((o) => o.value === val.value);
                    return (
                      <div key={fieldKey} className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)] shrink-0">{label}</span>
                        <span className={badgeClass(opt?.color)}>{opt?.label ?? val.value}</span>
                      </div>
                    );
                  }
                  if (schema.type === 'multi_select' && val.type === 'list') {
                    return (
                      <div key={fieldKey} className="flex flex-wrap gap-1 pt-0.5">
                        {val.value.slice(0, 4).map((item) => (
                          <span key={item} className="yd-badge yd-badge-purple text-[10.5px]">
                            {item}
                          </span>
                        ))}
                      </div>
                    );
                  }
                  const text = renderFieldValue(val);
                  if (!text) return null;
                  return (
                    <div key={fieldKey} className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)] shrink-0">{label}</span>
                      <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] truncate font-mono text-[11px]">
                        {schema.type === 'date' && <CalendarDays size={10.5} className="opacity-70" />}
                        <span className="truncate">{text}</span>
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-auto pt-1.5 border-t border-[var(--border-subtle)] text-[10.5px] font-mono text-[var(--text-muted)] truncate">
                {row.rel_path}
              </div>
            </div>
          </div>
        );
      })}

      <button
        type="button"
        data-testid="db-gallery-add-btn"
        onClick={onCreateRow}
        className="flex flex-col items-center justify-center gap-1.5 min-h-[140px] rounded-xl border-2 border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)] hover:border-[var(--accent-border)] hover:text-[var(--accent)] hover:bg-[var(--accent-soft)]/40 transition-colors cursor-pointer"
      >
        <Plus size={18} />
        <span>{lang === 'zh-CN' ? '新建记录' : 'New record'}</span>
      </button>
    </div>
  );
}
