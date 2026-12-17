import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AxcutDocument } from "../../src/lib/ai-edition/schema";
import { ProjectThumbnailService, pickCoverVideoPath } from "./project-thumbnails";

function docWithAssets(
	assets: Array<{ id: string; originalPath: string; kind?: "video" | "audio" }>,
	primaryAssetId?: string,
): AxcutDocument {
	return {
		project: { primaryAssetId },
		assets: assets.map((asset) => ({
			id: asset.id,
			kind: asset.kind ?? "video",
			originalPath: asset.originalPath,
			label: asset.id,
		})),
	} as unknown as AxcutDocument;
}

const tempDirs: string[] = [];
function makeTempDir(): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), "openscreen-thumbs-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop() as string, { recursive: true, force: true });
	}
});

describe("pickCoverVideoPath", () => {
	it("prefers the primary video asset and skips audio", () => {
		const cover = pickCoverVideoPath(
			docWithAssets(
				[
					{ id: "voice", originalPath: "/media/voice.mp3", kind: "audio" },
					{ id: "screen", originalPath: "/media/screen.mp4" },
					{ id: "camera", originalPath: "/media/camera.mp4" },
				],
				"camera",
			),
		);
		expect(cover).toBe("/media/camera.mp4");
	});

	it("returns null for audio-only or non-local assets", () => {
		expect(
			pickCoverVideoPath(
				docWithAssets([{ id: "voice", originalPath: "/media/voice.mp3", kind: "audio" }]),
			),
		).toBeNull();
		expect(
			pickCoverVideoPath(docWithAssets([{ id: "web", originalPath: "https://example.com/a.mp4" }])),
		).toBeNull();
	});
});

describe("ProjectThumbnailService", () => {
	it("extracts once, caches on disk and refreshes when the source changes", async () => {
		const root = makeTempDir();
		const videoPath = path.join(root, "recording.mp4");
		writeFileSync(videoPath, "first");
		const cacheDir = path.join(root, "cache");
		const extractFrame = vi.fn(
			async ({ outputPath }: { ffmpeg: string; videoPath: string; outputPath: string }) => {
				writeFileSync(outputPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
				return true;
			},
		);
		const service = new ProjectThumbnailService({
			documents: {
				getProject: async () =>
					docWithAssets([{ id: "screen", originalPath: videoPath }], "screen"),
			},
			cacheDir,
			resolveFfmpeg: () => "/fake/ffmpeg",
			extractFrame,
		});

		const first = await service.thumbnailFor("proj_1");
		expect(first).toBe(
			`data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64")}`,
		);
		expect(extractFrame).toHaveBeenCalledTimes(1);

		// Same source file: served from the disk cache without another ffmpeg run.
		expect(await service.thumbnailFor("proj_1")).toBe(first);
		expect(extractFrame).toHaveBeenCalledTimes(1);

		// Replaced source (different size/mtime): a fresh cover is rendered.
		writeFileSync(videoPath, "second recording bytes");
		expect(await service.thumbnailFor("proj_1")).toBe(first);
		expect(extractFrame).toHaveBeenCalledTimes(2);
	});

	it("returns null when ffmpeg is unavailable or extraction fails", async () => {
		const root = makeTempDir();
		const videoPath = path.join(root, "recording.mp4");
		writeFileSync(videoPath, "bytes");
		const documents = {
			getProject: async () => docWithAssets([{ id: "screen", originalPath: videoPath }]),
		};
		const noFfmpeg = new ProjectThumbnailService({
			documents,
			cacheDir: path.join(root, "cache-a"),
			resolveFfmpeg: () => null,
		});
		expect(await noFfmpeg.thumbnailFor("proj_1")).toBeNull();

		const failing = new ProjectThumbnailService({
			documents,
			cacheDir: path.join(root, "cache-b"),
			resolveFfmpeg: () => "/fake/ffmpeg",
			extractFrame: async () => false,
		});
		expect(await failing.thumbnailFor("proj_1")).toBeNull();
	});
});
