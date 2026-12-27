$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $root 'target\release\yundian-cli.exe'
if (-not (Test-Path $cli)) {
  throw "Missing $cli - build yundian-cli in release mode first."
}

$tmpRoot = Join-Path $env:TEMP ("yundian-e2e-" + [guid]::NewGuid().ToString('N').Substring(0, 10))
New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null

# Pure-ASCII CJK literals so Windows PowerShell 5.1 reads the script cleanly without BOM.
$cjkGraph = -join ([char[]](0x77E5, 0x8BC6, 0x56FE, 0x8C31))
$cjkLocalFirst = -join ([char[]](0x672C, 0x5730, 0x4F18, 0x5148))
$cjkHybrid = -join ([char[]](0x6DF7, 0x5408, 0x68C0, 0x7D22))

function Assert-True($cond, $msg) {
  if (-not $cond) { throw "ASSERT FAILED: $msg" }
}

function Invoke-CliJson([string[]]$cliArgs) {
  $out = & $cli @cliArgs 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "yundian-cli failed ($LASTEXITCODE): $($cliArgs -join ' ')`n$out"
  }
  return ($out -join "`n")
}

try {
  # Seed a tiny bilingual vault
  $alpha = @"
---
title: Alpha
tags: [architecture, rust]
---
# Alpha
Core [[Beta]] notes on $cjkGraph and formula engine.
"@
  $beta = @"
---
title: Beta
tags: [architecture]
---
# Beta
## Details
Connected back to [[Alpha]] with $cjkLocalFirst.
"@
  [System.IO.File]::WriteAllText((Join-Path $tmpRoot 'Alpha.md'), $alpha, [System.Text.UTF8Encoding]::new($false))
  [System.IO.File]::WriteAllText((Join-Path $tmpRoot 'Beta.md'), $beta, [System.Text.UTF8Encoding]::new($false))

  # 1. CLI subcommands against real binary & real temp Vault
  $stats = Invoke-CliJson @('stats', '--vault', $tmpRoot) | ConvertFrom-Json
  Assert-True ($stats.notes.Count -eq 2) "stats notes.Count expected 2, got $($stats.notes.Count)"

  $created = Invoke-CliJson @('create', '--vault', $tmpRoot, '--note', 'Gamma.md', '--content', "# Gamma`nLinking [[Alpha]] for $cjkHybrid.") | ConvertFrom-Json
  Assert-True ($null -ne $created.rel_path) "create returned empty rel_path"
  Assert-True (Test-Path (Join-Path $tmpRoot 'Gamma.md')) "Gamma.md not created on disk"

  $searchOut = Invoke-CliJson @('search', '--vault', $tmpRoot, '--query', $cjkGraph) | ConvertFrom-Json
  $searchHits = @($searchOut)
  Assert-True ($searchHits.Count -ge 1 -and $searchHits[0].rel_path -eq 'Alpha.md') "search for CJK query failed: $($searchOut | ConvertTo-Json -Compress)"

  $health = Invoke-CliJson @('health', '--vault', $tmpRoot) | ConvertFrom-Json
  Assert-True ($health.health_score -ge 0 -and $health.health_score -le 100) "health score out of range: $($health.health_score)"

  $suggest = Invoke-CliJson @('suggest', '--vault', $tmpRoot, '--note', 'Gamma.md') | ConvertFrom-Json
  Assert-True ($null -ne $suggest) "suggest returned null"

  $auditMd = Invoke-CliJson @('evolve-audit', '--vault', $tmpRoot)
  Assert-True ($auditMd.Length -gt 20) "evolve-audit output unexpectedly short"

  # 1b. v0.5.0 subcommands: semantic-search, sync-export, sync-merge, plugins
  $semOut = Invoke-CliJson @('semantic-search', '--vault', $tmpRoot, '--query', $cjkGraph, '--limit', '5') | ConvertFrom-Json
  $semHits = @($semOut)
  Assert-True ($semHits.Count -ge 1 -and $semHits[0].rel_path -eq 'Alpha.md') "semantic-search failed to rank Alpha.md first"

  $snapPath = Join-Path $tmpRoot '.cache-snap.json'
  $snapRes = Invoke-CliJson @('sync-export', '--vault', $tmpRoot, '--out', $snapPath) | ConvertFrom-Json
  Assert-True ($snapRes.files_exported -ge 3) "sync-export expected >=3 files, got $($snapRes.files_exported)"
  $mergeRes = Invoke-CliJson @('sync-merge', '--vault', $tmpRoot, '--in', $snapPath) | ConvertFrom-Json
  Assert-True ($mergeRes.unchanged -ge 3 -and $mergeRes.conflicts.Count -eq 0) "sync-merge self-merge should be unchanged"

  $pdir = Join-Path $tmpRoot '.yundian\plugins'
  New-Item -ItemType Directory -Path $pdir -Force | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $pdir 'demo.json'), '{"id":"demo-pack","name":"DemoPack","version":"1.0.0","templates":[{"id":"t1","label":"Demo","snippet":"hi"}]}', [System.Text.UTF8Encoding]::new($false))
  $plugRes = Invoke-CliJson @('plugins', '--vault', $tmpRoot) | ConvertFrom-Json
  Assert-True ($plugRes.plugins.Count -eq 1 -and $plugRes.plugins[0].id -eq 'demo-pack') "plugins command failed to load demo-pack"

  # 2. Live stdio MCP JSON-RPC 2.0 session
  $mcpRequests = @(
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"e2e","version":"0.4.0"}}}',
    '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}',
    '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"yundian_list_notes","arguments":{}}}',
    '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"yundian_create_note","arguments":{"rel_path":"McpNote.md","content":"# McpNote\nCreated via MCP for [[Alpha]]."}}}',
    ("{`"jsonrpc`":`"2.0`",`"id`":5,`"method`":`"tools/call`",`"params`":{`"name`":`"yundian_search`",`"arguments`":{`"query`":`"$cjkGraph`"}}}"),
    '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"yundian_graph_health","arguments":{}}}',
    '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"yundian_read_note","arguments":{"rel_path":"../escape.md"}}}'
  )

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $cli
  $psi.Arguments = "mcp --vault `"$tmpRoot`""
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8

  $proc = [System.Diagnostics.Process]::Start($psi)
  $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
  $sw = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)
  foreach ($line in $mcpRequests) {
    $sw.WriteLine($line)
  }
  $sw.Flush()
  $sw.Close()

  $stdout = $proc.StandardOutput.ReadToEnd()
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit(15000) | Out-Null
  Assert-True ($proc.HasExited) "MCP process did not exit cleanly"
  Assert-True ($proc.ExitCode -eq 0) "MCP exited with $($proc.ExitCode): $stderr"

  $lines = $stdout -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 }
  Assert-True ($lines.Count -eq $mcpRequests.Count) "Expected $($mcpRequests.Count) MCP responses, got $($lines.Count)"

  $byId = @{}
  foreach ($l in $lines) {
    $obj = $l | ConvertFrom-Json
    $byId[[int]$obj.id] = $obj
  }

  Assert-True ($byId[1].result.serverInfo.name -eq 'yundian-mcp') "MCP init serverInfo mismatch"
  Assert-True ($byId[2].result.tools.Count -ge 10) "MCP tools/list expected >=10 tools, got $($byId[2].result.tools.Count)"
  Assert-True (-not $byId[3].result.isError) "yundian_list_notes returned isError"
  Assert-True (-not $byId[4].result.isError) "yundian_create_note returned isError"
  Assert-True (Test-Path (Join-Path $tmpRoot 'McpNote.md')) "McpNote.md missing after MCP create"
  Assert-True (-not $byId[5].result.isError) "yundian_search returned isError"
  Assert-True (-not $byId[6].result.isError) "yundian_graph_health returned isError"
  Assert-True ($byId[7].result.isError -eq $true -or $null -ne $byId[7].error) "Path traversal ../escape.md was NOT rejected!"

  Write-Host "E2E_REAL_VAULT PASS: CLI(stats,create,search,semantic-search,health,suggest,evolve-audit,sync-export,sync-merge,plugins) + MCP(7 JSON-RPC calls, traversal blocked)"
}
finally {
  if (Test-Path $tmpRoot) {
    Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
