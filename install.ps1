$ErrorActionPreference = "Stop"

$PluginDir = Join-Path $HOME ".gemini\config\plugins\skill-vault-pilot"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Installing Skill Vault Pilot to $PluginDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $PluginDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $PluginDir "server") | Out-Null

Copy-Item -Force (Join-Path $RepoRoot "plugin.json"), (Join-Path $RepoRoot "mcp_config.json") $PluginDir
Copy-Item -Recurse -Force (Join-Path $RepoRoot "assets"), (Join-Path $RepoRoot "skills"), (Join-Path $RepoRoot "ui") $PluginDir
Copy-Item -Force (Join-Path $RepoRoot "server\index.mjs"), (Join-Path $RepoRoot "server\vault.mjs"), (Join-Path $RepoRoot "server\project.mjs"), (Join-Path $RepoRoot "server\package.json") (Join-Path $PluginDir "server")

Push-Location (Join-Path $PluginDir "server")
try {
  Write-Host "Installing server dependencies..." -ForegroundColor Cyan
  npm install --no-audit --no-fund
  Write-Host "Building self-contained MCP App UI..." -ForegroundColor Cyan
  npm run build:ui
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "Done! Reload Antigravity or start a new session, then open 'Skill Vault Pilot' from the left sidebar or '+' side pane menu." -ForegroundColor Green
