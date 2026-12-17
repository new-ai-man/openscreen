# 交接：openscreen 美颜 + 虚拟头像 + 本地 AI 机制

scope: project:openscreen
state: 进行中
receiver: agent
owner: opencode · 2026-12-17

## 目标

- 做完：以 `/Users/bluer/Documents/_terminal/openscreen`（OpenScreen v2.5.0）为底座，先让用户本机跑起来对照体验，二次确认后最短时间实现美颜 5 参数 + 虚拟头像；验收：本地可运行，美颜/头像预览与导出一致，用户自测认可；本地 AI 机制已装好（`.agents/` 单一权威源 + 门禁 + 交接）。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen/.agents/`、`CLAUDE.md`、`scripts/check.mjs`、`scripts/handoff.mjs`、`scripts/sync-agent-entry.mjs`、`AGENTS.md`（顶部 +2 指针行）、`.gitignore`（放行 `.claude/rules/`） | 本地 AI 机制已配置并随本 commit 推到 `feat/glb-virtual-avatar`；原 `.handoff/` 已迁入本文件 | 上游正文保持不动，后续跟上游合并 |
| 头像实现 `crates/compositor/`、`electron/avatar-packs.ts`、`electron/preload.ts`、`electron/ipc/handlers.ts`、`src/lib/avatarPacks.ts`、`AvatarPackPicker.tsx`、`public/avatars/*.glb`、`locales/*/settings.json`；另见工作区未跟踪 `site/` | 头像已由并行会话提交 `3a12f5268` 并推到同分支（本会话未审改）；`site/` 是并行会话在建站点，未纳入本次提交 | 头像实测结果未知按未验证处理；`site/` 归属并行任务，别顺手动 |

## 已验证

| 命令 | 结果（贴输出原文关键行） |
|---|---|
| `node scripts/check.mjs` | `✓ 门禁全部通过（3 项）`（stub+入口指针、交接体检、check-docs 37 files） |
| `biome check .agents/kit.json AGENTS.md scripts/{check,handoff,sync-agent-entry}.mjs`；`git diff --stat AGENTS.md` | `Checked 4 files in 6ms. No fixes applied.`；`AGENTS.md | 2 +` |
| 头像实现本机运行 / tsc / vitest / lint / i18n / 导出对比 | **存疑**：本会话未跑，需按 AGENTS.md 补验 |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 验证头像实现：`npx tsc --noEmit` + `npx tsc -p tsconfig.test.json --noEmit` + 受影响 `npx vitest --run` + `npm run lint` + `npm run i18n:check`，再 `npm run dev` 实测录制→预览→导出 | 真实结果回填本交接 |
| 2 | 美颜按 `docs/oil-studio-gap.zh.md` 待用户拍板后从 M1 开工；决定 `site/` 与分支/PR 合并策略 | M0 契约 / PR |

## 不要做

| 别做 | 原因 |
|---|---|
| 未获用户同意就 `git push`、装依赖、改全局配置 | 规则要求先确认；`site/` 是并行会话未提交改动 |
| 重写上游 `AGENTS.md` 正文 / 手改 `.claude/rules/electron.md` / 把头像美颜当已验证 / 复制 Oil Studio 闭源资产或 logo | 上游同步会冲突；stub 是 `--write` 生成物；本会话未跑构建测试；合规与 MIT 品牌边界（gap 文档 §7） |

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/.agents/README.md`（本地机制入口+文档地图）、`.agents/kit.json`（配置唯一源）、`.agents/rules/electron.md`；`/Users/bluer/Documents/_terminal/openscreen/docs/oil-studio-gap.zh.md`（方案与体验清单）；`/Users/bluer/Documents/_terminal/openscreen/AGENTS.md`（上游命令与规范）
