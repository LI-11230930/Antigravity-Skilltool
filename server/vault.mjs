import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

export const HOME_DIR = os.homedir();
export const VAULT_ROOT = path.join(HOME_DIR, '.gemini', 'skill-vault');
export const VAULT_SKILLS_DIR = path.join(VAULT_ROOT, 'skills');
export const VAULT_PLUGINS_DIR = path.join(VAULT_ROOT, 'plugins');
export const GLOBAL_SKILLS_DIR = path.join(HOME_DIR, '.gemini', 'config', 'skills');
export const GLOBAL_PLUGINS_DIR = path.join(HOME_DIR, '.gemini', 'config', 'plugins');
export const BUILTIN_SKILLS_DIR = path.join(HOME_DIR, '.gemini', 'antigravity', 'builtin', 'skills');
export const STATE_FILE = path.join(VAULT_ROOT, 'state.json');

export const CORE_GLOBAL_PLUGINS = new Set([
  'skill-vault-pilot',
  'antigravity-office-viewer',
  'antigravity-pulse',
  'dsh-toolkit',
]);

// Effective combined (builtin + global + project) metadata character budget
export const BUDGET_SAFE_CHARS = 38000;
export const BUDGET_MAX_CHARS = 48000;

export const KNOWN_OVERLAP_PAIRS = [
  ['gemini-api', 'gemini-api'],
  ['retrieving-developer-knowledge', 'google-developer-knowledge'],
];

export const CATEGORY_LABELS = {
  'google-cloud': 'Google Cloud 与 AI',
  'documents': '文档与办公写作',
  'design-creative': '前端与视觉创意',
  'tools-assistant': '工具与专项助手',
  'science-bio': '科研与生物信息',
  'google-dev': 'Google 开发插件',
  'google-workspace': 'Google Workspace',
  'dev-media': '开发调试与媒体',
  'uncategorized': '未分类',
};

export const DEFAULT_PRESETS = [
  {
    id: 'minimal-clean',
    name: '极简起步',
    description: '只保留最轻量的检索与文档技能，最大程度节省上下文容量',
    skills: ['finding-google-skills', 'pdf'],
    plugins: [],
  },
  {
    id: 'google-fullstack',
    name: 'Google Cloud / Firebase 全栈',
    description: '适合 Firebase、Cloud Run、Gemini API、登录认证与存储项目',
    skills: [
      'finding-google-skills',
      'firebase-basics',
      'cloud-run-basics',
      'google-cloud-recipe-auth',
      'google-cloud-storage-basics',
      'sign-in-with-google-web',
      'gemini-api',
    ],
    plugins: ['google-developer-knowledge'],
  },
  {
    id: 'web-cloudflare',
    name: 'Web / Cloudflare 调试开发',
    description: '前端设计 + Cloudflare Workers + Chrome DevTools 调试',
    skills: ['frontend-design', 'mcp-builder'],
    plugins: ['cloudflare', 'chrome-devtools-plugin'],
  },
  {
    id: 'office-writing',
    name: '办公文档与协作',
    description: '本地 Word/Excel/PPT/PDF 处理 + Google Workspace 套件',
    skills: ['docx', 'xlsx', 'pptx', 'pdf', 'doc-coauthoring', 'internal-comms'],
    plugins: ['gmail', 'gdocs', 'gsheets', 'gslides'],
  },
  {
    id: 'bio-research',
    name: '科研与生信分析',
    description: '按需开启化学、结构生物学、基因组学与文献检索（注意总预算较高）',
    skills: ['pdf'],
    plugins: ['scientific-literature', 'structural-biology', 'chemistry'],
  },
];

export function ensureVaultDirs() {
  fs.mkdirSync(VAULT_SKILLS_DIR, { recursive: true });
  fs.mkdirSync(VAULT_PLUGINS_DIR, { recursive: true });
}

export function stripBom(str) {
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

export function parseSkillFrontmatter(skillMdPath) {
  try {
    const raw = stripBom(fs.readFileSync(skillMdPath, 'utf8'));
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) {
      return { name: null, description: '', frontmatterChars: 0 };
    }
    const fm = match[1];
    let name = null;
    const nameMatch = fm.match(/^name:\s*(.+)$/m);
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^["']|["']$/g, '');
    }
    let description = '';
    const descLineMatch = fm.match(/^description:\s*(.*)$/m);
    if (descLineMatch) {
      const firstVal = descLineMatch[1].trim();
      if (firstVal === '>' || firstVal === '|-' || firstVal === '>-' || firstVal === '|') {
        const afterDesc = fm.slice(descLineMatch.index + descLineMatch[0].length);
        const lines = [];
        for (const line of afterDesc.split(/\r?\n/)) {
          if (line.trim() === '') continue;
          if (/^\s+/.test(line)) {
            lines.push(line.trim());
          } else {
            break;
          }
        }
        description = lines.join(' ');
      } else {
        description = firstVal.replace(/^["']|["']$/g, '');
      }
    }
    return {
      name,
      description,
      frontmatterChars: fm.length,
    };
  } catch {
    return { name: null, description: '', frontmatterChars: 0 };
  }
}

function findSkillMdFiles(dir, maxDepth = 3) {
  const results = [];
  function walk(current, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      const full = path.join(current, ent.name);
      if (ent.isFile() && ent.name === 'SKILL.md') {
        results.push(full);
      } else if (ent.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  }
  walk(dir, 0);
  return results;
}

function listDirNames(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

export function loadCustomMeta() {
  if (!fs.existsSync(STATE_FILE)) {
    return { customPresets: [], customCategories: { skill: [], plugin: [] } };
  }
  try {
    const parsed = JSON.parse(stripBom(fs.readFileSync(STATE_FILE, 'utf8')));
    return {
      customPresets: Array.isArray(parsed.customPresets) ? parsed.customPresets : [],
      customCategories: {
        skill: Array.isArray(parsed.customCategories?.skill) ? parsed.customCategories.skill : [],
        plugin: Array.isArray(parsed.customCategories?.plugin) ? parsed.customCategories.plugin : [],
      },
    };
  } catch {
    return { customPresets: [], customCategories: { skill: [], plugin: [] } };
  }
}

export function scanVault() {
  ensureVaultDirs();
  const customMeta = loadCustomMeta();
  const dynamicLabels = { ...CATEGORY_LABELS };
  for (const c of [...customMeta.customCategories.skill, ...customMeta.customCategories.plugin]) {
    if (c?.id && c?.label) dynamicLabels[c.id] = c.label;
  }
  const globalSkillSet = new Set(listDirNames(GLOBAL_SKILLS_DIR));
  const globalPluginSet = new Set(listDirNames(GLOBAL_PLUGINS_DIR));

  const skills = [];
  const skillCategories = new Set(listDirNames(VAULT_SKILLS_DIR));
  for (const cat of skillCategories) {
    const catDir = path.join(VAULT_SKILLS_DIR, cat);
    for (const dirName of listDirNames(catDir)) {
      const skillDir = path.join(catDir, dirName);
      const skillMd = path.join(skillDir, 'SKILL.md');
      if (!fs.existsSync(skillMd)) continue;
      const fm = parseSkillFrontmatter(skillMd);
      skills.push({
        kind: 'skill',
        id: `skill:${dirName}`,
        dirName,
        name: fm.name || dirName,
        category: cat,
        categoryLabel: dynamicLabels[cat] || cat,
        description: fm.description || '',
        frontmatterChars: fm.frontmatterChars,
        skillCount: 1,
        inGlobal: globalSkillSet.has(dirName),
        vaultPath: `~/.gemini/skill-vault/skills/${cat}/${dirName}`,
        absPath: skillDir,
      });
    }
  }

  const plugins = [];
  const pluginCategories = new Set(listDirNames(VAULT_PLUGINS_DIR));
  for (const cat of pluginCategories) {
    const catDir = path.join(VAULT_PLUGINS_DIR, cat);
    for (const dirName of listDirNames(catDir)) {
      const pluginDir = path.join(catDir, dirName);
      const pjPath = path.join(pluginDir, 'plugin.json');
      let displayName = dirName;
      let description = '';
      if (fs.existsSync(pjPath)) {
        try {
          const pj = JSON.parse(stripBom(fs.readFileSync(pjPath, 'utf8')));
          displayName = pj.displayName || pj.name || dirName;
          description = pj.description || '';
        } catch {
          // ignore malformed jsonc comments
        }
      }
      const skillFiles = findSkillMdFiles(path.join(pluginDir, 'skills'), 2);
      let totalChars = 0;
      const skillNames = [];
      for (const sf of skillFiles) {
        const fm = parseSkillFrontmatter(sf);
        totalChars += fm.frontmatterChars;
        skillNames.push(fm.name || path.basename(path.dirname(sf)));
      }
      const mcpPath = path.join(pluginDir, 'mcp_config.json');
      let mcpServerNames = [];
      if (fs.existsSync(mcpPath)) {
        try {
          const mcpJson = JSON.parse(stripBom(fs.readFileSync(mcpPath, 'utf8')));
          if (mcpJson?.mcpServers && typeof mcpJson.mcpServers === 'object') {
            mcpServerNames = Object.keys(mcpJson.mcpServers);
          }
        } catch { /* ignore */ }
      }
      plugins.push({
        kind: 'plugin',
        id: `plugin:${dirName}`,
        dirName,
        name: displayName,
        category: cat,
        categoryLabel: dynamicLabels[cat] || cat,
        description,
        frontmatterChars: totalChars,
        skillCount: skillFiles.length,
        skillNames,
        hasMcp: mcpServerNames.length > 0 || fs.existsSync(mcpPath),
        mcpServerCount: mcpServerNames.length,
        mcpServerNames,
        hasHooks: fs.existsSync(path.join(pluginDir, 'hooks.json')),
        hasRules: fs.existsSync(path.join(pluginDir, 'rules')),
        inGlobal: globalPluginSet.has(dirName),
        vaultPath: `~/.gemini/skill-vault/plugins/${cat}/${dirName}`,
        absPath: pluginDir,
      });
    }
  }

  // Global overview for cleanup assistant
  const vaultSkillNames = new Set(skills.map((s) => s.dirName));
  const vaultPluginNames = new Set(plugins.map((p) => p.dirName));

  const globalSkills = [];
  let globalSkillChars = 0;
  for (const dirName of globalSkillSet) {
    const sm = path.join(GLOBAL_SKILLS_DIR, dirName, 'SKILL.md');
    const fm = fs.existsSync(sm) ? parseSkillFrontmatter(sm) : { frontmatterChars: 0, description: '' };
    globalSkillChars += fm.frontmatterChars;
    globalSkills.push({
      dirName,
      inVault: vaultSkillNames.has(dirName),
      frontmatterChars: fm.frontmatterChars,
    });
  }

  const globalPlugins = [];
  let globalPluginChars = 0;
  let globalPluginSkillCount = 0;
  for (const dirName of globalPluginSet) {
    const pDir = path.join(GLOBAL_PLUGINS_DIR, dirName);
    const sFiles = findSkillMdFiles(path.join(pDir, 'skills'), 2);
    let chars = 0;
    for (const sf of sFiles) chars += parseSkillFrontmatter(sf).frontmatterChars;
    globalPluginChars += chars;
    globalPluginSkillCount += sFiles.length;
    globalPlugins.push({
      dirName,
      isCore: CORE_GLOBAL_PLUGINS.has(dirName),
      inVault: vaultPluginNames.has(dirName),
      skillCount: sFiles.length,
      frontmatterChars: chars,
    });
  }

  skills.sort((a, b) => a.category.localeCompare(b.category) || a.dirName.localeCompare(b.dirName));
  plugins.sort((a, b) => a.category.localeCompare(b.category) || a.dirName.localeCompare(b.dirName));

  // Scan Antigravity built-in skills baseline
  const builtinFiles = findSkillMdFiles(BUILTIN_SKILLS_DIR, 2);
  let builtinChars = 0;
  for (const bf of builtinFiles) {
    builtinChars += parseSkillFrontmatter(bf).frontmatterChars;
  }

  // Detect overlaps between standalone Vault skills and Vault plugins
  const overlaps = [];
  for (const s of skills) {
    for (const p of plugins) {
      const exactMatch = (p.skillNames || []).includes(s.name) || (p.skillNames || []).includes(s.dirName);
      const knownPair = KNOWN_OVERLAP_PAIRS.some(([sn, pn]) => sn === s.dirName && pn === p.dirName);
      if (exactMatch || knownPair) {
        overlaps.push({
          skill: s.dirName,
          plugin: p.dirName,
          reason: exactMatch
            ? `独立技能 ${s.dirName} 与插件 ${p.dirName} 内置技能重名`
            : `独立技能 ${s.dirName} 与插件 ${p.dirName} 功能高度重叠`,
        });
      }
    }
  }

  const customSkillCatIds = customMeta.customCategories.skill.map((c) => c.id);
  const customPluginCatIds = customMeta.customCategories.plugin.map((c) => c.id);

  return {
    vaultRoot: VAULT_ROOT,
    skills,
    plugins,
    overlaps,
    builtinSummary: {
      skillCount: builtinFiles.length,
      frontmatterChars: builtinChars,
    },
    categories: {
      skill: [
        ...new Set([
          ...Object.keys(CATEGORY_LABELS).filter((k) =>
            ['google-cloud', 'documents', 'design-creative', 'tools-assistant', 'uncategorized'].includes(k)
          ),
          ...skillCategories,
          ...customSkillCatIds,
        ]),
      ].map((id) => ({
        id,
        label: dynamicLabels[id] || id,
      })),
      plugin: [
        ...new Set([
          ...Object.keys(CATEGORY_LABELS).filter((k) =>
            ['science-bio', 'google-dev', 'google-workspace', 'dev-media', 'uncategorized'].includes(k)
          ),
          ...pluginCategories,
          ...customPluginCatIds,
        ]),
      ].map((id) => ({
        id,
        label: dynamicLabels[id] || id,
      })),
    },
    globalSummary: {
      skillCount: globalSkills.length,
      pluginCount: globalPlugins.length,
      pluginSkillCount: globalPluginSkillCount,
      totalFrontmatterChars: globalSkillChars + globalPluginChars,
      globalSkills,
      globalPlugins,
    },
    presets: [
      ...DEFAULT_PRESETS.map((p) => ({ ...p, isCustom: false })),
      ...customMeta.customPresets.map((p) => ({ ...p, isCustom: true })),
    ],
    limits: {
      safeChars: BUDGET_SAFE_CHARS,
      maxChars: BUDGET_MAX_CHARS,
    },
  };
}

function sanitizeSegment(seg) {
  if (!seg || typeof seg !== 'string') throw new Error('Invalid name');
  if (seg.includes('..') || seg.includes('/') || seg.includes('\\')) {
    throw new Error(`Invalid path segment: ${seg}`);
  }
  return seg.trim();
}

export function recategorizeItem(kind, dirName, fromCategory, toCategory) {
  const safeName = sanitizeSegment(dirName);
  const safeFrom = sanitizeSegment(fromCategory);
  const safeTo = sanitizeSegment(toCategory);
  if (safeFrom === safeTo) return { moved: false, message: '分类未变化' };

  const baseDir = kind === 'plugin' ? VAULT_PLUGINS_DIR : VAULT_SKILLS_DIR;
  const src = path.join(baseDir, safeFrom, safeName);
  const dstCat = path.join(baseDir, safeTo);
  const dst = path.join(dstCat, safeName);

  if (!fs.existsSync(src)) {
    throw new Error(`未找到源目录: ${src}`);
  }
  if (fs.existsSync(dst)) {
    throw new Error(`目标分类中已存在同名项: ${safeTo}/${safeName}`);
  }
  fs.mkdirSync(dstCat, { recursive: true });
  fs.renameSync(src, dst);
  return { moved: true, from: `${safeFrom}/${safeName}`, to: `${safeTo}/${safeName}` };
}

export function syncFromGlobal() {
  ensureVaultDirs();
  const current = scanVault();
  const existingSkills = new Set(current.skills.map((s) => s.dirName));
  const existingPlugins = new Set(current.plugins.map((p) => p.dirName));

  const addedSkills = [];
  for (const dirName of listDirNames(GLOBAL_SKILLS_DIR)) {
    if (existingSkills.has(dirName)) continue;
    const src = path.join(GLOBAL_SKILLS_DIR, dirName);
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) continue;
    const dstDir = path.join(VAULT_SKILLS_DIR, 'uncategorized');
    fs.mkdirSync(dstDir, { recursive: true });
    fs.cpSync(src, path.join(dstDir, dirName), { recursive: true });
    addedSkills.push(dirName);
  }

  const addedPlugins = [];
  for (const dirName of listDirNames(GLOBAL_PLUGINS_DIR)) {
    if (CORE_GLOBAL_PLUGINS.has(dirName) || existingPlugins.has(dirName)) continue;
    const src = path.join(GLOBAL_PLUGINS_DIR, dirName);
    if (!fs.existsSync(path.join(src, 'plugin.json'))) continue;
    const dstDir = path.join(VAULT_PLUGINS_DIR, 'uncategorized');
    fs.mkdirSync(dstDir, { recursive: true });
    fs.cpSync(src, path.join(dstDir, dirName), { recursive: true });
    addedPlugins.push(dirName);
  }

  return { addedSkills, addedPlugins };
}

export function cleanupGlobalSkillCopy(dirName) {
  const safeName = sanitizeSegment(dirName);
  const current = scanVault();
  const inVault = current.skills.find((s) => s.dirName === safeName);
  if (!inVault) {
    throw new Error(`安全拦截：${safeName} 尚未备份到 Skill Vault，拒绝从全局移出。`);
  }
  const globalTarget = path.join(GLOBAL_SKILLS_DIR, safeName);
  if (!fs.existsSync(globalTarget)) {
    return { removed: false, message: '全局目录中已不存在该技能' };
  }
  fs.rmSync(globalTarget, { recursive: true, force: true });
  return { removed: true, dirName: safeName, vaultBackup: inVault.vaultPath };
}

export function cleanupGlobalPluginCopy(dirName) {
  const safeName = sanitizeSegment(dirName);
  if (CORE_GLOBAL_PLUGINS.has(safeName)) {
    throw new Error(`安全拦截：${safeName} 是核心全局插件，不可移出全局。`);
  }
  const current = scanVault();
  const inVault = current.plugins.find((p) => p.dirName === safeName);
  if (!inVault) {
    throw new Error(`安全拦截：插件 ${safeName} 尚未备份到 Skill Vault，拒绝从全局移出。`);
  }
  const globalTarget = path.join(GLOBAL_PLUGINS_DIR, safeName);
  if (!fs.existsSync(globalTarget)) {
    return { removed: false, message: '全局目录中已不存在该插件' };
  }
  fs.rmSync(globalTarget, { recursive: true, force: true });
  return { removed: true, dirName: safeName, vaultBackup: inVault.vaultPath };
}

export function cleanupGlobalBatch(kind) {
  const current = scanVault();
  const removed = [];
  const skipped = [];
  if (kind === 'skill') {
    for (const s of current.globalSummary.globalSkills) {
      if (!s.inVault) {
        skipped.push(s.dirName);
        continue;
      }
      const res = cleanupGlobalSkillCopy(s.dirName);
      if (res.removed) removed.push(s.dirName);
    }
  } else if (kind === 'plugin') {
    for (const p of current.globalSummary.globalPlugins) {
      if (p.isCore || !p.inVault) {
        skipped.push(p.dirName);
        continue;
      }
      const res = cleanupGlobalPluginCopy(p.dirName);
      if (res.removed) removed.push(p.dirName);
    }
  }
  return { kind, removed, skipped };
}

export function restoreItemToGlobal(kind, dirName) {
  const safeName = sanitizeSegment(dirName);
  const current = scanVault();
  if (kind === 'skill') {
    const inVault = current.skills.find((s) => s.dirName === safeName);
    if (!inVault) throw new Error(`Vault 中未找到技能: ${safeName}`);
    const target = path.join(GLOBAL_SKILLS_DIR, safeName);
    fs.mkdirSync(GLOBAL_SKILLS_DIR, { recursive: true });
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(inVault.absPath, target, { recursive: true });
    return { restored: true, kind: 'skill', dirName: safeName };
  } else {
    const inVault = current.plugins.find((p) => p.dirName === safeName);
    if (!inVault) throw new Error(`Vault 中未找到插件: ${safeName}`);
    const target = path.join(GLOBAL_PLUGINS_DIR, safeName);
    fs.mkdirSync(GLOBAL_PLUGINS_DIR, { recursive: true });
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(inVault.absPath, target, { recursive: true });
    return { restored: true, kind: 'plugin', dirName: safeName };
  }
}

export function installRemoteSkillToVault(repo, skillName, targetCategory = 'uncategorized') {
  const safeRepo = (repo || '').trim();
  const safeSkill = sanitizeSegment(skillName);
  const safeCat = sanitizeSegment(targetCategory);
  if (!safeRepo || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(safeRepo)) {
    return Promise.reject(new Error('仓库格式应为 owner/repo，例如 google/skills 或 anthropics/skills'));
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-remote-'));
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.sslBackend',
    GIT_CONFIG_VALUE_0: 'openssl',
  };

  return new Promise((resolve, reject) => {
    execFile(
      npxCmd,
      ['skills', 'add', safeRepo, '-a', 'antigravity', '-y', '--copy', '-s', safeSkill],
      { cwd: tmpDir, env, timeout: 120000, shell: process.platform === 'win32' },
      (err, stdout, stderr) => {
        try {
          if (err) {
            return reject(new Error(`安装失败: ${(stderr || stdout || err.message).slice(-300)}`));
          }
          // Locate installed skill folder inside tmpDir/.agents/skills/<skill> or nested
          const found = findSkillMdFiles(tmpDir, 4).find(
            (f) => path.basename(path.dirname(f)).toLowerCase() === safeSkill.toLowerCase()
          );
          if (!found) {
            return reject(new Error(`未在下载结果中找到技能 ${safeSkill}`));
          }
          const fetchedDir = path.dirname(found);
          const dstCatDir = path.join(VAULT_SKILLS_DIR, safeCat);
          fs.mkdirSync(dstCatDir, { recursive: true });
          const dstDir = path.join(dstCatDir, safeSkill);
          if (fs.existsSync(dstDir)) fs.rmSync(dstDir, { recursive: true, force: true });
          fs.cpSync(fetchedDir, dstDir, { recursive: true });
          resolve({
            installed: true,
            repo: safeRepo,
            dirName: safeSkill,
            category: safeCat,
            vaultPath: `~/.gemini/skill-vault/skills/${safeCat}/${safeSkill}`,
          });
        } finally {
          try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
    );
  });
}
