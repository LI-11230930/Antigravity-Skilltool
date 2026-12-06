---
name: skill-vault-pilot
description: >-
  Manage categorized local Skills and Plugins in ~/.gemini/skill-vault, open the Skill Vault Pilot UI,
  inspect projects to recommend minimal customizations, and submit semi-automatic mount/prune proposals
  (including non-destructive global pruning) when new capabilities are needed or context budget is near limit.
---

# Skill Vault Pilot Orchestrator

Use the `skill-vault-pilot_vault` MCP tools to manage Skills and Plugins in **semi-automatic mode** (always propose changes via `project_propose_changes` for user 1-click approval instead of silently editing `.agents/` or removing global copies).

## Workflows

1. **Open visual manager**: Call `open_vault_ui(projectPath?)` whenever the user wants to browse categories, adjust vault organization, batch-clean or restore global copies, or configure a project manually.
2. **Analyze a new project**: Call `project_inspect(projectPath)` and `project_budget_status(projectPath)`. Review `recommendedSkills` / `recommendedPlugins` AND `budget.topGlobalConsumers`. Submit a combined proposal via `project_propose_changes(projectPath, addSkills, addPlugins, pruneGlobalSkills, pruneGlobalPlugins, reason)` so the user can mount needed items and non-destructively prune unrelated global bloat in a single click.
3. **On-demand mid-task addition**: When the current task needs a domain skill or plugin not yet mounted, call `vault_search(query)` to find it in `~/.gemini/skill-vault`, then call `project_propose_changes` to propose adding it.
4. **Budget-aware pruning (Project & Global)**: Call `project_budget_status(projectPath)`. Note that effective budget = active global + project-only items. Whenever `level` is `warning` or `over`:
   - For finished-phase project items, pass them in `removeSkills` / `removePlugins`.
   - For unrelated global items that already have `inVault: true` (and `!isCore` for plugins), pass them in `pruneGlobalSkills` / `pruneGlobalPlugins` — removing them from global is 100% non-destructive because Vault backups stay intact and rollback/restore is 1-click.
