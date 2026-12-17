# Electron 开发约束（本项目裁剪版）

> 来源：agents-kit `packs/stack/electron` 候选清单，按 OpenScreen 实际情况裁剪；
> 与 `AGENTS.md` 重复或冲突时以上游 `AGENTS.md` 与 `technical-documentation/` 为准。

## 进程模型

| 进程 | 位置 | 放什么 |
|---|---|---|
| 主进程 | `electron/`（窗口集中在 `electron/windows.ts`、`electron/main.ts`） | 窗口、文件系统、托盘、菜单、更新、录音编排、所有 IPC handler |
| preload | `electron/preload.ts` | 只暴露白名单 API 给渲染层，不写业务逻辑 |
| 渲染进程 | `src/`（React + Vite） | UI 与交互；要能力调 preload 暴露的 API，不越界 |
| 原生辅助 | `electron/native/screencapturekit/`（Swift）、`electron/native/wgc-capture/`（C++） | 采集核心，独立可执行文件 |

- 背景与数据流先读 `.harness/docs/architecture-overview.md` 和 `technical-documentation/architecture/native-bridge.md`。
- 新窗口不要散落各模块：沿用 `electron/windows.ts` 的创建方式与 `webPreferences` 写法。

## IPC 与安全基线

- 进程边界不破坏：`contextIsolation: true`、`nodeIntegration: false` 不因方便关闭；渲染进程不直接持有 `ipcRenderer`、不监听任意通道。
- `electron/ipc/handlers.ts` 是 IPC handler 集中注册处；新通道沿用现有命名风格，并优先 `ipcMain.handle` / `ipcRenderer.invoke`。
- 主进程侧校验来自渲染层的参数（尤其是文件路径、外部 URL）；不信任渲染层输入。
- `webSecurity` 不关；外部链接用 `shell.openExternal` 交给系统浏览器。
- 渲染层 `innerHTML` 视为 XSS 入口，内容来自文件/网络时必须转义或改用安全渲染。
- 密钥不进代码、不进日志；`.env` 已 gitignore，只留 `.env.example`。

## 原生与平台差异

- 原生辅助与 Rust 合成器不随 `npm run dev` 重建；改 native 代码后，按 `AGENTS.md` 验证二进制不是旧的（`git` 提交与 `electron/native/bin/<platform>/` 目录时间/哈希），并跑 `technical-documentation/testing/manual-e2e-checklist.md` 对应项。
- 真实采集、权限、摄像头、托盘无法在 CI 里覆盖：没在真机跑过就写「未验证 + 需人工确认」，不要宣称完成。
- `process.platform` 条件分支必须在测试里固定平台（CI 只跑 Linux）；平台相关快捷键/路径差异收敛到明确模块，不散落业务代码。
- 原生模块或 Electron 版本变化时按 `AGENTS.md` 用 npm 走 `package-lock.json`，不用 bun/pnpm/yarn。

## 常见坑（沿用上游经验）

- 主进程阻塞会冻结所有窗口：大文件 IO、CPU 密集任务移出主进程。
- `app.getPath` / `app.dock` 等 API 注意 `app.whenReady` 时机与平台差异。
- 打包/构建命令慢：渲染层迭代用 `npm run build-vite`，完整 `npm run build` 只在验证发布产物时跑。
- 改用户可见文案要同步 `src/i18n/locales/` 全部 locale，并跑 `npm run i18n:check`。
