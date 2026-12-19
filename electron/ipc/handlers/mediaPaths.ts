import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";
import type { AxcutDocument } from "../../../src/lib/ai-edition/schema";
import {
	normalizeProjectMedia,
	type ProjectMedia,
	type RecordingSession,
} from "../../../src/lib/recordingSession";
import { DEFAULT_RECORDINGS_DIR, RECORDINGS_DIR } from "../../main";
import { patchWebmDurationOnDisk } from "../../recording/webm-duration";
import { reindexRecordingOnDisk } from "../../recording/webm-seek-index";
import type { RecordingStreamRegistry } from "../recordingStream";

const ALLOWED_IMPORT_VIDEO_EXTENSIONS = new Set([
	".webm",
	".mp4",
	".mov",
	".avi",
	".mkv",
	".m4v",
	".wmv",
	".flv",
	".ts",
]);
const PREVIEW_AUDIO_DIR = path.join(app.getPath("userData"), "preview-audio");

export function normalizeVideoSourcePath(videoPath?: string | null): string | null {
	if (typeof videoPath !== "string") {
		return null;
	}

	const trimmed = videoPath.trim();
	if (!trimmed) {
		return null;
	}

	if (/^file:\/\//i.test(trimmed)) {
		try {
			return fileURLToPath(trimmed);
		} catch {
			// Fall through and keep best-effort string path below.
		}
	}

	return trimmed;
}

// Paths the user approved via file picker or project load (i.e. outside the default dirs).
const approvedPaths = new Set<string>();

export function approveFilePath(filePath: string): void {
	approvedPaths.add(path.resolve(filePath));
}

// The default folder stays readable after the user picks another one: every take made
// before the change, and the projects that use them, are still there.
// ponytail: a custom folder left for another custom folder is not remembered. The editor's
// own projects still open (they grant what they declare); a v2 project file outside it
// does not. Keep a list of past folders if that ever matters.
export function getAllowedReadDirs(): string[] {
	return [RECORDINGS_DIR, DEFAULT_RECORDINGS_DIR];
}

export function isPathWithinDir(filePath: string, dirPath: string): boolean {
	const resolved = path.resolve(filePath);
	const resolvedDir = path.resolve(dirPath);
	return resolved === resolvedDir || resolved.startsWith(resolvedDir + path.sep);
}

export function isPathAllowed(filePath: string): boolean {
	const resolved = path.resolve(filePath);
	if (approvedPaths.has(resolved)) return true;
	return getAllowedReadDirs().some((dir) => isPathWithinDir(resolved, dir));
}

export function resolveApprovedVideoPath(videoPath?: string | null): string | null {
	const normalizedPath = normalizeVideoSourcePath(videoPath);
	if (!normalizedPath) {
		return null;
	}

	if (!hasAllowedImportVideoExtension(normalizedPath) || !isPathAllowed(normalizedPath)) {
		return null;
	}

	return normalizedPath;
}

// Attach the parent window only when valid, to avoid passing a destroyed BrowserWindow to dialogs.
export function hasAllowedImportVideoExtension(filePath: string): boolean {
	return ALLOWED_IMPORT_VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

// Imported audio (issue #350). Kept separate from the video set so the two
// pickers stay honest — an audio picker must not approve a video path and vice
// versa. A SUBSET of SUPPORTED_AUDIO_EXTENSIONS in the document service, which
// also accepts `.webm`: that gate is told the kind by its caller, while this one
// only has the extension to go on and `.webm` is far more often a video.
const ALLOWED_IMPORT_AUDIO_EXTENSIONS = new Set([
	".mp3",
	".wav",
	".m4a",
	".aac",
	".flac",
	".ogg",
	".oga",
	".opus",
]);

export function hasAllowedImportAudioExtension(filePath: string): boolean {
	return ALLOWED_IMPORT_AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

// Video OR audio. The type-specific pickers stay honest (see the audio set's
// comment), but the generic media READS — peaks, binary, file-info, chunk — serve
// whichever kind the document points at, so they must accept both. Gating them on
// video alone dropped every imported audio path once `approvedPaths` was empty
// (a project reopen), and the waveform was lost for good (issue #350).
export function hasAllowedImportMediaExtension(filePath: string): boolean {
	return hasAllowedImportVideoExtension(filePath) || hasAllowedImportAudioExtension(filePath);
}

function runProcess(
	command: string,
	args: string[],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => {
			stdout += chunk.toString();
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk.toString();
		});
		child.on("error", reject);
		child.on("close", (code) => resolve({ code, stdout, stderr }));
	});
}

function parseAfinfoAudioTrackBitrates(output: string): number[] {
	const bitrates: number[] = [];
	const trackSections = output.split(/\n----\n/g).slice(1);
	for (const section of trackSections) {
		const match = section.match(/\bbit rate:\s*([0-9]+)\s*bits per second/i);
		bitrates.push(match ? Number(match[1]) : 0);
	}
	return bitrates;
}

export async function prepareSupplementalPreviewAudioTrack(videoPath: string) {
	const normalizedPath = await approveReadableVideoPath(videoPath);
	if (!normalizedPath) {
		return {
			success: false,
			message: "File path is not approved or is not a supported video file",
		};
	}

	if (process.platform !== "darwin" || path.extname(normalizedPath).toLowerCase() !== ".mp4") {
		return { success: true, path: null };
	}

	const afinfo = await runProcess("/usr/bin/afinfo", [normalizedPath]);
	if (afinfo.code !== 0) {
		return { success: true, path: null };
	}

	const bitrates = parseAfinfoAudioTrackBitrates(`${afinfo.stdout}\n${afinfo.stderr}`);
	if (bitrates.length <= 1) {
		return { success: true, path: null };
	}

	let supplementalTrackIndex = 1;
	for (let index = 2; index < bitrates.length; index += 1) {
		if (bitrates[index] > bitrates[supplementalTrackIndex]) {
			supplementalTrackIndex = index;
		}
	}

	await fs.mkdir(PREVIEW_AUDIO_DIR, { recursive: true });
	const sourceStat = await fs.stat(normalizedPath);
	const parsedPath = path.parse(normalizedPath);
	const outputPath = path.join(
		PREVIEW_AUDIO_DIR,
		`${parsedPath.name}.track-${supplementalTrackIndex}.${Math.round(sourceStat.mtimeMs)}.m4a`,
	);

	try {
		const outputStat = await fs.stat(outputPath);
		if (outputStat.mtimeMs >= sourceStat.mtimeMs) {
			return { success: true, path: pathToFileURL(outputPath).toString() };
		}
	} catch {
		// Generate below.
	}

	const conversion = await runProcess("/usr/bin/afconvert", [
		"--read-track",
		String(supplementalTrackIndex),
		"-f",
		"m4af",
		"-d",
		"aac",
		normalizedPath,
		outputPath,
	]);
	if (conversion.code !== 0) {
		return {
			success: false,
			message: conversion.stderr || conversion.stdout || "Failed to prepare preview audio",
		};
	}

	return { success: true, path: pathToFileURL(outputPath).toString() };
}

// Shared core behind the media path approvers. `hasAllowedExtension` is the ONLY
// thing that differs between video and audio imports, so it is the single knob:
// an already-approved path passes regardless, otherwise the extension gate,
// optional trusted-dir confinement, and a stat check decide whether to approve.
async function approveReadableMediaPath(
	filePath: string | null | undefined,
	hasAllowedExtension: (p: string) => boolean,
	trustedDirs?: string[],
): Promise<string | null> {
	const normalizedPath = normalizeVideoSourcePath(filePath);
	if (!normalizedPath) {
		return null;
	}

	if (isPathAllowed(normalizedPath)) {
		return normalizedPath;
	}

	if (!hasAllowedExtension(normalizedPath)) {
		return null;
	}

	// With trustedDirs (e.g. project load), only auto-approve paths inside them so a
	// malicious project file can't approve reads to arbitrary locations.
	if (trustedDirs) {
		const resolved = path.resolve(normalizedPath);
		const withinTrusted = trustedDirs.some((dir) => isPathWithinDir(resolved, dir));
		if (!withinTrusted) {
			return null;
		}
	}

	try {
		const stats = await fs.stat(normalizedPath);
		if (!stats.isFile()) {
			return null;
		}
	} catch {
		return null;
	}

	approveFilePath(normalizedPath);
	return normalizedPath;
}

export function approveReadableVideoPath(
	filePath?: string | null,
	trustedDirs?: string[],
): Promise<string | null> {
	return approveReadableMediaPath(filePath, hasAllowedImportVideoExtension, trustedDirs);
}

export function approveReadableAudioPath(
	filePath?: string | null,
	trustedDirs?: string[],
): Promise<string | null> {
	return approveReadableMediaPath(filePath, hasAllowedImportAudioExtension, trustedDirs);
}

/**
 * A path a generic read may use — and NOT a way to obtain one.
 *
 * `approveReadableMediaPath` grants approval to any existing file with a media extension.
 * Behind a picker or a document load that is the point; behind `read-binary-file` it meant
 * the renderer could name any media file on the machine and have its bytes handed back,
 * which is a capability no generic handler should carry (CWE-200).
 *
 * Approval is granted in exactly three places now: the recordings directory, a file the user
 * picked, and the assets a loaded project declares (`approveDocumentMedia`). Everything else
 * spends one.
 */
export function readableApprovedPath(filePath?: string | null): string | null {
	const normalizedPath = normalizeVideoSourcePath(filePath);
	if (!normalizedPath) return null;
	if (!isPathAllowed(normalizedPath)) return null;
	// The extension check stays: an approval granted for a recording must not become a way
	// to read the project file, the log, or anything else sitting beside it.
	if (!hasAllowedImportMediaExtension(normalizedPath)) return null;
	return normalizedPath;
}

/** Grant the media a loaded project declares. The document is the app's own file, and this
 *  is what the picker's approval decays into once the app restarts. */
/**
 * `trustedDirs`, when given, confines the grant to media inside them: a project file read from
 * an arbitrary path gets the same rule as a v2 project (`getApprovedProjectSession`). Without
 * it, as for the editor's own projects, every declared path is granted.
 */
export function approveDocumentMedia(document: AxcutDocument, trustedDirs?: string[]): void {
	const trusted = (filePath: string) =>
		!trustedDirs || trustedDirs.some((dir) => isPathWithinDir(filePath, dir));
	for (const asset of document.assets ?? []) {
		const media = normalizeVideoSourcePath(asset.originalPath);
		if (media && hasAllowedImportMediaExtension(media) && trusted(media)) approveFilePath(media);
		const camera = normalizeVideoSourcePath(asset.cameraTrack?.sourcePath);
		if (camera && hasAllowedImportMediaExtension(camera) && trusted(camera)) {
			approveFilePath(camera);
		}
	}
}

export function resolveRecordingOutputPath(fileName: string): string {
	const trimmed = fileName.trim();
	if (!trimmed) {
		throw new Error("Invalid recording file name");
	}

	const parsedPath = path.parse(trimmed);
	const hasTraversalSegments = trimmed.split(/[\\/]+/).some((segment) => segment === "..");
	const isNestedPath =
		parsedPath.dir !== "" ||
		path.isAbsolute(trimmed) ||
		trimmed.includes("/") ||
		trimmed.includes("\\");
	if (hasTraversalSegments || isNestedPath || parsedPath.base !== trimmed) {
		throw new Error("Recording file name must not contain path segments");
	}

	return path.join(RECORDINGS_DIR, parsedPath.base);
}

export function isValidDurationMs(value: number | undefined): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Finalize one recording file: flush/close the stream if it was streamed, else write
 * the buffered bytes (short recording or stream failed to open). Returns whether it was
 * streamed, so the caller knows if the WebM duration needs patching on disk.
 */
export async function finalizeRecordingFile(
	registry: RecordingStreamRegistry,
	fileName: string,
	filePath: string,
	videoData?: ArrayBuffer,
): Promise<boolean> {
	const streamed = await registry.finalize(fileName);
	if (!streamed && videoData && videoData.byteLength > 0) {
		await fs.writeFile(filePath, Buffer.from(videoData));
	}
	return streamed;
}

/**
 * Give a finalized recording a usable container, by whichever route works.
 *
 * MediaRecorder omits the `Duration` header, so without repair the editor sees
 * `duration = Infinity` and cannot scale its timeline.
 *
 * Two routes, in order of quality:
 *   1. A full container remux through libavformat's matroska muxer (Linux, where
 *      capture goes through MediaRecorder). The muxer derives `Duration` from
 *      the real packet timestamps rather than from the renderer's wall-clock
 *      measurement, and writes `Cues`/`SeekHead` on the way past.
 *   2. The EBML header patch, which splices the caller's `durationMs` into the
 *      Info section. Used on Windows/macOS, and on Linux whenever the remux is
 *      unavailable (no addon, or a `.node` predating it) or fails.
 *
 * Both rewrite the file exactly once, so route 1 is not the more expensive one —
 * it is the same I/O for a strictly better result. Either way a failure leaves
 * the original file intact; a recording is never lost to a failed repair.
 */
export async function repairRecordingContainer(
	filePath: string,
	durationMs: number,
): Promise<void> {
	const reindexed = await reindexRecordingOnDisk(filePath);
	if (reindexed.reindexed) {
		console.info(
			`[recording] re-muxed ${path.basename(filePath)}: ${reindexed.packets} packets, ` +
				`${reindexed.streams} streams, ${reindexed.wallS.toFixed(3)}s`,
		);
		return;
	}
	await patchWebmDurationOnDisk(filePath, durationMs);
}

export async function getApprovedProjectSession(
	project: unknown,
	projectFilePath?: string,
): Promise<RecordingSession | null> {
	if (!project || typeof project !== "object") {
		return null;
	}

	const rawProject = project as { media?: unknown; videoPath?: unknown };
	const media: ProjectMedia | null =
		normalizeProjectMedia(rawProject.media) ??
		(typeof rawProject.videoPath === "string"
			? {
					screenVideoPath: normalizeVideoSourcePath(rawProject.videoPath) ?? rawProject.videoPath,
				}
			: null);

	if (!media) {
		return null;
	}

	// Only auto-approve media within the project's dir or the recordings folders, so a crafted
	// project file can't approve reads to arbitrary locations.
	const trustedDirs = getAllowedReadDirs();
	if (projectFilePath) {
		trustedDirs.push(path.dirname(path.resolve(projectFilePath)));
	}

	// Packed/portable projects: when the stored absolute path no longer exists
	// (project moved to another machine or directory), fall back to a file with
	// the same basename next to the project file (see `openscreen pack`).
	const resolveWithSiblingFallback = async (mediaPath: string): Promise<string> => {
		if (!projectFilePath) return mediaPath;
		const exists = await fs
			.stat(mediaPath)
			.then((stats) => stats.isFile())
			.catch(() => false);
		if (exists) return mediaPath;
		const sibling = path.join(
			path.dirname(path.resolve(projectFilePath)),
			path.basename(mediaPath),
		);
		const siblingExists = await fs
			.stat(sibling)
			.then((stats) => stats.isFile())
			.catch(() => false);
		return siblingExists ? sibling : mediaPath;
	};

	const screenVideoPath = await approveReadableVideoPath(
		await resolveWithSiblingFallback(media.screenVideoPath),
		trustedDirs,
	);
	if (!screenVideoPath) {
		throw new Error("Project references an invalid or unsupported screen video path");
	}

	const webcamVideoPath = media.webcamVideoPath
		? await approveReadableVideoPath(
				await resolveWithSiblingFallback(media.webcamVideoPath),
				trustedDirs,
			)
		: undefined;
	if (media.webcamVideoPath && !webcamVideoPath) {
		throw new Error("Project references an invalid or unsupported webcam video path");
	}

	return webcamVideoPath
		? { screenVideoPath, webcamVideoPath, createdAt: Date.now() }
		: { screenVideoPath, createdAt: Date.now() };
}
