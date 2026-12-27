#!/usr/bin/env node
/**
 * Antigravity Stop hook: runs fast static invariant checks only when
 * the loop finishes normally after modifying Yundian source/CI/capability files.
 * Emits strict camelCase StopHookResult JSON on stdout.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

let payload = {};
try {
  const raw = fs.readFileSync(0, 'utf8').trim();
  if (raw) payload = JSON.parse(raw);
} catch {
  emit({});
}

// Guard against infinite continuation loops or abnormal terminations.
if (payload.terminationReason !== 'NO_TOOL_CALL' || payload.continuationActive) {
  emit({});
}

// Skip quickly if no relevant tracked/untracked source files are modified.
try {
  const status = execFileSync('git', ['status', '--porcelain'], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 4000,
  });
  const touched = status
    .split(/\r?\n/)
    .some((l) => /apps\/desktop\/src\/|src-tauri\/capabilities\/|\.github\/workflows\//.test(l));
  if (!touched) emit({});
} catch {
  emit({});
}

// Run deterministic static invariants (~100ms).
const checker = path.join(repoRoot, 'scripts', 'check_yundian_invariants.mjs');
if (!fs.existsSync(checker)) emit({});

try {
  execFileSync(process.execPath, [checker], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
  });
  emit({});
} catch (err) {
  const stderr = (err && (err.stderr || err.stdout || err.message)) || 'Invariant check failed';
  const snippet = String(stderr).trim().slice(0, 1200);
  emit({
    decision: 'continue',
    reason: `Yundian static invariant gate failed. Fix the root cause and re-run npm --prefix apps/desktop run check:invariants before completing:\n${snippet}`,
  });
}
