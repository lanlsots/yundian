import { useState } from 'react';
import { ExternalLink, Link2, Plus, X } from 'lucide-react';
import { api } from '../../lib/ipc';
import {
  isSafeExternalUrl,
  type PropertySchema,
  type PropertyValue,
  type ResolvedRelation,
  type WikilinkCandidate,
} from '../../lib/types';

export function badgeClass(color?: string | null): string {
  switch (color) {
    case 'blue':
      return 'yd-badge yd-badge-blue';
    case 'green':
      return 'yd-badge yd-badge-green';
    case 'amber':
    case 'yellow':
      return 'yd-badge yd-badge-amber';
    case 'red':
      return 'yd-badge yd-badge-red';
    case 'purple':
      return 'yd-badge yd-badge-purple';
    default:
      return 'yd-badge yd-badge-gray';
  }
}

interface CellEditorProps {
  schema: PropertySchema;
  value: PropertyValue;
  relations?: ResolvedRelation[];
  onCommit: (next: PropertyValue) => void;
  onOpenNote: (relPath: string) => void;
}

export function CellEditor({
  schema,
  value,
  relations,
  onCommit,
  onOpenNote,
}: CellEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [relCandidates, setRelCandidates] = useState<WikilinkCandidate[]>([]);

  if (schema.type === 'formula') {
    let text = '—';
    if (value.type === 'number') {
      text = Number.isInteger(value.value) ? String(value.value) : value.value.toFixed(2).replace(/\.?0+$/, '');
    } else if (value.type === 'bool') {
      text = value.value ? '✓' : '✗';
    } else if (value.type === 'text' && value.value.trim()) {
      text = value.value;
    }
    return (
      <span
        data-testid="formula-cell-value"
        title={schema.formula ?? ''}
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] font-mono bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] max-w-full truncate"
      >
        <span className="text-[9.5px] text-[var(--accent)] opacity-80">fx</span>
        <span className="truncate">{text}</span>
      </span>
    );
  }

  if (schema.type === 'checkbox') {
    const checked = value.type === 'bool' ? value.value : false;
    return (
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onCommit({ type: 'bool', value: e.target.checked })}
        className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
      />
    );
  }

  if (schema.type === 'select') {
    const current = value.type === 'text' ? value.value : '';
    const opt = schema.options.find((o) => o.value === current);
    return (
      <select
        value={current}
        onChange={(e) =>
          onCommit(e.target.value ? { type: 'text', value: e.target.value } : { type: 'null' })
        }
        className={`${badgeClass(opt?.color)} border border-transparent cursor-pointer outline-none pr-2`}
        style={{ backgroundColor: undefined }}
      >
        <option value="">—</option>
        {schema.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label ?? o.value}
          </option>
        ))}
      </select>
    );
  }

  if (schema.type === 'date') {
    const current = value.type === 'date' || value.type === 'text' ? value.value.slice(0, 10) : '';
    return (
      <input
        type="date"
        value={current}
        onChange={(e) =>
          onCommit(e.target.value ? { type: 'date', value: e.target.value } : { type: 'null' })
        }
        className="bg-transparent text-xs text-[var(--text-secondary)] outline-none border border-transparent focus:border-[var(--accent-border)] rounded px-1 py-0.5"
      />
    );
  }

  if (schema.type === 'multi_select') {
    const items = value.type === 'list' ? value.value : [];
    const commitAdd = () => {
      const v = draft.trim();
      if (v && !items.includes(v)) {
        onCommit({ type: 'list', value: [...items, v] });
      }
      setDraft('');
      setEditing(false);
    };
    return (
      <div className="flex flex-wrap items-center gap-1">
        {items.map((item) => (
          <span key={item} className="yd-badge yd-badge-purple text-[11px]">
            {item}
            <button
              type="button"
              className="opacity-60 hover:opacity-100 cursor-pointer"
              onClick={() => onCommit({ type: 'list', value: items.filter((i) => i !== item) })}
            >
              <X size={10} />
            </button>
          </span>
        ))}
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitAdd}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitAdd();
              if (e.key === 'Escape') {
                setDraft('');
                setEditing(false);
              }
            }}
            className="w-20 bg-[var(--bg-subtle)] text-xs px-1.5 py-0.5 rounded border border-[var(--accent-border)] outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-[var(--text-muted)] hover:text-[var(--accent)] p-0.5 rounded cursor-pointer"
          >
            <Plus size={12} />
          </button>
        )}
      </div>
    );
  }

  if (schema.type === 'relation') {
    const rawItems =
      value.type === 'relation' || value.type === 'list' ? value.value : [];
    const resolved = relations ?? [];

    const openPicker = async () => {
      setEditing(true);
      try {
        setRelCandidates(await api.wikilinkSuggest('', 10));
      } catch {
        setRelCandidates([]);
      }
    };

    const addRelation = (cand: WikilinkCandidate) => {
      const target = `[[${cand.rel_path.replace(/\.(md|markdown)$/i, '')}]]`;
      if (!rawItems.includes(target)) {
        onCommit({ type: 'relation', value: [...rawItems, target] });
      }
      setEditing(false);
      setDraft('');
    };

    return (
      <div className="relative flex flex-wrap items-center gap-1">
        {rawItems.map((raw, i) => {
          const hit = resolved[i];
          const label = hit?.title ?? hit?.target ?? raw.replace(/^\[\[|\]\]$/g, '');
          return (
            <span
              key={`${raw}-${i}`}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs bg-[var(--accent-soft)] text-[var(--accent)]"
            >
              <Link2 size={10} />
              <button
                type="button"
                className="hover:underline cursor-pointer"
                onClick={() => {
                  if (hit?.rel_path) onOpenNote(hit.rel_path);
                }}
              >
                {label}
              </button>
              <button
                type="button"
                className="opacity-60 hover:opacity-100 cursor-pointer"
                onClick={() =>
                  onCommit({ type: 'relation', value: rawItems.filter((_, idx) => idx !== i) })
                }
              >
                <X size={10} />
              </button>
            </span>
          );
        })}
        {editing ? (
          <div className="relative">
            <input
              autoFocus
              value={draft}
              placeholder="关联笔记…"
              onChange={async (e) => {
                setDraft(e.target.value);
                try {
                  setRelCandidates(await api.wikilinkSuggest(e.target.value, 8));
                } catch {
                  setRelCandidates([]);
                }
              }}
              onBlur={() => window.setTimeout(() => setEditing(false), 160)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditing(false);
              }}
              className="w-28 bg-[var(--bg-surface)] text-xs px-1.5 py-0.5 rounded border border-[var(--accent-border)] outline-none"
            />
            {relCandidates.length > 0 && (
              <div
                className="absolute left-0 top-full mt-1 w-52 max-h-44 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 z-50"
                style={{ boxShadow: 'var(--shadow-md)' }}
              >
                {relCandidates.map((c) => (
                  <button
                    key={c.rel_path}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addRelation(c);
                    }}
                    className="w-full text-left px-2 py-1 rounded text-xs hover:bg-[var(--bg-hover)] truncate cursor-pointer"
                  >
                    {c.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void openPicker()}
            className="inline-flex items-center justify-center h-5 w-5 rounded border border-dashed border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent-border)] cursor-pointer transition-colors"
            title="添加关联"
          >
            <Plus size={11} />
          </button>
        )}
      </div>
    );
  }

  if (schema.type === 'url') {
    const url = value.type === 'url' || value.type === 'text' ? value.value : '';
    if (editing) {
      return (
        <input
          autoFocus
          value={draft}
          placeholder="https://…"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false);
            const t = draft.trim();
            if (!t) {
              onCommit({ type: 'null' });
            } else if (isSafeExternalUrl(t)) {
              onCommit({ type: 'url', value: t });
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
          className="w-full bg-[var(--bg-surface)] text-xs px-1.5 py-0.5 rounded border border-[var(--accent-border)] outline-none"
        />
      );
    }
    return (
      <div
        className="flex items-center gap-1 min-h-[22px] cursor-text"
        onDoubleClick={() => {
          setDraft(url);
          setEditing(true);
        }}
        onClick={() => {
          if (!url) {
            setDraft('');
            setEditing(true);
          }
        }}
      >
        {url && isSafeExternalUrl(url) ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void api.openUrl(url).catch(() => {});
            }}
            className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline truncate max-w-[180px] cursor-pointer"
          >
            <ExternalLink size={11} />
            <span className="truncate">{url.replace(/^https?:\/\//, '')}</span>
          </button>
        ) : (
          <span className="text-xs text-[var(--text-muted)]">—</span>
        )}
      </div>
    );
  }

  // Number & Text inline editing
  const display =
    value.type === 'number'
      ? String(value.value)
      : value.type === 'text'
        ? value.value
        : '';

  if (editing) {
    return (
      <input
        autoFocus
        type={schema.type === 'number' ? 'number' : 'text'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (draft === display) return;
          if (!draft.trim()) {
            onCommit({ type: 'null' });
          } else if (schema.type === 'number') {
            const num = Number(draft);
            if (Number.isFinite(num)) onCommit({ type: 'number', value: num });
          } else {
            onCommit({ type: 'text', value: draft });
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setEditing(false);
        }}
        className="w-full bg-[var(--bg-surface)] text-xs px-1.5 py-0.5 rounded border border-[var(--accent-border)] outline-none"
      />
    );
  }

  return (
    <div
      className="min-h-[22px] flex items-center text-xs text-[var(--text-primary)] cursor-text truncate"
      onClick={() => {
        setDraft(display);
        setEditing(true);
      }}
    >
      {display || <span className="text-[var(--text-muted)]">—</span>}
    </div>
  );
}
