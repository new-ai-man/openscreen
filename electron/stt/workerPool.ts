import os from "node:os";

import { planChunks } from "./chunking";
import { mergeTimeRanges, rangeCovered } from "./jobStore";
import { ensureModels, modelPaths, type WhisperModelId } from "./modelManager";
import type {
	SttBackend,
	SttPhraseSegment,
	SttTimeRange,
	SttTiming,
	SttTranscribeResponse,
	SttWordSegment,
} from "./transcriptionContract";
import { inferenceThreads, WhisperServerManager } from "./whisperServer";

/** Small multilingual model used for the fast first pass. */
export const FAST_PASS_MODEL_ID: WhisperModelId = "small-q8_0";
/** Ideal fast-pass chunk: short enough for a prompt first caption, long enough for context. */
export const FAST_PASS_CHUNK_TARGET_SEC = 30;
export const MAX_POOL_WORKERS = 3;

/**
 * How many helper processes a pool should run. Each worker keeps its own copy
 * of the model in RAM/VRAM, so small-RAM machines stay single-worker and the
 * rest scale with cores (capped so two or three helpers don't fight the
 * recorder and the editor for the GPU).
 */
export function recommendedWorkerCount(options?: {
	logicalCores?: number;
	totalMemBytes?: number;
}): number {
	const cores = options?.logicalCores ?? os.cpus().length;
	const memory = options?.totalMemBytes ?? os.totalmem();
	if (memory < 8 * 1024 ** 3 || cores < 4) return 1;
	const byCores = cores >= 12 ? 3 : cores >= 8 ? 2 : 1;
	const byMemory = memory >= 16 * 1024 ** 3 ? 3 : 2;
	return Math.max(1, Math.min(MAX_POOL_WORKERS, byCores, byMemory));
}

const LANGUAGE_PIN_MIN_PROBABILITY = 0.5;
const CHUNK_ATTEMPTS = 3;
const SAMPLE_RATE = 16_000;

type ChunkResult = Awaited<ReturnType<WhisperServerManager["transcribe"]>>;

interface PlannedChunk {
	index: number;
	startSample: number;
	endSample: number;
	startSec: number;
	endSec: number;
}

export interface PoolProgress {
	completedSec: number;
	totalSec: number;
	completedRanges: SttTimeRange[];
	segments: SttPhraseSegment[];
	wordSegments: SttWordSegment[];
	detectedLanguage?: string;
	backend?: SttBackend;
	timing?: SttTiming;
}

export interface PoolStartOptions {
	modelId: WhisperModelId;
	modelsDir: string;
	fetcher?: typeof fetch;
	onModelProgress?: (event: {
		id: "whisper" | "silero-vad";
		downloadedBytes: number;
		totalBytes: number;
	}) => void;
	workers: number;
}

export interface PoolTranscribeOptions {
	samples: Float32Array;
	language?: string;
	prompt?: string;
	targetSec?: number;
	skipRanges?: SttTimeRange[];
	alignerFor?: (language: string) => Promise<string | null>;
	isCancelled?: () => boolean;
	onProgress?: (progress: PoolProgress) => void;
}

function cancelledError(): Error {
	const error = new Error("Transcription cancelled");
	error.name = "AbortError";
	return error;
}

function isCancelled(options: PoolTranscribeOptions): boolean {
	return options.isCancelled?.() === true;
}

/**
 * A small pool of `whisper-stt-server` processes sharing one model. Each
 * process holds its own whisper context, so running N chunks concurrently
 * here is real parallelism (unlike firing concurrent requests at one helper,
 * which serializes and slows down). Used by the fast first pass with a small
 * model and short chunks; the quality pass keeps the single long-lived helper.
 */
export class SttWorkerPool {
	readonly modelId: WhisperModelId;
	readonly workers: number;
	private readonly servers: WhisperServerManager[];
	private ready: Promise<void> | null = null;
	private shuttingDown = false;
	private startOptions: PoolStartOptions | null = null;
	private modelPath: string | null = null;
	private vadModelPath: string | null = null;
	private threadsPerWorker = 1;

	constructor(modelId: WhisperModelId, workers: number) {
		this.modelId = modelId;
		this.workers = Math.max(1, Math.floor(workers));
		this.servers = Array.from({ length: this.workers }, () => new WhisperServerManager());
	}

	get running(): boolean {
		return this.servers.some((server) => server.status.running);
	}

	/** Prepare the model files and spawn every worker. Idempotent; retries after a failure. */
	start(options: PoolStartOptions): Promise<void> {
		if (this.shuttingDown) return Promise.reject(cancelledError());
		if (this.ready) return this.ready;
		this.startOptions = options;
		this.ready = this.startImpl(options).catch((error) => {
			this.ready = null;
			throw error;
		});
		return this.ready;
	}

	private async startImpl(options: PoolStartOptions): Promise<void> {
		await ensureModels({
			baseDir: options.modelsDir,
			whisperModelId: options.modelId,
			fetcher: options.fetcher,
			onProgress: options.onModelProgress,
		});
		if (this.shuttingDown) throw cancelledError();
		const paths = modelPaths(options.modelsDir, options.modelId);
		this.modelPath = paths.whisper;
		this.vadModelPath = paths["silero-vad"];
		this.threadsPerWorker = Math.max(1, Math.floor(inferenceThreads() / this.workers));
		try {
			const started = await Promise.all(
				this.servers.map((server) =>
					server.start({
						modelPath: paths.whisper,
						vadModelPath: paths["silero-vad"],
						threads: this.threadsPerWorker,
					}),
				),
			);
			if (this.shuttingDown) throw cancelledError();
			if (!started.length) throw new Error("STT worker pool has no workers");
		} catch (error) {
			await this.shutdownWorkers();
			throw error;
		}
	}

	private async shutdownWorkers(): Promise<void> {
		await Promise.all(this.servers.map((server) => server.shutdown().catch(() => undefined)));
	}

	private async transcribeOn(
		server: WhisperServerManager,
		samples: Float32Array,
		language: string | undefined,
		prompt: string | undefined,
		alignerFor: PoolTranscribeOptions["alignerFor"],
		options: PoolTranscribeOptions,
	): Promise<ChunkResult> {
		let lastError: unknown;
		for (let attempt = 1; attempt <= CHUNK_ATTEMPTS; attempt++) {
			if (this.shuttingDown) throw cancelledError();
			try {
				return await server.transcribe({ samples, language, prompt, alignerFor });
			} catch (error) {
				lastError = error;
				if (this.shuttingDown || isCancelled(options)) throw cancelledError();
				if (attempt === CHUNK_ATTEMPTS) break;
				// The usual cause is a dead helper: respawn this one worker before retrying.
				if (this.modelPath) {
					await server
						.start({
							modelPath: this.modelPath,
							vadModelPath: this.vadModelPath,
							threads: this.threadsPerWorker,
						})
						.catch(() => undefined);
				}
				await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
			}
		}
		throw lastError instanceof Error ? lastError : new Error(String(lastError));
	}

	async transcribe(options: PoolTranscribeOptions): Promise<SttTranscribeResponse> {
		if (!this.ready || !this.startOptions) throw new Error("STT worker pool was not started");
		await this.ready;
		if (this.shuttingDown) throw cancelledError();

		const samples = options.samples;
		const totalSec = samples.length / SAMPLE_RATE;
		const chunks = planChunks(samples, SAMPLE_RATE, {
			targetSec: options.targetSec ?? FAST_PASS_CHUNK_TARGET_SEC,
		}).map<PlannedChunk>((chunk, index) => ({
			index,
			startSample: chunk.startSample,
			endSample: chunk.endSample,
			startSec: chunk.startSample / SAMPLE_RATE,
			endSec: chunk.endSample / SAMPLE_RATE,
		}));

		const skipped = chunks.filter((chunk) =>
			rangeCovered(options.skipRanges, chunk.startSec, chunk.endSec),
		);
		const pending = chunks.filter((chunk) => !skipped.includes(chunk));

		let language = options.language && options.language !== "auto" ? options.language : undefined;
		let detectedLanguage: string | null = null;
		let backend: SttBackend = this.servers[0]?.status.backend ?? "whispercpp-cpu";
		const landed = new Map<number, ChunkResult>();
		const skippedRanges = skipped.map((chunk) => ({
			startSec: chunk.startSec,
			endSec: chunk.endSec,
		}));
		let elapsedSec = 0;
		let audioSec = 0;
		let timedChunks = 0;
		let untimedChunks = 0;

		const landedChunks: Array<{ chunk: PlannedChunk; result: ChunkResult }> = [];
		const completedDurationSec = () => {
			const ranges = mergeTimeRanges([
				...skippedRanges,
				...landedChunks.map(({ chunk }) => ({
					startSec: chunk.startSec,
					endSec: chunk.endSec,
				})),
			]);
			return {
				ranges,
				completedSec: ranges.reduce(
					(sum: number, range: SttTimeRange) => sum + range.endSec - range.startSec,
					0,
				),
			};
		};
		const emitProgress = () => {
			if (!options.onProgress) return;
			const { ranges, completedSec } = completedDurationSec();
			const phraseSegments = landedChunks
				.flatMap(({ chunk, result }) =>
					result.segments.map((segment) => ({
						text: segment.text,
						startSec: segment.startSec + chunk.startSec,
						endSec: segment.endSec + chunk.startSec,
					})),
				)
				.sort((a, b) => a.startSec - b.startSec);
			const wordSegments = landedChunks
				.flatMap(({ chunk, result }) =>
					result.wordSegments.map((word) => ({
						word: word.word,
						startSec: word.startSec + chunk.startSec,
						endSec: word.endSec + chunk.startSec,
						confidence: word.confidence,
					})),
				)
				.sort((a, b) => a.startSec - b.startSec);
			const timing =
				timedChunks > 0 && untimedChunks === 0 && audioSec > 0
					? { elapsedSec, audioSec, rtf: elapsedSec / audioSec }
					: undefined;
			options.onProgress?.({
				completedSec,
				totalSec,
				completedRanges: ranges,
				segments: phraseSegments,
				wordSegments,
				detectedLanguage: detectedLanguage ?? language ?? options.language ?? "auto",
				backend,
				timing,
			});
		};

		const applyResult = (chunk: PlannedChunk, result: ChunkResult) => {
			if (landed.has(chunk.index)) return;
			landed.set(chunk.index, result);
			landedChunks.push({ chunk, result });
			const resolved =
				result.detectedLanguage && result.detectedLanguage !== "auto"
					? result.detectedLanguage
					: null;
			if (resolved) {
				const confident = (result.languageProbability ?? 0) >= LANGUAGE_PIN_MIN_PROBABILITY;
				if (!detectedLanguage || confident) detectedLanguage = resolved;
				if (!language && confident) language = resolved;
			}
			backend = result.backend ?? backend;
			if (result.timing) {
				elapsedSec += result.timing.elapsedSec;
				audioSec += result.timing.audioSec;
				timedChunks++;
			} else {
				untimedChunks++;
			}
		};

		// Skipped spans are already known: tell the caller where progress starts.
		if (skipped.length > 0) emitProgress();

		let firstError: unknown = null;
		const runChunk = async (server: WhisperServerManager, chunk: PlannedChunk): Promise<void> => {
			if (isCancelled(options)) throw cancelledError();
			const result = await this.transcribeOn(
				server,
				samples.subarray(chunk.startSample, chunk.endSample),
				language,
				options.prompt,
				options.alignerFor,
				options,
			).catch((error) => {
				const wrapped = Object.assign(
					new Error(
						`transcription failed ${Math.round(chunk.startSec)}s into a ${Math.round(totalSec)}s ` +
							`recording (chunk ${chunk.index + 1}/${chunks.length}): ` +
							`${error instanceof Error ? error.message : String(error)}`,
					),
					{ cause: error },
				);
				if (!firstError) firstError = wrapped;
				throw wrapped;
			});
			if (isCancelled(options)) throw cancelledError();
			applyResult(chunk, result);
			emitProgress();
		};

		// First chunk alone when the language is unknown, so it can pin the
		// language for every following chunk (same rule as the quality pass).
		let remaining = pending;
		if (!language && pending.length > 0) {
			try {
				await runChunk(this.servers[0], pending[0]);
			} catch (error) {
				if (isCancelled(options)) throw cancelledError();
				throw error;
			}
			remaining = pending.slice(1);
		}

		let cursor = 0;
		const worker = async (server: WhisperServerManager): Promise<void> => {
			while (!firstError) {
				if (isCancelled(options)) throw cancelledError();
				const next = cursor++;
				if (next >= remaining.length) return;
				await runChunk(server, remaining[next]);
			}
		};
		const settled = await Promise.allSettled(this.servers.map((server) => worker(server)));
		if (isCancelled(options)) throw cancelledError();
		if (firstError) throw firstError;
		for (const outcome of settled) {
			if (outcome.status === "rejected") throw outcome.reason;
		}

		const timedResult = (() => {
			const { ranges } = completedDurationSec();
			const timing: SttTiming | undefined =
				timedChunks > 0 && untimedChunks === 0 && audioSec > 0
					? { elapsedSec, audioSec, rtf: elapsedSec / audioSec }
					: undefined;
			const phraseSegments = landedChunks
				.flatMap(({ chunk, result }) =>
					result.segments.map((segment) => ({
						text: segment.text,
						startSec: segment.startSec + chunk.startSec,
						endSec: segment.endSec + chunk.startSec,
					})),
				)
				.sort((a, b) => a.startSec - b.startSec);
			const wordSegments = landedChunks
				.flatMap(({ chunk, result }) =>
					result.wordSegments.map((word) => ({
						word: word.word,
						startSec: word.startSec + chunk.startSec,
						endSec: word.endSec + chunk.startSec,
						confidence: word.confidence,
					})),
				)
				.sort((a, b) => a.startSec - b.startSec);
			return { timing, phraseSegments, wordSegments, ranges };
		})();

		return {
			segments: timedResult.phraseSegments,
			wordSegments: timedResult.wordSegments,
			detectedLanguage: detectedLanguage ?? language ?? options.language ?? "auto",
			backend,
			timing: timedResult.timing,
			completedRanges: timedResult.ranges,
			modelId: this.modelId,
		};
	}

	/** Best-effort shutdown; safe to call from app quit. */
	async shutdown(): Promise<void> {
		if (this.shuttingDown) return;
		this.shuttingDown = true;
		if (this.ready) await this.ready.catch(() => undefined);
		await this.shutdownWorkers();
	}
}
