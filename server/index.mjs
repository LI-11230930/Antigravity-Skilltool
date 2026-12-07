import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  scanVault,
  recategorizeItem,
  syncFromGlobal,
  cleanupGlobalSkillCopy,
  cleanupGlobalPluginCopy,
  cleanupGlobalBatch,
  restoreItemToGlobal,
  installRemoteSkillToVault,
} from './vault.mjs';
import {
  loadState,
  readProjectConfig,
  writeProjectConfig,
  rollbackProject,
  inspectProject,
  createProposal,
  resolveProposal,
  normalizeProjectPath,
  syncProjectRefsAfterRecategorize,
  saveCustomPreset,
  deleteCustomPreset,
  createCustomCategory,
  pickFolderNative,
} from './project.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://skill-vault-pilot/app.html';
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'Skill Vault Pilot' },
      { type: 'global', title: 'Skill Vault Pilot' },
    ],
  },
};

const INLINE_META = {
  ui: { resourceUri: APP_URI },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
};

const server = new McpServer({
  name: 'skill-vault-pilot',
  version: '1.0.0',
});

// UI Resource
server.registerResource(
  'skill-vault-pilot-ui',
  APP_URI,
  {
    title: 'Skill Vault Pilot UI',
    description: 'Interactive manager for categorized Skills, Plugins, Project configs, and AI proposals',
    mimeType: 'text/html;profile=mcp-app',
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const html = fs.existsSync(APP_HTML_PATH)
      ? fs.readFileSync(APP_HTML_PATH, 'utf8')
      : '<!doctype html><html><body><h3>UI bundle not built yet. Run npm run build:ui.</h3></body></html>';
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
        },
      ],
    };
  }
);

function buildFullState(projectPath) {
  const vault = scanVault();
  const state = loadState();
  const targetPath = projectPath ? normalizeProjectPath(projectPath) : (state.recentProjects[0] || '');
  const project = targetPath ? readProjectConfig(targetPath, vault) : null;
  return {
    vault,
    state: {
      recentProjects: state.recentProjects,
      proposals: state.proposals,
      history: state.history.map(({ prevSkillsRaw, prevPluginsRaw, ...rest }) => rest),
    },
    activeProjectPath: targetPath,
    project,
  };
}

// 1. Main UI Entrypoint Tool (aux_pane + global sidebar)
server.registerTool(
  'open_vault_ui',
  {
    title: 'Skill Vault Pilot',
    description:
      'Open the Skill Vault Pilot interactive UI to browse categorized skills & plugins, configure a project, review AI proposals, or manage context budget.',
    inputSchema: {
      projectPath: z.string().optional().describe('Optional target project folder path to inspect/configure'),
      tab: z.enum(['project', 'proposals', 'vault', 'history']).optional().describe('Initial UI tab to display'),
    },
    _meta: PANE_META,
  },
  async ({ projectPath, tab }) => {
    const payload = buildFullState(projectPath);
    const pendingCount = payload.state.proposals.filter((p) => p.status === 'pending').length;
    const summaryLines = [
      `Skill Vault Pilot 已打开。`,
      `- 仓库容量: ${payload.vault.skills.length} 条技能, ${payload.vault.plugins.length} 个插件 (${payload.vault.vaultRoot})`,
      `- 待审批 AI 提案: ${pendingCount} 条`,
      payload.project
        ? `- 当前项目: ${payload.project.projectPath} (已挂载 ${payload.project.skills.length} 技能 / ${payload.project.plugins.length} 插件，预算占用 ${payload.project.budget.percent}%)`
        : `- 尚未选择项目，可在界面顶部输入或选择项目目录。`,
    ];
    return {
      content: [{ type: 'text', text: summaryLines.join('\n') }],
      structuredContent: { ...payload, initialTab: tab || (pendingCount > 0 ? 'proposals' : 'project') },
    };
  }
);

// 2. Model Tool: Search Vault
server.registerTool(
  'vault_search',
  {
    title: 'Search Skill Vault',
    description:
      'Search the local categorized Skill Vault (~/.gemini/skill-vault) for available skills and plugins by keyword, category, or kind without loading all skills into context.',
    inputSchema: {
      query: z.string().optional().describe('Keyword to match against name, dirName, description, or category'),
      category: z.string().optional().describe('Filter by category id (e.g. google-cloud, documents, science-bio, dev-media)'),
      kind: z.enum(['all', 'skill', 'plugin']).optional().describe('Filter by item kind'),
    },
  },
  async ({ query, category, kind = 'all' }) => {
    const vault = scanVault();
    const q = (query || '').trim().toLowerCase();
    let items = [];
    if (kind === 'all' || kind === 'skill') items.push(...vault.skills);
    if (kind === 'all' || kind === 'plugin') items.push(...vault.plugins);
    if (category) items = items.filter((i) => i.category === category);
    if (q) {
      items = items.filter((i) =>
        `${i.dirName} ${i.name} ${i.category} ${i.categoryLabel} ${i.description} ${(i.skillNames || []).join(' ')}`
          .toLowerCase()
          .includes(q)
      );
    }
    const compact = items.map((i) => ({
      kind: i.kind,
      dirName: i.dirName,
      category: i.category,
      skillCount: i.skillCount,
      frontmatterChars: i.frontmatterChars,
      description: i.description.slice(0, 140),
    }));
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ totalMatches: compact.length, items: compact }, null, 2),
        },
      ],
    };
  }
);

// 3. Model Tool: Inspect Project
server.registerTool(
  'project_inspect',
  {
    title: 'Inspect Project Stack & Recommend Customizations',
    description:
      'Analyze a project folder (package.json, firebase.json, wrangler.*, office/bio files, etc.) to recommend matching skills and plugins from the Skill Vault and check current mounted config.',
    inputSchema: {
      projectPath: z.string().describe('Absolute path to the project directory'),
    },
  },
  async ({ projectPath }) => {
    const vault = scanVault();
    const report = inspectProject(projectPath, vault);
    return {
      content: [{ type: 'text', text: JSON.stringify(report, null, 2) }],
    };
  }
);

// 4. Model Tool: Check Budget Status
server.registerTool(
  'project_budget_status',
  {
    title: 'Check Project Context Budget',
    description:
      'Check the current metadata context budget usage for a project and identify top consumers suitable for pruning if capacity is near or over limit.',
    inputSchema: {
      projectPath: z.string().describe('Absolute path to the project directory'),
    },
  },
  async ({ projectPath }) => {
    const vault = scanVault();
    const cfg = readProjectConfig(projectPath, vault);
    return {
      content: [{ type: 'text', text: JSON.stringify(cfg, null, 2) }],
    };
  }
);

// 5. Model Tool: Propose Changes (Semi-automatic approval flow!)
server.registerTool(
  'project_propose_changes',
  {
    title: 'Propose Skill/Plugin Changes for User Approval',
    description:
      'Submit a semi-automatic proposal to mount/prune project skills & plugins AND/OR non-destructively prune unrelated global skills/plugins that are safely backed up in Vault. Does NOT overwrite files immediately; displays an interactive approval card so the user can approve with one click.',
    inputSchema: {
      projectPath: z.string().describe('Absolute path to the project directory'),
      addSkills: z.array(z.string()).optional().describe('Vault skill dirNames to mount to the project'),
      removeSkills: z.array(z.string()).optional().describe('Mounted project skill dirNames to unmount'),
      addPlugins: z.array(z.string()).optional().describe('Vault plugin dirNames to mount to the project'),
      removePlugins: z.array(z.string()).optional().describe('Mounted project plugin dirNames to unmount'),
      pruneGlobalSkills: z
        .array(z.string())
        .optional()
        .describe('Global skill dirNames (backed up in Vault) to remove from global config to free context budget'),
      pruneGlobalPlugins: z
        .array(z.string())
        .optional()
        .describe('Non-core global plugin dirNames (backed up in Vault) to remove from global config to free context budget'),
      reason: z.string().describe('Clear explanation of why these additions or removals are recommended'),
    },
    _meta: INLINE_META,
  },
  async (args) => {
    const vault = scanVault();
    const proposal = createProposal(args, vault);
    const payload = buildFullState(args.projectPath);
    const text = [
      `已创建配置变更提案 #${proposal.id}（等待你在面板一键确认，未静默修改）：`,
      `- 项目: ${proposal.projectPath}`,
      `- 理由: ${proposal.reason}`,
      `- 项目建议新增技能: ${proposal.addSkills.join(', ') || '无'}`,
      `- 项目建议卸载技能: ${proposal.removeSkills.join(', ') || '无'}`,
      `- 项目建议新增插件: ${proposal.addPlugins.join(', ') || '无'}`,
      `- 项目建议卸载插件: ${proposal.removePlugins.join(', ') || '无'}`,
      `- 全局建议移出技能（保留 Vault 备份）: ${proposal.pruneGlobalSkills.join(', ') || '无'}`,
      `- 全局建议移出插件（保留 Vault 备份）: ${proposal.pruneGlobalPlugins.join(', ') || '无'}`,
      `- 预计实际总预算（全局+项目）: ${proposal.beforeBudget.percent}% (${proposal.beforeBudget.totalChars} 字符) → ${proposal.afterBudget.percent}% (${proposal.afterBudget.totalChars} 字符)`,
    ].join('\n');
    return {
      content: [{ type: 'text', text }],
      structuredContent: { ...payload, initialTab: 'proposals', highlightProposalId: proposal.id },
    };
  }
);

// --- App-Only Tools (Hidden from model, called by frontend UI) ---

server.registerTool(
  'app_get_state',
  {
    title: 'Get UI State',
    inputSchema: {
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ projectPath }) => {
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: payload,
    };
  }
);

server.registerTool(
  'app_inspect_project',
  {
    title: 'Inspect Project from UI',
    inputSchema: {
      projectPath: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ projectPath }) => {
    const vault = scanVault();
    const report = inspectProject(projectPath, vault);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: report,
    };
  }
);

server.registerTool(
  'app_apply_project_config',
  {
    title: 'Apply Project Config',
    inputSchema: {
      projectPath: z.string(),
      skills: z.array(z.string()),
      plugins: z.array(z.string()),
      summary: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ projectPath, skills, plugins, summary }) => {
    const vault = scanVault();
    const result = writeProjectConfig(projectPath, skills, plugins, vault, summary);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { result, ...payload },
    };
  }
);

server.registerTool(
  'app_resolve_proposal',
  {
    title: 'Resolve Proposal',
    inputSchema: {
      proposalId: z.string(),
      approve: z.boolean(),
      skills: z.array(z.string()).optional(),
      plugins: z.array(z.string()).optional(),
      addSkills: z.array(z.string()).optional(),
      removeSkills: z.array(z.string()).optional(),
      addPlugins: z.array(z.string()).optional(),
      removePlugins: z.array(z.string()).optional(),
      pruneGlobalSkills: z.array(z.string()).optional(),
      pruneGlobalPlugins: z.array(z.string()).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({
    proposalId,
    approve,
    skills,
    plugins,
    addSkills,
    removeSkills,
    addPlugins,
    removePlugins,
    pruneGlobalSkills,
    pruneGlobalPlugins,
  }) => {
    const vault = scanVault();
    const hasOverrides =
      skills ||
      plugins ||
      addSkills ||
      removeSkills ||
      addPlugins ||
      removePlugins ||
      pruneGlobalSkills ||
      pruneGlobalPlugins;
    const overrides = hasOverrides
      ? {
          skills,
          plugins,
          addSkills,
          removeSkills,
          addPlugins,
          removePlugins,
          pruneGlobalSkills,
          pruneGlobalPlugins,
        }
      : undefined;
    const outcome = resolveProposal(proposalId, approve, overrides, vault);
    const payload = buildFullState(outcome.proposal.projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { outcome, ...payload },
    };
  }
);

server.registerTool(
  'app_recategorize_item',
  {
    title: 'Recategorize Vault Item',
    inputSchema: {
      kind: z.enum(['skill', 'plugin']),
      dirName: z.string(),
      fromCategory: z.string(),
      toCategory: z.string(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, dirName, fromCategory, toCategory, projectPath }) => {
    const moveResult = recategorizeItem(kind, dirName, fromCategory, toCategory);
    let updatedProjects = [];
    if (moveResult.moved) {
      const freshVault = scanVault();
      updatedProjects = syncProjectRefsAfterRecategorize(kind, dirName, freshVault);
    }
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { moveResult: { ...moveResult, updatedProjects }, ...payload },
    };
  }
);

server.registerTool(
  'app_pick_folder',
  {
    title: 'Open Native OS Folder Picker',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const picked = await pickFolderNative();
    const payload = picked.path ? buildFullState(picked.path) : null;
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { picked, ...(payload || {}) },
    };
  }
);

server.registerTool(
  'app_save_preset',
  {
    title: 'Save Custom Preset',
    inputSchema: {
      name: z.string(),
      description: z.string().optional(),
      skills: z.array(z.string()),
      plugins: z.array(z.string()),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ name, description, skills, plugins, projectPath }) => {
    const preset = saveCustomPreset({ name, description, skills, plugins });
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { preset, ...payload },
    };
  }
);

server.registerTool(
  'app_delete_preset',
  {
    title: 'Delete Custom Preset',
    inputSchema: {
      id: z.string(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ id, projectPath }) => {
    const delResult = deleteCustomPreset(id);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { delResult, ...payload },
    };
  }
);

server.registerTool(
  'app_create_category',
  {
    title: 'Create Custom Vault Category',
    inputSchema: {
      kind: z.enum(['skill', 'plugin']),
      id: z.string(),
      label: z.string().optional(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, id, label, projectPath }) => {
    const cat = createCustomCategory(kind, id, label);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { cat, ...payload },
    };
  }
);

server.registerTool(
  'app_install_remote_skill',
  {
    title: 'Install Remote Skill from skills.sh/GitHub into Vault',
    inputSchema: {
      repo: z.string(),
      skillName: z.string(),
      category: z.string().optional(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ repo, skillName, category, projectPath }) => {
    const installResult = await installRemoteSkillToVault(repo, skillName, category || 'uncategorized');
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { installResult, ...payload },
    };
  }
);

server.registerTool(
  'app_sync_from_global',
  {
    title: 'Sync New Global Items to Vault',
    inputSchema: {
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ projectPath }) => {
    const syncResult = syncFromGlobal();
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { syncResult, ...payload },
    };
  }
);

server.registerTool(
  'app_cleanup_global_skill',
  {
    title: 'Remove Global Copy of Vault-Backed Skill',
    inputSchema: {
      dirName: z.string(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ dirName, projectPath }) => {
    const cleanupResult = cleanupGlobalSkillCopy(dirName);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { cleanupResult, ...payload },
    };
  }
);

server.registerTool(
  'app_cleanup_global_plugin',
  {
    title: 'Remove Global Copy of Vault-Backed Non-Core Plugin',
    inputSchema: {
      dirName: z.string(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ dirName, projectPath }) => {
    const cleanupResult = cleanupGlobalPluginCopy(dirName);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { cleanupResult, ...payload },
    };
  }
);

server.registerTool(
  'app_cleanup_global_batch',
  {
    title: 'Batch Remove Vault-Backed Global Skills or Non-Core Plugins',
    inputSchema: {
      kind: z.enum(['skill', 'plugin']),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, projectPath }) => {
    const batchResult = cleanupGlobalBatch(kind);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { batchResult, ...payload },
    };
  }
);

server.registerTool(
  'app_restore_to_global',
  {
    title: 'Restore Vault Item Back to Global Directory',
    inputSchema: {
      kind: z.enum(['skill', 'plugin']),
      dirName: z.string(),
      projectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ kind, dirName, projectPath }) => {
    const restoreResult = restoreItemToGlobal(kind, dirName);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { restoreResult, ...payload },
    };
  }
);

server.registerTool(
  'app_rollback',
  {
    title: 'Rollback Project Config',
    inputSchema: {
      projectPath: z.string(),
      historyId: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ projectPath, historyId }) => {
    const vault = scanVault();
    rollbackProject(projectPath, historyId, vault);
    const payload = buildFullState(projectPath);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: payload,
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
