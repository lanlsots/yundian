<div align="center">

  <img src="apps/desktop/src/assets/yundian-logo.png" alt="Yundian Logo" width="160" height="160">

# Yundian（云点）

**本地优先 · Markdown-First · 开源知识库**

融合 Obsidian 的纯文本文件所有权与双链网络，以及 Notion 的斜杠菜单、块拖拽、多栏布局与强类型数据库（Table / Kanban）

<br>

  <img src="https://img.shields.io/github/actions/workflow_status/lanlsots/yundian/ci.yml?label=CI" alt="CI">
  <img src="https://img.shields.io/badge/Tauri-2.x-44d62c?logo=tauri" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-edition%202024-orange?logo=rust" alt="Rust">
  <img src="https://img.shields.io/badge/React-19-119393?logo=react" alt="React 19">
  <a href="LICENSE-MIT"><img src="https://img.shields.io/badge/License-MIT%20OR%20Apache--2.0-blue.svg" alt="License"></a>

</div>

---

## 简介

Yundian 是一款**开源、本地优先**的结构化笔记软件：

- 打开任意本地文件夹即可成为 Vault，所有笔记都是人类可读的 `.md` 文件；
- 派生 SQLite 索引默认存放在系统 AppData（按 Vault 路径哈希隔离），**绝不污染你的笔记目录与 Git 仓库**；
- 编辑采用**字节级无损写回**（Span Patching），保留未改动区域的缩进、注释、引号与 CRLF/LF 换行。

## 核心特性

### ✍️ 编辑器

- **CodeMirror 6 Live Preview**：写作即渲染，原生支持 **KaTeX 公式**与 **Mermaid 图表**
- **`/` 斜杠菜单**：类 Notion 的快捷块插入
- **块级拖拽**：基于 dnd-kit 的顶层块拖拽与跨栏移动
- **多栏布局**：开放语法 `:::columns`（2–4 栏），可视化调栏宽，宽度写回为局部字节补丁
- **Frontmatter 属性卡片**：点击即改，局部 Span Patch 写回，不触碰其余正文
- **Obsidian 语法兼容**：`[[wikilink|别名]]`、`[[笔记#标题]]`、`[[笔记#^块id]]`、`![[嵌入]]`、`#嵌套/标签`、Callout
- **图片剪贴板粘贴**：截图直接粘贴为本地资源文件
- 深浅双主题 + 跟随系统，中英文 i18n

### 🗄️ 数据库（`.ydbase.yaml`）

类 Notion 的**强类型数据库**，声明写进纯文本，随 Git 一起版本化：

```yaml
# Projects/_db.ydbase.yaml
schema_version: 1
id: projects-db
name: 项目进度库
source:
  folder: Projects            # Folder-as-DB：以文件夹为数据源
  include_subfolders: true
properties:
  status:   { type: select,  label: 状态, options: [ { value: doing, label: 进行中, color: blue } ] }
  priority: { type: number,  label: 优先级 }
  due:      { type: date,    label: 截止日期 }
  owner_doc:{ type: relation, label: 关联文档 }
views:
  - { id: main-table,  name: 表格视图, type: table,  columns: [title, status, due] }
  - { id: main-board,  name: 看板视图, type: kanban, group_by: status, card_fields: [priority, due] }
```

- 字段类型：`text / number / select / multi_select / checkbox / date / url / relation`
- 视图：`table` / `kanban`，支持排序、参数化 SQL 过滤（`and / or / eq / contains / gt / has_any …`）
- 支持**页内嵌入** `![[xxx.ydbase.yaml]]` 与**跨文件夹虚拟查询**
- 单元格编辑、新建行均经 schema 校验后写回为 Markdown 局部补丁

### 🕸️ 知识图谱

- **全局 / 局部图**：d3-force 力导向布局，按笔记中心 N 跳展开，可筛选方向与边类型（双链 / 嵌入 / Relation / 未解析断链）
- **路径探索**：任意两篇笔记之间的最短双链路径
- **智能建议**：按枢纽度 / 共现给出「你可能还想链接」的建议笔记
- **健康诊断**：孤岛笔记、断链统计与指标面板
- **图谱预设**：保存 / 管理常用图视图

### 🔍 全文检索

- 基于 SQLite **FTS5**：≥3 字中文走 `trigram`，1–2 字中文 `LIKE` 兜底
- `SearchEngine` 为可插拔 trait，后续可平滑接入 `tantivy-jieba`、`sqlite-vec` 等引擎

### 📊 工作台

可自定义 widget 仪表盘：核心统计、写作日历、趋势 / 柱状 / 饼图、双链分解、标签 Top、Hub 笔记、最近更新等，一眼掌握整库状态。

### 🗄️ 可靠性工程

| 能力 | 说明 |
|---|---|
| 无损写回 | 所有修改（属性、栏宽、重命名、双链插入）均为局部字节补丁，非目标区域逐字节不变 |
| 并发保护 | 保存携带 `expected_sha`，冲突即报，不静默覆盖 |
| 文件监听 | 外部变更实时推送，自带 Echo 回环抑制 |
| 增量索引 | SQLite WAL 增量更新 + 一键全量重建 + 断链重解析 |
| 安全边界 | 外链仅放行 `http / https / mailto`，路径遍历严格拒绝 |

## 架构

核心以 **无 UI 依赖的 Rust Workspace** 组织，桌面壳、未来 CLI / MCP Server 均可复用：

```mermaid
flowchart TB
    subgraph UI["apps/desktop · React 19 + Tauri 2"]
        ED["编辑器<br/>CodeMirror 6 / 斜杠菜单 / 块拖拽"]
        DB["数据库<br/>Table / Kanban"]
        GF["知识图谱<br/>d3-force"]
        WB["工作台 / 搜索 / 设置"]
    end

    UI -->|"Tauri IPC（JSON）"| SVC

    subgraph CORE["Rust Core（零 UI 依赖）"]
        SVC["src-tauri · 命令与服务层"]
        CM["core-model<br/>领域模型 / DTO"]
        CP["core-parser<br/>字节偏移解析 / 双链 / 标签 / columns"]
        CV["core-vault<br/>Vault / 无损 Span Patcher / 监听"]
        CI["core-index<br/>SQLite WAL 索引 / 反向链接"]
        CQ["core-query<br/>.ydbase 解析 / 参数化 SQL"]
        CS["core-search<br/>FTS5 / 可插拔 SearchEngine"]
        CG["core-graph<br/>图构建 / 路径 / 建议 / 健康"]
    end

    SVC --> CM & CP & CV & CI & CQ & CS & CG
```

## 性能基准测试报告

所有数据均为本机 **Release 编译**实测结果（无模拟值、无 cherry-pick），克隆仓库后可直接运行 `src-tauri/examples/perf_report.rs` 复现。

### 测试环境

| 项目 | 配置 |
| --- | --- |
| CPU | 12th Gen Intel Core i7-12700（12C / 20T） |
| 内存 | 31.6 GB |
| 操作系统 | Windows 11 专业版（10.0.26300） |
| 工具链 | `rustc 1.100.0` / `cargo 1.100.0` / `Node.js v26.15.1` |
| 构建与采样 | `--release`（`opt-level=3`），预热后多轮采样，报告 `p50` / `p95` / `min` |
| 合成数据集 | 1,000 篇含 Frontmatter、双链、`key::` 语义关系、标签、`:::columns` 与代码块的笔记（`451.28 KB`，解析出 `3,000` 条链接） |

### 核心指标一览

| 维度 | 实测指标 |
| --- | --- |
| 安装包体积（NSIS） | **6.07 MB**（`6,364,420` B） |
| 免安装可执行文件 | **16.49 MB**（`17,293,824` B） |
| 无损局部补丁（Frontmatter / 双链重命名） | **29.3 µs / 29.9 µs**（p50，约 3.4 万次/秒） |
| 全文检索（1,000 篇，FTS5 / 中文 3 字 / 2 字） | **1.04 ms / 1.29 ms / 3.00 ms**（p50） |
| 真实个人知识库解析（271 篇 `.md`，6.50 MB，只读） | **123.54 ms**（p50，吞吐 **52.6 MB/s**） |
| 工作台全库统计（1,000 篇） | **6.41 ms**（p50） |
| 编辑器大文档 `WeakMap` 缓存命中（189.70 KB / 8,557 行） | **0.031 µs**（冷解析 `12.23 ms`） |

### Rust 核心层 Release 实测明细

| 模块 | 测试项 | `p50` | `p95` | `min` | 备注 |
| --- | --- | ---: | ---: | ---: | --- |
| `core-parser` | 1,000 篇结构化笔记解析（合计） | 36.36 ms | 41.19 ms | 30.85 ms | 吞吐 `11.61 MB/s`（高标记密度） |
| `core-parser` | 89.60 KB 大文档解析（1,350 spans） | 3.51 ms | 5.83 ms | 2.72 ms | 单次全量字节偏移解析 |
| `core-parser` | 真实知识库 271 篇 `.md`（6.50 MB） | 123.54 ms | 153.19 ms | 117.73 ms | 只读聚合，约 `52.6 MB/s` |
| `core-vault` | Frontmatter 单字段无损补丁 | 29.3 µs | 43.6 µs | 26.3 µs | 保留注释、引号与换行 |
| `core-vault` | 双链重命名补丁 | 29.9 µs | 61.3 µs | 26.3 µs | 保留别名、标题/块锚点与代码块 |
| `core-index` | 1,000 篇磁盘全量重建（SQLite WAL） | 2,054.95 ms | — | — | 单次测量，`487 notes/s`，含 3,000 条链接 |
| `core-index` | 增量同步（1,000 篇中修改 1 篇） | 15.33 ms | 16.32 ms | 14.04 ms | 含磁盘原子写入 + WAL 同步 |
| `core-index` | 工作台统计聚合 `load_writing_stats` | 6.41 ms | 7.86 ms | 5.55 ms | 字数/词数/日期/关系构成全量聚合 |
| `core-search` | 关键词检索（`Note0420`） | 1.04 ms | 2.38 ms | 808.2 µs | FTS5 trigram |
| `core-search` | 中文 3 字检索（`知识库`） | 1.29 ms | 2.92 ms | 1.01 ms | FTS5 trigram |
| `core-search` | 中文 2 字检索（`云点`） | 3.00 ms | 6.10 ms | 2.08 ms | `LIKE` 兜底策略 |
| `core-query` | 数据库 Table 视图（1,000 篇 + 排序 + 关联） | 75.25 ms | 87.35 ms | 68.00 ms | `.ydbase.yaml` 参数化查询 |
| `core-query` | 数据库 Kanban 视图（1,000 篇分组） | 79.60 ms | 102.00 ms | 71.64 ms | 按 `status` 分组 |
| `core-graph` | 健康诊断 `compute_health_report` | 48.20 ms | 52.70 ms | 42.69 ms | 孤岛 / 无出链 / 断链 / 歧义 |
| `core-graph` | 智能关联建议 `suggest_for_note` | 72.40 ms | 79.75 ms | 66.20 ms | 共引 + 共享标签 + 关系 |
| `core-graph` | 全局图谱 `build_graph`（PageRank + 介数 + 聚类） | 74.54 ms | 80.40 ms | 67.23 ms | 1,000 节点 / ~3,000 条解析链接 |
| `core-graph` | 最短路径探索 `find_paths` | 78.39 ms | 95.20 ms | 66.99 ms | 含路径上下文回查 |

```mermaid
xychart-beta
    title "1,000 Notes Core Latency (p50, ms — lower is better)"
    x-axis ["FTS EN", "FTS 3C", "FTS 2C", "Doc 90K", "Stats", "Inc Sync", "Parse 1k", "Health", "Suggest", "Graph", "Table", "Paths", "Kanban"]
    y-axis "ms" 0 --> 90
    bar [1.04, 1.29, 3.00, 3.51, 6.41, 15.33, 36.36, 48.20, 72.40, 74.54, 75.25, 78.39, 79.60]
```

### 前端编辑器缓存（`WeakMap`）

在 `189.70 KB`、`8,557` 行、`950` 个嵌套代码块的压力文档上（Node.js v26.15.1）：

- **冷解析（`buildEditorDocCache`）**：`p50 = 12.23 ms`（`p95 = 16.21 ms`）
- **热命中（`getCachedEditorDoc`，光标移动不改动文档时）**：平均 `0.031 µs`（O(1) 缓存命中，避免每次选区变化重扫全文）

### 工程观察与后续优化点

- **为什么图谱四项操作都集中在 ~48–78 ms？** 瓶颈主要不在图算法本身，而在于每次调用都会从 SQLite 重新读取并反序列化全量节点与正文。后续引入按索引版本号失效的内存图快照缓存后，路径探索与建议预计可进一步压至亚毫秒～数毫秒级。
- **为什么 1,000 篇合成笔记解析吞吐是 `11.61 MB/s`，而真实 Vault 达到 `52.6 MB/s`？** 合成测试把 Frontmatter、`:::columns`、代码块与双链高密度压进单篇 ~460 B 的文件里，而真实长文 Markdown 的正文占比更高。
- **全量重建（`2,055 ms`）**：主要耗时在磁盘原子文件读取、SQLite WAL 落盘与 FTS5 trigram 倒排索引构建；日常编辑仅走增量同步（`15.33 ms` p50）。

### 复现命令

```powershell
# 合成 1,000 篇 Vault 基准
cargo run --release -p yundian-desktop --example perf_report

# 可选：附带只读解析任意本地 Vault（仅输出汇总统计，不读写笔记内容）
cargo run --release -p yundian-desktop --example perf_report -- --vault "D:\path\to\your\vault"
```

## 快速开始

**环境要求**：Rust（stable，edition 2024）+ Node.js ≥ 22

```powershell
# 1. 安装前端依赖
npm --prefix apps/desktop ci

# 2. 桌面开发模式（热重载）
cargo tauri dev

# 3. 生产构建（NSIS 安装包）
cargo tauri build
```

**本地校验**（与 CI 一致）：

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm --prefix apps/desktop run typecheck
npm --prefix apps/desktop test
```

## 项目结构

```
├── apps/desktop/        # React 19 + Vite 前端（编辑器 / 图谱 / 数据库 / 工作台）
├── crates/
│   ├── core-model/      # 领域模型与共享 DTO（零 IO 依赖）
│   ├── core-parser/     # UTF-8 字节偏移解析器
│   ├── core-vault/      # Vault 管理 / 无损补丁 / 文件监听
│   ├── core-index/      # SQLite WAL 派生索引
│   ├── core-query/      # .ydbase.yaml 数据库引擎
│   ├── core-search/     # FTS5 全文检索（可插拔）
│   └── core-graph/      # 图谱构建 / 路径 / 健康诊断
├── src-tauri/           # Tauri 2 桌面壳与命令层
└── tests/fixtures/      # 样本 Vault（含示例笔记与数据库）
```

## 路线图

- [x] M0–M2：Tauri 桌面壳、Live Preview 编辑器、斜杠菜单、块拖拽、多栏布局、`.ydbase` 数据库、双链重命名、中文全文检索、图谱与工作台
- [ ] 可插拔搜索引擎：`tantivy-jieba` 中文分词 + `sqlite-vec` 向量检索
- [ ] CLI / MCP Server 复用 Core Workspace
- [ ] 更多数据库字段类型与视图（画廊 / 时间线）

> 当前版本 **v0.1.0**，欢迎提交 Issue 与 PR。

## 参与贡献

开发约定（无损补丁、参数化 SQL、Core 零 UI 依赖等）详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## License

Dual-licensed under either of [MIT License](LICENSE-MIT) or [Apache License, Version 2.0](LICENSE-APACHE) at your option.
