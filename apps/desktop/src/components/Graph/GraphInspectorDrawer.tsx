import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ExternalLink,
  EyeOff,
  FilePlus2,
  Link2,
  Route,
  Sparkles,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type {
  EvolutionAction,
  GraphEdgeDto,
  GraphHealthReport,
  GraphLayoutMode,
  GraphNodeDto,
  GraphPathResult,
  GraphSuggestionsBundle,
  Span,
} from '../../lib/types';

/** Safely renders inline `[[wikilink]]` tokens as styled chips without innerHTML. */
function renderSnippet(text: string): ReactNode {
  const parts = text.split(/(\[\[[^\]\n]+\]\])/g);
  return parts.map((part, i) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const inner = part.slice(2, -2);
      const label = inner.includes('|') ? inner.split('|')[1] : inner.split('#')[0];
      return (
        <span
          key={i}
          className="inline-block px-1 py-0 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium mx-0.5"
        >
          {label}
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

interface GraphInspectorDrawerProps {
  layout: GraphLayoutMode;
  healthOpen: boolean;
  onCloseHealth: () => void;
  onClosePath: () => void;
  allNoteNodes: GraphNodeDto[];
  selectedNode: GraphNodeDto | null;
  selectedEdge: GraphEdgeDto | null;
  suggestions: GraphSuggestionsBundle | null;
  loadingSuggestions: boolean;
  health: GraphHealthReport | null;
  pathFrom: string;
  pathTo: string;
  pathDirected: boolean;
  paths: GraphPathResult[];
  activePathIdx: number;
  onChangePathFrom: (rel: string) => void;
  onChangePathTo: (rel: string) => void;
  onTogglePathDirected: () => void;
  onSelectPathIdx: (idx: number) => void;
  onRunPathSearch: () => void;
  onOpenNote: (relPath: string) => void;
  onCreateGhostNote: (title: string) => void;
  onOpenLocalCenter: (relPath: string) => void;
  onExcludeHub: (relPath: string) => void;
  onInsertLink: (
    srcRelPath: string,
    targetRelPath: string,
    bodySpan?: Span | null,
    expectedMatched?: string | null,
  ) => void;
  onApplyEvolutionAction?: (action: EvolutionAction) => void;
}

export function GraphInspectorDrawer(props: GraphInspectorDrawerProps) {
  const [healthTab, setHealthTab] = useState<'ghosts' | 'orphans' | 'deadends' | 'ambiguous'>('ghosts');

  const showPath = props.layout === 'path_explorer';
  const showHealth = props.healthOpen && !showPath;
  const showEdge = Boolean(props.selectedEdge) && !showPath && !showHealth;
  const showNode = Boolean(props.selectedNode) && !showEdge && !showPath && !showHealth;

  if (!showPath && !showHealth && !showEdge && !showNode) {
    return null;
  }

  return (
    <aside className="flex flex-col w-80 shrink-0 h-full border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] truncate">
          {showPath && (
            <>
              <Route size={13} className="text-[var(--accent)]" />
              <span>双点寻径 · 推理链</span>
            </>
          )}
          {showHealth && (
            <>
              <Activity size={13} className="text-[var(--warning)]" />
              <span>知识健康体检雷达</span>
            </>
          )}
          {showEdge && (
            <>
              <Link2 size={13} className="text-[var(--accent)]" />
              <span>连边语义与原文引句</span>
            </>
          )}
          {showNode && props.selectedNode && (
            <span className="truncate">{props.selectedNode.title}</span>
          )}
        </div>
        {(showHealth || showPath) && (
          <button
            type="button"
            onClick={showPath ? props.onClosePath : props.onCloseHealth}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
            aria-label="Close drawer"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {/* Path Explorer */}
        {showPath && (
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <label className="text-[11px] text-[var(--text-muted)] block">起点笔记 A</label>
              <div className="relative flex items-center">
                <select
                  aria-label="Path start note"
                  value={props.pathFrom}
                  onChange={(e) => props.onChangePathFrom(e.target.value)}
                  className="w-full h-7 appearance-none rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-2 pr-6 text-xs outline-none cursor-pointer"
                >
                  <option value="">选择起点…</option>
                  {props.allNoteNodes.map((n) => (
                    <option key={n.id} value={n.rel_path ?? ''}>
                      {n.title} ({n.rel_path})
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} className="pointer-events-none absolute right-2 text-[var(--text-muted)]" />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-[var(--text-muted)] block">终点笔记 B</label>
              <div className="relative flex items-center">
                <select
                  aria-label="Path end note"
                  value={props.pathTo}
                  onChange={(e) => props.onChangePathTo(e.target.value)}
                  className="w-full h-7 appearance-none rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-2 pr-6 text-xs outline-none cursor-pointer"
                >
                  <option value="">选择终点…</option>
                  {props.allNoteNodes.map((n) => (
                    <option key={n.id} value={n.rel_path ?? ''}>
                      {n.title} ({n.rel_path})
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} className="pointer-events-none absolute right-2 text-[var(--text-muted)]" />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={props.pathDirected}
                  onChange={props.onTogglePathDirected}
                />
                <span>严格沿引用方向</span>
              </label>
              <button
                type="button"
                onClick={props.onRunPathSearch}
                className="px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--text-inverse)] font-medium cursor-pointer"
              >
                查找路径
              </button>
            </div>

            {props.paths.length === 0 ? (
              <div className="rounded-md border border-dashed border-[var(--border-subtle)] p-3 text-center text-[var(--text-muted)]">
                选择两篇笔记后查找它们之间的最短关联链
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                {props.paths.map((path, idx) => (
                  <div
                    key={idx}
                    onClick={() => props.onSelectPathIdx(idx)}
                    className={`rounded-lg border p-2.5 space-y-2 cursor-pointer transition-colors ${
                      props.activePathIdx === idx
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--text-primary)]">
                        路径 {idx + 1} · {path.hops.length} 跳
                      </span>
                      <span className="font-mono text-[var(--text-muted)]">{path.score}</span>
                    </div>
                    <div className="space-y-1.5">
                      {path.hops.map((hop, hi) => (
                        <div key={hi} className="rounded bg-[var(--bg-canvas)]/70 p-1.5 space-y-0.5">
                          <div className="flex items-center gap-1 flex-wrap text-[11px] font-medium text-[var(--text-primary)]">
                            <span>{hop.from_title}</span>
                            {hop.reversed ? (
                              <ArrowLeft size={10} className="text-[var(--warning)]" />
                            ) : (
                              <ArrowRight size={10} className="text-[var(--accent)]" />
                            )}
                            <span>{hop.to_title}</span>
                            {hop.label && (
                              <span className="px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px]">
                                {hop.label}
                              </span>
                            )}
                            {hop.reversed && (
                              <span className="text-[9.5px] text-[var(--text-muted)] whitespace-nowrap">（反向引用）</span>
                            )}
                          </div>
                          {hop.contexts[0] && (
                            <div className="text-[10.5px] text-[var(--text-muted)] line-clamp-2">
                              {renderSnippet(hop.contexts[0].context)}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Health Radar + Recursive Knowledge Evolution */}
        {showHealth && props.health && (
          <div className="space-y-2.5">
            {props.health.health_score !== undefined && (
              <div
                data-testid="graph-health-score-card"
                className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)]/50 p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-primary)]">
                    <Sparkles size={12} className="text-[var(--accent)]" />
                    <span>知识库健康分</span>
                  </div>
                  <span className="font-mono text-base font-bold text-[var(--accent)]">
                    {props.health.health_score}
                    <span className="text-[10.5px] font-normal text-[var(--text-muted)]"> / 100</span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
                  {[
                    ['连通度', props.health.connectivity_score ?? 0],
                    ['内聚度', props.health.cohesion_score ?? 0],
                    ['完整度', props.health.ghost_score ?? 0],
                    ['元数据', props.health.metadata_score ?? 0],
                  ].map(([lbl, val]) => (
                    <div key={String(lbl)} className="space-y-0.5">
                      <div className="flex justify-between text-[var(--text-muted)]">
                        <span>{lbl}</span>
                        <span className="font-mono">{val}</span>
                      </div>
                      <div className="h-1 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--accent)]"
                          style={{ width: `${Math.min(100, Number(val))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {props.health.recommended_actions && props.health.recommended_actions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                  智能进化建议（应用后实时重评）
                </div>
                {props.health.recommended_actions.slice(0, 4).map((act, i) => (
                  <div
                    key={`${act.action_kind}-${act.target_title}-${i}`}
                    data-testid="evolution-action-card"
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1"
                  >
                    <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                      {act.reason}
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <span className="text-[10px] font-mono text-[var(--success)]">
                        预计 +{act.estimated_gain} 分
                      </span>
                      <button
                        type="button"
                        onClick={() => props.onApplyEvolutionAction?.(act)}
                        className="px-2 py-0.5 rounded bg-[var(--accent)] text-[var(--text-inverse)] text-[10.5px] font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
                      >
                        {act.action_kind === 'link_semantic'
                          ? '一键建链'
                          : act.action_kind === 'create_ghost'
                            ? '创建词条'
                            : '前往补充'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-sm font-semibold text-[var(--text-primary)]">{props.health.ghosts.length}</div>
                <div className="text-[10px] text-[var(--text-muted)]">缺口概念</div>
              </div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-sm font-semibold text-[var(--text-primary)]">{props.health.orphans.length}</div>
                <div className="text-[10px] text-[var(--text-muted)]">孤岛笔记</div>
              </div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-sm font-semibold text-[var(--text-primary)]">{props.health.dead_ends.length}</div>
                <div className="text-[10px] text-[var(--text-muted)]">死胡同枢纽</div>
              </div>
            </div>

            <div className="flex border-b border-[var(--border-subtle)] gap-1 text-[11px]">
              {(
                [
                  ['ghosts', '缺口'],
                  ['orphans', '孤岛'],
                  ['deadends', '死胡同'],
                  ['ambiguous', '同名'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setHealthTab(id)}
                  className={`px-2 py-1 border-b-2 cursor-pointer ${
                    healthTab === id
                      ? 'border-[var(--accent)] text-[var(--text-primary)] font-medium'
                      : 'border-transparent text-[var(--text-muted)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {healthTab === 'ghosts' && (
              <div className="space-y-1.5">
                {props.health.ghosts.length === 0 ? (
                  <div className="text-[var(--text-muted)] py-4 text-center">没有未创建的概念缺口</div>
                ) : (
                  props.health.ghosts.map((g) => (
                    <div
                      key={g.target_key}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text-primary)] truncate">
                          {g.display_name}
                        </span>
                        <span className="text-[10px] text-[var(--warning)] shrink-0">
                          被引用 {g.mention_count} 次
                        </span>
                      </div>
                      {g.sources[0] && (
                        <div className="text-[10.5px] text-[var(--text-muted)] line-clamp-2">
                          {g.sources[0].src_title}：{renderSnippet(g.sources[0].context)}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => props.onCreateGhostNote(g.display_name)}
                        className="inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded bg-[var(--accent)]/90 text-[var(--text-inverse)] text-[10.5px] font-medium hover:bg-[var(--accent)] cursor-pointer"
                      >
                        <FilePlus2 size={11} />
                        <span>一键创建笔记</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {healthTab === 'orphans' && (
              <div className="space-y-1.5">
                {props.health.orphans.length === 0 ? (
                  <div className="text-[var(--text-muted)] py-4 text-center">没有孤岛笔记</div>
                ) : (
                  props.health.orphans.map((o) => (
                    <button
                      key={o.rel_path}
                      type="button"
                      onClick={() => props.onOpenNote(o.rel_path)}
                      className="w-full text-left rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-border)] cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--text-primary)] truncate">{o.title}</span>
                        <span className="text-[10px] text-[var(--text-muted)] shrink-0">{o.body_chars} 字</span>
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)] line-clamp-2 mt-0.5">
                        {o.excerpt || o.rel_path}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {healthTab === 'deadends' && (
              <div className="space-y-1.5">
                {props.health.dead_ends.length === 0 ? (
                  <div className="text-[var(--text-muted)] py-4 text-center">没有死胡同枢纽</div>
                ) : (
                  props.health.dead_ends.map((d) => (
                    <button
                      key={d.rel_path}
                      type="button"
                      onClick={() => props.onOpenNote(d.rel_path)}
                      className="w-full text-left rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-border)] cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--text-primary)] truncate">{d.title}</span>
                        <span className="text-[10px] text-[var(--text-muted)]">入 {d.in_degree} / 出 {d.out_degree}</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}

            {healthTab === 'ambiguous' && (
              <div className="space-y-1.5">
                {props.health.ambiguous.length === 0 ? (
                  <div className="text-[var(--text-muted)] py-4 text-center">无同名歧义文件</div>
                ) : (
                  props.health.ambiguous.map((a) => (
                    <div
                      key={a.key}
                      className="rounded-md border border-[var(--warning)]/35 bg-[var(--warning-soft)] p-2 space-y-1"
                    >
                      <div className="font-medium text-[var(--warning)]">同名：{a.key}</div>
                      {a.rel_paths.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => props.onOpenNote(p)}
                          className="block w-full text-left text-[10.5px] font-mono text-[var(--text-primary)] hover:text-[var(--accent)] truncate cursor-pointer"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Selected Edge Context */}
        {showEdge && props.selectedEdge && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                {props.selectedEdge.kind}
              </span>
              {props.selectedEdge.label && (
                <span className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium">
                  {props.selectedEdge.label}
                </span>
              )}
              <span className="text-[var(--text-muted)]">引用 {props.selectedEdge.weight} 次</span>
            </div>

            {props.selectedEdge.contexts.length === 0 ? (
              <div className="text-[var(--text-muted)]">无正文引句（标签/结构关系）</div>
            ) : (
              props.selectedEdge.contexts.map((ctx, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => props.onOpenNote(ctx.src_rel_path)}
                  className="w-full text-left rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 hover:border-[var(--accent-border)] cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-[var(--text-primary)] truncate">{ctx.src_title}</span>
                    <ExternalLink size={10} className="text-[var(--text-muted)] shrink-0" />
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {renderSnippet(ctx.context)}
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {/* Selected Node Details & Suggestions */}
        {showNode && props.selectedNode && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[10.5px] text-[var(--text-secondary)]">
                {props.selectedNode.kind === 'ghost'
                  ? '未创建概念'
                  : props.selectedNode.kind === 'tag'
                    ? '标签节点'
                    : props.selectedNode.maturity || '笔记'}
              </span>
              {props.selectedNode.is_hub && (
                <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[10.5px] text-[var(--accent)] font-medium">
                  核心支柱
                </span>
              )}
              {props.selectedNode.is_orphan && (
                <span className="px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[10.5px] text-[var(--warning)]">
                  孤岛
                </span>
              )}
            </div>

            {props.selectedNode.excerpt && (
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                {props.selectedNode.excerpt}
              </p>
            )}

            <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-xs font-semibold">{props.selectedNode.in_degree}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">入度</div>
              </div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-xs font-semibold">{props.selectedNode.out_degree}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">出度</div>
              </div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5">
                <div className="text-xs font-semibold">{props.selectedNode.pagerank.toFixed(2)}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">PR权重</div>
              </div>
            </div>

            {props.selectedNode.kind === 'ghost' ? (
              <button
                type="button"
                onClick={() => props.onCreateGhostNote(props.selectedNode!.title)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md bg-[var(--accent)] text-[var(--text-inverse)] font-medium cursor-pointer"
              >
                <FilePlus2 size={13} />
                <span>创建「{props.selectedNode.title}」笔记</span>
              </button>
            ) : props.selectedNode.rel_path ? (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => props.onOpenNote(props.selectedNode!.rel_path!)}
                  className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-md bg-[var(--accent)] text-[var(--text-inverse)] font-medium cursor-pointer"
                >
                  <ExternalLink size={12} />
                  <span>打开笔记</span>
                </button>
                <button
                  type="button"
                  onClick={() => props.onOpenLocalCenter(props.selectedNode!.rel_path!)}
                  className="px-2 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  title="设为寻径起点"
                >
                  <Route size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => props.onExcludeHub(props.selectedNode!.rel_path!)}
                  className="px-2 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  title="临时隐藏该枢纽避免挤占视图"
                >
                  <EyeOff size={12} />
                </button>
              </div>
            ) : null}

            {/* Suggestions & Unlinked Mentions */}
            {props.selectedNode.kind === 'note' && props.selectedNode.rel_path && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-1 text-[11px] font-semibold text-[var(--text-primary)]">
                  <Sparkles size={12} className="text-[var(--accent)]" />
                  <span>潜在关联与未链接提及</span>
                </div>
                {props.loadingSuggestions ? (
                  <div className="text-[11px] text-[var(--text-muted)]">分析中…</div>
                ) : (
                  <>
                    {(props.suggestions?.similar ?? []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">结构相似但尚未建链</div>
                        {props.suggestions!.similar.map((s) => (
                          <div
                            key={s.rel_path}
                            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => props.onOpenNote(s.rel_path)}
                                className="font-medium text-[var(--text-primary)] hover:text-[var(--accent)] truncate cursor-pointer"
                              >
                                {s.title}
                              </button>
                              <span className="text-[10px] font-mono text-[var(--accent)] shrink-0">
                                {s.score.toFixed(1)}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[var(--text-muted)]">{s.reason}</div>
                            <button
                              type="button"
                              onClick={() => props.onInsertLink(props.selectedNode!.rel_path!, s.rel_path)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] cursor-pointer"
                            >
                              <Link2 size={10} />
                              <span>建立 [[双链]]</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {(props.suggestions?.unlinked_mentions ?? []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">其他笔记提到过它（未建链）</div>
                        {props.suggestions!.unlinked_mentions.map((m, idx) => (
                          <div
                            key={`${m.src_rel_path}-${idx}`}
                            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 space-y-1"
                          >
                            <div className="font-medium text-[var(--text-primary)] truncate">{m.src_title}</div>
                            <div className="text-[10.5px] text-[var(--text-muted)] line-clamp-2">{m.context}</div>
                            <button
                              type="button"
                              onClick={() =>
                                props.onInsertLink(
                                  m.src_rel_path,
                                  m.target_rel_path,
                                  m.span,
                                  m.matched_text,
                                )
                              }
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success)] text-[10.5px] cursor-pointer"
                            >
                              <Link2 size={10} />
                              <span>原位转为 [[{m.matched_text}]]</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {(props.suggestions?.similar.length ?? 0) === 0 &&
                      (props.suggestions?.unlinked_mentions.length ?? 0) === 0 && (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          暂无新的潜在关联建议
                        </div>
                      )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
