import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import type { TreeNode } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

export type ModalRequest =
  | { kind: 'new-note'; folder: string }
  | { kind: 'new-folder'; folder: string }
  | { kind: 'new-db'; folder: string }
  | { kind: 'rename'; node: TreeNode }
  | { kind: 'delete'; node: TreeNode }
  | null;

interface ActionModalProps {
  request: ModalRequest;
  onClose: () => void;
}

export function ActionModal({ request, onClose }: ActionModalProps) {
  const lang = useAppStore((s) => s.settings.language);
  const createNote = useAppStore((s) => s.createNote);
  const createFolder = useAppStore((s) => s.createFolder);
  const createDatabase = useAppStore((s) => s.createDatabase);
  const renameFile = useAppStore((s) => s.renameFile);
  const deleteFile = useAppStore((s) => s.deleteFile);
  const renameFolder = useAppStore((s) => s.renameFolder);
  const deleteFolder = useAppStore((s) => s.deleteFolder);

  const [value, setValue] = useState('');
  const [updateBacklinks, setUpdateBacklinks] = useState(true);

  useEffect(() => {
    if (!request) return;
    if (request.kind === 'rename') {
      setValue(
        request.node.kind === 'folder'
          ? request.node.rel_path
          : request.node.rel_path.replace(/\.(md|markdown|ydbase\.yaml)$/i, ''),
      );
      setUpdateBacklinks(true);
    } else if (request.kind === 'new-note') {
      setValue(request.folder ? `${request.folder}/未命名笔记` : '未命名笔记');
    } else if (request.kind === 'new-folder') {
      setValue(request.folder ? `${request.folder}/新文件夹` : '新文件夹');
    } else if (request.kind === 'new-db') {
      setValue('项目管理');
    } else {
      setValue('');
    }
  }, [request]);

  if (!request) return null;

  const submit = () => {
    if (request.kind === 'new-note' && value.trim()) {
      void createNote(value.trim());
    } else if (request.kind === 'new-folder' && value.trim()) {
      void createFolder(value.trim());
    } else if (request.kind === 'new-db' && value.trim()) {
      void createDatabase(request.folder || value.trim(), value.trim());
    } else if (request.kind === 'rename' && value.trim()) {
      if (request.node.kind === 'folder') {
        void renameFolder(request.node.rel_path, value.trim(), updateBacklinks);
      } else {
        void renameFile(request.node.rel_path, value.trim(), updateBacklinks);
      }
    } else if (request.kind === 'delete') {
      if (request.node.kind === 'folder') {
        void deleteFolder(request.node.rel_path);
      } else {
        void deleteFile(request.node.rel_path);
      }
    }
    onClose();
  };

  const title =
    request.kind === 'new-note'
      ? t(lang, 'newNote')
      : request.kind === 'new-folder'
        ? t(lang, 'newFolder')
        : request.kind === 'new-db'
          ? t(lang, 'newDatabase')
          : request.kind === 'rename'
            ? t(lang, request.node.kind === 'folder' ? 'renameFolderTitle' : 'renameTitle')
            : t(lang, 'delete');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)]"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3 className="text-[14px] font-semibold">{title}</h3>
        {request.kind === 'delete' ? (
          <p className="text-xs text-[var(--text-secondary)]">
            {t(lang, request.node.kind === 'folder' ? 'deleteFolderConfirm' : 'deleteConfirm')}
            <br />
            <code className="mt-1 inline-block font-mono text-[var(--text-primary)]">
              {request.node.rel_path}
            </code>
          </p>
        ) : (
          <div className="space-y-3">
            <input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
                if (e.key === 'Escape') onClose();
              }}
              className="w-full rounded-md border border-[var(--accent-border)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] outline-none"
            />
            {request.kind === 'rename' && (request.node.kind === 'note' || request.node.kind === 'folder') && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={updateBacklinks}
                  onChange={(e) => setUpdateBacklinks(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>{t(lang, 'updateBacklinksOpt')}</span>
              </label>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t(lang, 'cancel')}
          </button>
          <button
            type="button"
            onClick={submit}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              request.kind === 'delete'
                ? 'bg-[var(--danger)] text-white'
                : 'bg-[var(--accent)] text-[var(--text-inverse)] hover:bg-[var(--accent-hover)]'
            }`}
          >
            {t(lang, 'confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
