import { useEffect, useState } from 'react';
import { CalendarDays, Columns3, LayoutGrid, Plus, Table2, Trash2, X } from 'lucide-react';
import type { Lang } from '../../i18n';
import type { DatabaseSpec, PropertySchema, PropertyType, SelectOption, ViewSpec } from '../../lib/types';

const PROP_TYPES: Array<{ id: PropertyType; labelZh: string; labelEn: string }> = [
  { id: 'text', labelZh: '文本', labelEn: 'Text' },
  { id: 'number', labelZh: '数字', labelEn: 'Number' },
  { id: 'select', labelZh: '单选', labelEn: 'Select' },
  { id: 'multi_select', labelZh: '多选', labelEn: 'Multi-select' },
  { id: 'checkbox', labelZh: '复选框', labelEn: 'Checkbox' },
  { id: 'date', labelZh: '日期', labelEn: 'Date' },
  { id: 'url', labelZh: '链接', labelEn: 'URL' },
  { id: 'relation', labelZh: '关联笔记', labelEn: 'Relation' },
  { id: 'formula', labelZh: '公式', labelEn: 'Formula' },
];

const OPTION_COLORS = ['gray', 'blue', 'green', 'amber', 'red', 'purple'];

interface SchemaModalProps {
  spec: DatabaseSpec;
  lang: Lang;
  onClose: () => void;
  onSave: (next: DatabaseSpec) => Promise<void>;
}

export function SchemaModal({ spec, lang, onClose, onSave }: SchemaModalProps) {
  const [tab, setTab] = useState<'props' | 'views'>('props');
  const [props, setProps] = useState<Array<{ key: string; schema: PropertySchema }>>(() =>
    Object.entries(spec.properties).map(([key, schema]) => ({
      key,
      schema: { ...schema, options: schema.options ? [...schema.options] : [] },
    })),
  );
  const [views, setViews] = useState<ViewSpec[]>(() => spec.views.map((v) => ({ ...v })));
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<PropertyType>('text');
  const [newFormula, setNewFormula] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const selectOrTextKeys = props
    .filter((p) => p.schema.type === 'select' || p.schema.type === 'text')
    .map((p) => p.key);
  const dateKeys = props.filter((p) => p.schema.type === 'date').map((p) => p.key);

  const addProperty = () => {
    const k = newKey.trim().replace(/\s+/g, '_');
    if (!k || props.some((p) => p.key === k)) return;
    const defaultOptions: SelectOption[] =
      newType === 'select'
        ? [
            { value: 'todo', label: lang === 'zh-CN' ? '待办' : 'Todo', color: 'gray' },
            { value: 'doing', label: lang === 'zh-CN' ? '进行中' : 'Doing', color: 'blue' },
            { value: 'done', label: lang === 'zh-CN' ? '已完成' : 'Done', color: 'green' },
          ]
        : [];
    setProps((prev) => [
      ...prev,
      {
        key: k,
        schema: {
          type: newType,
          label: newLabel.trim() || k,
          options: defaultOptions,
          formula: newType === 'formula' ? newFormula.trim() || null : null,
        },
      },
    ]);
    setViews((prev) =>
      prev.map((v) =>
        v.type === 'table' && !v.columns.includes(k)
          ? { ...v, columns: [...v.columns, k] }
          : v,
      ),
    );
    setNewKey('');
    setNewLabel('');
    setNewType('text');
    setNewFormula('');
  };

  const removeProperty = (key: string) => {
    setProps((prev) => prev.filter((p) => p.key !== key));
    setViews((prev) =>
      prev.map((v) => ({
        ...v,
        columns: v.columns.filter((c) => c !== key),
        card_fields: v.card_fields.filter((c) => c !== key),
        group_by: v.group_by === key ? null : v.group_by,
      })),
    );
  };

  const addSelectOption = (key: string) => {
    setProps((prev) =>
      prev.map((p) => {
        if (p.key !== key) return p;
        const idx = p.schema.options.length + 1;
        return {
          ...p,
          schema: {
            ...p.schema,
            options: [
              ...p.schema.options,
              {
                value: `opt_${idx}`,
                label: lang === 'zh-CN' ? `选项 ${idx}` : `Option ${idx}`,
                color: OPTION_COLORS[idx % OPTION_COLORS.length],
              },
            ],
          },
        };
      }),
    );
  };

  const addView = (type: 'table' | 'kanban' | 'gallery' | 'calendar') => {
    if (type === 'kanban' && selectOrTextKeys.length === 0) return;
    const id = `${type}-${Date.now().toString(36)}`;
    const view: ViewSpec =
      type === 'table'
        ? {
            id,
            name: lang === 'zh-CN' ? '新表格' : 'Table',
            type: 'table',
            columns: ['title', ...props.map((p) => p.key)],
            column_widths: {},
            group_by: null,
            date_field: null,
            card_fields: [],
            sorts: [],
            filters: [],
          }
        : type === 'kanban'
          ? {
              id,
              name: lang === 'zh-CN' ? '新看板' : 'Kanban',
              type: 'kanban',
              columns: [],
              column_widths: {},
              group_by: selectOrTextKeys[0],
              date_field: null,
              card_fields: props.slice(0, 2).map((p) => p.key),
              sorts: [],
              filters: [],
            }
          : type === 'gallery'
            ? {
                id,
                name: lang === 'zh-CN' ? '新画廊' : 'Gallery',
                type: 'gallery',
                columns: [],
                column_widths: {},
                group_by: selectOrTextKeys[0] ?? null,
                date_field: null,
                card_fields: props.slice(0, 4).map((p) => p.key),
                sorts: [],
                filters: [],
              }
            : {
                id,
                name: lang === 'zh-CN' ? '新日历' : 'Calendar',
                type: 'calendar',
                columns: [],
                column_widths: {},
                group_by: null,
                date_field: dateKeys[0] ?? null,
                card_fields: [],
                sorts: [],
                filters: [],
              };
    setViews((prev) => [...prev, view]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const properties: Record<string, PropertySchema> = {};
      for (const p of props) {
        properties[p.key] = {
          type: p.schema.type,
          label: p.schema.label?.trim() || p.key,
          options: p.schema.type === 'select' ? p.schema.options : [],
          formula: p.schema.type === 'formula' ? p.schema.formula?.trim() || null : null,
        };
      }
      const nextSpec: DatabaseSpec = {
        ...spec,
        properties,
        views: views.map((v) =>
          v.type === 'kanban' && (!v.group_by || !properties[v.group_by])
            ? { ...v, group_by: selectOrTextKeys[0] ?? null }
            : v,
        ),
      };
      await onSave(nextSpec);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)]"
      onMouseDown={onClose}
    >
      <div
        data-testid="db-schema-modal"
        className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3">
            <h3 className="text-[14px] font-semibold">
              {lang === 'zh-CN' ? '管理属性与视图' : 'Properties & Views'}
            </h3>
            <div className="yd-wb-seg">
              <button
                type="button"
                className={tab === 'props' ? 'active' : ''}
                onClick={() => setTab('props')}
              >
                {lang === 'zh-CN' ? `属性 (${props.length})` : `Properties (${props.length})`}
              </button>
              <button
                type="button"
                className={tab === 'views' ? 'active' : ''}
                onClick={() => setTab('views')}
              >
                {lang === 'zh-CN' ? `视图 (${views.length})` : `Views (${views.length})`}
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
          {tab === 'props' ? (
            <>
              {props.map((p) => (
                <div
                  key={p.key}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                      {p.key}
                    </span>
                    <input
                      value={p.schema.label ?? ''}
                      onChange={(e) =>
                        setProps((prev) =>
                          prev.map((x) =>
                            x.key === p.key
                              ? { ...x, schema: { ...x.schema, label: e.target.value } }
                              : x,
                          ),
                        )
                      }
                      placeholder={p.key}
                      className="flex-1 min-w-0 h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 outline-none"
                    />
                    <select
                      value={p.schema.type}
                      onChange={(e) => {
                        const nextType = e.target.value as PropertyType;
                        setProps((prev) =>
                          prev.map((x) =>
                            x.key === p.key
                              ? { ...x, schema: { ...x.schema, type: nextType } }
                              : x,
                          ),
                        );
                      }}
                      className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 outline-none"
                    >
                      {PROP_TYPES.map((tp) => (
                        <option key={tp.id} value={tp.id}>
                          {lang === 'zh-CN' ? tp.labelZh : tp.labelEn}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeProperty(p.key)}
                      className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  {p.schema.type === 'formula' && (
                    <div className="flex items-center gap-2 pl-1">
                      <span className="text-[11px] font-mono text-[var(--accent)] shrink-0">fx =</span>
                      <input
                        data-testid={`schema-formula-${p.key}`}
                        value={p.schema.formula ?? ''}
                        onChange={(e) =>
                          setProps((prev) =>
                            prev.map((x) =>
                              x.key === p.key
                                ? { ...x, schema: { ...x.schema, formula: e.target.value } }
                                : x,
                            ),
                          )
                        }
                        placeholder={lang === 'zh-CN' ? '例如 {price} * {qty} 或 if({done}, 100, 0)' : 'e.g. {price} * {qty} or if({done}, 100, 0)'}
                        className="flex-1 min-w-0 h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent-border)]"
                      />
                    </div>
                  )}

                  {p.schema.type === 'select' && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-1">
                      {p.schema.options.map((opt, idx) => (
                        <div
                          key={`${opt.value}-${idx}`}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5"
                        >
                          <select
                            value={opt.color ?? 'gray'}
                            onChange={(e) =>
                              setProps((prev) =>
                                prev.map((x) =>
                                  x.key === p.key
                                    ? {
                                        ...x,
                                        schema: {
                                          ...x.schema,
                                          options: x.schema.options.map((o, oi) =>
                                            oi === idx ? { ...o, color: e.target.value } : o,
                                          ),
                                        },
                                      }
                                    : x,
                                ),
                              )
                            }
                            className="bg-transparent text-[10.5px] outline-none"
                          >
                            {OPTION_COLORS.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <input
                            value={opt.label ?? opt.value}
                            onChange={(e) =>
                              setProps((prev) =>
                                prev.map((x) =>
                                  x.key === p.key
                                    ? {
                                        ...x,
                                        schema: {
                                          ...x.schema,
                                          options: x.schema.options.map((o, oi) =>
                                            oi === idx ? { ...o, label: e.target.value } : o,
                                          ),
                                        },
                                      }
                                    : x,
                                ),
                              )
                            }
                            className="w-16 bg-transparent text-[11px] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProps((prev) =>
                                prev.map((x) =>
                                  x.key === p.key
                                    ? {
                                        ...x,
                                        schema: {
                                          ...x.schema,
                                          options: x.schema.options.filter((_, oi) => oi !== idx),
                                        },
                                      }
                                    : x,
                                ),
                              )
                            }
                            className="text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => addSelectOption(p.key)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-dashed border-[var(--border-strong)] text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                      >
                        <Plus size={10} />
                        <span>{lang === 'zh-CN' ? '选项' : 'Option'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {/* Add property row */}
              <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                <input
                  data-testid="schema-new-key"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder={lang === 'zh-CN' ? '字段 key（如 owner）' : 'key (e.g. owner)'}
                  className="w-36 h-7.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 font-mono outline-none focus:border-[var(--accent-border)]"
                />
                <input
                  data-testid="schema-new-label"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder={lang === 'zh-CN' ? '显示名称（如 负责人）' : 'Label'}
                  className="flex-1 min-w-[120px] h-7.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 outline-none focus:border-[var(--accent-border)]"
                />
                <select
                  data-testid="schema-new-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as PropertyType)}
                  className="h-7.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 outline-none"
                >
                  {PROP_TYPES.map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {lang === 'zh-CN' ? tp.labelZh : tp.labelEn}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="schema-add-prop-btn"
                  onClick={addProperty}
                  className="inline-flex items-center gap-1 h-7.5 px-3 rounded bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)] font-medium cursor-pointer"
                >
                  <Plus size={12} />
                  <span>{lang === 'zh-CN' ? '添加属性' : 'Add'}</span>
                </button>
                {newType === 'formula' && (
                  <input
                    data-testid="schema-new-formula"
                    value={newFormula}
                    onChange={(e) => setNewFormula(e.target.value)}
                    placeholder={lang === 'zh-CN' ? '表达式，如 {price} * {qty} 或 if({done}, 100, 0)' : 'Expression e.g. {price} * {qty}'}
                    className="w-full h-7.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 font-mono text-[11px] outline-none focus:border-[var(--accent-border)]"
                  />
                )}
              </div>
            </>
          ) : (
            <>
              {views.map((v) => (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
                >
                  <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                    {v.type === 'table' ? (
                      <Table2 size={11} />
                    ) : v.type === 'kanban' ? (
                      <Columns3 size={11} />
                    ) : v.type === 'gallery' ? (
                      <LayoutGrid size={11} />
                    ) : (
                      <CalendarDays size={11} />
                    )}
                    {v.type}
                  </span>
                  <input
                    value={v.name}
                    onChange={(e) =>
                      setViews((prev) =>
                        prev.map((x) => (x.id === v.id ? { ...x, name: e.target.value } : x)),
                      )
                    }
                    className="flex-1 min-w-[120px] h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 outline-none"
                  />
                  {v.type === 'kanban' && (
                    <select
                      value={v.group_by ?? ''}
                      onChange={(e) =>
                        setViews((prev) =>
                          prev.map((x) =>
                            x.id === v.id ? { ...x, group_by: e.target.value || null } : x,
                          ),
                        )
                      }
                      className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 outline-none"
                    >
                      {selectOrTextKeys.map((k) => (
                        <option key={k} value={k}>
                          group_by: {k}
                        </option>
                      ))}
                    </select>
                  )}
                  {v.type === 'calendar' && dateKeys.length > 0 && (
                    <select
                      value={v.date_field ?? ''}
                      onChange={(e) =>
                        setViews((prev) =>
                          prev.map((x) =>
                            x.id === v.id ? { ...x, date_field: e.target.value || null } : x,
                          ),
                        )
                      }
                      className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 outline-none"
                    >
                      <option value="">date_field: auto</option>
                      {dateKeys.map((k) => (
                        <option key={k} value={k}>
                          date_field: {k}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={views.length <= 1}
                    onClick={() => setViews((prev) => prev.filter((x) => x.id !== v.id))}
                    className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => addView('table')}
                  className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded border border-dashed border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <Table2 size={12} />
                  <span>{lang === 'zh-CN' ? '新增表格视图' : 'Add table view'}</span>
                </button>
                <button
                  type="button"
                  disabled={selectOrTextKeys.length === 0}
                  onClick={() => addView('kanban')}
                  className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded border border-dashed border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent)] disabled:opacity-40 cursor-pointer"
                >
                  <Columns3 size={12} />
                  <span>{lang === 'zh-CN' ? '新增看板视图' : 'Add kanban view'}</span>
                </button>
                <button
                  type="button"
                  data-testid="schema-add-gallery-btn"
                  onClick={() => addView('gallery')}
                  className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded border border-dashed border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <LayoutGrid size={12} />
                  <span>{lang === 'zh-CN' ? '新增画廊视图' : 'Add gallery view'}</span>
                </button>
                <button
                  type="button"
                  data-testid="schema-add-calendar-btn"
                  onClick={() => addView('calendar')}
                  className="inline-flex items-center gap-1 h-7.5 px-2.5 rounded border border-dashed border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                >
                  <CalendarDays size={12} />
                  <span>{lang === 'zh-CN' ? '新增日历视图' : 'Add calendar view'}</span>
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            onClick={onClose}
            className="h-7.5 px-3 rounded border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {lang === 'zh-CN' ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            data-testid="schema-save-btn"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-7.5 px-3.5 rounded bg-[var(--accent)] text-[var(--text-inverse)] text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
          >
            {lang === 'zh-CN' ? '保存结构' : 'Save schema'}
          </button>
        </div>
      </div>
    </div>
  );
}
