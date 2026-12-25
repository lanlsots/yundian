import { useMemo } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, FileText, Plus, Trash2 } from 'lucide-react';
import type { DatabaseRow, DatabaseSpec, PropertyValue, SortSpec, ViewSpec } from '../../lib/types';
import { CellEditor } from './CellEditor';

interface TableViewProps {
  spec: DatabaseSpec;
  view: ViewSpec;
  rows: DatabaseRow[];
  compact?: boolean;
  onUpdateCell: (row: DatabaseRow, field: string, value: PropertyValue) => void;
  onOpenNote: (relPath: string) => void;
  onResizeColumn?: (field: string, width: number) => void;
  onToggleSort?: (field: string) => void;
  onDeleteRow?: (row: DatabaseRow) => void;
  onOpenSchema?: () => void;
}

export function TableView({
  spec,
  view,
  rows,
  compact = false,
  onUpdateCell,
  onOpenNote,
  onResizeColumn,
  onToggleSort,
  onDeleteRow,
  onOpenSchema,
}: TableViewProps) {
  const orderedCols = useMemo(() => {
    const base =
      view.columns.length > 0
        ? view.columns.filter((c) => c === 'title' || Boolean(spec.properties[c]))
        : ['title', ...Object.keys(spec.properties)];
    return compact ? base.slice(0, 4) : base;
  }, [compact, spec.properties, view.columns]);

  const columns = useMemo<ColumnDef<DatabaseRow>[]>(() => {
    return orderedCols.map((colKey) => {
      if (colKey === 'title') {
        return {
          id: 'title',
          header: '标题',
          size: view.column_widths.title ?? (compact ? 190 : 210),
          cell: ({ row }) => (
            <div className="group/row flex items-center justify-between gap-1 w-full">
              <button
                type="button"
                onClick={() => onOpenNote(row.original.rel_path)}
                className="flex items-center gap-1.5 text-left font-medium text-[var(--text-primary)] hover:text-[var(--accent)] truncate min-w-0 flex-1 cursor-pointer"
              >
                <FileText size={13} className="shrink-0 text-[var(--text-muted)]" />
                <span className="truncate">{row.original.title}</span>
              </button>
              {!compact && onDeleteRow && (
                <button
                  type="button"
                  title="移入回收站"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteRow(row.original);
                  }}
                  className="opacity-0 group-hover/row:opacity-100 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          ),
        };
      }
      const schema = spec.properties[colKey];
      const defaultW =
        schema.type === 'checkbox'
          ? 64
          : schema.type === 'number'
            ? 84
            : schema.type === 'select'
              ? 104
              : schema.type === 'date'
                ? 128
                : schema.type === 'relation'
                  ? 148
                  : schema.type === 'url'
                    ? 210
                    : 140;
      return {
        id: colKey,
        header: schema.label ?? colKey,
        size: view.column_widths[colKey] ?? defaultW,
        cell: ({ row }) => (
          <div className={schema.type === 'checkbox' ? 'flex justify-center' : ''}>
            <CellEditor
              schema={schema}
              value={row.original.values[colKey] ?? { type: 'null' }}
              relations={row.original.relations[colKey]}
              onCommit={(next) => onUpdateCell(row.original, colKey, next)}
              onOpenNote={onOpenNote}
            />
          </div>
        ),
      };
    });
  }, [compact, onOpenNote, onUpdateCell, orderedCols, spec.properties, view.column_widths]);

  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const startResize = (field: string, startWidth: number, e: React.MouseEvent) => {
    if (!onResizeColumn) return;
    e.preventDefault();
    const startX = e.clientX;
    let latest = startWidth;
    const onMove = (me: MouseEvent) => {
      latest = Math.max(68, Math.min(520, Math.round(startWidth + me.clientX - startX)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (latest !== startWidth) {
        onResizeColumn(field, latest);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full border-collapse text-left table-fixed">
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id} className="border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
              {hg.headers.map((header) => {
                const sort: SortSpec | undefined = view.sorts.find((s) => s.field === header.id);
                return (
                  <th
                    key={header.id}
                    style={{ width: header.getSize() }}
                    className={`relative px-3 py-2 text-[11.5px] font-medium text-[var(--text-muted)] select-none border-r border-[var(--border-subtle)] last:border-r-0 last:pr-4 ${
                      spec.properties[header.id]?.type === 'checkbox' ? 'text-center' : ''
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`table-sort-${header.id}`}
                      onClick={() => {
                        if (!compact && onToggleSort) onToggleSort(header.id);
                      }}
                      className={`inline-flex items-center gap-1 max-w-full truncate ${
                        !compact && onToggleSort ? 'hover:text-[var(--text-primary)] cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <span className="truncate">
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </span>
                      {sort?.dir === 'asc' && <ArrowUp size={11} className="text-[var(--accent)] shrink-0" />}
                      {sort?.dir === 'desc' && <ArrowDown size={11} className="text-[var(--accent)] shrink-0" />}
                    </button>
                    {onResizeColumn && !compact && (
                      <span
                        onMouseDown={(e) => startResize(header.id, header.getSize(), e)}
                        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--accent)] opacity-0 hover:opacity-60"
                      />
                    )}
                  </th>
                );
              })}
              {!compact && onOpenSchema && (
                <th className="w-9 px-1 py-2 text-center border-l border-[var(--border-subtle)]">
                  <button
                    type="button"
                    data-testid="table-add-prop-btn"
                    title="管理属性"
                    onClick={onOpenSchema}
                    className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Plus size={13} />
                  </button>
                </th>
              )}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + (!compact && onOpenSchema ? 1 : 0)}
                className="px-4 py-6 text-center text-xs text-[var(--text-muted)]"
              >
                暂无匹配的记录
              </td>
            </tr>
          ) : (
            table.getRowModel().rows.map((row) => (
              <tr
                key={row.original.rel_path}
                className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)] transition-colors"
              >
                {row.getVisibleCells().map((cell) => (
                  <td
                    key={cell.id}
                    className="px-3 py-1.5 border-r border-[var(--border-subtle)] last:border-r-0 last:pr-4 align-middle overflow-hidden"
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
                {!compact && onOpenSchema && <td className="w-9 border-l border-[var(--border-subtle)]" />}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
