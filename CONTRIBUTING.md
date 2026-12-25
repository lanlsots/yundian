# Contributing to Yundian

感谢关注并参与 Yundian（云点）！

## 基本约定

1. **保持 Markdown-First 与无损原则**：任何涉及 `.md` 修改的新功能都必须使用字节范围局部补丁（Span Patching），并附带 CRLF/LF 与非目标区域逐字节相等测试。
2. **禁止在 SQL 查询中拼接用户输入**：`core-query` 与 `core-search` 必须使用参数化绑定。
3. **无 UI 泄漏到 Core**：`crates/core-*` 不得引入 Tauri、WebView 或 GUI 框架依赖。
4. **提交前校验**：
   ```powershell
   cargo fmt --all -- --check
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   ```

## 双协议声明

向本项目提交的贡献默认同时基于 MIT 与 Apache-2.0 双协议授权（见 `LICENSE-MIT` 与 `LICENSE-APACHE`）。
