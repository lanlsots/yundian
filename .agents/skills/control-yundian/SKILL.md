---
name: control-yundian
description: >-
  Run Yundian's autonomous execute-verify-fix-reverify loop: static invariants,
  typecheck, Vitest, Vite/Rust checks, Playwright UI assertions, text-only
  visual QA via subagent, and native WM_CLOSE smoke testing. Use whenever
  modifying, debugging, auditing, or releasing Yundian.
---

# Control Yundian (Execute -> Verify -> Fix -> Re-verify)

Read [features.md](./references/features.md) before writing or modifying Playwright checks.

## Standard Verification Loop

1. **Fast Gate (always run after edits)**:
   ```powershell
   ./.agents/skills/control-yundian/scripts/run_gate.ps1
   ```
   Runs `check:invariants`, `typecheck`, `vitest`, and `vite build`.
2. **Rust Gate (whenever `crates/` or `src-tauri/` changes)**:
   ```powershell
   ./.agents/skills/control-yundian/scripts/run_gate.ps1 -IncludeRust
   ```
   Runs `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, and `cargo test --workspace`.
3. **Playwright Runtime + Visual Gate (UI / Editor / Graph / DB changes)**:
   - Run the relevant Playwright scripts in scratch (`audit_all_features.mjs`, `repro_crash_sweep.mjs`, `verify_outline.mjs`, `verify_m3_evolution.mjs`, `verify_ux_p0.mjs`, `verify_ux_p1.mjs`, `verify_ux_p2.mjs`, `e2e_audit.mjs`).
   - Capture screenshots for **both light and dark themes** and delegate visual inspection to a read-only `research` subagent returning **text-only** PASS/WARN/BUG findings (avoids bloating main session cache).
   - Assert **0 console errors**, **0 page errors**, **0 horizontal overflow at 900x600**, and concrete computed styles/DOM behavior (not just "element exists").
4. **Fix-and-Harden Loop (max 3 autonomous iterations)**:
   - On any failure: fix the root cause (never weaken assertions to hide a bug), add a regression check to `scripts/check_yundian_invariants.mjs` or a Vitest/Playwright test so the bug class cannot return, then re-run from Step 1.
   - Stop and escalate to the user ONLY if blocked by a product/design judgment call, external credentials/login, or a running user-owned `yundian-desktop.exe`.
5. **Release Packaging (only when requested or after verified milestone)**:
   - Verify `@(Get-Process yundian-desktop -ErrorAction SilentlyContinue).Count -eq 0` before running `cargo tauri build --bundles nsis`.
   - Run a native cold-start + `CloseMainWindow()` (`WM_CLOSE`) smoke test **only** on the PID spawned by the test; report exact `OPEN_MS`, `CLOSE_MS`, `EXIT_CODE`, file sizes, and timestamps.
   - Never run `git push` or `gh release` without explicit user confirmation.
