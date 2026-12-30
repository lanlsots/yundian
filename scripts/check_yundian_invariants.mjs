#!/usr/bin/env node
/**
 * Deterministic static invariant checker for Yundian.
 * Turns historical bugs into permanent mechanical CI/hook checks
 * (Lauren Tan / Dune principle: fix lint & checks, not prose).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcRoot = path.join(repoRoot, 'apps', 'desktop', 'src');

const failures = [];

function fail(ruleId, file, detail, fix) {
  const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
  failures.push({ ruleId, rel, detail, fix });
}

function read(relOrAbs) {
  const p = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(repoRoot, relOrAbs);
  return { path: p, text: fs.readFileSync(p, 'utf8') };
}

function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'target') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

// 1. CSS_DUPLICATE_CALLOUT_OVERRIDE: base `.yd-lp-callout` must never appear after variant selectors.
{
  const css = read('apps/desktop/src/styles/tokens.css');
  const lines = css.text.split(/\r?\n/);
  const baseLines = [];
  let firstVariantLine = Infinity;
  lines.forEach((line, i) => {
    const ln = i + 1;
    if (/^\.yd-lp-callout\s*\{/.test(line.trim())) baseLines.push(ln);
    if (/^\.yd-lp-callout-(?:info|tip|warning|danger|example|quote)\s*\{/.test(line.trim())) {
      firstVariantLine = Math.min(firstVariantLine, ln);
    }
  });
  if (baseLines.length !== 1) {
    fail(
      'CSS_DUPLICATE_CALLOUT_OVERRIDE',
      css.path,
      `Found ${baseLines.length} declarations of '.yd-lp-callout {' (lines: ${baseLines.join(', ')}).`,
      'Keep exactly one base `.yd-lp-callout` rule placed BEFORE all variant rules.',
    );
  } else if (baseLines[0] > firstVariantLine) {
    fail(
      'CSS_DUPLICATE_CALLOUT_OVERRIDE',
      css.path,
      `Base '.yd-lp-callout' (line ${baseLines[0]}) appears after variant rule (line ${firstVariantLine}).`,
      'Move base `.yd-lp-callout` above all `.yd-lp-callout-*` variant rules.',
    );
  }
}

// 2. MODAL_MISSING_ESCAPE: every *Modal.tsx must support Escape closing.
{
  const modals = walk(path.join(srcRoot, 'components'), ['Modal.tsx']);
  for (const mf of modals) {
    const text = fs.readFileSync(mf, 'utf8');
    if (!/['"]Escape['"]/.test(text)) {
      fail(
        'MODAL_MISSING_ESCAPE',
        mf,
        'Modal component does not handle the Escape key.',
        "Add a window 'keydown' listener closing the modal when e.key === 'Escape' while open.",
      );
    }
  }
}

// 3. EDITOR_INLINE_PROP_CALLBACK: App.tsx must not pass inline arrow functions to <YundianEditor />.
{
  const app = read('apps/desktop/src/App.tsx');
  const tagMatch = /<YundianEditor\b[\s\S]*?\/>/.exec(app.text);
  if (!tagMatch) {
    fail('EDITOR_INLINE_PROP_CALLBACK', app.path, 'Missing <YundianEditor /> render.', 'Verify App.tsx renders YundianEditor.');
  } else if (/=\{\s*\([^)]*\)\s*=>/.test(tagMatch[0])) {
    fail(
      'EDITOR_INLINE_PROP_CALLBACK',
      app.path,
      'Inline arrow prop passed to <YundianEditor /> triggers spurious Compartment.reconfigure churn.',
      'Wrap callback props with useCallback() in App.tsx.',
    );
  }
}

// 4. MISSING_ERROR_BOUNDARY: both main.tsx and App.tsx must keep ErrorBoundary active.
for (const rel of ['apps/desktop/src/main.tsx', 'apps/desktop/src/App.tsx']) {
  const f = read(rel);
  if (!/<ErrorBoundary\b/.test(f.text)) {
    fail(
      'MISSING_ERROR_BOUNDARY',
      f.path,
      'Missing <ErrorBoundary> wrapper (uncaught errors would blank the entire window white).',
      'Wrap the root app / main workspace pane with <ErrorBoundary>.',
    );
  }
}

// 5. CAPABILITY_MISSING_WINDOW_CLOSE: prevent window close deadlock in Tauri 2.
{
  const cap = read('src-tauri/capabilities/default.json');
  const json = JSON.parse(cap.text);
  const perms = new Set(Array.isArray(json.permissions) ? json.permissions : []);
  for (const req of ['core:window:allow-close', 'core:window:allow-destroy']) {
    if (!perms.has(req)) {
      fail(
        'CAPABILITY_MISSING_WINDOW_CLOSE',
        cap.path,
        `Missing required Tauri capability '${req}'.`,
        `Add '${req}' to permissions in src-tauri/capabilities/default.json.`,
      );
    }
  }
}

// 6. CI_SHA256_CHECKOUT_VERSION: SHA-256 Git repo requires actions/checkout@v6+.
{
  const wfDir = path.join(repoRoot, '.github', 'workflows');
  for (const wf of walk(wfDir, ['.yml', '.yaml'])) {
    const lines = fs.readFileSync(wf, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = /actions\/checkout@v(\d+)/.exec(line);
      if (m && Number.parseInt(m[1], 10) < 6) {
        fail(
          'CI_SHA256_CHECKOUT_VERSION',
          wf,
          `Line ${i + 1} uses actions/checkout@v${m[1]} (fails on SHA-256 Git repositories).`,
          'Upgrade to actions/checkout@v6 or newer.',
        );
      }
    });
  }
}

// 7. CM_RANGESET_SORT_SAFETY: CodeMirror RangeSetBuilder item sorts must tie-break on startSide.
for (const rel of [
  'apps/desktop/src/components/Editor/livePreview.ts',
  'apps/desktop/src/components/Editor/richBlocks.ts',
]) {
  const f = read(rel);
  if (!/\.startSide\s*-\s*\w+\.deco\.startSide/.test(f.text)) {
    fail(
      'CM_RANGESET_SORT_SAFETY',
      f.path,
      'Decoration sort does not tie-break on deco.startSide (risks RangeError crash in CM6).',
      'Sort decorations by (from, deco.startSide, to, deco.endSide) and filter 0 <= from <= to <= docLen.',
    );
  }
}

// 8. SAFE_HTML_INJECTION: forbid dangerouslySetInnerHTML & un-allowlisted innerHTML assignments.
{
  const allowedInnerHtmlFiles = new Set([
    'apps/desktop/src/components/Editor/livePreview.ts',
    'apps/desktop/src/components/Editor/nestedMarkdown.ts',
    'apps/desktop/src/components/Editor/richBlocks.ts',
  ]);
  for (const file of walk(srcRoot, ['.ts', '.tsx'])) {
    if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) continue;
    const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
    const text = fs.readFileSync(file, 'utf8');
    if (/dangerouslySetInnerHTML/.test(text)) {
      fail('SAFE_HTML_INJECTION', file, 'dangerouslySetInnerHTML is forbidden.', 'Use safe DOM nodes / React elements.');
    }
    if (/\.innerHTML\s*=/.test(text) && !allowedInnerHtmlFiles.has(rel)) {
      fail('SAFE_HTML_INJECTION', file, 'Un-allowlisted innerHTML assignment.', 'Use textContent/createElement or document explicit sanitization.');
    }
  }
  const rb = read('apps/desktop/src/components/Editor/richBlocks.ts');
  if (!/securityLevel:\s*['"]strict['"]/.test(rb.text) || !/trust:\s*false/.test(rb.text)) {
    fail(
      'SAFE_HTML_INJECTION',
      rb.path,
      "Mermaid securityLevel: 'strict' or KaTeX trust: false missing.",
      "Keep securityLevel: 'strict' and trust: false in richBlocks.ts.",
    );
  }
}

// 9. OUTLINE_TOOLBAR_DISCOVERABILITY: keep explicit tb-outline toggle wired.
{
  const tb = read('apps/desktop/src/components/Editor/EditorToolbar.tsx');
  if (!/testId=["']tb-outline["']/.test(tb.text)) {
    fail(
      'OUTLINE_TOOLBAR_DISCOVERABILITY',
      tb.path,
      'Missing toolbar outline toggle button (tb-outline).',
      'Keep the tb-outline toggle button inside modeControls.',
    );
  }
}

// 10. ASYNC_WIDGET_CONNECTED_GUARD: Mermaid async render must bail when detached.
{
  const rb = read('apps/desktop/src/components/Editor/richBlocks.ts');
  if (!/card\.isConnected/.test(rb.text)) {
    fail(
      'ASYNC_WIDGET_CONNECTED_GUARD',
      rb.path,
      'MermaidWidget async callback does not check card.isConnected before mutating DOM.',
      'Return early when !card.isConnected inside Mermaid promise callbacks.',
    );
  }
}

// 11. YUNDIAN_EDITOR_STABLE_RECONFIGURE: reconfigure effect must depend only on [editorMode].
{
  const ed = read('apps/desktop/src/components/Editor/YundianEditor.tsx');
  if (!/modeCompRef\.current\.reconfigure[\s\S]{0,200}\},\s*\[editorMode\]\);/.test(ed.text)) {
    fail(
      'YUNDIAN_EDITOR_STABLE_RECONFIGURE',
      ed.path,
      'modeCompRef.current.reconfigure useEffect does not have a minimal [editorMode] dependency list.',
      'Store callbacks in refs and keep the reconfigure effect strictly dependent on [editorMode].',
    );
  }
}

// 12. VERSION_PARITY: single version across Cargo.toml, tauri.conf.json, and apps/desktop/package.json.
{
  const cargo = read('Cargo.toml');
  const tauri = read('src-tauri/tauri.conf.json');
  const pkg = read('apps/desktop/package.json');
  const cargoVer = /\[workspace\.package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargo.text)?.[1];
  const tauriVer = JSON.parse(tauri.text).version;
  const pkgVer = JSON.parse(pkg.text).version;
  if (!cargoVer || cargoVer !== tauriVer || pkgVer !== tauriVer) {
    fail(
      'VERSION_PARITY',
      cargo.path,
      `Version drift detected: Cargo=${cargoVer}, tauri=${tauriVer}, package=${pkgVer}.`,
      'Keep all three versions synchronized before building or tagging a release.',
    );
  }
}

// 13. INLINE_BOLD_NO_CLOBBER: bold spans must not block inner highlight/wikilink/code parsing.
{
  const ir = read('apps/desktop/src/components/Editor/inlineRules.ts');
  if (!/noItalicSpans/.test(ir.text) || !/strikeSpans/.test(ir.text)) {
    fail(
      'INLINE_BOLD_NO_CLOBBER',
      ir.path,
      'inlineRules.ts must keep bold/bold-italic in noItalicSpans and strikethrough in strikeSpans.',
      'Do not push bold or strike ranges into inlineCodeSpans.',
    );
  }
}

// 14. PLUGIN_NO_EVAL: declarative plugin loader must stay strictly zero-eval.
{
  const pl = read('crates/core-vault/src/plugins.rs');
  if (/\beval\s*\(|new\s+Function|Command::new/.test(pl.text)) {
    fail(
      'PLUGIN_NO_EVAL',
      pl.path,
      'Declarative plugin loader must never execute dynamic code or subprocesses.',
      'Only parse validated static JSON manifest fields.',
    );
  }
}

// 15. SERVICE_MODULAR_LAYOUT: keep src-tauri/src/service/ modular instead of monolithic service.rs.
{
  const modPath = path.join(repoRoot, 'src-tauri', 'src', 'service', 'mod.rs');
  const monoPath = path.join(repoRoot, 'src-tauri', 'src', 'service.rs');
  if (!fs.existsSync(modPath) || fs.existsSync(monoPath)) {
    fail(
      'SERVICE_MODULAR_LAYOUT',
      modPath,
      'Expected modular src-tauri/src/service/mod.rs without monolithic service.rs.',
      'Keep Tauri service submodules separated by domain.',
    );
  }
}

// 16. CLIPPER_NO_EVAL: browser web clipper must stay strictly zero-eval and XSS-safe.
{
  const clipperSrc = path.join(repoRoot, 'apps', 'web-clipper', 'src');
  for (const file of walk(clipperSrc, ['.ts', '.tsx'])) {
    if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/\beval\s*\(|new\s+Function|dangerouslySetInnerHTML/.test(text)) {
      fail(
        'CLIPPER_NO_EVAL',
        file,
        'Web clipper must never use eval(), new Function(), or dangerouslySetInnerHTML.',
        'Use DOMParser, Turndown, and safe React JSX rendering.',
      );
    }
  }
}

// 17. NATIVE_HOST_PATH_GUARD: native messaging host must guard paths and image bounds.
{
  const nh = read('crates/yundian-cli/src/native_host.rs');
  if (!/RelPath::parse/.test(nh.text) || !/MAX_IMAGE_BYTES/.test(nh.text)) {
    fail(
      'NATIVE_HOST_PATH_GUARD',
      nh.path,
      'native_host.rs must validate paths via RelPath::parse and enforce MAX_IMAGE_BYTES.',
      'Keep strict path traversal and image size/extension checks on native messaging writes.',
    );
  }
}

// 18. CLIPPER_DOWNLOADS_PERMISSION: MV3 fallback ZIP must declare downloads permission and fail loudly.
{
  const mf = JSON.parse(read('apps/web-clipper/public/manifest.json').text);
  const perms = new Set(Array.isArray(mf.permissions) ? mf.permissions : []);
  if (!perms.has('downloads')) {
    fail(
      'CLIPPER_DOWNLOADS_PERMISSION',
      path.join(repoRoot, 'apps/web-clipper/public/manifest.json'),
      "Missing 'downloads' permission in MV3 manifest (causes silent ZIP drop).",
      "Add 'downloads' to permissions in apps/web-clipper/public/manifest.json.",
    );
  }
  const sw = read('apps/web-clipper/src/background/serviceWorker.ts');
  if (!/if\s*\(!chrome\.downloads\?\.download\)\s*\{\s*throw\b/.test(sw.text)) {
    fail(
      'CLIPPER_DOWNLOADS_PERMISSION',
      sw.path,
      'serviceWorker.ts must throw loudly if chrome.downloads.download is unavailable.',
      'Never return ok:true without starting the browser download.',
    );
  }
}

// 19. CLIPPER_SW_NO_DOM: MV3 service worker must never bundle DOMParser / turndown.
{
  const sw = read('apps/web-clipper/src/background/serviceWorker.ts');
  if (/markdown\/convert|turndown|DOMParser|createHTMLDocument/.test(sw.text)) {
    fail(
      'CLIPPER_SW_NO_DOM',
      sw.path,
      'serviceWorker.ts must not import Turndown or call DOMParser (MV3 Service Worker has no DOM).',
      'Run articleToMarkdown() in Popup.tsx and pass markdownTemplate with __YD_IMG_<idx>__ placeholders.',
    );
  }
}

// 20. FOLDER_CRUD_GUARD: folder context menu must expose rename/delete and backend must guard system folders.
{
  const sb = read('apps/desktop/src/components/Sidebar/Sidebar.tsx');
  const folderBranch = /ctxNode\.kind === 'folder' \? \([\s\S]*?\) : \(/.exec(sb.text)?.[0] ?? '';
  if (!/onRename\(ctxNode\)/.test(folderBranch) || !/onDelete\(ctxNode\)/.test(folderBranch)) {
    fail(
      'FOLDER_CRUD_GUARD',
      sb.path,
      'Folder context menu is missing Rename or Move to Trash actions.',
      'Expose both onRename(ctxNode) and onDelete(ctxNode) inside the folder context menu branch.',
    );
  }
  const notes = read('src-tauri/src/service/notes.rs');
  if (!/pub fn rename_folder/.test(notes.text) || !/pub fn delete_folder/.test(notes.text) || !/is_protected_folder/.test(notes.text)) {
    fail(
      'FOLDER_CRUD_GUARD',
      notes.path,
      'Missing rename_folder/delete_folder or is_protected_folder guard in notes.rs.',
      'Keep protected-folder validation on both rename_folder and delete_folder.',
    );
  }
}

// 21. TRASH_EXCLUDED_FROM_SCAN: core-vault scan/watcher must ignore .yundian-trash.
{
  const cv = read('crates/core-vault/src/lib.rs');
  const ignoredMatches = (cv.text.match(/\.yundian-trash/g) || []).length;
  if (ignoredMatches < 2) {
    fail(
      'TRASH_EXCLUDED_FROM_SCAN',
      cv.path,
      `Expected '.yundian-trash' in both is_ignored_path and should_skip_dir_entry (found ${ignoredMatches}).`,
      "Add '.yundian-trash' to both is_ignored_path and should_skip_dir_entry in crates/core-vault/src/lib.rs.",
    );
  }
}

if (failures.length > 0) {
  console.error(`INVARIANTS FAILED (${failures.length} violation(s)):`);
  for (const f of failures) {
    console.error(`  [${f.ruleId}] ${f.rel}\n    ${f.detail}\n    Fix: ${f.fix}`);
  }
  process.exit(1);
}

console.log('INVARIANTS PASSED (21/21 mechanical checks clean)');
