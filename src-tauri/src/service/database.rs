use std::collections::BTreeMap;

use core_model::{
    DatabaseSpec, DatabaseViewResult, PropertySchema, PropertyType, PropertyValue, SelectOption,
    SortDir, SortSpec, ViewSpec, ViewType,
};
use core_parser::parse_markdown;
use core_query::{
    execute_database_view, parse_database_spec, validate_cell_value, validate_database_spec,
};
use uuid::Uuid;

use super::helpers::*;
use super::{ApiError, ApiResult, AppService, CellUpdateResult, DatabaseSummary, NoteDocument};

impl AppService {
    pub fn list_databases(&self) -> ApiResult<Vec<DatabaseSummary>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let list = v.store.list_databases().map_err(ApiError::from_core)?;
        Ok(list
            .into_iter()
            .map(|(rel_path, spec)| DatabaseSummary {
                rel_path,
                id: spec.id,
                name: spec.name,
            })
            .collect())
    }

    pub fn create_database(&self, folder: &str, name: &str) -> ApiResult<String> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let safe_folder = folder
            .trim()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();
        let rel_raw = if safe_folder.is_empty() {
            format!("{name}.ydbase.yaml")
        } else {
            format!("{safe_folder}/_db.ydbase.yaml")
        };
        let rel = validate_safe_rel_path(&v.manager, &rel_raw)?;
        let abs = v.manager.resolve(&rel);
        if abs.exists() {
            return Err(ApiError::simple(
                "already_exists",
                format!("数据库已存在：{rel}"),
            ));
        }

        let mut props = BTreeMap::new();
        props.insert(
            "status".into(),
            PropertySchema {
                prop_type: PropertyType::Select,
                label: Some("状态".into()),
                options: vec![
                    SelectOption {
                        value: "todo".into(),
                        label: Some("待办".into()),
                        color: Some("gray".into()),
                    },
                    SelectOption {
                        value: "doing".into(),
                        label: Some("进行中".into()),
                        color: Some("blue".into()),
                    },
                    SelectOption {
                        value: "done".into(),
                        label: Some("已完成".into()),
                        color: Some("green".into()),
                    },
                ],
                formula: None,
            },
        );
        props.insert(
            "priority".into(),
            PropertySchema {
                prop_type: PropertyType::Number,
                label: Some("优先级".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "due".into(),
            PropertySchema {
                prop_type: PropertyType::Date,
                label: Some("截止日期".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "tags".into(),
            PropertySchema {
                prop_type: PropertyType::MultiSelect,
                label: Some("标签".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "done".into(),
            PropertySchema {
                prop_type: PropertyType::Checkbox,
                label: Some("完成".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "owner_doc".into(),
            PropertySchema {
                prop_type: PropertyType::Relation,
                label: Some("关联文档".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "link".into(),
            PropertySchema {
                prop_type: PropertyType::Url,
                label: Some("链接".into()),
                options: Vec::new(),
                formula: None,
            },
        );

        let spec = DatabaseSpec {
            schema_version: 1,
            id: format!("db-{}", &Uuid::new_v4().simple().to_string()[..8]),
            name: name.trim().to_string(),
            source: core_model::DatabaseSource {
                folder: (!safe_folder.is_empty()).then_some(safe_folder),
                include_subfolders: true,
                tags: Vec::new(),
                exclude_paths: Vec::new(),
            },
            properties: props,
            views: vec![
                ViewSpec {
                    id: "main-table".into(),
                    name: "表格视图".into(),
                    view_type: ViewType::Table,
                    columns: vec![
                        "title".into(),
                        "status".into(),
                        "priority".into(),
                        "due".into(),
                        "tags".into(),
                        "owner_doc".into(),
                        "done".into(),
                        "link".into(),
                    ],
                    column_widths: BTreeMap::new(),
                    group_by: None,
                    date_field: None,
                    card_fields: Vec::new(),
                    sorts: vec![SortSpec {
                        field: "priority".into(),
                        dir: SortDir::Desc,
                    }],
                    filters: Vec::new(),
                },
                ViewSpec {
                    id: "main-board".into(),
                    name: "看板视图".into(),
                    view_type: ViewType::Kanban,
                    columns: Vec::new(),
                    column_widths: BTreeMap::new(),
                    group_by: Some("status".into()),
                    date_field: None,
                    card_fields: vec!["priority".into(), "due".into(), "tags".into()],
                    sorts: vec![SortSpec {
                        field: "priority".into(),
                        dir: SortDir::Desc,
                    }],
                    filters: Vec::new(),
                },
            ],
        };
        let yaml = serde_yaml_ng::to_string(&spec)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        v.manager
            .write_text_atomic(&rel, &yaml, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        Ok(rel.as_str().to_string())
    }

    pub fn read_database_view(
        &self,
        db_rel_path: &str,
        view_id: Option<&str>,
    ) -> ApiResult<DatabaseViewResult> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let (yaml, _) = v.manager.read_text(&rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;
        execute_database_view(&v.store, rel.as_str(), &spec, view_id).map_err(ApiError::from_core)
    }

    pub fn update_database_spec(&self, db_rel_path: &str, spec: DatabaseSpec) -> ApiResult<()> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        validate_database_spec(&spec).map_err(ApiError::from_core)?;
        let yaml = serde_yaml_ng::to_string(&spec)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        v.manager
            .write_text_atomic(&rel, &yaml, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        Ok(())
    }

    pub fn update_database_cell(
        &self,
        db_rel_path: &str,
        row_rel_path: &str,
        field: &str,
        value: PropertyValue,
        expected_sha: Option<&str>,
    ) -> ApiResult<CellUpdateResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let db_rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let row_rel = validate_safe_rel_path(&v.manager, row_rel_path)?;

        let (yaml, _) = v.manager.read_text(&db_rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;
        let coerced = validate_cell_value(&spec, field, &value).map_err(ApiError::from_core)?;

        let patch_val = if coerced.is_null() {
            None
        } else {
            Some(&coerced)
        };
        let (_, new_sha) = v
            .manager
            .patch_frontmatter(&row_rel, field, patch_val, expected_sha)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &row_rel)
            .map_err(ApiError::from_core)?;
        Ok(CellUpdateResult {
            rel_path: row_rel.as_str().to_string(),
            content_sha: new_sha,
            field: field.to_string(),
            value: coerced,
        })
    }

    pub fn create_database_row(
        &self,
        db_rel_path: &str,
        title: &str,
        initial: BTreeMap<String, PropertyValue>,
    ) -> ApiResult<NoteDocument> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let db_rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let (yaml, _) = v.manager.read_text(&db_rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;

        let folder = spec
            .source
            .folder
            .as_deref()
            .unwrap_or_else(|| db_rel.parent().unwrap_or(""))
            .trim_matches('/');
        let clean_title = sanitize_filename(if title.trim().is_empty() {
            "未命名记录"
        } else {
            title.trim()
        });

        let mut candidate = if folder.is_empty() {
            format!("{clean_title}.md")
        } else {
            format!("{folder}/{clean_title}.md")
        };
        let mut n = 2usize;
        while v
            .manager
            .resolve(&validate_safe_rel_path(&v.manager, &candidate)?)
            .exists()
        {
            candidate = if folder.is_empty() {
                format!("{clean_title} {n}.md")
            } else {
                format!("{folder}/{clean_title} {n}.md")
            };
            n += 1;
        }
        let rel = validate_safe_rel_path(&v.manager, &candidate)?;
        let mut body = format!("# {}\n\n", title.trim().if_empty("未命名记录"));
        body = core_vault::patch_frontmatter_field(
            &body,
            "title",
            Some(&PropertyValue::Text(
                title.trim().if_empty("未命名记录").to_string(),
            )),
        )
        .map_err(ApiError::from_core)?;
        for (k, val) in initial {
            if let Ok(coerced) = validate_cell_value(&spec, &k, &val)
                && !coerced.is_null()
            {
                body = core_vault::patch_frontmatter_field(&body, &k, Some(&coerced))
                    .map_err(ApiError::from_core)?;
            }
        }
        let sha = v
            .manager
            .write_text_atomic(&rel, &body, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&body);
        Ok(NoteDocument {
            rel_path: rel.as_str().to_string(),
            title: parsed.title.unwrap_or_else(|| rel.stem().to_string()),
            content: body,
            content_sha: sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }
}
