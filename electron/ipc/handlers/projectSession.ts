import fs from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { isAxcutDocumentFile, parseDocumentFile } from "../../../src/lib/ai-edition/schema";
import {
	normalizeRecordingSession,
	type RecordingSession,
} from "../../../src/lib/recordingSession";
import type { ProjectFileResult, ProjectPathResult } from "../../../src/native/contracts";
import { mainT } from "../../i18n";
import { DEFAULT_RECORDINGS_DIR, RECORDINGS_DIR } from "../../main";
import { relinkProjectMedia } from "../../media/projectMediaRelinker";
import { showOpenDialogOver, showSaveDialogOver } from "../../messageBox";
import { loadRecordedSessionForVideoPath, resolveMediaLinksForVideo } from "./mediaLinks";
import {
	approveDocumentMedia,
	getAllowedReadDirs,
	getApprovedProjectSession,
	isPathAllowed,
	normalizeVideoSourcePath,
} from "./mediaPaths";

const PROJECT_FILE_EXTENSION = "openscreen";

export interface ProjectSessionHandlerDeps {
	getCurrentProjectPath: () => string | null;
	setCurrentProjectPath: (value: string | null) => void;
	getCurrentVideoPath: () => string | null;
	assignCurrentVideoPath: (value: string | null) => void;
	getCurrentRecordingSession: () => RecordingSession | null;
	setCurrentRecordingSessionState: (session: RecordingSession | null) => void;
	getNativeRecordingWarning: () => { screenVideoPath: string; message: string } | null;
	getAiEditionDocuments: () => { storedProjectId: (filePath: string) => string | undefined };
	getMcpAppRecorder: () => { takeSaved: (videoPath: string) => void };
	recordingCompletion: { saved: (id: number, videoPath: string) => void };
	isTrustedProjectPath: (filePath?: string | null) => boolean;
}

export function registerProjectSessionHandlers(deps: ProjectSessionHandlerDeps) {
	ipcMain.handle(
		"save-project-file",
		async (event, projectData: unknown, suggestedName?: string, existingProjectPath?: string) => {
			return saveProjectFile(
				projectData,
				suggestedName,
				existingProjectPath,
				BrowserWindow.fromWebContents(event.sender),
			);
		},
	);

	async function saveProjectFile(
		projectData: unknown,
		suggestedName?: string,
		existingProjectPath?: string,
		parent?: BrowserWindow | null,
	): Promise<ProjectFileResult> {
		try {
			const trustedExistingProjectPath = deps.isTrustedProjectPath(existingProjectPath)
				? existingProjectPath
				: null;

			if (trustedExistingProjectPath) {
				await fs.writeFile(
					trustedExistingProjectPath,
					JSON.stringify(projectData, null, 2),
					"utf-8",
				);
				deps.setCurrentProjectPath(trustedExistingProjectPath);
				return {
					success: true,
					path: trustedExistingProjectPath,
					message: "Project saved successfully",
				};
			}

			const safeName = (suggestedName || `project-${Date.now()}`).replace(/[^a-zA-Z0-9-_]/g, "_");
			const defaultName = safeName.endsWith(`.${PROJECT_FILE_EXTENSION}`)
				? safeName
				: `${safeName}.${PROJECT_FILE_EXTENSION}`;

			const dialogOptions: Electron.SaveDialogOptions = {
				title: mainT("dialogs", "fileDialogs.saveProject"),
				defaultPath: path.join(RECORDINGS_DIR, defaultName),
				filters: [
					{
						name: mainT("dialogs", "fileDialogs.openscreenProject"),
						extensions: [PROJECT_FILE_EXTENSION],
					},
					{ name: "JSON", extensions: ["json"] },
				],
				properties: ["createDirectory", "showOverwriteConfirmation"],
			};
			const result = await showSaveDialogOver(parent, dialogOptions);

			if (result.canceled || !result.filePath) {
				return {
					success: false,
					canceled: true,
					message: "Save project canceled",
				};
			}

			await fs.writeFile(result.filePath, JSON.stringify(projectData, null, 2), "utf-8");
			deps.setCurrentProjectPath(result.filePath);

			return {
				success: true,
				path: result.filePath,
				message: "Project saved successfully",
			};
		} catch (error) {
			console.error("Failed to save project file:", error);
			return {
				success: false,
				message: "Failed to save project file",
				error: String(error),
			};
		}
	}

	ipcMain.handle("load-project-file", async (event, projectFolder?: string) => {
		return loadProjectFile(projectFolder, BrowserWindow.fromWebContents(event.sender));
	});

	async function loadProjectFile(
		projectFolder?: string,
		parent?: BrowserWindow | null,
	): Promise<ProjectFileResult> {
		try {
			// Default to the projects directory, where the editor actually stores
			// openable project files (one `.openscreen` per project). Prefer the user's
			// last opened-project folder if given and still valid; only fall back to
			// RECORDINGS_DIR if the projects dir doesn't exist yet (fresh install).
			// Validate here because the renderer can't stat the filesystem.
			const projectsDir = path.join(app.getPath("userData"), "projects");
			let defaultDir = RECORDINGS_DIR;
			try {
				const stats = await fs.stat(projectsDir);
				if (stats.isDirectory()) defaultDir = projectsDir;
			} catch {
				// projects dir not created yet — keep RECORDINGS_DIR fallback.
			}
			if (projectFolder) {
				try {
					const stats = await fs.stat(projectFolder);
					if (stats.isDirectory()) {
						defaultDir = projectFolder;
					}
				} catch (err) {
					// Stat can fail if the folder was moved/deleted (expected) or on a
					// permission error (worth surfacing). We fall back either way, but log it.
					console.warn(
						`Could not access remembered project folder "${projectFolder}", falling back to default:`,
						err,
					);
				}
			}
			const dialogOptions: Electron.OpenDialogOptions = {
				title: mainT("dialogs", "fileDialogs.openProject"),
				defaultPath: defaultDir,
				filters: [
					{
						name: mainT("dialogs", "fileDialogs.openscreenProject"),
						// All projects are `.openscreen`; `.axcut` is kept only so files
						// written by older builds (pre-migration) still show up.
						extensions: [PROJECT_FILE_EXTENSION, "axcut"],
					},
				],
				properties: ["openFile"],
			};
			const result = await showOpenDialogOver(parent, dialogOptions);

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true, message: "Open project canceled" };
			}

			const filePath = result.filePaths[0];
			const extension = path.extname(filePath).toLowerCase();
			if (extension !== `.${PROJECT_FILE_EXTENSION}` && extension !== ".axcut") {
				return {
					success: false,
					reason: "not-project",
					message: "Not an Openscreen project file",
				};
			}
			const content = await fs.readFile(filePath, "utf-8");
			const project = await relinkProjectMedia(JSON.parse(content), DEFAULT_RECORDINGS_DIR);
			deps.setCurrentProjectPath(filePath);
			let session: RecordingSession | null = null;
			try {
				session = await getApprovedProjectSession(project, filePath);
			} catch (sessionError) {
				console.warn(
					"[loadProjectFile] Could not approve session paths, proceeding without session:",
					sessionError,
				);
			}
			deps.setCurrentRecordingSessionState(session);

			return {
				success: true,
				path: filePath,
				project,
				storedProjectId: deps.getAiEditionDocuments().storedProjectId(filePath),
			};
		} catch (error) {
			console.error("Failed to load project file:", error);
			return {
				success: false,
				message: "Failed to load project file",
				error: String(error),
			};
		}
	}

	ipcMain.handle("load-project-file-from-path", async (_event, filePath: string) => {
		return loadProjectFileFromPath(filePath);
	});

	async function loadProjectFileFromPath(filePath: string): Promise<ProjectFileResult> {
		try {
			if (!filePath || typeof filePath !== "string") {
				return { success: false, message: "Invalid file path" };
			}
			// Validate extension and readability
			if (path.extname(filePath).toLowerCase() !== `.${PROJECT_FILE_EXTENSION}`) {
				return { success: false, message: "Not an Openscreen project file" };
			}
			const stats = await fs.stat(filePath).catch(() => null);
			if (!stats?.isFile()) {
				return { success: false, message: "File not found" };
			}
			const content = await fs.readFile(filePath, "utf-8");
			const project = await relinkProjectMedia(JSON.parse(content), DEFAULT_RECORDINGS_DIR);
			deps.setCurrentProjectPath(filePath);
			// A document the editor saved grants the media it declares, within the same trusted
			// dirs as a legacy v2 project below: the recordings dir and the project's own dir.
			// This file came from an arbitrary path, not from the editor's projects dir.
			if (isAxcutDocumentFile(project)) {
				try {
					approveDocumentMedia(parseDocumentFile(project), [
						...getAllowedReadDirs(),
						path.dirname(path.resolve(filePath)),
					]);
				} catch {
					// Not a valid document: nothing is granted, and the caller reports the parse error.
				}
			}

			// Approve session paths but tolerate failures (e.g. video moved outside trusted
			// dirs) so the project still loads and the renderer can show "video not found".
			let session: import("../../../src/lib/recordingSession").RecordingSession | null = null;
			try {
				session = await getApprovedProjectSession(project, filePath);
			} catch (sessionError) {
				console.warn(
					"[loadProjectFileFromPath] Could not approve session paths, proceeding without session:",
					sessionError,
				);
			}
			deps.setCurrentRecordingSessionState(session);
			return {
				success: true,
				path: filePath,
				project,
				storedProjectId: deps.getAiEditionDocuments().storedProjectId(filePath),
			};
		} catch (error) {
			console.error("Failed to load project file from path:", error);
			return {
				success: false,
				message: "Failed to load project file",
				error: String(error),
			};
		}
	}

	ipcMain.handle("load-current-project-file", async () => {
		return loadCurrentProjectFile();
	});

	async function loadCurrentProjectFile(): Promise<ProjectFileResult> {
		try {
			const activeProjectPath = deps.getCurrentProjectPath();
			if (!activeProjectPath) {
				return { success: false, message: "No active project" };
			}

			const content = await fs.readFile(activeProjectPath, "utf-8");
			const project = JSON.parse(content);
			deps.setCurrentRecordingSessionState(
				await getApprovedProjectSession(project, activeProjectPath),
			);
			return {
				success: true,
				path: activeProjectPath,
				project,
			};
		} catch (error) {
			console.error("Failed to load current project file:", error);
			return {
				success: false,
				message: "Failed to load current project file",
				error: String(error),
			};
		}
	}

	ipcMain.handle("set-current-video-path", async (_, path: string) => {
		return setCurrentVideoPath(path);
	});

	ipcMain.handle("set-current-recording-session", (_, session: RecordingSession | null) => {
		const normalizedSession = normalizeRecordingSession(session);
		deps.setCurrentRecordingSessionState(normalizedSession);
		deps.assignCurrentVideoPath(normalizedSession?.screenVideoPath ?? null);
		deps.setCurrentProjectPath(null);
		if (normalizedSession) {
			deps.getMcpAppRecorder().takeSaved(normalizedSession.screenVideoPath);
			// Every capture path stamps the session's `createdAt` with its recordingId (the
			// `Date.now()` it started at), so it names the take `recordingCompletion` tracks.
			// Any other session (an opened file) carries a fresh `Date.now()` and matches none.
			deps.recordingCompletion.saved(
				normalizedSession.createdAt,
				normalizedSession.screenVideoPath,
			);
		}
		return { success: true, session: deps.getCurrentRecordingSession() };
	});

	ipcMain.handle("get-current-recording-session", () => {
		const currentRecordingSession = deps.getCurrentRecordingSession();
		if (!currentRecordingSession) {
			return { success: false };
		}
		const nativeRecordingWarning = deps.getNativeRecordingWarning();
		const warning =
			nativeRecordingWarning?.screenVideoPath === currentRecordingSession.screenVideoPath
				? nativeRecordingWarning.message
				: undefined;
		return { success: true, session: currentRecordingSession, ...(warning ? { warning } : {}) };
	});

	// returns the webcam path (if any) for a given screen video by
	// reading its sibling session.json — drives the cameraTrack auto-link on
	// `addAsset` in the new editor's project store.
	ipcMain.handle(
		"find-recording-camera",
		async (
			_event,
			videoPath: string,
		): Promise<{
			success: boolean;
			webcamVideoPath?: string;
			offsetMs?: number;
			error?: string;
		}> => {
			try {
				const normalized = normalizeVideoSourcePath(videoPath);
				if (!normalized || !isPathAllowed(normalized)) {
					return { success: false, error: "Video path has not been approved" };
				}
				const resolution = await resolveMediaLinksForVideo(normalized);
				if (!resolution.webcamVideoPath) {
					return { success: false, error: "No camera attached to this recording" };
				}
				return {
					success: true,
					webcamVideoPath: resolution.webcamVideoPath,
					offsetMs: resolution.webcamOffsetMs ?? 0,
				};
			} catch (err) {
				return {
					success: false,
					error: err instanceof Error ? err.message : String(err),
				};
			}
		},
	);

	async function setCurrentVideoPath(path: string): Promise<ProjectPathResult> {
		const normalizedPath = normalizeVideoSourcePath(path);
		if (!normalizedPath || !isPathAllowed(normalizedPath)) {
			return {
				success: false,
				message: "Video path has not been approved",
			};
		}

		const restoredSession = await loadRecordedSessionForVideoPath(normalizedPath);
		if (restoredSession) {
			deps.setCurrentRecordingSessionState(restoredSession);
		} else {
			deps.setCurrentRecordingSessionState({
				screenVideoPath: normalizedPath,
				createdAt: Date.now(),
			});
		}
		deps.setCurrentProjectPath(null);
		return { success: true, path: deps.getCurrentVideoPath() ?? normalizedPath };
	}

	ipcMain.handle("get-current-video-path", () => {
		return getCurrentVideoPathResult();
	});

	function getCurrentVideoPathResult(): ProjectPathResult {
		const currentVideoPath = deps.getCurrentVideoPath();
		return currentVideoPath ? { success: true, path: currentVideoPath } : { success: false };
	}

	ipcMain.handle("clear-current-video-path", () => {
		return clearCurrentVideoPath();
	});

	function clearCurrentVideoPath(): ProjectPathResult {
		deps.assignCurrentVideoPath(null);
		deps.setCurrentProjectPath(null);
		deps.setCurrentRecordingSessionState(null);
		return { success: true };
	}
	return {
		saveProjectFile,
		loadProjectFile,
		loadCurrentProjectFile,
		loadProjectFileFromPath,
		setCurrentVideoPath,
		getCurrentVideoPathResult,
		clearCurrentVideoPath,
	};
}
