# 设计系统与界面规则（Bluer Screen）

改界面、设计稿、样式、主题或原型前先读，再动手：

1. `design/readme.md`（基础规范 + **EDITOR CONTROLS**）
2. `design/DESIGN.md`（色板/字体/间距/时间线语义）
3. 当前 app 事实以 `src/` 为准；设计文档与代码不一致时先确认再改，不照抄旧设计稿。

## Token（单一事实源）

- 运行时 token 源：`src/styles/design-tokens.css`（`src/App.tsx` 直接引入；主题切换在
  `src/hooks/useTheme.ts`，暗色是默认，`data-theme="dark"`，浅色靠 token 交换）。
- `design/tokens/v4.css` 只是它的再导出（给 `design/` 独立卡片/组件用），**不手改正文**；
  改完源文件跑 `node scripts/check-design.mjs --sync-tokens`。
- `src/index.css` 里的旧 shadcn HSL 变量（`--background`、`--foreground`、`--card` 等）是遗留兼容层，
  新代码不要新增依赖；与 v4 重名的 `--accent`、`--border`、`--muted` 等以 `design-tokens.css` 的
  `:root:root` 为准。
- 颜色、圆角、间距、字体、阴影、动效一律用 token：`var(--bg)`、`var(--surface-1)`、
  `var(--accent)`、`var(--danger)`、`var(--r-md)`、`var(--sp-2)` 等。
- **禁止新增硬编码 hex 颜色**（历史基线 `.agents/design-color-baseline.json` 覆盖
  `src/**/*.css` 全部，以及非测试 `src/**/*.{ts,tsx,js,jsx}` 的字符串/模板/JSX 文本字面量；
  注释与 issue 编号不计，只减不增）；确需新增时先确认理由，再跑
  `node scripts/check-design.mjs --update-baseline` 并在提交说明里写明。暗色/浅色都走 token，
  不按主题写死色值。

## 界面与文案

- 文案 sentence case、简洁、无 emoji；不写解释性 hint text；点了没用的选项隐藏，不要置灰摆着
  （`design/readme.md` 的 "EDITOR CONTROLS"）。
- 固定选项用 `ChoiceRow` 一键选择，不用下拉；设置是自由行，不套卡片；长列表（如翻译目标语言）
  才用选择器。
- 数字、时间码、代码用 Geist / Geist Mono；唯一品牌强调色是 emerald，克制使用（主要给录制 CTA、
  选中、焦点）。
- 时间线（对标 Oil Studio 的克制深色）：画布近黑，每类轨道一条固定行（annotation / speed /
  trim / zoom / audio）始终可见，空轨道显示快捷键提示而不是隐藏；片段卡片是深色中性卡片，
  内含视频缩略图胶片条与音频波形；lane pill 是深色 chip，只用 lane 色给边框、图标和少量底色
  着色（zoom 蓝、annotation 琥珀、speed 橙、trim 红、camera 紫）；playhead 紫罗兰。
- 图标用 Lucide，不混 emoji/icon font；品牌素材现状见 `design/readme.md` 的 "Brand mark"
  （旧标志继承自上游，新品牌标志未定稿前不要重画或改色）。

## 品牌与验证

- 产品名：**Bluer Screen**（`design/` 里上游遗留命名只在历史文件名/来源说明中保留）。
- 用户可见文案改动同步 `src/i18n/locales/` 并跑 `npm run i18n:check`（随 `node scripts/check.mjs`
  执行）。
- 交付前跑 `node scripts/check.mjs`；设计相关至少 `node scripts/check-design.mjs`（token 同步 /
  设计文档链接、反引号文件路径与大小写 / 硬编码颜色基线含非测试 TS/TSX 字符串）。
- 设计系统本体（上游来源、组件清单）以 `design/SKILL.md` 为技能入口；本仓库本地规则以本文件为准。
