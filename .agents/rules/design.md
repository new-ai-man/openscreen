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
- **配置项说明统一（必须）**：录制模式 / 录制设置（`RecStage`）以及编辑器摄像头布局面板
  （`RightPanes` 的 `LayoutPane`）里的每一项可配置控件——开关、选择器、滑杆、分段选项、
  文件夹行等——都必须在标签旁带统一的说明入口：复用共用组件
  `src/components/ai-edition/v4/RecHelp.tsx`（不要各自再写一份）；点击弹层按
  「作用 / 适用场景 / 效果」三段展示。不允许只有标签，也不允许用普通 tooltip 代替
  `RecHelp`。同一摄像头外观项在录制设置和编辑器里使用同一个 `rec.help.<key>`。新增配置项时
  同一提交内补齐三件事：① 组件挂 `<RecHelp title={...} helpKey="..." />`；② 18 个 locale 的
  `editor.json` 中 `rec.help.<key>` 的 `what` / `when` / `effect` 三段文案
  （`npm run i18n:check` 必须通过）；③ 测试覆盖新增 `rec-help-<key>` 触发器。说明文案统一放
  `rec.help` 命名空间。
- 数字、时间码、代码用 Geist / Geist Mono；唯一品牌强调色是 emerald，克制使用（主要给录制 CTA、
  选中、焦点）。
- 时间线（对标 Oil Studio 的克制深色）：画布近黑，每类轨道一条固定行（annotation / speed /
  trim / zoom / audio）始终可见，空轨道显示快捷键提示而不是隐藏；片段卡片是深色中性卡片，
  内含视频缩略图胶片条与音频波形；lane pill 是深色 chip，只用 lane 色给边框、图标和少量底色
  着色（zoom 蓝、annotation 琥珀、speed 橙、trim 红、camera 紫）；playhead 紫罗兰。
- 图标用 Lucide，不混 emoji/icon font；品牌素材现状见 `design/readme.md` 的 "Brand mark"
  （旧标志继承自上游，新品牌标志未定稿前不要重画或改色）。

## 设置全流程通用（必须）

配置贯穿「录制前（录制设置 / 系统设置）→ 录制 → 录制后打开工程编辑」。同一个设置不能只在录制前能改、
打开工程后就找不到或变成另一套值。**在录制前或系统设置里新增一个功能设置时，必须先回答：它是否影响
成片或后期编辑？要不要在编辑器的对应面板也加上？加在哪里？** 这是新增设置类需求的必要思考步骤。

按设置性质分三类处理：

- **采集输入类（录制后已固化或只对采集有效）**：录制来源、摄像头/麦克风设备、清晰度、系统音频/麦克风
  开关、语音突出、倒计时、自动开始录制、保存文件夹、隐藏桌面图标等。这类只在录制前/系统设置配置，
  编辑器不重复提供控件；但必须在代码或文档里能说明为什么打开工程后无需再配，不能默认忘记。
- **成片外观 / 后期可调类**：摄像头美颜、摄像头形状与圆角、摄像头背景/模糊/壁纸、虚拟头像、光标表现、
  自动缩放、自动转写等。**录制前和打开工程后的编辑器都必须有对应配置入口**，入口放在贴合用途的编辑器
  面板（例如摄像头外观在右侧检查器「布局」面板）；两边使用同一套数据模型/映射与同一 `RecHelp` 说明
  （见下方「摄像头外观：单一模型与双向同步」）。录制前的值作为新工程初始值；编辑器里修改后要回写录制
  默认，下一次录制继续沿用。若某项只能先以简化形态出现在录制前，也必须把编辑器里的完整能力保留，并按
  共享模型做可预期的字段映射。
- **应用级偏好**：语言、主题、AI 模型、更新、权限等。属于全局设置，所有入口共用同一存储，编辑器顶栏/
  菜单里的入口要和系统设置保持一致。

新增或调整任何设置项时，同一提交内完成自检：

1. 这个设置是采集输入类、成片外观类还是应用级偏好？
2. 若它是成片外观/后期可调类，编辑器里有没有对应入口？位置是否合理？没有就补上，不能只加录制前。
3. 录制前配置能否正确成为打开工程的初始值？编辑器修改能否回写到录制默认/全局设置？
4. 两边是否共用同一数据模型、字段映射、`RecHelp` 说明和文案 key？
5. 测试是否覆盖录制前设置、导入/初始化、编辑器入口与同步？文案是否已补齐全部 locale 并通过
   `npm run i18n:check`？

**判断标准：一个会改变成片或后期可调结果的设置，如果只在录制设置里出现、打开工程后无法配置，视为
需求未完成。** 如果确认只属于采集阶段，也要写明原因，避免后续误加或误删。

## 摄像头外观：单一模型与双向同步（必须）

> **范围决定（2026-12-28）**：录制摄像头路径已定为本机 **MacBook 原生摄像头**（macOS AVFoundation / Center Stage，commit `cf7c8ee6b`；`52a0a0b91` 对齐相机外观），**人像质量不再迭代**。本节同步规则仍适用于已在维护的摄像头外观字段；但非用户明确要求，不要再新开美颜/虚拟头像/背景质量优化或 Windows/Linux 美颜/头像后端任务（RM-001、RM-005 已标 `dropped`）。

摄像头外观（美颜开关、摄像头形状/圆角、背景模式/模糊/壁纸、虚拟头像开关/大小/形象）
**只有一套共享模型**，禁止在录制设置和编辑器各自维护互不相通的字段、文案或映射：

- **唯一映射源**：`src/lib/cameraLook.ts`。它负责全局录制偏好
  （`electron/app-settings.ts` 的 `RecordingPreferences` / `recording-settings.json`）与工程
  编辑器设置（`src/lib/ai-edition/store/editorSettings.ts` 的 `document.legacyEditor`）之间的
  全部字段转换。组件和导入流程里不要再手写字段映射。
- **两个存储的职责（保留原功能）**：录制偏好是全局默认 / 下一次录制的起点；工程 `legacyEditor`
  是当前工程的摄像头外观（继续支持按工程保存、撤销重做、样式预设、AI 工具和导出）。两者必须
  保持同步，不能只改一边：
  - 录像导入新工程：`recordingImport.ts` 统一用 `editorLegacyCameraSeed` 初始化摄像头外观
    （含美颜开关与虚拟头像）。
  - 编辑器改外观：`useCameraLookSync`（挂在 `NewEditorShell`）把变化防抖写回录制偏好；打开工程
    只建立基线，不用旧工程覆盖录制默认。
  - 录制设置改外观：`RecStage` 的 `updatePrefs` 在存在打开工程时用
    `editorCameraLookPatchFromRecordingPatch` 同步当前工程。
- **两边能力一致**：录制设置和编辑器共有的摄像头外观项必须在两边都能配置并读同一套模型；新增
  摄像头外观功能时同一提交内补齐：共享 `CameraLook` 与映射、`RecordingPreferences`（类型/默认
  值/校验/持久化）、编辑器 `editorSettings`（类型/默认值/patch/读取）、两边 UI 与同一 `RecHelp`
  说明、`cameraLook` 映射单测与导入/同步测试。不要只加在录制设置或只加在编辑器。
- **编辑器独有能力不删减**：如矩形“原始”比例、透明抠像背景、五项美颜细项，继续保留在工程设置
  里；同步到录制偏好时按 `cameraLook.ts` 的映射可预期降级（如透明背景视为无背景），不允许
  为了同步删掉工程已有能力，也不允许让两个存储静默漂移。
- 改动后跑 `node scripts/check.mjs`，涉及文案时 `npm run i18n:check` 必须通过。

## 品牌与验证

- 产品名：**Bluer Screen**（`design/` 里上游遗留命名只在历史文件名/来源说明中保留）。
- 用户可见文案改动同步 `src/i18n/locales/` 并跑 `npm run i18n:check`（随 `node scripts/check.mjs`
  执行）。
- 交付前跑 `node scripts/check.mjs`；设计相关至少 `node scripts/check-design.mjs`（token 同步 /
  设计文档链接、反引号文件路径与大小写 / 硬编码颜色基线含非测试 TS/TSX 字符串）。
- 设计系统本体（上游来源、组件清单）以 `design/SKILL.md` 为技能入口；本仓库本地规则以本文件为准。
