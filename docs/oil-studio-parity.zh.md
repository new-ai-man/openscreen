# Oil Studio 补齐记录（2026-12-18）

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
| 美颜 5 参数 | 实时 5 参数，关键点驱动 | 已落地：5 滑杆 + 合成器 Metal pass（`shaders.metal` 4432 起，`scene.webcamBeauty`、`cameraBeautyPreview.ts`） | 约 70% | 瘦脸是画面几何椭圆收缩而非关键点 B 样条；磨皮无眼唇关键点保护；录制设置只有开关、无 5 滑杆（`cameraLook.ts` 只同步 `beautyEnabled`），预览用固定默认值 CSS 滤镜；仅 macOS |
| 虚拟头像 | 22 套 `.oilavatar`、52 维 blendshape、遮挡修补 | 已落地：程序化头像 + 2 个原创 GLB + `.glb/.vrm` 导入；Vision 人脸跟踪驱动姿态/眨眼/张嘴/微笑（`face_tracker_macos.mm`、`avatar_glb.rs`） | 约 55% | 无 52 维 blendshape/骨骼动画/头发遮挡修补，资产仅 2 套占位；仅 macOS |
| 摄像头背景 / 外观同步 | 抠像 / 虚化 / 自定义背景 | 对齐：录制设置与编辑器共用 `cameraLook.ts`，新增录制前 blur/custom 背景 | 约 90% | 美颜 5 滑杆尚未纳入录音前同步 |
| 提词器 | 基础提词 | 超出：滚动窗口 Whisper 语音跟随、逐词高亮、四向排布、外观、AI 口播稿 | 100%+ | — |
| 章节 | 直接生效，成片顶部/底部章节进度条 | 部分：schema / AI 工具 / Studio tools 标签页可增删、生成 | 约 40% | 尚未渲染到预览或导出（无进度条叠层），也未写入 MP4 章节轨；无 top/bottom 位置设置 |
| 精剪 / 口头禅清理 | pauses / plan / verify_plan / 风格档 | 已落地：`edit-plan/`（填充词/重复/长停顿候选）+ cut/keep 逐条决定 + `applyEditPlan`；字幕清理全部机械项 | 约 75% | 缺保守/标准/紧凑风格档、接缝试听预览、按画面活动删空档 |
| 字幕生成 / 翻译 / 导出 | whisper.cpp / 云端 TTS 旁白 / 校对诊断 | 对齐主体：本地 STT（默认 large-v3-turbo q5_0）、删词即剪、翻译 UI、SRT/VTT 导入；`exportCaptions` 导出 SRT/VTT；烧录走合成器字幕 | 约 75% | 缺确定性校对诊断（术语一致性/低置信词/版式告警/重叠 cue）、词级听音核听流程 |
| 字幕配音（TTS） | `narration generate/import` 生成并逐词对齐 | 部分：可录/导入 voiceover 轨、ducking、响度 | 约 50% | 无内置 TTS 生成与字幕对齐 |
| 水印 | 有 | 缺 | 0% | 全仓无 `watermark` |
| 导出 | H.264 / HEVC / AV1、GIF、成片时间范围 | H.264 + GIF、分辨率/帧率/质量、烧录字幕 | 约 75% | 未开放 HEVC/AV1 与成片时间范围导出 |
| 录制编排 / 口播补画面 | Playbook、批量录制、按词时间补录屏、audit、OCR 抽帧 | 强在 headless 录屏与 MCP：`openscreen-capture` 的 Playwright 逐帧捕获 + 指针轨 + 自动缩放；`startRecording`/`stopRecording`/`setPointerTrack`/`getContactSheet`/`getFrames`/`getAudioReport` | 约 60% | 缺按口播时间轴把新录屏片段补进 voiceover 工程、批量多段流水线、audit 体检、帧文本 OCR |
| AI / CLI / MCP | `oilstudio` 视频专用子命令，提案指纹队列 | 内置对话 Agent（BYOK）+ MCP Server + flagships CLI；Zod 校验、checkpoint/撤销、自定义 WGSL 特效 | 约 80% | CLI 仅 record/export/captions/pack/info/sources，编辑能力主要在 MCP/内嵌 Agent；无提案队列 `--wait` / 指纹失效机制 |
| 品牌与更新 | 自有 appcast + Sparkle 签名 | 已改名为 Bluer Screen，`appId com.bluerscreen.app` | 约 45% | 更新源仍是 GitHub（`LawyerCH/openscreen`），国内可用性风险未解；无签名 appcast |

**总体判断**：功能面对标完成度约 **75%–80%**；口播最关键的「美颜 + 虚拟头像 + 精剪 + 字幕清理」已有可用版本，但章节进度条、TTS 配音、校对诊断、录制编排的「按口播补画面」、水印与自有更新源仍是明确差距。美颜/头像目前仅 macOS Metal 路径生效（Windows/Linux 合成器无对应实现），录制设置里的美颜只有开关、没有 5 滑杆，是当前最明显的「录制前 → 剪辑后」配置割裂点。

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

仍保留的明确缺口：MP4 容器章节轨（仅画面进度条）、AV1 导出、成片时间范围导出、TTS 逐词对时、词级听音核听、按口播补录屏/批量录制/audit/OCR、自有更新源、美颜关键点级瘦脸与跨平台后端、头像资产库规模。

## 尚未做 / 明确不做

- **导出 H.265**：native 流水线支持，但按 `ExportDialog.tsx` 注释（Linux 仅软编、Mac 更慢、播放器兼容差）继续默认只给 H.264，本轮未开放。
- **水印**：仍未实现。
- **章节写入导出容器 / 播放器章节标记**：章节已在编辑器内可管理、可跳转，但尚未写入 MP4 等导出容器的章节轨道。
- **桌面 UI 的细节**：编辑计划候选不能手动调整切点、字幕导入不支持 ASS/SSA 与时间轴偏移；新增文案只补了 `studioTools` 一组键（18 个语言包），部分细节错误信息来自英文库返回（`{{error}}` 插值）。
