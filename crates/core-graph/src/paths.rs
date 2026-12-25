use std::collections::{HashMap, HashSet, VecDeque};

use core_model::{GraphEdgeDto, GraphNodeDto, GraphPathHop, GraphPathResult};

/// Finds up to `k` short simple paths between `from_id` and `to_id` using BFS/weighted ordering.
/// Safely handles cycles, disconnected graphs, and identical endpoints.
pub(crate) fn find_top_paths(
    nodes: &[GraphNodeDto],
    edges: &[GraphEdgeDto],
    from_id: &str,
    to_id: &str,
    directed: bool,
    max_depth: usize,
    k: usize,
) -> Vec<GraphPathResult> {
    if from_id == to_id || max_depth == 0 || k == 0 {
        return Vec::new();
    }
    let idx: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id.as_str(), i))
        .collect();
    let (Some(&start), Some(&goal)) = (idx.get(from_id), idx.get(to_id)) else {
        return Vec::new();
    };

    let mut adj: Vec<Vec<(usize, usize, bool)>> = vec![Vec::new(); nodes.len()];
    for (ei, e) in edges.iter().enumerate() {
        let (Some(&u), Some(&v)) = (idx.get(e.source.as_str()), idx.get(e.target.as_str())) else {
            continue;
        };
        if u == v {
            continue;
        }
        adj[u].push((v, ei, false));
        if !directed {
            adj[v].push((u, ei, true));
        }
    }

    type PathEdgeSteps = Vec<(usize, bool)>;
    type FoundPath = (Vec<usize>, PathEdgeSteps);
    type QueueItem = (usize, Vec<usize>, PathEdgeSteps);

    // BFS collecting distinct simple paths (bounded search cap keeps worst-case dense graphs < 5ms).
    let mut found: Vec<FoundPath> = Vec::new();
    let mut seen_node_sigs: HashSet<Vec<usize>> = HashSet::new();
    let mut queue: VecDeque<QueueItem> = VecDeque::new();
    queue.push_back((start, vec![start], Vec::new()));

    let mut expanded = 0usize;
    let max_expanded = 8_000usize;
    let depth_limit = max_depth.min(8);

    while let Some((cur, path_nodes, path_edges)) = queue.pop_front() {
        if path_edges.len() >= depth_limit {
            continue;
        }
        expanded += 1;
        if expanded > max_expanded {
            break;
        }
        for &(nbr, ei, reversed) in &adj[cur] {
            if path_nodes.contains(&nbr) {
                continue;
            }
            let mut next_nodes = path_nodes.clone();
            next_nodes.push(nbr);
            let mut next_edges = path_edges.clone();
            next_edges.push((ei, reversed));

            if nbr == goal {
                if seen_node_sigs.insert(next_nodes.clone()) {
                    found.push((next_nodes, next_edges));
                    if found.len() >= k * 3 {
                        break;
                    }
                }
            } else if found.is_empty() || next_edges.len() <= found[0].1.len() + 1 {
                queue.push_back((nbr, next_nodes, next_edges));
            }
        }
        if found.len() >= k * 3 {
            break;
        }
    }

    let mut results: Vec<GraphPathResult> = found
        .into_iter()
        .map(|(p_nodes, p_edges)| {
            let hops: Vec<GraphPathHop> = p_edges
                .into_iter()
                .map(|(ei, reversed)| {
                    let e = &edges[ei];
                    let src_node = if reversed {
                        &nodes[idx[e.target.as_str()]]
                    } else {
                        &nodes[idx[e.source.as_str()]]
                    };
                    let dst_node = if reversed {
                        &nodes[idx[e.source.as_str()]]
                    } else {
                        &nodes[idx[e.target.as_str()]]
                    };
                    GraphPathHop {
                        from_id: src_node.id.clone(),
                        from_title: src_node.title.clone(),
                        from_rel_path: src_node.rel_path.clone(),
                        to_id: dst_node.id.clone(),
                        to_title: dst_node.title.clone(),
                        to_rel_path: dst_node.rel_path.clone(),
                        reversed,
                        kind: e.kind,
                        label: e.label.clone(),
                        contexts: e.contexts.clone(),
                    }
                })
                .collect();
            let avg_hub =
                p_nodes.iter().map(|&ni| nodes[ni].pagerank).sum::<f64>() / (p_nodes.len() as f64);
            let score = (1.0 / (hops.len() as f64)) + avg_hub * 0.1;
            GraphPathResult {
                node_ids: p_nodes.iter().map(|&ni| nodes[ni].id.clone()).collect(),
                node_titles: p_nodes.iter().map(|&ni| nodes[ni].title.clone()).collect(),
                hops,
                score: (score * 1000.0).round() / 1000.0,
            }
        })
        .collect();

    results.sort_by(|a, b| {
        a.hops.len().cmp(&b.hops.len()).then_with(|| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });
    results.truncate(k);
    results
}
