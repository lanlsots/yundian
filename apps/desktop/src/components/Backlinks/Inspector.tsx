import { useState } from 'react';
import { AlertTriangle, Link2, List, Network, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { t } from '../../i18n';
import type { PropertyValue } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { LocalGraphPanel } from '../Graph/LocalGraphPanel';

export function Inspector() {
  const lang = useAppStore((s) => s.settings.language);
  const note = useAppStore((s) => s.activeNote);
  const inspectorWidth = useAppStore((s) => s.inspectorWidth);
  const tab = useAppStore((s) => s.inspectorTab);
  const setTab = useAppStore((s) => s.setInspectorTab);
  const openNote = useAppStore((s) => s.openNote);
  const patchFrontmatter = useAppStore((s) => s.patchActiveFrontmatter);

  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');

  if (!note) return null;

  const propEntries = Object.entries(note.properties);

  const addProp = () => {
    const k = newKey.trim();
    if (!k) return;
    void patchFrontmatter(k, { type: 'text', value: newVal });
    setNewKey('');
    setNewVal('');
  };

  return (
    <aside
      data-testid="inspector"
      style={{ width: inspectorWidth }}
      className="flex flex-col shrink-0 h-full border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden"
    >
      <div className="flex border-b border-[var(--border-subtle)] px-2 pt-1.5 gap-0.5 overflow-x-auto">
        {(
          [
            { id: 'backlinks', label: t(lang, 'backlinks'), icon: Link2 },
            { id: 'graph', label: t(lang, 'graph'), icon: Network },
            { id: 'outline', label: t(lang, 'outline'), icon: List },
            { id: 'props', label: t(lang, 'properties'), icon: SlidersHorizontal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1 px-1.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              <Icon size={11.5} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className={`flex-1 min-h-0 p-3 space-y-2 ${tab === 'graph' ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}>
        {tab === 'graph' && <LocalGraphPanel />}

        {tab === 'backlinks' &&
          (note.backlinks.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] py-4 text-center">
              {t(lang, 'noBacklinks')}
            </div>
          ) : (
            note.backlinks.map((bl, idx) => (
              <button
                key={`${bl.src_rel_path}-${idx}`}
                type="button"
                onClick={() => void openNote(bl.src_rel_path)}
                className="w-full text-left rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-border)] transition-colors cursor-pointer"
              >
                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                  {bl.src_title}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)] line-clamp-2">
                  {bl.context}
                </div>
              </button>
            ))
          ))}

        {tab === 'outline' &&
          (note.headings.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] py-4 text-center">
              {t(lang, 'noOutline')}
            </div>
          ) : (
            note.headings.map((h, i) => (
              <button
                key={`${h.text}-${i}`}
                type="button"
                onClick={() => void openNote(note.relPath, h.text)}
                style={{ paddingLeft: 6 + (h.level - 1) * 12 }}
                className="w-full text-left py-1 pr-2 rounded text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] truncate cursor-pointer"
              >
                {h.text}
              </button>
            ))
          ))}

        {tab === 'props' && (
          <div className="space-y-2">
            {propEntries.length === 0 && (
              <div className="text-xs text-[var(--text-muted)] py-2 text-center">
                {t(lang, 'noProps')}
              </div>
            )}
            {propEntries.map(([k, v]) => (
              <div
                key={k}
                className="group flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)]">{k}</div>
                  <div className="text-xs text-[var(--text-primary)] truncate">
                    {formatPropDisplay(v)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void patchFrontmatter(k, null)}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="flex gap-1">
                <input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="key"
                  className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-xs font-mono outline-none focus:border-[var(--accent-border)]"
                />
                <input
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  placeholder="value"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addProp();
                  }}
                  className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-xs outline-none focus:border-[var(--accent-border)]"
                />
                <button
                  type="button"
                  onClick={addProp}
                  className="px-1.5 rounded bg-[var(--accent)] text-[var(--text-inverse)] cursor-pointer"
                  title={t(lang, 'addProperty')}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          </div>
        )}

        {note.diagnostics.length > 0 && (
          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-[var(--warning)]">
              <AlertTriangle size={12} />
              <span>{t(lang, 'diagnostics')}</span>
            </div>
            {note.diagnostics.map((d, i) => (
              <div
                key={i}
                className="rounded bg-[var(--warning-soft)] px-2 py-1 text-[11px] text-[var(--warning)]"
              >
                {d.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function formatPropDisplay(v: PropertyValue): string {
  switch (v.type) {
    case 'null':
      return 'null';
    case 'text':
    case 'date':
    case 'url':
      return v.value;
    case 'number':
      return String(v.value);
    case 'bool':
      return v.value ? 'true' : 'false';
    case 'list':
    case 'relation':
      return v.value.join(', ');
  }
}
