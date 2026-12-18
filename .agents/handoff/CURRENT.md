# 交接：补齐 Oil Studio 差距短板

scope: project:openscreen
state: 待验收
receiver: agent
owner: opencode · 2026-12-18

## 目标

- 4 项 Oil Studio 短板（编辑计划/字幕清理/SRT·VTT 导入/章节）已有库 + AI 工具 + 桌面 Studio tools 对话框；验收见 docs/oil-studio-parity.zh.md。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| /Users/bluer/Documents/_terminal/openscreen/src/components/ai-edition/StudioToolsDialog.tsx | 4 标签页对话框完成，入口在 TranscriptPane 标题栏 | 无 |
| /Users/bluer/Documents/_terminal/openscreen/src/lib/ai-edition/document/cuts.ts、captions/cleanupDocument.ts、edit-plan/applyPlan.ts | 无 Electron 依赖的写回逻辑 + 测试 | 无 |
| /Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-parity.zh.md | 已更新桌面 UI 章节并登记 docs/README.md | 无 |

## 已验证

| 命令 | 结果 |
|---|---|
| 新测试 vitest（5 文件） | Test Files 5 passed (5), Tests 26 passed (26) |
| 相关回归 vitest（23 文件） | Test Files 23 passed (23), Tests 233 passed (233) |
| npm run check:full | exit 0：门禁 7/7、446 files / 6389 passed、2 skipped、plugin 13 pass |
| npm run dev 手动走 Studio tools 四标签页 | **存疑**：未做，本环境无 computer-use MCP，需人工或带桌面工具时验收 |

## 下一步

| # | 动作 | 产出 |
|---|---|---|
| 1 | 人工在 npm run dev 里走 Studio tools 四标签页写回 | 手动验收记录 |

## 不要做

| 别做 | 原因 |
|---|---|
| 默认导出 H.265 | Linux 仅软编、Mac 更慢、播放器兼容差 |

## 落点

- /Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-parity.zh.md —— 落地清单、桌面 UI 说明与未做项
