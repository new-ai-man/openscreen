import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { AxcutDocument } from "../../src/lib/ai-edition/schema";
import { resolveFfmpeg } from "../media/audioPeaks";

/**
 * First-frame covers for the launch panel's project cards.
 *
 * The home window lists projects from the project files, which carry only paths —
 * not pixels. A cover is rendered with ffmpeg on demand and cached under
 * userData/project-thumbnails, keyed by the source file's path, size and mtime so
 * a replaced or re-recorded asset refreshes the picture while an unchanged one is
 * read straight from disk. Data URLs cross IPC so the renderer needs no file://
 * access for them.
 */

export type ProjectDocumentReader = {
	getProject(projectId: string): Promise<AxcutDocument>;
};

export interface ProjectThumbnailServiceOptions {
	documents: ProjectDocumentReader;
	cacheDir: string;
	resolveFfmpeg?: () => string | null;
	extractFrame?: (input: {
		ffmpeg: string;
		videoPath: string;
		outputPath: string;
	}) => Promise<boolean>;
}

const THUMB_WIDTH = 480;
const FFMPEG_TIMEOUT_MS = 20_000;
const MAX_CONCURRENT_EXTRACTIONS = 2;

/** The asset whose first frame represents the project, or null for audio-only projects. */
export function pickCoverVideoPath(document: AxcutDocument): string | null {
	const assets = Array.isArray(document.assets) ? document.assets : [];
	const primaryId = (document.project as { primaryAssetId?: string } | undefined)?.primaryAssetId;
	const ordered = [
		...assets.filter((asset) => asset.id === primaryId),
		...assets.filter((asset) => asset.id !== primaryId),
	];
	const video = ordered.find((asset) => {
		if (asset.kind === "audio") return false;
		const originalPath = asset.originalPath;
		return (
			typeof originalPath === "string" && originalPath.length > 0 && path.isAbsolute(originalPath)
		);
	});
	return video?.originalPath ?? null;
}

function safeProjectId(id: string): string {
	return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "project";
}

function toDataUrl(bytes: Buffer): string {
	return `data:image/jpeg;base64,${bytes.toString("base64")}`;
}

function defaultExtractFrame(input: {
	ffmpeg: string;
	videoPath: string;
	outputPath: string;
}): Promise<boolean> {
	return new Promise((resolve) => {
		const args = [
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-ss",
			"0",
			"-i",
			input.videoPath,
			"-frames:v",
			"1",
			"-vf",
			`scale=${THUMB_WIDTH}:-2:flags=lanczos`,
			"-q:v",
			"5",
			input.outputPath,
		];
		const child = spawn(input.ffmpeg, args, { stdio: "ignore" });
		let settled = false;
		const settle = (ok: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(ok);
		};
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			settle(false);
		}, FFMPEG_TIMEOUT_MS);
		child.once("error", () => settle(false));
		child.once("close", (code) => settle(code === 0 && !settled));
	});
}

async function removeStaleCovers(cacheDir: string, prefix: string, keep: string): Promise<void> {
	const entries = await readdir(cacheDir);
	await Promise.all(
		entries
			.filter((name) => name.startsWith(`${prefix}-`) && name.endsWith(".jpg") && name !== keep)
			.map((name) => rm(path.join(cacheDir, name), { force: true })),
	);
}

export class ProjectThumbnailService {
	private readonly inFlight = new Map<string, Promise<string | null>>();
	private readonly resolveFfmpeg: () => string | null;
	private readonly extractFrame: NonNullable<ProjectThumbnailServiceOptions["extractFrame"]>;
	private activeExtractions = 0;
	private readonly waiting: Array<() => void> = [];

	constructor(private readonly options: ProjectThumbnailServiceOptions) {
		this.resolveFfmpeg = options.resolveFfmpeg ?? (() => resolveFfmpeg());
		this.extractFrame = options.extractFrame ?? defaultExtractFrame;
	}

	thumbnailFor(projectId: string): Promise<string | null> {
		const existing = this.inFlight.get(projectId);
		if (existing) return existing;
		const request = this.load(projectId).finally(() => {
			if (this.inFlight.get(projectId) === request) this.inFlight.delete(projectId);
		});
		this.inFlight.set(projectId, request);
		return request;
	}

	private async withExtractionSlot<T>(task: () => Promise<T>): Promise<T> {
		if (this.activeExtractions >= MAX_CONCURRENT_EXTRACTIONS) {
			await new Promise<void>((resolve) => this.waiting.push(resolve));
		}
		this.activeExtractions += 1;
		try {
			return await task();
		} finally {
			this.activeExtractions -= 1;
			this.waiting.shift()?.();
		}
	}

	private async load(projectId: string): Promise<string | null> {
		try {
			const document = await this.options.documents.getProject(projectId);
			const videoPath = pickCoverVideoPath(document);
			if (!videoPath) return null;
			const info = await stat(videoPath);
			const fingerprint = createHash("sha1")
				.update(`${projectId}\0${videoPath}\0${info.size}\0${Math.trunc(info.mtimeMs)}`)
				.digest("hex")
				.slice(0, 16);
			const prefix = safeProjectId(projectId);
			const fileName = `${prefix}-${fingerprint}.jpg`;
			const outputPath = path.join(this.options.cacheDir, fileName);
			try {
				const cached = await readFile(outputPath);
				if (cached.length > 0) return toDataUrl(cached);
			} catch {
				// No cached cover yet: render one below.
			}
			const ffmpeg = this.resolveFfmpeg();
			if (!ffmpeg) return null;
			await mkdir(this.options.cacheDir, { recursive: true });
			const tempPath = path.join(
				this.options.cacheDir,
				`.${prefix}-${fingerprint}.${process.pid}-${Date.now()}.tmp.jpg`,
			);
			const ok = await this.withExtractionSlot(() =>
				this.extractFrame({ ffmpeg, videoPath, outputPath: tempPath }),
			);
			if (!ok) {
				await rm(tempPath, { force: true }).catch(() => undefined);
				return null;
			}
			await rename(tempPath, outputPath);
			await removeStaleCovers(this.options.cacheDir, prefix, fileName).catch(() => undefined);
			return toDataUrl(await readFile(outputPath));
		} catch (error) {
			console.warn(`[project-thumbnails] could not render a cover for ${projectId}:`, error);
			return null;
		}
	}
}
