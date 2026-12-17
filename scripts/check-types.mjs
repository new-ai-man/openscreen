#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * TypeScript 统一入口（本地门禁 / npm run typecheck / CI 共用）。
 *
 * 根 tsconfig 只看 app（src + electron），测试文件在 tsconfig.test.json；
 * 两边都过才算通过，避免测试文件里的类型错误只在 CI 才暴露。
 *
 * 用法：
 *   node scripts/check-types.mjs app
 *   node scripts/check-types.mjs tests
 *   node scripts/check-types.mjs all
 */
const ROOT = path.resolve(import.meta.dirname, "..");
const TSC = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
const MODES = {
	app: ["--noEmit"],
	tests: ["-p", "tsconfig.test.json", "--noEmit"],
};

if (!fs.existsSync(TSC)) {
	console.error(`✗ 找不到 TypeScript：${TSC}（先运行 npm install）`);
	process.exit(1);
}

const mode = process.argv[2] || "all";
const keys = mode === "all" ? Object.keys(MODES) : mode in MODES ? [mode] : null;
if (!keys) {
	console.error("用法：node scripts/check-types.mjs [app|tests|all]");
	process.exit(1);
}

let failed = 0;
for (const key of keys) {
	const started = Date.now();
	const r = spawnSync(process.execPath, [TSC, ...MODES[key]], {
		cwd: ROOT,
		stdio: "inherit",
		timeout: 300000,
	});
	if (r.error) {
		console.error(`✗ TypeScript (${key}) 启动失败：${r.error.message}`);
		failed++;
	} else if (r.status !== 0) {
		console.error(`✗ TypeScript (${key}) 未通过`);
		failed++;
	} else {
		console.log(`✓ TypeScript (${key})（${Date.now() - started}ms）`);
	}
}
process.exit(failed ? 1 : 0);
