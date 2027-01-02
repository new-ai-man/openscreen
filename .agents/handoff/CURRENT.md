# 交接：Oil Studio 口播模式

scope: project:openscreen
state: 待验收
roadmap: RM-009,RM-002,RM-010
receiver: agent
owner: opencode · 2027-01-02

## 目标
- RM-010 收尾：纯摄像头+麦克风录制、「+ 接着录」追加主轨、原生 compositor 重建与 Electron 实机验证。

## 现在在哪
| `src/hooks/useScreenRecorder.ts` | 仅录口播走纯摄像头+麦克风，跳过屏幕流/侧录，直接录 webm 并走现有 finalizer | 需摄像头/麦克风权限 |
| `src/components/launch/LaunchWindow.tsx` | 仅录口播不要求/不自动选屏幕源，直接开录 | — |
| `voiceover/AppendRecordingButton.tsx` + `ScreenClipRail.tsx` | 主轨末尾「+ 接着录」：摄像头+麦克风录 webm，addAsset 并追加主轨；纯口播无 screenClips 也显示 | 复用 saveRecordedVoiceover 落盘 |
| `NewEditorShell.tsx` | 接入 `handleAppendTake`，走 enqueueTimelineWrite / placeAssetOnTimeline | — |
| `crates/compositor` + darwin-arm64 `compositor_view.node` | macOS 原生 compositor 已重建（停帧/变速） | 其他平台需重建 |

## 已验证
| 命令/动作 | 结果 |
|---|---|
| `npm run build:native:compositor:mac` | `libcompositor_view.dylib` 与 `compositor_view.node` 已重建复制 |
| `node scripts/check.mjs` / 口播 vitest | 8 项门禁通过；7 files / 63 tests 全过 |
| Electron CDP 实机 | HUD「仅录口播」录 13.1s→voiceover 工程；「+ 接着录」追加 38.5s，工程 2 clips（0–13.104 / 13.104–73.104） |

## 下一步
| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 补 RM-010 验收：口播工程导出（空档停帧、逐段人像小窗/全屏/隐藏）、`audit` CLI，通过后 RM-010 标 `done` | RM-010 闭环 |

## 不要做
| 别做 | 原因 |
|---|---|
| 未验收就 `done`；并发写 `roadmap.json`；改上游 remote/历史 | 未验证标 done 会被门禁拒绝；并发写会丢更新 |

## 落点
- `/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-voice-over-mode.zh.md`、`/Users/bluer/Documents/_terminal/openscreen/src/components/ai-edition/voiceover/AppendRecordingButton.tsx`
