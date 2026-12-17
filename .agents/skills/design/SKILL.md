---
name: design
description: 设计或修改 Bluer Screen 界面、样式、主题、设计稿或做 UI 评审时使用：先读设计系统与 token 规则，再改 src/ 生产代码或出静态原型。
---

# 设计（Bluer Screen）

1. 先读根 `AGENTS.md` 的技术栈/测试约定；本仓库是 Bluer Screen，基于 MIT 的 OpenScreen fork。
2. 读 `.agents/rules/design.md`（token 单一源、禁新增硬编码颜色（CSS 与非测试 TS/TSX 字符串均受基线约束）、选择控件/文案/时间线规则、验证命令）。
3. 读 `design/readme.md` 与 `design/DESIGN.md`；设计系统完整技能与组件库入口是 `design/SKILL.md`。
4. 产品代码是当前事实：运行时 token 源是 `src/styles/design-tokens.css`，`design/tokens/v4.css`
   只是再导出；旧 `design/*.html` 设计稿只作历史参考。
5. 改完 UI 跑 `node scripts/check-design.mjs`（已含在 `node scripts/check.mjs`）；改 token 后先跑
   `node scripts/check-design.mjs --sync-tokens`；用户可见文案跑 `npm run i18n:check`。
6. 做一次性原型：用 `design/styles.css` 与设计系统组件搭静态 HTML；不把设计稿代码直接复制进 `src/`。
