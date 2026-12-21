# `.agents/rules/` — 本地细分规则

铁律只放 `AGENTS.md`（上游正文保持原样，常驻上下文要短）。本地主题性规则按「入口 + 正文」放这里：

```
.agents/rules/<主题>.md    ← 正文（AI 按需读）
.claude/rules/<主题>.md    ← 客户端 stub（由 scripts/sync-agent-entry.mjs 生成）
```

现有主题：

- `workflow.md` — 任务执行规则（验收先行、按风险选流程、沿改动链路探索、单一事实源实现、证据优先验证；时间是参考节奏不是硬门槛）
- `electron.md` — Electron 场景规则（按本仓库裁剪；上游指南为 `AGENTS.md`）
- `design.md` — 设计系统与界面规则（token 单一源、禁新增硬编码颜色、EDITOR CONTROLS、配置项说明统一、设置全流程通用、摄像头外观单一模型与双向同步、验证命令）

新增主题时按同写法往下写，改完跑 `node scripts/sync-agent-entry.mjs --write`，再跑
`node scripts/check.mjs` 校验指针不断链。
