# 交接：Bluer Screen 改名基础

scope: project:openscreen
state: 待验收
receiver: agent
owner: opencode · 2026-12-17

## 目标

- 做完：在遵守 MIT 与保留技术兼容标识的前提下，把项目对外身份改为独立维护的 **Bluer Screen**，并落盘本地 AI 机制入口；验收：产品身份、构建产物名、文案、归属文档与插件测试通过检查。

## 现在在哪

| 文件 | 进度 | 未保存的判断 |
|---|---|---|
| `/Users/bluer/Documents/_terminal/openscreen/package.json`、`/Users/bluer/Documents/_terminal/openscreen/electron-builder.json5`、`/Users/bluer/Documents/_terminal/openscreen/electron/about.ts`、`/Users/bluer/Documents/_terminal/openscreen/electron/update-checker.ts`、`/Users/bluer/Documents/_terminal/openscreen/NOTICE.md`、`/Users/bluer/Documents/_terminal/openscreen/LICENSE`、`/Users/bluer/Documents/_terminal/openscreen/README.md`、`/Users/bluer/Documents/_terminal/openscreen/plugin/tests/plugin-capture.test.mjs` | 已改，未提交：产品身份、112 个 locale、构建产物名、metainfo/Flatpak、workflow、归属文档与插件测试迁移 | 图标与截图、`website`、`site`、签名与商店身份、`.openscreen` 扩展名、环境变量、CLI、MCP、userData 故意未改；AppX publisher 仍是占位值 |

## 已验证

| 命令 | 结果（关键行） |
|---|---|
| `npm run docs:check`；`npm run i18n:check`；`npx tsc --noEmit`；`npx tsc -p tsconfig.test.json --noEmit`；`xmllint` | `check-docs: OK (37 files)`；i18n 通过；两套 tsc 通过；`XML_OK`；本次改动文件 Biome 通过 |
| `npx vitest --run`（about、star-prompt、update-checker、update-notice、HomeWindow、appimage-updates）；`npm run test:plugin` | `Test Files 6 passed (6) · Tests 77 passed (77)`；`tests 13 · pass 13 · fail 0`（当轮结果；未跑 electron-builder 实包与人工 e2e） |

## 下一步

| # | 动作（能直接开始做） | 产出 |
|---|---|---|
| 1 | 用户确认后只挑本会话改名文件提交，勿带并行会话改动；后续替换图标/托盘/截图、确认域名仓库、填 AppX 身份并迁移 `website` | 提交与品牌后续 |

## 不要做

| 别做 | 原因 |
|---|---|
| 删除 `LICENSE`、`THIRD-PARTY-NOTICES.md` 或上游版权行；盲目全量替换 `openscreen` 技术标识；未获同意就 commit/push | MIT 合规、兼容性与全局规则 |

## 落点

- `/Users/bluer/Documents/_terminal/openscreen/NOTICE.md`、`/Users/bluer/Documents/_terminal/openscreen/README.md`、`/Users/bluer/Documents/_terminal/openscreen/electron-builder.json5` —— 改名与归属边界
- `/Users/bluer/Documents/_terminal/openscreen/.agents/README.md`、`/Users/bluer/Documents/_terminal/openscreen/.agents/handoff/CURRENT.md` —— 本地 AI 机制入口与交接
