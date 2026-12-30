param(
  [Parameter(Mandatory = $true)]
  [string]$ExtensionId
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$candidates = @(
  (Join-Path $root 'target\release\yundian-cli.exe'),
  (Join-Path $root 'yundian-cli.exe')
)
$cli = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cli) {
  throw "yundian-cli.exe not found. Run: cargo build --release -p yundian-cli"
}

Write-Host "Registering Yundian Web Clipper Native Messaging Host..."
& $cli install-clipper-host --extension-id $ExtensionId
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
Write-Host "Done! Restart Chrome/Edge or reload the extension popup to connect."
