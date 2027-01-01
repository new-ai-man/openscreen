# Oil Studio 补齐记录（2026-12-18）

> **现行对标基线（2027-01-01 重新对标）**：Oil Studio **0.3.95**（Build 107，2026-12-31 18:06 GMT 发布）+ 随 App 分发的 Agent Skill **0.21.3**（`minAppVersion 0.3.81`，`oilstudio` CLI）；Bluer Screen 基线 `main @ a90c570e4`（2026-12-29，v2.5.0 工作树）。上一次基线是 Oil Studio 0.3.91（2026-12-28），0.3.92–0.3.95 新增能力与本轮全量复评见下方「现行基线复评（0.3.95）」。本文更早的「二次复评」「本轮补齐」保留为 2026-12-18 / 12-28 历史记录。
>
> **授权与更新源更正（2026-12-29）**：本仓库已改为 **PolyForm Noncommercial License 1.0.0**（`LICENSE`，commit `8039cc26c`），商业用途需单独商业许可，不再是 MIT；更新发布已切到 **CNB Releases**（commit `6afdaae7f`），更新源不再是硬编码 GitHub Releases。后文旧表述（MIT、更新源仍是 GitHub）已过时，以本节与现行复评表为准。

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
| 品牌与更新 | 自有 appcast + Sparkle 签名 | 已改名为 Bluer Screen，`appId com.bluerscreen.app` | 约 45% | 2026-12-29 已改为 CNB Releases 更新，但仍无签名 appcast 与自有域名订阅源（RM-006 待办）；历史行中的「更新源仍是 GitHub」已过时 |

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

---

## 现行基线复评（0.3.95，2027-01-01）

### 基线核对

| 项目 | Oil Studio | Bluer Screen |
|---|---|---|
| 版本 | **0.3.95**（Build 107）；appcast 发布 2026-12-31 18:06 GMT | `main @ a90c570e4`（2026-12-29 09:42 +0800），`package.json` 2.5.0 |
| 配套接口 | Agent Skill **0.21.3**（`minAppVersion 0.3.81`，`/Applications/Oil Studio.app/Contents/Resources/AgentSkill/oil-studio`）+ `oilstudio` CLI | 内置 Agent / MCP Server / `openscreen` CLI / Studio tools 对话框 |
| 证据 | App `Info.plist`、`appcast.xml` 中 0.3.88–0.3.95 更新说明、Skill 0.21.3 的 `SKILL.md` 与 `references/*.md`、`oilstudio settings schema` / `preset list` / `avatar list` | 当前工作树代码与 `docs/`、`cargo`/`electron` 源码检索 |
| 授权 | App 闭源商业；Agent Skill 为 MIT（产品自身授权独立判定） | **PolyForm Noncommercial 1.0.0**（非 MIT；商业许可需另行取得） |
| 口播专项 | 见 [`oil-studio-voice-over-mode.zh.md`](oil-studio-voice-over-mode.zh.md)（已按 0.3.95 重写） | 口播主链路尚未实现（RM-010 待办） |

### 0.3.91 → 0.3.95 新增 / 变化

- **0.3.95（12-31）**：摄像头与数字人新增 7 类人像外框（麦金塔、六色一体机、五款即时相纸、木纹电视、监视器、相机背屏、纯白边框）；「只有摄像头」也保留人像外框与放大，框内可放大人物、外框跟随光标轻微偏转、阴影联动；内置配乐增至 18 首（新增 12 首，可无缝循环）；默认布局与单片段布局卡片交互统一（过渡时长标签、取景跟随提示一致）。
- **0.3.94（12-31）**：磨皮保留更多皮肤纹理、换/虚化背景时人像边缘更稳；主轨末尾「+ 接着录」追加录一段；录制时可关闭「点击时自动放大」；光标检查器一键「清除全部缩放」；仅用屏幕+麦克风就能生成数字人；可补录单段、可收起动作提示词；摄像头与数字人设置合并一列、开关红色高亮；修复纯口播视频人像显示异常。
- **0.3.93（12-29）**：选中动画片段即可在检查器调整参数（颜色/位置等，时长节奏不变、⌘Z 可撤销）；修复提词器编辑撤销崩溃；AI 动画预检精确定位问题帧并提示字体/图片加载过晚。
- **0.3.92（12-28）**：字幕多的工程改字/剪切/自动保存更快；长视频拖动片段/变速的时长标签更新更流畅；修复多处潜在崩溃。
- **0.3.91（12-28）**：修复合并视频+变速导出超时与单双声道混用；提词器长稿撤销/重做后保存一致；切换工程清除「已导出」提示；旧工程波形缓存自动转换。
- **Skill 0.21.3 体现的能力面**（不全在更新说明里）：`overlays` 文字/图片/视频（`float`/`screen`/`pip` 人像轨，`capabilities.overlayPortrait`）、`redactions`（pixelate/blur/fill）、`screenClips` move/trim/speed/remove、`slices` split/move/reorder/crop 与工程 `merge`、`settings schema/get/apply` 与 `preset list/apply`、`export --aspect/--output-from-ms/--output-to-ms`、章节与字幕翻译、TTS `narration`（百炼等）、AI 动画 `animation check/summary/render/rerender`、`frame --composed`、`wordlessSlices` / `fillerCandidates`、自录后台录制 `--source self --background`、Playwright Playbook 补录与批量录制脚本。

### 功能重对标矩阵（Bluer Screen vs 0.3.95）

图例：对齐＝双方都有且形态接近；部分＝有但缺一块；缺＝Bluer Screen 未见实现；OS 强＝Bluer Screen 反超。

| 能力 | Oil Studio 0.3.95 | Bluer Screen 当前工作树 | 判断 / 依据 |
|---|---|---|---|
| 仅录口播工程（voiceOver 主链路） | 有：只录摄像头+麦克风，context `voiceOver:true`，`screenClips/screenGaps`，空档停帧、人像小窗让位、按词补录屏 | 无：工程主线必须是屏幕视频，摄像头只是 `cameraTrack` 旁路 | **缺（P0，RM-010）** |
| 口播主线收尾/补录 | 主轨末尾「+ 接着录」；可补录单段、可收起动作提示词；纯口播人像显示修复（0.3.94） | 只有「Record again」重新开一次录制，不能向主轨追加 | **缺** |
| 补录屏与审片链路 | `record start --into --at-output-ms [--replace-until-output-ms]`、`--plan` 投影、`screenClips` 提案、`storyboard`、`frame --text` OCR、`plan preview` WAV、Playbook/batch、`audit` | 无按口播时间补录屏；有 CLI `audit`（结构体检）与 MCP/CLI 录制导出 | **缺（审片/补录）；audit 部分** |
| 提词器 | 语音跟随/手动/匀速；**0.3.90「录屏时显示提词器」入画**（录制前设置并记住） | 语音跟随/匀速/手动、逐词高亮、四向排布、606 细节；备注窗始终内容保护 | **部分：缺入画开关** |
| 摄像头录制 | ScreenCaptureKit/AVFoundation + 人脸居中、停顿时隐藏摄像头、避开点击位置 | 原生 AVFoundation 摄像头（`cf7c8ee6b`）、Center Stage；无自动隐藏/避让/人脸居中实现（检索无命中） | **部分** |
| 摄像头/数字人人像外框 | **0.3.95 新增 7 类外框**（含 5 款相纸、木纹电视等），摄像头与数字人通用；框内放大、跟随光标微偏转与阴影联动 | 无外框/相框功能 | **缺（新增视觉差距，P2）** |
| 摄像头取景/视口 | `screenFraming`（fit/4:3/1:1/4:5）+ `screenFramingFollow` 跟随光标 + 偏移；默认/单片段布局卡片统一过渡标签与取景提示 | 无 `screenFraming`/follow；有布局分区（`layoutRegions`）与手动 Full Camera | **部分/缺** |
| 布局与过渡 | 默认布局 + 时间线分段布局（both/screen/camera/side-by-side）、0.3/0.5/0.8s 过渡、剪切点 `dissolve/softPush` 效果、成片淡入淡出 | 布局 `layoutRegions` 支持 PiP/全屏区段与区段过渡；**无剪切点过渡效果、无每片段布局卡统一** | **部分** |
| 美颜 | 5 参数、0.3.94 提升纹理保留与虚化边缘稳定 | 5 滑杆 + macOS Metal pass + 录制同步（历史范围决定不再迭代质量） | 部分（不计质量缺口） |
| 数字人/虚拟头像 | 资产库、从屏幕+麦克风生成数字人（0.3.94）、补录单段 | 程序化头像 + 2 个 GLB 导入，Vision 驱动姿态/眨眼/表情，仅 macOS | 部分（不计质量缺口；「生成数字人」缺） |
| 背景/画面样式 | 壁纸/纯色/渐变/图片、画面留白/圆角/阴影、视口裁剪、动态模糊、光标样式、快捷预设 `preset list/apply`、导出可临时覆盖 `--aspect` | 有背景壁纸/纯色/渐变/自定义背景、圆角/阴影/模糊/光标尺寸等；**无快捷预设体系、无导出 aspect 覆盖** | **部分** |
| 自动缩放与光标 | 录制时可关「点击时自动放大」、光标检查器一键「清除全部缩放」（0.3.94） | 录制后可自动缩放；「Auto-zoom after recording」在 Record 模式；顶点菜单「clearTimeline」会连缩放/裁剪/变速/批注/Full Camera 一起清 | **部分：缺单独的清除全部缩放与录制中开关** |
| 剪切/切片/重排/合并 | `slices` split/move/reorder/crop（需 `sliceEdit`）、`merge` 工程、按片段裁剪 `sliceCrops` | 多片段时间线、trim/split/变速；未见工程级 `merge` 与按片段 crop | **部分** |
| 精剪计划/字幕清理 | 精剪标准流 5 步、`plan validate/submit` 指纹与 `--wait`、三档风格、接缝 WAV 试听、`fillerCandidates` 覆盖检查、`wordlessSlices` 复听、动作重叠保护 | 已落地 `edit-plan` 检测/校验/应用、三档风格、字幕清理、SRT/VTT 导入、`audit`；缺接缝试听、口头禅覆盖审计、`wordlessSlices`、动作重叠保护与提案指纹队列 | **部分** |
| 错/重说/口误剪除 UI | 提案式审阅（autoApply、撤销、⌘Z） | Studio tools Edit plan 逐条 Cut/Keep + 写回 trim，可撤销 | **对齐（桌面手工验收仍挂 RM-002）** |
| 字幕生成/校对/翻译/导出 | whisper.cpp 本机 + 百炼等云端识别、标准流批量清理、校对诊断、双语字幕、SRT、章节、字幕样式 classic/outline/card | 本地 STT、删词即剪、翻译、SRT/VTT 导入、`exportCaptions`、烧录合成器字幕、校对诊断（术语/低置信/版式/重叠） | **部分：缺云端识别/双语字幕/ASH 样式的逐一验收** |
| 字幕配音（TTS） | `narration generate/import`，云端百炼/ElevenLabs/OpenRouter 等多家、逐词对时、保调变速 0.5–2.0x、替换原声或混音 | macOS `say` 整段/按转录段落生成并落 voiceover 轨、系统音色选择；无云端 TTS、无逐词对时、无保调变速 | **部分** |
| 章节 | 章节直接生效、顶部/底部进度条、成片章节标记（旧基线记录） | Studio tools 增删/生成章节、预览与导出章节进度条；MP4 章节轨未写 | **部分** |
| 水印 | 品牌水印（半透/深色/浅色/极简、图标、斜体、位置、大小/透明度） | 4 样式（经典/克制/徽章/强调色）+ 50–200% 缩放 + 四角/透明度，预览导出同源 | **对齐** |
| 内置配乐/音效库 | **18 首内置配乐**（0.3.95 新增 12 首，无缝循环），音乐/配音轨、说话时自动压低、淡入淡出 | 仅 18 张壁纸 + 2 个点击音效；可导入音频并自动 ducking、淡入淡出、响度，但无内置曲库 | **缺（曲库）/部分（轨道能力）** |
| 人声处理 | 人声增强/统一音量/强度、动态 EQ、降噪、按住 ⌥ 对比原声 | macOS 采集端 `MicrophoneVoiceProcessor` 降噪 + 动态 EQ；剪辑端无逐轨增强/A-B 对比 | **部分（仅录制期 macOS）** |
| B-roll / 贴图 / 打码 | overlays 文字（title/label，pop/rise/fade）、图片、视频（float/screen/pip），`enter/exit` 过渡；redactions pixelate/blur/fill（固定矩形）；人像视频轨（`overlayPortrait`） | 有文字/箭头/图片/图形/模糊/聚光灯/放大镜、圆/矩形打码；无视频 B-roll 替换画面、无人像视频轨 | **部分** |
| AI 动画 | 0.3.88 全画布/窗口内 AI 动画与离线预审；0.3.93 检查器调色/位置、时长不变、⌘Z；`animation check/summary/render/rerender` | 无 AI 网页动画生成/预检；有自定义 WGSL 特效、3D 相机/光标等 OS 强项 | **缺（AI 动画）；WGSL OS 强** |
| 运动模糊/3D/特效 | 运动模糊、3D 倾斜 + 电影虚焦 | 3D 相机/3D 光标、运动模糊、自定义 WGSL 特效（`docs/3d-effects-v2.md`、`shader-effects.md`） | **OS 强** |
| 导出 | MP4/GIF，H.264/HEVC/AV1，质量 minimal→high，分辨率 720p–2160p，30/60fps，成片时间范围，导出时 `--aspect` 覆盖，`--subtitles burn/none`、`--srt/--no-srt`，成片章节 | 有 H.264/HEVC（`ExportDialog` codec h264\|h265）、GIF、分辨率/帧率/质量、烧录字幕；**无 AV1、无成片时间范围、无导出 aspect 覆盖** | **部分** |
| 导出稳定性/性能 | 0.3.91 修变速+合并导出超时、混用单双声道；0.3.92 长视频字幕编辑性能 | 未以同条件实测；有原生流式导出与多段项目 | **待实测（不作为结论）** |
| AI / Agent / CLI / MCP | 外接 Claude/Codex 等；`oilstudio` 子命令完整（context/plan/transcript/storyboard/frame OCR/audio/export/settings/preset/animation/narration…）；提案指纹队列、`autoApply`、`--wait`、退出码 4 指纹失效；内置模型不在 App | 内置对话 Agent（BYOK 8 类 provider）、LangChain + Zod 工具、pre-turn checkpoint/撤销、MCP Server、`openscreen` CLI（record/export/captions/audit 等）；无提案指纹队列、无 OCR/`storyboard`/`frame` | **OS 强（Agent 底座）；部分（专用工作流）** |
| 录制自动化 | `record sources/targets/prepare/click/type/key/drag/right-click`、Playwright Playbook、`batch_record.py`、自录 `--source self --background`（macOS 仅 click/type、15 个错误码） | `openscreen-capture` Playwright 逐帧捕获 + 指针轨 + 自动缩放、headless 录制、`startRecording/stopRecording` | **部分** |
| 工程体检 | `audit`（结构 + 音频能量按需 + `wordlessSlices`）、`audit_project.py` 多工程 | `audit` 结构体检（缺片段/越界/章节/未转写等，error 退出码 1） | **部分** |
| 工程设置 | `settings schema/get/apply` 字段级（style/watermark/layout/cameraAutomation/voice/beauty/avatar/music/subtitles/transitions/export），指纹提案 + `--review` | 面板设置与文档字段（Zod），Agent 工具改文档；无统一 schema/apply/预设入口 | **部分** |
| 更新与分发 | Sparkle 签名 appcast（`SUFeedURL=https://download.oiloil.org/studio/appcast.xml`，EdDSA + 解压前验签，手动检查）；macOS 15+ | **已改为 CNB Releases 发布**（`6afdaae7f`，`scripts/publish-cnb-release.mjs`）；仍无签名 appcast/自有域名订阅（RM-006 待办） | **部分（已脱离 GitHub 上游）** |
| 平台/授权/品牌 | macOS（App Store？见官方），闭源商业；Agent Skill MIT | macOS 13+/Windows 10+/Linux，Electron 41 + Rust 合成器；**PolyForm Noncommercial 1.0.0**，18 语言，Bluer Screen 品牌（MIT 上游归因见 `NOTICE.md`） | 授权条款已变化，对外文案与依赖合规需按 PolyForm 复核 |

### 本轮结论与优先级

1. **真正的核心差距仍是口播主链路**（仅录口播 → 补录屏 → 空档停帧/人像让位 → Agent 审片），0.3.92–0.95 没有改变这一点，只增强了它周围的体验（+ 接着录、纯口播显示修复、布局卡统一）。
2. **0.3.95 新增的直接差距**：7 类人像外框（含「只有摄像头」框内放大/跟随光标偏转/阴影联动）、18 首内置配乐、默认与单片段布局卡一致性。0.3.94 还带来：录制中关自动缩放、一键清除全部缩放、数字人生成。
3. **我们已反超/保持的点**：内置 Agent（BYOK）、MCP、WGSL 自定义特效、3D 相机/光标、跨平台、18 语言、水印 4 样式、工程 audit。注意授权已是 PolyForm Noncommercial，不再是 MIT。
4. **接下来按优先级的落地顺序**：
   - **P0**：RM-010 口播模式 Phase 0–3（见口播文档）。
   - **P1**：口播增强——提词器入画开关、「+ 接着录」主轨追加、布局卡与过渡标签统一、清除全部缩放、录制中关自动缩放、按片段 crop、接缝试听/提案指纹。
   - **P2**：人像外框（先只做 2–3 个自有样式，三端渲染器）、内置配乐库（自有/可商用授权，避免直接复用 Oil 曲目）、AI 动画（可先用 Web/HTML 渲染管线）、TTS 逐词对时、导出 AV1/范围/画幅覆盖。
   - **验证方式**：每轮文档更新后跑 `node scripts/check.mjs`；未在桌面实测的能力在路线图保持「进行中/待办」，不能标 `done`（沿用 RM-009/RM-002 的验收规则）。
