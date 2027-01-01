# Oil Studio「口播模式」倒推与 Bluer Screen 对标

> **基线（2027-01-01 更新）**：Oil Studio **0.3.95**（Build 107，2026-12-31）+ 随 App 分发的 Agent Skill **0.21.3**（`minAppVersion 0.3.81`）；Bluer Screen `main @ a90c570e4`（2026-12-29，v2.5.0 工作树）。上一次基线为 0.3.91（2026-12-28）；0.3.92–0.3.95 的新增与全量功能矩阵见 [`oil-studio-parity.zh.md`](oil-studio-parity.zh.md)「现行基线复评（0.3.95）」。
>
> **范围说明（2026-12-28）**：摄像头录制路径已定为本机 **MacBook 原生摄像头**（macOS AVFoundation / Center Stage，commit `cf7c8ee6b`），**人像质量不再迭代**。美颜/虚拟头像完成度仅说明历史代码状态，不再算口播模式缺口或待办（RM-001、RM-005 `dropped`）；口播模式的真正差距是主链路 Phase 0–5。
>
> **授权说明（2026-12-29）**：Bluer Screen 仓库已改为 **PolyForm Noncommercial License 1.0.0**（commit `8039cc26c`，商业用途需另行取得许可），不再以 MIT 发布；Oil Studio 的 Agent Skill 仍是 MIT，但本文只按公开更新说明与 Skill 文档反向推导功能模型，不复制其代码、二进制、素材或私有协议。

## 1. 先把「口播」上的区别理清

「口播」在两边指的不是同一件事：

| 说法 | Oil Studio 指什么 | Bluer Screen 现在有什么 | 判断 |
|---|---|---|---|
| **口播模式 / 仅录口播（voiceOver 工程）** | 一类**工程 + 录制 + 补画面 + 审片**工作流：主线只有人像和声音（`context.voiceOver: true`），事后按逐词时间补录屏，录屏出现时人像自动缩成小窗，空档停上一帧，Agent 用 `context / plan / record --into / storyboard / frame --text / audit` 审片与补录 | **没有这条主链路**。工程主线必须是屏幕视频，摄像头只是 `cameraTrack` 旁路；没有 `screenClips` / `screenGaps` / `--into` / 成片时钟对齐 | **核心差距（P0，RM-010）** |
| **配音 / 旁白（voiceover 音轨）** | 外部配音或内置 TTS 落在配音轨，与口播主线混音 | 有 `voiceover` 音轨（Schema `kind: "voiceover"`）、ducking、响度、macOS `say` 整段/逐段旁白 | 零件能力，**是「旁白/配音轨」，不是「口播模式」** |
| **口播讲解画面** | 人像+口播为主、屏幕轮换为辅；0.3.95 可给人像套 7 类外框，只有摄像头时仍保留外框和放大，外框随光标轻微偏转、阴影联动 | 屏幕为主、摄像头 PiP 为辅；无人像外框/放大/偏转；无「只有摄像头」布局的独立外框逻辑 | 布局/人像增强差距（P2） |
| **提词器** | 语音跟随/手动/匀速；0.3.90 起可在**录屏时显示提词器**（入画） | 语音跟随/匀速/手动、逐词高亮、四向排布、606 细节；备注窗始终内容保护，无入画开关 | 组件不弱，缺口是「录屏时显示」 |
| **「+ 接着录」/补录** | 主轨末尾「+ 接着录」追加一段（0.3.94）；纯口播人像显示异常已修（0.3.94）；动作提示词可收起 | 只有「Record again」重开一次录制，不能向已有主轨末尾追加 | 缺（P1） |
| **AI 动画** | 网页动画铺满画布或放在录屏窗口内，可离线预审、检查器调色/位置、时长不变可撤销（0.3.88/0.3.93） | 无 AI 网页动画；有自定义 WGSL 特效、3D 相机/光标 | 缺（P2，非口播主链路前提） |

**一句话**：Oil Studio 的口播护城河是「**只录人声人像 → 按词时间补录屏 → 人像自动让位成小窗 → 缺口停帧 → Agent 审片/补录**」。提词器、美颜、配音、字幕、人像外框、内置配乐都是服务这条主线的增强项；Bluer Screen 现在的「口播相关」只覆盖了提词器与旁白轨这些零件。

### 0.3.92–0.3.95 与口播直接相关的变化

- **0.3.94**：主轨末尾「+ 接着录」追加录制；录制中可关闭「点击时自动放大」；光标检查器一键「清除全部缩放」；修复纯口播视频人像显示异常；等待可收起动作提示词；仅屏幕+麦克风可生成数字人。
- **0.3.95**：摄像头/数字人 7 类外框（麦金塔、六色一体机、五款即时相纸、木纹电视、监视器、相机背屏、纯白边框）；「只有摄像头」保留外框与放大，框内放大人物、外框跟随光标轻微偏转、阴影联动；内置配乐增至 18 首；默认布局与单片段布局卡片过渡时长标签、取景跟随提示统一。
- 0.3.92/0.3.93 主要是字幕编辑性能、崩溃修复、AI 动画检查与检查器调参，不改变口播主链路。

## 2. 我们当前有什么、缺什么（代码级核对，2026-12-29 工作树）

| 能力 | Bluer Screen 现状 | 证据 | 判断 |
|---|---|---|---|
| 仅录口播（只有摄像头+声音的工程） | 不支持。HUD 录制要求屏幕/窗口源；工程主线是屏幕视频，摄像头是 `cameraTrack` 旁路 | `src/lib/ai-edition/schema/index.ts`（`assetSchema.cameraTrack`、`timelineSchema.clips`）；HUD 录制入口 | **缺，口播模式地基** |
| `voiceOver` 标记 / `screenClips` / `screenGaps` | 无对应字段和逻辑；`voiceover` 仅作音频轨 kind 与旁白混音 | `rg -n "voiceOver\|screenClips\|screenGaps\|atOutputMs"` 无产品代码命中；`src/lib/ai-edition/schema/index.ts:755` `kind: z.enum(["voiceover","music"])` | **缺** |
| 补录屏到已有工程 / 成片时间对齐 / 覆盖区间 | 无 `record --into`、`--at-output-ms`、`--replace-until-output-ms`；录制只产出新工程 | `electron/cli/*` | **缺** |
| 有录屏时录屏+人像小窗，空档停上一帧 | 无第二视频轨；合成器 `Scene` 以主视频 clip + 摄像头画中画为模型 | `crates/compositor/src/scene.rs`、`src/native/sceneDescription.ts` | **缺（渲染/导出改造）** |
| 主轨末尾「+ 接着录」 | 无主轨追加；`recordAgain` 只是重新打开录制条 | `src/components/ai-edition/v4/EditorTopBar.tsx`、`src/i18n/locales/en/editor.json:93-94` | **缺（P1）** |
| 提词器 | 有：语音跟随/匀速/手动、逐词高亮、四向排布、606 细节；备注窗始终内容保护 | `src/components/launch/NotesWindow.tsx`、`notesTeleprompter.ts`、`electron/windows.ts:1339` | **有，缺「录屏时显示」入画开关** |
| 摄像头取景 / 视口 / 跟随 | 无 `screenFraming` / `screenFramingFollow` / 偏移；布局为 `layoutRegions` 区段 | 检索 `screenFraming` 无产品命中；`src/lib/ai-edition/schema/index.ts:785` `layoutRegionSchema`、`:858` `layoutRegions` | **部分/缺** |
| 人像外框 / 只有摄像头放大 | 无外框、无人像框内放大与光标偏转 | 检索 `portraitFrame|cameraFrame|frameStyle` 无产品命中 | **缺（0.3.95 新增视觉差距，P2）** |
| 布局卡一致性 / 过渡标签 | 有区段布局过渡时长；无默认与单片段布局卡统一交互及取景跟随提示 | `crates/compositor/src/scene.rs:181-199` | **部分** |
| 清除全部缩放 / 录制中关自动缩放 | 顶栏菜单 `clearTimeline` 会连缩放/裁剪/变速/批注/Full Camera 一起清；无单独「清除全部缩放」；Auto-zoom after recording 在 Record 模式 | `src/i18n/locales/en/timeline.json:6`、`src/components/ai-edition/recordingImport.ts:40-53` | **部分（P1）** |
| 摄像头美颜 5 参数 | 有：macOS Metal pass、录制设置 5 滑杆同步、预览/导出同源；0.3.94 的磨皮纹理/虚化边缘改进未对齐 | `crates/compositor/src/camera_beauty.rs`、`shaders.metal`、`src/lib/cameraBeautyPreview.ts` | 部分（质量不迭代，不计缺口） |
| 虚拟头像 / 生成数字人 | 有程序化头像 + 2 个 GLB，Vision 人脸跟踪，仅 macOS；不能从屏幕+麦克风生成 | `src/lib/avatarPacks.ts`、`avatar_glb.rs` | 部分（质量不迭代；「生成数字人」缺但不排期） |
| 人声降噪 + 动态 EQ | macOS SCK `MicrophoneVoiceProcessor`；无 Windows/Linux 等价路径；剪辑后无逐轨增强/A-B | `electron/native/screencapturekit/.../MicrophoneVoiceProcessor.swift` | 部分（录制期、仅 macOS） |
| 多轨配音/配乐 + 自动压低 | 有：外部音频/录音旁白轨、`duck_curve`、音乐默认 −18dB、淡入淡出、响度；无内置曲库 | `crates/compositor/src/audio.rs`、`src/lib/ai-edition/schema/index.ts:702-764` | 部分（轨道能力有，库缺） |
| 内置配乐/音效库 | 只有 18 张壁纸 + 2 个点击音效；无内置配乐（Oil 0.3.95 为 18 首无缝循环曲目） | `src/lib/ai-edition/presetMedia.ts` | **缺（P2）** |
| 快捷键键帽入画 | 无录制期按键采集/键帽渲染 | 搜索无产品命中 | **缺（P2）** |
| 高亮随页面滚动 | 无 | — | **缺（P2）** |
| 视频 B-roll 全画面替换 | 有文字/图片/图形/模糊/聚光灯/放大镜/圆矩形打码；无视频替换画面轨与人像视频轨 | `src/lib/ai-edition/schema/index.ts` annotations | 部分 |
| 去停顿/删词即剪/口头禅 | 有 edit-plan、cut-breath、转录清理、三档风格；缺接缝 WAV 试听、`fillerCandidates` 覆盖审计、`wordlessSlices` 复听 | `src/lib/ai-edition/edit-plan/`、`captions/` | 基本有，缺审片增强 |
| 章节 | 有章节进度条（预览+导出）与 Studio tools；未找到写入 MP4 章节轨 | `src/lib/ai-edition/chapters/overlay.ts` | 部分 |
| 字幕配音 | macOS `say` 整段/逐段生成落 voiceover 轨；无云端 TTS、无逐词对齐、无保调变速 | `electron/narration.ts`、`NarrationPanel.tsx` | 部分（基础版） |
| 导出 | 有 H.264 / HEVC（`ExportDialog.tsx:171` codec `h264\|h265`）；无 AV1、成片时间范围、导出 `--aspect` 覆盖 | `src/components/ai-edition/ExportDialog.tsx` | 部分 |
| AI Agent / CLI / MCP | 有内置 Agent、MCP Server、CLI 录制/导出/audit、提案式工具；无 Oil 式 `context/plan validate/submit` 指纹队列、`storyboard` PNG、Vision OCR、`plan preview`、Playbook 补录 | `electron/ai-edition/`、`electron/cli/` | 部分（底座强，口播工作流缺） |
| 更新与授权 | 2026-12-29 改为 CNB Releases 更新；授权改为 PolyForm Noncommercial 1.0.0 | `6afdaae7f`、`8039cc26c`、`LICENSE` | 更新源部分解决；对外文案需合规复核 |

**结论**：按 Oil 的口播主链路算，我们仍是**零件多、主流程为 0**：`仅录口播` 工程、补录屏、成片时钟对齐、停帧、人像让小窗、Agent 补录审片整条未实现。0.3.95 的人像外框/配乐/布局卡统一属于这条主线之上的体验增强，不是替代主链路的理由。

## 3. 倒推 Oil 的实现架构

### 3.1 数据模型（最小充分集）

```
VoiceOverProject
├─ kind: "voiceover"                 // 新增工程类型/呈现模式，不破坏普通录屏工程
├─ mainLine: 人像视频 + 人声时间线     // 支持普通剪辑、变速、trim、split、追加录制
├─ canvas: 宽高比、输出尺寸、布局默认值
├─ screenClips: ScreenClip[]         // 独立于主线的录屏轨，按成片时钟定位
│   ├─ id, assetId
│   ├─ outputStartMs, outputEndMs    // 在成片时钟上的占位
│   ├─ sourceStartMs, sourceEndMs    // 录屏素材内范围
│   ├─ speed
│   ├─ cursor/click/zoom/redaction   // 绑定该片段源时间
│   └─ origin/reason                 // 用户/AI/补录
├─ screenGaps: 派生(主线成片区间 − screenClips 覆盖)
├─ layoutRule: screen 全屏 + camera PiP；无 screen 时 camera 全屏；gap 停上一帧
└─ portraitStyle?: 外框/放大（0.3.95 增强，可后置）
```

关键规则：
- `screenClips` **按成片时钟**（剪辑后）存放；口播主线发生剪/变速后，片段位置随投影迁移（类似现有 clip-anchor 思路）。
- 同一时间被多个片段覆盖时后写覆盖先写（Oil 的 `move` 规则是重叠时覆盖重叠部分）。
- `--replace-until-output-ms` 并入时先清 `[atOutputMs, untilMs)` 内旧片段再放新片段，避免旧尾巴残留。
- 空档不是删除，而是渲染器保持上一已结束屏幕片段的最后一帧；口播开头若还没有任何屏幕片段则显示人像全屏。
- 有屏幕片段出现后，人像布局切到 PiP；屏幕片段结束后的空档仍保持屏幕+小窗（停帧），不切回人像全屏。
- 0.3.94 的「+ 接着录」= 在主轨末尾追加一段人像+人声录制，不改已有片段的成片时钟；追加后的主线延长，空档按新投影重算。
- 0.3.95 的人像外框/框内放大/光标偏转/阴影联动是**人像层渲染属性**（摄像头与数字人通用，「只有摄像头」布局也保留），不改变口播数据模型。

### 3.2 时钟与录制

- 主线录音/人像采集使用单调时钟；成片时钟 = 应用主线 trim/speed 映射后的时间。
- 补录时真实时间 N ms ↔ 成片 `atOutputMs + N`；录完得到完整录屏文件，再按源/成片窗口裁出片段。
- 补录屏不录制麦克风/摄像头/系统声（声音仍走口播主线），避免双份人声。
- 已有录屏片段可用 `move/trim/speed/delete` 编辑；补录新片段只能通过 `record start --into` 生成，保证每段录屏有完整源素材与事件 sidecar。
- `--plan` 用于在有未提交主线精剪方案时投影坐标/时间；方案失效不破坏已录片段。
- 追加录制（「+ 接着录」）复用摄像头+麦克风采集，新段作为主线末尾 clip 写入，不改写前面时间；与补录屏（只录屏幕）是两种入口。

### 3.3 渲染与导出

- 预览与导出共用同一合成器管线：先按成片时钟求当前画面：
  1. 当前时刻有活跃 screenClip：取该录屏源帧（经速度映射），全画布绘制；摄像头画中画绘制在上层（小窗/可配置位置）。
  2. 当前时刻在 gap：取最近一个已结束的 screenClip 最后一帧（冻结）；仍绘制摄像头小窗。
  3. 当前时刻之前没有任何 screenClip：人像全屏。
- 叠加元素归属：录屏侧的点击缩放、光标、打码、聚光灯/放大镜绑定 screenClip 源时间；字幕/章节/章节进度条/水印等成片级元素走成片时钟；摄像头美颜/背景/头像/外框在摄像头层。
- 导出时主编码器按成片时长逐段取帧；录屏源帧按 `sourceTime = sourceStart + (outputTime - outputStart) * speed` 映射。
- 音频合成沿用口播主线 + 外部音轨 + ducking，不因补录屏改变。
- 0.3.95 人像外框渲染放在摄像头/头像层：外框贴图 + 框内缩放裁切 + 光标偏转角度 + 阴影偏移；只有摄像头布局时不丢掉这些参数。

### 3.4 AI/CLI 工作流（Oil 的差异化）

```
record --only-voice                # 创建 voiceOver 工程（人像+人声）
transcribe / context --full        # utterances + 词级 outputStartMs + screenGaps + screenClips + voiceOver
[可选] 精剪/停顿清理 plan validate/submit（或 --plan 投影）
record start --source <id> --into <工程> --at-output-ms <T> [--replace-until-output-ms <U>] [--plan ...]
record stop                        # 返回 screenClip
plan (screenClips move/trim/speed) → validate → submit
storyboard / frame --text / plan preview / audio / audit / playbook
```

`context` 必须同时给：`voiceOver: true`、`utterances[]`（词有 outputStartMs/EndMs）、`screenGaps[]`、`screenClips[]`、源与上下文指纹（Oil 用退出码 4 表示指纹失效）。

## 4. 怎么落到 Bluer Screen（不推倒重来）

现有底座可复用：纯函数时间线/区域锚定、Zod 文档模型与迁移链、原生 Rust 合成分层、Cursor/自动缩放、Watermark/Chapters 叠加、Agent/MCP/CLI 和 Electron 录制管线。真正要改的是「**第二画面轨 + 工程类型 + 录制入口**」。

### Phase 0 · 范围与数据契约（先写测试）
- 在 `project` 增加 additive 字段 `presentationMode?: "screen" | "voiceover"`（默认 `"screen"`，不升 `schemaVersion`，旧工程零影响）。
- 新增 `screenClips`（可选数组）与派生 `screenGaps` 的纯计算模块 `src/lib/ai-edition/voiceover/`：`placeScreenClip`、`replaceRange`、`resolveScreenGaps`、`screenFrameAt(outputMs)`、`projectToOutputMs / projectToSourceMs`。
- 测试覆盖：无片段、片段中、空档停帧、重叠覆盖、替换区间、变速、主线 trim 投影、首段前空档、追加录制后空档重算。
- 输出 ADR 明确主线素材是「摄像头视频（自带音轨）」还是分离人声音频，避免两条时钟。

### Phase 1 · 纯库 + 文档/CLI 契约
- `context` / CLI `--json` 暴露 `voiceOver`、`screenGaps`、`screenClips`。
- `audit` 增加口播工程体检：空档清单、未覆盖时长、重叠片段、主线与 screen clip 时长不一致。
- 给现有文档加内容哈希（工程指纹/上下文指纹），提案提交前比对；提案走已有 checkpoint/撤销链。

### Phase 2 · 渲染与导出
- 合成器场景增加第二画面层（screen layer）和 `screen-clip` 时间映射；`crates/compositor/src/scene.rs`、`src/native/sceneDescription.ts` 与预览同源实现。
- 实现三种画面状态：人像全屏 / 录屏+人像 PiP / 空档停帧+人像 PiP。
- 导出 MP4/GIF 逐帧取样走同一 `screenFrameAt`，确保预览和成片一致；水印/字幕/章节进度条仍按成片时钟叠加。

### Phase 3 · 录制入口与补录
- HUD 增加「仅录口播」模式：只开摄像头+麦克风，直接创建 voiceover 工程。
- `record start --into <工程> --at-output-ms <T> [--replace-until-output-ms <U>]`：不录麦克风/摄像头；录完写入 `screenClips`；事件/光标轨迹按片段源时间保存。
- 主轨末尾「+ 接着录」复用摄像头+麦克风采集，在主线末尾追加新 clip。
- 支持 `--plan` 投影；工程级 `screenClips` move / trim / speed / remove 全部走既有校验与撤销。

### Phase 4 · 桌面 UI
- 编辑器时间线增加「录屏补画面」轨：片段块、空档标记、拖动/裁剪/变速/删除；画布上录屏出现时摄像头自动切小窗，空档冻结帧。
- 录制完成页提供「补录屏」入口；主轨末尾提供「+ 接着录」。
- 保留普通录屏工程不变，不把口播概念强塞给所有用户。

### Phase 5 · 口播增强（按 0.3.95 重排优先级）
1. **提词器「录屏时显示」入画开关**（0.3.90，补齐已有提词器最后一个缺口）。
2. **清除全部缩放 + 录制中关闭自动放大**（0.3.94，改动小、直接提升场景体验）。
3. **默认布局与单片段布局卡统一 + 过渡时长标签/取景跟随提示**；随后补 `screenFraming`（fit/4:3/1:1/4:5）+ 跟随光标 + 偏移。
4. 内置配乐/音效库（18 首级别，必须自有或可商用授权）+ 逐轨音量/EQ/降噪 + 按住 ⌥ 对比原声。
5. TTS 逐词对时 + 保调变速（先本机，再可选云厂商）。
6. 人像外框（0.3.95：7 类样式，先做 2–3 个自有样式）：摄像头层外框贴图、框内放大、光标偏转与阴影联动，三端渲染器同步并有降级。
7. 快捷键键帽采集/渲染、高亮随页面滚动。
8. Agent 审片：storyboard PNG、打码后 OCR、plan preview 接缝 WAV、fillerCandidates 覆盖审计、wordlessSlices 复听、playbook/批量补录。
9. AI 动画（0.3.88/0.3.93）：优先做成独立的 HTML/Web 渲染轨，不阻塞口播链路。

## 5. 优先级建议（围绕真正做口播的人）

- **P0**：Phase 0–3（仅录口播工程 + 补录屏 + 空档停帧 + 小窗让位）。没有这条，其他口播增强只是零件。
- **P1**：提词器入画、「+ 接着录」、清除全部缩放、布局卡一致、口播录制工作台（人像/美颜/提词器同屏）、降噪/EQ/配乐、接缝试听与分级口头禅清理。
- **P2**：人像外框、TTS 逐词对时、键帽入画、高亮滚动、AI 动画、storyboard/OCR/playbook 等 Agent 审片能力。
- 不建议为了「数量对齐」先做键帽、AI 动画或全部 7 类外框；它们不是用户选择口播工具的首因。

## 6. 验证与合规边界

- 每个 Phase 的先写测试再实现；每轮改文档后跑 `node scripts/check.mjs`（文档链接/i18n/Biome/TS 门禁）。桌面 UI 必须实机验收后才把对应路线图项标 `done`（RM-002、RM-009 的既有规则）。
- Oil Studio 本体闭源商业软件，没有公开源码；本文只依据公开更新说明（`appcast.xml` 0.3.88–0.3.95）、公开行为与 MIT 许可的 `oil-studio` Skill（0.21.3）反向推导功能/交互模型，不复制其代码、二进制、素材或私有协议。
- Bluer Screen 以 **PolyForm Noncommercial License 1.0.0** 发布，商业用途需另行取得商业许可；新增实现只使用自有代码、许可兼容的依赖与自有/可商用素材（人像外框样式与内置配乐尤其要做授权与原创性检查）。
