# Yundian Agent Contract (Lean Pointers Only)

Follow the Dune rule: **never patch repeated mistakes with prose alone** — add a check to `scripts/check_yundian_invariants.mjs`, a unit test, or a Playwright assertion.

1. **Before finishing any code change**, run `.agents/skills/control-yundian/scripts/run_gate.ps1` (or at minimum `npm --prefix apps/desktop run check:invariants`).
2. **UI / Editor changes**: Load `.agents/skills/control-yundian/SKILL.md` and `references/features.md` for preconditions, `data-testid` selectors, and known gotchas.
3. **Architecture invariants**:
   - One obvious writer for durable state (`useAppStore` for workspace toggles; SQLite index is strictly rebuildable from `.md` + `.ydbase.yaml`).
   - Keep `YundianEditor` `Compartment.reconfigure` strictly keyed on `[editorMode]`.
   - Every `*Modal.tsx` handles `Escape`; `ErrorBoundary` stays mounted in `main.tsx` and `App.tsx`.
   - Keep `actions/checkout@v6+` (this repo uses SHA-256 Git objects).
4. **Hard safety boundaries**:
   - Never silently kill a user-opened `yundian-desktop.exe`.
   - Never modify `D:\我的坚果云\OB\DHBOB\lanslot`.
   - Never commit, push, or publish a GitHub Release without explicit user approval.
