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

- **CodeMirror 6 Live Preview**：写作即渲染，原生支持 **KaTeX 公式**与 **Mermaid 图表**（含流程图、时序图、思维导图、甘特图、饼图、状态图、ER 图等），非焦点行自动隐藏语法标记，并保护中文 IME 预编辑态
- **三模式无损切换**：`实时 / 源码 / 纯阅读`（`Ctrl+Shift+M`），基于 CodeMirror `Compartment` 动态切换，不销毁编辑器实例、不丢失撤销栈
- **页内查找与替换**：`Ctrl+F` / `Ctrl+H`（`@codemirror/search`），支持中英文界面与深浅双主题高亮
- **专注写作模式**：`Ctrl+\` 一键隐藏左右外侧栏，沉浸写作
- **排版与语法辅助**：可视化语法工具栏、内容区可配置左/右侧大纲、`/` 斜杠菜单（含模板动态注入）、顶层块拖拽重排与跨栏移动
- **多栏布局**：开放语法 `:::columns`（2–4 栏），可视化拖拽分隔线调栏宽，宽度写回为局部字节补丁
- **Frontmatter 属性卡片**：点击即改，局部 Span Patch 写回，不触碰其余正文
- **Obsidian 语法兼容**：`[[wikilink|别名]]`、`[[笔记#标题]]`、`[[笔记#^块id]]`、`![[嵌入]]`、`#嵌套/标签`、Callout 卡片、`key:: [[关联]]` 内联语义双链
- **图片剪贴板粘贴**：截图直接粘贴为本地资源文件
- 深浅双主题 + 跟随系统，中英文 i18n

### 📄 独立 Markdown 阅读与工作区

- **单篇 `.md` / `.markdown` 秒开编辑**：无需先创建知识库，支持 `Ctrl+O`、欢迎页按钮、命令面板或直接双击打开；顶栏一键「打开所在目录作为知识库」
- **默认阅读器关联**：NSIS 安装包原生声明 `.md` / `.markdown` 关联；设置页亦支持免管理员写入当前用户 `HKCU` 注册表并一键跳转 Windows 默认应用设置确认
- **单实例转发**：基于 `tauri-plugin-single-instance`，双击打开新文件时自动复用已有窗口新标签并置前
- **欢迎页「跳过」& 全局原生拖拽**：无项目时可跳过直达空白工作区（随时进入设置或拖入文件）；支持在欢迎页、空白区、独立阅读与 Vault 内直接拖入 `.md` / `.markdown` 文件或文件夹（基于 Rust `WindowEvent::DragDrop` 真实 OS 事件校验与白名单授权）
- **侧边栏文件树**：实时筛选框、A–Z / Z–A / **修改时间降序**三态排序、全部折叠、跨文件夹拖拽移动（可选自动同步全库双链）、右键上下文菜单
- **标签页、分屏与会话记忆**：未保存蓝点 / 冲突黄点、中键关闭与右键菜单（关闭其他 / 关闭右侧 / 右侧分屏打开）；支持笔记只读预览 / 数据库 / 图谱左右分屏对照；按 Vault 持久化标签、分屏、目录展开状态与侧栏布局；支持前进 / 后退导航历史（`Alt+←/→` 及鼠标侧键）

### 🗂️ 知识工作流（日记 / 模板 / 回收站 / 命令面板）

- **每日笔记（Daily Notes）**：支持自定义日记目录（默认 `Daily`），通过 `Ctrl+Shift+D`、侧栏按钮、命令面板或工作台日历空日期一键创建/打开
- **模板系统（Templates）**：扫描模板目录（默认 `Templates`），支持 `{{date}}` / `{{time}}` / `{{title}}` 变量替换；存在 `daily.md` / `日记.md` 时新建日记自动套用，`/` 斜杠菜单可动态插入模板
- **可视化回收站**：软删除至 `.yundian-trash/` 并通过 `.manifest.json` 记录原路径，支持列表查看、一键恢复（遇重名自动追加 `(recovered)` 后缀）、单条彻底删除与清空
- **命令面板增强（`Ctrl+K`）**：零输入展示最近打开笔记与常用命令，支持 `>` 命令实时模糊过滤、`tag:` / `path:` / `>` 快捷筛选胶囊、安全转义 `<mark>` 命中高亮，以及搜索结果直接跳转匹配 **`#heading` 标题锚点**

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
- 视图：`table` / `kanban` / **`gallery`（画廊卡片）** / **`calendar`（月历视图，按状态着色 + 点击日期建记录）**，支持**列头循环排序**、可视化**条件筛选栏**（直连 `core-query` 参数化 SQL：`and / or / eq / contains / gt / has_any …`）
- **可视化 Schema 编辑**：无需手改 YAML，即可通过弹窗增删改属性（含 `select` 彩色选项）及管理 Table / Kanban 视图与 `group_by`；表格末列支持 `+` 快速新增属性、行悬停移入回收站
- 支持**页内嵌入** `![[xxx.ydbase.yaml]]` 与**跨文件夹虚拟查询**
- 单元格编辑、新建行均经 schema 校验后写回为 Markdown 局部补丁

### 🕸️ 知识图谱

- **全局 / 局部图**：d3-force 力导向布局，按笔记中心 N 跳展开，可筛选方向与边类型（双链 / 嵌入 / Relation / 未解析断链）
- **路径探索**：任意两篇笔记之间的最短双链路径
- **智能建议**：按枢纽度 / 共现给出「你可能还想链接」的建议笔记
- **知识健康与递归进化闭环**：内置 **0–100 四维健康分**（连通度 / 内聚度 / 完整度 / 元数据）与纯 Rust 零依赖 **中英文 TF-IDF 语义相似度引擎**；支持**语义相似虚线边**、**时间演化回放**（按修改日期回放知识网络生长）、**SVG / 高清 PNG 导出**，以及「一键应用建议 → 自动失效快照 → 实时展示健康分差 `ΔScore`」的递归进化闭环
- 详见 [docs/SELF_EVOLUTION.md](docs/SELF_EVOLUTION.md)（含 `yundian-cli` 与本地 `stdio` MCP Server 接入配置）
- **图谱预设**：保存 / 管理常用图视图

### 🔍 全文检索

- 基于 SQLite **FTS5**：≥3 字中文走 `trigram`，1–2 字中文 `LIKE` 兜底
- `SearchEngine` 为可插拔 trait，后续可平滑接入 `tantivy-jieba`、`sqlite-vec` 等引擎

### 📊 工作台

可自定义拖拽布局的 widget 仪表盘：核心统计、写作日历热力图（点击空日期可一键创建当日日记）、趋势 / 柱状 / 饼图、双链构成、标签 Top、Hub 笔记、最近更新等，一眼掌握整库状态。侧边栏还内置 **5 套可切换文件图标风格**。

### 🗄️ 可靠性工程

| 能力 | 说明 |
|---|---|
| 瞬时启动 | 移除阻塞启动动画，同步读取主题偏好 + 并行初始化 + 懒加载图谱/工作台/数据库/分屏模块，原生窗口约百毫秒级可见 |
| 无损写回 | 所有修改（属性、栏宽、重命名、双链插入）均为局部字节补丁，非目标区域逐字节不变 |
| 并发与退出保护 | 保存携带 `expected_sha` 冲突即报；窗口关闭前 `onCloseRequested` 自动 flush 未保存改动（含 `1500ms` 超时兜底与权限校验，不锁死关闭按钮） |
| 独立文件安全模型 | 独立 `.md` 仅允许 OS 启动参数、单实例转发、系统文件选择器与真实 `WindowEvent::DragDrop` 批准的规范化路径进入白名单 |
| 文件监听 | 外部变更实时推送，自带 Echo 回环抑制 |
| 回收站与增量索引 | `.yundian-trash/.manifest.json` 路径穿越防护；SQLite WAL 增量更新 + 一键全量重建 + 断链重解析 |
| 安全边界 | 外链仅放行 `http / https / mailto`，路径遍历与 Windows 保留名严格拒绝 |

### ⌨️ 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+K` / `Ctrl+P` | 打开搜索与命令面板 |
| `Ctrl+O` | 打开单篇 `.md` / `.markdown` 文件 |
| `Ctrl+F` / `Ctrl+H` | 页内查找 / 替换 |
| `Ctrl+Shift+M` | 循环切换 实时 / 源码 / 纯阅读 模式 |
| `Ctrl+\` | 切换专注写作模式 |
| `Ctrl+Shift+D` | 打开或创建今日日记 |
| `Ctrl+Shift+G` | 打开知识图谱 |
| `Ctrl+Shift+H` | 打开工作台 |
| `Ctrl+,` | 打开设置（主题、图标、大纲位置、默认 `.md` 阅读器、手动检查更新等） |
| `Ctrl+/` | 打开快捷键速查面板 |
| `Alt+←` / `Alt+→`（或鼠标侧键） | 标签浏览历史后退 / 前进 |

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
| 安装包体积（NSIS） | **6.07 MB**（`6,364,420` B，`v0.1.0` 基准时点；当前最新开发构建 **6.27 MB** / `6,573,609` B） |
| 免安装可执行文件 | **16.49 MB**（`17,293,824` B，`v0.1.0` 基准时点；当前最新开发构建 **16.89 MB** / `17,709,568` B） |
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

### 图谱内存快照缓存优化对比（`GraphSnapshot`，1,000 篇合成 Vault，p50）

| 图谱操作 | 优化前（每次反序列化 SQLite） | 优化后（`GraphSnapshot` 内存缓存） | 提速 |
| --- | ---: | ---: | ---: |
| `compute_health_report` | `50.08 ms` | **`800.9 µs`** | **62.5×** |
| `build_graph`（PR+Betw+聚类） | `119.88 ms` | **`23.68 ms`** | **5.1×** |
| `suggest_for_note` | `74.88 ms` | **`24.39 ms`** | **3.1×** |
| `find_paths` | `72.26 ms` | **`27.72 ms`** | **2.6×** |

### 工程观察

- **图谱快照缓存落地效果**：通过 `IndexStore::generation()` 驱动 `GraphSnapshot` 缓存/失效后，已彻底消除重复读取 SQLite 的开销；健康诊断降至亚毫秒级（`800.9 µs`），全局图谱/建议/路径提升 **2.6×–5.1×**。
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
├── apps/desktop/        # React 19 + Vite 前端（编辑器 / 图谱 / 数据库 / 工作台 / 分屏）
│   └── src/
│       ├── components/  # Editor / Database(SchemaModal) / Graph / Workbench / Split / Modals(TrashModal)
│       └── store/       # useAppStore / templates / workspaceSession
├── crates/
│   ├── core-model/      # 领域模型与共享 DTO（零 IO 依赖）
│   ├── core-parser/     # UTF-8 字节偏移解析器
│   ├── core-vault/      # Vault 管理 / 无损补丁 / 文件监听
│   ├── core-index/      # SQLite WAL 派生索引
│   ├── core-query/      # .ydbase.yaml 数据库引擎
│   ├── core-search/     # FTS5 全文检索（可插拔）
│   ├── core-graph/      # 图谱构建 / 路径 / TF-IDF 语义引擎 / 健康分与进化建议
│   └── yundian-cli/     # 无头 CLI 与本地 stdio MCP Server（JSON-RPC 2.0）
├── src-tauri/           # Tauri 2 桌面壳（单实例转发 / 原生拖拽 / HKCU 文件关联 / IPC 命令层）
└── tests/fixtures/      # 样本 Vault（含示例笔记与数据库）
```

## 变更日志（Changelog）

### v0.5.0（2026-12-27）

#### 新增与架构升级
- **模块化拆分（零行为变更）**：`src-tauri/src/service.rs` 拆分为 `service/{mod,notes,standalone,media,database,graph,helpers}.rs`；提取零 DOM 的 `Editor/inlineRules.ts`（独立单测捕获并修复了 `~~a~b~c~~` 删除线正则边界 Bug）以及 `store/{types,storage}.ts`。架构详情见 [docs/ARCHITECTURE_V05.md](docs/ARCHITECTURE_V05.md)。
- **可插拔 256 维本地语义向量索引**：`core-search/src/vector.rs` 新增可重建的 SQLite `note_vectors` 表与 `Embedder` trait（默认零依赖 `HashEmbedder`，FNV-1a 确定性 L2 归一化特征哈希），并新增 `yundian-cli semantic-search`。
- **快照式离线同步基础**：`core-vault/src/sync.rs` 提供确定性 JSON 快照导出（`blake3` 哈希）与三路无损合并（分歧生成 `.conflict.<ext>` 副本，严拒路径穿越），新增 `yundian-cli sync-export` / `sync-merge`。
- **声明式零 `eval` 插件清单**：`core-vault/src/plugins.rs` 安全加载 `<vault>/.yundian/plugins/*.json`（限 64 文件 / 64 KB / 50 项，跳过非法 ID 与符号链接），暴露 `plugins_list` IPC、`yundian-cli plugins` 并在设置页展示已加载清单。
- **测试与不变量门禁扩展**：补齐 `core-query`、`yundian-cli`、`inlineRules.test.ts` 测试覆盖；静态不变量门禁增至 **15/15**（新增 `PLUGIN_NO_EVAL` 与 `SERVICE_MODULAR_LAYOUT`）。

### v0.4.0（2026-12-27）

#### 新增
- **Obsidian / Notion 只读导入向导**：支持导入 Obsidian Vault、Notion 导出目录（自动剥离 32 位 Hex ID 后缀）与 Notion CSV 数据库（RFC 4180 解析，转为 `.ydbase.yaml` 与每行独立 `.md` 笔记，使用 `serde_yaml_ng` 安全序列化）；全程只读源目录、跳过 `.obsidian`/`.trash`/`.git`/`node_modules`、路径穿越防护并统一导入至 `Imported/<name>/`（附冲突重命名后缀与 25 MB 附件上限）。
- **数据库 Formula 计算字段与列底部聚合**：`core-query` 新增零 `eval` 递归下降公式求值器（支持 `{field}`、四则运算、比较、`if/round/abs/min/max/len`、深度限制 32 与除零安全回退 `Null`），拒绝直接编辑公式列；表格视图底部新增可点击切换统计维度的聚合行（计数 / 非空 / 求和 / 均值 / 最小 / 最大 / 完成率）。
- **混合检索 Reranker**：`core-search` 在 FTS5 与 `LIKE` 回退路径均加入纯 Rust 标题/路径加权与 CJK bigram 匹配重排。
- **真实二进制端到端脚本**：新增 `scripts/e2e_real_vault.ps1`，在临时 Vault 上对 `yundian-cli.exe` 子命令与实时 `stdio` MCP JSON-RPC 2.0（含路径穿越拦截）执行真实端到端回归。

### v0.3.0（2026-12-27）

#### 新增
- **M3 语义与演化闭环**：本地离线 TF-IDF 语义引擎（CJK bigram + ASCII 余弦相似度）、图谱四维健康分（0–100）与一键进化动作、图谱时间演化回放条、语义虚线边、SVG / 2× PNG 导出、数据库画廊（Gallery）与日历（Calendar）视图、侧栏按修改时间排序、命令面板 `#heading` 标题直达跳转。
- **`yundian-cli` 与本地 stdio MCP Server**：无头 CLI（`stats`/`search`/`read`/`create`/`health`/`suggest`/`evolve-audit`/`mcp`）及 10 个 JSON-RPC 2.0 工具。
- **工程防回归 Harness**：`scripts/check_yundian_invariants.mjs`（13 条静态不变量门禁，接入 CI）、`control-yundian` Skill、`Stop` 生命周期钩子与 `AGENTS.md` 契约。

#### 修复与优化
- **Callout 7 色系与视觉打磨**：修复 `tokens.css` 重复 `.yd-lp-callout` 规则覆盖变体配色的问题；区分 `note`（文档图标）与 `info`（信息图标）及浅色/深色底色；优化标题与 Callout 间距。
- **智能回车（`runSmartEnter`）**：在 Callout 标题行按 `Enter` 保留标题并跳转正文占位，支持 Callout/引用/待办/无序/有序列表续行与空行退出。
- **嵌套行内语法与稳定性**：拆分 `noItalicSpans` 与 `strikeSpans`，修复加粗内 `==高亮==` / `[[双链]]` / `` `code` `` 及 `~~a~b~c~~` 边界解析；修复 `App.tsx` 内联回调导致每次按键触发 `Compartment.reconfigure` 抖动问题；新增 React `ErrorBoundary` 兜底防止白屏；`RangeSetBuilder` 补齐 `startSide`/`endSide` 排序与越界保护；异步 Mermaid 与复制回调补齐 `isConnected` 守卫。
- **大纲与弹窗易用性**：工具栏新增常驻 `tb-outline` 大纲开关按钮并移除右侧栏冗余大纲 Tab；4 个弹窗（`TrashModal`/`SettingsModal`/`ShortcutsModal`/`SchemaModal`）补齐 `Escape` 关闭。
- **首包拆分与版本单一真相源**：Vite `manualChunks` 拆分 Mermaid / KaTeX / CodeMirror / React / Lucide；消除 `DatabaseView.tsx` 动静态混用警告；版本号通过 `__APP_VERSION__` 统一由 `package.json` 注入。

### v0.2.0（2026-12-25）

#### 新增
- **独立 `.md` / `.markdown` 阅读器与默认文件关联**：`bundle.fileAssociations`、`HKCU` 免管理员一键注册（`file_assoc_status` / `file_assoc_register`）、`tauri-plugin-single-instance` 冷/热双击转发、`Ctrl+O` 选择器、白名单 `standalone_read` / `standalone_save` 及「打开所在目录作为知识库」。
- **欢迎页「跳过」与全局原生拖拽打开**：欢迎页新增「跳过，先直接进入」直达无侧栏空白工作区；后端接入 `WindowEvent::DragDrop` 识别 `.md`/`.markdown` 文件与文件夹，前端新增全局实心底虚线拖拽遮罩与跨页 Toast；命令面板补充「打开本地 Vault」。
- **编辑器与浏览体验（P0）**：`@codemirror/search` 页内查找替换（`Ctrl+F` / `Ctrl+H`）、`Compartment` 三模式切换（实时 / 源码 / 阅读，`Ctrl+Shift+M`）、专注模式（`Ctrl+\`）、按 Vault 持久化会话、前进/后退导航历史（`Alt+←/→` 及鼠标侧键）、侧栏筛选/排序/折叠/拖拽移动/右键菜单、标签页脏状态点/中键关闭/右键菜单及左右分屏对照（`SecondaryPane`）。
- **知识工作流与数据库可视化（P1）**：可视化回收站（`trash_list` / `trash_restore` / `trash_purge` + `TrashModal`，含路径穿越防护与重名恢复后缀）、每日笔记（`Daily/YYYY-MM-DD.md`，`Ctrl+Shift+D`）与模板系统（`Templates/` + `{{date}}`/`{{time}}`/`{{title}}` + `/` 菜单动态注入）、命令面板重构（`>` 命令过滤、最近打开、`tag:`/`path:` 胶囊、`<mark>` 命中高亮）、数据库 `SchemaModal`、表头排序、末列 `+` 新增属性、行悬停删除与参数化 SQL 条件筛选栏。

#### 变更与修复
- **瞬时启动优化**：移除 `SplashScreen`，`index.html` 同步读取主题偏好，`GraphView` / `WorkbenchView` / `DatabaseView` / `SecondaryPane` 改为 `React.lazy` 按需加载，`boot()` 并行非阻塞读取设置与待打开外部文件。
- **修复无法关闭窗口 Bug**：在 `src-tauri/capabilities/default.json` 补齐 `"core:window:allow-close"` 与 `"core:window:allow-destroy"`，并加固 `App.tsx` `onCloseRequested`（`disposed`、`allowForceClose`、`1500ms` 保存超时与 `close()` 兜底）。
- **细节与回归修复**：修复窄分屏下 `.yd-outline-fab` 与查找面板重叠、右键数据库分屏误切主标签、工作台图表暗色对比度与 React key 警告、命令面板 `>` 模式过滤失效、`take_pending_external_files` 空值防护、拖拽遮罩透底与空白工作区按钮换行等问题。

### v0.1.0（2026-12-25）

- 首个开源版本发布：M0–M2 桌面壳、Live Preview、斜杠菜单、块拖拽、多栏布局、`.ydbase` 数据库、双链重命名、中文全文检索、语义知识图谱、工作台统计与 5 套文件图标、Release 基准测试报告与 Windows CI/Release 工作流。

## 路线图

- [x] M0–M2：Tauri 桌面壳、Live Preview 编辑器、斜杠菜单、块拖拽、多栏布局、`.ydbase` 数据库、双链重命名、中文全文检索、图谱与工作台
- [x] P0 核心体验：页内查找替换、三模式无损切换、专注模式、会话记忆与导航历史、侧栏增强、标签右键与左右分屏对照
- [x] P1 工作流闭环：可视化回收站、每日笔记与模板、命令面板增强、数据库 Schema 可视化编辑/排序/筛选
- [x] 桌面集成：`.md` / `.markdown` 默认文件关联、独立阅读模式、欢迎页跳过、全局原生拖拽打开与无启动页秒开
- [x] P2 体验打磨：图谱内存快照缓存、可拖拽面板宽度、外部图片拖入、HTML/PDF/MD 导出、快捷键速查面板、手动检查更新
- [x] M3 核心能力：本地 TF-IDF 语义检索/相似边、图谱时间演化回放与 SVG/PNG 导出、数据库画廊与日历视图、`yundian-cli` 与本地 `stdio` MCP Server、递归进化健康评分闭环
- [x] 小细节补齐：侧栏按修改时间排序、命令面板匹配 `#heading` 标题跳转
- [x] 导入与公式计算：Obsidian / Notion 只读导入向导、`Formula` 计算字段与数据库底部聚合、混合检索 Reranker、真实二进制 CLI+MCP 端到端测试
- [x] 架构与生态基础（v0.5.0）：`service/` / `inlineRules.ts` / `store/` 模块化拆分、256 维可插拔本地向量索引、快照式三路同步基础、声明式零 `eval` 插件清单
- [ ] 可插拔重型后端与高级协作：`tantivy-jieba` + `sqlite-vec` 外部嵌入、`Rollup`、实时 P2P 同步

> 当前版本 **v0.5.0**，欢迎提交 Issue 与 PR。

## 参与贡献

开发约定（无损补丁、参数化 SQL、Core 零 UI 依赖等）详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## License

Dual-licensed under either of [MIT License](LICENSE-MIT) or [Apache License, Version 2.0](LICENSE-APACHE) at your option.
