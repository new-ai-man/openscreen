#!/usr/bin/env node
// Shortcut for launching the dev app with the test-friendly environment used by
// the manual E2E pass (visible HUD on macOS, app-owned source picker).
import { spawn } from "node:child_process";

const env = { ...process.env };
if (process.platform === "darwin") {
	env.OPENSCREEN_DISABLE_CONTENT_PROTECTION ??= "1";
	env.OPENSCREEN_MAC_SOURCE_PICKER ??= "legacy";
	delete env.OPENSCREEN_FORCE_CONTENT_PROTECTION;
	console.log(
		"[dev:test] macOS test mode: OPENSCREEN_DISABLE_CONTENT_PROTECTION=1, OPENSCREEN_MAC_SOURCE_PICKER=legacy",
	);
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const child = spawn(npm, ["run", "dev"], {
	stdio: "inherit",
	env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => child.kill(signal));
}

child.on("exit", (code, signal) => {
	if (signal) process.kill(process.pid, signal);
	else process.exit(code ?? 0);
});
