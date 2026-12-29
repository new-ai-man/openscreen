# 项目路线图 / 待办（`.agents/roadmap/`）

本目录是 **Bluer Screen 未完成事项的唯一真源**。以后不管是人还是另一个 AI 接手，都先看这里，不再靠聊天记录、提交信息或散落的 TODO 猜。

## 文件

| 文件 | 作用 | 谁来改 |
|---|---|---|
| `roadmap.json` | 唯一真源（机器可读，字段严格校验） | 用 `scripts/roadmap.mjs` 改；手改后必须跑 `render` 并过校验 |
| `ROADMAP.md` | 人类/AI 可读视图（未完成 + 已完成 + 不做） | **不手改**，由 `node scripts/roadmap.mjs render` 生成 |
| `README.md` | 本说明 | 人工维护 |

门禁会把 `ROADMAP.md` 和 `roadmap.json` 做全文比对：只改 JSON 没重新生成会失败，防止视图和真源漂移。

## 一次完整的待办流程

```bash
# 1) 看现在还剩什么（默认只列未完成，按优先级排序）
node scripts/roadmap.mjs list
node scripts/roadmap.mjs list --all          # 含已完成/不做
node scripts/roadmap.mjs show RM-001         # 单条详情
node scripts/roadmap.mjs list --status dropped  # 只看已取消/不做的历史项

# 2) 新任务 / 新缺口先登记；--verify 必填，写清怎么算验收通过
node scripts/roadmap.mjs add "Windows 实机验证相机效果" \
  --verify "在 Windows 上录制并检查预览、暂停恢复、导出时间轴" \
  --priority P1 --area recording --platform windows --source "commit abc123 / 来源文件"

# 3) 开工（todo 或 blocked → doing）
node scripts/roadmap.mjs start RM-001
node scripts/roadmap.mjs block RM-001 --reason "等 Windows 设备"

# 4) 只有真实验证通过才完成；evidence 要写实际结果
node scripts/roadmap.mjs done RM-001 \
  --evidence "Windows 11 实机录制通过，暂停/恢复、取消/重启和导出时间轴均已核对"

# 5) 发现回归 / 需要返工；不做也走 reopen 回待办
node scripts/roadmap.mjs reopen RM-001 --reason "发现暂停后相机不同步"

# 6) 范围决定不做 / 已被替代（不是完成，不能写 done）
node scripts/roadmap.mjs drop RM-001 --reason "2026-12-28 范围决定：已有替代方案，不做该方向"
```

其他命令：`edit RM-001 --priority P0 --title "…" --verify "…"` 修改字段；`check` 跑门禁体检；`render` 重新生成 `ROADMAP.md`（若手改过 JSON）；`list --platform windows` 只看适用于 Windows 的项（`all` 也算）；`list --json` 输出机器可读列表。也可以用 `npm run roadmap -- list`。

## 字段与规则

| 字段 | 规则 |
|---|---|
| `id` | `RM-001` 形式，脚本自动递增；不复用 |
| `title` | 必填，不写空话 |
| `status` | `todo`（待办）/ `doing`（进行中）/ `blocked`（阻塞）/ `dropped`（不做/已取消）/ `done`（已完成） |
| `priority` | `P0` 立即处理（阻塞/核心回归）· `P1` 下一批（含待验收）· `P2` 排期 · `P3` 评估/以后 |
| `area` | 小写字母/数字/连字符，如 `recording`、`editor`、`effects`、`teleprompter`、`release`、`general` |
| `platforms` | 非空数组：`all` 或 `windows`、`macos`、`linux` 的任意组合（`all` 不能和其他混用） |
| `verify` | 必填，验收方式；写清怎么判断真假 |
| `source` | 可选，来源/关联文件/提交；写了就不能为空 |
| `started` | `doing` 必填；`blocked`/`dropped`/`done` 可保留 |
| `blocked` | `blocked` 必填；其他状态不能带 |
| `dropped` | `dropped` 必填，写清为什么不做/范围决定；其他状态不能带 |
| `done` / `evidence` | 仅 `done` 拥有；`done` 是完成日期，`evidence` 必填 |

状态字段必须自洽（`todo` 不能带 `started`，`doing` 不能带 `blocked` 等）。脚本写入前和门禁都会检查。

### 完成（done）的铁律

- `evidence` 必须至少 8 个字符，写**实际发生的验证结果**（命令输出关键行、实机/手动操作结论），不能是 `无`、`TODO`、`待补` 等占位符。
- 含有 `未验证`、`未测试`、`待验证`、`待验收`、`存疑` 等字样的 evidence 会被拒绝：没验证就不算完成。
- 需要人工/实机验收而暂时无法验证的项，保持 `todo` / `doing` / `blocked`，把待验证动作写进 `verify` 和交接的「下一步」，不要标 `done`。
- 历史证据保留在 `done` 区块，不删除已完成项；返工用 `reopen` 会清掉完成字段，重新进入待办。
- **范围决定不做 / 已被替代** 用 `drop --reason "..."` 标为 `dropped`，进入「不做」区块保留历史，默认 `list` 和 `ROADMAP.md` 未完成区不显示；它不是完成，不能用来替代 `done`。之后需求回来用 `reopen` 恢复为待办。

### 陈旧提醒

`doing` 超过 14 天没有 `updated`、`blocked` 超过 30 天会给出 warning（不直接失败，但收尾时应该处理）：确认还在做就更新，不做了就如实改状态/重开。

## 门禁检查什么

`node scripts/roadmap.mjs check` 已登记在 `.agents/kit.json`，所以 `node scripts/check.mjs` 会跑。失败条件：

1. `roadmap.json` 不存在、JSON 解析失败或顶层结构错误；
2. 条目缺必填字段、ID 重复、枚举/平台/日期/area 非法；
3. 状态与字段矛盾（如 `doing` 缺 `started`、`done` 缺 `evidence`）；
4. `done` 的 `evidence` 为空/太短/占位符/含未验证或存疑字样；
5. `ROADMAP.md` 缺失或与 `roadmap.json` 渲染结果不一致（跑 `node scripts/roadmap.mjs render`）。

`start` / `block` / `done` / `drop` / `add` / `edit` / `reopen` 写入前同样校验，非法数据写不进文件。

## AI 接手约定

- 开始任何开发/调研前先 `node scripts/roadmap.mjs list`，不要在路线图之外偷偷开新坑；发现未登记的需求或已知差距，先用 `add` 登记并写清 `verify`。
- 动手前把对应项 `start`；无法继续就 `block --reason "..."`；真正的验收通过后 `done --evidence "..."`。
- 写会话交班时，在 `.agents/handoff/CURRENT.md` 头部加 `roadmap: RM-xxx`（多个用逗号，若无则写 `roadmap: 无`），「下一步」里直接写 RM 编号；先更新路线图，再写交接。
- 不要把待办只写进提交信息、聊天、`docs/` 散文或交接的 `下一步`：那些是上下文，**不是**待办真源。
- 技能入口：`.agents/skills/roadmap/SKILL.md`；常驻规则：根 `AGENTS.md` 与 `.agents/README.md`。
