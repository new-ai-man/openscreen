---
name: roadmap
description: 开始/收尾任务、查看接下来做什么、维护项目路线图或待办时使用：用 scripts/roadmap.mjs 查/建/推进/完成待办，结果过门禁。
---

# 路线图 / 待办（Bluer Screen）

1. 唯一真源是 `.agents/roadmap/roadmap.json`；`.agents/roadmap/ROADMAP.md` 是 `render` 生成的视图，**不手改**。完整规则见 `.agents/roadmap/README.md`。
2. 开始前先看：`node scripts/roadmap.mjs list`（或 `npm run roadmap -- list`）；单条详情 `show RM-xxx`。已有项先 `start RM-xxx`。
3. 发现新需求、能力差距或待验证项先登记：
   `node scripts/roadmap.mjs add "标题" --verify "怎么验收" --priority P1 --area <area> --platform <all|windows|macos|linux> --source "来源"`。
   `verify` 必填；`area` 用小写字母/数字/连字符。
4. 卡住：`block RM-xxx --reason "卡点"`；恢复用 `start RM-xxx`。返工：`reopen RM-xxx --reason "原因"`（`done` 或 `dropped` 都可重开）。范围决定不做/已被替代：`drop RM-xxx --reason "原因"`，进入「不做」区，不能冒充 `done`。
5. **只有真实验证通过才** `done RM-xxx --evidence "实际验证结果（命令输出/手动操作结论）"`。未验证、存疑、待验收的项保持 `todo`/`doing`/`blocked`，绝不能标 `done`；脚本和门禁会拒绝占位符或含未验证字样的 evidence。
6. 交接联动：`.agents/handoff/CURRENT.md` 头部写 `roadmap: RM-xxx`（多个逗号分隔，没有写 `roadmap: 无`），「下一步」写 RM 编号；先更新路线图再收尾交接。
7. 改完跑 `node scripts/roadmap.mjs check`（已包含在 `node scripts/check.mjs`）；手改过 JSON 先 `node scripts/roadmap.mjs render`。
