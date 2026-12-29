# Oil Studio 补齐记录（2026-12-18）

> **重要更正（2026-12-28）**：本文件以下「二次复评」是**按零件清单**打的完成度，不能代表 Oil Studio 的口播主链路。Oil 的「口播模式」核心是**仅录口播（`voiceOver: true` 工程）→ 事后按逐词时间补录屏 → 有录屏时人像自动缩成小窗、空档停上一帧 → Agent 审片/补录**；我们目前这条链路尚未实现。旧表「提词器 100%+」「总体 75%–80%」「口播模式已对齐」作废。按 2026-12-28 官方技术文档（Oil Studio 0.3.91）重新倒推的结果、代码级缺口与分阶段实现方案见 [`oil-studio-voice-over-mode.zh.md`](oil-studio-voice-over-mode.zh.md)。
>
> **范围决定（2026-12-28）**：摄像头录制路径已定为本机 **MacBook 原生摄像头**（macOS AVFoundation / Center Stage，commit `cf7c8ee6b` 落地原生录制，`52a0a0b91` 对齐相机外观）；**人像质量不再迭代**。美颜/虚拟头像的跨平台后端、资产库规模不再作为待办或口播模式缺口，Windows 相机效果验收也不再排期（路线图 RM-001、RM-005 已标 `dropped`）。

本文件记录在 [`oil-studio-gap.zh.md`](oil-studio-gap.zh.md) 差距分析之后实际落地的第一批能力。
这 4 项同时有两条入口：AI 工具（`electron/ai-edition/agent-tools.ts`）与 MCP，以及桌面编辑器里的 **Studio tools** 对话框（转写/提词器面板标题栏的 `Studio tools` 按钮，`src/components/ai-edition/StudioToolsDialog.tsx`，4 个标签页）。

## 已落地

| 能力 | 库（`src/lib/ai-edition/`） | AI 工具 | 说明 |
|---|---|---|---|
| 一键剪辑计划 | `edit-plan/`（`detectEditPlan` / `verifyEditPlan`） | `proposeEditPlan`、`applyEditPlan` | 识别填充词、重复词/短语、长停顿，按导出时钟排序；先只读列出候选，用户逐条 cut/keep 后整体校验再逐条转成普通 trim。`applyEditPlan` 校验不全、有未知/重复决定、未决 review（除非 `allowReview`）、重叠 cut 时**整单拒绝**。 |
| 字幕/转写清理 | `captions/cleanup.ts`、`edit-plan/lexicon.ts` | `cleanupCaptions` | 一次调用完成：切掉填充词（走 `removeWords` 生成 trim）、合并连字符断词、去相邻重复词、字面量/正则查找替换、句首与 `I` 大小写修正；文本修改经 `setWordText` 保留 `originalText`/`source: "user"` 可逐词撤回。 |
| SRT/VTT 导入 | `captions/subtitleImport.ts` | `importSubtitles` | 解析 SRT/WebVTT（自动识别、多行、HTML 实体、跳过 invalid cue 并告警），替换目标素材转写为无词级时间的 segments。 |
| 章节 | `chapters/`（`proposeChapters` / `validateChapterDrafts` / `programmeDurationSec`） | `proposeChapters`、`setChapters` | 章节 `startSec` 位于**导出成片时钟**（与字幕导出一致），存于 `document.chapters`（可选 additive 字段，schema 仍为 v9）；空列表清空。 |

`getCurrentDocument` 快照新增 `chapters` 与 `chapterNote`；`service.ts` 的 `SYSTEM_PROMPT`、`TOOL_DESCRIPTIONS`、`TOOL_ARG_SCHEMAS` 已同步注册 6 个新工具，MCP 服务端随 `OPENSCREEN_TOOL_NAMES` 自动暴露。

## 桌面 UI（Studio tools 对话框）

入口：编辑器转写/提词器面板（`RightPanes.tsx` 的 `TranscriptPane`）标题栏出现 **Studio tools** 按钮（仅在有文档时可用），点击打开 `StudioToolsDialog`（`ModalShell` 宽弹窗，4 个标签页，全部 18 个语言包已翻译）。

| 标签页 | 做什么 | 写回方式 |
|---|---|---|
| **Edit plan**（编辑计划） | 展示 `detectEditPlan` 候选（类型/置信度/原因），每条选 Cut 或 Keep，底部显示 `Apply N cuts` | `applyEditPlanToDocument`（`edit-plan/applyPlan.ts`，逐条经 `addTrimToDocument` 生成 `origin: "user"`、`reason: "edit plan: …"` 的 trim），经编辑器既有 `enqueueTimelineWrite` + `saveDocument(…, { history: true })` 写回，可撤销 |
| **Clean captions**（字幕清理） | 选择转写素材、4 个开关（切填充词/合并连字符断词/去相邻重复词/修大小写）、多条 查找→替换（字面量或正则、区分大小写），实时预览改动数量与前 40 条文本变化 | `cleanupDocumentCaptions`（`captions/cleanupDocument.ts`：先 `cutWordIdsInDocument` 切填充词，再 `cleanupTranscript` + `withTranscript`） |
| **Import subtitles**（字幕导入） | 选择目标素材（排除生成素材）、选 `.srt`/`.vtt` 文件，显示解析格式/条数/时间范围、告警与前 20 条 cue 预览，覆盖已有转写时有提示 | `parseSubtitleFile` → `transcriptFromSubtitleCues` → `withTranscript` 写回 |
| **Chapters**（章节） | 列出已有章节（标题 + 开始秒），可手动添加/删除/跳转，或 `Generate from transcript` 自动生成草稿；开始时间为导出成片时钟，跳转换算为原始时间轴 | `validateChapterDrafts` 后写 `document.chapters`（清空即移除该键） |

新增纯库文件：`src/lib/ai-edition/document/cuts.ts`（`transcriptForAsset` / `addTrimToDocument` / `cuttableWordIds` / `cutWordIdsInDocument`，与 AI `removeWords`/`addTrim` 同语义：breatheCut + mergeCloseCuts，无 `origin` 时记 `user`）、`captions/cleanupDocument.ts`、`edit-plan/applyPlan.ts`。UI 层不依赖 Electron IPC（字幕文件用 `<input type="file">` + `File.text()`）。

## 二次复评（2026-12-18，当前工作树）

初版差距表（`oil-studio-gap.zh.md`）里标「缺」的人像能力已经落地，但仍是 v1 形态。按 Oil Studio skill 0.17.4 的能力面逐项重新核对：

| 能力 | Oil Studio | 当前 Bluer Screen | 完成度 | 证据 / 缺口 |
|---|---|---|---|---|
| 美颜 5 参数 | 实时 5 参数，关键点驱动 | 已落地：5 滑杆 + 合成器 Metal pass（`shaders.metal` 4432 起，`scene.webcamBeauty`、`cameraBeautyPreview.ts`） | 约 70% | 瘦脸是画面几何椭圆收缩而非关键点 B 样条；磨皮无眼唇关键点保护；录制设置只有开关、无 5 滑杆（`cameraLook.ts` 只同步 `beautyEnabled`），预览用固定默认值 CSS 滤镜；仅 macOS。**2026-12-28 范围决定：不再迭代人像质量，此项仅保留历史记录，不作缺口** |
| 虚拟头像 | 22 套 `.oilavatar`、52 维 blendshape、遮挡修补 | 已落地：程序化头像 + 2 个原创 GLB + `.glb/.vrm` 导入；Vision 人脸跟踪驱动姿态/眨眼/张嘴/微笑（`face_tracker_macos.mm`、`avatar_glb.rs`） | 约 55% | 无 52 维 blendshape/骨骼动画/头发遮挡修补，资产仅 2 套占位；仅 macOS。**2026-12-28 范围决定：不再迭代人像质量，此项仅保留历史记录，不作缺口** |
| 摄像头背景 / 外观同步 | 抠像 / 虚化 / 自定义背景 | 对齐：录制设置与编辑器共用 `cameraLook.ts`，新增录制前 blur/custom 背景 | 约 90% | 美颜 5 滑杆尚未纳入录音前同步 |
| 提词器 | 语音跟随/匀速/手动，可开关「录屏时显示提词器」入画 | 有滚动窗口 Whisper 语音跟随、逐词高亮、四向排布、外观、AI 口播稿；备注窗始终内容保护，未找到入画开关 | 组件不弱，但缺「录屏时显示」这一项，且不等于口播模式已对齐 | `NotesWindow.tsx`、`notesTeleprompter.ts`、`electron/windows.ts:1339` |
| 章节 | 直接生效，成片顶部/底部章节进度条 | 部分：schema / AI 工具 / Studio tools 标签页可增删、生成 | 约 40% | 尚未渲染到预览或导出（无进度条叠层），也未写入 MP4 章节轨；无 top/bottom 位置设置 |
| 精剪 / 口头禅清理 | pauses / plan / verify_plan / 风格档 | 已落地：`edit-plan/`（填充词/重复/长停顿候选）+ cut/keep 逐条决定 + `applyEditPlan`；字幕清理全部机械项 | 约 75% | 缺保守/标准/紧凑风格档、接缝试听预览、按画面活动删空档 |
| 字幕生成 / 翻译 / 导出 | whisper.cpp / 云端 TTS 旁白 / 校对诊断 | 对齐主体：本地 STT（默认 large-v3-turbo q5_0）、删词即剪、翻译 UI、SRT/VTT 导入；`exportCaptions` 导出 SRT/VTT；烧录走合成器字幕 | 约 75% | 缺确定性校对诊断（术语一致性/低置信词/版式告警/重叠 cue）、词级听音核听流程 |
| 字幕配音（TTS） | `narration generate/import` 生成并逐词对齐 | 部分：可录/导入 voiceover 轨、ducking、响度 | 约 50% | 无内置 TTS 生成与字幕对齐 |
| 水印 | 有 | 缺 | 0% | 全仓无 `watermark` |
| 导出 | H.264 / HEVC / AV1、GIF、成片时间范围 | H.264 + GIF、分辨率/帧率/质量、烧录字幕 | 约 75% | 未开放 HEVC/AV1 与成片时间范围导出 |
| 录制编排 / 口播补画面 | Playbook、批量录制、按词时间补录屏、audit、OCR 抽帧 | 强在 headless 录屏与 MCP：`openscreen-capture` 的 Playwright 逐帧捕获 + 指针轨 + 自动缩放；`startRecording`/`stopRecording`/`setPointerTrack`/`getContactSheet`/`getFrames`/`getAudioReport` | 约 60% | 缺按口播时间轴把新录屏片段补进 voiceover 工程、批量多段流水线、audit 体检、帧文本 OCR |
| AI / CLI / MCP | `oilstudio` 视频专用子命令，提案指纹队列 | 内置对话 Agent（BYOK）+ MCP Server + flagships CLI；Zod 校验、checkpoint/撤销、自定义 WGSL 特效 | 约 80% | CLI 仅 record/export/captions/pack/info/sources，编辑能力主要在 MCP/内嵌 Agent；无提案队列 `--wait` / 指纹失效机制 |
| 品牌与更新 | 自有 appcast + Sparkle 签名 | 已改名为 Bluer Screen，`appId com.bluerscreen.app` | 约 45% | 更新源仍是 GitHub（`LawyerCH/openscreen`），国内可用性风险未解；无签名 appcast |

**总体判断（旧口径，已作废，见顶部更正）**：零件层面对标完成度约 75%–80%；但口播主链路「仅录口播 → 按词补录屏 → 空档停帧/人像小窗」为 0，不能用零件覆盖度代替口播模式对标。最新结论见 [`oil-studio-voice-over-mode.zh.md`](oil-studio-voice-over-mode.zh.md)。

## 本轮补齐（2026-12-18 第二次冲刺）

在二次复评基础上继续落地了以下能力：

| 能力 | 落地内容 | 入口 / 证据 |
|---|---|---|
| 章节进度条 | 章节在预览和导出中按顶部/底部绘制进度条与当前章节标题；进度条位置设置（关/顶部/底部） | `src/lib/ai-edition/chapters/overlay.ts`（合成注释复用三平台注释渲染）、`chapterProgressPosition`、Studio tools → Chapters |
| 水印 | 文字水印、四角位置、不透明度；预览与导出同源 | `src/lib/ai-edition/annotations/watermark.ts`、画面设置面板、`watermark` 设置字段 |
| 美颜录制前同步 | 5 个美颜参数写入录制偏好，与编辑器 `cameraLook` 双向同步；录制设置新增 5 滑杆，HUD/悬浮预览按实际参数渲染 | `electron/app-settings.ts`、`src/lib/cameraLook.ts`、`RecStage.tsx`、`HudDeviceSettings.tsx`、`FloatingCameraPreview.tsx` |
| 字幕校对诊断 | 残留语气词/断词/重复词/术语大小写/版式告警/字幕重叠/术语表命中与建议；ASS/SSA 导入 | `src/lib/ai-edition/captions/diagnostics.ts`、`subtitleImport.ts`、Studio tools → Clean captions / Import subtitles |
| 编辑计划风格档 | 保守 / 标准 / 紧凑三档，影响停顿阈值；AI 工具同步接受 `style` | `edit-plan/index.ts`、Studio tools → Edit plan |
| TTS 旁白 | macOS `say` 合成 WAV 并作为 voiceover 轨入时间线；提供 Narration 标签页 | `electron/narration.ts`、`StudioToolsDialog.tsx`、preload `generateNarration` |
| HEVC 导出 | 导出对话框新增 H.264 / HEVC（h265）选择 | `ExportDialog.tsx`、原生编解码参数 |

仍保留的明确缺口：MP4 容器章节轨（仅画面进度条）、AV1 导出、成片时间范围导出、TTS 逐词对时、词级听音核听、按口播补录屏/批量录制/audit/OCR、自有更新源。~~美颜关键点级瘦脸与跨平台后端、头像资产库规模~~ 已按 2026-12-28 范围决定移出缺口（人像质量不再迭代，使用 MacBook 原生摄像头）。

## 尚未做 / 明确不做

- **导出 H.265**：native 流水线支持，但按 `ExportDialog.tsx` 注释（Linux 仅软编、Mac 更慢、播放器兼容差）继续默认只给 H.264，本轮未开放。
- **水印**：v1（文字/四角/不透明度）已落地；样式与大小扩展见下节。
- **章节写入导出容器 / 播放器章节标记**：章节已在编辑器内可管理、可跳转，但尚未写入 MP4 等导出容器的章节轨道。
- **桌面 UI 的细节**：编辑计划候选不能手动调整切点、字幕导入不支持 ASS/SSA 与时间轴偏移；新增文案只补了 `studioTools` 一组键（18 个语言包），部分细节错误信息来自英文库返回（`{{error}}` 插值）。


## 本轮补齐（2026-12-28，围绕真实用户需求的增强）

| 方向 | 落地内容 | 入口 / 证据 |
|---|---|---|
| 工程体检（对标 Oil Studio `audit`） | 只读体检：缺片段/空时长/素材缺失、片段超出媒体、旁白轨缺素材或越界、变速区间重叠、章节未排序/越界/重复、无转写/无章节提醒，以及可清理项与可节省时长估算；有 error 时退出码 1 | `src/lib/ai-edition/audit/index.ts`、flagships CLI `audit <project> [--json]`（`electron/cli/projectCommands.ts` / `args.ts` / `cliMain.ts`） |
| 水印品牌化 | 4 种水印样式（经典 / 克制 / 徽章 / 强调色）+ 50%–200% 大小缩放，兼容旧工程默认值；预览与导出同源 | `src/lib/ai-edition/annotations/watermark.ts`、`src/lib/ai-edition/store/editorSettings.ts`、画面设置面板 |
| 旁白逐段配音 | Narration 标签页支持「整段一条 / 按转录段落」；逐段生成 voiceover 片段并按口播时间落位到时间线，显示进度、失败提示，可从转录一键填入；macOS 列出系统 `say` 音色供选择 | `src/lib/ai-edition/narration/index.ts`、`electron/narration.ts`（`narration:voices`）、`src/components/ai-edition/studio/NarrationPanel.tsx` |

验证：新增/扩展的 7 个相关测试文件共 94 条用例通过；`node scripts/check.mjs` 除既有过期交接包体检外全绿（i18n、设计门禁、文档引用、Biome、app/tests 类型检查均通过）。桌面 UI 与真实 TTS / 水印导出尚未手动起 Electron 验证。后续进展：口播模式（仅录口播 → 补录屏 → 停帧/小窗）已登记为 `RM-010`，当前未开始；本轮增强的桌面验收仍挂在 `RM-009`。
