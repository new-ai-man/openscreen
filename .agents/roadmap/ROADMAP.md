# 路线图 / Roadmap

> 本文件由 `node scripts/roadmap.mjs render` 根据 `roadmap.json` 生成，**不要手改**；改状态/条目请用 CLI。
>
> 查看：`node scripts/roadmap.mjs list`（`list --all` 含已完成） · 详情：`show RM-001`
> 创建：`add "标题" --verify "怎么验收" --priority P1 --area recording --platform windows`
> 推进：`start RM-001` / `block RM-001 --reason "卡点"` / `done RM-001 --evidence "实际验证结果"`
> 门禁：`node scripts/roadmap.mjs check`（已包含在 `node scripts/check.mjs`）

## 未完成（7）

| ID | 优先级 | 状态 | 领域 | 平台 | 标题 | 验收 | 更新 |
|---|---|---|---|---|---|---|---|
| RM-001 | P1 | 待办 | recording | windows | Windows 原生录制保留相机效果：实机验收 | 在真实 Windows 机器上录制带美颜/背景/虚拟形象的相机流，检查预览、暂停/恢复、取消/重启、编辑器时间轴对齐和成片效果 | 2026-12-19 |
| RM-002 | P1 | 进行中 | editor | all | Oil Studio Studio tools 桌面四标签页手工验收 | npm run dev 打开 Studio tools，逐页完成编辑计划/字幕清理/SRT·VTT 导入/章节写回并记录结果 | 2026-12-19 |
| RM-007 | P1 | 进行中 | editor | all | 字幕面板整合词级转录与清理裁剪 | 编辑器中字幕列表按时间线展示，词级修正、剪词/恢复、口水词/重复/停顿清理建议均可在列表内点击完成裁剪并可撤销；类型检查、单测和 check.mjs 通过 | 2026-12-19 |
| RM-003 | P2 | 待办 | teleprompter | all | 提词器 whisper-stt-server 流式 PCM 接口 | 接入流式 PCM 后，本地模型下提词器跟读延迟低于当前整段重识别，并有 electron/stt 契约测试 | 2026-12-19 |
| RM-005 | P2 | 待办 | effects | windows, linux | 补齐美颜/虚拟形象在 Windows/Linux 合成器的渲染后端 | Windows/Linux 预览与导出应用美颜和虚拟形象后与 macOS 效果一致，并有平台测试或手动验收记录 | 2026-12-19 |
| RM-006 | P2 | 待办 | release | all | 自有更新源与签名 appcast | 更新检查指向自有源且签名 appcast 可用，不再依赖 GitHub 上游仓库 | 2026-12-19 |
| RM-004 | P3 | 待办 | teleprompter | all | 评估原生流式本地 ASR 引擎 | 给出中文短片段准确率、模型体积、三平台打包与内存占用的技术评估结论 | 2026-12-19 |

## 已完成（1）

| ID | 优先级 | 领域 | 平台 | 标题 | 完成 | 证据 |
|---|---|---|---|---|---|---|
| RM-008 | P2 | recording | macos | 录制倒计时声音动效与设置 | 2026-12-19 | 倒计时每秒柔和 tick、最后 1 秒双音升调、go 双音叮咚、取消下行音、0 秒静音；设置面板提供倒计时提示音开关与音量并持久化。验证：8 个相关测试文件 95 测试通过、documentWriteAudit 22 测试通过、双 tsc 通过、i18n check 通过、13 个改动文件 Biome 通过。 |

---

共 8 项：未完成 7，已完成 1。
