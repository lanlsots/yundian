mod native_host;

use std::io::{self, BufRead, Write};
use std::path::Path;

use core_graph::{
    GraphSnapshot, compute_health_report_from_snapshot, find_paths_from_snapshot,
    suggest_for_note_from_snapshot,
};
use core_index::IndexStore;
use core_model::{PropertyValue, RelPath, SearchQuery};
use core_query::execute_database_view;
use core_search::{HashEmbedder, SearchEngine, SqliteFts5Search, semantic_search};
use core_vault::patcher::patch_frontmatter_field;
use core_vault::{VaultManager, export_sync_snapshot, load_vault_plugins, merge_sync_snapshot};
use serde_json::{Value, json};

struct CliVault {
    manager: VaultManager,
    store: IndexStore,
}

impl CliVault {
    fn open(path: &Path) -> Result<Self, String> {
        let manager = VaultManager::open(path).map_err(|e| e.to_string())?;
        let mut store = IndexStore::open(&manager.index_db_path()).map_err(|e| e.to_string())?;
        store.sync_vault(&manager).map_err(|e| e.to_string())?;
        Ok(Self { manager, store })
    }

    fn refresh(&mut self) -> Result<(), String> {
        self.store
            .sync_vault(&self.manager)
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

fn flag_value(args: &[String], name: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == name).map(|w| w[1].clone())
}

fn print_usage() {
    eprintln!(
        "Yundian CLI & Local MCP Server v{}\n\
         Usage:\n\
         \tyundian-cli stats --vault <dir>\n\
         \tyundian-cli search --vault <dir> --query <q> [--tag <t>] [--limit <n>]\n\
         \tyundian-cli semantic-search --vault <dir> --query <q> [--limit <n>]\n\
         \tyundian-cli read --vault <dir> --note <rel_path>\n\
         \tyundian-cli create --vault <dir> --note <rel_path> [--content <text>]\n\
         \tyundian-cli health --vault <dir>\n\
         \tyundian-cli suggest --vault <dir> --note <rel_path> [--limit <n>]\n\
         \tyundian-cli evolve-audit --vault <dir>\n\
         \tyundian-cli sync-export --vault <dir> --out <snapshot.json>\n\
         \tyundian-cli sync-merge --vault <dir> --in <snapshot.json> [--base <base.json>]\n\
         \tyundian-cli plugins --vault <dir>\n\
         \tyundian-cli native-host\n\
         \tyundian-cli install-clipper-host --extension-id <32-char-id>\n\
         \tyundian-cli mcp --vault <dir>",
        env!("CARGO_PKG_VERSION")
    );
}

fn format_evolve_markdown(report: &core_model::GraphHealthReport) -> String {
    let mut out = String::new();
    out.push_str("# Yundian 知识库递归进化审计报告\n\n");
    out.push_str(&format!(
        "- **健康总分**：**{} / 100**（连通 {} · 内聚 {} · 完整 {} · 元数据 {}）\n",
        report.health_score,
        report.connectivity_score,
        report.cohesion_score,
        report.ghost_score,
        report.metadata_score
    ));
    out.push_str(&format!(
        "- **规模与密度**：{} 篇笔记 / {} 条有效连边 / 密度 {:.4}\n",
        report.total_notes, report.total_links, report.density
    ));
    out.push_str(&format!(
        "- **待治理项**：{} 个缺口概念 / {} 篇孤岛 / {} 个死胡同枢纽 / {} 组重名\n\n",
        report.ghosts.len(),
        report.orphans.len(),
        report.dead_ends.len(),
        report.ambiguous.len()
    ));
    out.push_str("## 最高收益进化动作（按优先级排序）\n\n");
    if report.recommended_actions.is_empty() {
        out.push_str("暂无高优先级改进建议，知识网络状态良好。\n");
    } else {
        for (i, act) in report.recommended_actions.iter().enumerate() {
            out.push_str(&format!(
                "{}. **[P{} · 预计 +{} 分]** `{}` — {}\n",
                i + 1,
                act.priority,
                act.estimated_gain,
                act.action_kind,
                act.reason
            ));
        }
    }
    out
}

fn list_notes_json(v: &CliVault) -> Result<Value, String> {
    let mut stmt = v
        .store
        .conn()
        .prepare("SELECT rel_path FROM notes ORDER BY rel_path ASC")
        .map_err(|e| e.to_string())?;
    let notes = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let dbs: Vec<String> = v
        .store
        .list_databases()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|(rel, _)| rel)
        .collect();
    Ok(json!({ "notes": notes, "databases": dbs }))
}

fn mcp_tools_manifest() -> Value {
    json!({
        "tools": [
            {
                "name": "yundian_list_notes",
                "description": "List all Markdown notes and .ydbase.yaml databases in the vault.",
                "inputSchema": { "type": "object", "properties": {} }
            },
            {
                "name": "yundian_read_note",
                "description": "Read a single Markdown note by vault-relative path.",
                "inputSchema": {
                    "type": "object",
                    "required": ["rel_path"],
                    "properties": { "rel_path": { "type": "string" } }
                }
            },
            {
                "name": "yundian_create_note",
                "description": "Create a new Markdown note safely inside the vault (rejects path traversal).",
                "inputSchema": {
                    "type": "object",
                    "required": ["rel_path", "content"],
                    "properties": {
                        "rel_path": { "type": "string" },
                        "content": { "type": "string" }
                    }
                }
            },
            {
                "name": "yundian_patch_frontmatter",
                "description": "Losslessly patch a single YAML frontmatter key without altering unrelated bytes.",
                "inputSchema": {
                    "type": "object",
                    "required": ["rel_path", "key", "value"],
                    "properties": {
                        "rel_path": { "type": "string" },
                        "key": { "type": "string" },
                        "value": { "description": "JSON scalar, array of strings, or null to delete" }
                    }
                }
            },
            {
                "name": "yundian_search",
                "description": "Hybrid CJK+English full-text search with matched heading jump info.",
                "inputSchema": {
                    "type": "object",
                    "required": ["query"],
                    "properties": {
                        "query": { "type": "string" },
                        "tag": { "type": "string" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                    }
                }
            },
            {
                "name": "yundian_graph_health",
                "description": "Compute 0-100 knowledge health score, 4 sub-scores, orphans, ghosts, and ranked evolution actions.",
                "inputSchema": { "type": "object", "properties": {} }
            },
            {
                "name": "yundian_graph_suggest",
                "description": "Return TF-IDF semantic + co-citation + tag suggestions and unlinked mentions for a note.",
                "inputSchema": {
                    "type": "object",
                    "required": ["rel_path"],
                    "properties": {
                        "rel_path": { "type": "string" },
                        "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                    }
                }
            },
            {
                "name": "yundian_graph_paths",
                "description": "Find shortest semantic/wikilink paths between two notes.",
                "inputSchema": {
                    "type": "object",
                    "required": ["from_rel", "to_rel"],
                    "properties": {
                        "from_rel": { "type": "string" },
                        "to_rel": { "type": "string" },
                        "directed": { "type": "boolean" }
                    }
                }
            },
            {
                "name": "yundian_db_list",
                "description": "List all .ydbase.yaml structured databases in the vault.",
                "inputSchema": { "type": "object", "properties": {} }
            },
            {
                "name": "yundian_db_query",
                "description": "Query a .ydbase.yaml database view and return typed rows.",
                "inputSchema": {
                    "type": "object",
                    "required": ["db_rel_path"],
                    "properties": {
                        "db_rel_path": { "type": "string" },
                        "view_id": { "type": "string" }
                    }
                }
            }
        ]
    })
}

fn json_to_property(v: &Value) -> PropertyValue {
    match v {
        Value::Null => PropertyValue::Null,
        Value::Bool(b) => PropertyValue::Bool(*b),
        Value::Number(n) => PropertyValue::Number(n.as_f64().unwrap_or(0.0)),
        Value::String(s) => PropertyValue::Text(s.clone()),
        Value::Array(arr) => PropertyValue::List(
            arr.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect(),
        ),
        other => PropertyValue::Text(other.to_string()),
    }
}

fn call_mcp_tool(v: &mut CliVault, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "yundian_list_notes" => list_notes_json(v),
        "yundian_read_note" => {
            let raw = args
                .get("rel_path")
                .and_then(Value::as_str)
                .ok_or("missing rel_path")?;
            let rel = RelPath::parse(raw).map_err(|e| e.to_string())?;
            let (content, sha) = v.manager.read_text(&rel).map_err(|e| e.to_string())?;
            Ok(json!({ "rel_path": rel.as_str(), "content_sha": sha, "content": content }))
        }
        "yundian_create_note" => {
            let raw = args
                .get("rel_path")
                .and_then(Value::as_str)
                .ok_or("missing rel_path")?;
            let content = args.get("content").and_then(Value::as_str).unwrap_or("");
            let normalized = if raw.to_ascii_lowercase().ends_with(".md") {
                raw.to_string()
            } else {
                format!("{raw}.md")
            };
            let rel = RelPath::parse(&normalized).map_err(|e| e.to_string())?;
            if v.manager.resolve(&rel).exists() {
                return Err(format!("note already exists: {rel}"));
            }
            let sha = v
                .manager
                .write_text_atomic(&rel, content, None)
                .map_err(|e| e.to_string())?;
            v.store
                .upsert_single_file(&v.manager, &rel)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "rel_path": rel.as_str(), "content_sha": sha }))
        }
        "yundian_patch_frontmatter" => {
            let raw = args
                .get("rel_path")
                .and_then(Value::as_str)
                .ok_or("missing rel_path")?;
            let key = args
                .get("key")
                .and_then(Value::as_str)
                .ok_or("missing key")?;
            let val = args.get("value").ok_or("missing value")?;
            let rel = RelPath::parse(raw).map_err(|e| e.to_string())?;
            let (src, sha) = v.manager.read_text(&rel).map_err(|e| e.to_string())?;
            let prop = json_to_property(val);
            let patched =
                patch_frontmatter_field(&src, key, if prop.is_null() { None } else { Some(&prop) })
                    .map_err(|e| e.to_string())?;
            let new_sha = v
                .manager
                .write_text_atomic(&rel, &patched, Some(&sha))
                .map_err(|e| e.to_string())?;
            v.store
                .upsert_single_file(&v.manager, &rel)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "rel_path": rel.as_str(), "content_sha": new_sha, "key": key }))
        }
        "yundian_search" => {
            let query = args
                .get("query")
                .and_then(Value::as_str)
                .ok_or("missing query")?;
            let tag = args.get("tag").and_then(Value::as_str).map(String::from);
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(20)
                .clamp(1, 100) as usize;
            let engine = SqliteFts5Search::new(&v.store);
            let hits = engine
                .search(&SearchQuery {
                    text: query.into(),
                    tag,
                    path_prefix: None,
                    limit,
                })
                .map_err(|e| e.to_string())?;
            serde_json::to_value(hits).map_err(|e| e.to_string())
        }
        "yundian_graph_health" => {
            v.refresh()?;
            let snap = GraphSnapshot::load(&v.store).map_err(|e| e.to_string())?;
            let report = compute_health_report_from_snapshot(&snap);
            serde_json::to_value(report).map_err(|e| e.to_string())
        }
        "yundian_graph_suggest" => {
            let raw = args
                .get("rel_path")
                .and_then(Value::as_str)
                .ok_or("missing rel_path")?;
            let rel = RelPath::parse(raw).map_err(|e| e.to_string())?;
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .unwrap_or(10)
                .clamp(1, 50) as usize;
            let snap = GraphSnapshot::load(&v.store).map_err(|e| e.to_string())?;
            let sug = suggest_for_note_from_snapshot(&snap, rel.as_str(), limit);
            serde_json::to_value(sug).map_err(|e| e.to_string())
        }
        "yundian_graph_paths" => {
            let from = RelPath::parse(
                args.get("from_rel")
                    .and_then(Value::as_str)
                    .ok_or("missing from_rel")?,
            )
            .map_err(|e| e.to_string())?;
            let to = RelPath::parse(
                args.get("to_rel")
                    .and_then(Value::as_str)
                    .ok_or("missing to_rel")?,
            )
            .map_err(|e| e.to_string())?;
            let directed = args
                .get("directed")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let snap = GraphSnapshot::load(&v.store).map_err(|e| e.to_string())?;
            let paths = find_paths_from_snapshot(&snap, from.as_str(), to.as_str(), directed, 6, 3);
            serde_json::to_value(paths).map_err(|e| e.to_string())
        }
        "yundian_db_list" => {
            let dbs = v.store.list_databases().map_err(|e| e.to_string())?;
            let items: Vec<Value> = dbs
                .into_iter()
                .map(|(rel, spec)| json!({ "rel_path": rel, "id": spec.id, "name": spec.name }))
                .collect();
            Ok(json!({ "databases": items }))
        }
        "yundian_db_query" => {
            let raw = args
                .get("db_rel_path")
                .and_then(Value::as_str)
                .ok_or("missing db_rel_path")?;
            let rel = RelPath::parse(raw).map_err(|e| e.to_string())?;
            let view_id = args.get("view_id").and_then(Value::as_str);
            let dbs = v.store.list_databases().map_err(|e| e.to_string())?;
            let (_, spec) = dbs
                .into_iter()
                .find(|(p, _)| p == rel.as_str())
                .ok_or_else(|| format!("database not found: {rel}"))?;
            let result = execute_database_view(&v.store, rel.as_str(), &spec, view_id)
                .map_err(|e| e.to_string())?;
            serde_json::to_value(result).map_err(|e| e.to_string())
        }
        other => Err(format!("unknown tool: {other}")),
    }
}

fn handle_jsonrpc_line(v: &mut CliVault, line: &str) -> Option<Value> {
    let req: Value = match serde_json::from_str(line) {
        Ok(val) => val,
        Err(e) => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": format!("parse error: {e}") }
            }));
        }
    };
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");
    // Notifications have no `id` and expect no response.
    let id = id?;

    let response = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "yundian-mcp", "version": env!("CARGO_PKG_VERSION") }
            }
        }),
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => json!({ "jsonrpc": "2.0", "id": id, "result": mcp_tools_manifest() }),
        "tools/call" => {
            let params = req.get("params").cloned().unwrap_or(Value::Null);
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match call_mcp_tool(v, name, &args) {
                Ok(data) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&data).unwrap_or_default() }],
                        "isError": false
                    }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": [{ "type": "text", "text": err }],
                        "isError": true
                    }
                }),
            }
        }
        other => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("method not found: {other}") }
        }),
    };
    Some(response)
}

fn run_mcp_stdio(v: &mut CliVault) -> Result<(), String> {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    for line_res in stdin.lock().lines() {
        let line = line_res.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        if let Some(resp) = handle_jsonrpc_line(v, &line) {
            let encoded = serde_json::to_string(&resp).map_err(|e| e.to_string())?;
            writeln!(stdout, "{encoded}").map_err(|e| e.to_string())?;
            stdout.flush().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        print_usage();
        std::process::exit(1);
    };
    if cmd == "--help" || cmd == "-h" {
        print_usage();
        return;
    }
    // Chrome & Edge invoke Native Messaging binaries directly with `chrome-extension://<id>/`
    // (no subcommand flag), per the official Native Messaging specification.
    if cmd == "native-host" || cmd.starts_with("chrome-extension://") {
        if let Err(err) = native_host::run_native_host_stdio() {
            eprintln!("Error: {err}");
            std::process::exit(1);
        }
        return;
    }
    if cmd == "install-clipper-host" {
        let Some(ext_id) = flag_value(&args, "--extension-id") else {
            eprintln!("Missing required --extension-id <32-char-id>");
            std::process::exit(1);
        };
        match native_host::install_clipper_host(&ext_id) {
            Ok(info) => println!("{}", serde_json::to_string_pretty(&info).unwrap()),
            Err(err) => {
                eprintln!("Error: {err}");
                std::process::exit(1);
            }
        }
        return;
    }
    let Some(vault_path) = flag_value(&args, "--vault") else {
        eprintln!("Missing required --vault <dir>");
        print_usage();
        std::process::exit(1);
    };
    let mut v = match CliVault::open(Path::new(&vault_path)) {
        Ok(val) => val,
        Err(e) => {
            eprintln!("Failed to open vault: {e}");
            std::process::exit(1);
        }
    };

    let result: Result<Option<String>, String> = match cmd {
        "mcp" => run_mcp_stdio(&mut v).map(|()| None),
        "stats" => v
            .store
            .load_writing_stats()
            .map_err(|e| e.to_string())
            .and_then(|s| serde_json::to_string_pretty(&s).map_err(|e| e.to_string()))
            .map(Some),
        "health" => GraphSnapshot::load(&v.store)
            .map_err(|e| e.to_string())
            .map(|snap| compute_health_report_from_snapshot(&snap))
            .and_then(|r| serde_json::to_string_pretty(&r).map_err(|e| e.to_string()))
            .map(Some),
        "evolve-audit" => GraphSnapshot::load(&v.store)
            .map_err(|e| e.to_string())
            .map(|snap| format_evolve_markdown(&compute_health_report_from_snapshot(&snap)))
            .map(Some),
        "search" => {
            let query = flag_value(&args, "--query").unwrap_or_default();
            let tag = flag_value(&args, "--tag");
            let limit = flag_value(&args, "--limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(20);
            call_mcp_tool(
                &mut v,
                "yundian_search",
                &json!({ "query": query, "tag": tag, "limit": limit }),
            )
            .and_then(|val| serde_json::to_string_pretty(&val).map_err(|e| e.to_string()))
            .map(Some)
        }
        "read" => {
            let note = flag_value(&args, "--note").unwrap_or_default();
            call_mcp_tool(&mut v, "yundian_read_note", &json!({ "rel_path": note }))
                .and_then(|val| serde_json::to_string_pretty(&val).map_err(|e| e.to_string()))
                .map(Some)
        }
        "create" => {
            let note = flag_value(&args, "--note").unwrap_or_default();
            let content = flag_value(&args, "--content").unwrap_or_default();
            call_mcp_tool(
                &mut v,
                "yundian_create_note",
                &json!({ "rel_path": note, "content": content }),
            )
            .and_then(|val| serde_json::to_string_pretty(&val).map_err(|e| e.to_string()))
            .map(Some)
        }
        "suggest" => {
            let note = flag_value(&args, "--note").unwrap_or_default();
            let limit = flag_value(&args, "--limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(10);
            call_mcp_tool(
                &mut v,
                "yundian_graph_suggest",
                &json!({ "rel_path": note, "limit": limit }),
            )
            .and_then(|val| serde_json::to_string_pretty(&val).map_err(|e| e.to_string()))
            .map(Some)
        }
        "semantic-search" => {
            let query = flag_value(&args, "--query").unwrap_or_default();
            let limit = flag_value(&args, "--limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(20);
            let emb = HashEmbedder::new();
            semantic_search(&v.store, &emb, &query, limit)
                .map_err(|e| e.to_string())
                .and_then(|hits| serde_json::to_string_pretty(&hits).map_err(|e| e.to_string()))
                .map(Some)
        }
        "sync-export" => flag_value(&args, "--out")
            .ok_or_else(|| "Missing required --out <snapshot.json>".to_string())
            .and_then(|out| {
                export_sync_snapshot(&v.manager, Path::new(&out))
                    .map_err(|e| e.to_string())
                    .and_then(|snap| {
                        serde_json::to_string_pretty(&json!({
                            "version": snap.version,
                            "vault_name": snap.vault_name,
                            "files_exported": snap.files.len(),
                            "out": out,
                        }))
                        .map_err(|e| e.to_string())
                    })
            })
            .map(Some),
        "sync-merge" => flag_value(&args, "--in")
            .ok_or_else(|| "Missing required --in <snapshot.json>".to_string())
            .and_then(|incoming| {
                let base = flag_value(&args, "--base");
                merge_sync_snapshot(
                    &v.manager,
                    Path::new(&incoming),
                    base.as_deref().map(Path::new),
                )
                .map_err(|e| e.to_string())
                .and_then(|rep| {
                    let _ = v.refresh();
                    serde_json::to_string_pretty(&rep).map_err(|e| e.to_string())
                })
            })
            .map(Some),
        "plugins" => {
            let loaded = load_vault_plugins(v.manager.root());
            serde_json::to_string_pretty(&loaded)
                .map_err(|e| e.to_string())
                .map(Some)
        }
        other => Err(format!("Unknown subcommand: {other}")),
    };

    match result {
        Ok(Some(text)) => println!("{text}"),
        Ok(None) => {}
        Err(err) => {
            eprintln!("Error: {err}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn mcp_handshake_tools_search_health_and_traversal_guard() {
        let dir = tempdir().unwrap();
        let manager =
            VaultManager::open_with_cache_dir(dir.path(), dir.path().join(".cache")).unwrap();
        let a = RelPath::parse("Alpha.md").unwrap();
        let b = RelPath::parse("Beta.md").unwrap();
        manager
            .write_text_atomic(
                &a,
                "---\ntags:\n  - rust\n---\n# Alpha 知识图谱\n\n探讨异步缓存优化与 [[Beta]]。\n",
                None,
            )
            .unwrap();
        manager
            .write_text_atomic(&b, "# Beta 缓存调度\n\n深入分析异步缓存优化策略。\n", None)
            .unwrap();
        let mut store = IndexStore::open(&manager.index_db_path()).unwrap();
        store.sync_vault(&manager).unwrap();
        let mut v = CliVault { manager, store };

        // Initialize + tools/list
        let init = handle_jsonrpc_line(&mut v, r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#)
            .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "yundian-mcp");

        let list = handle_jsonrpc_line(&mut v, r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#)
            .unwrap();
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 10);

        // Notification produces no reply.
        assert!(
            handle_jsonrpc_line(
                &mut v,
                r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#
            )
            .is_none()
        );

        // Search finds Alpha with matched_heading.
        let search_resp = handle_jsonrpc_line(
            &mut v,
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"yundian_search","arguments":{"query":"知识图谱"}}}"#,
        )
        .unwrap();
        assert_eq!(search_resp["result"]["isError"], false);
        assert!(
            search_resp["result"]["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("Alpha 知识图谱")
        );

        // Graph health returns score <= 100.
        let health_resp = handle_jsonrpc_line(
            &mut v,
            r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"yundian_graph_health","arguments":{}}}"#,
        )
        .unwrap();
        assert_eq!(health_resp["result"]["isError"], false);
        let parsed: Value = serde_json::from_str(
            health_resp["result"]["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert!(parsed["health_score"].as_u64().unwrap() <= 100);

        // Traversal attempt is blocked strictly.
        let evil = handle_jsonrpc_line(
            &mut v,
            r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"yundian_read_note","arguments":{"rel_path":"../secret.md"}}}"#,
        )
        .unwrap();
        assert_eq!(evil["result"]["isError"], true);

        // Lossless frontmatter patch works via MCP.
        let patch = handle_jsonrpc_line(
            &mut v,
            r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"yundian_patch_frontmatter","arguments":{"rel_path":"Alpha.md","key":"status","value":"evergreen"}}}"#,
        )
        .unwrap();
        assert_eq!(patch["result"]["isError"], false);
        let updated = std::fs::read_to_string(dir.path().join("Alpha.md")).unwrap();
        assert!(updated.contains("status: evergreen"));
        assert!(updated.contains("探讨异步缓存优化与 [[Beta]]。"));
    }

    #[test]
    fn mcp_rejects_unknown_tools_and_supports_semantic_sync_and_plugins() {
        let dir = tempdir().unwrap();
        let manager =
            VaultManager::open_with_cache_dir(dir.path(), dir.path().join(".cache")).unwrap();
        manager
            .write_text_atomic(
                &RelPath::parse("Vector.md").unwrap(),
                "# 向量检索\n使用确定性哈希向量进行本地中文语义检索。\n",
                None,
            )
            .unwrap();
        let mut store = IndexStore::open(&manager.index_db_path()).unwrap();
        store.sync_vault(&manager).unwrap();
        let mut v = CliVault { manager, store };

        let unknown = handle_jsonrpc_line(
            &mut v,
            r#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"does_not_exist","arguments":{}}}"#,
        )
        .unwrap();
        assert_eq!(unknown["result"]["isError"], true);

        let bad_method =
            handle_jsonrpc_line(&mut v, r#"{"jsonrpc":"2.0","id":10,"method":"nope"}"#).unwrap();
        assert!(bad_method.get("error").is_some());

        let emb = HashEmbedder::new();
        let hits = semantic_search(&v.store, &emb, "中文语义向量", 5).unwrap();
        assert_eq!(hits[0].rel_path, "Vector.md");

        let snap_path = dir.path().join(".cache").join("snap.json");
        let snap = export_sync_snapshot(&v.manager, &snap_path).unwrap();
        assert_eq!(snap.files.len(), 1);
        let rep = merge_sync_snapshot(&v.manager, &snap_path, None).unwrap();
        assert_eq!(rep.unchanged, 1);

        let pdir = dir.path().join(".yundian").join("plugins");
        std::fs::create_dir_all(&pdir).unwrap();
        std::fs::write(
            pdir.join("demo.json"),
            r#"{"id":"demo","name":"Demo","templates":[]}"#,
        )
        .unwrap();
        assert_eq!(load_vault_plugins(v.manager.root()).plugins.len(), 1);
    }
}
