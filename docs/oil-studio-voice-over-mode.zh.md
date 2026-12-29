# Oil Studio「口播模式」倒推与 Bluer Screen 对标

> **范围说明（2026-12-28）**：摄像头录制路径已定为本机 **MacBook 原生摄像头**（macOS AVFoundation / Center Stage，commit `cf7c8ee6b`），**人像质量不再迭代**。下表里美颜/虚拟头像的完成度仅用于说明历史代码状态，不再算作口播模式缺口或待办（RM-001、RM-005 已标 `dropped`）；口播模式的真正差距是主链路 Phase 0–5。
>
> 基线：Oil Studio 0.3.91（2026-12-28，官网技术文档 5 篇、更新日志、MIT 许可的 `oil-studio` Agent Skill）；Bluer Screen 当前工作树（2026-12-28）。
> 起因：之前把「提词器 + 外部配音轨 + 水印」这些零件当成了口播模式，漏掉了 Oil Studio 真正的口播主链路。本文按官方文档和行为反推它到底怎么做，再对照我们已有的底座给出可实现方案。

## 1. 先纠正：Oil Studio 的「口播模式」是什么

它不是一个滤镜或一个按钮，而是一类**工程 + 录制 + 补画面 + 审片**的工作流。核心入口是录制时的 **「仅录口播」**：

1. 用户只录**人（摄像头）+ 声音**，主线没有录屏。
2. 工程在 context 里表现为 `voiceOver: true`，主线只有人像和声音。
3. 还没补录屏时，成片就是**人像全屏**。
4. 录完之后，可以按讲解词的时间**补录屏幕操作**，把新录屏片段挂到口播工程的指定成片时刻：
   - 有录屏片段的时间段：画面显示录屏，人像缩成**画中画小窗**。
   - 录屏轨的空档：**不切回人像全屏**，而是停在上一段录屏的最后一帧。
   - `screenGaps` 列出还没有画面的成片区间；口播工程不能通过删空档把时间线缩掉（会让人和后续录屏错位）。
5. 补录时录屏按真实时间推进：开始后第 N 毫秒就等于成片的 `atOutputMs + N`，AI Agent 按逐词时间把点击/操作落在讲到它的那一刻。
6. 同一套编辑能力作用于口播主线（剪停顿、删口误、切片、重排），补录片段和主线在**成片时钟**上对齐；未提交的精剪方案可以通过 `--plan` 投影读取。
7. 录屏片段可移动、裁剪、变速、删除，走提案/撤销；新片段只能用 `record start --into <口播工程> --at-output-ms <毫秒> [--replace-until-output-ms <毫秒>]` 产生。
8. 文档里配套的审片链路：`storyboard`（抽帧图 + 音量包络 + 词级短语 + 事件）、`frame --text`（打码后画面的本机 Vision OCR）、`plan preview`（导出接缝前后最多 2 秒原始人声 WAV 试听）、`audit_project.py`（多工程体检）、`record_playbook.py` / `batch_record.py`（脚本化补录、断点续跑）。
9. 围绕「口播」还有入口级能力，但**它们不等于口播模式本身**：
   - 提词器与摄像头同屏，语音跟随/手动/匀速，录制时默认隐藏；0.3.90 新增「录屏时显示提词器」开关，可把提词器录进画面。
   - 摄像头美颜（只处理皮肤、不动五官）和动态头像（随头部/说话/眨眼/张嘴驱动）。
   - 人声降噪 + 动态 EQ；多轨配乐/配音/内置音效；讲解时自动压低配乐；按住 `⌥` 对比原声；内置 6 首配乐。
   - 快捷键键帽自动入画（连按合并计数，密码框不落盘）、聚光灯 `S`、放大镜 `L`、高亮随页面滚动、B-roll 替换画面、AI 动画铺满画布。
   - 转写清理：删词即剪、去停顿保留约 150ms 气口、交叉淡化、口头禅分级（嗯/呃默认清，「那个/就是」留勾选）、字幕断句/双语/SRT。
   - 字幕配音：按字幕时间轴生成，可替换原声或混音，0–200% 音量，0.5x–2.0x 保调变速，多家云端 TTS/识别端点。
   - 导出：H.264 / HEVC / AV1，MP4 / GIF，成片章节轨、运动模糊、3D 倾斜 + 电影虚焦。

**一句话**：Oil Studio 的口播护城河是「**只录人声人像 → 按词时间补录屏 → 人像自动让位成小窗 → 缺口停帧 → Agent 审片/补录**」。提词器、美颜、配音、字幕都是服务于这条主线的增强项。

## 2. 我们当前有什么、缺什么（代码级核对）

| 能力 | Bluer Screen 现状 | 证据 | 判断 |
|---|---|---|---|
| 仅录口播（只有摄像头+声音的工程） | 不支持。HUD 录制要求屏幕/窗口源；工程主线是屏幕视频，摄像头只是挂在素材上的 `cameraTrack` 旁路 | `src/lib/ai-edition/schema/index.ts`（`assetSchema.cameraTrack`、`timelineSchema.clips`）；HUD 录制入口 | **缺，口播模式的地基** |
| 口播工程 `voiceOver` 标记 / `screenClips` / `screenGaps` | 代码中无对应字段和逻辑；全仓搜索仅命中普通旁白轨 `voiceover` 与 `voiceoverMix.ts` | `rg -n "voiceOver\|screenClips\|screenGaps\|atOutputMs\|replaceUntil"` 无产品代码命中 | **缺** |
| 补录屏到已有工程 / 成片时间对齐 / 覆盖区间 | 无 `record --into`、`--at-output-ms`、`--replace-until-output-ms`；CLI 录制只产出新工程 | `electron/cli/*` | **缺** |
| 有录屏时显示录屏+人像小窗，空档停上一帧 | 无第二视频轨；合成器 `Scene` 以主视频 clip + 摄像头画中画为模型 | `crates/compositor/src/scene.rs`、`src/native/sceneDescription.ts` | **缺，需要渲染/导出改造** |
| 提词器 | 有：语音跟随/匀速/手动、逐词高亮、四向排布、606 等细节；备注窗始终内容保护 | `src/components/launch/NotesWindow.tsx`、`notesTeleprompter.ts`、`electron/windows.ts:1339` | **有，但缺「录屏时显示提词器」入画开关** |
| 摄像头美颜 5 参数 | 有：macOS Metal pass、录制设置 5 滑杆同步、预览/导出同源；Windows/Linux 无对应 GPU 路径；不是眼唇关键点级保护 | `crates/compositor/src/camera_beauty.rs`、`shaders.metal`、`src/lib/cameraBeautyPreview.ts` | 部分（仅 macOS 深度可用；2026-12-28 范围决定：质量不迭代，不计缺口） |
| 虚拟头像 | 有：程序化头像 + 2 个 GLB 资产，Vision 人脸跟踪驱动，仅 macOS | `avatar_glb.rs`、`avatarPacks.ts`、`useExperimentalVirtualAvatar.ts` | 部分（资产与驱动维度远少于 Oil；2026-12-28 范围决定：质量不迭代，不计缺口） |
| 人声降噪 + 动态 EQ | macOS ScreenCaptureKit helper 里有 `MicrophoneVoiceProcessor`（默认 `voiceIsolation ?? true`）；未找到 Windows/Linux 等价路径；剪辑后没有逐轨降噪/EQ 开关 | `electron/native/screencapturekit/.../MicrophoneVoiceProcessor.swift`、`ScreenCaptureRecorder.swift:1262` | 部分（录制期、仅 macOS） |
| 多轨配音/配乐 + 自动压低 | 有：外部音频/录音旁白轨、`duck_curve`、音乐默认 −18dB、淡入淡出、响度；未找到按住 `⌥` 对比原声 | `audio.rs`、`schema/index.ts`（`audioTrackSchema`） | 部分（无原生 A/B 对比） |
| 内置配乐/音效库 | 只有 18 张壁纸 + 2 个点击音效；无 6 首内置配乐或素材库 | `src/lib/ai-edition/presetMedia.ts` | **缺** |
| 快捷键键帽入画 | 无录制期按键采集/键帽渲染；设置页的 `keycap` 只是快捷键展示样式 | `ShortcutsSettingsPanel.tsx` | **缺** |
| 高亮随页面滚动 | 无对应实现 | — | **缺**（或未找到） |
| 视频 B-roll 全画面替换 | 注释/批注支持文字、图片、图形、模糊、聚光灯、放大镜；未找到视频替换画面轨 | `schema/index.ts` annotations | 部分（图片有，视频 B-roll 未见） |
| 去停顿保留 150ms 气口 / 删词即剪 / 口头禅 | 有 edit-plan（填充词/重复/长停顿）、cut-breath、转录清理、三档风格；接缝试听 WAV 未找到 | `edit-plan/`、`captions/`、`cut-breath.ts` | 基本有，缺接缝试听与分级口头禅 UI |
| 章节 | 有章节进度条（预览+导出）与 Studio tools；未找到写入 MP4 章节轨的代码 | `chapters/overlay.ts`、`ExportDialog.tsx` | 部分（缺 MP4 章节轨） |
| 字幕配音 | 有 macOS `say` 整段/逐段生成并落 voiceover 轨；无云端 TTS、无逐词对齐、无保调变速 | `electron/narration.ts`、`NarrationPanel.tsx` | 部分（基础版） |
| 导出编码/范围 | 有 H.264 / HEVC（h265）选择；未找到 AV1 与成片时间范围导出 | `ExportDialog.tsx:171` | 部分 |
| AI Agent / CLI / MCP | 有内置对话 Agent、MCP Server、CLI 录制/导出/audit；无 Oil 式 `context/plan validate/plan submit` 提案队列与指纹失效、无 storyboard PNG、无 Vision OCR、无 playbook 补录 | `electron/ai-edition/`、`electron/cli/` | 部分（底座强，口播工作流缺） |

**结论**：之前报告里的「提词器 100%+」「总体 75–80%」「口播模式已对齐」都站不住脚。按 Oil 的口播主链路算，我们目前是**零件多、主流程为 0**：`仅录口播` 工程、补录屏、成片时钟对齐、停帧、人像自动让位、Agent 补录审片这一整条还没有实现。

## 3. 倒推 Oil 的实现架构

### 3.1 数据模型（最小充分集）

```
VoiceOverProject
├─ kind: "voiceover"                 // 新增工程类型/呈现模式，不破坏普通录屏工程
├─ mainLine: 人像视频 + 人声时间线     // 支持普通剪辑、变速、trim、split
├─ canvas: 宽高比、输出尺寸
├─ screenClips: ScreenClip[]         // 独立于主线的录屏轨，按成片时钟定位
│   ├─ id, assetId
│   ├─ outputStartMs, outputEndMs    // 在成片时钟上的占位
│   ├─ sourceStartMs, sourceEndMs    // 录屏素材内范围
│   ├─ speed
│   ├─ cursor/click/zoom/redaction   // 绑定该片段源时间
│   └─ origin/reason                 // 用户/AI/补录
├─ screenGaps: 派生(主线成片区间 − screenClips 覆盖)
└─ layoutRule: screen 全屏 + camera PiP；无 screen 时 camera 全屏；gap 停上一帧
```

关键规则：
- `screenClips` **按成片时钟**（剪辑后）存放；口播主线发生剪/变速后，片段位置需要随投影迁移（类似现有 clip-anchor 思路）。
- 同一时间被多个片段覆盖时后写覆盖先写（Oil 的 `move` 规则是重叠时覆盖重叠部分）。
- `--replace-until-output-ms` 并入时先清 `[atOutputMs, untilMs)` 内旧片段再放新片段，避免旧尾巴残留。
- 空档不是删除，而是渲染器保持上一已结束屏幕片段的最后一帧；口播开头若还没有任何屏幕片段则显示人像全屏。
- 有屏幕片段出现后，人像布局切到 PiP；屏幕片段结束后的空档仍保持屏幕+小窗（停帧），不切回人像全屏。

### 3.2 时钟与录制

- 主线录音/人像采集使用单调时钟；成片时钟 = 应用主线 trim/speed 映射后的时间。
- 补录时真实时间 N ms ↔ 成片 `atOutputMs + N`；录完得到完整录屏文件，再按源/成片窗口裁出片段。
- 补录屏不录制麦克风/摄像头/系统声（声音仍走口播主线），避免双份人声。
- 已有录屏片段可用 `move/trim/speed/delete` 编辑；补录新片段只能通过 `record start --into` 生成，保证每段录屏有完整源素材与事件 sidecar。
- `--plan` 用于在有未提交主线精剪方案时投影坐标/时间；方案失效不会破坏已录片段。

### 3.3 渲染与导出

- 预览与导出共用同一合成器管线：先按成片时钟求当前画面：
  1. 若当前时刻有活跃 screenClip：取该录屏源帧（经过速度映射），全画布绘制；摄像头画中画绘制在上层（小窗/可配置位置）。
  2. 若当前时刻在 gap：取最近一个已结束的 screenClip 的最后一帧（冻结）；仍绘制摄像头小窗。
  3. 若当前时刻之前没有任何 screenClip：人像全屏。
- 叠加元素的归属：录屏侧的点击缩放、光标、打码、聚光灯/放大镜绑定在 screenClip 的源时间上；字幕/章节/章节进度条/水印等成片级元素走成片时钟；摄像头美颜/背景/头像仍在摄像头层。
- 导出时主编码器按成片时长逐段取帧；录屏源帧需按 `sourceTime = sourceStart + (outputTime - outputStart) * speed` 映射。
- 音频合成完全沿用口播主线 + 外部音轨 + ducking，不因补录屏改变。

### 3.4 AI/CLI 工作流（Oil 的差异化）

```
record --only-voice                # 创建 voiceOver 工程（人像+人声）
transcribe / context --full        # 输出 utterances + 词级 outputStartMs + screenGaps + screenClips + voiceOver
[可选] 精剪/停顿清理 plan validate/submit
record start --source <id> --into <工程> --at-output-ms <T> [--plan ...]
record stop                        # 返回 screenClip
plan (screenClips move/trim/speed) → validate → submit
storyboard / frame --text / plan preview / audit / playbook
```

`context` 必须同时给：
- `voiceOver: true`
- `utterances[]`（每个词有成片时钟起止）
- `screenGaps[]`（还没画面的成片区间）
- `screenClips[]`（已有片段、源/成片范围、速度、绑定元素）
- 源与上下文指纹（防止旧提案在工程变化后误用，Oil 用退出码 4 表示指纹失效）。

## 4. 怎么落到 Bluer Screen（不推倒重来）

现有底座可复用：纯函数时间线/区域锚定、Zod 文档模型与迁移链、原生 Rust 合成分层、Cursor/自动缩放、Watermark/Chapters 叠加、Agent/MCP/CLI 和 Electron 录制管线。真正要改的是「**第二画面轨 + 工程类型 + 录制入口**」。

### Phase 0 · 范围与数据契约（先写测试）
- 在 `project` 增加 additive 字段 `presentationMode?: "screen" | "voiceover"`（默认 `"screen"`，不升 `schemaVersion`，旧工程零影响）。
- 新增 `screenClips`（可选数组）与派生 `screenGaps` 的纯计算模块，如 `src/lib/ai-edition/voiceover/`：
  - `placeScreenClip`、`replaceRange`、`resolveScreenGaps`、`screenFrameAt(outputMs)`（返回当前片段/停帧源时刻/人像全屏）、`projectToOutputMs / projectToSourceMs`。
  - 单元测试覆盖：无片段、片段中、空档停帧、重叠覆盖、替换区间、变速、主线 trim 投影、首段前空档。
- 输出一份 ADR 明确：口播工程主线素材是「摄像头视频」（自带音轨）还是分离人声音频；决定了 `timeline.clips` 如何复用，避免两条时钟。

### Phase 1 · 纯库 + 文档/CLI 契约
- `context` / CLI `--json` 暴露 `voiceOver`、`screenGaps`、`screenClips`。
- `audit` 增加口播工程体检：空档清单、未覆盖时长、重叠片段、主线和 screen clip 时长不一致。
- 指纹：给现有文档加内容哈希（工程指纹/上下文指纹），提案提交前比对。

### Phase 2 · 渲染与导出
- 合成器场景增加第二画面层（screen layer）和 `screen-clip` 时间映射；在 `scene.rs` / `sceneDescription.ts` / `compositor-*` 三后端与预览同源实现。
- 实现三种画面状态：人像全屏 / 录屏+人像 PiP / 空档停帧+人像 PiP。
- 导出 MP4/GIF 的逐帧取样走同一 `screenFrameAt`，确保预览和成片一致；水印/字幕/章节进度条仍按成片时钟叠加。

### Phase 3 · 录制入口与补录
- HUD 增加「仅录口播」模式：只开摄像头+麦克风，直接创建 voiceover 工程。
- `record start --into <工程> --at-output-ms <T> [--replace-until-output-ms <U>]`：不录麦克风/摄像头；录完写入 `screenClips`；事件/光标轨迹按片段源时间保存（供缩放/光标/打码使用）。
- 支持 `--plan` 投影（先读未提交精剪方案再决定录多久/落在哪）。
- 工程级的 `screenClips` 命令：move / trim / speed / delete，全部走既有校验与撤销。

### Phase 4 · 桌面 UI
- 编辑器时间线增加「录屏补画面」轨：片段块、空档标记、拖动/裁剪/变速/删除；画布上录屏出现时摄像头自动切成小窗，空档画冻结帧。
- 录制完成页提供「补录屏」入口（从当前成片时刻开始、停止即挂载）。
- 保留普通录屏工程不变，不把口播概念强塞给所有用户。

### Phase 5 · 口播增强（按真实需求排序）
1. 提词器「录屏时显示」入画开关（先解决已有提词器的最后一个缺口）。
2. 内置无版权配乐/音效库 + 音量/EQ/降噪逐轨编辑 + 按住 `⌥` 对比原声。
3. 字幕 TTS：保调变速 + 逐词对时（先本机，再可选百家云厂商）。
4. 快捷键键帽采集与渲染、屏幕高亮跟随滚动。
5. AI 审片：storyboard PNG、打码后 OCR、`plan preview` 接缝 WAV、playbook/批量补录。

## 5. 优先级建议（围绕真正做口播的人）

- **P0**：Phase 0–3（仅录口播工程 + 补录屏 + 空档停帧 + 小窗让位）。没有这条，其他口播增强只是零件；这是 Oil 相对我们真正的差异。
- **P1**：提词器入画、口播录制工作台（人像/美颜/提词器同屏）、降噪/EQ/配乐/A-B 对比、接缝试听与分级口头禅清理。
- **P2**：TTS 逐词对时、键帽入画、高亮滚动、storyboard/OCR/playbook 等 Agent 审片能力。
- 不建议为了「数量对齐」先做键帽或 AI 动画；它们不是用户选择口播工具的首因。

## 6. 合规边界

Oil Studio 本体闭源商业软件，没有公开源码；本文只依据公开文档、官网、更新日志、公开行为与 MIT 许可的 `oil-studio` skill 描述反向推导功能/交互模型，不复制其代码、二进制、素材或私有协议。Bluer Screen 继续以 MIT 开源发布；新增实现只使用我们自己的代码、开源依赖与自有/可商用素材（内置配乐必须确认授权）。
