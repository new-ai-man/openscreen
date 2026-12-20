# 交接：大文件拆分、人像效果与字幕/流式转写收口
scope: project:openscreen
state: 已阻塞
roadmap: RM-001,RM-002,RM-005,RM-006
receiver: agent
owner: opencode · 2026-12-20

## 目标
- 做完：第三批拆分与摄像头收敛已提交；RM-007 字幕面板整合、RM-003 流式 PCM、RM-004 评估已完成；剩余项见 roadmap；验收：双 tsc、相关测试、biome、check.mjs 全过且改动已提交。

## 现在在哪
- `/Users/bluer/Documents/_terminal/openscreen`：分支 `fix/camera-beauty-preview-parity`，已提交 9eb76c199（Oil 风格美颜调参）；当前继续补齐 Oil 对齐的 14×16 旋转系瘦脸网格、特征 pin 与偏航/张嘴/下颌门控，改动已过双 tsc/Biome/单测并重建 macOS 合成器插件。
- `/Users/bluer/Documents/_terminal/openscreen/.agents/roadmap/roadmap.json`：完成 RM-003/004/007，RM-005 阻塞，RM-001/002/006 未完成；RM-005 Windows HLSL 未编译/实机验证，avatar 与 face_tracking 仍缺。
- `/Users/bluer/Documents/_terminal/openscreen/electron/ipc/handlers.ts`、`src/hooks/useScreenRecorder.ts`、`crates/compositor/src/frame_geometry.rs`：已拆出 handlers 子模块、`src/hooks/recording/`、`frame_geometry/`；继续拆需单独评估。

## 已验证
- `node scripts/check.mjs`：✓ 门禁全部通过（8 项）。
- `cargo check -p openscreen-compositor --lib` / `cargo test --lib camera_beauty` / `camera_effects`：0 errors；12 passed；2 passed。
- `cargo test --lib frame_geometry`：137 passed。
- `vitest --run electron/stt 提词器流式`：13 files / 175 passed；小模型真机冒烟首包 0.43s 输出完整句。
- Windows HLSL/LayerCB、avatar/face_tracking、RM-001/002 实机验收：**存疑**：本机 macOS 无法编译/实机验证，RM-005 能力保持 false。

## 下一步
- 1 在 Windows 机器编译 `compositor_windows.rs`/`shaders.hlsl` 并实机验收 RM-005，再开启能力声明。
- 2 按 `docs/avatar-cross-platform-eval.zh.md` 先做无模型待机姿态渲染并保持 face_tracking:false，再评估 ONNX 人脸模型。
- 3 按 `docs/asr-streaming-evaluation.zh.md` 先采集真实麦克风中文跟读基线，再决定是否做 sherpa-onnx PoC。
- 4 人工验收 RM-001 Windows 相机效果、RM-002 Oil Studio 四标签页；准备更新源签名后处理 RM-006。

## 不要做
- 在 macOS 上声称 Windows HLSL/美颜已验证通过；用 AGPL 代码直接复制 Recordly/Capwise 实现；未跑双 tsc/biome/相关测试就提交。

## 落点
- `/Users/bluer/Documents/_terminal/openscreen/.agents/roadmap/roadmap.json` —— 待办真源与阻塞原因
- `/Users/bluer/Documents/_terminal/openscreen/docs/avatar-cross-platform-eval.zh.md` —— avatar/face_tracking 跨平台评估
- `/Users/bluer/Documents/_terminal/openscreen/docs/asr-streaming-evaluation.zh.md` —— RM-004 评估结论与 PoC 门槛
