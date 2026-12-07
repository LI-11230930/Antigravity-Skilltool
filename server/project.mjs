import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  STATE_FILE,
  VAULT_SKILLS_DIR,
  VAULT_PLUGINS_DIR,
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
    return {
      recentProjects: [],
      proposals: [],
      history: [],
      customPresets: [],
      customCategories: { skill: [], plugin: [] },
    };
  }
  try {
    const parsed = JSON.parse(stripBom(fs.readFileSync(STATE_FILE, 'utf8')));
    return {
      recentProjects: Array.isArray(parsed.recentProjects) ? parsed.recentProjects : [],
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      customPresets: Array.isArray(parsed.customPresets) ? parsed.customPresets : [],
      customCategories: {
        skill: Array.isArray(parsed.customCategories?.skill) ? parsed.customCategories.skill : [],
        plugin: Array.isArray(parsed.customCategories?.plugin) ? parsed.customCategories.plugin : [],
      },
    };
  } catch {
    return {
      recentProjects: [],
      proposals: [],
      history: [],
      customPresets: [],
      customCategories: { skill: [], plugin: [] },
    };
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

  const builtinChars = vaultData.builtinSummary?.frontmatterChars || 0;
  const builtinSkillCount = vaultData.builtinSummary?.skillCount || 0;
  const totalChars = builtinChars + globalChars + projectOnlyChars;
  const totalSkillCount = builtinSkillCount + globalSkillCount + projectOnlySkillCount;

  let activeMcpServers = 0;
  const countedMcpPlugins = new Set();
  for (const name of [...activeGlobalPlugins, ...selectedPlugins]) {
    if (countedMcpPlugins.has(name)) continue;
    countedMcpPlugins.add(name);
    const p = pluginMap.get(name);
    if (p?.mcpServerCount) activeMcpServers += p.mcpServerCount;
  }

  const activeSkillSet = new Set([...activeGlobalSkills, ...selectedSkills]);
  const activePluginSet = new Set([...activeGlobalPlugins, ...selectedPlugins]);
  const activeOverlaps = (vaultData.overlaps || []).filter(
    (ov) => activeSkillSet.has(ov.skill) && activePluginSet.has(ov.plugin)
  );

  globalConsumers.sort((a, b) => b.chars - a.chars);
  projectConsumers.sort((a, b) => b.chars - a.chars);

  const percent = Math.min(200, Math.round((totalChars / BUDGET_SAFE_CHARS) * 100));
  let level = 'healthy';
  if (totalChars > BUDGET_MAX_CHARS) level = 'over';
  else if (totalChars > BUDGET_SAFE_CHARS * 0.8) level = 'warning';

  return {
    totalChars,
    totalSkillCount,
    builtinChars,
    builtinSkillCount,
    globalChars,
    globalSkillCount,
    projectOnlyChars,
    projectOnlySkillCount,
    projectRawChars,
    projectRawSkillCount,
    activeMcpServers,
    activeOverlaps,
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

const IGNORED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  '.next',
  '.turbo',
  'target',
  'out',
  'coverage',
  '.agents',
  '.workbuddy',
  '.tmp',
  '.tmp2',
]);

function walkProjectFiles(rootDir, maxDepth = 3) {
  const files = [];
  const dirs = [];
  function walk(current, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (IGNORED_SCAN_DIRS.has(lower) || lower.startsWith('.venv')) continue;
        const full = path.join(current, ent.name);
        dirs.push({ name: lower, full, rel: path.relative(rootDir, full) });
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const full = path.join(current, ent.name);
        files.push({
          name: lower,
          ext: path.extname(lower),
          full,
          rel: path.relative(rootDir, full),
        });
      }
    }
  }
  walk(rootDir, 0);
  return { files, dirs };
}

export function inspectProject(projectPath, vaultData) {
  const norm = normalizeProjectPath(projectPath);
  if (!norm || !fs.existsSync(norm) || !fs.statSync(norm).isDirectory()) {
    throw new Error(`项目目录不存在: ${norm || projectPath}`);
  }

  const { files, dirs } = walkProjectFiles(norm, 3);
  const fileNames = new Set(files.map((f) => f.name));
  const dirNames = new Set(dirs.map((d) => d.name));
  const exts = new Set(files.map((f) => f.ext));

  const signals = new Set();
  const recSkills = new Set();
  const recPlugins = new Set();

  // Merge all package.json dependencies across root + subdirectories (monorepo support)
  let allDepsText = '';
  for (const f of files.filter((x) => x.name === 'package.json')) {
    signals.add(f.rel === 'package.json' ? 'Node.js / package.json' : `Node.js (${path.dirname(f.rel)})`);
    const pkg = readJsonSafe(f.full);
    if (pkg) {
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      allDepsText += ' ' + Object.keys(deps).join(' ').toLowerCase();
    }
  }

  // Merge Python pyproject.toml & requirements*.txt across subdirectories
  let pyText = '';
  for (const f of files.filter((x) => x.name === 'pyproject.toml' || (x.name.startsWith('requirements') && x.ext === '.txt'))) {
    signals.add(f.rel === f.name ? `Python (${f.name})` : `Python (${path.dirname(f.rel)})`);
    try {
      pyText += ' ' + fs.readFileSync(f.full, 'utf8').toLowerCase();
    } catch { /* ignore */ }
  }

  // Check browser extension manifest.json
  for (const f of files.filter((x) => x.name === 'manifest.json')) {
    const mf = readJsonSafe(f.full);
    if (mf && (mf.manifest_version === 2 || mf.manifest_version === 3)) {
      signals.add(`Browser Extension (${path.dirname(f.rel) || 'root'})`);
      recPlugins.add('chrome-devtools-plugin');
    }
  }

  const combinedText = `${allDepsText} ${pyText}`;

  if (fileNames.has('firebase.json') || fileNames.has('.firebaserc') || combinedText.includes('firebase')) {
    signals.add('Firebase');
    recSkills.add('firebase-basics');
    recSkills.add('finding-google-skills');
  }
  if (
    fileNames.has('wrangler.toml') ||
    fileNames.has('wrangler.jsonc') ||
    fileNames.has('wrangler.json') ||
    combinedText.includes('cloudflare') ||
    combinedText.includes('wrangler')
  ) {
    signals.add('Cloudflare Workers');
    recPlugins.add('cloudflare');
  }
  if (
    fileNames.has('dockerfile') ||
    fileNames.has('cloudbuild.yaml') ||
    combinedText.includes('@google-cloud/') ||
    combinedText.includes('google-cloud-')
  ) {
    signals.add('Google Cloud / Container');
    recSkills.add('cloud-run-basics');
    recSkills.add('google-cloud-recipe-auth');
    recSkills.add('google-cloud-storage-basics');
  }
  if (
    combinedText.includes('@google/genai') ||
    combinedText.includes('google-genai') ||
    combinedText.includes('google-generativeai') ||
    combinedText.includes('generative-ai')
  ) {
    signals.add('Gemini SDK');
    recPlugins.add('gemini-api');
  }
  if (combinedText.includes('@anthropic-ai/sdk') || /\banthropic\b/.test(combinedText)) {
    signals.add('Anthropic Claude SDK');
    recSkills.add('claude-api');
  }
  if (combinedText.includes('@modelcontextprotocol/sdk') || combinedText.includes('fastmcp')) {
    signals.add('MCP Server');
    recSkills.add('mcp-builder');
  }
  if (
    combinedText.includes('electron') ||
    combinedText.includes('react') ||
    combinedText.includes('next') ||
    combinedText.includes('vite') ||
    combinedText.includes('vue') ||
    fileNames.has('index.html')
  ) {
    signals.add(combinedText.includes('electron') ? 'Web Frontend / Electron' : 'Web Frontend');
    recSkills.add('frontend-design');
    recPlugins.add('chrome-devtools-plugin');
  }
  if (combinedText.includes('tianyancha') || files.some((f) => f.name.includes('company_check') || f.name.includes('tianyancha'))) {
    signals.add('企业风控 / 天眼查');
    recSkills.add('天眼一下');
  }
  if (dirNames.has('projectsettings') && dirNames.has('assets')) {
    signals.add('Unity Project');
    recPlugins.add('unity');
  }
  if (exts.has('.docx') || combinedText.includes('python-docx') || combinedText.includes('docx')) {
    signals.add('Word 文档');
    recSkills.add('docx');
  }
  if (exts.has('.xlsx') || combinedText.includes('openpyxl') || combinedText.includes('xlsx')) {
    signals.add('Excel 表格');
    recSkills.add('xlsx');
  }
  if (exts.has('.pptx') || combinedText.includes('python-pptx')) {
    signals.add('PPT 演示文稿');
    recSkills.add('pptx');
  }
  if (
    exts.has('.pdf') ||
    combinedText.includes('pypdf') ||
    combinedText.includes('pdfplumber') ||
    combinedText.includes('weasyprint') ||
    combinedText.includes('reportlab') ||
    combinedText.includes('pdf-lib')
  ) {
    signals.add('PDF 文档处理');
    recSkills.add('pdf');
  }
  if (exts.has('.pdb') || exts.has('.cif') || exts.has('.mmcif')) {
    signals.add('3D 生物分子结构');
    recPlugins.add('structural-biology');
  }
  if (exts.has('.vcf') || exts.has('.bed') || exts.has('.fasta') || exts.has('.fa')) {
    signals.add('基因组/序列数据');
    recPlugins.add('genomics');
  }
  if (exts.has('.sdf') || exts.has('.mol') || exts.has('.smi') || combinedText.includes('rdkit')) {
    signals.add('化学分子数据');
    recPlugins.add('chemistry');
  }

  const validSkills = [...recSkills].filter((n) => vaultData.skills.some((s) => s.dirName === n));
  const validPlugins = [...recPlugins].filter((n) => vaultData.plugins.some((p) => p.dirName === n));
  const current = readProjectConfig(norm, vaultData);

  return {
    projectPath: norm,
    detectedSignals: [...signals],
    recommendedSkills: validSkills,
    recommendedPlugins: validPlugins,
    currentConfig: current,
    recommendedBudget: calculateBudget(validSkills, validPlugins, vaultData),
  };
}

export function syncProjectRefsAfterRecategorize(kind, dirName, vaultData) {
  const state = loadState();
  const updatedProjects = [];
  for (const proj of state.recentProjects) {
    if (!fs.existsSync(proj)) continue;
    const cfg = readProjectConfig(proj, vaultData);
    const affected =
      (kind === 'skill' && cfg.skills.includes(dirName)) ||
      (kind === 'plugin' && cfg.plugins.includes(dirName));
    if (!affected) continue;
    writeProjectConfig(proj, cfg.skills, cfg.plugins, vaultData, `自动同步分类移动: ${dirName}`);
    updatedProjects.push(proj);
  }
  return updatedProjects;
}

export function saveCustomPreset({ name, description = '', skills = [], plugins = [] }) {
  const trimmed = (name || '').trim();
  if (!trimmed) throw new Error('预设名称不能为空');
  const state = loadState();
  const id = 'custom-' + crypto.randomUUID().slice(0, 8);
  const preset = {
    id,
    name: trimmed,
    description: description.trim() || `自定义预设 (${skills.length} 技能, ${plugins.length} 插件)`,
    skills: [...new Set(skills)],
    plugins: [...new Set(plugins)],
  };
  state.customPresets.push(preset);
  saveState(state);
  return preset;
}

export function deleteCustomPreset(id) {
  const state = loadState();
  const before = state.customPresets.length;
  state.customPresets = state.customPresets.filter((p) => p.id !== id);
  saveState(state);
  return { deleted: state.customPresets.length < before, id };
}

export function createCustomCategory(kind, id, label) {
  const cleanId = (id || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  if (!cleanId) throw new Error('分类 ID 只能包含字母、数字、连字符或下划线');
  const cleanLabel = (label || cleanId).trim();
  const baseDir = kind === 'plugin' ? VAULT_PLUGINS_DIR : VAULT_SKILLS_DIR;
  fs.mkdirSync(path.join(baseDir, cleanId), { recursive: true });

  const state = loadState();
  const list = kind === 'plugin' ? state.customCategories.plugin : state.customCategories.skill;
  const existing = list.find((c) => c.id === cleanId);
  if (existing) existing.label = cleanLabel;
  else list.push({ id: cleanId, label: cleanLabel });
  saveState(state);
  return { kind, id: cleanId, label: cleanLabel };
}

export function pickFolderNative() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const psScript = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        'Add-Type -AssemblyName System.Windows.Forms',
        '$f = New-Object System.Windows.Forms.Form',
        '$f.TopMost = $true',
        '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$d.Description = "选择目标项目文件夹 (Skill Vault Pilot)"',
        '$d.UseDescriptionForTitle = $true',
        'if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }',
      ].join('; ');
      execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', psScript], { timeout: 60000 }, (err, stdout) => {
        if (err) return resolve({ cancelled: true, path: '', error: err.message });
        const picked = (stdout || '').trim();
        resolve({ cancelled: !picked, path: picked });
      });
    } else if (process.platform === 'darwin') {
      execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select Project Folder")'], { timeout: 60000 }, (err, stdout) => {
        if (err) return resolve({ cancelled: true, path: '' });
        const picked = (stdout || '').trim();
        resolve({ cancelled: !picked, path: picked });
      });
    } else {
      execFile('zenity', ['--file-selection', '--directory', '--title=Select Project Folder'], { timeout: 60000 }, (err, stdout) => {
        if (err) return resolve({ cancelled: true, path: '' });
        const picked = (stdout || '').trim();
        resolve({ cancelled: !picked, path: picked });
      });
    }
  });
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

  // Execute non-destructive global pruning (respecting granular overrides if provided)
  const pruneSkillsList = Array.isArray(overrides?.pruneGlobalSkills)
    ? overrides.pruneGlobalSkills
    : prop.pruneGlobalSkills || [];
  const prunePluginsList = Array.isArray(overrides?.pruneGlobalPlugins)
    ? overrides.pruneGlobalPlugins
    : prop.pruneGlobalPlugins || [];

  const actuallyPrunedSkills = [];
  for (const s of pruneSkillsList) {
    const res = cleanupGlobalSkillCopy(s);
    if (res.removed) actuallyPrunedSkills.push(s);
  }
  const actuallyPrunedPlugins = [];
  for (const p of prunePluginsList) {
    const res = cleanupGlobalPluginCopy(p);
    if (res.removed) actuallyPrunedPlugins.push(p);
  }

  prop.status = 'approved';
  saveState(state);

  let finalSkills;
  let finalPlugins;
  if (Array.isArray(overrides?.skills) || Array.isArray(overrides?.plugins)) {
    finalSkills = Array.isArray(overrides?.skills) ? overrides.skills : prop.resultingSkills;
    finalPlugins = Array.isArray(overrides?.plugins) ? overrides.plugins : prop.resultingPlugins;
  } else if (
    Array.isArray(overrides?.addSkills) ||
    Array.isArray(overrides?.removeSkills) ||
    Array.isArray(overrides?.addPlugins) ||
    Array.isArray(overrides?.removePlugins)
  ) {
    const cur = readProjectConfig(prop.projectPath, vaultData);
    const sSet = new Set(cur.skills);
    for (const s of overrides.addSkills || []) sSet.add(s);
    for (const s of overrides.removeSkills || []) sSet.delete(s);
    const pSet = new Set(cur.plugins);
    for (const p of overrides.addPlugins || []) pSet.add(p);
    for (const p of overrides.removePlugins || []) pSet.delete(p);
    finalSkills = [...sSet];
    finalPlugins = [...pSet];
  } else {
    finalSkills = prop.resultingSkills;
    finalPlugins = prop.resultingPlugins;
  }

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
