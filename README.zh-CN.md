<div align="center">

# Antigravity-Skilltool（`Skill Vault Pilot`）

**专为 Google Antigravity 打造的原生 MCP App 综合插件：分类管理 Skill 与 Plugin 仓库、图形化一键生成项目配置、全局+项目组合上下文预算监控、AI 半自动按需挂载与非破坏式裁剪**

[English](./README.md) | [简体中文](./README.zh-CN.md)

</div>

---

## 为什么需要这个插件？

在 **Google Antigravity** 中，随着全局安装的独立 `SKILL.md` 技能和大型官方/科研插件越来越多，系统注入的 `<skills>` 元数据容量会迅速撑爆，导致关键技能在会话中被静默截断排除。

但现有方案各有明显痛点：
- 通用切换工具（如 `cc-switch`、`skills-manager`）只管独立 `SKILL.md`，**无法接管 Antigravity 专属插件**（而单个科研/云插件往往内置 15~22 条技能，才是容量消耗大户）。
- Antigravity 原生的 `.agents/skills.json` / `.agents/plugins.json` 不仅需要手写 JSON，而且**项目级配置无法屏蔽全局目录中已加载的技能和插件**。
- 命令行包管理方案学习门槛高，缺乏直观的预算可视化与 AI 协同调度。

**Antigravity-Skilltool（`skill-vault-pilot`）** 以 **Antigravity 原生内嵌前端界面（MCP App）** 彻底解决上述问题——无需打开外部浏览器、无需记忆命令、无需手改 JSON，仅需键鼠点选即可全盘掌控。

---

## 核心功能亮点

### 1. Antigravity 原生内嵌图形化前端（MCP App）
- **左侧栏全屏视图**：开新项目前直接点开，浏览全部分类仓库、勾选配置。
- **右侧栏辅助面板（`+` 菜单）**：项目开发过程中随时呼出，实时查看预算、审批 AI 提案。
- 自动适配 Antigravity 的**深色 / 浅色原生主题**，零外部依赖。

### 2. Skill 与 Plugin 统一分类仓库（`~/.gemini/skill-vault/`）
- 同时收纳独立 **Skill** 与 Antigravity **Plugin**，内置常用分类并支持在面板**新建自定义分类**。
- 下拉框**实时移动分类**，并**自动同步更新所有已托管项目的 `.agents/*.json` 引用路径**，避免旧项目失效。
- **面板内在线拉取（`skills.sh`）**：直接从 GitHub 仓库（如 `google/skills`、`anthropics/skills`）拉取技能直入指定 Vault 分类，不污染全局（内置 Windows OpenSSL 代理兼容）。
- **原生文件夹选择器 + 自定义预设 + 零拷贝挂载**：点击“浏览文件夹”直接选项目，支持将当前勾选保存为自定义预设一键复用。

### 3. 全链路组合预算监控（内置基线 + 全局 + 项目）与重叠告警
- 实时统计 **真实生效总预算（Antigravity 内置基线 + 全局常驻 + 本项目独有）**，同时展示活跃 **MCP Server 数量**。
- **功能重叠自动提醒**：当独立技能与插件内置技能重名或高度重叠（如 `gemini-api` 技能与 `gemini-api` 插件）时自动标黄提示，避免重复占用预算。

### 4. AI 半自动智能调度（Monorepo 探测 · 按需挂载 · 逐项微调审批 · 全局裁剪）
- **3 层 Monorepo 技术栈探测**：自动深入 `frontend/`、`desktop/`、`deploy/`、`src/`、`extensions/` 等子目录识别 Node.js、Python、Cloudflare Workers、Firebase、Gemini SDK、浏览器扩展与文档/生信文件。
- AI 可在同一份提案（`project_propose_changes`）中**同时提出**项目挂载、已完成阶段卸载、以及**全局无关高耗项的非破坏式裁剪**。
- **逐项勾选微调审批**：待审批提案卡片里的每一条新增/裁剪项都自带复选框，可按需取消某几项后再一键 **「批准已勾选项并应用」**。

### 5. 非破坏式安全保护 & 一键恢复 / 回滚
- **强制备份校验**：任何移出全局的操作前，服务端都会强制校验 `~/.gemini/skill-vault/` 中已存在完整备份，未备份绝不移出。
- **核心全局插件保护**：自动保护核心全局插件（`skill-vault-pilot`、`antigravity-pulse`、`antigravity-office-viewer`、`dsh-toolkit`）不被误移出。
- **100% 可逆**：支持**一键批量移出全部已备份全局技能 / 非核心全局插件**，随时在仓库列表点击 **「恢复到全局」** 无损还原；**「变更历史」** 支持**一键回滚**（同时还原 `.agents/*.json` 与被移出的全局副本）。

---

## 快速安装

### 环境要求
- **Google Antigravity**（支持 MCP Apps）
- **Node.js >= 20**

### 方式一：一键脚本安装（推荐）

**Windows（PowerShell）：**
```powershell
git clone https://github.com/LI-11230930/Antigravity-Skilltool.git
cd Antigravity-Skilltool
.\install.ps1
```

**macOS / Linux：**
```bash
git clone https://github.com/LI-11230930/Antigravity-Skilltool.git
cd Antigravity-Skilltool
chmod +x install.sh && ./install.sh
```

### 方式二：手动安装
1. 将本仓库复制到 `~/.gemini/config/plugins/skill-vault-pilot/`。
2. 安装依赖并打包单一 HTML 前端：
   ```bash
   cd ~/.gemini/config/plugins/skill-vault-pilot/server
   npm install
   npm run build:ui
   ```
3. 重新加载 Antigravity 或开启新会话即可在左侧栏与右侧 `+` 面板看到 **Skill Vault Pilot**。

---

## 推荐使用流程

1. **非破坏式同步入库**：在左侧栏打开 **Skill Vault Pilot** → 进入 **「分类仓库与全局清理」** → 点击 **「从全局同步新增项到仓库」**，先将现有全局 Skill/Plugin 备份入库并按需调整分类。
2. **新项目一键选配**：切到 **「项目配置」** → 输入项目路径 → 点击 **「智能探测推荐」** 或套用场景预设 → 微调勾选 → 点击 **「一键生成 / 更新项目配置」**。
3. **开发中交给 AI 协同管理**：直接对 AI 说「分析这个项目的技术栈和预算，提交按需挂载与全局裁剪提案给我审批」→ 在审批卡片点 **「批准并应用」** 立即生效。
4. **随时精简或恢复全局**：确认 Vault 运转顺手后，可在面板一键批量移出已备份的全局副本，彻底告别上下文截断；需要某个项回到全局时，点 **「恢复到全局」** 即可。

---

## 项目结构

```text
Antigravity-Skilltool/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # 通过 ${PLUGIN_ROOT} 启动 stdio MCP 服务
├── assets/logo.svg                    # 插件图标
├── skills/skill-vault-pilot/SKILL.md  # 轻量 AI 调度技能指令
├── server/
│   ├── index.mjs                      # MCP 服务端（5 个模型可见工具 + 11 个前端专属工具）
│   ├── vault.mjs                      # 分类仓库扫描、非破坏式移出全局与恢复引擎
│   ├── project.mjs                    # 技术栈探测、组合预算计算、提案审批与历史回滚
│   └── package.json
└── ui/
    ├── app.ts                         # MCP App 前端逻辑（@modelcontextprotocol/ext-apps）
    ├── styles.css                     # 自适应宿主深/浅主题样式
    └── build.mjs                      # esbuild 单文件 HTML 打包脚本 -> server/dist/app.html
```

### 模型可见 MCP 工具清单
| 工具名 | 作用 |
| --- | --- |
| `open_vault_ui` | 打开原生交互面板（支持左侧栏 `global` 全屏与右侧 `aux_pane`） |
| `vault_search` | 检索 `~/.gemini/skill-vault` 分类目录，不占用上下文预算 |
| `project_inspect` | 探测项目技术栈特征并推荐最小化 Skill / Plugin 集合 |
| `project_budget_status` | 体检全局 + 项目组合预算与高耗大户清单 |
| `project_propose_changes` | 提交半自动提案（同时支持项目挂载/卸载与全局非破坏式裁剪） |

---

## 开源协议

[MIT](./LICENSE)
