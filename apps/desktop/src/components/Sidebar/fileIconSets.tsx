import {
  Book,
  BookOpen,
  Boxes,
  DatabaseZap,
  FileCode2,
  FileText,
  Folder,
  FolderCode,
  FolderOpen,
  Hash,
  LayoutGrid,
  ScrollText,
  Table2,
  Tag,
  Terminal,
} from 'lucide-react';

export type FileIconSetId = 'classic' | 'duotone' | 'paper' | 'neon' | 'mono';

export type SidebarIconKind = 'folder' | 'folder-open' | 'note' | 'database' | 'tag';

export interface FileIconSetMeta {
  id: FileIconSetId;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
}

export const FILE_ICON_SETS: FileIconSetMeta[] = [
  {
    id: 'classic',
    nameZh: '简约线框',
    nameEn: 'Classic',
    descZh: '克制中性线性图标',
    descEn: 'Neutral outline icons',
  },
  {
    id: 'duotone',
    nameZh: '柔彩双色',
    nameEn: 'Duotone',
    descZh: '温润填充分色识别',
    descEn: 'Soft tinted filled icons',
  },
  {
    id: 'paper',
    nameZh: '手账书卷',
    nameEn: 'Journal',
    descZh: '书本与手稿氛围',
    descEn: 'Book & journal motif',
  },
  {
    id: 'neon',
    nameZh: '极客棱角',
    nameEn: 'Dev',
    descZh: '代码与节点风格',
    descEn: 'Sharp developer glyphs',
  },
  {
    id: 'mono',
    nameZh: '极简圆点',
    nameEn: 'Minimal',
    descZh: '轻量几何微标',
    descEn: 'Subtle geometric dots',
  },
];

export function isValidFileIconSet(value: string | null | undefined): value is FileIconSetId {
  return FILE_ICON_SETS.some((s) => s.id === value);
}

interface SidebarFileIconProps {
  setId: FileIconSetId;
  kind: SidebarIconKind;
  size?: number;
  className?: string;
}

/**
 * Renders the file-tree icon matching the user's selected icon theme.
 * All 5 sets use lightweight inline SVGs or Lucide glyphs with zero network assets.
 */
export function SidebarFileIcon({ setId, kind, size = 13.5, className = '' }: SidebarFileIconProps) {
  const cls = `shrink-0 ${className}`.trim();

  if (setId === 'duotone') {
    if (kind === 'folder' || kind === 'folder-open') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <path
            d="M1.5 4.2A1.7 1.7 0 0 1 3.2 2.5h2.6c.45 0 .88.18 1.2.5l.8.8h5a1.7 1.7 0 0 1 1.7 1.7v6.3a1.7 1.7 0 0 1-1.7 1.7H3.2a1.7 1.7 0 0 1-1.7-1.7V4.2Z"
            fill={kind === 'folder-open' ? '#f5b041' : '#e6a23c'}
            fillOpacity="0.26"
            stroke="#d98c24"
            strokeWidth="1.25"
          />
          {kind === 'folder-open' && (
            <path d="M2.2 6.8h11.6l-1 5.4a1.2 1.2 0 0 1-1.18.98H4.38a1.2 1.2 0 0 1-1.18-.98l-1-5.4Z" fill="#f5b041" fillOpacity="0.45" />
          )}
        </svg>
      );
    }
    if (kind === 'note') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <rect x="2.5" y="1.75" width="11" height="12.5" rx="2" fill="#4f6ef7" fillOpacity="0.16" stroke="#4f6ef7" strokeWidth="1.2" />
          <path d="M5.2 5.4h5.6M5.2 8.1h5.6M5.2 10.8h3.5" stroke="#4f6ef7" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    }
    if (kind === 'database') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <rect x="2" y="2.2" width="12" height="11.6" rx="2" fill="#1f8f7d" fillOpacity="0.18" stroke="#1f8f7d" strokeWidth="1.2" />
          <path d="M2 6h12M6.4 6v7.8" stroke="#1f8f7d" strokeWidth="1.2" />
        </svg>
      );
    }
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="3.2" fill="#964eb0" fillOpacity="0.16" />
        <path d="M6.4 4.5 5.6 11.5M10.4 4.5 9.6 11.5M4.5 6.8h7M4.2 9.4h7" stroke="#964eb0" strokeWidth="1.15" strokeLinecap="round" />
      </svg>
    );
  }

  if (setId === 'paper') {
    if (kind === 'folder') return <Book size={size} className={cls} style={{ color: '#a47148' }} />;
    if (kind === 'folder-open') return <BookOpen size={size} className={cls} style={{ color: '#b07a4a' }} />;
    if (kind === 'note') return <ScrollText size={size} className={cls} style={{ color: '#5c7288' }} />;
    if (kind === 'database') return <LayoutGrid size={size} className={cls} style={{ color: '#3b8266' }} />;
    return <Tag size={size - 1} className={cls} style={{ color: '#8f6b47' }} />;
  }

  if (setId === 'neon') {
    if (kind === 'folder' || kind === 'folder-open') {
      return (
        <FolderCode
          size={size}
          className={cls}
          style={{ color: kind === 'folder-open' ? '#38bdf8' : '#0284c7' }}
        />
      );
    }
    if (kind === 'note') return <FileCode2 size={size} className={cls} style={{ color: '#6366f1' }} />;
    if (kind === 'database') return <DatabaseZap size={size} className={cls} style={{ color: '#10b981' }} />;
    return <Terminal size={size - 1} className={cls} style={{ color: '#a855f7' }} />;
  }

  if (setId === 'mono') {
    if (kind === 'folder' || kind === 'folder-open') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <rect
            x="2.2"
            y="4"
            width="11.6"
            height="8.4"
            rx="2.6"
            fill={kind === 'folder-open' ? 'var(--accent)' : 'var(--text-muted)'}
            fillOpacity={kind === 'folder-open' ? '0.88' : '0.45'}
          />
          <rect x="2.2" y="2.8" width="4.8" height="2.4" rx="1" fill={kind === 'folder-open' ? 'var(--accent)' : 'var(--text-muted)'} fillOpacity={kind === 'folder-open' ? '0.88' : '0.45'} />
        </svg>
      );
    }
    if (kind === 'note') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <circle cx="8" cy="8" r="3" fill="var(--accent)" fillOpacity="0.82" />
        </svg>
      );
    }
    if (kind === 'database') {
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
          <rect x="3" y="3" width="4" height="4" rx="1" fill="var(--success)" fillOpacity="0.8" />
          <rect x="9" y="3" width="4" height="4" rx="1" fill="var(--success)" fillOpacity="0.45" />
          <rect x="3" y="9" width="4" height="4" rx="1" fill="var(--success)" fillOpacity="0.45" />
          <rect x="9" y="9" width="4" height="4" rx="1" fill="var(--success)" fillOpacity="0.8" />
        </svg>
      );
    }
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path d="M8 2.8 12.2 8 8 13.2 3.8 8 8 2.8Z" fill="var(--text-muted)" fillOpacity="0.65" />
      </svg>
    );
  }

  // Default: `classic`
  if (kind === 'folder') return <Folder size={size} className={`${cls} text-[var(--text-muted)]`} />;
  if (kind === 'folder-open') return <FolderOpen size={size} className={`${cls} text-[var(--text-muted)]`} />;
  if (kind === 'note') return <FileText size={size} className={`${cls} opacity-75`} />;
  if (kind === 'database') return <Table2 size={size} className={`${cls} opacity-80`} />;
  return <Hash size={size - 1.5} className={`${cls} text-[var(--text-muted)]`} />;
}

export function IconSetPreview({ setId }: { setId: FileIconSetId }) {
  return (
    <div className="flex items-center gap-1.5">
      <SidebarFileIcon setId={setId} kind="folder-open" size={14} />
      <SidebarFileIcon setId={setId} kind="note" size={14} />
      <SidebarFileIcon setId={setId} kind="database" size={14} />
      <SidebarFileIcon setId={setId} kind="tag" size={13} />
    </div>
  );
}

// Re-export Boxes for future optional use
export { Boxes };
