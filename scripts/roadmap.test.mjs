import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderRoadmap, validateRoadmap } from "./roadmap.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "roadmap.mjs");
const FIXED_TODAY = "2026-12-19";

function item(overrides = {}) {
	return {
		id: "RM-001",
		title: "示例任务",
		status: "todo",
		priority: "P1",
		area: "recording",
		platforms: ["windows"],
		created: "2026-12-19",
		updated: "2026-12-19",
		verify: "在 Windows 实机走一遍并检查成片",
		...overrides,
	};
}

function roadmap(items = [item()]) {
	return { version: 1, items };
}

function errorsFor(overrides) {
	return validateRoadmap(roadmap([item(overrides)]), { today: FIXED_TODAY }).errors;
}

function tempRoot(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "roadmap-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function cli(root, args) {
	const result = spawnSync(process.execPath, [SCRIPT, ...args], {
		cwd: HERE,
		env: { ...process.env, ROADMAP_ROOT: root },
		encoding: "utf8",
	});
	return { code: result.status, out: result.stdout, err: result.stderr };
}

function readData(root) {
	return JSON.parse(fs.readFileSync(path.join(root, ".agents", "roadmap", "roadmap.json"), "utf8"));
}

test("validateRoadmap accepts a complete todo/doing/blocked/done set", () => {
	const data = roadmap([
		item(),
		item({ id: "RM-002", status: "doing", started: "2026-12-19" }),
		item({ id: "RM-003", status: "blocked", blocked: "等 Windows 设备" }),
		item({
			id: "RM-004",
			status: "done",
			started: "2026-12-18",
			created: "2026-12-17",
			updated: "2026-12-19",
			done: "2026-12-19",
			evidence: "在 Windows 11 实机录制并通过预览、暂停和导出检查",
		}),
	]);
	const report = validateRoadmap(data, { today: FIXED_TODAY });
	assert.deepEqual(report.errors, []);
	assert.equal(report.counts.todo, 1);
	assert.equal(report.counts.doing, 1);
	assert.equal(report.counts.blocked, 1);
	assert.equal(report.counts.done, 1);
});

test("validateRoadmap rejects missing/duplicate ids, bad enums, platforms and dates", () => {
	const duplicate = validateRoadmap(roadmap([item(), item()]), { today: FIXED_TODAY });
	assert.ok(duplicate.errors.some((line) => line.includes("id 重复")));

	assert.ok(errorsFor({ id: "1" }).some((line) => line.includes("RM-001")));
	assert.ok(errorsFor({ status: "doing" }).some((line) => line.includes("started")));
	assert.ok(errorsFor({ status: "blocked" }).some((line) => line.includes("blocked")));
	assert.ok(
		errorsFor({ status: "todo", started: "2026-12-19" }).some((line) =>
			line.includes("不应带 started"),
		),
	);
	assert.ok(
		errorsFor({ status: "done", done: "2026-12-19" }).some((line) => line.includes("evidence")),
	);
	assert.ok(
		errorsFor({ status: "done", done: "2026-12-19", evidence: "未验证" }).some((line) =>
			line.includes("未验证"),
		),
	);
	assert.ok(
		errorsFor({
			status: "done",
			done: "2026-12-19",
			evidence: "还没有验证，等后续处理",
		}).some((line) => line.includes("未验证")),
	);
	assert.ok(errorsFor({ platforms: ["all", "windows"] }).some((line) => line.includes("all")));
	assert.ok(errorsFor({ platforms: ["ios"] }).some((line) => line.includes("非法值")));
	assert.ok(errorsFor({ area: "Recording UI" }).some((line) => line.includes("area")));
	assert.ok(errorsFor({ priority: "P9" }).some((line) => line.includes("priority")));
	assert.ok(errorsFor({ updated: "2026-12-18" }).some((line) => line.includes("updated")));
	assert.ok(errorsFor({ source: "" }).some((line) => line.includes("source")));
	assert.ok(errorsFor({ verify: "" }).some((line) => line.includes("verify")));
});

test("validateRoadmap warns on stale doing/blocked without failing", () => {
	const data = roadmap([
		item({
			id: "RM-001",
			status: "doing",
			created: "2026-11-01",
			started: "2026-11-01",
			updated: "2026-11-01",
		}),
		item({
			id: "RM-002",
			status: "blocked",
			started: "2026-10-01",
			updated: "2026-10-01",
			created: "2026-10-01",
			blocked: "等设备",
		}),
	]);
	const report = validateRoadmap(data, { today: FIXED_TODAY });
	assert.deepEqual(report.errors, []);
	assert.equal(report.warnings.length, 2);
	assert.ok(report.warnings[0].includes("doing"));
	assert.ok(report.warnings[1].includes("blocked"));
});

test("validateRoadmap accepts dropped items with a reason and rejects conflicting fields", () => {
	const report = validateRoadmap(
		roadmap([
			item({
				status: "dropped",
				started: "2026-12-19",
				dropped: "2026-12-28 范围决定：不再做该方向",
			}),
		]),
		{ today: FIXED_TODAY },
	);
	assert.deepEqual(report.errors, []);
	assert.equal(report.counts.dropped, 1);
	assert.ok(errorsFor({ status: "dropped" }).some((line) => line.includes("dropped 原因")));
	assert.ok(
		errorsFor({ status: "dropped", dropped: "不做", blocked: "等待中" }).some((line) =>
			line.includes("不应带 blocked"),
		),
	);
	assert.ok(
		errorsFor({ status: "dropped", dropped: "不做", evidence: "证据" }).some((line) =>
			line.includes("不应带 evidence"),
		),
	);
});

test("renderRoadmap outputs deterministic Markdown and escapes pipes", () => {
	const data = roadmap([
		item({ id: "RM-002", priority: "P0", title: "先做这个 | 带竖线" }),
		item({ id: "RM-001", priority: "P2" }),
		item({
			id: "RM-003",
			status: "done",
			done: "2026-12-19",
			updated: "2026-12-19",
			evidence: "实机验收通过",
		}),
		item({
			id: "RM-004",
			status: "dropped",
			dropped: "2026-12-28 范围决定：不再需要",
			updated: "2026-12-28",
		}),
	]);
	const first = renderRoadmap(data);
	assert.equal(first, renderRoadmap(data));
	assert.ok(first.includes("## 未完成（2）"));
	assert.ok(first.includes("## 已完成（1）"));
	assert.ok(first.includes("## 不做 / 已取消（1）"));
	assert.ok(first.indexOf("| RM-002 |") < first.indexOf("| RM-001 |"));
	assert.ok(first.includes("先做这个 \\| 带竖线"));
	assert.ok(first.includes("实机验收通过"));
	assert.ok(first.includes("2026-12-28 范围决定：不再需要"));
	assert.ok(first.includes("共 4 项：未完成 2，已完成 1，不做 1。"));
	assert.ok(first.includes("不要手改"));
});

test("CLI lifecycle: add, list, start, block, done, reopen, edit, check", (t) => {
	const root = tempRoot(t);

	assert.equal(cli(root, ["check"]).code, 1);
	const added = cli(root, [
		"add",
		"Windows 实机验证",
		"--verify",
		"在 Windows 上录制并核对成片",
		"--priority",
		"P1",
		"--area",
		"recording",
		"--platform",
		"windows",
		"--source",
		"commit abc123",
	]);
	assert.equal(added.code, 0, added.err);
	assert.ok(added.out.includes("RM-001"));
	assert.equal(cli(root, ["check"]).code, 0);

	let listed = cli(root, ["list"]);
	assert.equal(listed.code, 0);
	assert.ok(listed.out.includes("RM-001"));
	assert.ok(listed.out.includes("Windows 实机验证"));

	assert.equal(cli(root, ["start", "RM-001"]).code, 0);
	assert.equal(readData(root).items[0].status, "doing");
	assert.ok(readData(root).items[0].started);

	assert.equal(cli(root, ["block", "RM-001", "--reason", "等设备"]).code, 0);
	assert.equal(readData(root).items[0].status, "blocked");
	assert.ok(cli(root, ["list"]).out.includes("等设备"));
	assert.equal(cli(root, ["start", "RM-001"]).code, 0);
	assert.equal(readData(root).items[0].status, "doing");
	assert.equal(readData(root).items[0].blocked, undefined);

	const unverified = cli(root, ["done", "RM-001", "--evidence", "未验证"]);
	assert.equal(unverified.code, 1);
	assert.ok(unverified.err.includes("未验证"));
	assert.equal(readData(root).items[0].status, "doing");

	const done = cli(root, [
		"done",
		"RM-001",
		"--evidence",
		"Windows 11 实机录制通过，暂停/恢复与导出核对正常",
	]);
	assert.equal(done.code, 0, done.err);
	assert.equal(readData(root).items[0].status, "done");
	assert.equal(cli(root, ["list"]).code, 0);
	assert.equal(cli(root, ["list"]).out.includes("Windows 实机验证"), false);
	assert.equal(cli(root, ["list", "--all"]).out.includes("Windows 实机验证"), true);

	const reopened = cli(root, ["reopen", "RM-001", "--reason", "发现回归"]);
	assert.equal(reopened.code, 0, reopened.err);
	const reopenedItem = readData(root).items[0];
	assert.equal(reopenedItem.status, "todo");
	assert.equal(reopenedItem.done, undefined);
	assert.equal(reopenedItem.evidence, undefined);
	assert.equal(reopenedItem.started, undefined);

	assert.equal(
		cli(root, [
			"edit",
			"RM-001",
			"--priority",
			"P0",
			"--title",
			"改后的标题",
			"--verify",
			"重新验收",
		]).code,
		0,
	);
	assert.equal(readData(root).items[0].priority, "P0");
	assert.equal(readData(root).items[0].title, "改后的标题");

	const second = cli(root, ["add", "第二个任务", "--verify", "完成检查", "--platform", "macos"]);
	assert.equal(second.code, 0, second.err);
	assert.ok(second.out.includes("RM-002"));

	const filtered = cli(root, ["list", "--platform", "windows"]);
	assert.ok(filtered.out.includes("RM-001"));
	assert.equal(filtered.out.includes("RM-002"), false);
	const json = cli(root, ["list", "--json"]);
	assert.equal(JSON.parse(json.out).length, 2);

	assert.equal(cli(root, ["show", "RM-001"]).code, 0);
	assert.equal(cli(root, ["start", "RM-999"]).code, 1);
	assert.equal(cli(root, ["add", "缺验收"]).code, 1);
	assert.equal(cli(root, ["list", "--bogus"]).code, 1);
});

test("CLI drops an item without marking it done and can reopen it", (t) => {
	const root = tempRoot(t);
	assert.equal(cli(root, ["add", "不做的方向", "--verify", "范围决定后不再验收"]).code, 0);
	assert.equal(cli(root, ["start", "RM-001"]).code, 0);
	assert.equal(cli(root, ["drop", "RM-001", "--reason", "短"]).code, 1);
	const dropped = cli(root, [
		"drop",
		"RM-001",
		"--reason",
		"2026-12-28 范围决定：用户确认已有替代方案，不再做",
	]);
	assert.equal(dropped.code, 0, dropped.err);
	const stored = readData(root).items[0];
	assert.equal(stored.status, "dropped");
	assert.ok(stored.dropped.includes("范围决定"));
	assert.equal(stored.done, undefined);
	assert.equal(stored.evidence, undefined);
	assert.equal(cli(root, ["list"]).out.includes("不做"), false);
	assert.ok(cli(root, ["list", "--all"]).out.includes("不做"));
	assert.equal(cli(root, ["start", "RM-001"]).code, 1);

	const reopened = cli(root, ["reopen", "RM-001", "--reason", "需求回来了"]);
	assert.equal(reopened.code, 0, reopened.err);
	assert.equal(readData(root).items[0].status, "todo");
	assert.equal(readData(root).items[0].dropped, undefined);
});

test("CLI check fails when generated ROADMAP.md is out of sync, render fixes it", (t) => {
	const root = tempRoot(t);
	assert.equal(cli(root, ["add", "同步检查", "--verify", "检查生成视图"]).code, 0);
	const dataPath = path.join(root, ".agents", "roadmap", "roadmap.json");
	const data = readData(root);
	data.items[0].title = "手动改标题";
	fs.writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");

	const stale = cli(root, ["check"]);
	assert.equal(stale.code, 1);
	assert.ok(stale.err.includes("不同步"));
	assert.equal(cli(root, ["render"]).code, 0);
	assert.equal(cli(root, ["check"]).code, 0);
	assert.ok(
		fs
			.readFileSync(path.join(root, ".agents", "roadmap", "ROADMAP.md"), "utf8")
			.includes("手动改标题"),
	);
});
