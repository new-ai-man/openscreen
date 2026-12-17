#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Biome 统一入口（本地门禁 / npm run lint / lint:fix 共用）。
 *
 * 直接通过 node 跑 `@biomejs/biome` 的 JS 包装，避免 Windows 下 .cmd 的差异。
 *
 * 用法：
 *   node scripts/check-lint.mjs check .
 *   node scripts/check-lint.mjs check --write .
 */
const ROOT = path.resolve(import.meta.dirname, "..");
const BIN = path.join(ROOT, "node_modules", "@biomejs", "biome", "bin", "biome");

if (!fs.existsSync(BIN)) {
	console.error(`✗ 找不到 Biome：${BIN}（先运行 npm install）`);
	process.exit(1);
}

const args = process.argv.slice(2);
const r = spawnSync(process.execPath, [BIN, ...(args.length ? args : ["check", "."])], {
	cwd: ROOT,
	stdio: "inherit",
});
if (r.error) {
	console.error(`✗ Biome 启动失败：${r.error.message}`);
	process.exit(1);
}
process.exit(r.status ?? 1);
