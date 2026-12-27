param(
  [switch]$IncludeRust
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..\..")).Path
$desktopDir = Join-Path $repoRoot "apps\desktop"

Write-Host "=== [1/4] Static Invariants ==="
Push-Location $desktopDir
try {
  npm run check:invariants
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "=== [2/4] Typecheck ==="
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "=== [3/4] Vitest ==="
  npm run test
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "=== [4/4] Vite Build ==="
  npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}

if ($IncludeRust) {
  Push-Location $repoRoot
  try {
    Write-Host "=== [Rust 1/3] cargo fmt --check ==="
    cargo fmt --all -- --check
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "=== [Rust 2/3] cargo clippy ==="
    cargo clippy --workspace --all-targets -- -D warnings
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "=== [Rust 3/3] cargo test ==="
    cargo test --workspace
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }
}

Write-Host "=== YUNDIAN GATE PASSED ==="
