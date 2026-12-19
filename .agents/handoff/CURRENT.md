# 交接：大文件拆分、人像效果与字幕/流式转写收口

scope: project:openscreen
state: 已阻塞
roadmap: RM-001,RM-002,RM-005,RM-006
receiver: agent
owner: opencode · 2026-12-19

## 目标

- 做完：第三批拆分与摄像头收敛已提交；RM-007 字幕面板整合、RM-003 流式 PCM、RM-004 评估已完成；剩余项见 roadmap；验收：双 tsc、相关测试、biome、check.mjs 全过且改动已提交。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen` | 工作区已提交到 HEAD（`f5c6f462b` 后仅 roadmap block 状态）；检查点 `aa827e67b` | 不再保留旧未提交改动；后续按任务分支 |
| `/Users/bluer/Documents/_terminal/openscreen/.agents/roadmap/roadmap.json` | 8 项：完成 RM-003/004/007，RM-005 阻塞，RM-001/002/006 未完成 | RM-005 Windows HLSL 未编译/实机验证，avatar 与 face_tracking 仍缺 |
| `/Users/bluer/Documents/_terminal/openscreen/electron/ipc/handlers.ts`、`src/hooks/useScreenRecorder.ts`、`crates/compositor/src/frame_geometry.rs` | 已拆为 handlers 子模块、`src/hooks/recording/`、`frame_geometry/` 子模块 | 继续拆需单独评估，勿与功能改动混在一起 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `node scripts/check.mjs` | ✓ 门禁全部通过（8 项） |
| `cargo check -p openscreen-compositor --lib` / `cargo test --lib camera_beauty` | 0 errors；12 passed |
| `cargo test --lib frame_geometry` / `camera_effects` | 137 passed；2 passed |
| `vitest --run electron/stt 提词器流式` | 13 files / 175 passed；小模型真机冒烟首包 0.43s 输出完整句 |
| Windows HLSL/LayerCB、avatar/face_tracking、RM-001/002 实机验收 | **存疑**：本机 macOS 无法编译/实机验证，RM-005 能力保持 false |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 在 Windows 机器编译 `compositor_windows.rs`/`shaders.hlsl` 并实机验收 RM-005，再开启能力声明 | Windows 美颜可用与验收记录 |
| 2 | 评估 Linux/Windows avatar 与 face_tracking 的跨平台模型/后端方案 | RM-005 后续实现或明确降级方案 |
| 3 | 按 `docs/asr-streaming-evaluation.zh.md` 先采集真实麦克风中文跟读基线，再决定是否做 sherpa-onnx PoC | RM-004 后续 PoC 决策 |
| 4 | 人工验收 RM-001 Windows 相机效果、RM-002 Oil Studio 四标签页；准备更新源签名后处理 RM-006 | 关闭对应 roadmap 项 |

## 不要做

| 别做 | 原因 |
|---|---|
| 在 macOS 上声称 Windows HLSL/美颜已验证通过 | 本机无 Windows 编译与实机环境 |
| 用 AGPL 代码直接复制 Recordly/Capwise 实现 | 许可协议只允许参考思路 |
| 未跑双 tsc/biome/相关测试就提交 | 项目要求改动可验证 |

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/.agents/roadmap/roadmap.json` —— 待办真源与阻塞原因
- `/Users/bluer/Documents/_terminal/openscreen/docs/asr-streaming-evaluation.zh.md` —— RM-004 评估结论与 PoC 门槛
- `/Users/bluer/Documents/_terminal/openscreen/technical-documentation/architecture/transcription-and-captions.md` —— 转写与字幕管线说明
