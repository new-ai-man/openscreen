#!/usr/bin/env node
/**
 * Preflight for `npm run dev` and the packaging builds: make sure the local transcription
 * runtime is present in `electron/native/bin/<os>-<arch>/`.
 *
 * `whisper-stt-server` and its ggml/whisper shared libraries are gitignored build outputs.
 * A fresh checkout, a new machine, or a partial native directory leaves them missing — and
 * without this check the app starts anyway and only fails when the first automatic
 * transcription runs.
 *
 * This script never borrows binaries from another installed app. When the runtime is
 * missing for the current platform it builds it from this checkout's own sources via
 * `scripts/build-whisper-stt.sh` (cmake + a checkout of whisper.cpp), so the development
 * tree and the packaged build both own binaries built from their own revision. CI stages a
 * prebuilt artifact before packaging, in which case this check is a no-op.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN_ROOT = path.join(ROOT, "electron", "native", "bin");
const BUILD_SCRIPT = path.join(ROOT, "scripts", "build-whisper-stt.sh");

function binaryName() {
	return process.platform === "win32" ? "whisper-stt-server.exe" : "whisper-stt-server";
}

function nativeTag() {
	return `${process.platform}-${process.arch}`;
}

function isRuntimeFile(name) {
	if (name === binaryName()) return true;
	if (process.platform === "win32") return /^(ggml|whisper|parakeet).*\.dll$/i.test(name);
	return /^lib(whisper|ggml|parakeet).*\.(dylib|so)(\..*)?$/.test(name) || name.endsWith(".metal");
}

function runtimeFilesIn(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((entry) => {
		if (!isRuntimeFile(entry)) return false;
		try {
			const info = statSync(path.join(dir, entry));
			return info.isFile() || info.isSymbolicLink();
		} catch {
			return false;
		}
	});
}

function runtimeReady(dir) {
	if (!existsSync(path.join(dir, binaryName()))) return false;
	const files = runtimeFilesIn(dir);
	if (process.platform === "win32") {
		return files.some((name) => name.toLowerCase().endsWith(".dll"));
	}
	return (
		files.some((name) => name.startsWith("libwhisper")) &&
		files.some((name) => name.startsWith("libggml"))
	);
}

function runtimeDirs() {
	const tag = nativeTag();
	const dirs = [path.join(BIN_ROOT, tag)];
	// Windows on ARM runs the win32-x64 helper under emulation; there is no native arm64 build.
	// Keep the native tag first so a native helper wins when one becomes available.
	if (process.platform === "win32" && process.arch === "arm64") {
		dirs.push(path.join(BIN_ROOT, "win32-x64"));
	}
	return dirs;
}

const tag = nativeTag();
const targetDir = path.join(BIN_ROOT, tag);

if (runtimeDirs().some(runtimeReady)) {
	process.exit(0);
}

console.log(`[stt-runtime] 本地转写组件缺失（${tag}），开始从源码构建 whisper-stt-server…`);
const build = spawnSync("bash", [BUILD_SCRIPT], {
	cwd: ROOT,
	stdio: "inherit",
	env: process.env,
});

if (build.error) {
	console.error(
		`[stt-runtime] 无法启动构建脚本：${build.error.message}\n` +
			`  请确认已安装 bash/cmake 与编译工具链，然后运行：npm run build:whisper-binaries`,
	);
	process.exit(1);
}
if (build.status !== 0) {
	console.error(
		`[stt-runtime] 构建失败（退出码 ${build.status ?? "unknown"}）。\n` +
			`  请修复上面的构建错误，或手动运行：npm run build:whisper-binaries`,
	);
	process.exit(1);
}

if (!runtimeReady(targetDir)) {
	console.error(
		`[stt-runtime] 构建脚本已结束，但 ${path.relative(ROOT, targetDir)} 中仍缺少 ${binaryName()} 或配套动态库。`,
	);
	process.exit(1);
}

console.log(`[stt-runtime] whisper-stt-server 已构建并安装到 ${path.relative(ROOT, targetDir)}`);
