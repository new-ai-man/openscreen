# 交接：提词器跟随与相机同步收尾

scope: project:openscreen
state: 待验收
receiver: agent
owner: trae · 2026-12-18

## 目标

- 做完：提词器跟随与相机同步改动收尾；验收：`node scripts/check.mjs` 通过，用户实测朗读正常。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen` | 工作提交 `c98e2c580` 已完成，待推送 | 无 |
| `electron/native/bin/darwin-arm64/whisper-stt-server` | Large-v3 Turbo DTW 修复已重编（未入 git） | 无 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `node scripts/check.mjs` | 门禁全部通过（7 项） |
| 提词器 4 个相关测试文件 | 4 passed, 84 passed（appimage/documentAudit 另 36 passed） |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 用户实测语音/音量跟随；如需微调，改 `notesTeleprompter.ts` 的音量基准 | 验收反馈 |

## 不要做

| 别做 | 原因 |
|---|---|
| 不要把音量跟随改回 `settings.speed` 直乘音量系数 | 默认会到 50 px/s，明显快于朗读 |

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/src/components/launch/notesTeleprompter.ts` —— 跟随对齐、音量速度与设置归一化
- `/Users/bluer/Documents/_terminal/openscreen/src/components/launch/NotesWindow.tsx` —— 跟随滚动、末段红线对齐与工具栏接线

## 背景（receiver 是 human 时必填）

本轮打磨提词器跟随、工具栏和 Large-v3 Turbo 默认模型，并提交相机背景/镜头同步等未提交改动；推送后等用户实测反馈再决定是否微调。
