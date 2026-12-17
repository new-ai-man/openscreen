#!/usr/bin/env node
/**
 * Build the macOS Objective-C N-API addon that bridges to AVFoundation's
 * system video-effects UI (`AVCaptureDevice showSystemUserInterface:`).
 *
 * Usage:
 *   node scripts/build-macos-video-effects-addon.mjs
 *
 * Output:
 *   electron/native/bin/darwin-<arch>/video_effects.node
 *   (darwin-arm64 for Apple Silicon, darwin-x64 for Intel)
 *
 * Requirements: macOS + Xcode Command Line Tools (clang). Node headers are
 * resolved from the running Node installation (mise's node@22.22.1 works);
 * override with NODE_INCLUDE_DIR if needed. This addon is macOS-only — other
 * platforms skip it and the TypeScript bridge degrades to a no-op.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "electron/native/video-effects/video_effects.mm");

if (process.platform !== "darwin") {
	console.log("[video-effects] skipping native addon build (macOS only)");
	process.exit(0);
}

function resolveNodeIncludeDir() {
	const candidates = [
		process.env.NODE_INCLUDE_DIR,
		join(dirname(process.execPath), "..", "include", "node"),
		"/opt/homebrew/include/node",
		"/usr/local/include/node",
	].filter(Boolean);
	for (const dir of candidates) {
		if (existsSync(join(dir, "node_api.h"))) return dir;
	}
	throw new Error(
		`node_api.h not found. Run with the project's Node (mise exec node@22.22.1 -- node ...) or set NODE_INCLUDE_DIR. Tried:\n  ${candidates.join("\n  ")}`,
	);
}

function targetArchs() {
	if (process.env.OPENSCREEN_VIDEO_EFFECTS_ARCHS) {
		return process.env.OPENSCREEN_VIDEO_EFFECTS_ARCHS.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
	}
	return process.arch === "arm64" ? ["arm64"] : ["x86_64"];
}

const includeDir = resolveNodeIncludeDir();
const archs = targetArchs();

for (const arch of archs) {
	const tag = arch === "arm64" ? "arm64" : "x64";
	const outDir = join(root, "electron/native/bin", `darwin-${tag}`);
	const outFile = join(outDir, "video_effects.node");
	mkdirSync(outDir, { recursive: true });

	const args = [
		"-x",
		"objective-c++",
		"-std=c++17",
		"-fobjc-arc",
		"-arch",
		arch,
		"-mmacosx-version-min=13.0",
		"-I",
		includeDir,
		"-bundle",
		"-undefined",
		"dynamic_lookup",
		"-framework",
		"AVFoundation",
		"-framework",
		"Foundation",
		"-o",
		outFile,
		source,
	];

	console.log(`[video-effects] compiling ${arch}: ${outFile}`);
	execFileSync("xcrun", ["clang++", ...args], { stdio: "inherit" });
	const size = statSync(outFile).size;
	console.log(`[video-effects] built ${outFile} (${size} bytes)`);
}
