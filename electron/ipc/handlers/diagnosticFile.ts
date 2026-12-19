import fs from "node:fs/promises";
import os from "node:os";
import type { BrowserWindow } from "electron";
import { app } from "electron";
import { mainLogFile } from "../../diagnostics/main-log-file";
import { createZip } from "../../diagnostics/zip";
import { getInstallChannel } from "../../install-channel";
import { showSaveDialogOver } from "../../messageBox";

export interface DiagnosticHelperOutput {
	windows: string;
	mac: string;
	linux: string;
}

/**
 * Writes the diagnostic bundle a bug report needs, as a `.zip`: `diagnostic.json` with
 * app/OS facts, the native helpers' raw stdout/stderr (which is where `[stop-timing]` and
 * `encoder-selection` land — see nativeWindowsCaptureStop.ts) and the tail of the main
 * process's log, next to that log's files whole (`main.log`, and `main.old.log` once it
 * has rotated), which reach back into earlier launches. Shared by the renderer's IPC call and
 * the menu/tray "Save Diagnostics" entry point in main.ts, which has no
 * renderer-side `projectState`/`logs` to offer and does not need to.
 */
export async function writeDiagnosticFile(
	payload: {
		error: string;
		stack?: string;
		projectState: unknown;
		logs: string[];
	},
	parent: BrowserWindow | null,
	helperOutput: DiagnosticHelperOutput,
) {
	// Owned by the requesting window: on macOS a sheet, which an app switch cannot bury (#1667).
	const { filePath, canceled } = await showSaveDialogOver(parent, {
		title: "Save Diagnostic File",
		defaultPath: `openscreen-diagnostic-${Date.now()}.zip`,
		filters: [{ name: "ZIP", extensions: ["zip"] }],
	});

	if (canceled || !filePath) return { success: false, canceled: true };

	const HELPER_OUTPUT_MAX_BYTES = 64 * 1024;
	const MAIN_PROCESS_LOGS_MAX_BYTES = 256 * 1024;
	const tail = (s: string, max: number) => (s.length <= max ? s : s.slice(s.length - max));
	// Read before `logFileError` below, so a failed read is reported in the same bundle.
	const logFiles = mainLogFile.readFiles();

	const diagnostic = {
		timestamp: new Date().toISOString(),
		appVersion: app.getVersion(),
		platform: process.platform,
		arch: process.arch,
		// The same fact the About box leads with, and for the same reason: it is what
		// explains why a copy does or does not offer an update check. This file is the
		// artifact users actually attach, so it must not be the one that omits it.
		channel: getInstallChannel(),
		osRelease: os.release(),
		osVersion: os.version(),
		totalMemoryMB: Math.round(os.totalmem() / 1024 / 1024),
		nodeVersion: process.versions.node,
		electronVersion: process.versions.electron,
		chromeVersion: process.versions.chrome,
		error: payload.error,
		stack: payload.stack,
		projectState: payload.projectState,
		recentLogs: payload.logs,
		helperOutput: {
			windows: tail(helperOutput.windows, HELPER_OUTPUT_MAX_BYTES),
			mac: tail(helperOutput.mac, HELPER_OUTPUT_MAX_BYTES),
			linux: tail(helperOutput.linux, HELPER_OUTPUT_MAX_BYTES),
		},
		mainProcessLogs: mainLogFile.readTail(MAIN_PROCESS_LOGS_MAX_BYTES),
		logFile: mainLogFile.filePath,
		logFileError: mainLogFile.lastError,
	};

	try {
		const json = Buffer.from(JSON.stringify(diagnostic, null, 2), "utf-8");
		await fs.writeFile(filePath, createZip([{ name: "diagnostic.json", data: json }, ...logFiles]));
		return { success: true, path: filePath };
	} catch (error) {
		console.error("Failed to write diagnostic file:", error);
		return { success: false, error: String(error) };
	}
}
