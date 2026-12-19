import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SttTranscribeResponse } from "./transcriptionContract";

interface FakeServer {
	modelPath: string;
	threads: number;
	start: ReturnType<typeof vi.fn>;
	shutdown: ReturnType<typeof vi.fn>;
	transcribe: ReturnType<typeof vi.fn>;
}

const h = vi.hoisted(() => ({
	instances: [] as FakeServer[],
	impl: null as
		| ((server: unknown, req: { samples: Float32Array; language?: string }) => Promise<unknown>)
		| null,
}));

vi.mock("./whisperServer", () => {
	class FakeServer {
		modelPath = "";
		threads = 0;
		status = { backend: "whispercpp-cpu" as const, running: false };
		start = vi.fn(async (options: { modelPath: string; threads?: number }) => {
			this.modelPath = options.modelPath;
			this.threads = options.threads ?? 1;
			this.status = { backend: "whispercpp-cpu", running: true };
		});
		shutdown = vi.fn(async () => {
			this.status = { backend: "whispercpp-cpu", running: false };
		});
		transcribe = vi.fn(
			async (req: { samples: Float32Array; language?: string }): Promise<unknown> => {
				if (!h.impl) throw new Error("no fake transcribe impl");
				return h.impl(this, req);
			},
		);
		constructor() {
			h.instances.push(this as unknown as (typeof h.instances)[number]);
		}
	}
	return { WhisperServerManager: FakeServer, inferenceThreads: () => 4 };
});
vi.mock("./modelManager", () => ({
	ensureModels: vi.fn(async () => undefined),
	modelPaths: (base: string, modelId = "small-q8_0") => ({
		whisper: `${base}/${modelId}.bin`,
		"silero-vad": `${base}/vad.bin`,
	}),
}));

import {
	FAST_PASS_MODEL_ID,
	type PoolProgress,
	recommendedWorkerCount,
	SttWorkerPool,
} from "./workerPool";

const SAMPLE_RATE = 16_000;
/** 100s of digital silence: planChunks with targetSec 30 cuts at 30/60/90. */
const hundredSeconds = () => new Float32Array(100 * SAMPLE_RATE);

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunkResponse(
	samples: Float32Array,
	extra: Partial<SttTranscribeResponse> = {},
): SttTranscribeResponse & { languageProbability?: number } {
	const sec = samples.length / SAMPLE_RATE;
	return {
		segments: [{ text: `chunk-${Math.round(sec)}s`, startSec: 0, endSec: sec }],
		wordSegments: [{ word: "chunk", startSec: 0, endSec: sec, confidence: 0.9 }],
		detectedLanguage: "en",
		languageProbability: 0.99,
		backend: "whispercpp-cpu",
		timing: { elapsedSec: 0.1, audioSec: sec, rtf: 0.1 / sec },
		...extra,
	};
}

describe("recommendedWorkerCount", () => {
	it("stays at one worker on small machines", () => {
		expect(recommendedWorkerCount({ logicalCores: 2, totalMemBytes: 32 * 1024 ** 3 })).toBe(1);
		expect(recommendedWorkerCount({ logicalCores: 8, totalMemBytes: 4 * 1024 ** 3 })).toBe(1);
	});

	it("scales with cores and memory, capped at three", () => {
		expect(recommendedWorkerCount({ logicalCores: 4, totalMemBytes: 8 * 1024 ** 3 })).toBe(1);
		expect(recommendedWorkerCount({ logicalCores: 8, totalMemBytes: 16 * 1024 ** 3 })).toBe(2);
		expect(recommendedWorkerCount({ logicalCores: 10, totalMemBytes: 64 * 1024 ** 3 })).toBe(2);
		expect(recommendedWorkerCount({ logicalCores: 12, totalMemBytes: 16 * 1024 ** 3 })).toBe(3);
		expect(recommendedWorkerCount({ logicalCores: 32, totalMemBytes: 128 * 1024 ** 3 })).toBe(3);
	});
});

describe("SttWorkerPool", () => {
	beforeEach(() => {
		h.instances.length = 0;
		h.impl = null;
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	async function startedPool(workers: number): Promise<SttWorkerPool> {
		const pool = new SttWorkerPool(FAST_PASS_MODEL_ID, workers);
		await pool.start({ modelId: FAST_PASS_MODEL_ID, modelsDir: "/models", workers });
		return pool;
	}

	it("starts one helper per worker with split threads and shares the model path", async () => {
		const pool = await startedPool(2);
		expect(h.instances).toHaveLength(2);
		expect(h.instances.map((server) => server.threads)).toEqual([2, 2]);
		expect(h.instances.map((server) => server.modelPath)).toEqual([
			"/models/small-q8_0.bin",
			"/models/small-q8_0.bin",
		]);
		expect(pool.running).toBe(true);
		await pool.shutdown();
		expect(pool.running).toBe(false);
		expect(h.instances.every((server) => server.shutdown.mock.calls.length >= 1)).toBe(true);
	});

	it("pins the language from the first chunk before fanning out", async () => {
		const order: string[] = [];
		let active = 0;
		let maxActiveAfterFirst = 0;
		let firstDone = false;
		h.impl = async (server, req) => {
			active += 1;
			if (firstDone) maxActiveAfterFirst = Math.max(maxActiveAfterFirst, active);
			order.push(req.language ?? "auto");
			await delay(15);
			active -= 1;
			if (!firstDone) firstDone = true;
			return chunkResponse(req.samples);
		};
		const pool = await startedPool(2);
		const progress: PoolProgress[] = [];
		const result = await pool.transcribe({
			samples: hundredSeconds(),
			onProgress: (p) => progress.push(p),
		});

		expect(order[0]).toBe("auto");
		expect(order.slice(1).every((language) => language === "en")).toBe(true);
		expect(maxActiveAfterFirst).toBe(2);
		expect(result.segments.map((segment) => segment.startSec)).toEqual([0, 30, 60, 90]);
		expect(result.segments.map((segment) => segment.endSec)).toEqual([30, 60, 90, 100]);
		expect(result.wordSegments.map((word) => word.startSec)).toEqual([0, 30, 60, 90]);
		expect(result.detectedLanguage).toBe("en");
		expect(result.modelId).toBe("small-q8_0");
		expect(result.completedRanges).toEqual([{ startSec: 0, endSec: 100 }]);
		expect(progress).toHaveLength(4);
		expect(progress.at(-1)?.completedSec).toBe(100);
		expect(progress.at(-1)?.segments).toHaveLength(4);
		await pool.shutdown();
	});

	it("skips ranges already transcribed by a previous run", async () => {
		const seen: number[] = [];
		h.impl = async (server, req) => {
			seen.push(req.samples.length);
			return chunkResponse(req.samples);
		};
		const pool = await startedPool(2);
		const progress: PoolProgress[] = [];
		const result = await pool.transcribe({
			samples: hundredSeconds(),
			language: "en",
			skipRanges: [{ startSec: 0, endSec: 60 }],
			onProgress: (p) => progress.push(p),
		});
		expect(seen).toEqual([30 * SAMPLE_RATE, 10 * SAMPLE_RATE]);
		// The skipped range is announced up front, so the bar starts past zero.
		expect(progress[0].completedSec).toBe(60);
		expect(progress[0].completedRanges).toEqual([{ startSec: 0, endSec: 60 }]);
		expect(result.segments.map((segment) => segment.startSec)).toEqual([60, 90]);
		expect(result.completedRanges).toEqual([{ startSec: 0, endSec: 100 }]);
		await pool.shutdown();
	});

	it("honours a pinned input language", async () => {
		const languages: string[] = [];
		h.impl = async (server, req) => {
			languages.push(req.language ?? "auto");
			return chunkResponse(req.samples);
		};
		const pool = await startedPool(2);
		await pool.transcribe({ samples: hundredSeconds(), language: "zh" });
		expect(languages.every((language) => language === "zh")).toBe(true);
		await pool.shutdown();
	});

	it("retries a failed chunk after respawning its helper", async () => {
		let calls = 0;
		h.impl = async (server, req) => {
			calls += 1;
			if (calls === 1) throw new Error("helper crashed");
			return chunkResponse(req.samples);
		};
		const pool = await startedPool(1);
		const result = await pool.transcribe({
			samples: new Float32Array(10 * SAMPLE_RATE),
			language: "en",
		});
		expect(result.segments).toHaveLength(1);
		expect(calls).toBe(2);
		expect(h.instances[0].start.mock.calls.length).toBe(2);
		await pool.shutdown();
	});

	it("reports a failed chunk with its position in the recording", async () => {
		vi.useFakeTimers();
		h.impl = async () => {
			throw new Error("helper crashed");
		};
		const pool = await startedPool(1);
		const pending = pool.transcribe({
			samples: new Float32Array(10 * SAMPLE_RATE),
			language: "en",
		});
		const caught = pending.catch((error: unknown) => error);
		await vi.advanceTimersByTimeAsync(2_000);
		const error = await caught;
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toContain("transcription failed 0s into a 10s recording");
		expect((error as Error).message).toContain("chunk 1/1");
		expect((error as Error).message).toContain("helper crashed");
		await pool.shutdown();
	});

	it("stops between chunks when cancelled", async () => {
		let cancelled = false;
		h.impl = async (server, req) => {
			await delay(5);
			return chunkResponse(req.samples);
		};
		const pool = await startedPool(1);
		await expect(
			pool.transcribe({
				samples: hundredSeconds(),
				language: "en",
				isCancelled: () => cancelled,
				onProgress: () => {
					cancelled = true;
				},
			}),
		).rejects.toMatchObject({ name: "AbortError" });
		await pool.shutdown();
		await expect(
			pool.transcribe({ samples: hundredSeconds(), language: "en" }),
		).rejects.toMatchObject({ name: "AbortError" });
	});
});
