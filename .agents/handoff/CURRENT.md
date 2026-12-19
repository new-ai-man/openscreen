# 交接：第三批：大文件拆分与摄像头收敛
scope: project:openscreen
state: 进行中
receiver: agent
owner: opencode · 2026-12-19
## 目标
- 做完：第三批重构——拆风险最低的超大文件，再收敛摄像头参数来源；验收：行为不变、tsc/相关测试通过、不新增重复模块。
## 现在在哪
| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen` 分支 main | 未提交；第三批拆分与摄像头收敛已完成，工作区仍有之前几轮倒计时/摄像头/roadmap/AGENTS 改动，不归本轮 | 不提交、不回滚任何既有改动；后续拆分需等倒计时改动提交后 |
| `RightPanes.tsx`、`V4Timeline.tsx`、`electron/ai-edition/agent-tools.ts` | 已拆为 `src/components/ai-edition/panes/`、`v4/timelineParts.tsx`、`agent-tools-{helpers,schemas,snapshot,context,executor}.ts`，原入口保留 barrel | 行为不变；agent-tools 原公开 API 不变 |
| 摄像头参数来源 | 已收敛到 `src/lib/cameraLook.ts` + `cameraShape.ts`：processor/HUD/CSS 预览/录制预览圆角共用；`decisions.md` 已登记一行 | CSS 预览仍为近似；Windows/Linux 原生合成器 beauty/avatar 后端是 RM-005 待办，不在本轮硬做 |
| 其余大文件评估 | `electron/ipc/handlers.ts`（5965 行）与 `src/hooks/useScreenRecorder.ts`（2906 行）含用户未提交倒计时改动，暂缓；`crates/compositor/src/frame_geometry.rs`（10371 行）按域拆分可做但风险高，建议单独 PR（先拆纯几何/缓存键，再动 render 回调） | 拆分前先冻结相关工作区改动并跑 Rust 测试 |
## 已验证
- `npx tsc --noEmit` + `npx tsc -p tsconfig.test.json --noEmit`：exit 0（两命令均无错误输出）
- 拆分后 30 个相关 vitest 文件：30 passed，517 passed
- 摄像头相关 10 个 vitest 文件：10 passed，109 passed（含新增 `cameraEffectsProcessor.look.test.ts`、`cameraBeautyPreview.test.ts`）
- `./node_modules/.bin/biome check` 改动文件：exit 0（camera 文件全部通过）
## 下一步
- 1 等用户确认提交现有倒计时改动后，再评估拆 `electron/ipc/handlers.ts` 与 `useScreenRecorder.ts`：按 IPC 域/录制状态域拆分，保持行为不变
- 2 单独开任务评估 `crates/compositor/src/frame_geometry.rs`：按几何/缓存键/光标/背景回调分模块，Rust 测试通过后合入，避免与前端改动混在一起
- 3 RM-005：在 Windows/Linux 合成器补 beauty/avatar 渲染后端（或明确平台 fallback），实机验收后再关闭 roadmap 项
## 不要做
| 别做 | 原因 |
|---|---|
| 提交或回滚工作区里之前几轮的未提交改动；一次重写超大文件或全量搬走摄像头管线 | 不是本轮工作；风险高、行为回归难验证 |
## 落点
- `/Users/bluer/Documents/_terminal/openscreen/technical-documentation/architecture/decisions.md`（统一决定与已移除模块）
- `/Users/bluer/Documents/_terminal/openscreen/src/lib/cameraLook.ts`、`cameraShape.ts`（摄像头参数契约）
