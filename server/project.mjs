import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  STATE_FILE,
  BUDGET_SAFE_CHARS,
  BUDGET_MAX_CHARS,
  ensureVaultDirs,
  stripBom,
  cleanupGlobalSkillCopy,
  cleanupGlobalPluginCopy,
  restoreItemToGlobal,
} from './vault.mjs';

export function loadState() {
  ensureVaultDirs();
  if (!fs.existsSync(STATE_FILE)) {
    return { recentProjects: [], proposals: [], history: [] };
  }
  try {
    const parsed = JSON.parse(stripBom(fs.readFileSync(STATE_FILE, 'utf8')));
    return {
      recentProjects: Array.isArray(parsed.recentProjects) ? parsed.recentProjects : [],
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return { recentProjects: [], proposals: [], history: [] };
  }
}

export function saveState(state) {
  ensureVaultDirs();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

export function normalizeProjectPath(projectPath) {
  if (!projectPath || typeof projectPath !== 'string') return '';
  return path.resolve(projectPath.trim());
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(stripBom(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return null;
  }
}

export function calculateBudget(selectedSkills, selectedPlugins, vaultData, globalOverrides = {}) {
  const excludedGlobalSkills = new Set(globalOverrides.excludedGlobalSkills || []);
  const excludedGlobalPlugins = new Set(globalOverrides.excludedGlobalPlugins || []);

  const skillMap = new Map(vaultData.skills.map((s) => [s.dirName, s]));
  const pluginMap = new Map(vaultData.plugins.map((p) => [p.dirName, p]));

  let globalChars = 0;
  let globalSkillCount = 0;
  const activeGlobalSkills = new Set();
  const activeGlobalPlugins = new Set();
  const globalConsumers = [];

  for (const gs of vaultData.globalSummary.globalSkills) {
    if (excludedGlobalSkills.has(gs.dirName)) continue;
    activeGlobalSkills.add(gs.dirName);
    globalChars += gs.frontmatterChars;
    globalSkillCount += 1;
    globalConsumers.push({
      kind: 'skill',
      dirName: gs.dirName,
      chars: gs.frontmatterChars,
      skillCount: 1,
      inVault: gs.inVault,
      prunable: gs.inVault,
    });
  }

  for (const gp of vaultData.globalSummary.globalPlugins) {
    if (excludedGlobalPlugins.has(gp.dirName)) continue;
    activeGlobalPlugins.add(gp.dirName);
    globalChars += gp.frontmatterChars;
    globalSkillCount += gp.skillCount;
    if (!gp.isCore) {
      globalConsumers.push({
        kind: 'plugin',
        dirName: gp.dirName,
        chars: gp.frontmatterChars,
        skillCount: gp.skillCount,
        inVault: gp.inVault,
        prunable: gp.inVault && !gp.isCore,
      });
    }
  }

  let projectOnlyChars = 0;
  let projectOnlySkillCount = 0;
  let projectRawChars = 0;
  let projectRawSkillCount = 0;
  const projectConsumers = [];

  for (const name of selectedSkills) {
    const item = skillMap.get(name);
    if (!item) continue;
    projectRawChars += item.frontmatterChars;
    projectRawSkillCount += 1;
    if (!activeGlobalSkills.has(name)) {
      projectOnlyChars += item.frontmatterChars;
      projectOnlySkillCount += 1;
    }
    projectConsumers.push({ kind: 'skill', dirName: name, chars: item.frontmatterChars, skillCount: 1 });
  }
  for (const name of selectedPlugins) {
    const item = pluginMap.get(name);
    if (!item) continue;
    projectRawChars += item.frontmatterChars;
    projectRawSkillCount += item.skillCount;
    if (!activeGlobalPlugins.has(name)) {
      projectOnlyChars += item.frontmatterChars;
      projectOnlySkillCount += item.skillCount;
    }
    projectConsumers.push({ kind: 'plugin', dirName: name, chars: item.frontmatterChars, skillCount: item.skillCount });
  }

  const totalChars = globalChars + projectOnlyChars;
  const totalSkillCount = globalSkillCount + projectOnlySkillCount;

  globalConsumers.sort((a, b) => b.chars - a.chars);
  projectConsumers.sort((a, b) => b.chars - a.chars);

  const percent = Math.min(200, Math.round((totalChars / BUDGET_SAFE_CHARS) * 100));
  let level = 'healthy';
  if (totalChars > BUDGET_MAX_CHARS) level = 'over';
  else if (totalChars > BUDGET_SAFE_CHARS * 0.8) level = 'warning';

  return {
    totalChars,
    totalSkillCount,
    globalChars,
    globalSkillCount,
    projectOnlyChars,
    projectOnlySkillCount,
    projectRawChars,
    projectRawSkillCount,
    safeLimit: BUDGET_SAFE_CHARS,
    maxLimit: BUDGET_MAX_CHARS,
    percent,
    level,
    topGlobalConsumers: globalConsumers.slice(0, 8),
    topProjectConsumers: projectConsumers.slice(0, 6),
  };
}

export function readProjectConfig(projectPath, vaultData) {
  const norm = normalizeProjectPath(projectPath);
  if (!norm || !fs.existsSync(norm)) {
    return {
      projectPath: norm,
      exists: false,
      skills: [],
      plugins: [],
      budget: calculateBudget([], [], vaultData),
    };
  }

  const agentsDir = path.join(norm, '.agents');
  const skillsJson = readJsonSafe(path.join(agentsDir, 'skills.json'));
  const pluginsJson = readJsonSafe(path.join(agentsDir, 'plugins.json'));

  const mountedSkills = new Set();
  const mountedPlugins = new Set();

  if (skillsJson && Array.isArray(skillsJson.entries)) {
    for (const entry of skillsJson.entries) {
      if (Array.isArray(entry.include_only)) {
        for (const name of entry.include_only) mountedSkills.add(name);
      } else if (typeof entry.path === 'string' && entry.path.includes('skill-vault/skills/')) {
        const cat = entry.path.split('skill-vault/skills/')[1]?.split('/')[0];
        if (cat) {
          for (const s of vaultData.skills.filter((x) => x.category === cat)) {
            if (!Array.isArray(entry.exclude) || !entry.exclude.includes(s.dirName)) {
              mountedSkills.add(s.dirName);
            }
          }
        }
      }
    }
  }

  if (pluginsJson && Array.isArray(pluginsJson.entries)) {
    for (const entry of pluginsJson.entries) {
      if (Array.isArray(entry.include_only)) {
        for (const name of entry.include_only) mountedPlugins.add(name);
      } else if (typeof entry.path === 'string' && entry.path.includes('skill-vault/plugins/')) {
        const cat = entry.path.split('skill-vault/plugins/')[1]?.split('/')[0];
        if (cat) {
          for (const p of vaultData.plugins.filter((x) => x.category === cat)) {
            if (!Array.isArray(entry.exclude) || !entry.exclude.includes(p.dirName)) {
              mountedPlugins.add(p.dirName);
            }
          }
        }
      }
    }
  }

  const skillsArr = [...mountedSkills].filter((n) => vaultData.skills.some((s) => s.dirName === n));
  const pluginsArr = [...mountedPlugins].filter((n) => vaultData.plugins.some((p) => p.dirName === n));

  return {
    projectPath: norm,
    exists: true,
    hasSkillsJson: fs.existsSync(path.join(agentsDir, 'skills.json')),
    hasPluginsJson: fs.existsSync(path.join(agentsDir, 'plugins.json')),
    skills: skillsArr,
    plugins: pluginsArr,
    budget: calculateBudget(skillsArr, pluginsArr, vaultData),
  };
}

export function writeProjectConfig(
  projectPath,
  selectedSkills,
  selectedPlugins,
  vaultData,
  summary = '手动更新项目配置',
  extraHistory = {}
) {
  const norm = normalizeProjectPath(projectPath);
  if (!norm || !fs.existsSync(norm) || !fs.statSync(norm).isDirectory()) {
    throw new Error(`项目目录不存在: ${norm || projectPath}`);
  }

  const agentsDir = path.join(norm, '.agents');
  fs.mkdirSync(agentsDir, { recursive: true });

  const skillsJsonPath = path.join(agentsDir, 'skills.json');
  const pluginsJsonPath = path.join(agentsDir, 'plugins.json');

  const prevSkillsRaw = fs.existsSync(skillsJsonPath) ? fs.readFileSync(skillsJsonPath, 'utf8') : null;
  const prevPluginsRaw = fs.existsSync(pluginsJsonPath) ? fs.readFileSync(pluginsJsonPath, 'utf8') : null;

  const skillByName = new Map(vaultData.skills.map((s) => [s.dirName, s]));
  const pluginByName = new Map(vaultData.plugins.map((p) => [p.dirName, p]));

  const skillsByCat = new Map();
  for (const name of [...new Set(selectedSkills)]) {
    const item = skillByName.get(name);
    if (!item) continue;
    if (!skillsByCat.has(item.category)) skillsByCat.set(item.category, []);
    skillsByCat.get(item.category).push(item.dirName);
  }

  const pluginsByCat = new Map();
  for (const name of [...new Set(selectedPlugins)]) {
    const item = pluginByName.get(name);
    if (!item) continue;
    if (!pluginsByCat.has(item.category)) pluginsByCat.set(item.category, []);
    pluginsByCat.get(item.category).push(item.dirName);
  }

  const skillsEntries = [...skillsByCat.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cat, names]) => ({
      path: `~/.gemini/skill-vault/skills/${cat}`,
      include_only: names.sort(),
    }));

  const pluginsEntries = [...pluginsByCat.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cat, names]) => ({
      path: `~/.gemini/skill-vault/plugins/${cat}`,
      include_only: names.sort(),
    }));

  fs.writeFileSync(skillsJsonPath, JSON.stringify({ entries: skillsEntries }, null, 2) + '\n', 'utf8');
  fs.writeFileSync(pluginsJsonPath, JSON.stringify({ entries: pluginsEntries }, null, 2) + '\n', 'utf8');

  const state = loadState();
  state.recentProjects = [norm, ...state.recentProjects.filter((p) => p.toLowerCase() !== norm.toLowerCase())].slice(0, 12);
  const budget = calculateBudget(selectedSkills, selectedPlugins, vaultData);
  state.history.unshift({
    id: crypto.randomUUID().slice(0, 8),
    timestamp: new Date().toISOString(),
    projectPath: norm,
    summary,
    skills: [...new Set(selectedSkills)],
    plugins: [...new Set(selectedPlugins)],
    prunedGlobalSkills: extraHistory.prunedGlobalSkills || [],
    prunedGlobalPlugins: extraHistory.prunedGlobalPlugins || [],
    budgetChars: budget.totalChars,
    prevSkillsRaw,
    prevPluginsRaw,
  });
  state.history = state.history.slice(0, 40);
  saveState(state);

  return {
    projectPath: norm,
    skillsJsonPath,
    pluginsJsonPath,
    skills: [...new Set(selectedSkills)],
    plugins: [...new Set(selectedPlugins)],
    budget,
  };
}

export function rollbackProject(projectPath, historyId, vaultData) {
  const state = loadState();
  const rec = state.history.find(
    (h) => h.id === historyId && h.projectPath.toLowerCase() === normalizeProjectPath(projectPath).toLowerCase()
  );
  if (!rec) {
    throw new Error(`未找到历史记录: ${historyId}`);
  }
  const agentsDir = path.join(rec.projectPath, '.agents');
  fs.mkdirSync(agentsDir, { recursive: true });
  const skillsJsonPath = path.join(agentsDir, 'skills.json');
  const pluginsJsonPath = path.join(agentsDir, 'plugins.json');

  if (rec.prevSkillsRaw === null) {
    if (fs.existsSync(skillsJsonPath)) fs.unlinkSync(skillsJsonPath);
  } else {
    fs.writeFileSync(skillsJsonPath, rec.prevSkillsRaw, 'utf8');
  }

  if (rec.prevPluginsRaw === null) {
    if (fs.existsSync(pluginsJsonPath)) fs.unlinkSync(pluginsJsonPath);
  } else {
    fs.writeFileSync(pluginsJsonPath, rec.prevPluginsRaw, 'utf8');
  }

  // Restore any global items that were pruned during this history record
  for (const s of rec.prunedGlobalSkills || []) {
    try { restoreItemToGlobal('skill', s); } catch { /* ignore if missing */ }
  }
  for (const p of rec.prunedGlobalPlugins || []) {
    try { restoreItemToGlobal('plugin', p); } catch { /* ignore if missing */ }
  }

  return readProjectConfig(rec.projectPath, vaultData);
}

export function inspectProject(projectPath, vaultData) {
  const norm = normalizeProjectPath(projectPath);
  if (!norm || !fs.existsSync(norm) || !fs.statSync(norm).isDirectory()) {
    throw new Error(`项目目录不存在: ${norm || projectPath}`);
  }

  const entries = fs.readdirSync(norm, { withFileTypes: true });
  const fileNames = new Set(entries.map((e) => e.name.toLowerCase()));
  const signals = [];
  const recSkills = new Set();
  const recPlugins = new Set();

  let pkgDeps = {};
  if (fileNames.has('package.json')) {
    signals.push('Node.js / package.json');
    const pkg = readJsonSafe(path.join(norm, 'package.json'));
    if (pkg) {
      pkgDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    }
  }
  const depNames = Object.keys(pkgDeps).join(' ').toLowerCase();

  if (fileNames.has('firebase.json') || fileNames.has('.firebaserc') || depNames.includes('firebase')) {
    signals.push('Firebase');
    recSkills.add('firebase-basics');
    recSkills.add('finding-google-skills');
  }
  if (fileNames.has('wrangler.toml') || fileNames.has('wrangler.jsonc') || fileNames.has('wrangler.json') || depNames.includes('cloudflare') || depNames.includes('wrangler')) {
    signals.push('Cloudflare Workers');
    recPlugins.add('cloudflare');
  }
  if (fileNames.has('dockerfile') || fileNames.has('cloudbuild.yaml') || depNames.includes('@google-cloud/')) {
    signals.push('Google Cloud / Container');
    recSkills.add('cloud-run-basics');
    recSkills.add('google-cloud-recipe-auth');
    recSkills.add('google-cloud-storage-basics');
  }
  if (depNames.includes('@google/genai') || depNames.includes('generative-ai')) {
    signals.push('Gemini SDK');
    recPlugins.add('gemini-api');
  }
  if (depNames.includes('@anthropic-ai/sdk')) {
    signals.push('Anthropic Claude SDK');
    recSkills.add('claude-api');
  }
  if (depNames.includes('@modelcontextprotocol/sdk')) {
    signals.push('MCP Server');
    recSkills.add('mcp-builder');
  }
  if (depNames.includes('react') || depNames.includes('next') || depNames.includes('vite') || depNames.includes('vue') || fileNames.has('index.html')) {
    signals.push('Web Frontend');
    recSkills.add('frontend-design');
    recPlugins.add('chrome-devtools-plugin');
  }
  if (fileNames.has('projectsettings') && fileNames.has('assets')) {
    signals.push('Unity Project');
    recPlugins.add('unity');
  }
  const exts = new Set(entries.filter((e) => e.isFile()).map((e) => path.extname(e.name).toLowerCase()));
  if (exts.has('.docx')) { signals.push('Word 文档'); recSkills.add('docx'); }
  if (exts.has('.xlsx') || exts.has('.csv')) { signals.push('Excel/表格'); recSkills.add('xlsx'); }
  if (exts.has('.pptx')) { signals.push('PPT 演示文稿'); recSkills.add('pptx'); }
  if (exts.has('.pdf')) { signals.push('PDF 文档'); recSkills.add('pdf'); }
  if (exts.has('.pdb') || exts.has('.cif') || exts.has('.mmcif')) {
    signals.push('3D 生物分子结构');
    recPlugins.add('structural-biology');
  }
  if (exts.has('.vcf') || exts.has('.bed') || exts.has('.fasta') || exts.has('.fa')) {
    signals.push('基因组/序列数据');
    recPlugins.add('genomics');
  }
  if (exts.has('.sdf') || exts.has('.mol') || exts.has('.smi')) {
    signals.push('化学分子数据');
    recPlugins.add('chemistry');
  }

  const validSkills = [...recSkills].filter((n) => vaultData.skills.some((s) => s.dirName === n));
  const validPlugins = [...recPlugins].filter((n) => vaultData.plugins.some((p) => p.dirName === n));
  const current = readProjectConfig(norm, vaultData);

  return {
    projectPath: norm,
    detectedSignals: signals,
    recommendedSkills: validSkills,
    recommendedPlugins: validPlugins,
    currentConfig: current,
    recommendedBudget: calculateBudget(validSkills, validPlugins, vaultData),
  };
}

export function createProposal(
  {
    projectPath,
    addSkills = [],
    removeSkills = [],
    addPlugins = [],
    removePlugins = [],
    pruneGlobalSkills = [],
    pruneGlobalPlugins = [],
    reason = '',
  },
  vaultData
) {
  const norm = normalizeProjectPath(projectPath);
  const current = readProjectConfig(norm, vaultData);

  const nextSkills = new Set(current.skills);
  for (const s of addSkills) {
    if (vaultData.skills.some((x) => x.dirName === s)) nextSkills.add(s);
  }
  for (const s of removeSkills) nextSkills.delete(s);

  const nextPlugins = new Set(current.plugins);
  for (const p of addPlugins) {
    if (vaultData.plugins.some((x) => x.dirName === p)) nextPlugins.add(p);
  }
  for (const p of removePlugins) nextPlugins.delete(p);

  // Non-destructive filter: only allow global prune for items currently in global AND backed up in Vault (and non-core for plugins)
  const validPruneGlobalSkills = [...new Set(pruneGlobalSkills)].filter((name) =>
    vaultData.globalSummary.globalSkills.some((gs) => gs.dirName === name && gs.inVault)
  );
  const validPruneGlobalPlugins = [...new Set(pruneGlobalPlugins)].filter((name) =>
    vaultData.globalSummary.globalPlugins.some((gp) => gp.dirName === name && gp.inVault && !gp.isCore)
  );

  const proposal = {
    id: crypto.randomUUID().slice(0, 8),
    createdAt: new Date().toISOString(),
    status: 'pending',
    projectPath: norm,
    reason: reason || 'AI 根据当前项目需求与全局/项目总预算提出的调整建议',
    addSkills: addSkills.filter((s) => !current.skills.includes(s) && vaultData.skills.some((x) => x.dirName === s)),
    removeSkills: removeSkills.filter((s) => current.skills.includes(s)),
    addPlugins: addPlugins.filter((p) => !current.plugins.includes(p) && vaultData.plugins.some((x) => x.dirName === p)),
    removePlugins: removePlugins.filter((p) => current.plugins.includes(p)),
    pruneGlobalSkills: validPruneGlobalSkills,
    pruneGlobalPlugins: validPruneGlobalPlugins,
    resultingSkills: [...nextSkills],
    resultingPlugins: [...nextPlugins],
    beforeBudget: current.budget,
    afterBudget: calculateBudget([...nextSkills], [...nextPlugins], vaultData, {
      excludedGlobalSkills: validPruneGlobalSkills,
      excludedGlobalPlugins: validPruneGlobalPlugins,
    }),
  };

  const state = loadState();
  state.proposals.unshift(proposal);
  state.proposals = state.proposals.slice(0, 30);
  if (norm && !state.recentProjects.some((p) => p.toLowerCase() === norm.toLowerCase())) {
    state.recentProjects.unshift(norm);
  }
  saveState(state);
  return proposal;
}

export function resolveProposal(proposalId, approve, overrides, vaultData) {
  const state = loadState();
  const prop = state.proposals.find((p) => p.id === proposalId);
  if (!prop) throw new Error(`未找到提案: ${proposalId}`);
  if (prop.status !== 'pending') {
    return { proposal: prop, applied: false, message: `提案已处理 (${prop.status})` };
  }

  prop.resolvedAt = new Date().toISOString();
  if (!approve) {
    prop.status = 'rejected';
    saveState(state);
    return { proposal: prop, applied: false };
  }

  // Execute non-destructive global pruning (Vault backup strictly verified inside cleanupGlobal*Copy)
  const actuallyPrunedSkills = [];
  for (const s of prop.pruneGlobalSkills || []) {
    const res = cleanupGlobalSkillCopy(s);
    if (res.removed) actuallyPrunedSkills.push(s);
  }
  const actuallyPrunedPlugins = [];
  for (const p of prop.pruneGlobalPlugins || []) {
    const res = cleanupGlobalPluginCopy(p);
    if (res.removed) actuallyPrunedPlugins.push(p);
  }

  prop.status = 'approved';
  saveState(state);

  const finalSkills = Array.isArray(overrides?.skills) ? overrides.skills : prop.resultingSkills;
  const finalPlugins = Array.isArray(overrides?.plugins) ? overrides.plugins : prop.resultingPlugins;
  const result = writeProjectConfig(
    prop.projectPath,
    finalSkills,
    finalPlugins,
    vaultData,
    `批准 AI 提案 #${prop.id}: ${prop.reason.slice(0, 60)}`,
    {
      prunedGlobalSkills: actuallyPrunedSkills,
      prunedGlobalPlugins: actuallyPrunedPlugins,
    }
  );
  return {
    proposal: prop,
    applied: true,
    result,
    prunedGlobalSkills: actuallyPrunedSkills,
    prunedGlobalPlugins: actuallyPrunedPlugins,
  };
}
