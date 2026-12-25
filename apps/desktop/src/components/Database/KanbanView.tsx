import { useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { Plus } from 'lucide-react';
import type { DatabaseRow, DatabaseSpec, KanbanColumn, PropertyValue, ViewSpec } from '../../lib/types';
import { badgeClass } from './CellEditor';

interface KanbanViewProps {
  spec: DatabaseSpec;
  view: ViewSpec;
  columns: KanbanColumn[];
  onMoveCard: (row: DatabaseRow, targetColKey: string | null) => void;
  onCreateCard: (groupKey: string | null, title: string) => void;
  onOpenNote: (relPath: string) => void;
}

const UNASSIGNED_DROP_ID = '__unassigned__';

function KanbanCard({
  row,
  spec,
  cardFields,
  onOpenNote,
}: {
  row: DatabaseRow;
  spec: DatabaseSpec;
  cardFields: string[];
  onOpenNote: (relPath: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.rel_path,
    data: { row },
  });

  const style = transform
    ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
        opacity: isDragging ? 0.65 : 1,
        zIndex: isDragging ? 50 : undefined,
      }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={() => onOpenNote(row.rel_path)}
      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-[var(--shadow-sm)] hover:border-[var(--accent-border)] cursor-grab active:cursor-grabbing transition-colors"
    >
      <div className="text-[13px] font-medium text-[var(--text-primary)] leading-snug">
        {row.title}
      </div>
      {cardFields.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {cardFields.map((fk) => {
            const val = row.values[fk];
            if (!val || val.type === 'null') return null;
            const schema = spec.properties[fk];
            const text = formatCardProp(val);
            if (!text) return null;
            return (
              <span
                key={fk}
                className="whitespace-nowrap text-[11px] text-[var(--text-secondary)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5"
              >
                {schema?.label ? `${schema.label}: ` : ''}
                {text}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function KanbanCol({
  col,
  spec,
  cardFields,
  onCreateCard,
  onOpenNote,
}: {
  col: KanbanColumn;
  spec: DatabaseSpec;
  cardFields: string[];
  onCreateCard: (groupKey: string | null, title: string) => void;
  onOpenNote: (relPath: string) => void;
}) {
  const dropId = col.key ?? UNASSIGNED_DROP_ID;
  const { setNodeRef, isOver } = useDroppable({ id: dropId });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');

  const submit = () => {
    const trimmed = title.trim();
    if (trimmed) {
      onCreateCard(col.key, trimmed);
    }
    setTitle('');
    setAdding(false);
  };

  return (
    <div
      ref={setNodeRef}
      data-kanban-col={dropId}
      className={`flex flex-col w-[280px] shrink-0 rounded-lg border p-2.5 transition-colors ${
        isOver
          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-sidebar)]'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5 px-0.5">
        <span className={badgeClass(col.color)}>{col.label}</span>
        <span className="text-[11px] text-[var(--text-muted)] font-mono">{col.rows.length}</span>
      </div>

      <div className="flex flex-col gap-2 min-h-[60px]">
        {col.rows.map((r) => (
          <KanbanCard
            key={r.rel_path}
            row={r}
            spec={spec}
            cardFields={cardFields}
            onOpenNote={onOpenNote}
          />
        ))}
      </div>

      <div className="mt-2.5">
        {adding ? (
          <input
            autoFocus
            value={title}
            placeholder="输入标题后回车…"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={submit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
              if (e.key === 'Escape') {
                setTitle('');
                setAdding(false);
              }
            }}
            className="w-full rounded-md border border-[var(--accent-border)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Plus size={13} />
            <span>添加卡片</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function KanbanView({
  spec,
  view,
  columns,
  onMoveCard,
  onCreateCard,
  onOpenNote,
}: KanbanViewProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;
    const row = active.data.current?.row as DatabaseRow | undefined;
    if (!row) return;
    const dropKey = String(over.id);
    const nextKey = dropKey === UNASSIGNED_DROP_ID ? null : dropKey;
    const groupField = view.group_by;
    const currentVal = groupField ? row.values[groupField] : undefined;
    const currentKey = currentVal && currentVal.type === 'text' ? currentVal.value : null;
    if (nextKey !== currentKey) {
      onMoveCard(row, nextKey);
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
      <div className="flex gap-3 overflow-x-auto pb-4 items-start">
        {columns.map((col) => (
          <KanbanCol
            key={col.key ?? UNASSIGNED_DROP_ID}
            col={col}
            spec={spec}
            cardFields={view.card_fields}
            onCreateCard={onCreateCard}
            onOpenNote={onOpenNote}
          />
        ))}
      </div>
    </DndContext>
  );
}

function formatCardProp(v: PropertyValue): string {
  switch (v.type) {
    case 'text':
    case 'date':
    case 'url':
      return v.value;
    case 'number':
      return String(v.value);
    case 'bool':
      return v.value ? '✓' : '';
    case 'list':
    case 'relation':
      return v.value.map((s) => s.replace(/^\[\[|\]\]$/g, '')).join(', ');
    default:
      return '';
  }
}
