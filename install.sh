#!/usr/bin/env bash
set -euo pipefail

PLUGIN_DIR="${HOME}/.gemini/config/plugins/skill-vault-pilot"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Installing Skill Vault Pilot to ${PLUGIN_DIR} ..."
mkdir -p "${PLUGIN_DIR}/server"

cp -f "${REPO_ROOT}/plugin.json" "${REPO_ROOT}/mcp_config.json" "${PLUGIN_DIR}/"
cp -rf "${REPO_ROOT}/assets" "${REPO_ROOT}/skills" "${REPO_ROOT}/ui" "${PLUGIN_DIR}/"
cp -f "${REPO_ROOT}/server/index.mjs" "${REPO_ROOT}/server/vault.mjs" "${REPO_ROOT}/server/project.mjs" "${REPO_ROOT}/server/package.json" "${PLUGIN_DIR}/server/"

cd "${PLUGIN_DIR}/server"
echo "Installing server dependencies..."
npm install --no-audit --no-fund
echo "Building self-contained MCP App UI..."
npm run build:ui

echo ""
echo "Done! Reload Antigravity or start a new session, then open 'Skill Vault Pilot' from the left sidebar or '+' side pane menu."
