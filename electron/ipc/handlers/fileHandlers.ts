import fs from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import { findPresetMedia } from "../../../src/lib/ai-edition/presetMedia";
import { writeFileReplacing } from "../../atomic-rename";
import { mainT } from "../../i18n";
import { RECORDINGS_DIR } from "../../main";
import { type AudioPeaksResult, getAudioPeaks } from "../../media/audioPeaks";
import {
	DEFAULT_HOLD_SEC,
	ensureStillClip,
	IMAGE_EXTENSIONS,
	isImagePath,
} from "../../media/stillClip";
import { showOpenDialogOver, showSaveDialogOver } from "../../messageBox";
import type { CompositorViewService } from "../../native-bridge/services/compositorViewService";
import {
	approveFilePath,
	approveReadableAudioPath,
	approveReadableVideoPath,
	prepareSupplementalPreviewAudioTrack,
	readableApprovedPath,
} from "./mediaPaths";

// See the save-recorded-voiceover handler: an upper bound on renderer-supplied
// bytes written to disk, well past any plausible take.
const MAX_RECORDED_VOICEOVER_BYTES = 512 * 1024 * 1024;
// The bundled click-sound samples, staged for the compositor, which reads audio by path and not
// by renderer URL. These are the only names the staging handler accepts, and they match
// HIT_FILES in src/lib/ai-edition/clickSound.ts.
const CLICK_SOUND_DIR = path.join(app.getPath("userData"), "click-sfx");
const CLICK_SOUND_HIT_FILES: string[] = ["click-down.wav", "click-up.wav"];
const MAX_CLICK_HIT_BYTES = 4 * 1024 * 1024;

/** IPC handlers for export destinations, media import/read and editor assets. */
export function registerFileHandlers(deps: {
	clearCurrentProjectPath: () => void;
	loudnessService: CompositorViewService;
}): void {
	ipcMain.handle(
		"pick-export-save-path",
		async (event, fileName: string, exportFolder?: string) => {
			try {
				const isGif = fileName.toLowerCase().endsWith(".gif");
				const filters = isGif
					? [{ name: mainT("dialogs", "fileDialogs.gifImage"), extensions: ["gif"] }]
					: [{ name: mainT("dialogs", "fileDialogs.mp4Video"), extensions: ["mp4"] }];

				// Prefer the user's last export folder if it still exists, else ~/Downloads.
				// Validate here because the renderer can't stat the filesystem.
				let defaultDir = app.getPath("downloads");
				if (exportFolder) {
					try {
						const stats = await fs.stat(exportFolder);
						if (stats.isDirectory()) {
							defaultDir = exportFolder;
						}
					} catch (err) {
						console.warn(
							`Could not access remembered export folder "${exportFolder}", falling back to Downloads:`,
							err,
						);
					}
				}
				const dialogOptions: Electron.SaveDialogOptions = {
					title: isGif
						? mainT("dialogs", "fileDialogs.saveGif")
						: mainT("dialogs", "fileDialogs.saveVideo"),
					defaultPath: path.join(defaultDir, fileName),
					filters,
					properties: ["createDirectory", "showOverwriteConfirmation"],
				};
				const result = await showSaveDialogOver(
					BrowserWindow.fromWebContents(event.sender),
					dialogOptions,
				);

				if (result.canceled || !result.filePath) {
					return { success: false, canceled: true, message: "Export canceled" };
				}

				return { success: true, path: path.normalize(result.filePath) };
			} catch (error) {
				console.error("Failed to show save dialog:", error);
				return {
					success: false,
					message: "Failed to show save dialog",
					error: String(error),
				};
			}
		},
	);

	ipcMain.handle("write-export-to-path", async (_, videoData: ArrayBuffer, filePath: string) => {
		try {
			// Sanity-check the path: the renderer is trusted (contextIsolation on), but a
			// stale-state bug shouldn't be able to clobber arbitrary files.
			if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
				return { success: false, message: "Invalid path" };
			}
			const lower = filePath.toLowerCase();
			if (![".mp4", ".gif", ".wav", ".m4a"].some((extension) => lower.endsWith(extension))) {
				return { success: false, message: "Invalid file type" };
			}

			const normalizedPath = path.normalize(filePath);
			// Staged and renamed over the destination: a failed write keeps the file already
			// there, such as the export a silent remux rewrites (#1104), and a replaced file
			// keeps its permissions.
			await writeFileReplacing(normalizedPath, Buffer.from(videoData));

			return {
				success: true,
				path: normalizedPath,
				message: "Video exported successfully",
			};
		} catch (error) {
			console.error("Failed to write exported video:", error);
			return {
				success: false,
				message: "Failed to save exported video",
				error: String(error),
			};
		}
	});

	// The media tab imports VIDEO (it arranges clips), and images as the still clip
	// made from them. Audio is imported from the timeline toolbar instead (issue
	// #350) — see `open-audio-file-picker` below.
	ipcMain.handle("open-video-file-picker", async (event) => {
		try {
			const dialogOptions: Electron.OpenDialogOptions = {
				title: mainT("dialogs", "fileDialogs.selectVideoOrImage"),
				defaultPath: RECORDINGS_DIR,
				filters: [
					{
						name: mainT("dialogs", "fileDialogs.videoAndImageFiles"),
						extensions: [
							"webm",
							"mp4",
							"mov",
							"avi",
							"mkv",
							"m4v",
							"wmv",
							"flv",
							"ts",
							...IMAGE_EXTENSIONS.map((ext) => ext.slice(1)),
						],
					},
					{ name: mainT("dialogs", "fileDialogs.allFiles"), extensions: ["*"] },
				],
				properties: ["openFile"],
			};
			const result = await showOpenDialogOver(
				BrowserWindow.fromWebContents(event.sender),
				dialogOptions,
			);

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true };
			}

			const picked = result.filePaths[0];
			if (isImagePath(picked)) {
				const still = await ensureStillClip(picked, DEFAULT_HOLD_SEC, RECORDINGS_DIR).catch(
					(error: Error) => error,
				);
				if (still instanceof Error) return { success: false, message: still.message };
				approveFilePath(still.path);
				deps.clearCurrentProjectPath();
				return { success: true, path: still.path, name: path.basename(picked) };
			}

			const normalizedPath = await approveReadableVideoPath(picked);
			if (!normalizedPath) {
				return {
					success: false,
					message: "Selected file is not a supported readable video file",
				};
			}

			deps.clearCurrentProjectPath();
			return {
				success: true,
				path: normalizedPath,
			};
		} catch (error) {
			console.error("Failed to open file picker:", error);
			return {
				success: false,
				message: "Failed to open file picker",
				error: String(error),
			};
		}
	});

	// Import an external audio file (voiceover / BGM / SFX) — issue #350. Driven by
	// the timeline's "Add audio" tool: audio is a timeline overlay (like an
	// annotation), not a media-tab clip, so it has its own audio-only picker and the
	// renderer adds it as a kind:"audio" asset + track at the playhead.
	ipcMain.handle("open-audio-file-picker", async (event) => {
		try {
			const dialogOptions: Electron.OpenDialogOptions = {
				title: mainT("dialogs", "fileDialogs.selectAudio"),
				defaultPath: RECORDINGS_DIR,
				filters: [
					{
						name: mainT("dialogs", "fileDialogs.audioFiles"),
						extensions: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"],
					},
					{ name: mainT("dialogs", "fileDialogs.allFiles"), extensions: ["*"] },
				],
				properties: ["openFile"],
			};
			const result = await showOpenDialogOver(
				BrowserWindow.fromWebContents(event.sender),
				dialogOptions,
			);

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true };
			}

			const normalizedPath = await approveReadableAudioPath(result.filePaths[0]);
			if (!normalizedPath) {
				return {
					success: false,
					message: "Selected file is not a supported readable audio file",
				};
			}

			return {
				success: true,
				path: normalizedPath,
			};
		} catch (error) {
			console.error("Failed to open audio file picker:", error);
			return {
				success: false,
				message: "Failed to open audio file picker",
				error: String(error),
			};
		}
	});

	// Unified media picker for the media library: videos, images (imported as a
	// still clip) and audio in one multi-select dialog.
	ipcMain.handle("open-media-file-picker", async (event) => {
		try {
			const dialogOptions: Electron.OpenDialogOptions = {
				title: mainT("dialogs", "fileDialogs.selectMedia"),
				defaultPath: RECORDINGS_DIR,
				filters: [
					{
						name: mainT("dialogs", "fileDialogs.mediaFiles"),
						extensions: [
							"webm",
							"mp4",
							"mov",
							"avi",
							"mkv",
							"m4v",
							"wmv",
							"flv",
							"ts",
							...IMAGE_EXTENSIONS.map((ext) => ext.slice(1)),
							"mp3",
							"wav",
							"m4a",
							"aac",
							"flac",
							"ogg",
							"opus",
						],
					},
					{ name: mainT("dialogs", "fileDialogs.allFiles"), extensions: ["*"] },
				],
				properties: ["openFile", "multiSelections"],
			};
			const result = await showOpenDialogOver(
				BrowserWindow.fromWebContents(event.sender),
				dialogOptions,
			);

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true };
			}

			const files: Array<{ kind: "video" | "audio"; path: string; name: string }> = [];
			const errors: string[] = [];
			for (const picked of result.filePaths) {
				const name = path.basename(picked);
				if (isImagePath(picked)) {
					const still = await ensureStillClip(picked, DEFAULT_HOLD_SEC, RECORDINGS_DIR).catch(
						(error: Error) => error,
					);
					if (still instanceof Error) {
						errors.push(`${name}: ${still.message}`);
						continue;
					}
					approveFilePath(still.path);
					files.push({ kind: "video", path: still.path, name });
					continue;
				}
				if (/\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(picked)) {
					const normalizedPath = await approveReadableAudioPath(picked);
					if (!normalizedPath) {
						errors.push(name);
						continue;
					}
					files.push({ kind: "audio", path: normalizedPath, name });
					continue;
				}
				const normalizedPath = await approveReadableVideoPath(picked);
				if (!normalizedPath) {
					errors.push(name);
					continue;
				}
				files.push({ kind: "video", path: normalizedPath, name });
			}

			if (files.length === 0) {
				return {
					success: false,
					files: [],
					errors,
					message: "No supported media files could be imported",
				};
			}
			return { success: true, files, errors: errors.length > 0 ? errors : undefined };
		} catch (error) {
			console.error("Failed to open media file picker:", error);
			return {
				success: false,
				message: "Failed to open media file picker",
				error: String(error),
			};
		}
	});

	// Import a bundled preset (wallpaper image or click sound) into the user's
	// storage so it behaves like any other project asset. Preset ids are
	// whitelisted — arbitrary paths are never accepted from the renderer.
	ipcMain.handle("import-preset-media", async (_event, presetId: string) => {
		try {
			const preset = findPresetMedia(presetId);
			if (!preset) {
				return { success: false, message: "Unknown media preset" };
			}
			const roots = [process.env.VITE_PUBLIC, process.resourcesPath].filter((dir): dir is string =>
				Boolean(dir),
			);
			let source: string | null = null;
			for (const root of roots) {
				const candidate = path.join(root, preset.path);
				const readable = await fs
					.access(candidate)
					.then(() => true)
					.catch(() => false);
				if (readable) {
					source = candidate;
					break;
				}
			}
			if (!source) {
				return { success: false, message: "Preset file is missing" };
			}

			if (preset.kind === "image") {
				const still = await ensureStillClip(source, DEFAULT_HOLD_SEC, RECORDINGS_DIR);
				approveFilePath(still.path);
				return { success: true, kind: "image", path: still.path };
			}

			const presetDir = path.join(app.getPath("userData"), "preset-media");
			await fs.mkdir(presetDir, { recursive: true });
			const destination = path.join(presetDir, path.basename(source));
			await fs.copyFile(source, destination);
			const normalizedPath = await approveReadableAudioPath(destination);
			if (!normalizedPath) {
				return { success: false, message: "Preset audio is not readable" };
			}
			return { success: true, kind: "audio", path: normalizedPath };
		} catch (error) {
			console.error("Failed to import preset media:", error);
			return {
				success: false,
				message: "Failed to import preset media",
				error: String(error),
			};
		}
	});

	// In-editor voiceover recording: the renderer hands over the raw MediaRecorder
	// blob (webm/opus) and gets back the path it landed at, under the recordings
	// dir so it lives with the project's other media and survives relaunches.
	ipcMain.handle("save-recorded-voiceover", async (_event, data: ArrayBuffer) => {
		try {
			if (!(data instanceof ArrayBuffer) || data.byteLength === 0) {
				return { success: false, message: "Empty recording" };
			}
			// A cap, because this writes renderer-supplied bytes straight to disk. An
			// hour of Opus is a few tens of MB, so 512 MB is far past any real take
			// and still refuses a runaway or malformed payload before it is buffered.
			if (data.byteLength > MAX_RECORDED_VOICEOVER_BYTES) {
				return { success: false, message: "Recording too large" };
			}
			await fs.mkdir(RECORDINGS_DIR, { recursive: true });
			const fileName = `voiceover-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
			const target = path.join(RECORDINGS_DIR, fileName);
			await fs.writeFile(target, Buffer.from(data));
			return { success: true, path: target };
		} catch (error) {
			console.error("Failed to save recorded voiceover:", error);
			return {
				success: false,
				message: "Failed to save recorded voiceover",
				error: String(error),
			};
		}
	});

	// The two click-sound samples the editor ships (src/lib/ai-edition/clickSound.ts). The
	// compositor reads its audio from the filesystem, not from a renderer URL, so the bundled
	// bytes are staged here once and the absolute path handed back. Renderer bytes like the
	// recorded voiceover, but with nothing to sanitise: the name is checked against the two the
	// app knows, so the payload cannot steer where anything lands.
	ipcMain.handle("stage-click-sound-hit", async (_event, name: string, data: ArrayBuffer) => {
		try {
			if (!CLICK_SOUND_HIT_FILES.includes(name)) {
				return { success: false, message: `Unknown click hit ${name}` };
			}
			if (!(data instanceof ArrayBuffer) || data.byteLength === 0) {
				return { success: false, message: "Empty click hit" };
			}
			if (data.byteLength > MAX_CLICK_HIT_BYTES) {
				return { success: false, message: "Click hit too large" };
			}
			const target = path.join(CLICK_SOUND_DIR, name);
			await fs.mkdir(CLICK_SOUND_DIR, { recursive: true });
			// Written fresh each time rather than checked for existence: the file the app shipped
			// is the one the compositor must hear, and an update may have changed it.
			await fs.writeFile(target, Buffer.from(data));
			return { success: true, path: target };
		} catch (error) {
			console.error("Failed to stage click sound hit:", error);
			return { success: false, message: "Failed to stage click sound hit", error: String(error) };
		}
	});

	ipcMain.handle("reveal-in-folder", async (_, filePath: string) => {
		try {
			// showItemInFolder returns nothing, it throws on error
			shell.showItemInFolder(filePath);
			return { success: true };
		} catch (error) {
			console.error(`Error revealing item in folder: ${filePath}`, error);
			// Fall back to opening the directory if revealing fails (file moved/deleted
			// after export, or a path showItemInFolder rejects).
			try {
				const openPathResult = await shell.openPath(path.dirname(filePath));
				if (openPathResult) {
					// openPath returned an error message
					return { success: false, error: openPathResult };
				}
				return { success: true, message: "Could not reveal item, but opened directory." };
			} catch (openError) {
				console.error(`Error opening directory: ${path.dirname(filePath)}`, openError);
				return { success: false, error: String(error) };
			}
		}
	});

	ipcMain.handle("read-binary-file", async (_, filePath: string) => {
		try {
			const normalizedPath = readableApprovedPath(filePath);
			if (!normalizedPath) {
				return {
					success: false,
					message: "File path is not approved or is not a supported video file",
				};
			}

			const data = await fs.readFile(normalizedPath);
			return {
				success: true,
				data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
				path: normalizedPath,
			};
		} catch (error) {
			console.error("Failed to read binary file:", error);
			return {
				success: false,
				message: "Failed to read binary file",
				error: String(error),
			};
		}
	});

	// Stat an approved video file. Used to decide whether a recording is small
	// enough to slurp via read-binary-file, or large enough that it must be
	// streamed in chunks (Node's fs.readFile caps a single read at 2 GiB, so any
	// recording above that can never be loaded whole — see read-file-chunk).
	ipcMain.handle("get-readable-file-info", async (_, filePath: string) => {
		try {
			const normalizedPath = readableApprovedPath(filePath);
			if (!normalizedPath) {
				return {
					success: false,
					message: "File path is not approved or is not a supported video file",
				};
			}

			const stat = await fs.stat(normalizedPath);
			return {
				success: true,
				size: stat.size,
				mtimeMs: stat.mtimeMs,
				path: normalizedPath,
			};
		} catch (error) {
			console.error("Failed to stat file:", error);
			return {
				success: false,
				message: "Failed to stat file",
				error: String(error),
			};
		}
	});

	// Waveform peaks for a timeline clip, decoded natively (see media/audioPeaks).
	// The renderer's own pipelines take ~12s on a 32-minute recording because they
	// decode the whole track in Chromium; ffmpeg does the same work in ~2s off the
	// UI process, and the result is cached on disk so it is paid once per file.
	// `peaks: null` means "no native path available" — the caller falls back to
	// its own decoding rather than losing the waveform.
	ipcMain.handle(
		"get-audio-peaks",
		async (_, filePath: string, durationSec: number): Promise<AudioPeaksResult> => {
			try {
				// Same approval gate as every other read of a renderer-supplied path.
				const normalizedPath = readableApprovedPath(filePath);
				if (!normalizedPath) {
					return { success: false, message: "File path is not approved" };
				}
				const peaks = await getAudioPeaks(normalizedPath, durationSec);
				return { success: true, peaks };
			} catch (error) {
				// A clip with no audio track lands here. Degrade quietly: the renderer
				// draws no waveform, which is correct, and logs its own warning.
				return { success: false, message: String(error) };
			}
		},
	);

	// The loudness-normalisation gain the export applies to a voice file, measured by the
	// compositor over the whole file and cached there, so the preview plays the voice at the
	// level the export writes it. `gainDb: 0` whenever there is nothing to apply — no addon, a
	// file with no audio, a failed read — which is the preview as it played before.
	ipcMain.handle(
		"get-loudness-gain",
		async (
			_,
			filePath: string,
		): Promise<{ success: boolean; gainDb: number; message?: string }> => {
			try {
				// Same approval gate as every other read of a renderer-supplied path.
				const normalizedPath = readableApprovedPath(filePath);
				if (!normalizedPath) {
					return { success: false, gainDb: 0, message: "File path is not approved" };
				}
				return {
					success: true,
					gainDb: (await deps.loudnessService.loudnessGainDb(normalizedPath)) ?? 0,
				};
			} catch (error) {
				return { success: false, gainDb: 0, message: String(error) };
			}
		},
	);

	// Cap renderer-requested chunk sizes so a buggy or compromised renderer
	// cannot make the main process allocate an arbitrarily large buffer.
	const MAX_IPC_CHUNK_BYTES = 64 * 1024 * 1024;

	// Read a byte range [offset, offset+length) from an approved video file.
	// Lets the renderer stream a >2 GiB recording into OPFS one chunk at a time
	// instead of materialising the whole file in memory, which fs.readFile cannot
	// do (2 GiB cap) and a 16 GB machine cannot hold for multi-GB recordings.
	ipcMain.handle("read-file-chunk", async (_, filePath: string, offset: number, length: number) => {
		try {
			const normalizedPath = readableApprovedPath(filePath);
			if (!normalizedPath) {
				return {
					success: false,
					message: "File path is not approved or is not a supported video file",
				};
			}
			if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(length) || length <= 0) {
				return { success: false, message: "Invalid chunk range" };
			}
			if (length > MAX_IPC_CHUNK_BYTES) {
				return { success: false, message: "Requested chunk size exceeds limit" };
			}

			const handle = await fs.open(normalizedPath, "r");
			try {
				const buffer = Buffer.allocUnsafe(length);
				const { bytesRead } = await handle.read(buffer, 0, length, offset);
				return {
					success: true,
					data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead),
					bytesRead,
				};
			} finally {
				await handle.close();
			}
		} catch (error) {
			console.error("Failed to read file chunk:", error);
			return {
				success: false,
				message: "Failed to read file chunk",
				error: String(error),
			};
		}
	});

	ipcMain.handle("prepare-preview-audio-track", async (_, filePath: string) => {
		try {
			return await prepareSupplementalPreviewAudioTrack(filePath);
		} catch (error) {
			console.error("Failed to prepare preview audio track:", error);
			return {
				success: false,
				message: "Failed to prepare preview audio track",
				error: String(error),
			};
		}
	});
}
