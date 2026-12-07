import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type VaultItem = {
  kind: 'skill' | 'plugin';
  id: string;
  dirName: string;
  name: string;
  category: string;
  categoryLabel: string;
  description: string;
  frontmatterChars: number;
  skillCount: number;
  skillNames?: string[];
  hasMcp?: boolean;
  mcpServerCount?: number;
  mcpServerNames?: string[];
  hasHooks?: boolean;
  hasRules?: boolean;
  inGlobal: boolean;
  vaultPath: string;
};

type Budget = {
  totalChars: number;
  totalSkillCount: number;
  builtinChars?: number;
  builtinSkillCount?: number;
  globalChars: number;
  globalSkillCount: number;
  projectOnlyChars: number;
  projectOnlySkillCount: number;
  activeMcpServers?: number;
  activeOverlaps?: { skill: string; plugin: string; reason: string }[];
  safeLimit: number;
  maxLimit: number;
  percent: number;
  level: 'healthy' | 'warning' | 'over';
};

type Proposal = {
  id: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
  projectPath: string;
  reason: string;
  addSkills: string[];
  removeSkills: string[];
  addPlugins: string[];
  removePlugins: string[];
  pruneGlobalSkills?: string[];
  pruneGlobalPlugins?: string[];
  resultingSkills: string[];
  resultingPlugins: string[];
  beforeBudget: Budget;
  afterBudget: Budget;
};

type HistoryRecord = {
  id: string;
  timestamp: string;
  projectPath: string;
  summary: string;
  skills: string[];
  plugins: string[];
  prunedGlobalSkills?: string[];
  prunedGlobalPlugins?: string[];
  budgetChars: number;
};

type FullState = {
  vault: {
    vaultRoot: string;
    skills: VaultItem[];
    plugins: VaultItem[];
    overlaps?: { skill: string; plugin: string; reason: string }[];
    builtinSummary?: { skillCount: number; frontmatterChars: number };
    categories: {
      skill: { id: string; label: string }[];
      plugin: { id: string; label: string }[];
    };
    globalSummary: {
      skillCount: number;
      pluginCount: number;
      pluginSkillCount: number;
      totalFrontmatterChars: number;
      globalSkills: { dirName: string; inVault: boolean; frontmatterChars: number }[];
      globalPlugins: { dirName: string; isCore: boolean; inVault: boolean; skillCount: number; frontmatterChars: number }[];
    };
    presets: { id: string; name: string; description: string; skills: string[]; plugins: string[]; isCustom?: boolean }[];
    limits: { safeChars: number; maxChars: number };
  };
  state: {
    recentProjects: string[];
    proposals: Proposal[];
    history: HistoryRecord[];
  };
  activeProjectPath: string;
  project: {
    projectPath: string;
    exists: boolean;
    skills: string[];
    plugins: string[];
    budget: Budget;
  } | null;
  initialTab?: 'project' | 'proposals' | 'vault' | 'history';
};

const app = new App({ name: 'Skill Vault Pilot', version: '1.0.0' }, {});

let data: FullState | null = null;
let activeTab: 'project' | 'proposals' | 'vault' | 'history' = 'project';
let projectPathInput = '';
let selectedSkills = new Set<string>();
let selectedPlugins = new Set<string>();
let searchQuery = '';
let kindFilter: 'all' | 'skill' | 'plugin' = 'all';
let categoryFilter = 'all';
let detectedSignals: string[] = [];
let busy = false;
let toastTimer: number | null = null;
let toastMsg = '';
let canSendMessage = false;
let showPresetForm = false;
let newPresetName = '';
let newCatKind: 'skill' | 'plugin' = 'skill';
let newCatId = '';
let newCatLabel = '';
let remoteRepo = 'google/skills';
let remoteSkillName = '';
let remoteTargetCat = 'google-cloud';

type ProposalDraft = {
  addSkills: Set<string>;
  removeSkills: Set<string>;
  addPlugins: Set<string>;
  removePlugins: Set<string>;
  pruneGlobalSkills: Set<string>;
  pruneGlobalPlugins: Set<string>;
};
const proposalDrafts = new Map<string, ProposalDraft>();

function getProposalDraft(p: Proposal): ProposalDraft {
  let d = proposalDrafts.get(p.id);
  if (!d) {
    d = {
      addSkills: new Set(p.addSkills || []),
      removeSkills: new Set(p.removeSkills || []),
      addPlugins: new Set(p.addPlugins || []),
      removePlugins: new Set(p.removePlugins || []),
      pruneGlobalSkills: new Set(p.pruneGlobalSkills || []),
      pruneGlobalPlugins: new Set(p.pruneGlobalPlugins || []),
    };
    proposalDrafts.set(p.id, d);
  }
  return d;
}

function showToast(msg: string) {
  toastMsg = msg;
  render();
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg = '';
    render();
  }, 3200);
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeLiveBudget(): Budget {
  if (!data) {
    return {
      totalChars: 0,
      totalSkillCount: 0,
      builtinChars: 0,
      builtinSkillCount: 0,
      globalChars: 0,
      globalSkillCount: 0,
      projectOnlyChars: 0,
      projectOnlySkillCount: 0,
      activeMcpServers: 0,
      activeOverlaps: [],
      safeLimit: 38000,
      maxLimit: 48000,
      percent: 0,
      level: 'healthy',
    };
  }
  const sMap = new Map(data.vault.skills.map((s) => [s.dirName, s]));
  const pMap = new Map(data.vault.plugins.map((p) => [p.dirName, p]));
  const gSkillSet = new Set(data.vault.globalSummary.globalSkills.map((s) => s.dirName));
  const gPluginSet = new Set(data.vault.globalSummary.globalPlugins.map((p) => p.dirName));

  const builtinChars = data.vault.builtinSummary?.frontmatterChars || 0;
  const builtinSkillCount = data.vault.builtinSummary?.skillCount || 0;
  const globalChars = data.vault.globalSummary.totalFrontmatterChars;
  const globalSkillCount = data.vault.globalSummary.skillCount + data.vault.globalSummary.pluginSkillCount;

  let projectOnlyChars = 0;
  let projectOnlySkillCount = 0;
  for (const s of selectedSkills) {
    const item = sMap.get(s);
    if (item && !gSkillSet.has(s)) {
      projectOnlyChars += item.frontmatterChars;
      projectOnlySkillCount += 1;
    }
  }
  for (const p of selectedPlugins) {
    const item = pMap.get(p);
    if (item && !gPluginSet.has(p)) {
      projectOnlyChars += item.frontmatterChars;
      projectOnlySkillCount += item.skillCount;
    }
  }

  let activeMcpServers = 0;
  const countedMcp = new Set<string>();
  for (const name of [...gPluginSet, ...selectedPlugins]) {
    if (countedMcp.has(name)) continue;
    countedMcp.add(name);
    const p = pMap.get(name);
    if (p?.mcpServerCount) activeMcpServers += p.mcpServerCount;
  }

  const activeSkillSet = new Set([...gSkillSet, ...selectedSkills]);
  const activePluginSet = new Set([...gPluginSet, ...selectedPlugins]);
  const activeOverlaps = (data.vault.overlaps || []).filter(
    (ov) => activeSkillSet.has(ov.skill) && activePluginSet.has(ov.plugin)
  );

  const totalChars = builtinChars + globalChars + projectOnlyChars;
  const totalSkillCount = builtinSkillCount + globalSkillCount + projectOnlySkillCount;
  const { safeChars, maxChars } = data.vault.limits;
  const percent = Math.min(200, Math.round((totalChars / safeChars) * 100));
  const level = totalChars > maxChars ? 'over' : totalChars > safeChars * 0.8 ? 'warning' : 'healthy';
  return {
    totalChars,
    totalSkillCount,
    builtinChars,
    builtinSkillCount,
    globalChars,
    globalSkillCount,
    projectOnlyChars,
    projectOnlySkillCount,
    activeMcpServers,
    activeOverlaps,
    safeLimit: safeChars,
    maxLimit: maxChars,
    percent,
    level,
  };
}

function applyPayload(payload: FullState, syncSelection = true) {
  data = payload;
  if (payload.initialTab) {
    activeTab = payload.initialTab;
  }
  if (syncSelection) {
    projectPathInput = payload.activeProjectPath || '';
    selectedSkills = new Set(payload.project?.skills || []);
    selectedPlugins = new Set(payload.project?.plugins || []);
  }
  render();
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  busy = true;
  render();
  try {
    const res = await app.callServerTool({ name, arguments: args });
    if (res.isError) {
      const txt = res.content?.map((c: any) => c.text).join('\n') || '操作失败';
      showToast(`失败: ${txt}`);
      return null;
    }
    return res.structuredContent as any;
  } catch (err: any) {
    showToast(`调用异常: ${err?.message || String(err)}`);
    return null;
  } finally {
    busy = false;
    render();
  }
}

async function refreshState(targetPath?: string) {
  const res = await callTool('app_get_state', targetPath ? { projectPath: targetPath } : {});
  if (res?.vault) {
    applyPayload(res, true);
  }
}

function renderProjectTab(): string {
  if (!data) return '<div class="empty">正在加载仓库数据...</div>';
  const budget = computeLiveBudget();
  const budgetLabel =
    budget.level === 'over'
      ? '超预算预警（建议裁剪）'
      : budget.level === 'warning'
      ? '接近安全上限'
      : '容量健康';

  const allItems: VaultItem[] = [
    ...(kindFilter === 'plugin' ? [] : data.vault.skills),
    ...(kindFilter === 'skill' ? [] : data.vault.plugins),
  ];

  const q = searchQuery.trim().toLowerCase();
  const filtered = allItems.filter((item) => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (!q) return true;
    return `${item.dirName} ${item.name} ${item.categoryLabel} ${item.description}`.toLowerCase().includes(q);
  });

  const allCats = [
    { id: 'all', label: '全部分类' },
    ...data.vault.categories.skill.filter((c) => data!.vault.skills.some((s) => s.category === c.id)),
    ...data.vault.categories.plugin.filter((c) => data!.vault.plugins.some((p) => p.category === c.id)),
  ].filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx);

  const grouped = new Map<string, { label: string; items: VaultItem[] }>();
  for (const item of filtered) {
    if (!grouped.has(item.category)) {
      grouped.set(item.category, { label: item.categoryLabel, items: [] });
    }
    grouped.get(item.category)!.items.push(item);
  }

  return `
    <div class="panel">
      <div class="row">
        <input id="project-path" class="path-input" type="text" placeholder="输入项目绝对路径，例如 D:\\MyProject" value="${escapeHtml(projectPathInput)}" />
        <button class="btn" id="btn-pick-folder" ${busy ? 'disabled' : ''}>浏览文件夹</button>
        ${
          data.state.recentProjects.length > 0
            ? `<select id="recent-select">
                <option value="">最近项目...</option>
                ${data.state.recentProjects
                  .map((p) => `<option value="${escapeHtml(p)}" ${p === projectPathInput ? 'selected' : ''}>${escapeHtml(p)}</option>`)
                  .join('')}
              </select>`
            : ''
        }
        <button class="btn" id="btn-load-project" ${busy ? 'disabled' : ''}>读取配置</button>
        <button class="btn ok" id="btn-inspect-project" ${busy ? 'disabled' : ''}>智能探测推荐</button>
        ${
          canSendMessage
            ? `<button class="btn" id="btn-ask-ai" ${busy ? 'disabled' : ''}>交给 AI 分析</button>`
            : ''
        }
      </div>
      ${
        detectedSignals.length > 0
          ? `<div class="row" style="margin-top:8px;">
              <span style="font-size:11.5px;color:var(--fg-2);">探测到技术特征：</span>
              ${detectedSignals.map((s) => `<span class="badge ok">${escapeHtml(s)}</span>`).join('')}
            </div>`
          : ''
      }
    </div>

    <div class="panel budget-wrap">
      <div class="row between">
        <div class="row">
          <strong>实际总上下文预算（内置基线 + 全局 + 本项目）</strong>
          <span class="badge ${budget.level === 'over' ? 'danger' : budget.level === 'warning' ? 'warn' : 'ok'}">${budgetLabel}</span>
          ${budget.activeMcpServers ? `<span class="badge">MCP 服务: ${budget.activeMcpServers}</span>` : ''}
        </div>
        <span style="font-size:12px;color:var(--fg-2);">
          内置 <strong>${(budget.builtinChars || 0).toLocaleString()}</strong> + 全局 <strong>${budget.globalChars.toLocaleString()}</strong> + 项目独有 <strong>${budget.projectOnlyChars.toLocaleString()}</strong> = <strong>${budget.totalChars.toLocaleString()}</strong> / ${budget.safeLimit.toLocaleString()} (${budget.percent}%)
        </span>
      </div>
      <div class="budget-bar">
        <div class="budget-fill ${budget.level}" style="width:${Math.min(100, budget.percent)}%"></div>
      </div>
      ${
        budget.activeOverlaps && budget.activeOverlaps.length > 0
          ? `<div style="font-size:11.5px;color:var(--warn);">⚠ 检测到 ${budget.activeOverlaps.length} 组功能重叠（建议二选一省预算）：${budget.activeOverlaps.map((o) => escapeHtml(o.reason)).join('；')}</div>`
          : ''
      }
      ${
        budget.globalChars > 18000
          ? `<div style="font-size:11.5px;color:var(--warn);">提示：当前主要预算被全局副本占用（${budget.globalChars.toLocaleString()} 字符），可前往「分类仓库与全局清理」一键移出全局（Vault 保留备份且随时可恢复）。</div>`
          : ''
      }
      <div class="row" style="margin-top:4px;">
        <span style="font-size:11.5px;color:var(--fg-2);">一键预设：</span>
        <div class="pills">
          ${data.vault.presets
            .map(
              (pr) =>
                `<span class="pill-wrap">
                  <button class="pill preset-btn" data-preset="${escapeHtml(pr.id)}" title="${escapeHtml(pr.description)}">${escapeHtml(pr.name)}</button>
                  ${pr.isCustom ? `<button class="pill-del preset-del" data-preset="${escapeHtml(pr.id)}" title="删除自定义预设">×</button>` : ''}
                </span>`
            )
            .join('')}
          <button class="pill" id="btn-toggle-preset-form">+ 存为预设</button>
          <button class="pill" id="btn-clear-selection">清空勾选</button>
        </div>
      </div>
      ${
        showPresetForm
          ? `<div class="row" style="margin-top:6px;">
              <input id="new-preset-name" type="text" placeholder="输入自定义预设名称（将保存当前勾选）" value="${escapeHtml(newPresetName)}" style="width:240px;" />
              <button class="btn primary sm" id="btn-save-preset" ${busy ? 'disabled' : ''}>保存预设</button>
              <button class="btn sm" id="btn-cancel-preset">取消</button>
            </div>`
          : ''
      }
    </div>

    <div class="panel">
      <div class="row between" style="margin-bottom:8px;">
        <div class="row">
          <input id="search-input" type="text" placeholder="搜索技能或插件名称/描述..." value="${escapeHtml(searchQuery)}" style="width:230px;" />
          <div class="pills">
            <button class="pill kind-btn ${kindFilter === 'all' ? 'active' : ''}" data-kind="all">全部 (${data.vault.skills.length + data.vault.plugins.length})</button>
            <button class="pill kind-btn ${kindFilter === 'skill' ? 'active' : ''}" data-kind="skill">Skill (${data.vault.skills.length})</button>
            <button class="pill kind-btn ${kindFilter === 'plugin' ? 'active' : ''}" data-kind="plugin">Plugin (${data.vault.plugins.length})</button>
          </div>
        </div>
      </div>
      <div class="pills">
        ${allCats
          .map(
            (c) =>
              `<button class="pill cat-btn ${categoryFilter === c.id ? 'active' : ''}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
          )
          .join('')}
      </div>
    </div>

    ${
      grouped.size === 0
        ? '<div class="empty">没有匹配的技能或插件</div>'
        : [...grouped.entries()]
            .map(
              ([catId, grp]) => `
            <div class="section-title">
              <span>${escapeHtml(grp.label)} <span style="color:var(--fg-3);font-weight:400;">(${catId})</span></span>
              <span>${grp.items.length} 项</span>
            </div>
            <div class="grid">
              ${grp.items
                .map((item) => {
                  const isSel = item.kind === 'skill' ? selectedSkills.has(item.dirName) : selectedPlugins.has(item.dirName);
                  return `
                  <div class="card item-card ${isSel ? 'selected' : ''}" data-kind="${item.kind}" data-name="${escapeHtml(item.dirName)}">
                    <div class="card-title">
                      <label>
                        <input type="checkbox" ${isSel ? 'checked' : ''} tabindex="-1" />
                        <span>${escapeHtml(item.dirName)}</span>
                      </label>
                      <span class="badge ${item.kind === 'plugin' ? 'accent' : ''}">${item.kind === 'plugin' ? `插件·${item.skillCount}技` : 'Skill'}</span>
                    </div>
                    <div class="card-desc">${escapeHtml(item.description || '无描述')}</div>
                    <div class="card-meta">
                      <span>${item.frontmatterChars} 字符</span>
                      ${item.hasMcp ? `<span class="badge">MCP${item.mcpServerCount ? `×${item.mcpServerCount}` : ''}</span>` : ''}
                      ${item.hasHooks ? '<span class="badge">Hook</span>' : ''}
                      ${item.hasRules ? '<span class="badge">Rule</span>' : ''}
                      ${item.inGlobal ? '<span class="badge warn">全局仍存在</span>' : ''}
                      ${
                        budget.activeOverlaps?.some(
                          (o) => (item.kind === 'skill' && o.skill === item.dirName) || (item.kind === 'plugin' && o.plugin === item.dirName)
                        )
                          ? '<span class="badge warn">功能重叠</span>'
                          : ''
                      }
                    </div>
                  </div>`;
                })
                .join('')}
            </div>`
            )
            .join('')
    }

    <div class="sticky-bar">
      <div style="font-size:12px;color:var(--fg-2);">
        目标项目：<strong>${escapeHtml(projectPathInput || '未填写')}</strong> · 已选 ${selectedSkills.size} 技能 / ${selectedPlugins.size} 插件
      </div>
      <div class="row">
        <button class="btn primary" id="btn-apply-config" ${busy || !projectPathInput.trim() ? 'disabled' : ''}>一键生成 / 更新项目配置</button>
      </div>
    </div>
  `;
}

function renderProposalsTab(): string {
  if (!data) return '';
  const pending = data.state.proposals.filter((p) => p.status === 'pending');
  const resolved = data.state.proposals.filter((p) => p.status !== 'pending');

  const renderCard = (p: Proposal) => {
    const isPending = p.status === 'pending';
    const draft = isPending ? getProposalDraft(p) : null;

    const renderChips = (
      items: string[] | undefined,
      field: keyof ProposalDraft,
      cls: string,
      prefix: string
    ) =>
      (items || [])
        .map((name) => {
          if (!isPending || !draft) {
            return `<span class="badge ${cls}">${prefix} ${escapeHtml(name)}</span>`;
          }
          const checked = draft[field].has(name);
          return `<label class="chip-check ${cls} ${checked ? '' : 'unchecked'}">
            <input type="checkbox" class="prop-item-check" data-pid="${escapeHtml(p.id)}" data-field="${field}" data-name="${escapeHtml(name)}" ${checked ? 'checked' : ''} />
            <span>${prefix} ${escapeHtml(name)}</span>
          </label>`;
        })
        .join('');

    return `
    <div class="proposal-card ${p.status}">
      <div class="row between">
        <div class="row">
          <strong>提案 #${escapeHtml(p.id)}</strong>
          <span class="badge ${isPending ? 'accent' : p.status === 'approved' ? 'ok' : 'danger'}">
            ${isPending ? '待确认（可逐项勾选微调）' : p.status === 'approved' ? '已批准应用' : '已拒绝'}
          </span>
          <span style="font-size:11.5px;color:var(--fg-2);">${escapeHtml(p.projectPath)}</span>
        </div>
        <span style="font-size:11px;color:var(--fg-3);">${new Date(p.createdAt).toLocaleString()}</span>
      </div>
      <div style="font-size:12.5px;">${escapeHtml(p.reason)}</div>
      <div class="chip-list">
        ${renderChips(p.addSkills, 'addSkills', 'ok', '+ 项目 Skill:')}
        ${renderChips(p.addPlugins, 'addPlugins', 'ok', '+ 项目 Plugin:')}
        ${renderChips(p.removeSkills, 'removeSkills', 'danger', '- 项目 Skill:')}
        ${renderChips(p.removePlugins, 'removePlugins', 'danger', '- 项目 Plugin:')}
        ${renderChips(p.pruneGlobalSkills, 'pruneGlobalSkills', 'warn', '✂ 全局移出 Skill:')}
        ${renderChips(p.pruneGlobalPlugins, 'pruneGlobalPlugins', 'warn', '✂ 全局移出 Plugin:')}
      </div>
      <div class="row between" style="font-size:11.5px;color:var(--fg-2);">
        <span>预算变化：${p.beforeBudget.percent}% (${p.beforeBudget.totalChars} 字符) → <strong>${p.afterBudget.percent}% (${p.afterBudget.totalChars} 字符)</strong></span>
        ${
          isPending
            ? `<div class="row">
                <button class="btn danger sm prop-reject" data-id="${escapeHtml(p.id)}" ${busy ? 'disabled' : ''}>拒绝</button>
                <button class="btn primary sm prop-approve" data-id="${escapeHtml(p.id)}" ${busy ? 'disabled' : ''}>批准已勾选项并应用</button>
              </div>`
            : ''
        }
      </div>
    </div>
  `;
  };

  return `
    <div class="section-title"><span>待审批 AI 提案</span><span>${pending.length} 条</span></div>
    ${pending.length === 0 ? '<div class="panel empty">暂无待审批提案。你可以在对话中让 AI 分析项目或检查预算，AI 提交的增删建议会出现在这里。</div>' : `<div class="table-list">${pending.map(renderCard).join('')}</div>`}
    ${
      resolved.length > 0
        ? `<div class="section-title" style="margin-top:16px;"><span>已处理提案</span><span>${resolved.length} 条</span></div>
           <div class="table-list">${resolved.slice(0, 10).map(renderCard).join('')}</div>`
        : ''
    }
  `;
}

function renderVaultTab(): string {
  if (!data) return '';
  const g = data.vault.globalSummary;
  const cleanupSkills = g.globalSkills.filter((s) => s.inVault);
  const cleanupPlugins = g.globalPlugins.filter((p) => p.inVault && !p.isCore);

  return `
    <div class="panel row between">
      <div>
        <strong>本地分类仓库</strong>
        <div style="font-size:11.5px;color:var(--fg-2);">${escapeHtml(data.vault.vaultRoot)} · 共 ${data.vault.skills.length} 条技能 / ${data.vault.plugins.length} 个插件</div>
      </div>
      <button class="btn primary" id="btn-sync-global" ${busy ? 'disabled' : ''}>从全局同步新增项到仓库</button>
    </div>

    <div class="section-title" style="margin-top:12px;"><span>在线安装远程技能直入 Vault（不污染全局 · 自动兼容 OpenSSL 代理）</span></div>
    <div class="panel row">
      <input id="remote-repo" type="text" placeholder="GitHub 仓库 (如 google/skills)" value="${escapeHtml(remoteRepo)}" style="width:180px;" />
      <input id="remote-skill" type="text" placeholder="技能名称 (如 firebase-basics)" value="${escapeHtml(remoteSkillName)}" style="width:190px;" />
      <select id="remote-cat">
        ${data.vault.categories.skill
          .map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === remoteTargetCat ? 'selected' : ''}>放入分类: ${escapeHtml(c.label)}</option>`)
          .join('')}
      </select>
      <button class="btn primary sm" id="btn-install-remote" ${busy ? 'disabled' : ''}>拉取到仓库</button>
    </div>

    <div class="section-title" style="margin-top:12px;">
      <span>全局精简助手（当前全局：${g.skillCount} 独立技能 + ${g.pluginCount} 插件 / 合计 ${g.totalFrontmatterChars.toLocaleString()} 字符）</span>
    </div>
    <div class="panel" style="font-size:12px;color:var(--fg-2);margin-bottom:8px;">
      <div style="margin-bottom:8px;">
        <strong>非破坏式安全保护</strong>：以下列出的全局技能与非核心插件<strong>均已确认在 Vault 中有完整备份</strong>。移出全局后立即释放全局上下文容量，且在下方仓库列表随时可点「恢复到全局」无损还原。
      </div>
      <div class="row">
        <button class="btn danger sm" id="btn-batch-clean-skills" ${busy || cleanupSkills.length === 0 ? 'disabled' : ''}>一键移出全部已备份全局技能 (${cleanupSkills.length})</button>
        <button class="btn danger sm" id="btn-batch-clean-plugins" ${busy || cleanupPlugins.length === 0 ? 'disabled' : ''}>一键移出全部已备份非核心全局插件 (${cleanupPlugins.length})</button>
      </div>
    </div>

    <div class="section-title"><span>可移出全局的非核心插件（释放容量最大）</span><span>${cleanupPlugins.length} 个</span></div>
    <div class="table-list">
      ${
        cleanupPlugins.length === 0
          ? '<div class="empty">全局非核心插件已全部精简（仅保留核心全局插件）</div>'
          : cleanupPlugins
              .map(
                (p) => `
              <div class="list-row">
                <div class="row">
                  <span class="badge accent">Plugin · ${p.skillCount} 技</span>
                  <strong>${escapeHtml(p.dirName)}</strong>
                  <span class="badge ok">Vault 已备份</span>
                  <span style="font-size:11.5px;color:var(--fg-3);">${p.frontmatterChars.toLocaleString()} 字符</span>
                </div>
                <button class="btn danger sm btn-clean-global-plugin" data-name="${escapeHtml(p.dirName)}" ${busy ? 'disabled' : ''}>移出全局（保留Vault）</button>
              </div>`
              )
              .join('')
      }
    </div>

    <div class="section-title" style="margin-top:14px;"><span>可移出全局的独立技能</span><span>${cleanupSkills.length} 条</span></div>
    <div class="table-list">
      ${
        cleanupSkills.length === 0
          ? '<div class="empty">全局独立技能已全部精简</div>'
          : cleanupSkills
              .map(
                (s) => `
              <div class="list-row">
                <div class="row">
                  <strong>${escapeHtml(s.dirName)}</strong>
                  <span class="badge ok">Vault 已备份</span>
                  <span style="font-size:11.5px;color:var(--fg-3);">${s.frontmatterChars} 字符</span>
                </div>
                <button class="btn danger sm btn-clean-global" data-name="${escapeHtml(s.dirName)}" ${busy ? 'disabled' : ''}>移出全局（保留Vault）</button>
              </div>`
              )
              .join('')
      }
    </div>

    <div class="section-title" style="margin-top:16px;"><span>仓库分类管理与恢复（下拉移动分类会自动同步已配置项目引用）</span></div>
    <div class="panel row" style="margin-bottom:8px;">
      <select id="new-cat-kind">
        <option value="skill" ${newCatKind === 'skill' ? 'selected' : ''}>Skill 分类</option>
        <option value="plugin" ${newCatKind === 'plugin' ? 'selected' : ''}>Plugin 分类</option>
      </select>
      <input id="new-cat-id" type="text" placeholder="分类目录ID (如 mobile-dev)" value="${escapeHtml(newCatId)}" style="width:170px;" />
      <input id="new-cat-label" type="text" placeholder="显示名称 (如 移动端开发)" value="${escapeHtml(newCatLabel)}" style="width:170px;" />
      <button class="btn ok sm" id="btn-create-cat" ${busy ? 'disabled' : ''}>+ 新建分类</button>
    </div>
    <div class="table-list">
      ${[...data.vault.skills, ...data.vault.plugins]
        .map((item) => {
          const cats = item.kind === 'plugin' ? data!.vault.categories.plugin : data!.vault.categories.skill;
          return `
          <div class="list-row">
            <div class="row">
              <span class="badge ${item.kind === 'plugin' ? 'accent' : ''}">${item.kind === 'plugin' ? 'Plugin' : 'Skill'}</span>
              <strong>${escapeHtml(item.dirName)}</strong>
              <span style="font-size:11.5px;color:var(--fg-3);">${item.frontmatterChars} 字符</span>
              ${item.inGlobal ? '<span class="badge warn">全局生效中</span>' : '<span class="badge ok">仅 Vault</span>'}
            </div>
            <div class="row">
              ${
                !item.inGlobal
                  ? `<button class="btn ok sm btn-restore-global" data-kind="${item.kind}" data-name="${escapeHtml(item.dirName)}" ${busy ? 'disabled' : ''}>恢复到全局</button>`
                  : ''
              }
              <select class="recat-select" data-kind="${item.kind}" data-name="${escapeHtml(item.dirName)}" data-from="${escapeHtml(item.category)}" ${busy ? 'disabled' : ''}>
                ${cats
                  .map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === item.category ? 'selected' : ''}>${escapeHtml(c.label)} (${escapeHtml(c.id)})</option>`)
                  .join('')}
              </select>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  `;
}

function renderHistoryTab(): string {
  if (!data) return '';
  const list = data.state.history;
  if (list.length === 0) {
    return '<div class="panel empty">暂无项目配置变更记录</div>';
  }
  return `
    <div class="table-list">
      ${list
        .map(
          (h) => `
        <div class="list-row">
          <div>
            <div class="row">
              <strong>${escapeHtml(h.summary)}</strong>
              <span class="badge">${h.skills.length} 技能 · ${h.plugins.length} 插件 · ${h.budgetChars} 字符</span>
            </div>
            <div style="font-size:11.5px;color:var(--fg-2);margin-top:2px;">
              ${escapeHtml(h.projectPath)} · ${new Date(h.timestamp).toLocaleString()}
            </div>
          </div>
          <button class="btn sm btn-rollback" data-id="${escapeHtml(h.id)}" data-project="${escapeHtml(h.projectPath)}" ${busy ? 'disabled' : ''}>一键回滚</button>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function render() {
  const root = document.getElementById('root');
  if (!root) return;
  const pendingCount = data?.state.proposals.filter((p) => p.status === 'pending').length || 0;

  root.innerHTML = `
    <div class="app-shell">
      <div class="header">
        <div class="brand">
          <div class="brand-icon">SV</div>
          <div>
            <h1>Skill Vault Pilot</h1>
            <div class="sub">分类技能与插件仓库 · 项目按需挂载 · AI 半自动预算调度</div>
          </div>
        </div>
        <button class="btn sm" id="btn-refresh" ${busy ? 'disabled' : ''}>刷新</button>
      </div>

      <div class="tabs">
        <button class="tab ${activeTab === 'project' ? 'active' : ''}" data-tab="project">项目配置</button>
        <button class="tab ${activeTab === 'proposals' ? 'active' : ''}" data-tab="proposals">
          AI 提案审批 ${pendingCount > 0 ? `<span class="badge accent">${pendingCount}</span>` : ''}
        </button>
        <button class="tab ${activeTab === 'vault' ? 'active' : ''}" data-tab="vault">分类仓库与全局清理</button>
        <button class="tab ${activeTab === 'history' ? 'active' : ''}" data-tab="history">变更历史与回滚</button>
      </div>

      ${activeTab === 'project' ? renderProjectTab() : ''}
      ${activeTab === 'proposals' ? renderProposalsTab() : ''}
      ${activeTab === 'vault' ? renderVaultTab() : ''}
      ${activeTab === 'history' ? renderHistoryTab() : ''}
    </div>
    ${toastMsg ? `<div class="toast">${escapeHtml(toastMsg)}</div>` : ''}
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll('.tab').forEach((el) => {
    el.addEventListener('click', () => {
      activeTab = (el as HTMLElement).dataset.tab as any;
      render();
    });
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => refreshState(projectPathInput || undefined));

  const pathEl = document.getElementById('project-path') as HTMLInputElement | null;
  pathEl?.addEventListener('input', () => {
    projectPathInput = pathEl.value;
    const applyBtn = document.getElementById('btn-apply-config') as HTMLButtonElement | null;
    if (applyBtn) applyBtn.disabled = busy || !projectPathInput.trim();
  });

  const recentEl = document.getElementById('recent-select') as HTMLSelectElement | null;
  recentEl?.addEventListener('change', () => {
    if (recentEl.value) {
      projectPathInput = recentEl.value;
      refreshState(projectPathInput);
    }
  });

  document.getElementById('btn-pick-folder')?.addEventListener('click', async () => {
    const res = await callTool('app_pick_folder', {});
    if (res?.picked?.path) {
      projectPathInput = res.picked.path;
      if (res.vault) applyPayload(res, true);
      else render();
      showToast(`已选择项目目录: ${projectPathInput}`);
    }
  });

  document.getElementById('btn-toggle-preset-form')?.addEventListener('click', () => {
    showPresetForm = !showPresetForm;
    render();
  });

  document.getElementById('btn-cancel-preset')?.addEventListener('click', () => {
    showPresetForm = false;
    newPresetName = '';
    render();
  });

  const presetNameEl = document.getElementById('new-preset-name') as HTMLInputElement | null;
  presetNameEl?.addEventListener('input', () => {
    newPresetName = presetNameEl.value;
  });

  document.getElementById('btn-save-preset')?.addEventListener('click', async () => {
    if (!newPresetName.trim()) return showToast('请输入预设名称');
    const res = await callTool('app_save_preset', {
      name: newPresetName.trim(),
      skills: [...selectedSkills],
      plugins: [...selectedPlugins],
      projectPath: projectPathInput || undefined,
    });
    if (res?.vault) {
      showPresetForm = false;
      newPresetName = '';
      applyPayload(res, false);
      showToast(`已保存自定义预设「${res.preset?.name}」`);
    }
  });

  document.querySelectorAll('.preset-del').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.preset!;
      const res = await callTool('app_delete_preset', { id, projectPath: projectPathInput || undefined });
      if (res?.vault) {
        applyPayload(res, false);
        showToast('已删除自定义预设');
      }
    });
  });

  document.querySelectorAll('.prop-item-check').forEach((el) => {
    el.addEventListener('change', () => {
      const cb = el as HTMLInputElement;
      const pid = cb.dataset.pid!;
      const field = cb.dataset.field as keyof ProposalDraft;
      const name = cb.dataset.name!;
      const prop = data?.state.proposals.find((x) => x.id === pid);
      if (!prop) return;
      const draft = getProposalDraft(prop);
      if (cb.checked) draft[field].add(name);
      else draft[field].delete(name);
      render();
    });
  });

  const catKindEl = document.getElementById('new-cat-kind') as HTMLSelectElement | null;
  catKindEl?.addEventListener('change', () => { newCatKind = catKindEl.value as any; });
  const catIdEl = document.getElementById('new-cat-id') as HTMLInputElement | null;
  catIdEl?.addEventListener('input', () => { newCatId = catIdEl.value; });
  const catLabelEl = document.getElementById('new-cat-label') as HTMLInputElement | null;
  catLabelEl?.addEventListener('input', () => { newCatLabel = catLabelEl.value; });

  document.getElementById('btn-create-cat')?.addEventListener('click', async () => {
    if (!newCatId.trim()) return showToast('请输入分类目录 ID');
    const res = await callTool('app_create_category', {
      kind: newCatKind,
      id: newCatId.trim(),
      label: newCatLabel.trim() || newCatId.trim(),
      projectPath: projectPathInput || undefined,
    });
    if (res?.vault) {
      newCatId = '';
      newCatLabel = '';
      applyPayload(res, false);
      showToast(`已创建分类: ${res.cat?.label} (${res.cat?.id})`);
    }
  });

  document.getElementById('btn-load-project')?.addEventListener('click', () => {
    if (!projectPathInput.trim()) return showToast('请先输入项目目录路径');
    refreshState(projectPathInput.trim());
  });

  document.getElementById('btn-inspect-project')?.addEventListener('click', async () => {
    if (!projectPathInput.trim()) return showToast('请先输入项目目录路径');
    const report = await callTool('app_inspect_project', { projectPath: projectPathInput.trim() });
    if (report) {
      detectedSignals = report.detectedSignals || [];
      selectedSkills = new Set(report.recommendedSkills || []);
      selectedPlugins = new Set(report.recommendedPlugins || []);
      showToast(`探测完成：推荐 ${selectedSkills.size} 技能 + ${selectedPlugins.size} 插件，请确认后点击「一键生成」`);
      render();
    }
  });

  document.getElementById('btn-ask-ai')?.addEventListener('click', async () => {
    if (!projectPathInput.trim()) return showToast('请先输入项目目录路径');
    try {
      await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `请使用 skill-vault-pilot 检查项目 ${projectPathInput.trim()} 的技术栈与当前预算，并通过 project_propose_changes 提交一份按需 Skill 与 Plugin 挂载建议给我审批。`,
          },
        ],
      });
      showToast('已发送分析请求给当前对话的 AI');
    } catch (e: any) {
      showToast(`无法发送消息: ${e?.message || e}`);
    }
  });

  document.querySelectorAll('.preset-btn').forEach((el) => {
    el.addEventListener('click', () => {
      const id = (el as HTMLElement).dataset.preset;
      const preset = data?.vault.presets.find((p) => p.id === id);
      if (!preset) return;
      selectedSkills = new Set(preset.skills.filter((s) => data!.vault.skills.some((x) => x.dirName === s)));
      selectedPlugins = new Set(preset.plugins.filter((p) => data!.vault.plugins.some((x) => x.dirName === p)));
      showToast(`已套用预设「${preset.name}」`);
      render();
    });
  });

  document.getElementById('btn-clear-selection')?.addEventListener('click', () => {
    selectedSkills.clear();
    selectedPlugins.clear();
    render();
  });

  const searchEl = document.getElementById('search-input') as HTMLInputElement | null;
  searchEl?.addEventListener('input', () => {
    searchQuery = searchEl.value;
    render();
    const next = document.getElementById('search-input') as HTMLInputElement | null;
    if (next) {
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    }
  });

  document.querySelectorAll('.kind-btn').forEach((el) => {
    el.addEventListener('click', () => {
      kindFilter = (el as HTMLElement).dataset.kind as any;
      render();
    });
  });

  document.querySelectorAll('.cat-btn').forEach((el) => {
    el.addEventListener('click', () => {
      categoryFilter = (el as HTMLElement).dataset.cat || 'all';
      render();
    });
  });

  document.querySelectorAll('.item-card').forEach((el) => {
    el.addEventListener('click', () => {
      const kind = (el as HTMLElement).dataset.kind;
      const name = (el as HTMLElement).dataset.name || '';
      const set = kind === 'plugin' ? selectedPlugins : selectedSkills;
      if (set.has(name)) set.delete(name);
      else set.add(name);
      render();
    });
  });

  document.getElementById('btn-apply-config')?.addEventListener('click', async () => {
    if (!projectPathInput.trim()) return showToast('请先输入项目目录路径');
    const res = await callTool('app_apply_project_config', {
      projectPath: projectPathInput.trim(),
      skills: [...selectedSkills],
      plugins: [...selectedPlugins],
      summary: `前端面板手动配置 (${selectedSkills.size} 技能, ${selectedPlugins.size} 插件)`,
    });
    if (res?.vault) {
      applyPayload(res, true);
      showToast('已生成项目 .agents/skills.json 与 .agents/plugins.json！');
    }
  });

  document.querySelectorAll('.prop-approve').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.id!;
      const prop = data?.state.proposals.find((x) => x.id === id);
      const draft = prop ? getProposalDraft(prop) : null;
      const args: Record<string, unknown> = { proposalId: id, approve: true };
      if (draft) {
        args.addSkills = [...draft.addSkills];
        args.removeSkills = [...draft.removeSkills];
        args.addPlugins = [...draft.addPlugins];
        args.removePlugins = [...draft.removePlugins];
        args.pruneGlobalSkills = [...draft.pruneGlobalSkills];
        args.pruneGlobalPlugins = [...draft.pruneGlobalPlugins];
      }
      const res = await callTool('app_resolve_proposal', args);
      if (res?.vault) {
        proposalDrafts.delete(id);
        applyPayload(res, true);
        showToast(`已按勾选项批准并应用提案 #${id}`);
      }
    });
  });

  document.querySelectorAll('.prop-reject').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.id!;
      const res = await callTool('app_resolve_proposal', { proposalId: id, approve: false });
      if (res?.vault) {
        applyPayload(res, false);
        showToast(`已拒绝提案 #${id}`);
      }
    });
  });

  const rRepoEl = document.getElementById('remote-repo') as HTMLInputElement | null;
  rRepoEl?.addEventListener('input', () => { remoteRepo = rRepoEl.value; });
  const rSkillEl = document.getElementById('remote-skill') as HTMLInputElement | null;
  rSkillEl?.addEventListener('input', () => { remoteSkillName = rSkillEl.value; });
  const rCatEl = document.getElementById('remote-cat') as HTMLSelectElement | null;
  rCatEl?.addEventListener('change', () => { remoteTargetCat = rCatEl.value; });

  document.getElementById('btn-install-remote')?.addEventListener('click', async () => {
    if (!remoteRepo.trim() || !remoteSkillName.trim()) return showToast('请填写 GitHub 仓库与技能名称');
    showToast(`正在从 ${remoteRepo.trim()} 拉取 ${remoteSkillName.trim()}...`);
    const res = await callTool('app_install_remote_skill', {
      repo: remoteRepo.trim(),
      skillName: remoteSkillName.trim(),
      category: remoteTargetCat,
      projectPath: projectPathInput || undefined,
    });
    if (res?.vault) {
      remoteSkillName = '';
      applyPayload(res, false);
      showToast(`已安装 ${res.installResult?.dirName} 到分类 ${res.installResult?.category}`);
    }
  });

  document.getElementById('btn-sync-global')?.addEventListener('click', async () => {
    const res = await callTool('app_sync_from_global', { projectPath: projectPathInput || undefined });
    if (res?.vault) {
      applyPayload(res, false);
      const s = res.syncResult;
      showToast(`同步完成：新增 ${s.addedSkills.length} 技能、${s.addedPlugins.length} 插件`);
    }
  });

  document.querySelectorAll('.recat-select').forEach((el) => {
    el.addEventListener('change', async () => {
      const sel = el as HTMLSelectElement;
      const res = await callTool('app_recategorize_item', {
        kind: sel.dataset.kind,
        dirName: sel.dataset.name,
        fromCategory: sel.dataset.from,
        toCategory: sel.value,
        projectPath: projectPathInput || undefined,
      });
      if (res?.vault) {
        applyPayload(res, false);
        const synced = res.moveResult?.updatedProjects?.length || 0;
        showToast(
          synced > 0
            ? `已将 ${sel.dataset.name} 移动到分类 ${sel.value}（已自动同步 ${synced} 个项目引用）`
            : `已将 ${sel.dataset.name} 移动到分类 ${sel.value}`
        );
      }
    });
  });

  document.querySelectorAll('.btn-clean-global').forEach((el) => {
    el.addEventListener('click', async () => {
      const name = (el as HTMLElement).dataset.name!;
      const res = await callTool('app_cleanup_global_skill', {
        dirName: name,
        projectPath: projectPathInput || undefined,
      });
      if (res?.vault) {
        applyPayload(res, false);
        showToast(`已将技能 ${name} 移出全局（Vault 副本已保留）`);
      }
    });
  });

  document.querySelectorAll('.btn-clean-global-plugin').forEach((el) => {
    el.addEventListener('click', async () => {
      const name = (el as HTMLElement).dataset.name!;
      const res = await callTool('app_cleanup_global_plugin', {
        dirName: name,
        projectPath: projectPathInput || undefined,
      });
      if (res?.vault) {
        applyPayload(res, false);
        showToast(`已将插件 ${name} 移出全局（Vault 副本已保留）`);
      }
    });
  });

  document.getElementById('btn-batch-clean-skills')?.addEventListener('click', async () => {
    const res = await callTool('app_cleanup_global_batch', {
      kind: 'skill',
      projectPath: projectPathInput || undefined,
    });
    if (res?.vault) {
      applyPayload(res, false);
      showToast(`已批量移出 ${res.batchResult?.removed?.length || 0} 条全局独立技能（均保留 Vault 备份）`);
    }
  });

  document.getElementById('btn-batch-clean-plugins')?.addEventListener('click', async () => {
    const res = await callTool('app_cleanup_global_batch', {
      kind: 'plugin',
      projectPath: projectPathInput || undefined,
    });
    if (res?.vault) {
      applyPayload(res, false);
      showToast(`已批量移出 ${res.batchResult?.removed?.length || 0} 个非核心全局插件（均保留 Vault 备份）`);
    }
  });

  document.querySelectorAll('.btn-restore-global').forEach((el) => {
    el.addEventListener('click', async () => {
      const kind = (el as HTMLElement).dataset.kind!;
      const name = (el as HTMLElement).dataset.name!;
      const res = await callTool('app_restore_to_global', {
        kind,
        dirName: name,
        projectPath: projectPathInput || undefined,
      });
      if (res?.vault) {
        applyPayload(res, false);
        showToast(`已将 ${name} 从 Vault 恢复到全局目录`);
      }
    });
  });

  document.querySelectorAll('.btn-rollback').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = (el as HTMLElement).dataset.id!;
      const proj = (el as HTMLElement).dataset.project!;
      const res = await callTool('app_rollback', { projectPath: proj, historyId: id });
      if (res?.vault) {
        applyPayload(res, true);
        showToast(`已回滚至变更前配置 (#${id})`);
      }
    });
  });
}

// Register MCP App handlers BEFORE connect()
app.ontoolresult = (result: any) => {
  if (result?.structuredContent?.vault) {
    applyPayload(result.structuredContent as FullState, true);
  }
};

app.onhostcontextchanged = (ctx: any) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  render();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  const caps: any = app.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);
  if (!data) {
    await refreshState();
  } else {
    render();
  }
}

init().catch((err) => {
  const root = document.getElementById('root');
  if (root) root.innerHTML = `<div class="empty">初始化失败: ${escapeHtml(String(err))}</div>`;
});
