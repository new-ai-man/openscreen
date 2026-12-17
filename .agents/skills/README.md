# `.agents/skills/` — 本地项目技能索引

当前没有本地新增技能。品牌设计技能仍在上游位置 `design/SKILL.md`（设计系统 `design/DESIGN.md`），
不在此重复，避免两份规则漂移。

新增本地技能：`.agents/skills/<name>/SKILL.md`（frontmatter 必须含 description），然后跑
`node scripts/sync-agent-entry.mjs --write` 生成客户端 stub，再跑 `node scripts/check.mjs`。
