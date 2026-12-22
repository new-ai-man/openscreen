# 交接：HUD 自动收起成悬浮球

scope: project:openscreen
state: 待验收
roadmap: 无
receiver: agent
owner: opencode · 2026-12-22

## 目标

- 做完：HUD 离开自动缩成吸边小球，悬停/点击展开、拖动换边，冻结状态下不收起；验收：门禁全过、测试通过。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen/electron/windows.ts` | 已实现收起/展开、吸边拖动、左右边记录 | 收起保存窗口快照 |
| `/Users/bluer/Documents/_terminal/openscreen/src/components/launch/LaunchWindow.tsx` | 已实现 3 秒延迟、悬浮球、展开与冻结条件 | 无 |
| `/Users/bluer/Documents/_terminal/openscreen/src/components/ai-edition/v4/RecStage.tsx` | 已加自动收起开关和延迟滑杆 | 偏好新字段可选兼容旧数据 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `npm run typecheck` / `typecheck:tests` | `✓ TypeScript (app)` / `✓ TypeScript (tests)` |
| `npx vitest --run electron/app-settings.test.ts electron/ipc/recordingPrefs.test.ts src/components/launch/LaunchWindow.test.tsx src/components/ai-edition/v4/RecStage.test.tsx` | `PASS (185) FAIL (0)` |
| `npm run i18n:check`、`node scripts/check.mjs` | i18n 全过；门禁仅交接体检待修正后重跑；桌面交互未手动验证，**存疑** |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 重跑 `node scripts/check.mjs`，启动 `npm run dev` 手动验证收起/拖动/展开/设置 | 门禁全绿与实机确认 |

## 不要做

- 不要移除托盘/菜单栏停止入口：悬浮球收起后仍需第二条停止路径。

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/electron/windows.ts` —— HUD 收起/展开与吸边拖动主进程逻辑
- `/Users/bluer/Documents/_terminal/openscreen/src/components/launch/LaunchWindow.tsx` —— HUD 交互与计时逻辑
