import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { coveredDuration, mergeTimeRanges, rangeCovered, SttJobStore } from "./jobStore";
import type { SttJobSaveInput, SttSavedJob, SttTimeRange } from "./transcriptionContract";

describe("time range helpers", () => {
	it("merges overlapping and nearly touching ranges", () => {
		expect(
			mergeTimeRanges([
				{ startSec: 60, endSec: 90 },
				{ startSec: 0, endSec: 30 },
				{ startSec: 29.97, endSec: 60 },
				{ startSec: 120, endSec: 10 } as SttTimeRange,
			]),
		).toEqual([{ startSec: 0, endSec: 120 }]);
	});

	it("ignores zero-length and non-finite ranges", () => {
		expect(
			mergeTimeRanges([
				{ startSec: 5, endSec: 5 },
				{ startSec: Number.NaN, endSec: 10 },
				{ startSec: 0, endSec: 1 },
			]),
		).toEqual([{ startSec: 0, endSec: 1 }]);
	});

	it("detects a span fully covered across merged ranges", () => {
		const ranges = [
			{ startSec: 0, endSec: 30 },
			{ startSec: 29.99, endSec: 60 },
		];
		expect(rangeCovered(mergeTimeRanges(ranges), 10, 55)).toBe(true);
		expect(rangeCovered(mergeTimeRanges(ranges), 20, 65)).toBe(false);
		expect(rangeCovered(undefined, 0, 1)).toBe(false);
	});

	it("measures covered duration", () => {
		expect(
			coveredDuration([
				{ startSec: 0, endSec: 12.5 },
				{ startSec: 30, endSec: 45 },
			]),
		).toBe(27.5);
	});
});

describe("SttJobStore", () => {
	let dir: string;
	let file: string;
	let source: string;

	beforeEach(async () => {
		dir = await mkdtemp(path.join(os.tmpdir(), "stt-job-store-"));
		file = path.join(dir, "stt-jobs.json");
		source = path.join(dir, "recording.mov");
		await writeFile(source, "0123456789");
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	function input(key: string, overrides: Partial<SttJobSaveInput> = {}): SttJobSaveInput {
		return {
			key,
			sourcePath: source,
			completedRanges: [{ startSec: 0, endSec: 30 }],
			segments: [{ text: "hello", startSec: 1, endSec: 2 }],
			wordSegments: [{ word: "hello", startSec: 1, endSec: 2, confidence: 0.9 }],
			detectedLanguage: "en",
			quality: false,
			modelId: "small-q8_0",
			...overrides,
		};
	}

	it("round-trips a job with the source file signature", async () => {
		const store = new SttJobStore(file);
		await store.save(input("p:a"));
		await store.flush();

		const second = new SttJobStore(file);
		const saved = await second.get("p:a", source);
		expect(saved).toMatchObject({
			...input("p:a"),
			completedRanges: [{ startSec: 0, endSec: 30 }],
		});
		expect(saved?.size).toBe(10);
		expect(typeof saved?.updatedAtMs).toBe("number");
	});

	it("discards a job when the source file changed size or mtime", async () => {
		const store = new SttJobStore(file);
		await store.save(input("p:a"));
		await store.flush();

		// Same size, different mtime: still stale.
		const later = new Date(Date.now() + 60_000);
		await utimes(source, later, later);
		expect(await new SttJobStore(file).get("p:a", source)).toBeNull();

		await writeFile(source, "0123456789abcdef");
		await new SttJobStore(file).save(input("p:a"));
		await new SttJobStore(file).flush();
		await writeFile(source, "short");
		expect(await new SttJobStore(file).get("p:a", source)).toBeNull();
	});

	it("refuses a job saved against a different source path", async () => {
		const store = new SttJobStore(file);
		await store.save(input("p:a"));
		expect(await store.get("p:a", path.join(dir, "other.mov"))).toBeNull();
	});

	it("ignores a corrupt jobs file", async () => {
		await writeFile(file, "{not json");
		const store = new SttJobStore(file);
		expect(await store.get("p:a", source)).toBeNull();
		await store.save(input("p:a"));
		expect(await store.get("p:a", source)).toMatchObject({ key: "p:a" });
	});

	it("bounds the number of persisted jobs", async () => {
		const store = new SttJobStore(file);
		for (let i = 0; i < 36; i++) {
			await store.save(input(`p:${i}`));
		}
		await store.flush();
		const saved = JSON.parse(
			await (await import("node:fs/promises")).readFile(file, "utf8"),
		) as Record<string, SttSavedJob>;
		expect(Object.keys(saved)).toHaveLength(32);
		expect(saved["p:0"]).toBeUndefined();
		expect(saved["p:35"]).toBeDefined();
	});

	it("clears a single job", async () => {
		const store = new SttJobStore(file);
		await store.save(input("p:a"));
		await store.save(input("p:b"));
		await store.clear("p:a");
		expect(await store.get("p:a", source)).toBeNull();
		expect(await store.get("p:b", source)).not.toBeNull();
	});
});
