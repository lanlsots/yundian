use std::collections::HashMap;

use core_index::{RawGraphLink, RawGraphNote, RawGraphRelation};
use core_model::{
    EdgeContextRef, GraphEdgeKind, GraphHealthReport, HealthAmbiguousItem, HealthDeadEndItem,
    HealthGhostItem, HealthOrphanItem,
};

use crate::safe_excerpt;

pub(crate) fn compute_health(
    notes: &[RawGraphNote],
    links: &[RawGraphLink],
    relations: &[RawGraphRelation],
) -> GraphHealthReport {
    let note_by_id: HashMap<i64, &RawGraphNote> = notes.iter().map(|n| (n.id, n)).collect();
    let mut in_deg: HashMap<i64, usize> = HashMap::new();
    let mut out_deg: HashMap<i64, usize> = HashMap::new();
    let mut ghost_map: HashMap<String, (String, Vec<EdgeContextRef>)> = HashMap::new();
    let mut resolved_edges = 0usize;

    for l in links {
        let Some(src) = note_by_id.get(&l.src_note_id) else {
            continue;
        };
        if let Some(dst) = l.dst_note_id {
            if dst != l.src_note_id && note_by_id.contains_key(&dst) {
                *out_deg.entry(l.src_note_id).or_insert(0) += 1;
                *in_deg.entry(dst).or_insert(0) += 1;
                resolved_edges += 1;
            }
        } else if !l.is_embed {
            let key = l.target_key.clone();
            if key.is_empty() {
                continue;
            }
            let entry = ghost_map
                .entry(key)
                .or_insert_with(|| (l.raw_target.clone(), Vec::new()));
            let kind = if l.relation_key.is_some() {
                GraphEdgeKind::Relation
            } else {
                GraphEdgeKind::Unresolved
            };
            entry.1.push(EdgeContextRef {
                src_rel_path: src.rel_path.clone(),
                src_title: src.title.clone(),
                raw_target: l.raw_target.clone(),
                heading: l.heading.clone(),
                block_anchor: l.block_anchor.clone(),
                byte_start: l.byte_start,
                context: l.context.clone(),
                kind,
                relation_key: l.relation_key.clone(),
            });
        }
    }

    for r in relations {
        if let Some(dst) = r.dst_note_id
            && dst != r.src_note_id
            && note_by_id.contains_key(&dst)
        {
            *out_deg.entry(r.src_note_id).or_insert(0) += 1;
            *in_deg.entry(dst).or_insert(0) += 1;
            resolved_edges += 1;
        }
    }

    let mut orphans: Vec<HealthOrphanItem> = notes
        .iter()
        .filter(|n| {
            in_deg.get(&n.id).copied().unwrap_or(0) == 0
                && out_deg.get(&n.id).copied().unwrap_or(0) == 0
        })
        .map(|n| HealthOrphanItem {
            rel_path: n.rel_path.clone(),
            title: n.title.clone(),
            body_chars: n.body.chars().count(),
            tags: n.tags.clone(),
            excerpt: safe_excerpt(&n.body, 110),
        })
        .collect();
    orphans.sort_by(|a, b| {
        b.body_chars
            .cmp(&a.body_chars)
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });

    let mut dead_ends: Vec<HealthDeadEndItem> = notes
        .iter()
        .filter_map(|n| {
            let ind = in_deg.get(&n.id).copied().unwrap_or(0);
            let outd = out_deg.get(&n.id).copied().unwrap_or(0);
            (ind >= 2 && outd == 0).then(|| HealthDeadEndItem {
                rel_path: n.rel_path.clone(),
                title: n.title.clone(),
                in_degree: ind,
                out_degree: outd,
            })
        })
        .collect();
    dead_ends.sort_by(|a, b| {
        b.in_degree
            .cmp(&a.in_degree)
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });

    let mut ghosts: Vec<HealthGhostItem> = ghost_map
        .into_iter()
        .map(|(target_key, (display_name, sources))| HealthGhostItem {
            target_key,
            display_name,
            mention_count: sources.len(),
            sources: sources.into_iter().take(6).collect(),
        })
        .collect();
    ghosts.sort_by(|a, b| {
        b.mention_count
            .cmp(&a.mention_count)
            .then_with(|| a.target_key.cmp(&b.target_key))
    });
    ghosts.truncate(30);

    let mut by_stem: HashMap<String, Vec<String>> = HashMap::new();
    for n in notes {
        by_stem
            .entry(n.stem_key.clone())
            .or_default()
            .push(n.rel_path.clone());
    }
    let mut ambiguous: Vec<HealthAmbiguousItem> = by_stem
        .into_iter()
        .filter_map(|(key, mut paths)| {
            if paths.len() >= 2 {
                paths.sort();
                Some(HealthAmbiguousItem {
                    key,
                    rel_paths: paths,
                })
            } else {
                None
            }
        })
        .collect();
    ambiguous.sort_by(|a, b| a.key.cmp(&b.key));

    let total_notes = notes.len();
    let max_edges = total_notes.saturating_mul(total_notes.saturating_sub(1));
    let density = if max_edges > 0 {
        ((resolved_edges as f64) / (max_edges as f64) * 10000.0).round() / 10000.0
    } else {
        0.0
    };

    GraphHealthReport {
        orphans,
        dead_ends,
        ghosts,
        ambiguous,
        total_notes,
        total_links: resolved_edges,
        density,
    }
}
