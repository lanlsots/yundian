use std::collections::HashMap;

use core_index::{RawGraphLink, RawGraphNote, RawGraphRelation};
use core_model::{
    EdgeContextRef, EvolutionAction, GraphEdgeKind, GraphHealthReport, HealthAmbiguousItem,
    HealthDeadEndItem, HealthGhostItem, HealthOrphanItem,
};

use crate::safe_excerpt;
use crate::semantic::SemanticIndex;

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

    // Measurable 0-100 Knowledge Health Score across 4 orthogonal dimensions.
    let (connectivity_score, cohesion_score, ghost_score, metadata_score, health_score) =
        if total_notes == 0 {
            (0, 0, 0, 0, 0)
        } else {
            let conn = ((1.0 - (orphans.len() as f64 / total_notes as f64)).clamp(0.0, 1.0) * 100.0)
                .round() as u8;
            let avg_deg = resolved_edges as f64 / total_notes as f64;
            let coh = ((avg_deg / 2.5).clamp(0.0, 1.0) * 100.0).round() as u8;
            let gh = ((1.0 - (ghosts.len() as f64 / (total_notes as f64 * 0.5).max(1.0)))
                .clamp(0.0, 1.0)
                * 100.0)
                .round() as u8;
            let tagged_count = notes.iter().filter(|n| !n.tags.is_empty()).count();
            let meta =
                ((tagged_count as f64 / total_notes as f64).clamp(0.0, 1.0) * 100.0).round() as u8;
            let total =
                (conn as f64 * 0.35 + coh as f64 * 0.25 + gh as f64 * 0.20 + meta as f64 * 0.20)
                    .round()
                    .clamp(0.0, 100.0) as u8;
            (conn, coh, gh, meta, total)
        };

    // Rank highest-ROI evolution actions using local TF-IDF semantic index.
    let mut recommended_actions: Vec<EvolutionAction> = Vec::new();
    let sem_idx = if !orphans.is_empty() && notes.len() <= 600 {
        Some(SemanticIndex::build(notes))
    } else {
        None
    };
    if let Some(ref sem) = sem_idx {
        for orphan in orphans.iter().take(4) {
            let Some(onote) = notes.iter().find(|n| n.rel_path == orphan.rel_path) else {
                continue;
            };
            if let Some(best) = sem.top_matches(onote.id, None, 0.14, 1).into_iter().next()
                && let Some(target) = note_by_id.get(&best.note_id)
            {
                let terms_hint = if best.shared_terms.is_empty() {
                    String::new()
                } else {
                    format!(" · 主题词：{}", best.shared_terms.join("、"))
                };
                recommended_actions.push(EvolutionAction {
                    action_kind: "link_semantic".into(),
                    priority: 1,
                    estimated_gain: 4,
                    src_rel_path: Some(onote.rel_path.clone()),
                    target_rel_path: Some(target.rel_path.clone()),
                    target_title: target.title.clone(),
                    reason: format!(
                        "孤岛「{}」与「{}」语义相似 {:.0}%{}",
                        onote.title,
                        target.title,
                        best.score * 100.0,
                        terms_hint
                    ),
                });
            }
        }
    }
    for ghost in ghosts.iter().take(3) {
        recommended_actions.push(EvolutionAction {
            action_kind: "create_ghost".into(),
            priority: 2,
            estimated_gain: 3,
            src_rel_path: ghost.sources.first().map(|s| s.src_rel_path.clone()),
            target_rel_path: None,
            target_title: ghost.display_name.clone(),
            reason: format!(
                "高频未建概念「{}」被引用 {} 次，创建词条可消除断链",
                ghost.display_name, ghost.mention_count
            ),
        });
    }
    for de in dead_ends.iter().take(2) {
        recommended_actions.push(EvolutionAction {
            action_kind: "open_dead_end".into(),
            priority: 3,
            estimated_gain: 2,
            src_rel_path: Some(de.rel_path.clone()),
            target_rel_path: None,
            target_title: de.title.clone(),
            reason: format!(
                "被引用 {} 次但无出链，补充延伸双链可打通知识枢纽",
                de.in_degree
            ),
        });
    }
    recommended_actions.truncate(8);

    GraphHealthReport {
        orphans,
        dead_ends,
        ghosts,
        ambiguous,
        total_notes,
        total_links: resolved_edges,
        density,
        health_score,
        connectivity_score,
        cohesion_score,
        ghost_score,
        metadata_score,
        recommended_actions,
    }
}
