pub mod formula;

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};

use core_index::{IndexStore, db_err};
use core_model::{
    AggregationSummary, CoreError, CoreResult, DatabaseRow, DatabaseSpec, DatabaseViewResult,
    Diagnostic, DiagnosticSeverity, FilterExpr, FilterOp, KanbanColumn, PropertyType,
    PropertyValue, ResolvedRelation, SortDir, SortSpec, ViewSpec, ViewType,
};
use rusqlite::params_from_iter;
use rusqlite::types::Value as SqlValue;

pub fn parse_database_spec(yaml: &str) -> CoreResult<DatabaseSpec> {
    let spec: DatabaseSpec = serde_yaml_ng::from_str(yaml)
        .map_err(|e| CoreError::Parse(format!("invalid .ydbase.yaml: {e}")))?;
    validate_database_spec(&spec)?;
    Ok(spec)
}

pub fn validate_database_spec(spec: &DatabaseSpec) -> CoreResult<()> {
    if spec.schema_version != 1 {
        return Err(CoreError::Validation(format!(
            "unsupported schema_version {} (expected 1)",
            spec.schema_version
        )));
    }
    if spec.id.trim().is_empty() {
        return Err(CoreError::Validation("database id cannot be empty".into()));
    }
    if spec.name.trim().is_empty() {
        return Err(CoreError::Validation(
            "database name cannot be empty".into(),
        ));
    }
    let mut seen_views = std::collections::HashSet::new();
    for v in &spec.views {
        if v.id.trim().is_empty() || !seen_views.insert(v.id.as_str()) {
            return Err(CoreError::Validation(format!(
                "duplicate or empty view id: {}",
                v.id
            )));
        }
        if v.view_type == ViewType::Kanban {
            let group_key = v.group_by.as_deref().ok_or_else(|| {
                CoreError::Validation(format!("kanban view `{}` requires `group_by`", v.id))
            })?;
            let schema = spec.properties.get(group_key).ok_or_else(|| {
                CoreError::Validation(format!(
                    "kanban view `{}` group_by `{group_key}` not declared in properties",
                    v.id
                ))
            })?;
            if !matches!(schema.prop_type, PropertyType::Select | PropertyType::Text) {
                return Err(CoreError::Validation(format!(
                    "kanban view `{}` group_by `{group_key}` must be select or text",
                    v.id
                )));
            }
        }
        if v.view_type == ViewType::Calendar
            && let Some(ref df) = v.date_field
            && !df.trim().is_empty()
        {
            let schema = spec.properties.get(df).ok_or_else(|| {
                CoreError::Validation(format!(
                    "calendar view `{}` date_field `{df}` not declared in properties",
                    v.id
                ))
            })?;
            if schema.prop_type != PropertyType::Date {
                return Err(CoreError::Validation(format!(
                    "calendar view `{}` date_field `{df}` must be date type",
                    v.id
                )));
            }
        }
    }
    Ok(())
}

/// Validates and coerces a cell update value against the database schema before writing to Markdown.
pub fn validate_cell_value(
    spec: &DatabaseSpec,
    field: &str,
    raw: &PropertyValue,
) -> CoreResult<PropertyValue> {
    let schema = spec
        .properties
        .get(field)
        .ok_or_else(|| CoreError::Validation(format!("unknown database property `{field}`")))?;
    if schema.prop_type == PropertyType::Formula {
        return Err(CoreError::Validation(format!(
            "formula field `{field}` is computed read-only"
        )));
    }
    let coerced = raw.coerce_for_type(schema.prop_type)?;
    if schema.prop_type == PropertyType::Select
        && !schema.options.is_empty()
        && let PropertyValue::Text(ref v) = coerced
        && !schema.options.iter().any(|o| &o.value == v)
    {
        return Err(CoreError::Validation(format!(
            "value `{v}` is not a valid option for select field `{field}`"
        )));
    }
    Ok(coerced)
}

pub fn execute_database_view(
    store: &IndexStore,
    db_rel_path: &str,
    spec: &DatabaseSpec,
    view_id: Option<&str>,
) -> CoreResult<DatabaseViewResult> {
    let view = match view_id {
        Some(id) => spec
            .views
            .iter()
            .find(|v| v.id == id)
            .cloned()
            .ok_or_else(|| {
                CoreError::NotFound(format!("view `{id}` not found in {db_rel_path}"))
            })?,
        None => spec.views.first().cloned().unwrap_or_else(|| ViewSpec {
            id: "default-table".into(),
            name: "表格".into(),
            view_type: ViewType::Table,
            columns: std::iter::once("title".to_string())
                .chain(spec.properties.keys().cloned())
                .collect(),
            column_widths: BTreeMap::new(),
            group_by: None,
            date_field: None,
            card_fields: Vec::new(),
            sorts: Vec::new(),
            filters: Vec::new(),
        }),
    };

    let mut sql = String::from(
        "SELECT n.id, n.rel_path, n.title, n.content_sha, n.mtime_ms FROM notes n WHERE 1=1",
    );
    let mut binds: Vec<SqlValue> = Vec::new();

    // Apply database source filters with strictly parameterized SQL.
    if let Some(ref folder_raw) = spec.source.folder {
        let folder = folder_raw.replace('\\', "/").trim_matches('/').to_string();
        if !folder.is_empty() {
            let prefix = format!("{folder}/");
            if spec.source.include_subfolders {
                sql.push_str(" AND n.rel_path LIKE ? ESCAPE '\\'");
                binds.push(SqlValue::Text(format!("{}%", escape_like(&prefix))));
            } else {
                sql.push_str(
                    " AND n.rel_path LIKE ? ESCAPE '\\' AND substr(n.rel_path, ?) NOT LIKE '%/%'",
                );
                binds.push(SqlValue::Text(format!("{}%", escape_like(&prefix))));
                binds.push(SqlValue::Integer((prefix.chars().count() + 1) as i64));
            }
        }
    }

    for tag_raw in &spec.source.tags {
        let tag = tag_raw.trim_start_matches('#').to_lowercase();
        if !tag.is_empty() {
            sql.push_str(
                " AND EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))",
            );
            binds.push(SqlValue::Text(tag.clone()));
            binds.push(SqlValue::Text(format!("{}/%", escape_like(&tag))));
        }
    }

    for ex_raw in &spec.source.exclude_paths {
        let ex = ex_raw
            .replace('\\', "/")
            .trim_start_matches('/')
            .to_string();
        if !ex.is_empty() {
            sql.push_str(" AND n.rel_path NOT LIKE ? ESCAPE '\\'");
            binds.push(SqlValue::Text(format!("{}%", escape_like(&ex))));
        }
    }

    for f in &view.filters {
        sql.push_str(" AND ");
        compile_filter_expr(f, spec, &mut sql, &mut binds)?;
    }

    let mut stmt = store.conn().prepare(&sql).map_err(db_err)?;
    let raw_rows: Vec<(i64, String, String, String, i64)> = stmt
        .query_map(params_from_iter(binds), |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .map_err(db_err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_err)?;

    let mut diagnostics = Vec::new();
    let mut rows = Vec::with_capacity(raw_rows.len());

    for (note_id, rel_path, title, content_sha, mtime_ms) in raw_rows {
        let prop_map = load_note_properties(store, note_id)?;
        let mut values: BTreeMap<String, PropertyValue> = BTreeMap::new();
        let mut relations: BTreeMap<String, Vec<ResolvedRelation>> = BTreeMap::new();

        for (key, schema) in &spec.properties {
            let val = match prop_map.get(key) {
                Some(raw_val) => match raw_val.coerce_for_type(schema.prop_type) {
                    Ok(coerced) => coerced,
                    Err(err) => {
                        diagnostics.push(Diagnostic {
                            severity: DiagnosticSeverity::Warning,
                            code: "db.cell_type_mismatch".into(),
                            message: format!("{rel_path} field `{key}`: {err}"),
                            span: None,
                        });
                        raw_val.clone()
                    }
                },
                None => PropertyValue::Null,
            };

            if schema.prop_type == PropertyType::Relation {
                let items = match &val {
                    PropertyValue::Relation(v) | PropertyValue::List(v) => v.clone(),
                    PropertyValue::Text(s) => vec![s.clone()],
                    _ => Vec::new(),
                };
                let mut resolved_list = Vec::with_capacity(items.len());
                for item in items {
                    let hit = store.resolve_note_by_target(&item)?;
                    let clean_target = item
                        .trim()
                        .trim_start_matches("[[")
                        .trim_end_matches("]]")
                        .split('|')
                        .next()
                        .unwrap_or("")
                        .to_string();
                    resolved_list.push(match hit {
                        Some((id, rpath, rtitle)) => ResolvedRelation {
                            raw: item,
                            target: clean_target,
                            note_id: Some(id),
                            rel_path: Some(rpath),
                            title: Some(rtitle),
                        },
                        None => ResolvedRelation {
                            raw: item,
                            target: clean_target,
                            note_id: None,
                            rel_path: None,
                            title: None,
                        },
                    });
                }
                relations.insert(key.clone(), resolved_list);
            }

            values.insert(key.clone(), val);
        }

        // Compute Formula properties deterministically after base fields are loaded.
        for (key, schema) in &spec.properties {
            if schema.prop_type == PropertyType::Formula {
                let expr = schema.formula.as_deref().unwrap_or("");
                let computed = formula::eval_formula(expr, &title, &values);
                values.insert(key.clone(), computed);
            }
        }

        rows.push(DatabaseRow {
            note_id,
            rel_path,
            title,
            content_sha,
            mtime_ms,
            values,
            relations,
        });
    }

    sort_rows(&mut rows, &view.sorts);
    let total_rows = rows.len();
    let aggregations = compute_aggregations(spec, &rows);

    let kanban_columns = if view.view_type == ViewType::Kanban {
        build_kanban_columns(spec, &view, &rows)
    } else {
        Vec::new()
    };

    Ok(DatabaseViewResult {
        db_rel_path: db_rel_path.to_string(),
        spec: spec.clone(),
        view,
        total_rows,
        rows,
        kanban_columns,
        aggregations,
        diagnostics,
    })
}

fn compute_aggregations(
    spec: &DatabaseSpec,
    rows: &[DatabaseRow],
) -> BTreeMap<String, AggregationSummary> {
    let mut out = BTreeMap::new();
    let total = rows.len();
    out.insert(
        "title".to_string(),
        AggregationSummary {
            count: total,
            non_empty: rows.iter().filter(|r| !r.title.trim().is_empty()).count(),
            ..Default::default()
        },
    );
    for key in spec.properties.keys() {
        let mut non_empty = 0usize;
        let mut nums = Vec::new();
        let mut checked_count = 0usize;
        let mut has_bool = false;
        for row in rows {
            match row.values.get(key) {
                Some(PropertyValue::Null) | None => {}
                Some(PropertyValue::Number(n)) => {
                    if n.is_finite() {
                        non_empty += 1;
                        nums.push(*n);
                    }
                }
                Some(PropertyValue::Bool(b)) => {
                    non_empty += 1;
                    has_bool = true;
                    if *b {
                        checked_count += 1;
                    }
                }
                Some(PropertyValue::Text(s))
                | Some(PropertyValue::Date(s))
                | Some(PropertyValue::Url(s)) => {
                    if !s.trim().is_empty() {
                        non_empty += 1;
                    }
                }
                Some(PropertyValue::List(v)) | Some(PropertyValue::Relation(v)) => {
                    if !v.is_empty() {
                        non_empty += 1;
                    }
                }
            }
        }
        let (sum, avg, min, max) = if nums.is_empty() {
            (None, None, None, None)
        } else {
            let s: f64 = nums.iter().sum();
            let a = s / nums.len() as f64;
            let mn = nums.iter().copied().reduce(f64::min);
            let mx = nums.iter().copied().reduce(f64::max);
            (Some(s), Some(a), mn, mx)
        };
        let checked_pct = if has_bool && total > 0 {
            Some((checked_count as f64 / total as f64) * 100.0)
        } else {
            None
        };
        out.insert(
            key.clone(),
            AggregationSummary {
                count: total,
                non_empty,
                sum,
                avg,
                min,
                max,
                checked_count,
                checked_pct,
            },
        );
    }
    out
}

fn compile_filter_expr(
    expr: &FilterExpr,
    spec: &DatabaseSpec,
    sql: &mut String,
    binds: &mut Vec<SqlValue>,
) -> CoreResult<()> {
    match expr {
        FilterExpr::And { and } => {
            if and.is_empty() {
                sql.push_str("1=1");
                return Ok(());
            }
            sql.push('(');
            for (i, sub) in and.iter().enumerate() {
                if i > 0 {
                    sql.push_str(" AND ");
                }
                compile_filter_expr(sub, spec, sql, binds)?;
            }
            sql.push(')');
        }
        FilterExpr::Or { or } => {
            if or.is_empty() {
                sql.push_str("1=0");
                return Ok(());
            }
            sql.push('(');
            for (i, sub) in or.iter().enumerate() {
                if i > 0 {
                    sql.push_str(" OR ");
                }
                compile_filter_expr(sub, spec, sql, binds)?;
            }
            sql.push(')');
        }
        FilterExpr::Condition { field, op, value } => {
            if field == "title" || field == "rel_path" {
                let col = if field == "title" {
                    "n.title"
                } else {
                    "n.rel_path"
                };
                match op {
                    FilterOp::Eq => {
                        sql.push_str(&format!("{col} = ?"));
                        binds.push(json_to_text_sql(value));
                    }
                    FilterOp::Neq => {
                        sql.push_str(&format!("{col} != ?"));
                        binds.push(json_to_text_sql(value));
                    }
                    FilterOp::Contains => {
                        sql.push_str(&format!("{col} LIKE ? ESCAPE '\\'"));
                        binds.push(SqlValue::Text(format!(
                            "%{}%",
                            escape_like(&json_as_string(value))
                        )));
                    }
                    FilterOp::IsEmpty => sql.push_str(&format!("({col} = '')")),
                    FilterOp::NotEmpty => sql.push_str(&format!("({col} != '')")),
                    other => {
                        return Err(CoreError::Validation(format!(
                            "unsupported operator {other:?} on `{field}`"
                        )));
                    }
                }
                return Ok(());
            }

            let is_num = spec
                .properties
                .get(field)
                .is_some_and(|s| s.prop_type == PropertyType::Number);

            match op {
                FilterOp::IsEmpty => {
                    sql.push_str(
                        "NOT EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ?)",
                    );
                    binds.push(SqlValue::Text(field.clone()));
                }
                FilterOp::NotEmpty => {
                    sql.push_str(
                        "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ?)",
                    );
                    binds.push(SqlValue::Text(field.clone()));
                }
                FilterOp::Eq => {
                    if is_num {
                        let num = json_as_f64(value)?;
                        sql.push_str(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_num = ?)",
                        );
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(SqlValue::Real(num));
                    } else if let Some(serde_json::Value::Bool(b)) = value {
                        sql.push_str(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_bool = ?)",
                        );
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(SqlValue::Integer(i64::from(*b)));
                    } else {
                        sql.push_str(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_text = ?)",
                        );
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(json_to_text_sql(value));
                    }
                }
                FilterOp::Neq => {
                    if is_num {
                        let num = json_as_f64(value)?;
                        sql.push_str(
                            "NOT EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_num = ?)",
                        );
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(SqlValue::Real(num));
                    } else {
                        sql.push_str(
                            "NOT EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_text = ?)",
                        );
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(json_to_text_sql(value));
                    }
                }
                FilterOp::Contains => {
                    sql.push_str(
                        "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_text LIKE ? ESCAPE '\\')",
                    );
                    binds.push(SqlValue::Text(field.clone()));
                    binds.push(SqlValue::Text(format!(
                        "%{}%",
                        escape_like(&json_as_string(value))
                    )));
                }
                FilterOp::Gt | FilterOp::Gte | FilterOp::Lt | FilterOp::Lte => {
                    let cmp = match op {
                        FilterOp::Gt => ">",
                        FilterOp::Gte => ">=",
                        FilterOp::Lt => "<",
                        FilterOp::Lte => "<=",
                        _ => unreachable!(),
                    };
                    if is_num {
                        let num = json_as_f64(value)?;
                        sql.push_str(&format!(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_num {cmp} ?)"
                        ));
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(SqlValue::Real(num));
                    } else {
                        sql.push_str(&format!(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_text {cmp} ?)"
                        ));
                        binds.push(SqlValue::Text(field.clone()));
                        binds.push(json_to_text_sql(value));
                    }
                }
                FilterOp::HasAny => {
                    let items: Vec<String> = match value {
                        Some(serde_json::Value::Array(arr)) => arr
                            .iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect(),
                        Some(serde_json::Value::String(s)) => vec![s.clone()],
                        _ => Vec::new(),
                    };
                    if items.is_empty() {
                        sql.push_str("1=0");
                    } else {
                        let placeholders = vec!["?"; items.len()].join(", ");
                        sql.push_str(&format!(
                            "EXISTS (SELECT 1 FROM properties p WHERE p.note_id = n.id AND p.key = ? AND p.val_text IN ({placeholders}))"
                        ));
                        binds.push(SqlValue::Text(field.clone()));
                        for item in items {
                            binds.push(SqlValue::Text(item));
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

fn load_note_properties(
    store: &IndexStore,
    note_id: i64,
) -> CoreResult<HashMap<String, PropertyValue>> {
    let mut stmt = store
        .conn()
        .prepare(
            "SELECT key, val_type, val_text, val_num, val_bool
             FROM properties
             WHERE note_id = ?1
             ORDER BY key, ord",
        )
        .map_err(db_err)?;

    let mut map: HashMap<String, PropertyValue> = HashMap::new();
    let rows = stmt
        .query_map([note_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, Option<i32>>(4)?,
            ))
        })
        .map_err(db_err)?;

    for row in rows {
        let (key, val_type, val_text, val_num, val_bool) = row.map_err(db_err)?;
        match val_type.as_str() {
            "number" => {
                map.insert(key, PropertyValue::Number(val_num.unwrap_or(0.0)));
            }
            "checkbox" => {
                map.insert(key, PropertyValue::Bool(val_bool.unwrap_or(0) != 0));
            }
            "list" | "relation" => {
                let item = val_text.unwrap_or_default();
                let entry = map.entry(key).or_insert_with(|| {
                    if val_type == "relation" {
                        PropertyValue::Relation(Vec::new())
                    } else {
                        PropertyValue::List(Vec::new())
                    }
                });
                match entry {
                    PropertyValue::List(v) | PropertyValue::Relation(v) => v.push(item),
                    _ => {}
                }
            }
            "date" => {
                map.insert(key, PropertyValue::Date(val_text.unwrap_or_default()));
            }
            "url" => {
                map.insert(key, PropertyValue::Url(val_text.unwrap_or_default()));
            }
            _ => {
                map.insert(key, PropertyValue::Text(val_text.unwrap_or_default()));
            }
        }
    }
    Ok(map)
}

fn sort_rows(rows: &mut [DatabaseRow], sorts: &[SortSpec]) {
    if sorts.is_empty() {
        rows.sort_by(|a, b| a.title.cmp(&b.title));
        return;
    }
    rows.sort_by(|a, b| {
        for s in sorts {
            let ord = match s.field.as_str() {
                "title" => a.title.cmp(&b.title),
                "rel_path" => a.rel_path.cmp(&b.rel_path),
                "mtime_ms" => a.mtime_ms.cmp(&b.mtime_ms),
                field => compare_prop(a.values.get(field), b.values.get(field)),
            };
            let directed = if s.dir == SortDir::Desc {
                ord.reverse()
            } else {
                ord
            };
            if directed != Ordering::Equal {
                return directed;
            }
        }
        a.rel_path.cmp(&b.rel_path)
    });
}

fn compare_prop(a: Option<&PropertyValue>, b: Option<&PropertyValue>) -> Ordering {
    match (a, b) {
        (None | Some(PropertyValue::Null), None | Some(PropertyValue::Null)) => Ordering::Equal,
        (None | Some(PropertyValue::Null), _) => Ordering::Greater,
        (_, None | Some(PropertyValue::Null)) => Ordering::Less,
        (Some(PropertyValue::Number(x)), Some(PropertyValue::Number(y))) => {
            x.partial_cmp(y).unwrap_or(Ordering::Equal)
        }
        (Some(PropertyValue::Bool(x)), Some(PropertyValue::Bool(y))) => x.cmp(y),
        (Some(x), Some(y)) => prop_sort_text(x).cmp(&prop_sort_text(y)),
    }
}

fn prop_sort_text(v: &PropertyValue) -> String {
    match v {
        PropertyValue::Null => String::new(),
        PropertyValue::Text(s) | PropertyValue::Date(s) | PropertyValue::Url(s) => s.clone(),
        PropertyValue::Number(n) => n.to_string(),
        PropertyValue::Bool(b) => b.to_string(),
        PropertyValue::List(items) | PropertyValue::Relation(items) => items.join(", "),
    }
}

fn build_kanban_columns(
    spec: &DatabaseSpec,
    view: &ViewSpec,
    rows: &[DatabaseRow],
) -> Vec<KanbanColumn> {
    let Some(ref group_field) = view.group_by else {
        return Vec::new();
    };
    let mut columns: Vec<KanbanColumn> = Vec::new();
    let mut index_by_key: HashMap<Option<String>, usize> = HashMap::new();

    if let Some(schema) = spec.properties.get(group_field) {
        for opt in &schema.options {
            let idx = columns.len();
            index_by_key.insert(Some(opt.value.clone()), idx);
            columns.push(KanbanColumn {
                key: Some(opt.value.clone()),
                label: opt.label.clone().unwrap_or_else(|| opt.value.clone()),
                color: opt.color.clone(),
                rows: Vec::new(),
            });
        }
    }

    let mut unassigned: Vec<DatabaseRow> = Vec::new();
    for row in rows {
        let key = match row.values.get(group_field) {
            Some(PropertyValue::Text(s)) if !s.is_empty() => Some(s.clone()),
            _ => None,
        };
        if let Some(k) = key {
            if let Some(&idx) = index_by_key.get(&Some(k.clone())) {
                columns[idx].rows.push(row.clone());
            } else {
                let idx = columns.len();
                index_by_key.insert(Some(k.clone()), idx);
                columns.push(KanbanColumn {
                    key: Some(k.clone()),
                    label: k,
                    color: Some("gray".into()),
                    rows: vec![row.clone()],
                });
            }
        } else {
            unassigned.push(row.clone());
        }
    }

    if !unassigned.is_empty() {
        columns.push(KanbanColumn {
            key: None,
            label: "未分组".into(),
            color: Some("gray".into()),
            rows: unassigned,
        });
    }
    columns
}

fn escape_like(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn json_as_string(value: &Option<serde_json::Value>) -> String {
    match value {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Number(n)) => n.to_string(),
        Some(serde_json::Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn json_to_text_sql(value: &Option<serde_json::Value>) -> SqlValue {
    SqlValue::Text(json_as_string(value))
}

fn json_as_f64(value: &Option<serde_json::Value>) -> CoreResult<f64> {
    match value {
        Some(serde_json::Value::Number(n)) => n
            .as_f64()
            .ok_or_else(|| CoreError::Validation("number filter out of range".into())),
        Some(serde_json::Value::String(s)) => s
            .trim()
            .parse::<f64>()
            .map_err(|_| CoreError::Validation(format!("invalid numeric filter: {s}"))),
        _ => Err(CoreError::Validation(
            "expected numeric filter value".into(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_model::RelPath;
    use core_vault::VaultManager;
    use tempfile::tempdir;

    #[test]
    fn executes_table_kanban_filter_and_relation_resolution() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();

        let db_yaml = r#"
schema_version: 1
id: tasks
name: 任务看板
source:
  folder: Projects
properties:
  status:
    type: select
    options:
      - { value: todo, label: 待办 }
      - { value: doing, label: 进行中 }
  priority:
    type: number
  owner_doc:
    type: relation
views:
  - id: tbl
    name: 表格
    type: table
    sorts: [{ field: priority, dir: desc }]
  - id: brd
    name: 看板
    type: kanban
    group_by: status
"#;
        vault
            .write_text_atomic(
                &RelPath::parse("Projects/_db.ydbase.yaml").unwrap(),
                db_yaml,
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("Projects/T1.md").unwrap(),
                "---\ntitle: 任务一\nstatus: doing\npriority: 5\nowner_doc:\n  - \"[[Design]]\"\n---\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("Projects/T2.md").unwrap(),
                "---\ntitle: 任务二\nstatus: todo\npriority: 1\n---\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(&RelPath::parse("Design.md").unwrap(), "# 系统设计\n", None)
            .unwrap();

        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();

        let spec = parse_database_spec(db_yaml).unwrap();
        let table =
            execute_database_view(&store, "Projects/_db.ydbase.yaml", &spec, Some("tbl")).unwrap();
        assert_eq!(table.total_rows, 2);
        assert_eq!(table.rows[0].title, "任务一");
        assert_eq!(
            table.rows[0].relations["owner_doc"][0].rel_path.as_deref(),
            Some("Design.md")
        );

        let board =
            execute_database_view(&store, "Projects/_db.ydbase.yaml", &spec, Some("brd")).unwrap();
        assert_eq!(board.kanban_columns.len(), 2);
        assert_eq!(board.kanban_columns[0].rows.len(), 1);
        assert_eq!(board.kanban_columns[1].rows.len(), 1);

        // Reject invalid select option cleanly.
        assert!(
            validate_cell_value(&spec, "status", &PropertyValue::Text("invalid".into())).is_err()
        );
    }

    #[test]
    fn evaluates_formula_columns_aggregations_and_rejects_formula_edits() {
        let dir = tempdir().unwrap();
        let vault =
            VaultManager::open_with_cache_dir(dir.path(), dir.path().join(".cache")).unwrap();
        let db_yaml = r#"
schema_version: 1
id: orders-db
name: 订单库
source:
  folder: Orders
properties:
  price: { type: number }
  qty: { type: number }
  done: { type: checkbox }
  total: { type: formula, formula: "{price} * {qty}" }
views:
  - id: tbl
    name: 表格
    type: table
    columns: [title, price, qty, done, total]
    sorts: [{ field: total, dir: desc }]
  - id: gal
    name: 画廊
    type: gallery
    card_fields: [total]
  - id: cal
    name: 日历
    type: calendar
"#;
        vault
            .write_text_atomic(
                &RelPath::parse("Orders/_db.ydbase.yaml").unwrap(),
                db_yaml,
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("Orders/A.md").unwrap(),
                "---\ntitle: A\nprice: 120\nqty: 2\ndone: true\n---\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("Orders/B.md").unwrap(),
                "---\ntitle: B\nprice: 50\nqty: 3\ndone: false\n---\n",
                None,
            )
            .unwrap();
        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();

        let spec = parse_database_spec(db_yaml).unwrap();
        let res =
            execute_database_view(&store, "Orders/_db.ydbase.yaml", &spec, Some("tbl")).unwrap();
        assert_eq!(res.total_rows, 2);
        assert_eq!(res.rows[0].values["total"], PropertyValue::Number(240.0));
        assert_eq!(res.rows[1].values["total"], PropertyValue::Number(150.0));
        let total_agg = &res.aggregations["total"];
        assert_eq!(total_agg.sum, Some(390.0));
        assert_eq!(total_agg.avg, Some(195.0));
        assert_eq!(total_agg.min, Some(150.0));
        assert_eq!(total_agg.max, Some(240.0));
        assert_eq!(res.aggregations["done"].checked_pct, Some(50.0));

        // Direct edits to formula columns must fail cleanly.
        assert!(validate_cell_value(&spec, "total", &PropertyValue::Number(999.0)).is_err());

        // Gallery and calendar views execute cleanly.
        assert_eq!(
            execute_database_view(&store, "Orders/_db.ydbase.yaml", &spec, Some("gal"))
                .unwrap()
                .total_rows,
            2
        );
        assert_eq!(
            execute_database_view(&store, "Orders/_db.ydbase.yaml", &spec, Some("cal"))
                .unwrap()
                .total_rows,
            2
        );

        // Corrupt YAML fails cleanly without panicking.
        assert!(parse_database_spec(":::invalid: [yaml").is_err());
    }
}
