<div align="center">

# Antigravity-Skilltool (`Skill Vault Pilot`)

**Native Antigravity MCP App Plugin for Categorized Skill & Plugin Vaulting, Per-Project On-Demand Mounting, Combined Context Budget Control, and Semi-Automatic AI Proposals**

[English](./README.md) | [简体中文](./README.zh-CN.md)

</div>

---

## Why This Plugin Exists

When using **Google Antigravity**, installing dozens of standalone `SKILL.md` skills and large Marketplace plugins globally quickly exhausts the `<skills>` metadata context budget—silently dropping important skills from your session.

Meanwhile:
- Generic switchers (`cc-switch`, `skills-manager`) only manage standalone `SKILL.md` files and **cannot manage Antigravity Plugins** (which often carry 15–22 bundled skills each).
- Antigravity's project-level `.agents/skills.json` / `.agents/plugins.json` **cannot exclude global items**, and editing JSON by hand for every project is tedious.

**Antigravity-Skilltool (`skill-vault-pilot`)** solves all of this inside a **clean, native Antigravity sidebar & side-pane UI**—no external browser, no CLI memorization, no manual JSON editing.

---

## Core Capabilities

### 1. Native Embedded Frontend UI (MCP App)
- Opens directly in Antigravity's **Left Sidebar (Full-Page)** before you start a new project, or in the **Right Aux Pane (`+` menu)** during an active session.
- Automatically adapts to Antigravity's **Dark / Light theme** variables.
- Pure mouse & keyboard workflow: search, filter by category, toggle checkboxes, apply presets, and generate project configs with one click.

### 2. Categorized Local Vault for BOTH Skills & Plugins (`~/.gemini/skill-vault/`)
- Organizes both standalone **Skills** and Antigravity **Plugins** into clean category folders (`google-cloud`, `documents`, `design-creative`, `science-bio`, `dev-media`, or **your own custom categories**).
- Live **recategorization** right from a dropdown menu—automatically syncs `.agents/skills.json` & `.agents/plugins.json` references across all managed projects.
- **In-UI Online Install (`skills.sh`)**: Pull remote skills from GitHub (e.g., `google/skills`, `anthropics/skills`) directly into any Vault category without polluting global config (with Windows OpenSSL proxy compatibility built in).
- **Zero-copy project mounting** + **Native OS Folder Picker** + **Custom Presets**: save and reuse your own favorite Skill/Plugin combinations with one click.

### 3. Combined Context Budget Meter (Built-in Baseline + Global + Project) & Overlap Alerts
- Tracks **real effective metadata usage** (`Built-in Baseline + Active Global + Project-Only = Effective Total`) plus active **MCP server count**.
- **Overlap Detection**: Automatically flags duplicate/overlapping standalone Skill + Plugin pairs (e.g., `gemini-api` skill vs `gemini-api` plugin) so you never waste double budget.
- Color-coded health alerts (`Healthy` / `Warning` / `Over`) immediately reveal whether global items are clogging your context window.

### 4. Semi-Automatic AI Orchestration (Monorepo Inspect + On-Demand Mount + Global/Project Prune)
- **3-level Monorepo Stack Detection**: Automatically scans subdirectories (`frontend/`, `desktop/`, `deploy/`, `src/`, `extensions/`, etc.) for Node.js, Python, Cloudflare Workers, Firebase, Gemini SDK, Browser Extensions, Office & Bio files.
- AI submits a structured proposal (`project_propose_changes`) that can **simultaneously** mount needed items, unmount finished-phase project items, and **non-destructively prune unrelated global Skills & Plugins**.
- **Granular Per-Item Approval**: Every item in a pending proposal has its own checkbox—uncheck anything you don't want before clicking **Approve & Apply**.

### 5. Non-Destructive Protection & 1-Click Rollback
- **Strict Vault Verification**: Global removal is blocked unless a verified backup exists in `~/.gemini/skill-vault/`.
- **Core Global Plugin Guardrail**: Essential global plugins (`skill-vault-pilot`, `antigravity-pulse`, `antigravity-office-viewer`, `dsh-toolkit`) can never be pruned.
- **100% Reversible**: Batch-clean backed-up global skills or non-core plugins with one click, **Restore to Global** anytime from the Vault tab, or **1-click Rollback** any historical change (restoring both `.agents/*.json` and pruned global items).

---

## Quick Start

### Prerequisites
- **Google Antigravity** (with MCP Apps support)
- **Node.js >= 20**

### Option A: One-Click Install Script

**Windows (PowerShell):**
```powershell
git clone https://github.com/LI-11230930/Antigravity-Skilltool.git
cd Antigravity-Skilltool
.\install.ps1
```

**macOS / Linux:**
```bash
git clone https://github.com/LI-11230930/Antigravity-Skilltool.git
cd Antigravity-Skilltool
chmod +x install.sh && ./install.sh
```

### Option B: Manual Install
1. Copy this repository into `~/.gemini/config/plugins/skill-vault-pilot/`.
2. Install dependencies and bundle the single-file MCP App UI:
   ```bash
   cd ~/.gemini/config/plugins/skill-vault-pilot/server
   npm install
   npm run build:ui
   ```
3. Reload Antigravity or start a new conversation.

---

## Typical Workflow

1. **Sync existing global items into Vault**: Open **Skill Vault Pilot** from the left sidebar → **Vault & Global Cleanup** tab → click **Sync New Global Items to Vault** (non-destructive copy).
2. **Configure a new project**: Switch to **Project Setup** → enter project path → click **Auto-Inspect** or pick a preset → fine-tune checkboxes → click **Generate / Update Project Config**.
3. **Let AI manage during execution**: Ask Antigravity *"Analyze this project's stack & context budget, and propose Skill/Plugin mounts and global pruning."* → click **Approve & Apply** on the proposal card.
4. **Reclaim global budget**: Once comfortable with Vault backups, use the batch cleanup buttons (or AI global prune proposals) to clear non-core global copies—and click **Restore to Global** anytime if needed.

---

## Architecture

```text
Antigravity-Skilltool/
├── plugin.json                        # Antigravity plugin manifest
├── mcp_config.json                    # Launches stdio MCP server via ${PLUGIN_ROOT}
├── assets/logo.svg                    # Plugin icon
├── skills/skill-vault-pilot/SKILL.md  # Lightweight AI orchestrator instructions
├── server/
│   ├── index.mjs                      # MCP server (5 model tools + 11 app-only UI tools)
│   ├── vault.mjs                      # Categorized Vault scanner, non-destructive cleanup & restore
│   ├── project.mjs                    # Stack detector, combined budget calculator, proposals & rollback
│   └── package.json
└── ui/
    ├── app.ts                         # MCP App frontend (@modelcontextprotocol/ext-apps)
    ├── styles.css                     # Host-theme-aware styles
    └── build.mjs                      # esbuild single-file HTML bundler -> server/dist/app.html
```

### Exposed MCP Tools (Model-Visible)
| Tool | Purpose |
| --- | --- |
| `open_vault_ui` | Opens the native MCP App UI (supports `global` sidebar & `aux_pane`) |
| `vault_search` | Searches `~/.gemini/skill-vault` catalog without flooding system prompt |
| `project_inspect` | Detects project tech stack and recommends minimal Skills & Plugins |
| `project_budget_status` | Reports real combined (global + project) budget and top consumers |
| `project_propose_changes` | Submits semi-automatic project mount/unmount & global prune proposals |

---

## License

[MIT](./LICENSE)
