# Oil Studio × OpenScreen 差距对标与本地体验计划

> **后续更新**：美颜、虚拟头像、章节、精剪计划、字幕清理/导入等已补落地；**2026-12-28 范围决定**：人像质量不再迭代，录制使用本机 MacBook 原生摄像头（macOS AVFoundation / Center Stage），美颜/头像跨平台后端不再排期。**2026-12-29 变更**：仓库授权改为 PolyForm Noncommercial License 1.0.0（商业用途需另行许可，不再以 MIT 发布；commit `8039cc26c`），更新发布切到 CNB Releases（commit `6afdaae7f`，不再硬编码 GitHub Releases）。**2027-01-01 最新基线**：Oil Studio **0.3.95**（Skill 0.21.3）+ Bluer Screen `a90c570e4`，完整复评见 [`oil-studio-parity.zh.md`](oil-studio-parity.zh.md)「现行基线复评（0.3.95）」；口播模式倒推已按 0.3.95 重写，见 [`oil-studio-voice-over-mode.zh.md`](oil-studio-voice-over-mode.zh.md)。本文以下内容保留为 2026-12-17 的初版基线，其中 MIT/更新源等旧表述不再有效。

> 日期：2026-12-17
> 对标基线：OpenScreen `main` @ `211cfab73`（v2.5.0，2026-12-12，工作副本 `/Users/bluer/Documents/_terminal/openscreen`）+ `/Applications/Openscreen.app` 2.5.0；Oil Studio 0.3.78（`/Applications/Oil Studio.app` 拆包 + 官网/对比页）。
> 状态：初版。「体验/手感/资源占用」这类主观项尚未本机实测，见 §6 清单，跑完回填。
> 产品判断：核心不是开源人气或功能数量，而是**使用体验是否足够打动人**。本文件按这个标准排优先级。

## 0. 一句话结论

- 通用面（录制、剪辑、自动缩放、光标、字幕、本地转写、Agent 可编程面）OpenScreen 已覆盖 Oil Studio 的绝大多数，并在**内置对话式 AI、MCP、WGSL 自定义特效、跨平台、18 语言、开源**（初版写 MIT；现为 PolyForm Noncommercial）上反超。
- Oil Studio 真正独占、且直接决定口播成片观感的是**实时人像处理**：美颜（5 参数）+ 虚拟头像（22 套 blendshape 驱动 GLB），以及围绕口播打磨的轻度工作流（章节进度条、AI 配音对齐、口头禅分组清理）。前两项在 OpenScreen 代码里零命中（无产品代码，见 §2 证据）。
- 最短路径：**以 OpenScreen 为底座 → 本机跑起来、回填体验清单 → Phase 1 只做美颜 + 虚拟头像 → 再补章节/配音/口播规则 Skill**。不要先追全量。
- OpenScreen 的素材人像在**后期合成阶段**处理（摄像头原片独立录制，合成器统一画背景/形状/构图，预览与导出同码）。所以美颜/头像做进合成器，一处生效即覆盖预览与导出，这是能「最短时间」落地的结构原因。

---

## 1. 定位与技术栈对照

| 维度 | Oil Studio 0.3.78 | OpenScreen v2.5.0 | 对我们的含义 |
|---|---|---|---|
| 形态/授权 | 闭源商业（¥199 / $39 买断 2 设备）；配套 `oil-oil/oil-studio-skill`（MIT） | 完全开源 MIT（Copyright (c) 2025 Siddharth Vaddem / 2025-2026 OpenScreen contributors）；插件 skills、CLI、MCP Server 同仓 | 可商用。须保留 MIT 版权声明、改名换 logo，OpenScreen 名称/logo 无商标授权、不得暗示关联 |
| 平台 | macOS（官网另列 Windows 11 Beta） | macOS 13+、Windows 10 1903+、Linux（deb/rpm/pacman/AppImage/Flatpak 配置） | OpenScreen 平台面更广；新增人像能力要规划三平台后端（可先 macOS） |
| 运行时 | Swift/SwiftUI + Metal/MPS + Core ML + Vision + ScreenCaptureKit + AVFoundation + SceneKit；无 Electron/FFmpeg。18 个 Swift 模块静态链进 43.4MB 主二进制，唯一内嵌第三方 framework 是 Sparkle | Electron 41.2.1 + React/TS + Rust 原生合成器 napi addon（`compositor_view.node`，Metal / D3D11 / Vulkan 三后端）+ Swift SCK helper + C++ WGC helper + FFmpeg。约 31 万行（`src` 14.7w TS/TSX、`electron` 8.3w、`crates` 8w Rust），401 个测试文件 | OpenScreen 重，但自带 GPU 合成、预览/导出一致性、测试与发布链；Electron 壳里也有 Chromium 可借力（见 §4.3） |
| 录制 | SCK 屏幕/窗口 + 系统音/麦克风 + 摄像头 | SCK / WGC / PipeWire-X11 + 系统音/麦克风/摄像头；摄像头录成独立流，后期合成 | 都有；细节手感待实测 |
| 转写 | 本机 whisper.cpp（`ggml-large-v3-turbo-q5_0`，~574MB），零上传 | 本机 Whisper（`whisper-stt-server`，需 `npm run build:whisper-binaries` 构建）；可编辑转录、字幕翻译 | 打平；中文识别/断句/标点体验待实测 |
| AI 接入 | App 不内置模型，外接 Claude Code / Codex / Cursor 等；MIT skill 提供 CLI（`oilstudio` JSON：context、dump_transcript、verify_plan、plan submit --wait、storyboard、frame --text OCR 等）；提案制 + `projectFingerprint` 防旧提案 + `autoApplied` + ⌘Z；云端识别/配音可选百炼 / ElevenLabs / OpenRouter | 内置聊天式 AI 编辑：LangChain `createAgent`、BYOK 8 类 provider、Zod 校验工具、pre-turn checkpoint/撤销、上下文压缩与会话；headless `openscreen` CLI（record / export / 编辑 `.openscreen` JSON，NDJSON）；内置 MCP Server；`plugin/skills/` 7 个技能（capture/demo/deliver/effects/motion/review/sound）；自定义 WGSL 特效 | OpenScreen 的 Agent 面更开放、更工程化；Oil 强在口播规则手册与「提案-校验-撤销」产品化，这部分可以做成 skills 复用 |
| 人像 | Vision 人脸 + Core ML blendshapes + Metal `Beauty.metal`；`SceneKit` 渲染 `.oilavatar`（22 套） | 只有摄像头背景分割（`public/mediapipe/selfie_segmentation/selfie_segmentation_landscape.onnx` + ONNX Runtime，`crates/compositor/src/segmentation.rs`）；无人脸关键点、无美颜、无头像 | **核心差距，也是 Phase 1 唯一要做的事** |

---

## 2. 功能差距矩阵

图例：**对齐**＝双方都有；**OS 更强**＝OpenScreen 领先；**部分**＝形态不同 / 只覆盖一半；**缺**＝OpenScreen 未见实现，需要补。

### 2.1 录制与输入

| 能力 | Oil Studio | OpenScreen | 证据 / 备注 |
|---|---|---|---|
| 窗口 / 全屏录制 | 有 | 对齐 | `electron/native/screencapturekit/`（SCK）、`electron/native/wgc-capture/` |
| 系统音 + 麦克风 | 有 | 对齐 | 平台差异见 README §Platform differences |
| 摄像头录制 | 有 | 对齐 | 独立摄像头流 + 合成器合成 |
| 提词器 | 有（官网列） | 对齐 | `src/components/launch/NotesWindow.tsx`、`notesTeleprompter.ts` |
| 演示自录 / 彩排脚本 | 强：Playbook、batch_record、audit_project、storyboard | 部分 | OpenScreen 有 `openscreen-demo` / `openscreen-capture` skill；未见 Oil 式 verify_plan / check_filler_coverage 那套审计脚本 |
| 跨平台 | Win 仅 Beta | OS 更强 | macOS / Windows / Linux |

### 2.2 摄像头与人像（主战场）

| 能力 | Oil Studio | OpenScreen | 证据 / 备注 |
|---|---|---|---|
| PiP 八锚点 / 形状 / 圆角 / 镜像 / 构图裁剪 | 有 | 对齐 | `cameraTrackSchema`、`sceneDescription.ts` 的 `webcamAnchor/webcamShape/webcamCrop/webcamRect` |
| 小窗 ↔ 并排 ↔ 全屏 + 时间线布局区间 | 按时间平滑切换（官网） | 对齐（手动区间） | `legacyEditor.cameraFullscreenRegions` + 时间线 Full Camera 区间（`NewEditorShell.tsx`）；「平滑过渡/自动」细节待实测 |
| 镜头推近时小窗自动缩小避让 | 有（官网） | 对齐 | `webcamReactiveZoom`（`sceneDescription.ts:321`、`RightPanes.tsx:2936`） |
| 背景虚化 / 抠像 / 自定义背景 | 有（`CameraBackground.metal`） | 对齐 | ONNX selfie segmentation + 合成器 `draw_webcam_bg`；256x144，CPU EP 2 线程，文档实测约 +0.47 ms/帧 |
| **美颜**：磨皮 / 提亮 / 肤色 / 瘦脸 / 清晰度 | 有，实时 5 参数；`Beauty.metal` + Vision/Core ML | **缺** | OpenScreen 全仓（`src`/`electron`/`crates`）产品代码 `beauty` 0 命中 |
| **虚拟头像**：blendshape 驱动 GLB 渲染、朝向、遮挡修补 | 有，22 套 `.oilavatar`；`AvatarInpaint.metal`、`OverlayOrient.metal` | **缺** | OpenScreen `avatar` 0 命中；`public/mediapipe/` 下只有 selfie_segmentation 模型 |
| 摄像头自动避开点击位置 / 不说话自动隐藏 | 有（官网列） | 部分 / 未见 | OpenScreen grep 未发现对应实现（摄像头位置是手动/预设） |

### 2.3 剪辑基础

| 能力 | Oil Studio | OpenScreen | 备注 |
|---|---|---|---|
| 裁剪 / 分割 / 多片段 / 变速 / 裁剪画面 / 吸附 / 波形 | 有 | 对齐 | 多片段、每段变速、裁剪均支持 |
| 自动 + 手动缩放（深度/时长/缓动/跟随光标） | 有 | 对齐 | 自动缩放跟随光标、可精确定位 |
| 光标尺寸 / 平滑 / 点击特效 | 有 | 对齐 | 含录制后路径平滑 |
| 文本 / 箭头 / 图片批注、隐私模糊/马赛克 | 有 | 对齐 | `figure` / `blur` 等 region |
| 背景 / 壁纸 / 纯色 / 渐变 / 自定义图 | 未见宣传 | OS 更强 | `backgroundColor`、背景图 |
| 运动模糊 | 未见宣传 | OS 更强 | 合成器特效 |
| 3D 相机 / 3D 光标 | 未见宣传 | OS 更强 | `docs/3d-effects-v2.md`、`camera.rs` |
| 自定义 WGSL 特效（Off-Menu，Agent 可写） | 未见 | OS 更强 | `docs/shader-effects.md`；`shaderEffects` + `shaderEffectRanges`，`compose_frame` 单点接入 |

### 2.4 转写 / 字幕 / 口播工作流

| 能力 | Oil Studio | OpenScreen | 备注 |
|---|---|---|---|
| 本地离线转写 | 有（whisper.cpp） | 对齐 | `whisper-stt-server`；开发需 build:whisper-binaries |
| 可编辑转录、删词即剪 | 有（字幕列表即剪辑台，⌘⌫） | 对齐 | `caption-tools.ts`、`removeWords`、`TranscriptPane`、`aggregated-transcript.ts` |
| 字幕翻译 | 有 | 对齐 | `electron/ai-edition/caption-translate.ts` |
| 删字保留气口 / 停顿清理 / 导出接缝试听 WAV | 官网对比页标注 ✓ | 部分 | OpenScreen 有 `cut-breath.ts` 等静音/气口逻辑；完整度与试听回放待实测 |
| 口头禅分组清理（嗯/呃默认清，特定词保留） | 强项 | 部分 | OpenScreen 未见分组清理 UI；用转录 + Agent 工具可做，缺的是「一键确认」体验 |
| 章节进度条（章节导览条） | 有 | **缺** | OpenScreen `chapter` 0 命中（仅出现过一次性能文档误匹配） |
| AI 配音 + 文本对齐 / 逐词对时 | 有（内置 AI 配音、对齐） | 部分 | OpenScreen 已支持外部音频/录制配音轨（`voiceover` 轨、`voiceoverMix`、ducking、−16 LUFS 响度）与 `AddAudioLayerDialog`；未见内置 TTS 生成 + 逐词对齐 |
| 字幕样式/位置/高亮 | 有 | 待实测 | 两边均支持字幕渲染；风格选项对比待跑 |

### 2.5 AI / 自动化 / 工程面

| 能力 | Oil Studio | OpenScreen | 备注 |
|---|---|---|---|
| 内置对话式 AI 编辑 | 无（外接 Agent） | OS 更强 | `electron/ai-edition/deep-agent/service.ts`；BYOK：Claude / OpenAI / Gemini / Mistral / OpenRouter / MiniMax / OpenAI 兼容 |
| 开源 Agent 规则手册 | MIT skill，口播判断规则细 | 部分 | OpenScreen 有 7 个 skills + headless CLI；可直接加我们自己的「口播美颜/头像/章节」skill |
| Headless CLI | `oilstudio` JSON 子命令丰富 | 部分 | OpenScreen：`openscreen record / export / ... --json`（NDJSON）；字段级对比看 `docs/cli.md` → `website/docs/cli.md` |
| MCP Server | 未宣传 | OS 更强 | `electron/mcp/openscreen-mcp-server.ts`（v2.4+） |
| 提案 / 校验 / 回滚 | `verify_plan`、`projectFingerprint`、`--review`/自动应用、⌘Z | 对齐 | OpenScreen：Zod 校验 + 仅经 validated operations 改文档 + pre-turn checkpoint/undo + 工具循环 |
| 代码规模/维护风险 | 闭源黑盒 | 注意 | 上游几乎每日提交（9.6k stars、100+ 贡献者、104 open issues/PR）；fork 越深，rebase 越痛。优先做**可插拔的增量**（新建模块、可选字段、默认关闭） |

### 2.6 平台 / 体验 / 分发

| 能力 | Oil Studio | OpenScreen | 备注 |
|---|---|---|---|
| 多语言 | 中文优先 | OS 更强 | 18 语言，含 zh-CN / zh-TW |
| 启动速度 / 内存 / 编码耗时 | 原生 Swift 轻量 | 待实测 | Electron + 原生合成器；本机 Apple Silicon 实测回填 §6 |
| 中文口播开箱体验 | 打磨好（据官网） | 待实测 | 转写、标点、字幕断行、默认识别模型语言 |
| 许可与品牌 | 闭源 | 合规要点 | MIT：保留版权声明；换产品名/图标/`appId`/`productName`；不宣称官方关联 |
| 软件更新 | 自建 appcast + Sparkle（稳定） | 部分（依赖 GitHub） | 见 §2.7；国内网络下 OpenScreen 检查/下载更新经常失败 |

### 2.7 软件更新与分发

| 维度 | Oil Studio | OpenScreen v2.5.0 |
|---|---|---|
| 更新框架 | Sparkle（内嵌 `Sparkle.framework`，MIT，macOS 常用开源更新框架） | `electron-updater`（`electron/auto-updater.ts` 懒加载）+ 更新徽标（`background-update.ts`、`update-checker.ts`） |
| 更新源 | 自有域名：`Info.plist` 的 `SUFeedURL = https://download.oiloil.org/studio/appcast.xml`（XML appcast） | 硬编码 GitHub：`api.github.com/repos/getopenscreen/openscreen/releases/latest`（更新检查）+ GitHub Releases（安装包）；`electron-builder.json5` 的 `publish` 为 `{ provider: "github", owner: "getopenscreen", repo: "openscreen" }` |
| 安全校验 | `SUPublicEDKey` 公钥 + EdDSA 签名；`SUVerifyUpdateBeforeExtraction = true`（解压前验签），拒绝伪造源 | 依赖平台代码签名与 electron-builder 生成的 `latest-mac.yml` / `latest.yml` 元数据 |
| 默认行为 | `SUAllowsAutomaticUpdates = false`：手动检查，弹更新说明后由用户确认安装 | 启动 1 分钟后检查，之后每 6 小时；后台下载，用户点击按钮才重启安装（录制中、编辑器有未保存改动、未安装到「应用程序」文件夹时会阻止安装） |
| 国内可用性 | 不依赖 GitHub，体验稳定 | **经常失败**：国内网络访问 GitHub API / Releases 易超时或被墙；未登录调用 GitHub API 还有每小时 60 次限流 |

**我们后续要做的**（对外发布前，优先级 P2）：保留 `electron-updater`，把 `publish` 从 `github` 改用 `generic`（`url` 指向自有域名或对象存储），托管 `latest*.yml` 与安装包，国内可加 CDN/镜像；继续依赖现有代码签名与元数据校验。自用阶段可以先不处理，但要在换品牌/对外分发前完成，否则用户侧更新同样会失败。

---

## 3. 差距 → 代码落点 → 改动面

| 差距 | OpenScreen 现状与落点 | 改动面 | 粗估* | 优先级 |
|---|---|---|---|---|
| 美颜 5 参数 | 合成器无脸部分析；摄像头原片独立录制，`compose_frame` 内统一做背景/形状/构图；分割模型示例：`crates/compositor/src/segmentation.rs` + `compositor_macos.rs` 的 `pump_segmentation` / `set_webcam_mask`；TS↔Rust 场景契约镜像在 `src/native/sceneDescription.ts` ↔ `crates/compositor/src/scene.rs` | ① 契约：schema/settings/场景字段（可新增 `cameraBeauty`，默认关闭、additive 不加 schemaVersion）② 人脸关键点（ONNX Runtime 复用，按 crop 推理 + 时域平滑）③ 美颜 GPU pass：磨皮 / 提亮 / 肤色 / 清晰度 / 瘦脸位移场 ④ UI（摄像头设置区滑杆 + 预设）⑤ 预览/导出一致性测试与性能门禁 | macOS-only 可用：约 7–12 人日；三平台齐全：再 +2–4 周 | P0 |
| 虚拟头像 | 同上；OpenScreen 无人脸 blendshape 模型与 3D 资产；Electron 壳自带 Chromium；`plugin/` 可放资产/预设 | ① blendshape/关键点推理 ② 3D 头像渲染与每帧驱动（头部姿态、眨眼、口型）③ 合成器叠加 + 遮挡处理 ④ 资产管线（自制/授权 GLB 包；**不要**复用 Oil 的 proprietary `.oilavatar`）⑤ 头像大小/位置设置、UI 预览 | macOS-first 可用（1 个包）：约 2–4 周；含头发遮挡/多平台/多包：数月 | P0（跟美颜共用管线） |
| 章节进度条 | `chapter` 0 命中 | 纯 TS 为主：schema 区间 + 时间线/属性 UI + 渲染（原生合成器叠层或字幕式图形）+ 导出 + i18n + AI 工具 | 3–5 人日 | P1 |
| 口头禅分组清理 | 转录词级数据齐全、`removeWords` 已有；缺分组清理 UI 与规则预设 | TS 面板 + 规则（嗯/呃/那个…可勾选保留）+ 一键应用（走现有删词操作，保气口逻辑复用 `cut-breath`） | 3–5 人日 | P1 |
| AI 配音 + 对齐 | 已有 `voiceover` 轨、混音 ducking、−16 LUFS；无内置 TTS 与逐词对时 | 供应商接入（BYOK/本地 TTS）+ 生成音频入轨 + 用词级时间戳对齐/微调变速 + 试听回放 | 1–2 周（最小可用） | P2 |
| 摄像头自动避让点击 / 不说话隐藏 | 未见实现 | 读取现有光标/音频能量/词级活动，驱动摄像头位置/可见性（后期合成参数，不改进录制） | 3–6 人日 | P2 |
| 换品牌 + 中文默认 + 打包分发 | `electron-builder.json5`：`appId com.etiennelescot.openscreen`、`productName Openscreen`；图标 `icons/`、`build/` | 品牌名/图标/网站文案/i18n 默认值、签名公证、自动更新源 | 2–4 人日（不含证书采购） | P2（对外前必做） |
| 自有更新源（替换 GitHub 更新） | `electron-builder.json5` `publish: github`；`electron/update-checker.ts` 硬编码 GitHub API；`electron/auto-updater.ts` + `background-update.ts` 负责检查/下载/安装 | `publish` 改 `generic` + 自有域名/对象存储托管 `latest*.yml` 与安装包（可加 CDN），检查更新接口/文案同步；保留现有签名校验与安装时机限制 | 2–4 人日（不含服务器/CDN 采购）+ 持续带宽成本 | P2（对外前；国内用户更新必踩） |

\* 粗估为单人熟手、已有测试基础设施下的量级，误差可达 ±50%；等 §6 本机跑完、M0 冻结契约后再校准。

---

## 4. 美颜 + 虚拟头像：最短路径方案（Phase 1）

### 4.1 为什么可以快

1. **摄像头是独立来源**：摄像头文件单独录制（屏幕轨与 `webcamPath` 分开，`cameraTrackSchema` 只管源文件元数据），合成器在 `compose_frame` 里决定怎么画（背景抠像、形状、构图都在这层）。美颜/头像只要作为摄像头图像的**预处理/合成阶段**接入，编辑器预览与导出一致生效，无需分别改录制、预览、导出三条链路。
2. **已有可复制的先例**：背景分割就是「ONNX Runtime（CPU EP，2 线程，256x144 输入，不随输入分辨率变慢）+ 合成器消费 mask」的现成模式，`segmentation.rs` 注释里连线程数怎么选都有实测记录。人脸关键点/blendshape 推理可以照这个模式挂，且 ONNX Runtime 的拉取脚本 `fetch:onnxruntime` 已在构建链里。
3. **已有 WGSL 单源翻译**：`shader_fx.rs` 用 naga 把 WGSL 转 MSL（`to_msl`）/HLSL（`to_hlsl`；注意注释写明固定 naga 24 并锁定 FXC 规则），说明滤镜 pass 可以写一份、再生成平台着色器，减少三套 GPU 语言重复实现。
4. **算法是公开成熟技术**，Oil 也只是用：MediaPipe 人脸关键点/Blendshapes（Apache-2.0，模型可自取/转换）、B 样条网格位移瘦脸（112 对控制点）、YCbCr 保边磨皮、Lab 空间提亮/暖调（阴影保护 + 高光 rolloff）、眼唇保护锐化、GLB 头像 + blendshape 驱动。**实现用我们自己的代码与资产**，不复制 Oil 的二进制、shader 源码或 proprietary 头像包。

### 4.2 建议架构（macOS 先跑通，再横向铺）

- **契约（TS + Rust 镜像）**
  - 摄像头设置区新增 `cameraBeauty`：`{ enabled, smoothing, brighten, warmth, slimming, clarity }`，范围/默认对齐 Oil 的直觉（磨皮 35、提亮 20、暖度 0、瘦脸 0、清晰度 0），全部 additive、缺省为关闭，旧文档零回归。
  - 场景字段经 `src/native/sceneDescription.ts` 序列化，`crates/compositor/src/scene.rs` 反序列化；同步更新 `electron/native/compositor-view/addon.d.ts` 与镜像测试。
  - 头像：`cameraAvatar: { enabled, packId, size }`（大小 1–2.4、默认 1.58 只是参考，我们可自定默认）。
- **分析层（每帧一次）**
  - 在 Rust 合成器里沿用分割的后台推理方式：取摄像头帧的缩放 crop → 人脸检测 + 关键点/blendshape 模型（ONNX Runtime）→ 输出关键点、头部姿态、52 维表情系数，带轻量时域平滑。
  - 输入分辨率优先小（画面小窗场景 128/192 级就够），并对齐整数帧时间戳，导出时确定性可复现（关闭「随机/非确定」路径，类似 `set_segmentation_deterministic`）。
  - 若发现 Rust 侧 ORT 推理拖慢预览，macOS 可换成 Swift helper + Core ML 的旁路；但先以单一路径（ONNX）验证可行与耗时，避免两套分析代码。
- **美颜层（GPU pass，产出处理后的摄像头 RGBA 纹理）**
  - 瘦脸：关键点 → 控制点 → 位移场；在采样摄像头纹理时做反向重采样（不要改几何，避免边界撕裂）。
  - 磨皮：保边平滑（细节层 + 低频层分离，皮肤 mask 内混合；比全屏双边便宜且观感稳）。
  - 提亮/肤色：Lab 或近似线性空间亮度和色温增益，按肤色 mask 权重、阴影与高光保护。
  - 清晰度：眼/唇保护区域内对高频细节加权。
  - 默认顺序：先几何位移 → 再色调/磨皮 → 最后清晰度锐化；合成器原摄像头消费路径不变，只把输入纹理替换成美颜结果（或叠加头像层）。
- **头像层**
  - 参考 Oil 的做法：52 维 blendshape + 关键点/姿态驱动 GLB 头部；SceneKit（macOS）离屏渲染 RGBA 帧，按人脸位置/大小/朝向贴回画面。
  - **推荐落地顺序**：mac 先用 Swift/SceneKit helper（最短时间看到「油腻感」是否被解决）；跨平台时再评估用 Electron 离屏 WebGL/three.js 渲染同一资产与权重，避免为三套原生 3D 引擎各写一遍。
  - 遮挡（手、头发、眼镜）v1 用近似的脸/头发 mask 混合即可；追求 Oil 级头发遮挡 inpainting 属于 v2，不要把 Phase 1 拖进去。
- **UI**
  - 摄像头设置面板新增「美颜」开关 + 5 滑杆（中文优先，可带预设：自然/提气色/上镜）；头像开关 + 包选择 + 大小。
  - 编辑器预览直接走合成器，所见即所得。录制前浮动窗口 `FloatingCameraPreview` 的实时效果可先用简单预览或二期再接，**不阻塞主链路**。
- **不改的东西**：不碰录制层编码格式；不新增 `.openscreen` schemaVersion；不要求云端；默认关闭，旧项目打开零变化。

### 4.3 里程碑与验收

| 阶段 | 内容 | 预计 | 验收 |
|---|---|---|---|
| M0 | 冻结契约与默认值；测本机基线（空载预览 fps、导出 1080p 耗时、内存）；拉取 MediaPipe Face Landmarker/Blendshapes 并转 ONNX 的 spike | 0.5–1 人日 | 契约字段评审通过；基线数据写入本文件附录 |
| M1 | 分析层接入（检测 + 关键点/blendshape + 平滑）与调试叠加（画点/框）；测 CPU/GPU 开销 | 2–4 人日 | 口播实拍片段上跟踪稳定，无明显逐帧抖动/跳脸；每帧额外耗时记录在案（目标 ≤ +1–2 ms @1080p，Apple Silicon） |
| M2 | 美颜 GPU pass + 设置 UI + 预览/导出生效；加基础测试（契约往返、开关关闭零差异、默认值、截图/数值回归） | 3–5 人日 | 滑杆实时生效；导出帧与预览同配置差异在容差内；关闭时输出与基线一致；磨皮不糊眼唇、瘦脸不拉背景 |
| M3 | 打磨：预设、i18n（zh/en 起步）、性能保护、文档 | 1–2 人日 | 端到端录一段 2 分钟口播并导出不发烫掉帧；交付给用户自测 |
| M4 | 头像 spike：1 个自制/授权占位 GLB + blendshape 驱动 + 离屏渲染接回合成器 | 2–4 人日 | 头像跟随头部姿态与口型/眨眼，位置/大小正确 |
| M5 | 头像 UI、包管理、资产替换、导出确定性；评估跨平台渲染路径 | 1–2 周 | 切换包实时生效、导出与预览一致；1 个可发布的原创头像包 |

> 总预期：**macOS 上美颜从开工到可体验约 1.5–2 周；加一个原创头像包约 3–5 周**。这是由体验驱动的验证版，不含三平台铺开、头发遮挡 inpainting、商店签名分发。

### 4.4 待你拍板的点（跑完 §6 后再定不迟）

1. Phase 1 是否接受 **macOS 先行**（三平台后补）？
2. 美颜默认风格偏「自然」还是「上镜明显」？是否需要一键预设而非只给滑杆？
3. 头像资产：自研/约稿原创 GLB，还是采购可商用授权？第一个形象做什么？
4. 是否保留 Oil 那套来路/命名不完全合适的「瘦脸滑杆 0–100」语义，还是我们重新定范围与默认值（观感更可控）？

---

## 5. 本地运行指南（macOS）

### 5.1 环境现状（2026-12-17 实测）

| 检查项 | 现状 | 结论 |
|---|---|---|
| Xcode | 27.3，`/Applications/Xcode.app/Contents/Developer` | 满足（贡献文档要求 Full Xcode） |
| Rust | rustup `cargo 1.98.1` 位于 `~/.cargo/bin/cargo` | 满足（构建脚本找的就是这里，不是 Homebrew 路径） |
| Node / npm | PATH 为 mise 的 v24.20.0 / npm 11.19.0；mise 已装 18.18.2、18.20.8、20.20.2、24.20.0；`.nvmrc` 要求 22.22.1；无 nvm | **不满足**：贡献文档要求 Node 22.22.1 + npm 10.9.4；需先装 Node 22.22.1 |
| 磁盘 | 452 GB 可用 | 充足 |
| 仓库依赖/原生产物 | 无 `node_modules`、无 `dist*`、无 `crates/thirdparty/` 构建结果 | 需从零构建 |
| 已装 App | `/Applications/Openscreen.app` 2.5.0（337MB），带 Edge 下载的 quarantine 属性 | 可直接启动体验；首次需放行 |
| `/Applications/Oil Studio.app` | 存在 | 对照用 |

### 5.2 路线 A：先跑已装好的 2.5.0 体验（0 构建）

```bash
open -a Openscreen
```

首次启动：按提示授予 **屏幕录制** 与 **辅助功能** 权限；若被 Gatekeeper 拦，Finder 里右键「打开」或到「系统设置 → 隐私与安全性」放行。这条路线适合先把 §6 的体验清单跑一遍，但标签不对应当前源码，后续自研要看路线 B。

### 5.3 路线 B：从源码跑 `npm run dev`

按仓库 `CONTRIBUTING.md` 的 macOS 首次设置（**在项目根目录执行**）：

```bash
# 1) 准备 Node 22.22.1（npm 随 Node 自带；不要用 pnpm/bun 替代 npm）
mise install node@22.22.1
mise exec node@22.22.1 -- bash   # 之后命令都在这个子 shell 里跑，node -v / npm -v 确认 22.22.1 / 10.9.x

# 2) 安装 JS 依赖与原生二进制（各一次，顺序别换）
npm install
npm run build:native:mac             # Swift SCK 录制/光标 helper
npm run fetch:ffmpeg:mac             # 源码编译 LGPL FFmpeg 8.1.2 到 crates/thirdparty/（约 5 分钟）
npm run build:native:compositor:mac  # Rust 合成器 addon compositor_view.node（链接上面的 ffmpeg）
npm run fetch:onnxruntime            # 摄像头背景抠像/模糊/自定义背景必需；我们的美颜也要用
npm run build:whisper-binaries       # 转录/字幕需要（不测字幕可先跳过，首次 CMake 构建较慢）

# 3) 启动开发模式（Vite + Electron 插件）
npm run dev
```

**注意点**

- `npm run dev` 会构建并启动 Electron 主进程/预加载；只调 Web UI 时设 `NO_ELECTRON=1 npm run dev`。
- 改了 `electron/native/screencapturekit/` 或 `electron/native/whisper-stt/` 的 Swift 代码 → 重跑 `npm run build:native:mac`；改了 `crates/` → 重跑 `npm run build:native:compositor:mac`。二进制**不会**自动跟着变，也不报警。
- 缺 `fetch:ffmpeg:mac` 的产物时合成器 addon 无法构建；别用 Homebrew 的 ffmpeg（GPL，不能链接进 MIT 应用）。
- 缺 `build:whisper-binaries` 时转录会报开发者错误；缺 `fetch:onnxruntime` 时摄像头背景相关模式自动关闭，其余功能可用。
- 不要用 `npm run build` 当打包命令（Windows 打包应用 `npm run build:win`；mac 用 `build:mac`，会更慢）。本阶段开发只需要 `dev`。
- `fetch:ffmpeg:mac` 是本地 C/C++ 编译，需要 Xcode 命令行工具可用（已满足）。

### 5.4 关于「装东西」的边界

到目前为止我只做了只读检查与写本文件，**没有**执行任何安装/构建/启动。路线 B 会装 Node 22.22.1、`node_modules`、下载 ONNX Runtime/模型并本地编译 FFmpeg/合成器（预计几十分钟，占数 GB 磁盘）。你回一句「按 B 跑」我就开始并汇报每一步结果；也可以先走路线 A 体验，再决定。

---

## 6. 体验验证清单（跑起来后逐项回填）

**记录模板（每个任务 1 条）**

| 字段 | 填法 |
|---|---|
| 任务 | 如 B2 录 60 秒带摄像头口播 |
| Oil Studio 观察 | 实际发生了什么 + 耗时 |
| OpenScreen 观察 | 实际发生了什么 + 耗时 |
| 痛点评分 | 1–5（5＝让我想放弃/换工具） |
| 是「差功能」还是「差打磨」 | 差功能＝没有入口；差打磨＝有但难用/慢/不美 |
| 证据 | 截图/录屏/日志路径（可略） |

**清单**

| # | 场景 | 观察重点 |
|---|---|---|
| A1 | 启动与授权 | 首次启动到能录之间几步、权限引导是否清楚、安装包体积/占用 |
| A2 | 界面第一印象 | 中文文案、主操作是否一眼可见、默认布局是否一屏能干活 |
| B1 | 录 60 秒屏幕 + 麦克风 | 选区/倒计时/录制条是否顺手；停止后进入编辑要等多久 |
| B2 | 录 60 秒口播 + 摄像头（小窗 / 并排 / 全屏切换） | 布局操作步数；切换是否平滑；推近时小窗是否避让；拍照对比 Oil 的美颜/头像手感 |
| B3 | 摄像头设置探索 | 背景虚化/抠像/自定义背景、形状、构图；缺美颜时的实际感受有多强（决定 P0 是否够） |
| C1 | 自动缩放 + 光标 | 缩放是否跟得准；光标平滑/点击特效观感；修一个缩放要几步 |
| C2 | 剪一刀、变速、裁画面、加背景/批注 | 时间线吸附、波形、预览流畅度；撤销/重做可靠性 |
| D1 | 自动转写中文口播，删词即剪 | 识别准不准（数字/英文/术语）、标点、断句；删词后接缝是否自然、能否试听；⌘⌫ 是否顺手 |
| D2 | 字幕翻译 / 导出字幕文件 | 翻译质量、字幕样式、长句换行、时间轴偏移 |
| D3 | 口头禅/静音/停顿清理 | 有没有一键分组清理；清完有没有保留气口；能否只清「嗯/呃」保留「那个」 |
| E1 | 导出一段 1–2 分钟成片 | 导出耗时、体积、画质、声音同步；导出期间机器是否卡/烫 |
| E2 | 内置 AI 聊天改片（需 BYOK key） | 对「删掉所有口头禅」「加章节」「把这段调亮」这类口播指令的理解；确认/撤销是否安心 |
| E3 | 本地 CLI 或 `openscreen` skills / MCP | 装 skill、看文档、跑一个真实小任务的摩擦；能不能复刻 Oil Playbook 的自动化 |
| F1 | 资源与长稳 | 空闲/录制/导出时内存与 CPU、预览掉帧、30 分钟连续使用是否发烫 |
| F2 | 缺口的真实痛感排序 | 跑完后把 §2 的「缺/部分」项按「多想要」排序，决定 Phase 1 之后做章节/配音/清理哪一项 |

---

## 7. 风险、合规与待办

- **许可**：OpenScreen 为 MIT。分发衍生版须保留原版权与许可声明；名称 `OpenScreen` / logo 不在许可范围内，对外前必须换品牌（`electron-builder.json5` 的 `appId` / `productName`、`icons/`、文案、网站链接）。不做任何「OpenScreen 官方/关联」暗示。
- **Oil Studio 边界**：闭源商业软件。借鉴的是功能语义与公开可见的算法思路；**不**拷贝其二进制、反编译代码、`Beauty.metal`/`AvatarInpaint.metal` 源码、proprietary `.oilavatar` 资产或其 logo/名称。MediaPipe 等 Apache-2.0 组件按其条款使用（保留 NOTICE/许可文本，模型随仓库/安装包附许可）。
- **上游节奏**：上游几乎每日提交、偶尔重构内部路径。所有自研改动尽量收敛在：新增字段（默认关闭）+ 新模块 + 新 shader 文件；少改大文件内的既有逻辑，降低 rebase 成本。
- **性能与一致性**：从 M0 起把「每帧额外耗时」「导出 vs 预览差异」纳入验收，避免 Phase 1 做完才发现预览卡。
- **下一步待办**：① 你确认后执行 §5.3 路线 B（或先 A）→ ② 跑 §6 回填 → ③ 拍板 §4.4 四个问题 → ④ 冻结 M0 契约并开工。

---

## 附录：证据索引与口径

**Oil Studio 0.3.78（本机 `/Applications/Oil Studio.app/Contents` 拆包 + 官网 + 对比页）**

- 主二进制 43.4MB（`OilStudioApp` 相关）；`Resources/Models/FaceLandmarks.mlmodelc`（1434 维关键点+presence+tongue_out，2.43MB）、`FaceBlendshapes.mlmodelc`（52 维，1.81MB）；`Resources/Shaders/Beauty.metal`（241 行：`beautySlimField` / `beautyResample` / `beautyFilter`，B 样条网格 `BEAUTY_SLIM_GRID_PAIRS=112`，YCbCr 磨皮 + Lab 提亮暖度 + 眼唇保护锐化）；Swift 符号 `BeautyAnalysisPlan`、`BeautyLandmarkDetector`、`BeautyFaceTrack`、`BeautySlimmingBSpline`、`BeautyGPU`、`NativeBeauty`；`.oilavatar`（`avatar.json` formatVersion 2：id/name/headDiameter/model/preview；`raccoon_head.glb` 等 22 套）。
- 设置 schema 的 `beauty`（smoothing 0–100 默认 35、brighten 默认 20、warmth −50..50 默认 0、slimming 0–100 默认 0、clarity 0–100 默认 0）与 `avatar`（enabled/packID/size 1..2.4 默认 1.58）。
- 本机 Whisper 模型：`ggml-large-v3-turbo-q5_0.bin`，574,041,195 字节；FFmpeg 风格组件含 SVT-AV1 v3.1.2；唯一内嵌第三方 framework：Sparkle。
- 软件更新（`/Applications/Oil Studio.app/Contents/Info.plist` + `Contents/Frameworks/Sparkle.framework`）：`SUFeedURL = https://download.oiloil.org/studio/appcast.xml`、`SUPublicEDKey`、`SUVerifyUpdateBeforeExtraction = true`、`SUAllowsAutomaticUpdates = false`、`SUAutomaticallyUpdate = false`；二进制含 `SUAppcastItem` / `SPUUpdater` 等 Sparkle 符号。
- 开源配合件：`oil-oil/oil-studio-skill`（MIT；`references/` 与 `scripts/record_playbook.py`、`batch_record.py`、`audit_project.py`、`verify_plan.py`、`dump_transcript.py`、`check_filler_coverage.py`）；CLI `oilstudio`（`context`、`dump_transcript`、`verify_plan`、`plan submit/status --wait`、`storyboard`、`frame --text`、`export`、`record`…）。
- 官网对比页 `/compare/oil-studio-vs-openscreen/` 与首页功能列表（用于「官网标注 ✓」的条目）。

**OpenScreen v2.5.0（`/Users/bluer/Documents/_terminal/openscreen`，`main` @ `211cfab73`）**

- 摄像头与场景：`src/lib/ai-edition/schema/index.ts`（`cameraTrackSchema` 142–171 行、`assetSchema` 摄像头/音频/转写字段）、`src/lib/ai-edition/timeline/camera.ts`、`src/native/sceneDescription.ts`（`webcamSize/webcamShape/webcamMirror/webcamPosition/webcamReactiveZoom/webcamAnchor/webcamCrop/webcamRect`、`cameraFullscreenRegions`）、`electron/native/compositor-view/addon.d.ts`（`webcamPath`、`canSegment`、`webcamMask` 同源契约）。
- 原生合成器：`crates/compositor/src/compositor_macos.rs`（`draw_webcam_bg` 1869 行起、`capture_webcam_rgb` 2499、`set_webcam_mask` 2613、`pump_segmentation` 2662、`enable_segmentation` 2763、`compose_frame` 2984）、`crates/compositor/src/segmentation.rs`（256x144、`INTRA_OP_THREADS = 2`、CPU EP 理由）、`crates/compositor/src/shader_fx.rs`（`to_msl` 795、`to_hlsl` 756、`compile_metal` 859）、`crates/compositor/src/shaders.metal`（4314 行，含 `blur_webcam_bg` 与 3572 行附近的 webcam 分割 mask 注释）、`crates/compositor/src/camera.rs`（3D 相机）、`crates/compositor/src/scene.rs`、`crates/compositor/src/shader_fx.rs` 等；`crates/compositor-view-napi/src/lib.rs`。
- 文档：`technical-documentation/architecture/`、`technical-documentation/engineering/`、`docs/shader-effects.md`、`docs/3d-effects-v2.md`、`CONTRIBUTING.md`（首次设置与二进制表）、`AGENTS.md`。
- 产品代码关键词检索（2026-12-17，`src`/`electron`/`crates`，排除测试）：`beauty` 0 命中；`avatar` 0 命中；`chapter` 0 命中；`teleprompter` 命中的是 `NotesWindow` 系提词器；`webcamReactiveZoom` 在 `RightPanes.tsx:2936` 有 UI 开关；`cameraFullscreenRegions` 在 `NewEditorShell.tsx:1426/1836` 接入时间线。
- AI/自动化：`electron/ai-edition/deep-agent/service.ts`、`agent-tools.ts`、`caption-tools.ts`、`caption-translate.ts`、`chat-service.ts`、`electron/mcp/openscreen-mcp-server.ts`、`plugin/skills/openscreen-{capture,demo,deliver,effects,motion,review,sound}/SKILL.md`、README 的 CLI 与 Skills 段落。
- 打包品牌：`electron-builder.json5`（`appId: com.etiennelescot.openscreen`、`productName: Openscreen`、`artifactName: ${productName}-Mac-${arch}-${version}-Installer.${ext}`），`icons/`、`build/`。
- 软件更新：`electron-builder.json5` `publish` 为 `{ provider: "github", owner: "getopenscreen", repo: "openscreen" }`；`electron/update-checker.ts:1-2` 硬编码 `LATEST_RELEASE_API`/`RELEASES_API`；`electron/auto-updater.ts:47-50` 懒加载 `electron-updater`，`autoDownload=false`、`autoInstallOnAppQuit=false`；`electron/background-update.ts`（启动 1 分钟后检查、每 6 小时、后台下载、用户点击才安装）；`electron/install-channel.ts` 的 `ownsItsUpdates` 限定可自更新的安装渠道（NSIS、macOS `.app`、AppImage、deb/rpm/pacman），Store/Flathub/Snap/Nix 由平台更新。
- 环境：`which node/npm/cargo`、`mise ls node`、`.nvmrc`（22.22.1）、`xcodebuild -version`、`df -h`、`ls /Applications`、`xattr -l /Applications/Openscreen.app`、仓库内无 `node_modules` 与构建产物。

**口径与不确定项**

- Oil Studio 侧来自闭源二进制的静态拆包与官网自述；Swift 符号名/流程为推断，未逐个动态验证；「官网列」表示官网宣称而非本机验证。
- OpenScreen「缺 / 未见」指在本仓库当前快照的产品代码与文档中检索无命中，不等于上游绝无相似实验分支；本机体验（§6）以实际 App 版本为准，可能与工作副本存在小版本差异。
- 人日估算未含需求返工、资产制作与外部审批；跑完 M0 基线后校准。
