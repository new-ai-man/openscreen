# 交接：Oil Studio 口播模式倒推与交接纠偏

scope: project:openscreen
state: 进行中
roadmap: RM-009,RM-002,RM-010
receiver: agent
owner: opencode · 2026-12-28

## 目标

- 做完：核实最新事实并同步路线图/文档/规则/交接；验收：`node scripts/check.mjs` 全绿，RM-001/RM-005 标 `dropped`，RM-010 登记，口播方案已写但未实现。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen/scripts/roadmap.mjs` + `.agents/roadmap/roadmap.json` | 新增 `dropped`/`drop` 与测试；RM-001/RM-005 已不做，RM-010 todo，RM-009/RM-002 仍进行中 | 默认列表/未完成区排除 dropped，历史保留在「不做」区 |
| `/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-voice-over-mode.zh.md` + `.agents/rules/workflow.md` | 范围说明、文档索引、开工/收尾事实同步规则已更新，旧交接已归档 | MacBook 原生摄像头（AVFoundation/Center Stage，`cf7c8ee6b`），人像质量不再迭代；口播主链路按 Phase 0–5 实现 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `node --test scripts/roadmap.test.mjs` + `node scripts/roadmap.mjs check` | `pass 8` / `fail 0`；`共 10 项：待办 2 / 进行中 2 / 阻塞 0 / 不做 2 / 已完成 4` / `✓ 路线图体检通过` |
| `node scripts/check.mjs` | `✓ 门禁全部通过（8 项）`（含交接/路线图/文档/i18n/Biome/TS）；RM-009（audit/水印/逐段旁白）与 RM-002（Studio tools 四标签页）**存疑**：未在 Electron 实机验收 |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 按 `docs/oil-studio-voice-over-mode.zh.md` 实现 RM-010（先 `roadmap.mjs start RM-010`）：仅录口播工程→补录屏→停帧/小窗对齐；随后手工验收 RM-009、RM-002，通过才 `done` | 代码、测试、验收记录与路线图闭环 |

## 不要做

| 别做 | 原因 |
|---|---|
| 再做美颜/头像质量或 Windows/Linux 人像后端；未验收就 `done`；并发写 `roadmap.json` | 2026-12-28 范围决定不再迭代人像质量，RM-001/RM-005 已 dropped；未验证标 done 会被门禁拒绝；并发写会丢更新 |

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-voice-over-mode.zh.md` —— 口播模式倒推、缺口与 Phase 0–5 方案（对应 RM-010）
