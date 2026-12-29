# `.agents/` — 本项目本地 AI 机制唯一权威源

> 本项目是 **Bluer Screen**，基于 MIT 协议的 OpenScreen 二次开发、由本地团队独立维护；
> 上游仅作为参考与可选的安全/重要修复来源，不例行同步。根目录 `AGENTS.md` 的技术正文沿袭自上游，
> 本地新增规则、技能、交接与机制配置只放本目录，不把上游内容复制进来。
> 各 AI 客户端（Claude Code 等）只放 stub 指针，由 `scripts/sync-agent-entry.mjs` 生成，不手改。

## 规则层归属

| 载体 | 归属与状态 | 处理 |
|---|---|---|
| `AGENTS.md` | 上游正文 + 本地 fork 头部说明 | 技术栈/命令/流程以它为准；本地补充放本目录 |
| `.harness/`、`.rusuban/`、`.opencode/` | 上游遗留（Mavis/reins、Rusuban 治理、Playwright prompts） | 仅供参考；`.rusuban/` 面向原维护者社区流程，不照搬；不与本地规则冲突时并存 |
| `design/` | UI/设计系统权威参考与品牌技能（继承自上游，入口已同步 Bluer Screen） | 改界面/设计前按 `.agents/rules/design.md` 与 `.agents/skills/design/SKILL.md` 执行；运行时 token 单一源是 `src/styles/design-tokens.css`，`design/tokens/v4.css` 只是再导出；旧 `design/*.html` 设计稿只作历史参考，产品代码是最终事实 |
| `.agents/`、`CLAUDE.md`、`scripts/sync-agent-entry.mjs`、`scripts/check.mjs`、`scripts/handoff.mjs` | 本地 fork 机制 | 在这里维护 |
| `technical-documentation/` | 项目现行技术参考 | 改代码导致事实变化时同次更新 |

冲突时：技术栈/命令/流程以 `AGENTS.md` 与 `technical-documentation/` 为准；本地规则只补充和指向它们。

## 根目录地图（本地补充）

| 路径 | 职责 | 归属/说明 |
|---|---|---|
| `src/` | React 界面、编辑器、时间线、i18n、AI 编辑功能 | 核心代码 |
| `electron/` | Electron 主进程、IPC、录制编排、MCP、CLI | 核心代码 |
| `electron/native/` | 原生采集与合成辅助：Swift `screencapturekit/`、C++ `wgc-capture/`、Linux `pipewire-capture/` | 构建后二进制在 `electron/native/bin/`（gitignored） |
| `crates/` | Rust compositor 与原生渲染 | 核心代码 |
| `plugin/` | AI 客户端插件（skills/scripts/evals/tests） | 插件独立交付；测试用 `npm run test:plugin` |
| `workbench/` | 独立工作台应用（自有 tsconfig/vitest） | 独立子应用，文档以法语为主 |
| `website/` | Docusaurus 官网与英文用户文档 | 独立站点，自有部署配置 |
| `site/` | 营销站点（独立 Vite 应用，自有 lockfile，当前未跟踪） | 与 `website/` 职责待收敛；**不纳入本轮改名/提交**，由站点负责人决定去留与域名 |
| `design/` | 设计系统、设计稿与品牌技能（权威参考；旧 HTML 设计稿只作历史参考） | 改 UI 走 `.agents/rules/design.md`；由 `scripts/check-design.mjs` 校验；被 Biome 忽略 |
| `docs/` | 设计草案、本地方案与素材索引 | 见 `docs/README.md`，不等于现行规范 |
| `technical-documentation/` | 架构 / 工程 / 测试现行参考 | 见其 `README.md` |
| `scripts/` | 构建、打包、校验脚本（大量被 CI/electron-builder 引用） | 平铺存放，不批量搬迁 |
| `build/` | 打包所需资源（AppStream/Flatpak/Appx 素材） | 非构建产物 |
| `icons/`、`public/` | 图标与静态资源；`public/` 含外部热链截图副本 | 热链副本不要删 |
| `tests/` | Playwright E2E 规格与 fixture | 单元测试与源码同目录 |
| `.github/`、`nix/`、`flake.nix` | CI 与 Linux/Nix 打包 | 改名时注意工作流硬编码的产物名 |
| `.agents/`、`.claude/`、`.handoff` 旧位 | 本地 AI 机制与交接 | `.handoff/` 已迁入 `.agents/handoff/` |

## 改名边界（Bluer Screen）

- **品牌层（对外可改名）**：包名、应用 productName/appId、窗口与 i18n 文案、README/本地文档、许可版权行。
- **技术兼容层（暂不改，避免破坏用户文件与既有安装）**：`.openscreen` 项目扩展名、
  `openscreen_*` 存储键、`OPENSCREEN_*` 环境变量、`openscreen` CLI/管道名、MCP 服务器名、
  用户数据目录名。要改必须配套迁移与兼容代码，不在纯品牌调整里顺手做。
- **协议**：MIT 要求保留 `LICENSE` 原版权行并随分发附带；第三方许可继续由
  `scripts/generate-third-party-licenses.mjs` 生成并随包分发。详见根目录 `NOTICE.md`。
- **未完成项**：应用图标/截图等视觉资产、`website/`、`site/`、`.github` 发布签名身份与商店 ID、
  STT 模型托管地址，需新品牌素材、自有域名/仓库/签名后再替换。

## 结构

```
.agents/
├── kit.json                配置唯一源（客户端列表 / 入口指针 / 门禁项），脚本读这里
├── README.md               本文件
├── rules/                  本地细分规则正文（铁律在 AGENTS.md，这里按主题放正文）
├── skills/                 本地项目技能（design/ 为入口；每技能 = <名>/SKILL.md；README.md 是索引）
├── roadmap/                项目路线图 / 待办唯一真源（roadmap.json + 生成的 ROADMAP.md + README.md）
└── handoff/                会话交接（CURRENT.md / TEMPLATE.md；archive / LOG 由脚本维护）
```

未复制 `packs/`、`tools/`、`registry/`、`mcp/`：本项目用不到；场景包参考源在
`~/Documents/HBuilderProjects/agents-kit`。

## 修改约定

- 改规则 / 技能 → 只改 `.agents/`；改完跑
  `node scripts/sync-agent-entry.mjs --write` + `node scripts/check.mjs`
- 不手改 `.claude/skills/`、`.claude/rules/`（stub 是生成物；`.gitignore` 放行了
  `.claude/rules/` 与 `.claude/skills/` 以便 stub 进仓库，否则干净克隆会过不了门禁）
- 新增技能 → 放 `.agents/skills/<名>/SKILL.md`（frontmatter 必须有 description），跑 `--write`
- 设计：改 UI/设计先读 `.agents/rules/design.md`，技能入口 `.agents/skills/design/SKILL.md`；改
  token 源 `src/styles/design-tokens.css` 后跑 `node scripts/check-design.mjs --sync-tokens`；
  新增硬编码颜色被基线拦住，确需新增跑 `--update-baseline` 并写明原因
- 项目级客户端当前只登记 Claude Code（`.claude/`）。OpenCode 直接读 `AGENTS.md`，不生成 stub。
- 交接：`node scripts/handoff.mjs new --title "..."` / `start` / `check` / `done` / `log "..."`；
  本机有全局骨架 `~/.config/opencode/handoff/` 时自动优先使用。
- 交接节奏：`CURRENT.md` 只放当前任务；任务收尾先 `log "一句话"` 再 `done`（自动归档为
  `archive/YYYY-MM-DD-标题.md` 并在 `LOG.md` 记 `[done]`）；切换下一个任务用 `new --title "标题"`，
  旧包自动归档，不要只改 `CURRENT.md` 不留历史。
- **事实同步（防止交接/文档落后）**：开工前看 `git status --short`、`git log -n 5 --oneline`、`roadmap.mjs list`、`CURRENT.md` 和相关文档顶部更正；用户确认的「已解决 / 不再做 / 换方案」要落到路线图和文档，不能只留在聊天。不再做的项用 `drop RM-xxx --reason "范围决定"` 标 `dropped`（保留历史，不是 `done`）；未验收仍需保留为待办/待验收。收尾时先更新路线图，再更新交接与 docs/规则，最后跑 `node scripts/check.mjs`。
- 路线图 / 待办（项目未完成事项的唯一真源）：`.agents/roadmap/roadmap.json`；`.agents/roadmap/ROADMAP.md`
  是 `node scripts/roadmap.mjs render` 生成的视图，不手改。开始任务前先 `node scripts/roadmap.mjs list`
  （或 `npm run roadmap -- list`）；新任务/新缺口先
  `add "标题" --verify "怎么验收" --priority P1 --area <领域> --platform <平台>`，开工 `start RM-xxx`，
  卡住 `block RM-xxx --reason "卡点"`；范围决定不做/已被替代用 `drop RM-xxx --reason "原因"`（进入「不做」区，
  不是完成）；**真实验证通过后**才能 `done RM-xxx --evidence "实际验证结果"`，
  未验证/存疑/占位符会被脚本和门禁拒绝。交接包用头部 `roadmap: RM-xxx` 关联；能力差距、待验收和未验证项
  必须留在路线图，不能只写在聊天、提交信息或 `下一步` 表格里。详见 `.agents/roadmap/README.md` 与技能
  `.agents/skills/roadmap/SKILL.md`。

## 脚本门禁分层

| 何时 | 跑什么 | 覆盖范围 |
|---|---|---|
| 内循环（改代码时） | `npm run typecheck` / `npm run typecheck:tests`（或 `node scripts/check-types.mjs all`）+ `npx vitest --run <相关文件...>` 或 `npm run test:changed` | 只碰本次链路：秒级类型检查 + 相关单测；不要用 `npx tsc`（可能取到全局新版），不要改一笔就跑全量 |
| 改完代码（默认） | `node scripts/check.mjs`（= `npm run check`） | kit 入口 / 交接 / 路线图 / 文档引用 / 设计门禁（token 同步、设计文档链接与反引号路径、颜色基线含非测试 TS/TSX 字符串）+ `i18n:check` + Biome lint + TypeScript（app 与 tests），约 15s |
| 收尾 / 提 PR 前 | `npm run check:full` | 默认门禁 + 全量 Vitest（`npm run test`）+ 插件测试（`npm run test:plugin`） |
| 提交瞬间（husky） | `.husky/pre-commit` → lint-staged → Biome | 仅暂存区 `ts/tsx/js/jsx/mjs/cjs/mts/cts/json` |
| CI（`.github/workflows/ci.yml`） | GitHub Actions | 仅 push / PR 到 `main`、`feat/ai-edition`、`release/**`、`integration/**` 触发；覆盖 lint、两套 typecheck、docs、AppStream、全量 test + plugin test、Vite build、Rust/Swift 与平台打包检查。当前 `feat/glb-virtual-avatar` 这类功能分支 push 不触发，提 PR 到 `main` 才跑，所以本地先过 `check.mjs` / `check:full` |
| 发版 / 平台构建 / 手动检查 | `build.yml`、`nix-*.yml`、`docs.yml`、手动 E2E 清单 | 产物打包、签名、发布、跨平台原生采集与手动清单；不在本地默认门禁里重复实现 |

- 门禁项统一登记在 `.agents/kit.json` 的 `gateScripts`，`scripts/check.mjs` 只按顺序执行，不内嵌具体检查。
- `npm run lint` / `typecheck` / `typecheck:tests` 与门禁共用 `scripts/check-lint.mjs`、`scripts/check-types.mjs`；CI 的两个 typecheck job 也调用同名 npm 脚本，避免命令漂移。
- 慢检查（全量单测、Playwright E2E、native 构建、Rust/Swift 测试）不进默认门禁：按 `AGENTS.md` 收尾跑 `check:full`，平台/原生风险由 CI 与 `technical-documentation/testing/manual-e2e-checklist.md` 兜底。

## 文档地图（本地补充）

| 要什么 | 去哪 |
|---|---|
| 命令、测试、PR/release、安全 | `AGENTS.md` |
| 任务执行 / 时间盒 / 验证节奏 | `.agents/rules/workflow.md` |
| 架构与各子系统 | `technical-documentation/README.md` |
| 测试写法 | `technical-documentation/testing/writing-tests.md` |
| 手动 E2E / 校验清单 | `technical-documentation/testing/manual-e2e-checklist.md` |
| Electron 约束（本地裁剪） | `.agents/rules/electron.md` |
| 界面/设计本地规则 | `.agents/rules/design.md`、本地技能 `.agents/skills/design/SKILL.md` |
| 设计系统与品牌技能 | `design/readme.md`、`design/DESIGN.md`、`design/SKILL.md` |
| 当前交接 | `.agents/handoff/CURRENT.md`（`node scripts/handoff.mjs start`） |
| 路线图 / 待办 | `.agents/roadmap/ROADMAP.md`（生成视图；`node scripts/roadmap.mjs list`；规则见 `.agents/roadmap/README.md`） |
| 开源归属与改名边界 | `NOTICE.md`、本文件「改名边界」 |
