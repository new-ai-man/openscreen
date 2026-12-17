import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { BrowserWindow, ipcMain } from "electron";
import { findMacScreenAccessHelperPath } from "./native-bridge/screen/macScreenAccess";

/**
 * Live system-audio level for the HUD's system-audio tile.
 *
 * The renderer cannot sample system audio on macOS: Chromium exposes no output-device
 * capture, and a display-media request would raise a picker. The capture helper already
 * owns a Core Audio process tap for recorded system audio, so it also serves a small
 * `--system-audio-meter` mode that prints `system-audio-level` events. This module owns
 * that one child process and fans its readings out to the windows.
 */

let meterProcess: ChildProcessWithoutNullStreams | null = null;

function broadcastLevel(level: number): void {
	for (const window of BrowserWindow.getAllWindows()) {
		try {
			if (!window.isDestroyed()) {
				window.webContents.send("system-audio-level", level);
			}
		} catch {
			// A window tearing down mid-broadcast must not stop the others.
		}
	}
}

export function stopSystemAudioMeter(): void {
	const proc = meterProcess;
	if (!proc) {
		return;
	}
	meterProcess = null;
	try {
		proc.stdin.end();
		proc.kill("SIGTERM");
	} catch {
		// Already gone.
	}
	broadcastLevel(0);
}

function parseMeterLine(line: string): void {
	const trimmed = line.trim();
	if (!trimmed) {
		return;
	}
	try {
		const event = JSON.parse(trimmed) as { event?: unknown; level?: unknown };
		if (event.event !== "system-audio-level" || typeof event.level !== "number") {
			return;
		}
		const safe = Number.isFinite(event.level) ? Math.min(100, Math.max(0, event.level)) : 0;
		broadcastLevel(safe);
	} catch {
		// Helper diagnostics and warnings are not JSON events.
	}
}

function startSystemAudioMeter(): { supported: boolean } {
	if (process.platform !== "darwin") {
		return { supported: false };
	}
	if (meterProcess) {
		return { supported: true };
	}

	const helperPath = findMacScreenAccessHelperPath();
	if (!helperPath) {
		return { supported: false };
	}

	const proc = spawn(helperPath, ["--system-audio-meter"], {
		stdio: ["pipe", "pipe", "pipe"],
	});
	meterProcess = proc;
	let lineBuffer = "";
	const drain = (chunk: Buffer) => {
		lineBuffer += chunk.toString();
		const lines = lineBuffer.split(/\r?\n/);
		lineBuffer = lines.pop() ?? "";
		for (const line of lines) {
			parseMeterLine(line);
		}
	};
	proc.stdout.on("data", drain);
	proc.stderr.on("data", drain);
	const finish = () => {
		if (meterProcess === proc) {
			meterProcess = null;
			broadcastLevel(0);
		}
	};
	proc.once("error", finish);
	proc.once("close", finish);
	return { supported: true };
}

export function registerSystemAudioMeterIpc(): void {
	ipcMain.removeHandler("system-audio-meter:set");
	ipcMain.handle("system-audio-meter:set", (_event, enabled: unknown) => {
		if (enabled === true) {
			return startSystemAudioMeter();
		}
		stopSystemAudioMeter();
		return { supported: process.platform === "darwin" };
	});
}
