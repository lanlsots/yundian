use std::collections::{HashMap, HashSet, VecDeque};

use core_model::{GraphClusterDto, GraphEdgeDto, GraphEdgeKind, GraphNodeDto, GraphNodeKind};

pub(crate) fn edge_weight_multiplier(kind: GraphEdgeKind) -> f64 {
    match kind {
        GraphEdgeKind::Embed => 1.8,
        GraphEdgeKind::Relation => 1.6,
        GraphEdgeKind::Wikilink => 1.0,
        GraphEdgeKind::Tag => 0.35,
        GraphEdgeKind::Unresolved => 0.25,
        GraphEdgeKind::Semantic => 0.45,
    }
}

pub(crate) fn maturity_multiplier(maturity: Option<&str>, importance: Option<f64>) -> f64 {
    let base = match maturity.map(|s| s.trim().to_lowercase()).as_deref() {
        Some("evergreen" | "published" | "done" | "已沉淀" | "常青" | "完成") => 1.15,
        Some("growing" | "doing" | "in_progress" | "完善中" | "进行中") => 1.05,
        Some("seed" | "draft" | "todo" | "草稿" | "种子") => 0.9,
        _ => 1.0,
    };
    let imp = match importance {
        Some(v) if v.is_finite() => (1.0 + (v.clamp(0.0, 5.0) - 2.0) * 0.05).clamp(0.85, 1.2),
        _ => 1.0,
    };
    base * imp
}

/// Deterministic weighted PageRank over note nodes only (ghost/tag nodes do not distort authority).
pub(crate) fn compute_pagerank(nodes: &[GraphNodeDto], edges: &[GraphEdgeDto]) -> Vec<f64> {
    let n = nodes.len();
    if n == 0 {
        return Vec::new();
    }
    let idx: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();

    let mut out_adj: Vec<Vec<(usize, f64)>> = vec![Vec::new(); n];
    let mut out_sum = vec![0.0_f64; n];
    for e in edges {
        let Some(&u) = idx.get(e.source.as_str()) else {
            continue;
        };
        let Some(&v) = idx.get(e.target.as_str()) else {
            continue;
        };
        if u == v || nodes[u].kind != GraphNodeKind::Note || nodes[v].kind != GraphNodeKind::Note {
            continue;
        }
        let w = (e.weight.max(1) as f64) * edge_weight_multiplier(e.kind);
        out_adj[u].push((v, w));
        out_sum[u] += w;
    }

    let damping = 0.85_f64;
    let note_count = nodes
        .iter()
        .filter(|x| x.kind == GraphNodeKind::Note)
        .count();
    if note_count == 0 {
        return vec![0.1; n];
    }
    // Simplex invariant: mass begins at 1.0 distributed over Note nodes only (0.0 on ghosts/tags)
    // and stays conserved at 1.0 on every iteration.
    let init = 1.0 / (note_count as f64);
    let mut rank: Vec<f64> = nodes
        .iter()
        .map(|node| {
            if node.kind == GraphNodeKind::Note {
                init
            } else {
                0.0
            }
        })
        .collect();
    let mut next = vec![0.0_f64; n];

    // Teleportation mass slightly favors curated high-maturity notes while staying normalized.
    let prior_raw: Vec<f64> = nodes
        .iter()
        .map(|node| {
            if node.kind == GraphNodeKind::Note {
                node.quality_score.max(0.5)
            } else {
                0.0
            }
        })
        .collect();
    let prior_sum: f64 = prior_raw.iter().sum();
    let prior: Vec<f64> = if prior_sum > 0.0 {
        prior_raw.into_iter().map(|v| v / prior_sum).collect()
    } else {
        rank.clone()
    };

    for _ in 0..40 {
        next.fill(0.0);
        let mut dangling = 0.0_f64;
        for u in 0..n {
            if nodes[u].kind != GraphNodeKind::Note {
                continue;
            }
            if out_sum[u] == 0.0 {
                dangling += rank[u];
                continue;
            }
            let contrib = damping * rank[u] / out_sum[u];
            for &(v, w) in &out_adj[u] {
                next[v] += contrib * w;
            }
        }
        let base_mass = (1.0 - damping) + damping * dangling;
        let mut diff = 0.0_f64;
        for i in 0..n {
            next[i] += base_mass * prior[i];
            diff += (next[i] - rank[i]).abs();
        }
        std::mem::swap(&mut rank, &mut next);
        if diff < 1e-6 {
            break;
        }
    }

    // Rescale so average note rank = 1.0 for intuitive UI comparison.
    let total: f64 = rank
        .iter()
        .enumerate()
        .filter(|(i, _)| nodes[*i].kind == GraphNodeKind::Note)
        .map(|(_, v)| *v)
        .sum();
    if total > 0.0 {
        let scale = (note_count as f64) / total;
        for (i, v) in rank.iter_mut().enumerate() {
            if nodes[i].kind == GraphNodeKind::Note {
                *v = (*v * scale * 1000.0).round() / 1000.0;
            } else {
                *v = 0.1;
            }
        }
    }
    rank
}

/// Brandes betweenness centrality on the undirected note projection.
/// Exact for N <= 600; deterministic strided sampling (120 sources) for larger vaults.
pub(crate) fn compute_betweenness(nodes: &[GraphNodeDto], edges: &[GraphEdgeDto]) -> Vec<f64> {
    let n = nodes.len();
    if n < 3 {
        return vec![0.0; n];
    }
    let idx: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();

    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut seen_pair: HashSet<(usize, usize)> = HashSet::new();
    for e in edges {
        let Some(&u) = idx.get(e.source.as_str()) else {
            continue;
        };
        let Some(&v) = idx.get(e.target.as_str()) else {
            continue;
        };
        if u == v || nodes[u].kind != GraphNodeKind::Note || nodes[v].kind != GraphNodeKind::Note {
            continue;
        }
        let pair = if u < v { (u, v) } else { (v, u) };
        if seen_pair.insert(pair) {
            adj[u].push(v);
            adj[v].push(u);
        }
    }
    for nbrs in &mut adj {
        nbrs.sort_unstable();
    }

    let note_indices: Vec<usize> = (0..n)
        .filter(|&i| nodes[i].kind == GraphNodeKind::Note && !adj[i].is_empty())
        .collect();
    if note_indices.len() < 3 {
        return vec![0.0; n];
    }

    let max_sources = 120usize;
    let sources: Vec<usize> = if note_indices.len() <= max_sources {
        note_indices.clone()
    } else {
        let step = note_indices.len() as f64 / max_sources as f64;
        (0..max_sources)
            .map(|k| note_indices[((k as f64) * step).floor() as usize])
            .collect()
    };

    let mut bc = vec![0.0_f64; n];
    let mut stack = Vec::with_capacity(n);
    let mut preds: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut sigma = vec![0.0_f64; n];
    let mut dist = vec![-1_i32; n];
    let mut delta = vec![0.0_f64; n];
    let mut q = VecDeque::with_capacity(n);

    for &s in &sources {
        stack.clear();
        for p in &mut preds {
            p.clear();
        }
        sigma.fill(0.0);
        dist.fill(-1);
        delta.fill(0.0);
        q.clear();

        sigma[s] = 1.0;
        dist[s] = 0;
        q.push_back(s);

        while let Some(v) = q.pop_front() {
            stack.push(v);
            let dv = dist[v];
            for &w in &adj[v] {
                if dist[w] < 0 {
                    q.push_back(w);
                    dist[w] = dv + 1;
                }
                if dist[w] == dv + 1 {
                    sigma[w] += sigma[v];
                    preds[w].push(v);
                }
            }
        }

        while let Some(w) = stack.pop() {
            if sigma[w] == 0.0 {
                continue;
            }
            for &v in &preds[w] {
                delta[v] += (sigma[v] / sigma[w]) * (1.0 + delta[w]);
            }
            if w != s {
                bc[w] += delta[w];
            }
        }
    }

    // Undirected correction (each pair counted twice) + scale by sampling factor.
    let sample_scale = (note_indices.len() as f64) / (sources.len() as f64);
    let norm = ((note_indices.len() - 1) * (note_indices.len() - 2)) as f64;
    for v in &mut bc {
        *v = ((*v * 0.5 * sample_scale) / norm.max(1.0) * 10000.0).round() / 10000.0;
    }
    bc
}

/// Deterministic weighted label propagation community detection.
/// Returns `(node_cluster_ids, cluster_summaries)`. Cluster `0` is reserved for isolated nodes when present.
pub(crate) fn detect_clusters(
    nodes: &[GraphNodeDto],
    edges: &[GraphEdgeDto],
) -> (Vec<usize>, Vec<GraphClusterDto>) {
    let n = nodes.len();
    if n == 0 {
        return (Vec::new(), Vec::new());
    }
    let idx: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();

    let mut adj: Vec<Vec<(usize, f64)>> = vec![Vec::new(); n];
    for e in edges {
        let Some(&u) = idx.get(e.source.as_str()) else {
            continue;
        };
        let Some(&v) = idx.get(e.target.as_str()) else {
            continue;
        };
        if u == v {
            continue;
        }
        let w = (e.weight.max(1) as f64) * edge_weight_multiplier(e.kind);
        adj[u].push((v, w));
        adj[v].push((u, w));
    }

    // Deterministic node iteration order: highest degree / pagerank first anchors communities cleanly.
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| nodes[a].id.cmp(&nodes[b].id).then_with(|| a.cmp(&b)));

    let mut labels: Vec<usize> = (0..n).collect();
    let mut weights_by_label: HashMap<usize, f64> = HashMap::new();
    for _iter in 0..20 {
        let mut changed = 0usize;
        for &u in &order {
            if adj[u].is_empty() {
                continue;
            }
            weights_by_label.clear();
            for &(v, w) in &adj[u] {
                // Slightly boost real note neighbors so ghosts/tags follow their host cluster.
                let bonus = if nodes[v].kind == GraphNodeKind::Note {
                    1.15
                } else {
                    0.5
                };
                *weights_by_label.entry(labels[v]).or_insert(0.0) += w * bonus;
            }
            let mut best_label = labels[u];
            let mut best_w = -1.0_f64;
            for (&lbl, &w) in &weights_by_label {
                let better = w > best_w + 1e-9 || ((w - best_w).abs() <= 1e-9 && lbl < best_label);
                if better {
                    best_w = w;
                    best_label = lbl;
                }
            }
            if best_label != labels[u] {
                labels[u] = best_label;
                changed += 1;
            }
        }
        if changed == 0 {
            break;
        }
    }

    // Group labels deterministically, putting singleton / isolated nodes into cluster 0 ("未连接 / 独立").
    let mut members_by_lbl: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, &lbl) in labels.iter().enumerate() {
        members_by_lbl.entry(lbl).or_default().push(i);
    }

    let mut multi_groups: Vec<Vec<usize>> = Vec::new();
    let mut singletons: Vec<usize> = Vec::new();
    for (_lbl, mems) in members_by_lbl {
        let note_mems = mems
            .iter()
            .filter(|&&i| nodes[i].kind == GraphNodeKind::Note)
            .count();
        if mems.len() >= 2 && note_mems >= 1 {
            multi_groups.push(mems);
        } else {
            singletons.extend(mems);
        }
    }

    // Sort multi-node clusters by size desc, then top hub id asc for stable color assignment.
    multi_groups.sort_by(|a, b| {
        b.len().cmp(&a.len()).then_with(|| {
            let ta = a.iter().map(|&i| nodes[i].id.as_str()).min().unwrap_or("");
            let tb = b.iter().map(|&i| nodes[i].id.as_str()).min().unwrap_or("");
            ta.cmp(tb)
        })
    });

    let mut cluster_ids = vec![0usize; n];
    let mut clusters: Vec<GraphClusterDto> = Vec::new();

    for (k, mems) in multi_groups.into_iter().enumerate() {
        let cid = k + 1;
        let mut top_idx = mems[0];
        let mut tag_freq: HashMap<&str, usize> = HashMap::new();
        for &m in &mems {
            cluster_ids[m] = cid;
            let best_cur = nodes[top_idx].pagerank;
            let cand = nodes[m].pagerank;
            let better = (nodes[m].kind == GraphNodeKind::Note
                && nodes[top_idx].kind != GraphNodeKind::Note)
                || (nodes[m].kind == nodes[top_idx].kind
                    && (cand > best_cur + 1e-6
                        || ((cand - best_cur).abs() <= 1e-6
                            && nodes[m].in_degree + nodes[m].out_degree
                                > nodes[top_idx].in_degree + nodes[top_idx].out_degree)));
            if better {
                top_idx = m;
            }
            for t in &nodes[m].tags {
                *tag_freq.entry(t.as_str()).or_insert(0) += 1;
            }
        }
        // Prefer a clear shared cluster tag if >=60% of notes share it; otherwise use top hub title.
        let note_total = mems
            .iter()
            .filter(|&&i| nodes[i].kind == GraphNodeKind::Note)
            .count()
            .max(1);
        let shared_tag = tag_freq
            .into_iter()
            .filter(|&(_, cnt)| cnt * 5 >= note_total * 3 && cnt >= 2)
            .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(a.0)))
            .map(|(t, _)| format!("#{t}"));
        let label = shared_tag.unwrap_or_else(|| nodes[top_idx].title.clone());
        clusters.push(GraphClusterDto {
            id: cid,
            label,
            node_count: mems.len(),
            top_hub_id: nodes[top_idx].id.clone(),
            color_slot: (k % 8) as u8,
        });
    }

    if !singletons.is_empty() {
        for &m in &singletons {
            cluster_ids[m] = 0;
        }
        clusters.push(GraphClusterDto {
            id: 0,
            label: "独立笔记".into(),
            node_count: singletons.len(),
            top_hub_id: nodes[singletons[0]].id.clone(),
            color_slot: 8,
        });
    }

    (cluster_ids, clusters)
}

pub(crate) fn count_connected_components(nodes: &[GraphNodeDto], edges: &[GraphEdgeDto]) -> usize {
    let n = nodes.len();
    if n == 0 {
        return 0;
    }
    let idx: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for e in edges {
        if let (Some(&u), Some(&v)) = (idx.get(e.source.as_str()), idx.get(e.target.as_str()))
            && u != v
        {
            adj[u].push(v);
            adj[v].push(u);
        }
    }
    let mut visited = vec![false; n];
    let mut comps = 0usize;
    let mut q = VecDeque::new();
    for start in 0..n {
        if visited[start] {
            continue;
        }
        comps += 1;
        visited[start] = true;
        q.push_back(start);
        while let Some(u) = q.pop_front() {
            for &v in &adj[u] {
                if !visited[v] {
                    visited[v] = true;
                    q.push_back(v);
                }
            }
        }
    }
    comps
}
