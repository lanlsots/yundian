# Yundian v0.5.0 架构说明

## 1. 模块化拆分（Dune 原则：零行为变更）

为降低单文件复杂度并隔离纯计算逻辑，v0.5.0 完成了三处核心拆分：

- **`src-tauri/src/service/`**（原 2,333 行单文件 `service.rs`）：
  - `mod.rs`：共享 DTO、`ApiError`、`OpenVault`、`AppService` 状态与生命周期
  - `notes.rs`：笔记 CRUD、无损 frontmatter / 多栏补丁、重命名与回收站
  - `standalone.rs`：外部启动参数 / 原生拖拽白名单、独立 `.md` 读写、HKCU 文件关联、只读导入与声明式插件加载
  - `media.rs`：剪贴板图片、资源读取、全文检索、反链、大纲、双链建议与标签
  - `database.rs`：`.ydbase.yaml` 数据库列表、创建、视图查询、Schema 与单元格写回
  - `graph.rs`：图谱查询、局部图、寻径、进化建议、健康分、预设管理
  - `helpers.rs`：路径安全校验、文件名清洗、回收站清单与 Windows 注册表辅助
- **`apps/desktop/src/components/Editor/`**：
  - `inlineRules.ts`：零 DOM 的纯函数行内跨度匹配器（独立单测 `inlineRules.test.ts`）
  - `livePreview.ts`：仅负责 CodeMirror 装饰器装配与 Widget 渲染
- **`apps/desktop/src/store/`**：
  - `types.ts`：`ActiveNoteState`、`ToastItem`、`AppState` 类型契约
  - `storage.ts`：主题、字号、大纲、图标风格、侧栏宽度等本地持久化辅助函数
  - `useAppStore.ts`：Zustand 状态机实现（保持对外导出兼容）

## 2. 可插拔 256 维本地语义向量索引

`crates/core-search/src/vector.rs` 定义了零依赖、可重建的 `note_vectors` SQLite 表与 `Embedder` trait：

```sql
CREATE TABLE IF NOT EXISTS note_vectors (
    note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    dim     INTEGER NOT NULL,
    vec     BLOB NOT NULL
);
```

- 默认实现 `HashEmbedder` 采用 FNV-1a 64 位确定性特征哈希，融合 ASCII 词元与中文单字/二元组并做 L2 归一化（256 维 `f32` 小端字节流）。
- `semantic_search` 在 `note_vectors` 数量少于 `notes` 时自动惰性重建；后续可无缝替换为 `sqlite-vec` 或外部嵌入模型。
- CLI 入口：`yundian-cli semantic-search --vault <dir> --query <q> [--limit <n>]`

## 3. 快照式离线同步基础（无脆弱 NAT 守护进程）

`crates/core-vault/src/sync.rs` 提供确定性 JSON 快照导出与三路无损合并：

- **导出**：`export_sync_snapshot` 扫描 `.md` / `.markdown` / `.ydbase.yaml`，记录规范化相对路径与 `blake3` 哈希。
- **合并**：`merge_sync_snapshot(vault, incoming, base)`
  - 严格通过 `RelPath::parse` 拦截路径穿越；校验 `blake3` 完整性。
  - 若仅有远端修改（`local_sha == base_sha`），原子快进写入。
  - 若双方发生分歧，绝不覆盖本地文件，而是在旁生成 `<stem>.conflict.<ext>` 冲突副本。
- CLI 入口：`sync-export --vault <dir> --out <snap.json>`、`sync-merge --vault <dir> --in <snap.json> [--base <base.json>]`

## 4. 声明式零 `eval` 插件清单

`crates/core-vault/src/plugins.rs` 仅从 `<vault>/.yundian/plugins/*.json` 读取静态 JSON 清单（上限 64 文件 / 64 KB / 50 条项，跳过符号链接与非法 ID）：

- 仅支持声明静态 Markdown `templates` 与 `commands` 片段，严禁任何 JS `eval`、`new Function` 或外部进程调用。
- 静态不变量门禁 `scripts/check_yundian_invariants.mjs` 第 14 条（`PLUGIN_NO_EVAL`）和第 15 条（`SERVICE_MODULAR_LAYOUT`）永久固化上述约束。
