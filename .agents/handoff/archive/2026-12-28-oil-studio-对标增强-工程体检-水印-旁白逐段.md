# 交接：Oil Studio 对标增强：工程体检 / 水印 / 旁白逐段

scope: project:openscreen
state: 待验收
roadmap: RM-009
receiver: agent
owner: opencode · 2026-12-28

## 目标

- 做完：复刻 Oil Studio 并围绕真实需求增强（工程体检 audit、水印样式/缩放、旁白逐段配音）；验收：CLI 体检结果正确、水印预览/导出同源、逐段旁白落位到时间线，并有桌面手工验收记录。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen/src/lib/ai-edition/audit/index.ts` | 已实现只读体检库、CLI `audit` 与单测 | error 级问题退出码 1，legacy 工程拒绝 |
| `/Users/bluer/Documents/_terminal/openscreen/src/lib/ai-edition/annotations/watermark.ts` | 已实现 4 样式与 50%-200% 缩放 | 旧工程默认 classic/1 兼容 |
| `/Users/bluer/Documents/_terminal/openscreen/src/components/ai-edition/studio/NarrationPanel.tsx` | 已实现整段/逐段模式与 macOS 音色列表 | 逐段按 cue 时间落位，失败保留首条错误 |
| `/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-parity.zh.md` | 已追加 2026-12-28 本轮记录 | 无 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `npx vitest --run` 7 个相关测试文件 | `Test Files 7 passed (7)` / `Tests 94 passed (94)` |
| `node scripts/check.mjs` | `✓ 门禁全部通过（8 项）` |
| 桌面手工验收 | **存疑**：未启动 Electron 验证 TTS、水印预览/导出与 GUI 交互 |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | `npm run dev` 按 RM-009 验收项手工验证旁白逐段、水印样式/缩放与 `audit` CLI，通过后记录证据并 `roadmap.mjs done RM-009` | 验收记录与路线图闭环 |

## 不要做

- 不要把过期交接包当“既有问题”留红，也不要复制 Oil Studio 代码或在未手工验收时把 RM-009 标 done。

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-parity.zh.md` —— 本轮补齐记录
- `/Users/bluer/Documents/_terminal/openscreen/.agents/roadmap/roadmap.json` —— RM-009 验收跟踪
