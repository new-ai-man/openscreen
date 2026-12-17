# `.agents/` — 本项目本地 AI 机制唯一权威源

> 上游项目指南仍在根目录 `AGENTS.md`（正文原样保留，上游持续维护）；
> 本目录只放**本地新增**的规则、技能、交接与机制配置，不复制上游内容。
> 各 AI 客户端（Claude Code 等）只放 stub 指针，由 `scripts/sync-agent-entry.mjs` 生成，不手改。

## 与上游层的关系

| 载体 | 归属 | 处理 |
|---|---|---|
| `AGENTS.md` 正文（186 行） | 上游（`getopenscreen/openscreen`） | 只读，仅顶部有本地指针行 |
| `.harness/`、`.rusuban/`、`.opencode/`、`design/` | 上游 | 只读，不并入本目录 |
| `.agents/`、`CLAUDE.md`、`scripts/sync-agent-entry.mjs`、`scripts/check.mjs`、`scripts/handoff.mjs` | 本地 fork 机制 | 在这里维护 |

冲突时：技术栈/命令/流程以上游 `AGENTS.md` 为准，本地规则只补充和指向它。

## 结构

```
.agents/
├── kit.json                配置唯一源（客户端列表 / 入口指针 / 门禁项），脚本读这里
├── README.md               本文件
├── rules/                  本地细分规则正文（铁律在 AGENTS.md，这里按主题放正文）
├── skills/                 本地项目技能（每技能 = <名>/SKILL.md；README.md 是索引）
└── handoff/                会话交接（CURRENT.md / TEMPLATE.md；archive / LOG 由脚本维护）
```

未复制 `packs/`、`tools/`、`registry/`、`mcp/`：本项目用不到；场景包参考源在
`~/Documents/HBuilderProjects/agents-kit`。

## 修改约定

- 改规则 / 技能 → 只改 `.agents/`；改完跑
  `node scripts/sync-agent-entry.mjs --write` + `node scripts/check.mjs`
- 不手改 `.claude/skills/`、`.claude/rules/`（stub 是生成物；`.gitignore` 放行了
  `.claude/rules/` 以便 stub 进仓库）
- 新增技能 → 放 `.agents/skills/<名>/SKILL.md`（frontmatter 必须有 description），跑 `--write`
- 项目级客户端当前只登记 Claude Code（`.claude/`）。OpenCode 直接读 `AGENTS.md`，不生成 stub。
- 交接：`node scripts/handoff.mjs new --title "..."` / `start` / `check` / `done` / `log "..."`；
  本机有全局骨架 `~/.config/opencode/handoff/` 时自动优先使用。

## 文档地图（本地补充）

| 要什么 | 去哪 |
|---|---|
| 上游命令、测试、PR/release、安全 | `AGENTS.md` |
| 架构与各子系统 | `technical-documentation/README.md` |
| 测试写法 | `technical-documentation/testing/writing-tests.md` |
| 手动 E2E / 校验清单 | `technical-documentation/testing/manual-e2e-checklist.md` |
| Electron 约束（本地裁剪） | `.agents/rules/electron.md` |
| 设计系统与品牌技能 | `design/DESIGN.md`、`design/SKILL.md` |
| 当前交接 | `.agents/handoff/CURRENT.md`（`node scripts/handoff.mjs start`） |
