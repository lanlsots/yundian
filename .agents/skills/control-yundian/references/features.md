# Yundian Feature Map & Playwright Driving Conventions

Mirrors the `control-glass` feature map pattern: baseline preconditions, exact selectors, and known gotchas discovered in past regressions.

## Baseline Preconditions
- Serve freshly built `apps/desktop/dist/` over `http://127.0.0.1:<ephemeral_port>/`.
- Playwright Chromium executable: `C:/Users/Admin/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe` (`require('E:/python/node_modules/playwright')`).
- Inject `window.__YUNDIAN_TEST_BRIDGE__` before `page.goto()` via `page.addInitScript()`.
- Use `header span` (inert label) to blur the editor — **never** click `(8, 8)` (hits the sidebar toggle button and hides `[data-testid="sidebar"]`).

## Feature Matrix & Selectors

| Feature | Key Selectors / IPC | Required Runtime Assertions |
| :--- | :--- | :--- |
| **Editor Toolbar** | `[data-testid="tb-*"]`, `[data-testid="tb-more"]`, `.yd-tb-popover`, `.yd-tb-menu-item` | All 24 inline/block buttons execute with 0 errors; `tb-more` inserts all 4 callouts, 6 Mermaid types, 3-col, DB embed |
| **Callouts** | `.yd-lp-callout`, `.yd-lp-callout-first`, `.yd-lp-callout-last`, `.yd-lp-callout-title-<family>` | `note`, `info`, `tip`, `warning`, `danger`, `example`, `quote` have **distinct** computed `borderLeftColor` & icons in light + dark; zero duplicate `TYPE · TYPE` labels |
| **Smart Enter** | `.cm-content` keyboard `Enter` | Inserting callout + `Enter` keeps title & selects body placeholder; body `Enter` continues `> `; empty `> ` exits; `- [x]` continues `- [ ]`; `1.` increments to `2.` |
| **Editor Modes** | `[data-testid="editor-mode-live"]`, `source`, `reading` | `live -> source -> reading -> live` across `KitchenSink`, `Empty`, and `CRLF` docs with 0 console/page errors; theme toggle in `source` mode safe |
| **Reconfigure Stability** | `.yd-fm-card` DOM canary | Typing in editor must NOT destroy/recreate `.yd-fm-card` (`canary === 'survived'`) |
| **Outline Panel** | `[data-testid="tb-outline"]`, `[data-testid="editor-outline-panel"]`, `[data-testid="outline-swap-side"]`, `[data-testid="outline-collapse"]`, `[data-testid="outline-expand"]` | Docked >= `640px`, auto-collapses to FAB at `900x600`, swap left/right preserves scroll, `tb-outline` toggles panel |
| **Modals & Escape** | `TrashModal`, `SettingsModal`, `ShortcutsModal`, `SchemaModal`, `CommandPalette` | Every modal opens cleanly and closes on `Escape` |
| **Database** | `db_read_view` | Table, Kanban, Gallery, Calendar, SchemaModal load cleanly without errors |
| **Graph** | `graph_query`, `graph_health`, `graph_list_presets` | Note `GraphClusterDto` uses **`color_slot`** (not `color_idx`) and `stats.available_relation_keys` (array) |
| **Sidebar** | `[data-testid="sidebar"]`, `sidebar-filter-input`, `sidebar-sort-btn`, `sidebar-trash-btn` | Filter narrows tree, 3-state sort (`name-asc`/`name-desc`/`mtime-desc`), trash modal opens & restores |
| **Packaging & Close** | `cargo tauri build --bundles nsis` | Verify no running user `yundian-desktop.exe`; spawned smoke test opens `<500ms` and exits `0` on `CloseMainWindow()` |

## Known Gotchas
- **SHA-256 Git repository**: `extensions.objectformat = sha256`; always use `actions/checkout@v6+` and set `HTTP_PROXY`/`HTTPS_PROXY=http://127.0.0.1:7897` when calling `gh` or `git push`.
- **Vite/Cargo target dir**: Workspace release binaries live at `e:\python\yundian\target\release\` (not `src-tauri\target\release\`).
- **PowerShell 5.1**: Never use `&&` or `||`; chain with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`.
- **Mock command names**: Graph IPC uses `graph_query`, `graph_health`, `graph_list_presets` (not `graph_build` / `graph_health_report`).
