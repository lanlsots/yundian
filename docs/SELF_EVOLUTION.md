# Yundian 自我递归进化架构（Self-Evolution Guide）

Yundian 的「自我递归进化」由两层闭环组成：**知识库自身的语义进化闭环**（让笔记越写越聪明）和 **工程与产品自身的度量进化闭环**（让软件越迭代越好用）。

---

## 1. 知识库自身递归进化（Knowledge Self-Evolution）

```mermaid
flowchart LR
    A["全库扫描 & IndexStore WAL"] --> B["GraphSnapshot 内存快照"]
    B --> C["健康体检与四维评分<br/>(连通 / 内聚 / 完整 / 元数据)"]
    C --> D["本地 TF-IDF 语义引擎<br/>发现孤岛隐藏关联与缺口概念"]
    D --> E["一键无损应用（Span Patch）<br/>或通过 MCP Agent 自动补全"]
    E --> F["generation 自增失效缓存<br/>重算分数 ΔScore"]
    F --> C
```

- **零外部 API / 零模型下载**：`crates/core-graph/src/semantic.rs` 内置纯 Rust 的中英文（CJK bigram + ASCII 词项）TF-IDF 余弦相似度索引，完全离线运行。
- **可量化健康分（0–100）**：
  - **连通度（35%）**：非孤岛笔记占比
  - **内聚度（25%）**：平均每篇有效双链密度（目标 ≥ 2.5 条/篇）
  - **完整度（20%）**：未创建概念缺口（ghost nodes）控制率
  - **元数据（20%）**：含标签笔记覆盖率
- **闭环动作**：在知识图谱「健康体检雷达」或通过 `yundian-cli evolve-audit` 获取最高收益动作（`link_semantic` / `create_ghost` / `open_dead_end`），应用后立即刷新 `GraphSnapshot` 并输出可核验分差（如 `健康分 68 → 74（+6）`）。

---

## 2. 通过 `yundian-cli` 与 MCP Server 让 AI Agent 持续进化你的知识库

构建 CLI：

```powershell
cargo build --release -p yundian-cli
```

常用命令：

```powershell
# 查看全库结构与健康分（JSON）
yundian-cli health --vault "D:\path\to\vault"

# 生成可读的 Markdown 递归进化审计报告
yundian-cli evolve-audit --vault "D:\path\to\vault"

# 全文检索（FTS5 trigram + 2 字中文 LIKE 兜底）
yundian-cli search --vault "D:\path\to\vault" --query "知识图谱"

# 智能语义推荐与未链接提及
yundian-cli suggest --vault "D:\path\to\vault" --note "Inbox/笔记.md"

# 启动本地 stdio MCP Server（JSON-RPC 2.0）
yundian-cli mcp --vault "D:\path\to\vault"
```

### MCP 客户端配置示例（Antigravity / Claude Desktop / Cursor）

```json
{
  "mcpServers": {
    "yundian": {
      "command": "E:\\python\\yundian\\target\\release\\yundian-cli.exe",
      "args": ["mcp", "--vault", "D:\\path\\to\\your\\vault"]
    }
  }
}
```

暴露的工具：
- `yundian_list_notes`：列出库内全部 Markdown 笔记与数据库
- `yundian_read_note`：读取单篇原文与 `content_sha`
- `yundian_create_note`：安全新建笔记（拒绝路径穿越）
- `yundian_patch_frontmatter`：字节级无损修改 Frontmatter 字段
- `yundian_search`：中文/英文混合全文检索（含 `#heading` 命中标题）
- `yundian_graph_health`：输出健康分、四维指标与排序后的进化建议
- `yundian_graph_suggest`：返回某篇笔记的语义相似推荐与未链接提及
- `yundian_graph_paths`：两篇笔记间的最短语义/双链路径
- `yundian_db_list` / `yundian_db_query`：查询 `.ydbase.yaml` 结构化视图

> 建议给 Agent 的递归提示词循环：
> `调用 yundian_graph_health → 取 priority 最高的 3 条建议 → 用 yundian_read_note 核实上下文 → 用 yundian_create_note / yundian_patch_frontmatter 做最小无损改进 → 再次调用 yundian_graph_health 校验分差 ΔScore > 0`。

---

## 3. 程序与工程自身的递归进化闭环（Modify → Verify → Keep/Discard）

每次迭代都必须通过以下硬门槛，只有**功能正确性不变 + 安全性不回退 + 至少一项体验或性能指标可测提升**的改动才能保留：

1. **格式与静态检查**：`cargo fmt --all -- --check`、`cargo clippy --workspace --all-targets -- -D warnings`、`tsc --noEmit`
2. **正确性与不变量测试**：`cargo test --workspace`（含属性测试与对抗安全测试）+ `vitest run`
3. **性能回归门槛**：`cargo run --release -p yundian-desktop --example perf_report`（跟踪解析吞吐、FTS5 p50、`GraphSnapshot` 缓存延迟）
4. **端到端与视觉审计**：Playwright 全回归（0 console/page error，900×600 无水平溢出）+ 深浅双主题截图审查
5. **真机冒烟**：启动 `yundian-desktop.exe` 记录首窗出现耗时并发送 `WM_CLOSE` 验证干净退出
