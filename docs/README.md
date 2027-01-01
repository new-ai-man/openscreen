# `docs/` 索引

这里不是技术参考的主入口（见 [`../technical-documentation/README.md`](../technical-documentation/README.md)），
而是**跨领域资料、设计/方案文档与本地补充**的存放处。文件按状态标注，避免把历史方案当成现行规范。

| 文件 / 目录 | 状态 | 说明 |
|---|---|---|
| [`cli.md`](cli.md) | 重定向（保留） | 刻意只放一行指针，指向 `website/docs/cli.md`；被外部与文档引用，不要删除。 |
| [`assets/`](assets/README.md) | 现行（热链兼容） | README 截图源文件；`public/` 下有打包副本，供外部页面热链，二者刻意保留。 |
| [`3d-effects-v2.md`](3d-effects-v2.md) | 设计草案（法文） | 3D 效果 v2 方案记录，无代码入口依赖；文内引用的 `spec-3d.md` 从未提交。现行效果实现以源码与 `technical-documentation/` 为准。 |
| [`shader-effects.md`](shader-effects.md) | 设计草案（法文） | Shader 效果方案记录；现行实现见 `src/lib/ai-edition/` 与 `crates/`。 |
| [`oil-studio-gap.zh.md`](oil-studio-gap.zh.md) | 历史基线（中文） | 2026-12-17 的 Oil Studio 初版差距分析，保留作历史；最新状态见 parity 与 voice-over-mode。 |
| [`oil-studio-parity.zh.md`](oil-studio-parity.zh.md) | 现行对标（中文，含历史记录） | **2027-01-01 基线：Oil Studio 0.3.95（Skill 0.21.3）vs Bluer Screen `a90c570e4`**；顶部有现行基线复评矩阵与 0.3.91→0.3.95 变化，含授权（PolyForm Noncommercial）与 CNB 更新源更正；下方 2026-12-18/12-28 内容为历史。 |
| [`oil-studio-voice-over-mode.zh.md`](oil-studio-voice-over-mode.zh.md) | 方案（中文，未实现） | Oil Studio **0.3.95** 口播模式倒推（含「口播模式/旁白轨/提词器」区别澄清、0.3.92–0.95 变化）、代码级缺口与 Phase 0–5 实现方案；对应路线图 RM-010。 |
| [`teleprompter-voice-follow-next.zh.md`](teleprompter-voice-follow-next.zh.md) | 进行中（中文） | 提词器本地实时语音跟随的优化记录与后续路线；P1 已落地，云端 ASR 暂缓。 |
| [`asr-streaming-evaluation.zh.md`](asr-streaming-evaluation.zh.md) | 技术评估（中文） | RM-004 原生流式本地 ASR 引擎前期评估（whisper.cpp 滚动窗 vs sherpa-onnx 等）；未接生产代码、未实测。 |
| [`avatar-cross-platform-eval.zh.md`](avatar-cross-platform-eval.zh.md) | 历史评估（已取消） | RM-005 Linux / Windows 虚拟形象与面部跟踪可行性评估；2026-12-28 已随 RM-005 `dropped` 冻结，仅作历史保留。 |
| [`demos/`](demos) | 素材 | 演示用素材目录。 |

## 归属约定

- **现行技术参考**：`technical-documentation/`（架构、工程、测试），新文档优先放那里并登记到它的 README。
- **设计草案与历史方案**：留在 `docs/`，必须在本表标注状态；不要链接它们作为“现行规范”。
- **官网用户文档**：`website/docs/`（英文）；本地化由网站自己的 i18n 流程维护。
- **AI 协作机制**：`.agents/README.md`（唯一权威源与根目录地图）。
