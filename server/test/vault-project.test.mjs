import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSkillFrontmatter, stripBom, CORE_GLOBAL_PLUGINS } from '../vault.mjs';
import { calculateBudget, inspectProject, writeProjectConfig, readProjectConfig, rollbackProject } from '../project.mjs';

test('stripBom removes leading UTF-8 BOM', () => {
  assert.equal(stripBom('\uFEFFhello'), 'hello');
  assert.equal(stripBom('hello'), 'hello');
});

test('parseSkillFrontmatter extracts name, multiline description, and char length', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-test-fm-'));
  try {
    const f = path.join(tmp, 'SKILL.md');
    fs.writeFileSync(
      f,
      '\uFEFF---\nname: sample-skill\ndescription: >-\n  First line\n  second line.\n---\n# Body\n',
      'utf8'
    );
    const res = parseSkillFrontmatter(f);
    assert.equal(res.name, 'sample-skill');
    assert.equal(res.description, 'First line second line.');
    assert.ok(res.frontmatterChars > 20);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('calculateBudget deduplicates global+project, includes builtin baseline, MCP count, and overlaps', () => {
  const mockVault = {
    skills: [
      { dirName: 'gemini-api', category: 'google-cloud', frontmatterChars: 1000, skillCount: 1 },
      { dirName: 'pdf', category: 'documents', frontmatterChars: 500, skillCount: 1 },
    ],
    plugins: [
      { dirName: 'gemini-api', category: 'google-dev', frontmatterChars: 1500, skillCount: 3, mcpServerCount: 1 },
      { dirName: 'cloudflare', category: 'dev-media', frontmatterChars: 5000, skillCount: 22, mcpServerCount: 1 },
    ],
    overlaps: [{ skill: 'gemini-api', plugin: 'gemini-api', reason: 'overlap' }],
    builtinSummary: { skillCount: 10, frontmatterChars: 4000 },
    globalSummary: {
      globalSkills: [{ dirName: 'pdf', inVault: true, frontmatterChars: 500 }],
      globalPlugins: [{ dirName: 'cloudflare', isCore: false, inVault: true, skillCount: 22, frontmatterChars: 5000 }],
    },
  };

  // pdf is already in global so should not be double-counted in projectOnlyChars
  const b1 = calculateBudget(['pdf', 'gemini-api'], ['gemini-api'], mockVault);
  assert.equal(b1.builtinChars, 4000);
  assert.equal(b1.globalChars, 5500);
  assert.equal(b1.projectOnlyChars, 2500);
  assert.equal(b1.totalChars, 12000);
  assert.equal(b1.activeMcpServers, 2);
  assert.equal(b1.activeOverlaps.length, 1);

  // Simulating global prune of cloudflare drops globalChars by 5000
  const b2 = calculateBudget(['pdf'], [], mockVault, { excludedGlobalPlugins: ['cloudflare'] });
  assert.equal(b2.globalChars, 500);
  assert.equal(b2.totalChars, 4500);
  assert.equal(b2.activeMcpServers, 0);
});

test('inspectProject detects monorepo subdirectories and Python/Node/Wrangler signals', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-test-proj-'));
  try {
    fs.mkdirSync(path.join(tmp, 'frontend'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'deploy', 'worker'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'frontend', 'package.json'),
      JSON.stringify({ dependencies: { react: '^19.0.0', '@google/genai': '^1.0.0' } })
    );
    fs.writeFileSync(path.join(tmp, 'deploy', 'worker', 'wrangler.toml'), 'name = "demo"\n');
    fs.writeFileSync(path.join(tmp, 'pyproject.toml'), 'dependencies = ["pypdf"]\n');

    const mockVault = {
      skills: [
        { dirName: 'frontend-design', category: 'design-creative', frontmatterChars: 280, skillCount: 1 },
        { dirName: 'pdf', category: 'documents', frontmatterChars: 500, skillCount: 1 },
      ],
      plugins: [
        { dirName: 'cloudflare', category: 'dev-media', frontmatterChars: 5600, skillCount: 22, mcpServerCount: 1 },
        { dirName: 'gemini-api', category: 'google-dev', frontmatterChars: 1500, skillCount: 3, mcpServerCount: 1 },
        { dirName: 'chrome-devtools-plugin', category: 'dev-media', frontmatterChars: 1900, skillCount: 6, mcpServerCount: 0 },
      ],
      overlaps: [],
      builtinSummary: { skillCount: 0, frontmatterChars: 0 },
      globalSummary: { globalSkills: [], globalPlugins: [] },
    };

    const report = inspectProject(tmp, mockVault);
    assert.ok(report.recommendedSkills.includes('frontend-design'));
    assert.ok(report.recommendedSkills.includes('pdf'));
    assert.ok(report.recommendedPlugins.includes('cloudflare'));
    assert.ok(report.recommendedPlugins.includes('gemini-api'));
    assert.ok(report.recommendedPlugins.includes('chrome-devtools-plugin'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CORE_GLOBAL_PLUGINS protects essential plugins', () => {
  assert.ok(CORE_GLOBAL_PLUGINS.has('skill-vault-pilot'));
  assert.ok(CORE_GLOBAL_PLUGINS.has('antigravity-pulse'));
});

test('writeProjectConfig, readProjectConfig, and rollbackProject round-trip cleanly', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-test-rw-'));
  try {
    const mockVault = {
      skills: [{ dirName: 'pdf', category: 'documents', frontmatterChars: 500, skillCount: 1 }],
      plugins: [{ dirName: 'cloudflare', category: 'dev-media', frontmatterChars: 5600, skillCount: 22, mcpServerCount: 1 }],
      overlaps: [],
      builtinSummary: { skillCount: 0, frontmatterChars: 0 },
      globalSummary: { globalSkills: [], globalPlugins: [] },
    };

    writeProjectConfig(tmp, ['pdf'], ['cloudflare'], mockVault, 'unit-test');
    const cfg = readProjectConfig(tmp, mockVault);
    assert.deepEqual(cfg.skills, ['pdf']);
    assert.deepEqual(cfg.plugins, ['cloudflare']);

    // Clean up test entry from history by rolling back
    const stateFile = path.join(os.homedir(), '.gemini', 'skill-vault', 'state.json');
    if (fs.existsSync(stateFile)) {
      const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const rec = st.history.find((h) => h.projectPath === path.resolve(tmp));
      if (rec) {
        rollbackProject(tmp, rec.id, mockVault);
        const after = readProjectConfig(tmp, mockVault);
        assert.deepEqual(after.skills, []);
        assert.deepEqual(after.plugins, []);
      }
      st.history = st.history.filter((h) => h.projectPath !== path.resolve(tmp));
      st.recentProjects = st.recentProjects.filter((p) => p !== path.resolve(tmp));
      fs.writeFileSync(stateFile, JSON.stringify(st, null, 2), 'utf8');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
