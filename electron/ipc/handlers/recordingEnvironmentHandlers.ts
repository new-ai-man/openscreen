import fs from "node:fs/promises";
import { BrowserWindow, ipcMain, shell, systemPreferences } from "electron";
import { mainT } from "../../i18n";
import { getRecordingsDirInfo, RECORDINGS_DIR, setRecordingsDir } from "../../main";
import { showOpenDialogOver } from "../../messageBox";
import {
	isMacCursorHelperUnavailable,
	requestMacCursorAccessibilityAccess,
} from "../../native-bridge/cursor/recording/macNativeCursorRecordingSession";
import { getMacPermissions } from "../../permissions";
import { recordingStorageProblem } from "../../recording/diskSpaceCheck";
import { isWindowsUpdatePending, WINDOWS_UPDATE_PENDING_MESSAGE } from "../../windows-update";

export function registerRecordingEnvironmentHandlers() {
	ipcMain.handle("check-recording-storage", async () => {
		if (isWindowsUpdatePending()) {
			return { success: false, error: WINDOWS_UPDATE_PENDING_MESSAGE };
		}
		const problem = await recordingStorageProblem(RECORDINGS_DIR);
		if (!problem) return { success: true };
		if (problem.kind === "unavailable") {
			return {
				success: false,
				error: mainT("dialogs", "recording.folderUnavailable", { path: RECORDINGS_DIR }),
			};
		}
		const availableMb = Math.max(0, Math.floor(problem.availableBytes / (1024 * 1024)));
		return {
			success: false,
			error: mainT("dialogs", "recording.lowDiskSpace", { availableMb }),
		};
	});

	ipcMain.handle("get-recordings-dir", () => getRecordingsDirInfo());

	// The folder comes from the native picker, never from the renderer: everything in it
	// becomes readable through the media handlers.
	ipcMain.handle("choose-recordings-dir", async (event) => {
		const result = await showOpenDialogOver(BrowserWindow.fromWebContents(event.sender), {
			title: mainT("dialogs", "fileDialogs.selectRecordingsFolder"),
			defaultPath: RECORDINGS_DIR,
			properties: ["openDirectory", "createDirectory"],
		});
		if (result.canceled || result.filePaths.length === 0) {
			return { success: false, canceled: true };
		}
		try {
			return { success: true, path: await setRecordingsDir(result.filePaths[0]) };
		} catch (error) {
			console.error("Failed to switch recordings folder:", error);
			return { success: false, message: String(error) };
		}
	});

	ipcMain.handle("reset-recordings-dir", async () => {
		try {
			return { success: true, path: await setRecordingsDir(null) };
		} catch (error) {
			console.error("Failed to reset recordings folder:", error);
			return { success: false, message: String(error) };
		}
	});

	ipcMain.handle("open-recordings-dir", async () => {
		try {
			await fs.mkdir(RECORDINGS_DIR, { recursive: true });
			const error = await shell.openPath(RECORDINGS_DIR);
			return error ? { success: false, message: error } : { success: true };
		} catch (error) {
			console.error("Failed to open recordings folder:", error);
			return { success: false, message: String(error) };
		}
	});

	ipcMain.handle("request-camera-access", async () => {
		if (process.platform !== "darwin") {
			return { success: true, granted: true, status: "granted" };
		}

		try {
			const status = systemPreferences.getMediaAccessStatus("camera");
			if (status === "granted") {
				return { success: true, granted: true, status };
			}

			if (status === "not-determined") {
				const granted = await systemPreferences.askForMediaAccess("camera");
				return {
					success: true,
					granted,
					status: granted ? "granted" : systemPreferences.getMediaAccessStatus("camera"),
				};
			}

			return { success: true, granted: false, status };
		} catch (error) {
			console.error("Failed to request camera access:", error);
			return {
				success: false,
				granted: false,
				status: "unknown",
				error: String(error),
			};
		}
	});

	ipcMain.handle("request-native-mac-cursor-access", async () => {
		const access = await requestMacCursorAccessibilityAccess();

		// Pop the native Accessibility dialog ONLY for a genuine denial — the helper ran,
		// asked, and was told no. Every other !granted status means the helper never got
		// to ask (absent from the build, killed by the loader, crashed, hung), and telling
		// the user to grant a permission they may well already hold is what made #515
		// impossible to escape. Those degrade silently instead; the recorder falls back to
		// position-only cursor telemetry and the countdown still runs.
		if (process.platform === "darwin" && !access.granted) {
			if (isMacCursorHelperUnavailable(access.status)) {
				console.warn(
					`[cursor-macos] editable cursor unavailable (status=${access.status}${
						access.error ? `, error=${access.error}` : ""
					}); the app ${
						access.accessibilityTrusted ? "does" : "does not"
					} hold Accessibility trust. Recording continues with position-only cursor telemetry.`,
				);
				return access;
			}

			// Accessibility improves cursor shape hints but is not required to record.
			// Remember that the helper raised the system prompt so a later visit to the
			// permissions window can direct the user to Settings, but don't reopen that
			// window from every Record press.
			getMacPermissions().noteRequested("accessibility");
		}

		return access;
	});
}
