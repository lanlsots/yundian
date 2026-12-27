import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Columns3, ExternalLink, Filter, LayoutGrid, Plus, RefreshCw, Search, SlidersHorizontal, Table2, X } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import {
  isApiError,
  type DatabaseRow,
  type DatabaseSpec,
  type DatabaseViewResult,
  type FilterOp,
  type PropertyValue,
} from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { CalendarView } from './CalendarView';
import { GalleryView } from './GalleryView';
import { KanbanView } from './KanbanView';
import { SchemaModal } from './SchemaModal';
import { TableView } from './TableView';

interface DatabaseViewProps {
  dbRelPath: string;
  compact?: boolean;
  onOpenFull?: () => void;
}

export function DatabaseView({ dbRelPath, compact = false, onOpenFull }: DatabaseViewProps) {
  const lang = useAppStore((s) => s.settings.language);
  const dbRefreshTick = useAppStore((s) => s.dbRefreshTick);
  const openNote = useAppStore((s) => s.openNote);
  const deleteFile = useAppStore((s) => s.deleteFile);
  const pushToast = useAppStore((s) => s.pushToast);
  const bumpDbRefresh = useAppStore((s) => s.bumpDbRefresh);
  const refreshVaultMeta = useAppStore((s) => s.refreshVaultMeta);

  const [data, setData] = useState<DatabaseViewResult | null>(null);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [addingRow, setAddingRow] = useState(false);
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterField, setFilterField] = useState('title');
  const [filterOp, setFilterOp] = useState<FilterOp>('contains');
  const [filterValue, setFilterValue] = useState('');

  const load = useCallback(async (viewId?: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.dbReadView(dbRelPath, viewId ?? activeViewId);
      setData(res);
      setActiveViewId(res.view.id);
    } catch (e) {
      setError(isApiError(e) ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [activeViewId, dbRelPath]);

  useEffect(() => {
    void load(activeViewId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbRelPath, dbRefreshTick]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return data.rows;
    return data.rows.filter(
      (r) => r.title.toLowerCase().includes(q) || r.rel_path.toLowerCase().includes(q),
    );
  }, [data, filterText]);

  const filteredKanbanCols = useMemo(() => {
    if (!data) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return data.kanban_columns;
    return data.kanban_columns.map((c) => ({
      ...c,
      rows: c.rows.filter((r) => r.title.toLowerCase().includes(q)),
    }));
  }, [data, filterText]);

  const handleUpdateCell = useCallback(
    async (row: DatabaseRow, field: string, value: PropertyValue) => {
      try {
        await api.dbUpdateCell(dbRelPath, row.rel_path, field, value, row.content_sha);
        bumpDbRefresh();
        await load(activeViewId);
      } catch (e) {
        if (isApiError(e) && e.code === 'conflict') {
          pushToast('error', `${row.title} 已被外部修改，已刷新视图`);
          await load(activeViewId);
        } else {
          pushToast('error', isApiError(e) ? e.message : String(e));
        }
      }
    },
    [activeViewId, bumpDbRefresh, dbRelPath, load, pushToast],
  );

  const handleMoveCard = useCallback(
    async (row: DatabaseRow, targetColKey: string | null) => {
      const groupField = data?.view.group_by;
      if (!groupField) return;
      const nextVal: PropertyValue =
        targetColKey !== null ? { type: 'text', value: targetColKey } : { type: 'null' };
      await handleUpdateCell(row, groupField, nextVal);
    },
    [data?.view.group_by, handleUpdateCell],
  );

  const handleCreateRow = async (title: string, initial?: Record<string, PropertyValue>) => {
    try {
      await api.dbCreateRow(dbRelPath, title, initial);
      await refreshVaultMeta();
      bumpDbRefresh();
      await load(activeViewId);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  const handleSaveSpec = async (nextSpec: DatabaseSpec) => {
    try {
      await api.dbUpdateSpec(dbRelPath, nextSpec);
      bumpDbRefresh();
      const targetView = nextSpec.views.some((v) => v.id === activeViewId)
        ? activeViewId
        : (nextSpec.views[0]?.id ?? null);
      setActiveViewId(targetView);
      await load(targetView);
      pushToast('success', lang === 'zh-CN' ? '数据库结构已更新' : 'Schema updated');
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
      throw e;
    }
  };

  const handleToggleSort = async (field: string) => {
    if (!data) return;
    const cur = data.view.sorts.find((s) => s.field === field);
    const nextSorts = !cur
      ? [{ field, dir: 'asc' as const }]
      : cur.dir === 'asc'
        ? [{ field, dir: 'desc' as const }]
        : [];
    const nextSpec: DatabaseSpec = {
      ...data.spec,
      views: data.spec.views.map((v) =>
        v.id === data.view.id ? { ...v, sorts: nextSorts } : v,
      ),
    };
    await handleSaveSpec(nextSpec);
  };

  const handleAddFilter = async () => {
    if (!data) return;
    const needsValue = filterOp !== 'is_empty' && filterOp !== 'not_empty';
    if (needsValue && !filterValue.trim()) return;
    const newExpr = {
      field: filterField,
      op: filterOp,
      value: needsValue
        ? data.spec.properties[filterField]?.type === 'number'
          ? Number(filterValue)
          : filterValue.trim()
        : undefined,
    };
    const nextSpec: DatabaseSpec = {
      ...data.spec,
      views: data.spec.views.map((v) =>
        v.id === data.view.id ? { ...v, filters: [...v.filters, newExpr] } : v,
      ),
    };
    await handleSaveSpec(nextSpec);
    setFilterValue('');
  };

  const handleClearFilters = async () => {
    if (!data) return;
    const nextSpec: DatabaseSpec = {
      ...data.spec,
      views: data.spec.views.map((v) =>
        v.id === data.view.id ? { ...v, filters: [] } : v,
      ),
    };
    await handleSaveSpec(nextSpec);
  };

  const handleDeleteRow = async (row: DatabaseRow) => {
    await deleteFile(row.rel_path);
    await load(activeViewId);
  };

  const handleResizeColumn = async (field: string, width: number) => {
    if (!data) return;
    const nextSpec = {
      ...data.spec,
      views: data.spec.views.map((v) =>
        v.id === data.view.id
          ? { ...v, column_widths: { ...v.column_widths, [field]: width } }
          : v,
      ),
    };
    try {
      await api.dbUpdateSpec(dbRelPath, nextSpec);
      await load(data.view.id);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  if (error) {
    return (
      <div className="p-4 text-xs text-[var(--danger)] bg-[var(--danger-soft)] rounded-md m-2">
        {dbRelPath}: {error}
      </div>
    );
  }

  if (!data && loading) {
    return (
      <div className="p-4 text-xs text-[var(--text-muted)]">加载数据库中…</div>
    );
  }

  if (!data) return null;

  return (
    <div className={compact ? 'flex flex-col' : 'flex flex-col h-full px-6 py-5 overflow-auto'}>
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${
          compact
            ? 'px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]'
            : 'mb-4'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <h2 className={compact ? 'text-[13px] font-semibold truncate' : 'text-xl font-semibold tracking-tight truncate'}>
            {data.spec.name}
          </h2>
          <div className="flex items-center gap-0.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-0.5">
            {data.spec.views.map((v) => {
              const active = v.id === data.view.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setActiveViewId(v.id);
                    void load(v.id);
                  }}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)]/60 shadow-[var(--shadow-sm)]'
                      : 'text-[var(--text-secondary)] border border-transparent hover:text-[var(--text-primary)]'
                  }`}
                >
                  {v.type === 'table' ? (
                    <Table2 size={12} />
                  ) : v.type === 'kanban' ? (
                    <Columns3 size={12} />
                  ) : v.type === 'gallery' ? (
                    <LayoutGrid size={12} />
                  ) : (
                    <CalendarDays size={12} />
                  )}
                  <span>{v.name}</span>
                </button>
              );
            })}
          </div>
          {!compact && (
            <span className="text-[11px] text-[var(--text-muted)] font-mono">
              {lang === 'zh-CN' ? `${data.total_rows} 条记录` : `${data.total_rows} rows`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!compact && (
            <div className="relative flex items-center">
              <Search size={12} className="absolute left-2 text-[var(--text-muted)]" />
              <input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={t(lang, 'filterPlaceholder')}
                className="h-7 w-36 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-6 pr-2 text-xs outline-none focus:border-[var(--accent-border)]"
              />
            </div>
          )}
          {!compact && (
            <button
              type="button"
              data-testid="db-filter-toggle"
              onClick={() => setFilterOpen((o) => !o)}
              className={`h-7 flex items-center gap-1 px-2 rounded-md border text-xs cursor-pointer ${
                filterOpen || data.view.filters.length > 0
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
              title={t(lang, 'filterLabel')}
            >
              <Filter size={12} />
              {data.view.filters.length > 0 && (
                <span className="font-mono text-[10.5px]">{data.view.filters.length}</span>
              )}
            </button>
          )}
          {!compact && (
            <button
              type="button"
              data-testid="db-schema-btn"
              onClick={() => setSchemaOpen(true)}
              className="h-7 flex items-center gap-1 px-2 rounded-md border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              title={t(lang, 'schemaTitle')}
            >
              <SlidersHorizontal size={12} />
              <span className="hidden md:inline">{lang === 'zh-CN' ? '属性' : 'Schema'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load(activeViewId)}
            className="h-7 w-7 flex items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="刷新"
          >
            <RefreshCw size={12} />
          </button>
          {compact && onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="h-7 flex items-center gap-1 px-2 rounded-md border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            >
              <ExternalLink size={11} />
              <span>打开</span>
            </button>
          )}
          {!compact && (
            <button
              type="button"
              onClick={() => setAddingRow(true)}
              className="h-7 flex items-center gap-1 px-2.5 rounded-md bg-[var(--accent)] text-[var(--text-inverse)] text-xs font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              <Plus size={13} />
              <span>{t(lang, 'addRow')}</span>
            </button>
          )}
        </div>
      </div>

      {filterOpen && !compact && (
        <div
          data-testid="db-filter-bar"
          className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs"
        >
          <select
            value={filterField}
            onChange={(e) => setFilterField(e.target.value)}
            className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 outline-none"
          >
            <option value="title">{lang === 'zh-CN' ? '标题' : 'Title'}</option>
            {Object.entries(data.spec.properties).map(([k, s]) => (
              <option key={k} value={k}>
                {s.label ?? k}
              </option>
            ))}
          </select>
          <select
            value={filterOp}
            onChange={(e) => setFilterOp(e.target.value as FilterOp)}
            className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 outline-none"
          >
            <option value="contains">{lang === 'zh-CN' ? '包含' : 'contains'}</option>
            <option value="eq">{lang === 'zh-CN' ? '等于' : '='}</option>
            <option value="neq">{lang === 'zh-CN' ? '不等于' : '!='}</option>
            <option value="gt">&gt;</option>
            <option value="gte">&gt;=</option>
            <option value="lt">&lt;</option>
            <option value="lte">&lt;=</option>
            <option value="is_empty">{lang === 'zh-CN' ? '为空' : 'is empty'}</option>
            <option value="not_empty">{lang === 'zh-CN' ? '非空' : 'not empty'}</option>
          </select>
          {filterOp !== 'is_empty' && filterOp !== 'not_empty' && (
            <input
              data-testid="db-filter-value"
              value={filterValue}
              onChange={(e) => setFilterValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddFilter();
              }}
              placeholder={lang === 'zh-CN' ? '筛选值…' : 'Value…'}
              className="h-7 w-36 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 outline-none focus:border-[var(--accent-border)]"
            />
          )}
          <button
            type="button"
            data-testid="db-filter-apply"
            onClick={() => void handleAddFilter()}
            className="h-7 px-2.5 rounded bg-[var(--accent)] text-[var(--text-inverse)] cursor-pointer"
          >
            {lang === 'zh-CN' ? '添加条件' : 'Add'}
          </button>
          {data.view.filters.length > 0 && (
            <button
              type="button"
              data-testid="db-filter-clear"
              onClick={() => void handleClearFilters()}
              className="inline-flex items-center gap-1 h-7 px-2 rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer"
            >
              <X size={11} />
              <span>{t(lang, 'clearFilters')}</span>
            </button>
          )}
        </div>
      )}

      {addingRow && (
        <div className="mb-3 flex items-center gap-2 rounded-md border border-[var(--accent-border)] bg-[var(--bg-surface)] p-2">
          <input
            autoFocus
            value={newTitle}
            placeholder="输入新记录标题（将创建真实 .md 文件）…"
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newTitle.trim()) {
                void handleCreateRow(newTitle.trim());
                setNewTitle('');
                setAddingRow(false);
              }
              if (e.key === 'Escape') {
                setNewTitle('');
                setAddingRow(false);
              }
            }}
            className="flex-1 bg-transparent text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (newTitle.trim()) {
                void handleCreateRow(newTitle.trim());
              }
              setNewTitle('');
              setAddingRow(false);
            }}
            className="px-2.5 py-1 rounded text-xs bg-[var(--accent)] text-[var(--text-inverse)] cursor-pointer"
          >
            {t(lang, 'confirm')}
          </button>
          <button
            type="button"
            onClick={() => {
              setNewTitle('');
              setAddingRow(false);
            }}
            className="px-2 py-1 rounded text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t(lang, 'cancel')}
          </button>
        </div>
      )}

      {data.view.type === 'kanban' ? (
        <div className={compact ? 'p-3 overflow-x-auto' : ''}>
          <KanbanView
            spec={data.spec}
            view={data.view}
            columns={filteredKanbanCols}
            onMoveCard={(row, colKey) => void handleMoveCard(row, colKey)}
            onCreateCard={(groupKey, title) => {
              const groupField = data.view.group_by;
              const init: Record<string, PropertyValue> = {};
              if (groupField && groupKey) {
                init[groupField] = { type: 'text', value: groupKey };
              }
              void handleCreateRow(title, init);
            }}
            onOpenNote={(rel) => void openNote(rel)}
          />
        </div>
      ) : data.view.type === 'gallery' ? (
        <div className={compact ? 'p-2' : 'flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden'}>
          <GalleryView
            rows={filteredRows}
            spec={data.spec}
            view={data.view}
            lang={lang}
            onOpenNote={(rel) => void openNote(rel)}
            onDeleteRow={(rel) => void deleteFile(rel)}
            onCreateRow={() => setAddingRow(true)}
          />
        </div>
      ) : data.view.type === 'calendar' ? (
        <div className={compact ? 'p-2' : 'flex-1 min-h-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden'}>
          <CalendarView
            rows={filteredRows}
            spec={data.spec}
            view={data.view}
            lang={lang}
            onOpenNote={(rel) => void openNote(rel)}
            onCreateDatedRow={(dateKey, dateField) => {
              const init: Record<string, PropertyValue> = {};
              if (dateField) {
                init[dateField] = { type: 'date', value: dateKey };
              }
              void handleCreateRow(`${dateKey}`, init);
            }}
          />
        </div>
      ) : (
        <div
          className={
            compact
              ? ''
              : 'rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden'
          }
        >
          <TableView
            spec={data.spec}
            view={data.view}
            rows={filteredRows}
            aggregations={data.aggregations}
            compact={compact}
            onUpdateCell={(row, field, value) => void handleUpdateCell(row, field, value)}
            onOpenNote={(rel) => void openNote(rel)}
            onResizeColumn={compact ? undefined : (f, w) => void handleResizeColumn(f, w)}
            onToggleSort={compact ? undefined : (f) => void handleToggleSort(f)}
            onDeleteRow={compact ? undefined : (row) => void handleDeleteRow(row)}
            onOpenSchema={compact ? undefined : () => setSchemaOpen(true)}
          />
        </div>
      )}

      {schemaOpen && (
        <SchemaModal
          spec={data.spec}
          lang={lang}
          onClose={() => setSchemaOpen(false)}
          onSave={handleSaveSpec}
        />
      )}

      {data.diagnostics.length > 0 && !compact && (
        <div className="mt-3 rounded-md bg-[var(--warning-soft)] border border-[var(--warning)]/25 p-2.5 text-xs text-[var(--warning)]">
          {data.diagnostics.map((d, i) => (
            <div key={i}>• {d.message}</div>
          ))}
        </div>
      )}
    </div>
  );
}
