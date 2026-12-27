mod health;
mod metrics;
mod paths;
mod semantic;
mod suggest;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::time::Instant;

use core_index::{IndexStore, RawGraphLink, RawGraphNote, RawGraphRelation};
use core_model::{
    CoreResult, EdgeContextRef, GraphEdgeDto, GraphEdgeKind, GraphHealthReport, GraphNodeDto,
    GraphNodeKind, GraphPathResult, GraphPayload, GraphScope, GraphStatsDto,
    GraphSuggestionsBundle,
};
use core_query::execute_database_view;

/// Immutable in-memory snapshot of indexed graph tables keyed by `IndexStore::generation()`.
pub struct GraphSnapshot {
    pub generation: u64,
    pub notes: Vec<RawGraphNote>,
    pub links: Vec<RawGraphLink>,
    pub relations: Vec<RawGraphRelation>,
}

impl GraphSnapshot {
    pub fn load(store: &IndexStore) -> CoreResult<Self> {
        Ok(Self {
            generation: store.generation(),
            notes: store.load_graph_notes()?,
            links: store.load_graph_links()?,
            relations: store.load_graph_relations()?,
        })
    }
}

pub fn build_graph(store: &IndexStore, scope: &GraphScope) -> CoreResult<GraphPayload> {
    let snap = GraphSnapshot::load(store)?;
    build_graph_from_snapshot(store, &snap, scope)
}

pub fn build_graph_from_snapshot(
    store: &IndexStore,
    snapshot: &GraphSnapshot,
    scope: &GraphScope,
) -> CoreResult<GraphPayload> {
    let started = Instant::now();
    let allowed_note_ids = resolve_scope_note_ids(store, &snapshot.notes, scope)?;
    Ok(assemble_graph(
        &snapshot.notes,
        &snapshot.links,
        &snapshot.relations,
        scope,
        &allowed_note_ids,
        started,
    ))
}

pub fn build_local_graph(
    store: &IndexStore,
    center_rel: &str,
    hops: u8,
    direction: &str,
    edge_kinds: &[GraphEdgeKind],
) -> CoreResult<GraphPayload> {
    let snap = GraphSnapshot::load(store)?;
    Ok(build_local_graph_from_snapshot(
        &snap, center_rel, hops, direction, edge_kinds,
    ))
}

pub fn build_local_graph_from_snapshot(
    snapshot: &GraphSnapshot,
    center_rel: &str,
    hops: u8,
    direction: &str,
    edge_kinds: &[GraphEdgeKind],
) -> GraphPayload {
    let started = Instant::now();
    let notes = &snapshot.notes;
    let links = &snapshot.links;
    let relations = &snapshot.relations;

    let Some(center) = notes.iter().find(|n| n.rel_path == center_rel) else {
        return empty_payload(started);
    };

    let kinds = if edge_kinds.is_empty() {
        vec![
            GraphEdgeKind::Wikilink,
            GraphEdgeKind::Embed,
            GraphEdgeKind::Relation,
            GraphEdgeKind::Unresolved,
        ]
    } else {
        edge_kinds.to_vec()
    };

    let allow_in = direction != "out";
    let allow_out = direction != "in";
    let allow_links = kinds.contains(&GraphEdgeKind::Wikilink);
    let allow_embeds = kinds.contains(&GraphEdgeKind::Embed);
    let allow_rels = kinds.contains(&GraphEdgeKind::Relation);

    let mut adj: HashMap<i64, Vec<i64>> = HashMap::new();
    for l in links {
        let Some(dst) = l.dst_note_id else {
            continue;
        };
        if dst == l.src_note_id {
            continue;
        }
        let kind_ok = if l.is_embed {
            allow_embeds
        } else if l.relation_key.is_some() {
            allow_rels
        } else {
            allow_links
        };
        if !kind_ok {
            continue;
        }
        if allow_out {
            adj.entry(l.src_note_id).or_default().push(dst);
        }
        if allow_in {
            adj.entry(dst).or_default().push(l.src_note_id);
        }
    }
    if allow_rels {
        for r in relations {
            if let Some(dst) = r.dst_note_id
                && dst != r.src_note_id
            {
                if allow_out {
                    adj.entry(r.src_note_id).or_default().push(dst);
                }
                if allow_in {
                    adj.entry(dst).or_default().push(r.src_note_id);
                }
            }
        }
    }

    let max_hops = hops.clamp(1, 3);
    let mut visited: HashSet<i64> = HashSet::new();
    let mut q: VecDeque<(i64, u8)> = VecDeque::new();
    visited.insert(center.id);
    q.push_back((center.id, 0));
    while let Some((cur, d)) = q.pop_front() {
        if d >= max_hops {
            continue;
        }
        if let Some(nbrs) = adj.get(&cur) {
            for &nxt in nbrs {
                if visited.insert(nxt) {
                    q.push_back((nxt, d + 1));
                }
            }
        }
    }

    let local_scope = GraphScope {
        include_ghosts: kinds.contains(&GraphEdgeKind::Unresolved),
        include_tags: kinds.contains(&GraphEdgeKind::Tag),
        edge_kinds: kinds,
        ..GraphScope::default()
    };

    assemble_graph(notes, links, relations, &local_scope, &visited, started)
}

pub fn find_paths(
    store: &IndexStore,
    from_rel: &str,
    to_rel: &str,
    directed: bool,
    max_depth: usize,
    k: usize,
) -> CoreResult<Vec<GraphPathResult>> {
    let snap = GraphSnapshot::load(store)?;
    Ok(find_paths_from_snapshot(
        &snap, from_rel, to_rel, directed, max_depth, k,
    ))
}

pub fn find_paths_from_snapshot(
    snapshot: &GraphSnapshot,
    from_rel: &str,
    to_rel: &str,
    directed: bool,
    max_depth: usize,
    k: usize,
) -> Vec<GraphPathResult> {
    let scope = GraphScope {
        include_ghosts: false,
        include_tags: false,
        edge_kinds: vec![
            GraphEdgeKind::Wikilink,
            GraphEdgeKind::Embed,
            GraphEdgeKind::Relation,
        ],
        ..GraphScope::default()
    };
    let all_ids: HashSet<i64> = snapshot.notes.iter().map(|n| n.id).collect();
    let payload = assemble_graph(
        &snapshot.notes,
        &snapshot.links,
        &snapshot.relations,
        &scope,
        &all_ids,
        Instant::now(),
    );
    let from_id = payload
        .nodes
        .iter()
        .find(|n| n.rel_path.as_deref() == Some(from_rel))
        .map(|n| n.id.clone());
    let to_id = payload
        .nodes
        .iter()
        .find(|n| n.rel_path.as_deref() == Some(to_rel))
        .map(|n| n.id.clone());
    let (Some(fid), Some(tid)) = (from_id, to_id) else {
        return Vec::new();
    };
    paths::find_top_paths(
        &payload.nodes,
        &payload.edges,
        &fid,
        &tid,
        directed,
        max_depth,
        k,
    )
}

pub fn suggest_for_note(
    store: &IndexStore,
    rel_path: &str,
    limit: usize,
) -> CoreResult<GraphSuggestionsBundle> {
    let snap = GraphSnapshot::load(store)?;
    Ok(suggest_for_note_from_snapshot(&snap, rel_path, limit))
}

pub fn suggest_for_note_from_snapshot(
    snapshot: &GraphSnapshot,
    rel_path: &str,
    limit: usize,
) -> GraphSuggestionsBundle {
    suggest::compute_suggestions(
        &snapshot.notes,
        &snapshot.links,
        &snapshot.relations,
        rel_path,
        limit,
    )
}

pub fn compute_health_report(store: &IndexStore) -> CoreResult<GraphHealthReport> {
    let snap = GraphSnapshot::load(store)?;
    Ok(compute_health_report_from_snapshot(&snap))
}

pub fn compute_health_report_from_snapshot(snapshot: &GraphSnapshot) -> GraphHealthReport {
    health::compute_health(&snapshot.notes, &snapshot.links, &snapshot.relations)
}

fn resolve_scope_note_ids(
    store: &IndexStore,
    notes: &[RawGraphNote],
    scope: &GraphScope,
) -> CoreResult<HashSet<i64>> {
    let mut allowed: HashSet<i64> = if let Some(ref db_rel) = scope.db_rel_path
        && !db_rel.trim().is_empty()
    {
        let dbs = store.list_databases()?;
        if let Some((_, spec)) = dbs.into_iter().find(|(r, _)| r == db_rel) {
            let view = execute_database_view(store, db_rel, &spec, None)?;
            view.rows.into_iter().map(|r| r.note_id).collect()
        } else {
            HashSet::new()
        }
    } else {
        notes.iter().map(|n| n.id).collect()
    };

    let excluded_hubs: HashSet<String> = scope
        .excluded_hubs
        .iter()
        .map(|s| s.trim().to_lowercase())
        .collect();
    let folder_filter = scope
        .folder
        .as_deref()
        .map(|f| f.trim().trim_matches('/').replace('\\', "/").to_lowercase())
        .filter(|f| !f.is_empty());
    let req_tags: Vec<String> = scope
        .tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();

    allowed.retain(|id| {
        let Some(n) = notes.iter().find(|x| x.id == *id) else {
            return false;
        };
        let rel_lower = n.rel_path.to_lowercase();
        if excluded_hubs.contains(&rel_lower) {
            return false;
        }
        if scope
            .exclude_paths
            .iter()
            .any(|ex| rel_lower.starts_with(&ex.trim().to_lowercase()))
        {
            return false;
        }
        if let Some(ref fld) = folder_filter {
            let parent = n
                .rel_path
                .rsplit_once('/')
                .map_or("", |(p, _)| p)
                .to_lowercase();
            if scope.include_subfolders {
                if parent != *fld && !parent.starts_with(&format!("{fld}/")) {
                    return false;
                }
            } else if parent != *fld {
                return false;
            }
        }
        req_tags.is_empty()
            || req_tags.iter().any(|rt| {
                n.tags
                    .iter()
                    .any(|nt| nt == rt || nt.starts_with(&format!("{rt}/")))
            })
    });

    Ok(allowed)
}

fn assemble_graph(
    notes: &[RawGraphNote],
    links: &[RawGraphLink],
    relations: &[RawGraphRelation],
    scope: &GraphScope,
    allowed_note_ids: &HashSet<i64>,
    started: Instant,
) -> GraphPayload {
    let note_by_id: HashMap<i64, &RawGraphNote> = notes.iter().map(|n| (n.id, n)).collect();
    let allow_kinds: HashSet<GraphEdgeKind> = scope.edge_kinds.iter().copied().collect();
    let rel_key_filter: HashSet<String> = scope
        .relation_keys
        .iter()
        .map(|k| k.trim().to_lowercase())
        .filter(|k| !k.is_empty())
        .collect();

    let mut available_rel_keys: BTreeSet<String> = BTreeSet::new();
    for l in links {
        if let Some(ref k) = l.relation_key {
            available_rel_keys.insert(k.clone());
        }
    }
    for r in relations {
        available_rel_keys.insert(r.key.clone());
    }

    type EdgeAggKey = (String, String, GraphEdgeKind, Option<String>);
    let mut edge_agg: BTreeMap<EdgeAggKey, (usize, Vec<EdgeContextRef>)> = BTreeMap::new();
    let mut ghost_titles: HashMap<String, String> = HashMap::new();
    let mut tag_nodes: BTreeSet<String> = BTreeSet::new();

    for l in links {
        if !allowed_note_ids.contains(&l.src_note_id) {
            continue;
        }
        let Some(src_note) = note_by_id.get(&l.src_note_id) else {
            continue;
        };
        let src_id = format!("note:{}", src_note.id);

        if let Some(dst_nid) = l.dst_note_id {
            if dst_nid == l.src_note_id || !allowed_note_ids.contains(&dst_nid) {
                continue;
            }
            let kind = if l.is_embed {
                GraphEdgeKind::Embed
            } else if l.relation_key.is_some() {
                GraphEdgeKind::Relation
            } else {
                GraphEdgeKind::Wikilink
            };
            if !allow_kinds.contains(&kind) {
                continue;
            }
            if kind == GraphEdgeKind::Relation
                && !rel_key_filter.is_empty()
                && !l
                    .relation_key
                    .as_deref()
                    .is_some_and(|k| rel_key_filter.contains(&k.to_lowercase()))
            {
                continue;
            }
            let dst_id = format!("note:{dst_nid}");
            let label = if kind == GraphEdgeKind::Relation {
                l.relation_key.clone()
            } else {
                None
            };
            let entry = edge_agg
                .entry((src_id, dst_id, kind, label.clone()))
                .or_insert((0, Vec::new()));
            entry.0 += 1;
            if entry.1.len() < 5 {
                entry.1.push(EdgeContextRef {
                    src_rel_path: src_note.rel_path.clone(),
                    src_title: src_note.title.clone(),
                    raw_target: l.raw_target.clone(),
                    heading: l.heading.clone(),
                    block_anchor: l.block_anchor.clone(),
                    byte_start: l.byte_start,
                    context: l.context.clone(),
                    kind,
                    relation_key: label,
                });
            }
        } else if scope.include_ghosts
            && !l.is_embed
            && allow_kinds.contains(&GraphEdgeKind::Unresolved)
            && !l.target_key.is_empty()
        {
            let ghost_id = format!("ghost:{}", l.target_key);
            ghost_titles
                .entry(ghost_id.clone())
                .or_insert_with(|| l.raw_target.clone());
            let label = l.relation_key.clone();
            let entry = edge_agg
                .entry((src_id, ghost_id, GraphEdgeKind::Unresolved, label.clone()))
                .or_insert((0, Vec::new()));
            entry.0 += 1;
            if entry.1.len() < 5 {
                entry.1.push(EdgeContextRef {
                    src_rel_path: src_note.rel_path.clone(),
                    src_title: src_note.title.clone(),
                    raw_target: l.raw_target.clone(),
                    heading: l.heading.clone(),
                    block_anchor: l.block_anchor.clone(),
                    byte_start: l.byte_start,
                    context: l.context.clone(),
                    kind: GraphEdgeKind::Unresolved,
                    relation_key: label,
                });
            }
        }
    }

    if allow_kinds.contains(&GraphEdgeKind::Relation) {
        for r in relations {
            if !allowed_note_ids.contains(&r.src_note_id) {
                continue;
            }
            if !rel_key_filter.is_empty() && !rel_key_filter.contains(&r.key.to_lowercase()) {
                continue;
            }
            let Some(src_note) = note_by_id.get(&r.src_note_id) else {
                continue;
            };
            let Some(dst_nid) = r.dst_note_id else {
                continue;
            };
            if dst_nid == r.src_note_id || !allowed_note_ids.contains(&dst_nid) {
                continue;
            }
            let src_id = format!("note:{}", src_note.id);
            let dst_id = format!("note:{dst_nid}");
            let entry = edge_agg
                .entry((src_id, dst_id, GraphEdgeKind::Relation, Some(r.key.clone())))
                .or_insert((0, Vec::new()));
            entry.0 += 1;
            if entry.1.len() < 5 {
                entry.1.push(EdgeContextRef {
                    src_rel_path: src_note.rel_path.clone(),
                    src_title: src_note.title.clone(),
                    raw_target: r.raw_value.clone(),
                    heading: None,
                    block_anchor: None,
                    byte_start: 0,
                    context: format!("{}: {}", r.key, r.raw_value),
                    kind: GraphEdgeKind::Relation,
                    relation_key: Some(r.key.clone()),
                });
            }
        }
    }

    // Optional virtual tag nodes (ignore overly generic tags appearing on >40% of notes when N >= 6).
    if scope.include_tags && allow_kinds.contains(&GraphEdgeKind::Tag) {
        let mut tag_df: HashMap<&str, usize> = HashMap::new();
        for &id in allowed_note_ids {
            if let Some(n) = note_by_id.get(&id) {
                for t in &n.tags {
                    *tag_df.entry(t.as_str()).or_insert(0) += 1;
                }
            }
        }
        let max_df = if allowed_note_ids.len() >= 6 {
            (allowed_note_ids.len() * 2) / 5
        } else {
            usize::MAX
        };
        for &id in allowed_note_ids {
            if let Some(n) = note_by_id.get(&id) {
                let src_id = format!("note:{}", n.id);
                for t in &n.tags {
                    if *tag_df.get(t.as_str()).unwrap_or(&0) > max_df {
                        continue;
                    }
                    let tag_id = format!("tag:{t}");
                    tag_nodes.insert(t.clone());
                    let entry = edge_agg
                        .entry((src_id.clone(), tag_id, GraphEdgeKind::Tag, None))
                        .or_insert((0, Vec::new()));
                    entry.0 += 1;
                }
            }
        }
    }

    if allow_kinds.contains(&GraphEdgeKind::Semantic) {
        let mut existing_pairs: HashSet<(i64, i64)> = HashSet::new();
        for l in links {
            if let Some(dst) = l.dst_note_id
                && dst != l.src_note_id
            {
                let pair = if l.src_note_id < dst {
                    (l.src_note_id, dst)
                } else {
                    (dst, l.src_note_id)
                };
                existing_pairs.insert(pair);
            }
        }
        for r in relations {
            if let Some(dst) = r.dst_note_id
                && dst != r.src_note_id
            {
                let pair = if r.src_note_id < dst {
                    (r.src_note_id, dst)
                } else {
                    (dst, r.src_note_id)
                };
                existing_pairs.insert(pair);
            }
        }
        let sem_idx = semantic::SemanticIndex::build(notes);
        for (a_id, b_id, sim, terms) in
            sem_idx.implicit_edges(allowed_note_ids, &existing_pairs, 0.18, 2)
        {
            let lbl = if terms.is_empty() {
                format!("{:.0}%", sim * 100.0)
            } else {
                format!(
                    "{:.0}% · {}",
                    sim * 100.0,
                    terms.into_iter().take(2).collect::<Vec<_>>().join("/")
                )
            };
            edge_agg
                .entry((
                    format!("note:{a_id}"),
                    format!("note:{b_id}"),
                    GraphEdgeKind::Semantic,
                    Some(lbl),
                ))
                .or_insert((1, Vec::new()));
        }
    }

    let mut nodes: Vec<GraphNodeDto> = Vec::new();
    for n in notes {
        if !allowed_note_ids.contains(&n.id) {
            continue;
        }
        nodes.push(GraphNodeDto {
            id: format!("note:{}", n.id),
            kind: GraphNodeKind::Note,
            rel_path: Some(n.rel_path.clone()),
            title: n.title.clone(),
            tags: n.tags.clone(),
            folder: n.rel_path.rsplit_once('/').map(|(p, _)| p.to_string()),
            in_degree: 0,
            out_degree: 0,
            embed_count: 0,
            pagerank: 0.0,
            betweenness: 0.0,
            quality_score: metrics::maturity_multiplier(n.maturity.as_deref(), n.importance),
            cluster_id: 0,
            is_orphan: false,
            is_hub: false,
            maturity: n.maturity.clone(),
            excerpt: safe_excerpt(&n.body, 140),
            mtime_ms: n.mtime_ms,
        });
    }
    for (gid, title) in ghost_titles {
        nodes.push(GraphNodeDto {
            id: gid,
            kind: GraphNodeKind::Ghost,
            rel_path: None,
            title,
            tags: Vec::new(),
            folder: None,
            in_degree: 0,
            out_degree: 0,
            embed_count: 0,
            pagerank: 0.0,
            betweenness: 0.0,
            quality_score: 0.5,
            cluster_id: 0,
            is_orphan: false,
            is_hub: false,
            maturity: None,
            excerpt: String::new(),
            mtime_ms: 0,
        });
    }
    for t in tag_nodes {
        nodes.push(GraphNodeDto {
            id: format!("tag:{t}"),
            kind: GraphNodeKind::Tag,
            rel_path: None,
            title: format!("#{t}"),
            tags: vec![t],
            folder: None,
            in_degree: 0,
            out_degree: 0,
            embed_count: 0,
            pagerank: 0.0,
            betweenness: 0.0,
            quality_score: 0.5,
            cluster_id: 0,
            is_orphan: false,
            is_hub: false,
            maturity: None,
            excerpt: String::new(),
            mtime_ms: 0,
        });
    }

    let mut edges: Vec<GraphEdgeDto> = edge_agg
        .into_iter()
        .enumerate()
        .map(
            |(i, ((source, target, kind, label), (weight, contexts)))| GraphEdgeDto {
                id: format!("e:{i}:{source}:{target}"),
                source,
                target,
                kind,
                label,
                weight,
                contexts,
            },
        )
        .collect();

    recompute_degrees(&mut nodes, &edges);

    // Optional orphan / min-degree filtering (prune dangling edges and orphan ghosts too).
    if scope.hide_orphans || scope.min_degree > 0 {
        let min_d = scope.min_degree.max(usize::from(scope.hide_orphans));
        let keep_ids: HashSet<String> = nodes
            .iter()
            .filter(|n| {
                if n.kind == GraphNodeKind::Note {
                    n.in_degree + n.out_degree >= min_d
                } else {
                    n.in_degree >= 1
                }
            })
            .map(|n| n.id.clone())
            .collect();
        edges.retain(|e| keep_ids.contains(&e.source) && keep_ids.contains(&e.target));
        nodes.retain(|n| keep_ids.contains(&n.id));
        // Second-pass prune for any ghost/tag whose only incident note got dropped.
        recompute_degrees(&mut nodes, &edges);
        nodes.retain(|n| n.kind == GraphNodeKind::Note || n.in_degree + n.out_degree > 0);
        let final_ids: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
        edges.retain(|e| {
            final_ids.contains(e.source.as_str()) && final_ids.contains(e.target.as_str())
        });
    }

    let pr = metrics::compute_pagerank(&nodes, &edges);
    let bc = metrics::compute_betweenness(&nodes, &edges);
    for (i, node) in nodes.iter_mut().enumerate() {
        node.pagerank = pr[i];
        node.betweenness = bc[i];
        node.is_hub =
            node.kind == GraphNodeKind::Note && (node.in_degree >= 3 || node.pagerank >= 1.8);
    }

    let (cluster_ids, clusters) = metrics::detect_clusters(&nodes, &edges);
    for (i, cid) in cluster_ids.into_iter().enumerate() {
        nodes[i].cluster_id = cid;
    }

    let note_count = nodes
        .iter()
        .filter(|n| n.kind == GraphNodeKind::Note)
        .count();
    let ghost_count = nodes
        .iter()
        .filter(|n| n.kind == GraphNodeKind::Ghost)
        .count();
    let tag_count = nodes
        .iter()
        .filter(|n| n.kind == GraphNodeKind::Tag)
        .count();
    let orphan_count = nodes.iter().filter(|n| n.is_orphan).count();
    let component_count = metrics::count_connected_components(&nodes, &edges);

    GraphPayload {
        stats: GraphStatsDto {
            note_count,
            ghost_count,
            tag_count,
            edge_count: edges.len(),
            orphan_count,
            component_count,
            cluster_count: clusters.len(),
            available_relation_keys: available_rel_keys.into_iter().collect(),
            compute_ms: (started.elapsed().as_secs_f64() * 10000.0).round() / 10.0,
        },
        nodes,
        edges,
        clusters,
    }
}

fn recompute_degrees(nodes: &mut [GraphNodeDto], edges: &[GraphEdgeDto]) {
    let mut in_deg = vec![0usize; nodes.len()];
    let mut out_deg = vec![0usize; nodes.len()];
    let mut embed_cnt = vec![0usize; nodes.len()];
    {
        let idx: HashMap<&str, usize> = nodes
            .iter()
            .enumerate()
            .map(|(i, n)| (n.id.as_str(), i))
            .collect();
        for e in edges {
            if let Some(&u) = idx.get(e.source.as_str()) {
                out_deg[u] += 1;
            }
            if let Some(&v) = idx.get(e.target.as_str()) {
                in_deg[v] += 1;
                if e.kind == GraphEdgeKind::Embed {
                    embed_cnt[v] += e.weight;
                }
            }
        }
    }
    for (i, n) in nodes.iter_mut().enumerate() {
        n.in_degree = in_deg[i];
        n.out_degree = out_deg[i];
        n.embed_count = embed_cnt[i];
        n.is_orphan = n.kind == GraphNodeKind::Note && n.in_degree == 0 && n.out_degree == 0;
    }
}

fn empty_payload(started: Instant) -> GraphPayload {
    GraphPayload {
        nodes: Vec::new(),
        edges: Vec::new(),
        clusters: Vec::new(),
        stats: GraphStatsDto {
            note_count: 0,
            ghost_count: 0,
            tag_count: 0,
            edge_count: 0,
            orphan_count: 0,
            component_count: 0,
            cluster_count: 0,
            available_relation_keys: Vec::new(),
            compute_ms: (started.elapsed().as_secs_f64() * 10000.0).round() / 10.0,
        },
    }
}

pub(crate) fn safe_excerpt(body: &str, max_chars: usize) -> String {
    let mut cleaned = String::new();
    let mut in_fm = false;
    let mut in_fence = false;
    for (idx, raw) in body.lines().enumerate() {
        let line = raw.trim();
        if idx == 0 && line == "---" {
            in_fm = true;
            continue;
        }
        if in_fm {
            if line == "---" || line == "..." {
                in_fm = false;
            }
            continue;
        }
        if line.starts_with("```") || line.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || line.is_empty() || line.starts_with(":::") || line.starts_with('#') {
            continue;
        }
        if !cleaned.is_empty() {
            cleaned.push(' ');
        }
        cleaned.push_str(line);
        if cleaned.chars().count() >= max_chars {
            break;
        }
    }
    let mut chars = cleaned.chars();
    let out: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{out}…")
    } else {
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_model::RelPath;
    use core_vault::VaultManager;
    use tempfile::tempdir;

    fn make_vault(
        files: &[(&str, &str)],
    ) -> (
        tempfile::TempDir,
        tempfile::TempDir,
        VaultManager,
        IndexStore,
    ) {
        let root = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();
        for (rel, content) in files {
            let rp = RelPath::parse(rel).unwrap();
            vault.write_text_atomic(&rp, content, None).unwrap();
        }
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();
        (root, cache, vault, store)
    }

    #[test]
    fn semantic_edges_bridge_detection_paths_suggestions_and_health() {
        let (_r, _c, _v, store) = make_vault(&[
            (
                "AI/Transformer.md",
                "---\nmaturity: evergreen\ntags:\n  - ai/arch\n---\n# Transformer\n\n前提:: [[注意力机制]]\n\n![[嵌入图]]\n\n参考 [[未知概念]]。\n",
            ),
            (
                "AI/注意力机制.md",
                "---\ntags:\n  - ai/arch\n---\n# 注意力机制\n\n支撑大模型，详见 [[KV缓存]]。\n",
            ),
            (
                "AI/KV缓存.md",
                "---\ntags:\n  - ai/arch\n---\n# KV缓存\n\n推理优化核心，但未提及另一个主题，文本里写了 Transformer 架构细节。\n",
            ),
            ("AI/嵌入图.md", "# 嵌入图\n\n可视化结构。\n"),
            (
                "Bridge.md",
                "# Bridge\n\n连接 [[Transformer]] 与 [[分布式共识]] 的关键笔记。\n",
            ),
            (
                "Sys/分布式共识.md",
                "---\nparent: \"[[Raft算法]]\"\ntags:\n  - sys/dist\n---\n# 分布式共识\n\n强一致。\n",
            ),
            (
                "Sys/Raft算法.md",
                "---\ntags:\n  - sys/dist\n---\n# Raft算法\n\n与 [[Paxos]] 对比。\n",
            ),
            (
                "Sys/Paxos.md",
                "---\ntags:\n  - sys/dist\n---\n# Paxos\n\n经典算法。\n",
            ),
            (
                "Orphan.md",
                "# 孤岛笔记\n\n这是一篇独立的高质量笔记，没有任何入链或出链，但正文提到 分布式共识。\n",
            ),
            ("dup/同名.md", "# 同名A\n"),
            ("other/同名.md", "# 同名B\n"),
        ]);

        let g = build_graph(&store, &GraphScope::default()).unwrap();
        assert_eq!(g.stats.note_count, 11);
        assert_eq!(g.stats.ghost_count, 1);
        assert!(
            g.stats
                .available_relation_keys
                .contains(&"前提".to_string())
        );
        assert!(
            g.stats
                .available_relation_keys
                .contains(&"parent".to_string())
        );

        // Determinism check: repeated cluster runs yield identical output.
        let g2 = build_graph(&store, &GraphScope::default()).unwrap();
        let c1: Vec<_> = g.nodes.iter().map(|n| (&n.id, n.cluster_id)).collect();
        let c2: Vec<_> = g2.nodes.iter().map(|n| (&n.id, n.cluster_id)).collect();
        assert_eq!(c1, c2);

        // Bridge connects the AI and Sys clusters; Transformer is the AI star-hub + branch point.
        let bridge = g
            .nodes
            .iter()
            .find(|n| n.rel_path.as_deref() == Some("Bridge.md"))
            .unwrap();
        let transformer = g
            .nodes
            .iter()
            .find(|n| n.rel_path.as_deref() == Some("AI/Transformer.md"))
            .unwrap();
        let raft = g
            .nodes
            .iter()
            .find(|n| n.rel_path.as_deref() == Some("Sys/Raft算法.md"))
            .unwrap();
        assert!(bridge.betweenness > 0.2, "bridge bc={}", bridge.betweenness);
        assert!(transformer.betweenness > bridge.betweenness);
        assert!(bridge.betweenness > raft.betweenness);

        // Shortest path connects AI/Transformer.md -> Bridge.md -> Sys/分布式共识.md.
        let paths = find_paths(
            &store,
            "AI/Transformer.md",
            "Sys/分布式共识.md",
            false,
            5,
            3,
        )
        .unwrap();
        assert!(!paths.is_empty());
        assert_eq!(paths[0].hops.len(), 2);
        assert!(paths[0].node_titles.contains(&"Bridge".to_string()));

        // Suggestions & unlinked mentions for AI/KV缓存.md and Sys/分布式共识.md.
        let sug_t = suggest_for_note(&store, "AI/Transformer.md", 5).unwrap();
        assert!(sug_t.similar.iter().any(|s| s.rel_path == "AI/KV缓存.md"));
        assert!(
            sug_t
                .unlinked_mentions
                .iter()
                .any(|m| m.src_rel_path == "AI/KV缓存.md")
        );

        let sug_d = suggest_for_note(&store, "Sys/分布式共识.md", 5).unwrap();
        assert!(
            sug_d
                .unlinked_mentions
                .iter()
                .any(|m| m.src_rel_path == "Orphan.md")
        );

        // Local 1-hop graph around Bridge.md includes exactly Bridge + its immediate neighbors.
        let local = build_local_graph(&store, "Bridge.md", 1, "all", &[]).unwrap();
        let local_paths: BTreeSet<_> = local
            .nodes
            .iter()
            .filter_map(|n| n.rel_path.as_deref())
            .collect();
        assert!(local_paths.contains("Bridge.md"));
        assert!(local_paths.contains("AI/Transformer.md"));
        assert!(local_paths.contains("Sys/分布式共识.md"));
        assert!(!local_paths.contains("Orphan.md"));

        // Health report surfaces orphan, ghost, and ambiguous stem.
        let health = compute_health_report(&store).unwrap();
        assert!(health.orphans.iter().any(|o| o.rel_path == "Orphan.md"));
        assert!(health.ghosts.iter().any(|gh| gh.display_name == "未知概念"));
        assert!(health.ambiguous.iter().any(|a| a.key == "同名"));
    }

    #[test]
    fn unlinked_mentions_handles_unicode_expansion_and_skips_code_math_urls() {
        let (_r, _c, _v, store) = make_vault(&[
            ("目标词.md", "# 目标词\n\n定义。\n"),
            (
                "干扰源.md",
                "---\ntitle: 目标词\n---\n\nİİİİ `目标词` $$目标词$$ [链接](https://example.com/目标词) [[目标词]]\n\n```md\n目标词\n```\n",
            ),
        ]);
        let sug = suggest_for_note(&store, "目标词.md", 10).unwrap();
        assert!(
            sug.unlinked_mentions.is_empty(),
            "{:?}",
            sug.unlinked_mentions
        );

        // Also assert fold_with_orig_offsets never panics on expanding uppercase `İ`.
        let (f, starts, ends) = suggest::fold_with_orig_offsets("İstanbul 目标词");
        assert!(f.contains("目标词"));
        assert_eq!(starts.len(), f.len());
        assert_eq!(ends.len(), f.len());
    }

    #[test]
    fn handles_cycles_and_1000_note_benchmark() {
        let root = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(root.path(), cache.path()).unwrap();
        for i in 0..1000 {
            let next1 = (i + 1) % 1000;
            let next2 = (i * 7 + 13) % 1000;
            let cluster = i / 100;
            let content = format!(
                "---\ntags:\n  - cluster/c{cluster}\n---\n# Note{i:04}\n\n依赖:: [[Note{next1:04}]] 和 [[Note{next2:04}]]\n"
            );
            let rp = RelPath::parse(&format!("c{cluster}/Note{i:04}.md")).unwrap();
            vault.write_text_atomic(&rp, &content, None).unwrap();
        }
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();

        let t0 = Instant::now();
        let g = build_graph(&store, &GraphScope::default()).unwrap();
        let elapsed_ms = t0.elapsed().as_millis();
        assert_eq!(g.stats.note_count, 1000);
        assert!(g.stats.edge_count >= 1900);
        assert!(elapsed_ms < 2500, "1k graph took {elapsed_ms}ms in debug");

        let paths = find_paths(&store, "c0/Note0000.md", "c0/Note0003.md", true, 5, 3).unwrap();
        assert!(!paths.is_empty());
    }

    #[test]
    fn snapshot_cache_matches_uncached_and_invalidates_on_mutation() {
        let (_r, _c, vault, mut store) = make_vault(&[
            ("A.md", "# A\n\n[[B]]\n"),
            ("B.md", "# B\n\n[[C]]\n"),
            ("C.md", "# C\n"),
        ]);
        let snap1 = GraphSnapshot::load(&store).unwrap();
        let gen1 = snap1.generation;
        assert_eq!(
            build_graph_from_snapshot(&store, &snap1, &GraphScope::default())
                .unwrap()
                .stats
                .edge_count,
            build_graph(&store, &GraphScope::default())
                .unwrap()
                .stats
                .edge_count
        );
        assert_eq!(
            compute_health_report_from_snapshot(&snap1).orphans.len(),
            compute_health_report(&store).unwrap().orphans.len()
        );
        assert_eq!(
            find_paths_from_snapshot(&snap1, "A.md", "C.md", true, 5, 3).len(),
            find_paths(&store, "A.md", "C.md", true, 5, 3)
                .unwrap()
                .len()
        );

        let rp = RelPath::parse("D.md").unwrap();
        vault
            .write_text_atomic(&rp, "# D\n\n孤岛笔记\n", None)
            .unwrap();
        store.upsert_single_file(&vault, &rp).unwrap();
        assert_ne!(store.generation(), gen1);
        let snap2 = GraphSnapshot::load(&store).unwrap();
        let health2 = compute_health_report_from_snapshot(&snap2);
        assert!(health2.orphans.iter().any(|o| o.rel_path == "D.md"));
    }

    #[test]
    fn semantic_engine_links_unlinked_cjk_notes_and_scores_health() {
        let (_r, _c, _vault, store) = make_vault(&[
            (
                "A.md",
                "---\ntags:\n  - rust\n---\n# Rust 异步架构\n\n探讨 Rust 异步运行时与缓存调度性能优化策略。\n",
            ),
            (
                "B.md",
                "# 异步缓存优化\n\n深入分析 Rust 异步运行时、缓存失效策略与调度吞吐优化。\n",
            ),
            (
                "C.md",
                "# 番茄炒蛋菜谱\n\n准备新鲜鸡蛋和番茄，热油翻炒加盐出锅。\n",
            ),
        ]);
        let sug = suggest_for_note(&store, "A.md", 5).unwrap();
        assert!(
            sug.similar.iter().any(|s| s.rel_path == "B.md"),
            "expected semantic match B.md, got {:?}",
            sug.similar
        );
        assert!(
            !sug.similar.iter().any(|s| s.rel_path == "C.md"),
            "unrelated recipe C.md should not match: {:?}",
            sug.similar
        );

        let scope = GraphScope {
            edge_kinds: vec![GraphEdgeKind::Wikilink, GraphEdgeKind::Semantic],
            ..GraphScope::default()
        };
        let g = build_graph(&store, &scope).unwrap();
        assert!(
            g.edges.iter().any(|e| e.kind == GraphEdgeKind::Semantic),
            "expected at least one semantic edge"
        );

        let health = compute_health_report(&store).unwrap();
        assert!(health.health_score <= 100);
        assert!(
            health
                .recommended_actions
                .iter()
                .any(|a| a.action_kind == "link_semantic"),
            "expected link_semantic evolution action, got {:?}",
            health.recommended_actions
        );
    }
}
