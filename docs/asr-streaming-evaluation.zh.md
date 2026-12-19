# 原生流式本地 ASR 引擎评估（RM-004，前期技术评估）

> 日期：2026-12-19
> 状态：技术评估（只评估，未接生产代码、未新增依赖、未下载模型、未做本机实测）
> 范围：提词器语音跟随的实时本地识别；不改变编辑器整段转写/字幕的现有方案
> 结论先行：**现阶段保留 whisper.cpp 滚动窗；sherpa-onnx 类原生流式引擎是唯一值得进入 PoC 的备选，但只建议限定在提词器场景，整段转写与词级对齐继续走 whisper.cpp。** 除注明「仓库现状/已有记录」外，下文准确率、延迟、内存数字均来自公开资料或架构推断，未在本机验证；推断与公开数据逐项分开标注。

## 1. 现有基线与约束（读仓库代码确认）

### 1.1 whisper-stt helper

- 引擎为 **whisper.cpp v1.9.1**，以静态库编进每平台一个 `whisper-stt-server` 可执行文件（`electron/native/whisper-stt/CMakeLists.txt:18-27`）。后端在编译期决定：macOS arm64 = Metal，macOS x64 = CPU，Windows x64 / Linux x64 = Vulkan + CPU 回退；CUDA 未启用。
- 构建由 `scripts/build-whisper-stt.sh` 从源码 FetchContent 拉取并打补丁。CI 的构建矩阵是 4 个目标：`darwin-arm64`（Metal）、`darwin-x64`（CPU）、`linux-x64`、`win32-x64`（Vulkan + CPU 回退）（`.github/workflows/build-whisper-stt.yml:36-71`；脚本本身还支持其他 arch tag，但未进 CI）。关键约束：Linux 固定 Ubuntu 22.04 以控制 glibc/libstdc++ 基线、macOS 最低 13.0、Windows 静态 CRT 且不启用 `GGML_BACKEND_DL`、x64 CPU 基线固定 AVX2/FMA、不打包 CUDA、`--cpu` 回退要保留。
- 词级时间戳依赖自研字符级 DTW 补丁（`electron/native/whisper-stt/whisper-patches/char-dtw.cpp`，替换上游 `whisper_exp_compute_token_level_timestamps_dtw`）并强制 `flash_attn=false`；GPU 上还会叠加 wav2vec2 CTC 对齐（`electron/stt/ctcAlign.ts`），把词边界重定时到约 15ms 级。这是编辑器字幕质量的根基，**换引擎会丢掉这套对齐**。
- 模型不随安装包分发：`electron/stt/modelManager.ts` 首次使用时下载并校验到用户数据目录。现有预设体积（`approximateBytes`，`electron/stt/modelManager.ts:72-117`）：Tiny q5_1 33MB、Small q8_0 264MB、Medium q5_0 565MB、Large-v3 Turbo q5_0 约 574MB（默认，中文优先）、Large-v3 Turbo q8_0 约 875MB；英文 CTC 对齐模型 109MB、法文 348MB；Silero VAD 885KB 可选。SenseVoice 在注释里已明确是「不同架构/运行时，需独立原生引擎，不在 Whisper 预设内」（`electron/stt/modelManager.ts:112`）。
- 线程：helper 独立运行默认取全部逻辑核心（`electron/native/whisper-stt/src/main.cpp:381`），`--threads`/`OPENSCREEN_WHISPER_THREADS` 可覆盖；但在应用内，Node 侧 `electron/stt/whisperServer.ts:326-327` 会显式传 `--threads max(1, floor(cpus/2))`（`inferenceThreads()`），给录制器/UI 留余量。一个 helper 只有一个推理上下文，`infer_mu` 串行化所有请求；Node 侧 `inFlight` 也让整段转写与提词器流式推送排队。worker 池（`electron/stt/workerPool.ts:32-36`）按内存/核心数开 1–3 个 worker，会进一步分线程。

### 1.2 本轮流式 PCM 接口（commit 54659ac27）

- `POST /stream/start`、`/stream/pcm`、`/stream/end` 维护一个最长 2.8s（`STREAM_MAX_SAMPLES = 28*16000/10`，`electron/native/whisper-stt/src/main.cpp:822`）的滚动 PCM16LE 16kHz 缓冲。
- 每次 `/stream/pcm` 仍然调用同一个 `run_inference()`（`main.cpp:548` 起）：对当前最多 2.8s 音频重跑 VAD、`whisper_full()` 和字符级 DTW，只是省掉了临时 WAV、multipart 上传和整段重识别的固定开销；**没有增量解码状态**。
- 提词器调度常量（`src/components/launch/useTeleprompterSpeechFollow.ts:29-42`）：采集批 32ms、滚动窗 2.8s、语音触发 220ms、静音 flush 280ms、最小请求间隔 250ms（实际为 `max(250, 上次耗时 + 50)`，`:239`）。`.agents/roadmap` 的 RM-003 记录小模型真机冒烟：首包 0.43s、21 块 10.1s 跟完完整句；**未做真实麦克风 UI 跟读**。
- 跟随链路只消费 `wordSegments` 的文本和 `startSec/endSec`：对齐用带拼音/Soundex 模糊匹配的 Smith-Waterman（`src/components/launch/notesFollowAlign.ts`），时间戳主要用于语速估计和视觉插值；每次请求附带光标后最多 16 个脚本 token 作为 Whisper 初始提示词（加 Glossary 包装）。**这是现有中文同音字/专有词效果的重要一环。**

## 2. 备选方案对比

### 2.1 保持 whisper.cpp 滚动窗（现状）

- 优点：零新增依赖和包体；沿用现有 DTW/CTC 词级对齐和模型下载/校验链路；已有脚本提示词、语言提示、对齐和回退逻辑全部可用；三平台构建已经打通。
- 缺点：每约 250ms 对 2.8s 窗口完整重编码+解码+DTW，CPU/GPU 重复计算；延迟下限受「220ms 触发 + 解码耗时 + 串行排队」约束；2.8s 短窗离开脚本文本约束后中文同音字更容易漂；不是原生增量流式。窗口再加大可提升准确率但会直接增加每次解码耗时。
- 公开依据：Whisper 是 30s 窗口的离线编码器-解码器，短音频上仍需跑完整编码；短片段/弱语音下重复解码可能复读或跳词（项目已针对 prompt 回显做了防护）。仓库已有的评估报告 `tools/stt-eval/whispercpp-dtw-poc/REPORT.md` 只覆盖英文 LibriSpeech fixture 的 WER/RTF 和词时间戳（Windows AMD Vulkan；短音频 <10s 时初始化开销主导，CPU q8_0 在 4.4/5.85s 样本上 RTF 甚至 >1，Vulkan 仅 1.7–2.1× 实时），**不能外推到当前模型/平台，也没有中文提词器短片段基准**。
- 延迟/性能预期（推断）：当前每次请求都要整窗编码，真实跟随的 p50/p95 延迟、误跳率和 CPU 尚无数据；RM-003 的 0.43s 只说明「小模型首包」，离「持续朗读下实时跟随」还差真实麦克风验证。

### 2.2 whisper.cpp 自带 stream 示例路线

- 公开资料：whisper.cpp 仓库有 `examples/stream`，做法是滑动窗口 + VAD + 反复 `whisper_full`，并非带缓存状态的增量解码器。
- 评估：不构成新引擎，不能消除重复计算；引入它还要再移植一套音频采集/窗口策略，和现有 helper 的 `/stream/pcm` 高度重叠。**不建议作为方案**；现有滚动窗已经等价且集成更完整。

### 2.3 sherpa-onnx 原生流式引擎（streaming Zipformer / streaming Paraformer 等）

- 公开资料：sherpa-onnx 是 k2-fsa/Next-gen Kaldi 的 ONNX Runtime 推理库，Apache-2.0；C/C++ API 提供 OnlineRecognizer（流式 transducer/paraformer），维护编码器缓存状态，按 chunk 输入 PCM，增量吐出 partial 文本/tokens/时间戳，支持端点检测；模型来自公开模型库，常见中文/中英双语流式模型为 Zipformer（14M 参数级小中文模型到更大双语模型）和 streaming Paraformer。
- 准确率（公开资料，非实测）：Zipformer 中文模型在 WenetSpeech 等公开测试集上有公开 CER；14M 小模型明显弱于更大的中英双语模型；Paraformer 非自回归、速度快。**没有公开的统一「中文短片段提词器」横评**，且流式模型不接收 Whisper 那样的自由文本 `initial_prompt`（部分 transducer 支持热词/上下文偏置，需要词表/模型适配，具体版本支持需核验）。因此不能用公开榜单断定它一定优于 Whisper Large-v3 Turbo + 脚本提示词；中文同音字和术语识别很可能需要靠现有拼音对齐兜底，甚至需要评估热词。
- 延迟（公开资料/推断）：流式模型按 chunk 推进，典型算法延迟在数百毫秒量级（取决于 chunk size / lookahead / 端点规则）；sherpa-onnx 文档里的官方 demo 报 RTF ~0.04（非中文目标模型、硬件与测试集未注明，仅作量级参考）。相对当前「最多 2.8s 整窗重解码 + 串行等待」，连续说话时 CPU 占用和单次推理耗时预计显著更低，但真实端到端延迟必须在目标机器上测。
- 模型体积（公开资料，来自 sherpa-onnx 文档，最终以模型卡核验为准）：

  | 模型（int8 常规包） | 组件构成（公开文档） | 合计参考 | 备注 |
  | --- | --- | --- | --- |
  | `streaming-zipformer-bilingual-zh-en-2023-02-20` | encoder 174M + decoder 13M + joiner 3.1M | 约 190 MB（fp32 约 342 MB） | 社区贡献的 zipformer 系模型，权重许可需按模型卡核实 |
  | `streaming-zipformer-zh-int8-2025-06-30` | encoder 154M + decoder 4.9M + joiner 1.0M | 约 160 MB | 双语/中文评测与许可仍需核验 |
  | `streaming-zipformer-zh-xlarge-int8-2025-06-30` | xlarge 版本 | 约 736 MB | 不算小模型 |
  | `streaming-paraformer-bilingual-zh-en` | encoder 158M + decoder 68M | 约 226 MB | 非自回归流式；模型许可需核验 |

  相比 Whisper 默认 574MB 更小，但会变成「Whisper + 流式模型」双模型共存：首次下载、磁盘占用与下载 UI 需单独提示。非流式 SenseVoice 等不在本评估范围。
- 词级对齐/DTW 集成：流式 transducer 的 token 本身带时间戳（如 token 级时间与置信度），不需要 DTW/CTC 重算；中文 token 基本可按字/子词映射成 `SttWordSegment`，英文 BPE 需要按空格/标点合并。粒度通常比现有字符级 DTW + CTC 粗，但提词器跟随只需要文本顺序和大致时间做语速估计，现有 Smith-Waterman 对齐可直接复用；**编辑器字幕和整段转写不应切到它**，否则会丢掉现有词级对齐质量。
- 许可证（公开资料，需核验具体版本和模型卡）：sherpa-onnx Apache-2.0；ONNX Runtime MIT；kaldi-native-fbank Apache-2.0；Zipformer/icefall 系模型多为 Apache-2.0（训练语料条款和具体模型卡需逐个确认）；Paraformer/FunASR 模型许可需核验；NVIDIA Parakeet 主要为英文，NeMo 模型常见 CC-BY-4.0（需署名，且中文不是强项）。App 为 MIT，Apache-2.0/MIT 依赖兼容，但新增二进制与模型都要补 `THIRD-PARTY-NOTICES.md` 和 `licenses:generate` 记录；模型即使运行时下载，也应在下载页/文档标明来源与许可。

### 2.4 三方案横向对照（汇总）

| 维度 | Whisper 滚动窗（现状） | whisper.cpp examples/stream | sherpa-onnx 流式 |
| --- | --- | --- | --- |
| 是否原生增量 | 否，2.8s 整窗重解码 | 否，同类滑窗 | 是，编码器状态缓存 |
| 中文短片段准确率依据 | 无公开提词器基准；依赖 Large-v3 Turbo + 脚本 prompt + 拼音对齐 | 同左 | 公开集 CER 非提词器口径；无自由文本 prompt，可能需要热词/偏置 |
| 延迟依据 | RM-003 小模型首包 0.43s；持续延迟未测 | 无 | 文档 RTF ~0.04 仅量级；端到端未测 |
| 模型体积 | 33MB–875MB 预设，默认 ~574MB | 同左 | 流式 int8 公开约 160–226MB（xlarge ~736MB） |
| 打包/ABI | 已打通，4 平台 CI | 无需新增 | 新增独立 helper 二进制 + 其 ONNX Runtime；需核验 darwin-x64/win32-arm64/linux-arm64 覆盖 |
| 词级对齐 | char-DTW + CTC（约 15ms） | 同左 | token 自带时间戳，粒度较粗；不用于字幕 |
| 许可证 | MIT（whisper.cpp/ggml，已有声明） | MIT | Apache-2.0；模型许可逐个核验 |

## 3. 打包与 ABI 可行性细节

- 推荐架构：新增独立 helper 进程（与 `whisper-stt-server` 同样的子进程 + 本机回环 HTTP/IPC 模式），通过 sherpa-onnx C API 调用。**不要做 Electron 原生 N-API addon**：子进程把原生崩溃与 Electron ABI/重建链隔离，也复用现有 spawn、超时、`--cpu` 回退经验。sherpa-onnx 官方文档列出 Windows/macOS/Linux 的 x64/arm64 预编译库，但**具体目标覆盖与最低 macOS/glibc 基线必须逐项核验**。
- 平台缺口：当前仓库 CI 只出 `darwin-arm64`/`darwin-x64`/`linux-x64`/`win32-x64`；sherpa-onnx 预编译产物是否覆盖 `darwin-x64`、`win32-arm64`、`linux-arm64` 需核验。若 Intel macOS 没有可用库，可像现有 ONNX Runtime 摄像头分割一样在 x64 自动关闭该引擎并回退 Whisper 滚动窗。
- 与现有 ONNX Runtime 的关系：应用已因摄像头背景分割随包携带 ONNX Runtime 1.27.1（`scripts/fetch-onnxruntime.mjs`，且被 Rust `ort` 的 `api-27` 锁死），但只覆盖部分平台（且 `darwin-x64` 无预编译，本地构建只由 CI workflow 满足 13.0 部署目标），且 sherpa-onnx 通常自带/要求特定 ONNX Runtime 版本。**不要假设能复用同一个动态库**；更稳妥是让 sherpa helper 自带其匹配的运行时，并单独做体积/签名/校验。
- Windows 需确认 MSVC 运行库/OpenMP 已在 `stage-vcomp-runtime` 清单，macOS 需对额外 dylib 做签名/公证，Linux 需沿用 Ubuntu 22.04 基线编 glibc 符号检查；`.github/workflows/build-whisper-stt.yml` 与打包脚本是新增 helper 的直接模板。
- 线程/内存：流式 Zipformer 计算量小、状态小、权重远比 Large-v3 Turbo 小，**推断**其进程 RSS 与每块 CPU 占用会更低，线程数可显式限制（如 1–2 线程）避免抢占录制/合成器；但当前仓库没有实测数据，必须用 `ps`/任务管理器量冷启动后与连续跟随 10 分钟的 RSS 和 CPU。即使流式引擎很轻，Whisper helper 若仍保留整段转写，就会存在两套引擎并存时的内存叠加。

## 4. 建议

1. **短期不改默认方案**：保留已落地的 whisper.cpp `/stream/pcm` 滚动窗与现有跟随链路，先补真实麦克风的中文跟随冒烟与基线记录（延迟、卡顿、误跳、CPU），否则没有对比尺子。具体可先测「安静/嘈杂/正常语速/停顿/中英混读」几段固定稿。
2. **是否进入 PoC 由门槛决定**：如果真实中文朗读中当前基线已经「可接受」（延迟不再明显拖慢、少误跳、CPU 可接受），P3 可继续观察，不必立刻引入第二套原生栈。若延迟/CPU 仍是主要痛点，做一个限时 PoC，**仅限提词器跟随**，不改动字幕/整段转写管线。
3. **PoC 形态建议**：
   - 引擎：sherpa-onnx 流式中英双语 Zipformer（int8，模型最终选型以中文短句实测为准；先核验模型卡、体积、许可、是否支持热词）+ 独立 helper 子进程，直接吃 16kHz 单声道 PCM16 chunk。
   - 范围：只替换提词器识别来源；输出适配成现有 `SttWordSegment` 形状，继续走 `notesFollowAlign.ts`；编辑器转写、字幕、CTC/DTW 全部保留 whisper.cpp。保留现有 Whisper 滚动窗作为引擎失败/不可用时的回退。
   - 评测集：固定中文提词稿脚本 + 真实麦克风朗读（正常语速、同音错字、停顿、中英混读、专名、开头冷启动），同时测 TTS 和真人；指标：端到端延迟（p50/p95）、跟随命中率与文本准确率、误跳/卡死次数、RSS、平均/峰值 CPU、冷启动时间、模型下载体积。
   - 通过条件（相对当前滚动窗，建议由维护者确认）：中位延迟明显下降；跟随对齐命中率不低于现状（拼音容错已吸收同音字）；误跳/卡死不增加；内存/CPU 在录制+提词同时运行时无明显回退。
4. **不建议的方向**：直接引入 whisper.cpp `examples/stream`；让流式模型接管编辑器字幕词级 DTW；为省几 MB 去复用摄像头 ONNX Runtime 动态库并绑死版本；在未核验模型许可/体积前把模型打进安装包。

## 5. 风险与待验证项

- 未验证（本文没有实测）：所有 sherpa-onnx 延迟、中文短片段准确率、内存/线程、模型精确体积（模型卡/实际下载字节）、首次下载体积与冷启动；现有 whisper 流式在真实麦克风上的延迟分布也只有 roadmap 小模型首包 0.43s 的记录，没有真实中文 UI 跟读数据。
- 未验证的公开信息：sherpa-onnx 预编译库对 `darwin-x64`/`win32-arm64`/`linux-arm64` 的覆盖与最低 macOS/glibc 基线；与 Electron/Windows 签名和 VC 运行库的兼容；流式模型热词/上下文偏置对中文专名的实际效果；各模型权重与训练数据许可条款（尤其社区贡献的双语 Zipformer）。
- 产品风险：双引擎增加安装包体积、CI 矩阵、签名/公证、模型下载提示、故障排查面；两套引擎并存的内存与 GPU/CPU 争用；流式模型没有自由文本 prompt，可能削弱当前「光标后 16 个脚本词」对中文同音字的约束，但拼音模糊对齐可部分兜底；如果未来要用流式引擎做字幕，还需解决词级精度（现有 char-DTW + CTC 对齐不能直接复用）。
- 维护风险：sherpa-onnx 版本与 ONNX Runtime 版本需像现有 `ort api-27` 一样做 pin 与校验；模型不是随包分发，需按现有 `ensureFile`/SHA-256/断流超时模式管理并写进第三方声明。
- 结论可靠性：本评估只基于仓库源码/文档与公开资料，未构建任何新 helper、未下载模型、未跑基准；任何「预计更快/更小/更准」都要在 PoC 中实测确认。

## 6. 参考资料

- 仓库内：`electron/native/whisper-stt/CMakeLists.txt`、`electron/native/whisper-stt/src/main.cpp`、`electron/stt/whisperServer.ts`、`electron/stt/modelManager.ts`、`electron/stt/ctcAlign.ts`、`scripts/build-whisper-stt.sh`、`.github/workflows/build-whisper-stt.yml`、`scripts/fetch-onnxruntime.mjs`、`technical-documentation/architecture/transcription-and-captions.md`、`docs/teleprompter-voice-follow-next.zh.md`、`tools/stt-eval/whispercpp-dtw-poc/REPORT.md`。
- 公开资料（访问日期 2026-12-19）：sherpa-onnx 文档与流式模型列表（k2-fsa.github.io/sherpa/onnx/pretrained_models.html 及相关中文/中英流式 Zipformer、streaming paraformer 页面）；sherpa-onnx 仓库 `https://github.com/k2-fsa/sherpa-onnx`（Apache-2.0 LICENSE）；whisper.cpp 仓库（MIT）及 `examples/stream`。

## 7. 公开数据核验补充（2026-12-19，未实测）

以下数据来自公开文档/仓库，仅作 PoC 前量级参考，不能替代本机中文提词稿对比：

- **whisper.cpp `examples/stream`**：README 明确自称 *"a naive example"*，做法是每 0.5 s 采样并持续重跑转写，或静音后重转最近一段；确认不是原生增量流式。
- **sherpa-onnx 流式 Zipformer 输出**：在线识别器返回 `tokens` 与 `timestamps`（文档示例为逐字时间，如 0.32、0.64 s）并支持 endpoint 规则；**streaming Paraformer 官方文档明确写明不支持时间戳**，因此不适合直接接词级跟随/对齐。
- **流式 Zipformer 公开 CER**（icefall `multi_zh-hans` 约 160M streaming zipformer large，完整语料分块流式评测，非 2.8 s 提词器口径）：AISHELL-1 test 1.91%（Transducer）/ 1.97%（CTC），AISHELL-2 test 4.12% / 4.06%，WenetSpeech test_net 8.54% / 10.62%，AliMeeting test 28.74% / 28.10%。不同数据集差距大，且没有与「Whisper Large-v3 Turbo + 中文脚本 prompt + 2.8 s 滚动窗」的同条件公开对比。
- **模型文件精确构成**（sherpa-onnx 模型文档）：`streaming-zipformer-zh-int8-2025-06-30` encoder 154 MB + decoder 4.9 MB + joiner 1.0 MB ≈ 160 MB；`streaming-zipformer-zh-xlarge-int8-2025-06-30` 约 736 MB；`streaming-zipformer-bilingual-zh-en-2023-02-20` int8 约 190 MB（fp32 约 342 MB）；`streaming-paraformer-bilingual-zh-en` int8 encoder 158 MB + decoder 68 MB ≈ 226 MB（fp32 约 825 MB）。以上为模型文件大小，非安装包增量，也不是本机 RSS。
- **许可证核对**（GitHub License API）：sherpa-onnx Apache-2.0、icefall Apache-2.0、FunASR MIT、openai/whisper MIT、ggml-org/whisper.cpp MIT、silero-vad MIT、onnxruntime MIT；具体 ONNX/转换模型文件的再分发许可仍需按模型仓库/模型卡逐个核对，未验证。

公开来源：

- <https://github.com/ggml-org/whisper.cpp/tree/master/examples/stream>
- <https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html>
- <https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-paraformer/paraformer-models.html>
- <https://github.com/k2-fsa/icefall/blob/master/egs/multi_zh-hans/ASR/RESULTS.md>
