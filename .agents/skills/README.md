# `.agents/skills/` — 本地项目技能索引

| 技能 | 入口 | 用途 |
|---|---|---|
| `design` | `.agents/skills/design/SKILL.md` | 界面/样式/设计系统任务入口：先读 `.agents/rules/design.md` 与 `design/readme.md`，再改 `src/` 或出原型 |
| `roadmap` | `.agents/skills/roadmap/SKILL.md` | 项目路线图/待办入口：查、建、推进、完成待办与交接关联，规则见 `.agents/roadmap/README.md` |

品牌设计系统的完整上游技能在 `design/SKILL.md`（已同步 Bluer Screen 品牌名）；本地入口只做路由，不复制正文，避免两份规则漂移。

新增本地技能：`.agents/skills/<name>/SKILL.md`（frontmatter 必须含 description），然后跑
`node scripts/sync-agent-entry.mjs --write` 生成客户端 stub（`.claude/skills/<name>/`，需随仓库提交，
否则干净克隆过不了门禁），再跑 `node scripts/check.mjs`。
