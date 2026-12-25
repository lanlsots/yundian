import { useMemo } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { FileText } from 'lucide-react';
import type { DatabaseRow, DatabaseSpec, PropertyValue, ViewSpec } from '../../lib/types';
import { CellEditor } from './CellEditor';

interface TableViewProps {
  spec: DatabaseSpec;
  view: ViewSpec;
  rows: DatabaseRow[];
  compact?: boolean;
  onUpdateCell: (row: DatabaseRow, field: string, value: PropertyValue) => void;
  onOpenNote: (relPath: string) => void;
  onResizeColumn?: (field: string, width: number) => void;
}

export function TableView({
  spec,
  view,
  rows,
  compact = false,
  onUpdateCell,
  onOpenNote,
  onResizeColumn,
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
            <button
              type="button"
              onClick={() => onOpenNote(row.original.rel_path)}
              className="flex items-center gap-1.5 text-left font-medium text-[var(--text-primary)] hover:text-[var(--accent)] truncate w-full cursor-pointer"
            >
              <FileText size={13} className="shrink-0 text-[var(--text-muted)]" />
              <span className="truncate">{row.original.title}</span>
            </button>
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
              {hg.headers.map((header) => (
                <th
                  key={header.id}
                  style={{ width: header.getSize() }}
                  className={`relative px-3 py-2 text-[11.5px] font-medium text-[var(--text-muted)] select-none border-r border-[var(--border-subtle)] last:border-r-0 last:pr-4 ${
                    spec.properties[header.id]?.type === 'checkbox' ? 'text-center' : ''
                  }`}
                >
                  {flexRender(header.column.columnDef.header, header.getContext())}
                  {onResizeColumn && !compact && (
                    <span
                      onMouseDown={(e) => startResize(header.id, header.getSize(), e)}
                      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--accent)] opacity-0 hover:opacity-60"
                    />
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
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
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
