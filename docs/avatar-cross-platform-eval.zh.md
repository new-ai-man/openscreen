# RM-005：Linux / Windows 虚拟形象与面部跟踪可行性评估

> **状态更新（2026-12-28）**：RM-005 已标记 `dropped`（不做）。本机录制改用 MacBook 原生摄像头（macOS AVFoundation / Center Stage，`cf7c8ee6b`），人像质量不再迭代；Windows/Linux 美颜与虚拟形象后端不再排期。本文仅作为历史评估保留，不再作为待办或现行方案依据。
>
> 原状态：技术评估（2026-12-19，基于当前工作树，RM-005 前三轮已落地 commit `f5c6f462b`）。
> 本文只做代码调查与方案比较，**未修改生产代码、未下载模型、未在 Linux / Windows 实机验收**。文中提到的模型体积与许可均需引入前按官方来源核验。

## 1. 结论

1. **虚拟形象的渲染本身可以跨平台复用，缺的是原生合成器接入。** `crates/compositor/src/avatar_glb.rs` 已经是纯 CPU、跨平台编译的 GLB 解析与软件光栅化器（固定输出 384×384 RGBA，`lib.rs` 无条件导出），目前只有 macOS Metal 合成器在用它。Linux WGSL / Windows HLSL 合成器没有 avatar 字段、贴图上传与绘制分支，因此编辑器预览和导出里的 `webcam_avatar` 在非 macOS 平台不生效。
2. **预览与“录制成品流”路径已经有跨平台 avatar 渲染。** 渲染进程 `src/lib/cameraEffectsProcessor.ts` 的 Canvas2D 输出使用 `drawAvatarFigure`（GLB 走 `avatarGlbPreview.ts` 的 CPU 光栅器，程序化形象走 Canvas2D）。无面部跟踪结果时，`avatarPoseFromFace` 会退回 `avatarPoseAt(timeMs)` 的待机姿态（周期性眨眼），所以 Linux / Windows 上能看到并录进一个**静态待机**虚拟形象，但不能把它当作真实面部跟踪。
3. **真正的缺口是 Linux / Windows 的 face_tracking。** `detect_face_frame` 在非 macOS 上直接返回空（`vision_face_from_rgba` 非 macOS 返回 `None`），渲染进程收到的永远是 `null`，只能走待机姿态。macOS 的 71 个 float 协议依赖 Apple Vision 的五官框、轮廓和姿态角；现有的 `selfie_segmentation` ONNX 只输出 256×144 人像掩码，**无法**提供眼睛、嘴、头部姿态，不能拿来冒充跟踪。
4. **补齐真实跟踪需要新增人脸关键点模型**（或各平台分别实现完全不同的检测器）。ONNX Runtime 的跨平台依赖、模型资源解析和 `ort` 加载保护已经存在，可沿用；但需要新增权重文件（体积、许可、转换脚本、预处理/后处理都要评估和验证），属于需要单独评审的变更，本次未引入。
5. **建议先做“无模型的安全回退”，再评估模型。**
   - 近期：Linux / Windows 原生合成器先复用 `avatar_glb` 实现**静态/待机姿态**的 avatar 渲染，能力契约保持 `face_tracking: false`，不宣称真实跟踪；是否顺便用音频驱动嘴型应作为显式的可选功能，不能伪装成面部跟踪。
   - 中期：选一个许可清晰、可转 ONNX 的人脸关键点模型，映射到现有 Vec71 / `OsFaceState` 协议，验证延迟与质量后，再打开 `face_tracking` 并考虑恢复 raw camera + look snapshot 的非破坏性录制。
   - 不建议：用自拍分割掩码或简单启发式冒充 face_tracking；也不建议 Windows 用 WinRT 单独写一套、Linux 再写一套的碎片化方案。

## 2. 现状矩阵（按代码阅读，未实机验证 Linux / Windows）

| 层 / 能力 | macOS | Linux | Windows |
|---|---|---|---|
| 预览美颜、背景 | WebGL2（`cameraEffectsProcessor.ts`） | 同左，可用 | 同左，可用 |
| 预览 avatar | Canvas2D / CPU GLB（`avatarPreview.ts`、`avatarGlbPreview.ts`） | **已有**，无跟踪时为待机姿态 | **已有**，无跟踪时为待机姿态 |
| 预览 face tracking | `detectFace` → Vision → Vec71 | `null` | `null` |
| 录制输入 | raw camera + look snapshot（`useScreenRecorder.ts:255-280`） | 处理后的预览流（效果烘焙进视频），因为 `supportsNativeCameraLook` 需三项全 true | 同左（烘焙） |
| 原生合成器美颜 | Metal | WGSL（已接，naga 编译校验；未实机） | HLSL（已接，能力仍 false，未实机/FXC 验证） |
| 原生合成器 avatar | Metal + `avatar_glb` 上传纹理 | **缺失** | **缺失** |
| 原生 face tracking | Vision `OsFaceState` | **缺失** | **缺失** |
| `camera_effects::support()` | beauty/avatar/face_tracking 全 true | beauty true，其余 false | 全 false |

能力契约在 `crates/compositor/src/camera_effects.rs:14-64`，前端镜像在 `src/lib/cameraEffectsSupport.ts:7-23`；`supportsNativeCameraLook` 要求 `beauty && avatar && faceTracking`，所以即使先把 avatar 渲染接上、face_tracking 仍为 false，录制仍会保持当前“烘焙预览流”的安全回退，不会破坏现有行为。

## 3. 缺口细看

### 3.1 预览 / 录制路径其实已经能渲染 avatar

- `cameraEffectsProcessor.ts` 的 `analyze()` 每 60ms 把摄像头画面缩到 256×144：美颜或 avatar 开启时调用 `detectCameraFace(rgba)`；背景模式开启且非 avatar 时调用 `segmentCameraFrame(rgba)`。
- `draw()` 在 `look.avatarEnabled` 时清空输出画布，先画背景/壁纸，再调用 `drawAvatarFigure(..., { packId, model: avatarModel, size, pose: avatarPoseFromFace(faceData, performance.now()) })`。GLB 包由 `avatarGlbPreview.ts` 解码纹理后逐帧 CPU 光栅化；程序化包由 `drawProceduralAvatar` 用 Canvas2D 绘制。
- `avatarPoseFromFace`（`cameraEffectsProcessor.ts:76-95`）在无有效 face 数据时返回 `avatarPoseAt(timeMs)`（`avatarPreview.ts:47-51`）：yaw/pitch/roll 为 0，嘴闭合，带周期性眨眼和固定微笑。
- `detectCameraFace`（`src/native/compositorViewClient.ts:133-149`）经 IPC `detectFace` 调 NAPI `detect_face_frame`；NAPI 在非 macOS 得到空 Buffer 后返回 `null`。因此 Linux / Windows 预览不是“没有 avatar”，而是“有 avatar、只有待机姿态、没有真实跟踪”。
- 录制侧 `pickWebcamTake` 因为 `support.avatar/faceTracking` 为 false，选择 `preview` 流并把效果烘焙进去。这解释了为什么当前 Linux / Windows 录出来能看到美颜和待机 avatar，但编辑器里无法非破坏性调整 avatar / 背景。

### 3.2 原生合成器 avatar 缺口（渲染复用成本低）

- `avatar_glb.rs` 提供 `AvatarModel::load(path)` 与 `render_rgba(&AvatarRenderPose, width, height)`，固定 `AVATAR_TEX_SIZE = 384`；不依赖 Metal，当前已在所有目标编译（`crates/compositor/src/lib.rs:33`）。
- macOS 侧 `compositor_macos.rs:1908-1972` 的 `prepare_avatar_texture`：按路径 + mtime 缓存模型，CPU 渲染 RGBA，再用 `replace_region` 上传到共享/托管模式的 Metal 纹理；缺模型时退回程序化图。
- Linux / Windows 的 `LayerCB` 没有 avatar 字段，WGSL / HLSL 也没有 avatar 绘制分支；两端只在 webcam 绘制处调用了 `camera_beauty::apply_beauty_layer_fallback`。需要补的是：
  1. 在 Linux / Windows 合成帧路径维护每帧/每姿态的 384×384 RGBA 纹理（CPU 渲染 + GPU 上传）；
  2. 在 WGSL 与 HLSL 中增加带 alpha 的贴图四边形/合成通道，位置、大小、镜像与 mac Metal 保持一致；
  3. 明确无 tracker 时的姿态来源（全零 vs 待机眨眼）并与预览/导出的视觉统一；
  4. 能力探测：`avatar` 表示“原生渲染器存在”，`face_tracking` 单独表示真实跟踪。Linux 可先用 naga 校验 WGSL；**Windows HLSL 必须经 FXC/真实 D3D11 编译与实机验证后才能打开能力**。
- 风险/成本：每帧 384² CPU 光栅化 + 纹理上传是否满足 30fps 尚未在本机基准测量；若姿态不变可缓存渲染结果，仅重传变化帧。无新增依赖，无新模型。

### 3.3 人脸 / 五官跟踪缺口（协议与模型）

- macOS 协议：
  - 渲染进程预览用 `detectFace` 的 Vec71：`[0..4)` face 框、`[4..8)` 左眼、`[8..12)` 右眼、`[12..16)` 嘴、索引 16 为轮廓点数、`[17..65)` 最多 24 个轮廓点、`65..71` 依次为 roll / yaw / pitch / blink / mouth_open / smile（均按原始画面左上角 uv 约定）。
  - 原生合成器用 `OsFaceState`（`face_tracker_macos.mm`）：框、双眼/嘴、24 点轮廓、姿态角、眼闭合、张嘴、微笑；`AvatarTracker`（`compositor_macos.rs:483-640`）做 20 帧左右保持、EMA 平滑（k=0.5）、限幅与几何死区，再加无脸时的默认 slim 网格。两处阈值略有差异（例如角度限幅预览 ±0.85/±0.6，原生 ±0.8/±0.6），跨平台补齐前最好统一。
  - macOS Vision 通过 `VNDetectFaceLandmarksRequest` 取最大人脸，从 landmark 几何算眼开合、嘴高宽比、嘴宽/脸宽；这部分语义需要在非 Vision 后端重新实现并校准。
- 现有资源只有 MediaPipe Selfie Segmentation 的 446.7KB ONNX（Apache-2.0，由仓库自带 `.tflite` 转换；见 `public/mediapipe/selfie_segmentation/README.md`），输入 144×256 RGB、输出人像 mask。它只能服务背景分割，**没有**五官关键点、头姿或嘴/眼开合信号，不能替代 face_tracking。
- `ort`（`api-27`）与 ONNX Runtime 下载/校验脚本已经接入 `build:mac/win/linux`，并有 `runtime_available()` 防崩溃保护（见 `technical-documentation/engineering/webcam-segmentation.md`），所以**推理运行时不是新依赖**；缺的是人脸检测/关键点模型及其前后处理。

## 4. 可选方案对比

| 方案 | 需要新增什么 | 能提供什么 | 风险 / 判断 |
|---|---|---|---|
| A. 无模型回退：静态 / 待机姿态 | 无新模型；原生合成器接 avatar_glb + GPU 贴图 | 预览已有待机 avatar；原生渲染可做到 Linux / Windows 静态 avatar | 最安全、可立即做；必须保持 `face_tracking:false`，UI/能力探测不得显示为跟踪。可选“音频驱动嘴型”需新增麦克风幅度采集，只是音频振幅映射，不是跟踪，建议单独评审且显式标注。 |
| B. ONNX 人脸关键点模型（沿现有 `ort` + 资源解析） | 新增人脸上游检测 + 关键点模型权重，转 ONNX（可能需要预处理/后处理、转换脚本、测试与文档） | 跨平台同一套 CPU 推理，可映射 Vec71 / `OsFaceState`，补齐眼闭合、张嘴、微笑、头部姿态 | 需先确认上游模型许可与体积再引入；MediaPipe 生态的 Face Landmarker 类模型是候选（其权重/模型卡需按官方仓库逐项核对，通常为 Apache-2.0，但本文未下载、未核验精确体积/许可）；还需处理输入尺寸、关键点→角度/开合的校准与性能（每 60ms 一次，未测）。推荐作为中期方案。 |
| C. 平台原生 API 各自实现 | Windows WinRT `Windows.Media.FaceAnalysis` 等；Linux 需另找方案 | Windows 可能拿到人脸框/跟踪；Linux 无等价系统 API | 两套实现、字段覆盖不一致（常见只给框，不够 65–70 的眼睛/嘴/姿态），测试面翻倍；不推荐作为统一后端。 |
| D. 启发式 / 用现有分割掩码估计 | 无模型 | 最多粗框/质心 | 拿不到眼/嘴/头姿，必然糊弄或造成“假跟踪”；拒绝作为 face_tracking。 |
| E. 仅预览保留 WebGL/Canvas，不补原生合成器 | 无 | 现状继续：烘焙流 + 待机 avatar | 零风险但非破坏性编辑/导出与 Linux/Windows 原生 avatar 永远缺失，RM-005 无法收口。 |

## 5. 推荐路线（按优先级）

1. **P0（无需新模型 / 新依赖）**：Linux 原生合成器接入 `avatar_glb` CPU 渲染 + WGSL 贴图合成；可用 naga 编译校验与 CPU 单元测试验证，同时保持 `avatar` 能力与实际渲染一致、`face_tracking:false`。Windows 同步补 HLSL 纹理/合成分支，但必须等 FXC/Windows 实机验证后再打开能力。此阶段不改录制回退策略（`supportsNativeCameraLook` 仍为 false），因此不会破坏现有烘焙流。
2. **P1（模型决策）**：在人脸关键点模型候选中选许可/体积可接受的方案，先写评估（权重约数 MB 量级，精确文件大小、许可全文、来源 URL 与校验和），再新增权重文件、转换脚本与溯源 README。推理输出映射到现有 Vec71 / `OsFaceState`，保留 macOS Vision 路径不变，用 `cfg` 分发非 macOS 后端；实现 `runtime_available()` 与加载失败的静默降级（无模型 = 回到待机，而不是崩溃或假跟踪）。需要新增模型本身，本次按约束不执行。
3. **P2（统一与实机验收）**：统一预览与原生 tracker 的角度限幅、平滑/保持/死区语义及待机姿态；验证 Linux（wgpu/Vulkan）与 Windows（D3D11）的真实摄像头跟踪延迟、CPU/GPU 占用；确认导出/预览一致性后再考虑打开 `face_tracking` 及 raw+look 录制。Windows HLSL beauty（当前未实机）也应并入同一轮实机验收。

## 6. 风险与未决问题

- **不能伪造跟踪**：缺 tracker 时无论原生还是预览都只能用待机姿态；能力探测、UI 文案与录制回退必须如实反映 `face_tracking:false`。音频嘴型若以后要做，需命名成音频驱动并允许关闭，不代表摄像头跟踪。
- **模型许可与体积**：现有自拍分割模型 446.7KB ONNX 来自已内置 Apache-2.0 `.tflite`；人脸关键点候选模型的准确体积、许可、是否允许再分发/转换、是否需附带署名，引入前必须核验并更新第三方许可清单。
- **性能未测**：384×384 CPU 光栅化 + GPU 上传的每帧成本、ONNX 人脸推理延迟均未在 Linux / Windows 实测；预览 60ms 分析节流与导出逐帧同步推理的预算需要分别验证。
- **打包路径**：`public/mediapipe` 下的资源位于 `app.asar`，原生代码路径解析依赖 `before-pack.cjs` / `extraResources` 机制；新增模型沿用该路径时需一并验证打包后的安装包。
- **平台缺口仍在**：Linux / Windows 目前没有本机实机验收记录；Windows 的 HLSL beauty 也尚未实机验证。文档中的“已有”均指代码路径已存在，不等于已在对应平台跑通。

## 7. 本次未做 / 下一步

- 本次未改生产代码、未下载模型、未执行 commit；仅新增本评估并登记 `docs/README.md`。
- 下一步建议由维护者拍板：先做 P0 原生 avatar 待机渲染切片（可复用现有 `avatar_glb`，风险低），或直接进入 P1 模型选型评审（需要先确认新增权重文件的许可、体积与质量预期）。
