#!/usr/bin/env node
/**
 * 路线图 / 待办工具（项目唯一待办源）
 *
 * 真源：.agents/roadmap/roadmap.json
 * 视图：.agents/roadmap/ROADMAP.md（由本脚本 render 生成，不手改）
 *
 * 用法：node scripts/roadmap.mjs <命令> [参数]
 *   list [--status todo,doing,blocked,dropped,done,open,all] [--all]
 *        [--priority P0..P3] [--area <area>] [--platform windows|macos|linux] [--json]
 *   show <RM-001>
 *   add "标题" --verify "验收方式" [--priority P2] [--area general]
 *        [--platform all|windows,macos,linux] [--source "来源/关联文件"]
 *   start <RM-001>
 *   block <RM-001> --reason "卡点"
 *   done <RM-001> --evidence "实际验证结果（命令输出/手动操作结论）"
 *   drop <RM-001> --reason "为什么不做/范围决定"
 *   reopen <RM-001> [--reason "原因"]
 *   edit <RM-001> [--title "新标题"] [--priority P1] [--area recording]
 *        [--platform windows] [--verify "验收方式"] [--source "来源"]
 *   check
 *   render
 *
 * 规则：完成必须有 evidence；未验证/存疑/占位符不算证据；状态与字段必须自洽。
 * 可用环境变量 ROADMAP_ROOT 指向别的根目录（测试用），默认是仓库根。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const STATUSES = ["todo", "doing", "blocked", "dropped", "done"];
export const PRIORITIES = ["P0", "P1", "P2", "P3"];
export const PLATFORMS = ["all", "macos", "windows", "linux"];
export const STATUS_LABEL = {
	todo: "待办",
	doing: "进行中",
	blocked: "阻塞",
	dropped: "不做",
	done: "已完成",
};

const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };
const ID_RE = /^RM-\d{3,}$/;
const AREA_RE = /^[a-z][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER_EVIDENCE = /^(无|暂无|todo|tbd|n\/a|none|-+|待补|待验证|未完成)$/i;
const UNVERIFIED_EVIDENCE = /未验证|未测试|待验证|待验收|存疑|没验证|没有验证/i;
const DOING_STALE_DAYS = 14;
const BLOCKED_STALE_DAYS = 30;

export class CliError extends Error {}

export function resolveRoot() {
	return process.env.ROADMAP_ROOT ? path.resolve(process.env.ROADMAP_ROOT) : SCRIPT_ROOT;
}

export function today() {
	const d = new Date();
	const pad = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function validDate(value) {
	if (typeof value !== "string" || !DATE_RE.test(value)) return false;
	const parsed = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function daysBetween(from, to) {
	return Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000);
}

function hasText(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function paths(root) {
	const dir = path.join(root, ".agents", "roadmap");
	return { dir, data: path.join(dir, "roadmap.json"), view: path.join(dir, "ROADMAP.md") };
}

function emptyData() {
	return { version: 1, items: [] };
}

function readData(root) {
	const p = paths(root);
	if (!fs.existsSync(p.data)) {
		throw new CliError(`找不到路线图：${path.relative(root, p.data)}（先运行 add 创建）`);
	}
	let data;
	try {
		data = JSON.parse(fs.readFileSync(p.data, "utf8"));
	} catch (error) {
		throw new CliError(`路线图 JSON 解析失败：${error.message}`);
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) {
		throw new CliError("路线图 JSON 顶层必须是对象");
	}
	return data;
}

function validateEvidence(evidence) {
	if (!hasText(evidence)) return "done 必须写非空的 evidence（实际验证结果）";
	const text = evidence.trim();
	if (UNVERIFIED_EVIDENCE.test(text)) {
		return "evidence 含未验证/存疑字样，不能把未验证的项标为 done";
	}
	if (text.length < 8 || PLACEHOLDER_EVIDENCE.test(text)) {
		return "evidence 太短或只是占位符，请写清实际验证结果";
	}
	return "";
}

function validatePlatforms(platforms) {
	const errors = [];
	if (!Array.isArray(platforms) || !platforms.length) {
		return ["platforms 必须是非空数组"];
	}
	const seen = new Set();
	for (const platform of platforms) {
		if (typeof platform !== "string" || !PLATFORMS.includes(platform)) {
			errors.push(`platforms 含非法值：${String(platform)}（只能是 ${PLATFORMS.join(" / ")}）`);
		} else if (seen.has(platform)) {
			errors.push(`platforms 重复：${platform}`);
		}
		seen.add(platform);
	}
	if (seen.has("all") && seen.size > 1) errors.push("platforms 含 all 时不能再列其他平台");
	return errors;
}

/** 校验整份路线图数据，返回 errors / warnings / info。 */
export function validateRoadmap(data, { today: now = today() } = {}) {
	const errors = [];
	const warnings = [];
	const info = [];
	const counts = { todo: 0, doing: 0, blocked: 0, dropped: 0, done: 0 };

	if (!data || typeof data !== "object" || Array.isArray(data)) {
		return { errors: ["路线图顶层必须是对象"], warnings, info, counts };
	}
	if (data.version !== 1) errors.push(`version 必须是 1（当前：${JSON.stringify(data.version)}）`);
	if (!Array.isArray(data.items)) {
		return { errors: [...errors, "items 必须是数组"], warnings, info, counts };
	}

	const seen = new Set();
	data.items.forEach((item, index) => {
		const at = `items[${index}]${item && hasText(item.id) ? ` (${item.id})` : ""}`;
		if (!item || typeof item !== "object" || Array.isArray(item)) {
			errors.push(`${at}：必须是对象`);
			return;
		}

		if (typeof item.id !== "string" || !ID_RE.test(item.id)) {
			errors.push(`${at}：id 必须是 RM-001 这种格式`);
		} else if (seen.has(item.id)) {
			errors.push(`${at}：id 重复`);
		} else {
			seen.add(item.id);
		}

		if (!hasText(item.title)) errors.push(`${at}：title 不能为空`);

		if (!STATUSES.includes(item.status)) {
			errors.push(`${at}：status 必须是 ${STATUSES.join(" / ")}`);
		} else {
			counts[item.status]++;
		}
		if (!PRIORITIES.includes(item.priority)) {
			errors.push(`${at}：priority 必须是 ${PRIORITIES.join(" / ")}`);
		}
		if (typeof item.area !== "string" || !AREA_RE.test(item.area)) {
			errors.push(`${at}：area 必须是小写字母/数字/连字符（如 recording、effects）`);
		}
		for (const error of validatePlatforms(item.platforms)) errors.push(`${at}：${error}`);

		if (!validDate(item.created)) errors.push(`${at}：created 必须是 YYYY-MM-DD`);
		if (!validDate(item.updated)) errors.push(`${at}：updated 必须是 YYYY-MM-DD`);
		if (validDate(item.created) && validDate(item.updated) && item.updated < item.created) {
			errors.push(`${at}：updated 不能早于 created`);
		}

		if (!hasText(item.verify) || item.verify.trim().length < 4) {
			errors.push(`${at}：verify（验收方式）必填且不能太短`);
		}
		if (Object.hasOwn(item, "source") && !hasText(item.source)) {
			errors.push(`${at}：source 一旦出现就不能为空（不需要可删除该字段）`);
		}

		if (STATUSES.includes(item.status)) {
			if (item.status === "todo") {
				for (const key of ["started", "blocked", "done", "evidence"]) {
					if (Object.hasOwn(item, key)) errors.push(`${at}：todo 不应带 ${key}`);
				}
			} else if (item.status === "doing") {
				if (!validDate(item.started)) errors.push(`${at}：doing 必须有 started（YYYY-MM-DD）`);
				for (const key of ["blocked", "done", "evidence"]) {
					if (Object.hasOwn(item, key)) errors.push(`${at}：doing 不应带 ${key}`);
				}
			} else if (item.status === "blocked") {
				if (!hasText(item.blocked)) errors.push(`${at}：blocked 必须有 blocked 原因`);
				if (validDate(item.started) && item.started < item.created) {
					errors.push(`${at}：started 不能早于 created`);
				}
				for (const key of ["done", "evidence"]) {
					if (Object.hasOwn(item, key)) errors.push(`${at}：blocked 不应带 ${key}`);
				}
			} else if (item.status === "dropped") {
				if (!hasText(item.dropped)) errors.push(`${at}：dropped 必须有 dropped 原因`);
				if (validDate(item.started) && item.started < item.created) {
					errors.push(`${at}：started 不能早于 created`);
				}
				for (const key of ["blocked", "done", "evidence"]) {
					if (Object.hasOwn(item, key)) errors.push(`${at}：dropped 不应带 ${key}`);
				}
			} else if (item.status === "done") {
				if (!validDate(item.done)) {
					errors.push(`${at}：done 必须有 done 日期（YYYY-MM-DD）`);
				} else if (validDate(item.created) && item.done < item.created) {
					errors.push(`${at}：done 不能早于 created`);
				}
				const evidenceError = validateEvidence(item.evidence);
				if (evidenceError) errors.push(`${at}：${evidenceError}`);
				if (Object.hasOwn(item, "blocked")) errors.push(`${at}：done 不应带 blocked`);
				if (validDate(item.started) && item.started < item.created) {
					errors.push(`${at}：started 不能早于 created`);
				}
			}

			if (item.status === "doing" && validDate(item.updated)) {
				const age = daysBetween(item.updated, now);
				if (age > DOING_STALE_DAYS) {
					warnings.push(`${at}：doing 已 ${age} 天未更新，确认是否还活跃或改为 blocked`);
				}
			}
			if (item.status === "blocked" && validDate(item.updated)) {
				const age = daysBetween(item.updated, now);
				if (age > BLOCKED_STALE_DAYS) {
					warnings.push(`${at}：blocked 已 ${age} 天未更新，确认卡点是否仍成立`);
				}
			}
		}
	});

	info.push(
		`共 ${data.items.length} 项：待办 ${counts.todo} / 进行中 ${counts.doing} / 阻塞 ${counts.blocked} / 不做 ${counts.dropped} / 已完成 ${counts.done}`,
	);
	return { errors, warnings, info, counts };
}

function cell(value) {
	return String(value ?? "")
		.replace(/\|/g, "\\|")
		.replace(/\r?\n/g, " ")
		.trim();
}

function compareOpen(a, b) {
	return (
		(PRIORITY_ORDER[a.priority] ?? 99) - (PRIORITY_ORDER[b.priority] ?? 99) ||
		String(a.id).localeCompare(String(b.id))
	);
}

function compareDone(a, b) {
	return (
		String(b.done || "").localeCompare(String(a.done || "")) ||
		String(b.id).localeCompare(String(a.id))
	);
}

function compareDropped(a, b) {
	return (
		String(b.updated || "").localeCompare(String(a.updated || "")) ||
		String(b.id).localeCompare(String(a.id))
	);
}

/** 根据 JSON 数据生成可读 Markdown 视图（确定性输出）。 */
export function renderRoadmap(data) {
	const items = Array.isArray(data?.items) ? data.items : [];
	const open = items
		.filter((item) => item.status !== "done" && item.status !== "dropped")
		.sort(compareOpen);
	const done = items.filter((item) => item.status === "done").sort(compareDone);
	const dropped = items.filter((item) => item.status === "dropped").sort(compareDropped);
	const lines = [
		"# 路线图 / Roadmap",
		"",
		"> 本文件由 `node scripts/roadmap.mjs render` 根据 `roadmap.json` 生成，**不要手改**；改状态/条目请用 CLI。",
		">",
		"> 查看：`node scripts/roadmap.mjs list`（`list --all` 含已完成/不做） · 详情：`show RM-001`",
		'> 创建：`add "标题" --verify "怎么验收" --priority P1 --area recording --platform windows`',
		'> 推进：`start RM-001` / `block RM-001 --reason "卡点"` / `done RM-001 --evidence "实际验证结果"`',
		'> 不做：`drop RM-001 --reason "范围决定/原因"`（保留历史，不出现在默认列表）',
		"> 门禁：`node scripts/roadmap.mjs check`（已包含在 `node scripts/check.mjs`）",
		"",
	];
	if (!items.length) {
		lines.push("## 未完成（0）", "", "（暂无条目，用 `add` 创建第一条）", "");
		return `${lines.join("\n")}\n`;
	}

	lines.push(`## 未完成（${open.length}）`, "");
	if (!open.length) {
		lines.push("（无未完成项）", "");
	} else {
		lines.push(
			"| ID | 优先级 | 状态 | 领域 | 平台 | 标题 | 验收 | 更新 |",
			"|---|---|---|---|---|---|---|---|",
		);
		for (const item of open) {
			lines.push(
				`| ${cell(item.id)} | ${cell(item.priority)} | ${cell(STATUS_LABEL[item.status] || item.status)} | ${cell(item.area)} | ${cell(item.platforms.join(", "))} | ${cell(item.title)} | ${cell(item.verify)} | ${cell(item.updated)} |`,
			);
		}
		lines.push("");
	}

	lines.push(`## 已完成（${done.length}）`, "");
	if (!done.length) {
		lines.push("（无已完成项）", "");
	} else {
		lines.push(
			"| ID | 优先级 | 领域 | 平台 | 标题 | 完成 | 证据 |",
			"|---|---|---|---|---|---|---|",
		);
		for (const item of done) {
			lines.push(
				`| ${cell(item.id)} | ${cell(item.priority)} | ${cell(item.area)} | ${cell(item.platforms.join(", "))} | ${cell(item.title)} | ${cell(item.done)} | ${cell(item.evidence)} |`,
			);
		}
		lines.push("");
	}

	if (dropped.length) {
		lines.push(`## 不做 / 已取消（${dropped.length}）`, "");
		lines.push(
			"| ID | 优先级 | 领域 | 平台 | 标题 | 原因 | 更新 |",
			"|---|---|---|---|---|---|---|",
		);
		for (const item of dropped) {
			lines.push(
				`| ${cell(item.id)} | ${cell(item.priority)} | ${cell(item.area)} | ${cell(item.platforms.join(", "))} | ${cell(item.title)} | ${cell(item.dropped)} | ${cell(item.updated)} |`,
			);
		}
		lines.push("");
	}

	lines.push(
		"---",
		"",
		`共 ${items.length} 项：未完成 ${open.length}，已完成 ${done.length}，不做 ${dropped.length}。`,
	);
	return `${lines.join("\n")}\n`;
}

function renderJsonValue(value) {
	if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
		return `[${value.map((entry) => JSON.stringify(entry)).join(", ")}]`;
	}
	return JSON.stringify(value);
}

/** 写成与仓库 Biome 配置一致的 JSON（tabs；短字符串数组单行）。 */
function formatRoadmapJson(data) {
	const items = Array.isArray(data.items) ? data.items : [];
	const lines = ["{", `\t"version": ${JSON.stringify(data.version)},`, '\t"items": ['];
	items.forEach((item, itemIndex) => {
		lines.push("\t\t{");
		const entries = Object.entries(item);
		entries.forEach(([key, value], entryIndex) => {
			const comma = entryIndex < entries.length - 1 ? "," : "";
			lines.push(`\t\t\t${JSON.stringify(key)}: ${renderJsonValue(value)}${comma}`);
		});
		lines.push(`\t\t}${itemIndex < items.length - 1 ? "," : ""}`);
	});
	lines.push("\t]", "}");
	return `${lines.join("\n")}\n`;
}

function validateOrThrow(data) {
	const report = validateRoadmap(data);
	if (report.errors.length) {
		throw new CliError(
			`路线图校验未通过：\n${report.errors.map((line) => `  ✗ ${line}`).join("\n")}`,
		);
	}
	return report;
}

function writeRoadmap(root, data) {
	validateOrThrow(data);
	const p = paths(root);
	fs.mkdirSync(p.dir, { recursive: true });
	fs.writeFileSync(p.data, formatRoadmapJson(data), "utf8");
	fs.writeFileSync(p.view, renderRoadmap(data), "utf8");
}

function parsePlatforms(raw) {
	const list = String(raw)
		.split(",")
		.map((part) => part.trim().toLowerCase())
		.filter(Boolean);
	return [...new Set(list)];
}

function parseFlags(argv) {
	const positional = [];
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") {
			positional.push(...argv.slice(i + 1));
			break;
		}
		if (!arg.startsWith("--")) {
			positional.push(arg);
			continue;
		}
		const eq = arg.indexOf("=");
		if (eq > 0) {
			flags[arg.slice(2, eq)] = arg.slice(eq + 1);
			continue;
		}
		const key = arg.slice(2);
		const next = argv[i + 1];
		if (next !== undefined && !next.startsWith("--")) {
			flags[key] = next;
			i++;
		} else {
			flags[key] = true;
		}
	}
	return { positional, flags };
}

function rejectUnknown(flags, allowed) {
	for (const key of Object.keys(flags)) {
		if (!allowed.includes(key)) throw new CliError(`未知选项 --${key}`);
	}
}

function needFlag(flags, name) {
	const value = flags[name];
	if (typeof value !== "string" || !value.trim()) {
		throw new CliError(`缺少参数 --${name} "…"`);
	}
	return value.trim();
}

function optionalFlag(flags, name) {
	if (!Object.hasOwn(flags, name)) return undefined;
	const value = flags[name];
	if (typeof value !== "string" || !value.trim()) {
		throw new CliError(`参数 --${name} 需要一个非空值`);
	}
	return value.trim();
}

function checkChoice(value, allowed, label) {
	if (!allowed.includes(value)) {
		throw new CliError(`${label} 只能是 ${allowed.join(" / ")}`);
	}
	return value;
}

function checkArea(area) {
	if (!AREA_RE.test(area))
		throw new CliError("area 只能用小写字母/数字/连字符（如 recording、effects）");
	return area;
}

function checkPlatformArg(raw) {
	const platforms = parsePlatforms(raw);
	const errors = validatePlatforms(platforms);
	if (errors.length) throw new CliError(errors.join("；"));
	return platforms;
}

function findItem(data, id) {
	const normalized = String(id || "")
		.trim()
		.toUpperCase();
	const item = data.items.find((entry) => entry.id === normalized);
	if (!item)
		throw new CliError(`找不到路线图项：${id || "（空）"}（先跑 node scripts/roadmap.mjs list）`);
	return item;
}

function nextId(data) {
	const max = data.items.reduce((highest, item) => {
		const m = /^RM-(\d+)$/.exec(String(item.id));
		return m ? Math.max(highest, Number(m[1])) : highest;
	}, 0);
	return `RM-${String(max + 1).padStart(3, "0")}`;
}

function reportLines(report) {
	const lines = [];
	for (const line of report.info) lines.push(`  · ${line}`);
	for (const line of report.warnings) lines.push(`  ! ${line}`);
	for (const line of report.errors) lines.push(`  ✗ ${line}`);
	return lines;
}

function usage() {
	return `路线图 / 待办工具

用法：node scripts/roadmap.mjs <命令> [参数]
  list [--status todo,doing,blocked,dropped,done,open,all] [--all]
       [--priority P0..P3] [--area <area>] [--platform windows|macos|linux] [--json]
  show <RM-001>
  add "标题" --verify "验收方式" [--priority P2] [--area general]
       [--platform all|windows,macos,linux] [--source "来源/关联文件"]
  start <RM-001>
  block <RM-001> --reason "卡点"
  done <RM-001> --evidence "实际验证结果"
  drop <RM-001> --reason "为什么不做/范围决定"
  reopen <RM-001> [--reason "原因"]
  edit <RM-001> [--title "…"] [--priority P1] [--area recording]
       [--platform windows] [--verify "…"] [--source "…"]
  check
  render

文件：.agents/roadmap/roadmap.json（真源） / ROADMAP.md（生成视图）`;
}

function cmdList(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["status", "all", "priority", "area", "platform", "json"]);
	if (positional.length) throw new CliError("list 不接受位置参数");

	const data = readData(root);
	let items = data.items.slice();

	const statusRaw = typeof flags.status === "string" ? flags.status : flags.all ? "all" : "open";
	if (statusRaw !== "open" && statusRaw !== "all") {
		const wanted = statusRaw
			.split(",")
			.map((part) => part.trim())
			.filter(Boolean);
		if (!wanted.length) throw new CliError("--status 不能为空");
		for (const status of wanted) checkChoice(status, STATUSES, "--status");
		items = items.filter((item) => wanted.includes(item.status));
	} else if (statusRaw === "open") {
		items = items.filter((item) => item.status !== "done" && item.status !== "dropped");
	}

	if (flags.priority !== undefined) {
		const priority = typeof flags.priority === "string" ? flags.priority.trim().toUpperCase() : "";
		if (!PRIORITIES.includes(priority))
			throw new CliError(`--priority 只能是 ${PRIORITIES.join(" / ")}`);
		items = items.filter((item) => item.priority === priority);
	}
	if (flags.area !== undefined) {
		const area = typeof flags.area === "string" ? flags.area.trim().toLowerCase() : "";
		if (!area) throw new CliError("--area 不能为空");
		items = items.filter((item) => item.area === area);
	}
	if (flags.platform !== undefined) {
		const platform = typeof flags.platform === "string" ? flags.platform.trim().toLowerCase() : "";
		checkChoice(platform, PLATFORMS, "--platform");
		items = items.filter(
			(item) => item.platforms.includes("all") || item.platforms.includes(platform),
		);
	}

	items.sort((a, b) => {
		if (a.status === "done" && b.status === "done") return compareDone(a, b);
		if (a.status === "dropped" && b.status === "dropped") return compareDropped(a, b);
		return compareOpen(a, b);
	});

	if (flags.json) {
		out(JSON.stringify(items, null, 2));
		return 0;
	}
	if (!items.length) {
		out("没有符合条件的路线图项。");
		return 0;
	}
	for (const item of items) {
		out(
			`${item.id}  ${item.priority}  ${STATUS_LABEL[item.status]}  ${item.area}  ${item.platforms.join(",")}  ${item.title}`,
		);
		if (item.status === "done") {
			out(`    完成：${item.done} · ${item.evidence}`);
		} else if (item.status === "dropped") {
			out(`    不做：${item.dropped}`);
		} else {
			out(`    验收：${item.verify}`);
		}
		if (item.status === "blocked") out(`    阻塞：${item.blocked}`);
	}
	const openCount = data.items.filter(
		(item) => item.status !== "done" && item.status !== "dropped",
	).length;
	const doneCount = data.items.filter((item) => item.status === "done").length;
	const droppedCount = data.items.filter((item) => item.status === "dropped").length;
	out(
		`\n共 ${data.items.length} 项：未完成 ${openCount} / 已完成 ${doneCount} / 不做 ${droppedCount}（当前列出 ${items.length} 项）`,
	);
	return 0;
}

function cmdShow(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, []);
	if (positional.length !== 1) throw new CliError("用法：node scripts/roadmap.mjs show <RM-001>");
	const item = findItem(readData(root), positional[0]);
	out(`${item.id} · ${item.priority} · ${STATUS_LABEL[item.status]}`);
	out(`标题：${item.title}`);
	out(`领域：${item.area}`);
	out(`平台：${item.platforms.join(", ")}`);
	out(`创建：${item.created}  更新：${item.updated}`);
	out(`验收：${item.verify}`);
	if (item.source) out(`来源：${item.source}`);
	if (item.started) out(`开始：${item.started}`);
	if (item.blocked) out(`阻塞：${item.blocked}`);
	if (item.status === "dropped") out(`不做：${item.dropped}`);
	if (item.status === "done") {
		out(`完成：${item.done}`);
		out(`证据：${item.evidence}`);
	}
	return 0;
}

function cmdAdd(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["verify", "priority", "area", "platform", "source"]);
	const title = positional.join(" ").trim();
	if (!title) {
		throw new CliError(
			'用法：node scripts/roadmap.mjs add "标题" --verify "验收方式" [--priority P2]',
		);
	}
	const verify = needFlag(flags, "verify");
	const priority =
		flags.priority === undefined
			? "P2"
			: checkChoice(String(flags.priority).trim().toUpperCase(), PRIORITIES, "--priority");
	const area = checkArea(
		flags.area === undefined ? "general" : String(flags.area).trim().toLowerCase(),
	);
	const platforms = checkPlatformArg(flags.platform === undefined ? "all" : flags.platform);
	const source = optionalFlag(flags, "source");

	const p = paths(root);
	const data = fs.existsSync(p.data) ? readData(root) : emptyData();
	validateOrThrow(data);
	const date = today();
	const item = {
		id: nextId(data),
		title,
		status: "todo",
		priority,
		area,
		platforms,
		created: date,
		updated: date,
		verify,
	};
	if (source) item.source = source;
	data.items.push(item);
	writeRoadmap(root, data);
	out(`已创建 ${item.id}：${title}`);
	out(`下一步：node scripts/roadmap.mjs start ${item.id}`);
	return 0;
}

function cmdStart(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, []);
	if (positional.length !== 1) throw new CliError("用法：node scripts/roadmap.mjs start <RM-001>");
	const data = readData(root);
	const item = findItem(data, positional[0]);
	if (item.status === "done") {
		throw new CliError(`${item.id} 已完成；先 node scripts/roadmap.mjs reopen ${item.id} 再开始`);
	}
	if (item.status === "dropped") {
		throw new CliError(
			`${item.id} 已标记不做；先 node scripts/roadmap.mjs reopen ${item.id} --reason "原因"`,
		);
	}
	if (item.status === "doing") {
		out(`${item.id} 已经在进行中（started ${item.started}）`);
		return 0;
	}
	const date = today();
	item.status = "doing";
	item.started = item.started || date;
	delete item.blocked;
	item.updated = date;
	writeRoadmap(root, data);
	out(`已开始 ${item.id}：${item.title}`);
	return 0;
}

function cmdBlock(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["reason"]);
	if (positional.length !== 1)
		throw new CliError('用法：node scripts/roadmap.mjs block <RM-001> --reason "卡点"');
	const reason = needFlag(flags, "reason");
	const data = readData(root);
	const item = findItem(data, positional[0]);
	if (item.status === "done") throw new CliError(`${item.id} 已完成，不能标记阻塞`);
	if (item.status === "dropped") throw new CliError(`${item.id} 已标记不做，不能标记阻塞`);
	item.status = "blocked";
	item.blocked = reason;
	item.updated = today();
	writeRoadmap(root, data);
	out(`已标记阻塞 ${item.id}：${reason}`);
	return 0;
}

function cmdDone(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["evidence"]);
	if (positional.length !== 1) {
		throw new CliError('用法：node scripts/roadmap.mjs done <RM-001> --evidence "实际验证结果"');
	}
	const evidence = needFlag(flags, "evidence");
	const evidenceError = validateEvidence(evidence);
	if (evidenceError) throw new CliError(evidenceError);
	const data = readData(root);
	const item = findItem(data, positional[0]);
	if (item.status === "done") throw new CliError(`${item.id} 已经完成；需要重开用 reopen`);
	if (item.status === "dropped") throw new CliError(`${item.id} 已标记不做；需要重开用 reopen`);
	item.status = "done";
	item.done = today();
	item.evidence = evidence;
	delete item.blocked;
	item.updated = today();
	writeRoadmap(root, data);
	out(`已完成 ${item.id}：${item.title}`);
	out(`证据：${evidence}`);
	return 0;
}

function cmdDrop(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["reason"]);
	if (positional.length !== 1) {
		throw new CliError(
			'用法：node scripts/roadmap.mjs drop <RM-001> --reason "为什么不做/范围决定"',
		);
	}
	const reason = needFlag(flags, "reason");
	if (reason.length < 4) throw new CliError("--reason 太短，请写清范围决定或为什么不做");
	const data = readData(root);
	const item = findItem(data, positional[0]);
	if (item.status === "done") {
		throw new CliError(`${item.id} 已完成；如确需取消先 reopen 再 drop`);
	}
	if (item.status === "dropped") {
		out(`${item.id} 已标记不做（${item.dropped}）`);
		return 0;
	}
	item.status = "dropped";
	item.dropped = reason;
	delete item.blocked;
	delete item.done;
	delete item.evidence;
	item.updated = today();
	writeRoadmap(root, data);
	out(`已标记不做 ${item.id}：${reason}`);
	return 0;
}

function cmdReopen(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["reason"]);
	if (positional.length !== 1)
		throw new CliError('用法：node scripts/roadmap.mjs reopen <RM-001> [--reason "原因"]');
	const reason = optionalFlag(flags, "reason");
	const data = readData(root);
	const item = findItem(data, positional[0]);
	if (item.status !== "done" && item.status !== "dropped") {
		throw new CliError(`${item.id} 不是已完成/不做状态，无需 reopen`);
	}
	item.status = "todo";
	delete item.done;
	delete item.evidence;
	delete item.blocked;
	delete item.dropped;
	delete item.started;
	item.updated = today();
	writeRoadmap(root, data);
	out(`已重开 ${item.id}：${item.title}${reason ? `（${reason}）` : ""}`);
	return 0;
}

function cmdEdit(root, parsed, out) {
	const { positional, flags } = parsed;
	rejectUnknown(flags, ["title", "priority", "area", "platform", "verify", "source"]);
	if (positional.length !== 1)
		throw new CliError("用法：node scripts/roadmap.mjs edit <RM-001> [--title …] [--priority …]");
	const updates = {};
	if (flags.title !== undefined) {
		const title = needFlag(flags, "title");
		updates.title = title;
	}
	if (flags.priority !== undefined) {
		updates.priority = checkChoice(
			needFlag(flags, "priority").toUpperCase(),
			PRIORITIES,
			"--priority",
		);
	}
	if (flags.area !== undefined) updates.area = checkArea(needFlag(flags, "area").toLowerCase());
	if (flags.platform !== undefined)
		updates.platforms = checkPlatformArg(needFlag(flags, "platform"));
	if (flags.verify !== undefined) updates.verify = needFlag(flags, "verify");
	if (flags.source !== undefined) updates.source = needFlag(flags, "source");
	if (!Object.keys(updates).length)
		throw new CliError(
			"edit 至少需要改一个字段（--title/--priority/--area/--platform/--verify/--source）",
		);

	const data = readData(root);
	const item = findItem(data, positional[0]);
	Object.assign(item, updates);
	item.updated = today();
	writeRoadmap(root, data);
	out(`已更新 ${item.id}：${Object.keys(updates).join(", ")}`);
	return 0;
}

function cmdCheck(root, out, err) {
	const p = paths(root);
	if (!fs.existsSync(p.data)) {
		err(`✗ 找不到路线图：${path.relative(root, p.data)}（先运行 add 创建）`);
		return 1;
	}
	let data;
	try {
		data = readData(root);
	} catch (error) {
		err(`✗ ${error.message}`);
		return 1;
	}
	const report = validateRoadmap(data);
	if (!fs.existsSync(p.view)) {
		report.errors.push(
			`缺少生成视图 ${path.relative(root, p.view)}（跑 node scripts/roadmap.mjs render）`,
		);
	} else if (fs.readFileSync(p.view, "utf8") !== renderRoadmap(data)) {
		report.errors.push(
			`${path.relative(root, p.view)} 与 roadmap.json 不同步（跑 node scripts/roadmap.mjs render 重新生成，别手改视图）`,
		);
	}
	for (const line of reportLines(report)) {
		if (line.startsWith("  ✗")) err(line);
		else out(line);
	}
	if (report.errors.length) {
		err(`✗ 路线图体检未通过：${report.errors.length} 项错误`);
		return 1;
	}
	out("✓ 路线图体检通过");
	return 0;
}

function cmdRender(root, out) {
	const data = readData(root);
	validateOrThrow(data);
	const p = paths(root);
	fs.mkdirSync(p.dir, { recursive: true });
	fs.writeFileSync(p.view, renderRoadmap(data), "utf8");
	out(`已渲染：${path.relative(root, p.view)}`);
	return 0;
}

/** 运行 CLI；返回退出码（0 成功，1 失败）。 */
export function runCli(
	argv,
	{ root = resolveRoot(), out = console.log, err = console.error } = {},
) {
	const parsed = parseFlags(argv);
	const [command] = parsed.positional;
	const rest = { positional: parsed.positional.slice(1), flags: parsed.flags };
	if (!command || command === "help" || command === "--help" || command === "-h") {
		out(usage());
		return command ? 0 : 1;
	}
	try {
		switch (command) {
			case "list":
				return cmdList(root, rest, out);
			case "show":
				return cmdShow(root, rest, out);
			case "add":
				return cmdAdd(root, rest, out);
			case "start":
				return cmdStart(root, rest, out);
			case "block":
				return cmdBlock(root, rest, out);
			case "done":
				return cmdDone(root, rest, out);
			case "drop":
				return cmdDrop(root, rest, out);
			case "reopen":
				return cmdReopen(root, rest, out);
			case "edit":
				return cmdEdit(root, rest, out);
			case "check":
				rejectUnknown(rest.flags, []);
				if (rest.positional.length) throw new CliError("check 不接受位置参数");
				return cmdCheck(root, out, err);
			case "render":
				rejectUnknown(rest.flags, []);
				if (rest.positional.length) throw new CliError("render 不接受位置参数");
				return cmdRender(root, out);
			default:
				throw new CliError(`未知命令：${command}（运行 help 查看用法）`);
		}
	} catch (error) {
		if (error instanceof CliError) {
			err(`✗ ${error.message}`);
			return 1;
		}
		throw error;
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = runCli(process.argv.slice(2));
}
