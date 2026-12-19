/**
 * Shared types for the native speech-to-text pipeline. The renderer talks to
 * the main process through these types; the main-process STT modules talk to
 * each other through them. No runtime imports — keeps the contract folder
 * cheap to share with renderer + main + test code.
 *
 * ponytail: the renderer doesn't import the `SttBackend` union (only the
 * `Stt*Segment` shapes), so renaming the literals is safe — the wire types
 * other than `SttBackend` are unchanged from the previous whisper.cpp-based
 * contract and don't need to move.
 */

/** A word-level segment with timestamps from whisper.cpp's native DTW token
 *  timestamps (`t_dtw`, computed with the SMALL aheads preset — see
 *  technical-documentation/architecture/transcription-and-captions.md § Decision rationale). Absolute seconds
 *  in the source recording. */
export interface SttWordSegment {
	word: string;
	startSec: number;
	endSec: number;
	/** Confidence in `[0, 1]` when the recognizer exposes one; otherwise `undefined`. */
	confidence?: number;
}

/** A phrase-level segment from the recognizer (Whisper phrase). */
export interface SttPhraseSegment {
	text: string;
	startSec: number;
	endSec: number;
}

/** GPU/backend tag reported by the whisper.cpp helper (read from the device it
 *  actually bound at runtime). `gpuDetector` only picks the binary; the real
 *  backend is corrected from the helper response. */
export type SttBackend =
	| "whispercpp-metal"
	| "whispercpp-vulkan"
	| "whispercpp-cuda"
	| "whispercpp-cpu";

/**
 * Wall-clock cost of a transcription, measured by the helper around
 * `whisper_full` (`electron/native/whisper-stt/src/main.cpp`) and reported on
 * every `/inference` response. Used both per chunk and summed over a whole run.
 *
 * `rtf` follows whisper.cpp's convention, which is also the POC report's:
 * wall-clock DIVIDED BY audio duration, so lower is faster and < 1 means faster
 * than real-time. The figure a reader can act on ("2.1x real-time") is its
 * reciprocal — see `realtimeSpeed()` in
 * `src/lib/ai-edition/transcription/status.ts`.
 *
 * Optional everywhere it appears because a staged helper binary can pre-date
 * the `timing` field: `electron/native/bin/<tag>/` is gitignored, so a dev tree
 * keeps whatever was last built there. Absent rather than zeroed on purpose —
 * "not reported" and "took no time" must not render the same way.
 */
export interface SttTiming {
	elapsedSec: number;
	audioSec: number;
	rtf: number;
}

/** A half-open span of source seconds, `[startSec, endSec)`. */
export interface SttTimeRange {
	startSec: number;
	endSec: number;
}

/**
 * Whisper model the caller wants this pass to run on. Omitted means the user's
 * configured model (the quality pass). `"small-q8_0"` is the fast first pass.
 */
export type SttPassModelId = string;

/**
 * Which pass of the two-pass transcription a request belongs to. Purely
 * informational: the model and chunk size are what actually differ.
 */
export type SttPassKind = "fast" | "quality";

/** Status phase the renderer surfaces over `onStatus("model" | "transcribe")`. */
export type SttStatusPhase = "model" | "transcribe";

/** Status event the main process emits to the renderer while preparing/running STT. */
export interface SttStatusEvent {
	phase: SttStatusPhase;
	/** Bytes downloaded so far; only when `phase === "model"` and a download is in flight. */
	downloadedBytes?: number;
	/** Total bytes for the in-flight download. */
	totalBytes?: number;
	/** Which model is downloading. */
	model?: "whisper" | "silero-vad";
	/** Whisper preset being prepared, when this status belongs to a specific pass. */
	modelId?: SttPassModelId;
	/**
	 * Seconds of audio transcribed so far, and the total for this request. Only
	 * when `phase === "transcribe"`. Progress is reported per CHUNK (see
	 * `chunking.ts`), so it steps rather than sweeps — whisper gives no
	 * sub-request progress signal to interpolate from.
	 */
	completedSec?: number;
	totalSec?: number;
	/**
	 * Backend the helper ACTUALLY bound, as reported by the chunk that just
	 * landed — not `gpuDetector`'s guess, which only picks a binary.
	 *
	 * This is the only signal a user has that they are on the slow path. Both
	 * routes onto it are silent (the helper retries without GPU when init
	 * returns null; the Node side can relaunch with `--cpu`), and the CPU path
	 * costs roughly half the throughput — median 2.07x on the reference machine,
	 * see tools/stt-eval/whispercpp-dtw-poc/REPORT.md 5.3.
	 */
	backend?: SttBackend;
	/**
	 * Real-time factor for the run SO FAR (total wall-clock / total audio), not
	 * for the chunk that just landed. Per-chunk values swing with how much speech
	 * a chunk happens to hold, and a figure that jumps every 90s reads as noise
	 * rather than as progress.
	 *
	 * Computed over the chunks that reported timing. Unlike
	 * `SttTranscribeResponse.timing` this is a ratio rather than a total, so it
	 * stays meaningful even when a chunk reports nothing.
	 */
	rtf?: number;
}

/** IPC request: renderer → main. */
export interface SttTranscribeRequest {
	/**
	 * Mono-16k samples the CALLER decoded. No renderer sends these any more: it passes
	 * `sourcePath` and the main process decodes with ffmpeg, off the UI thread and
	 * without the renderer ever holding the audio. Kept as the manager's own seam.
	 *
	 * Exactly one of `samples` / `sourcePath` is required.
	 */
	samples?: Float32Array;
	/**
	 * A media file for the main process to decode itself (ffmpeg -> mono 16k f32).
	 * Preferred: the renderer's own pipeline read the whole file, copied it twice and
	 * resampled it on the UI thread, which is what froze the editor at open.
	 *
	 * Fails with `FfmpegUnavailableError` when no ffmpeg can be resolved.
	 */
	sourcePath?: string;
	/**
	 * ISO 639-1 language code (e.g. "en", "fr"). Omit / `"auto"` to let Whisper detect.
	 * The spec locks language detection on by default; we only honour an explicit value.
	 */
	language?: string;
	/**
	 * The project's names and terms (issue #1023), handed to Whisper as its
	 * initial prompt on every chunk. Omit or leave blank for none.
	 */
	prompt?: string;
	/**
	 * Whisper preset to run this request on. Omitted = the configured quality
	 * model. `"small-q8_0"` asks for the fast first pass, which may run on
	 * several helper processes and skips waiting for the quality model.
	 */
	modelId?: SttPassModelId;
	/** Which pass this is (informational, echoed on partials). */
	pass?: SttPassKind;
	/**
	 * Ideal chunk length in seconds. Omitted keeps the 90 s default used by the
	 * quality pass; the fast pass asks for ~30 s so the first usable transcript
	 * lands sooner and more chunks can run in parallel.
	 */
	chunkTargetSec?: number;
	/** Worker helper processes for a fast-pool request. Omitted lets main size the pool. */
	workers?: number;
	/**
	 * Spans already transcribed by an earlier pass or run. Chunks fully inside
	 * one of these are skipped and their time is counted as completed, which is
	 * what makes resuming after a crash/interrupt cheap.
	 */
	skipRanges?: SttTimeRange[];
	/** Echoed on every partial event so a renderer can ignore another request's chunks. */
	requestId?: string;
}

/**
 * A progressive snapshot pushed on `"stt:partial"` after each chunk lands.
 * `segments` / `wordSegments` are the MERGED, sorted, absolute-time result for
 * every completed span so far — safe to turn into a transcript immediately.
 */
export interface SttPartialTranscript {
	requestId?: string;
	pass?: SttPassKind;
	modelId?: SttPassModelId;
	completedRanges: SttTimeRange[];
	segments: SttPhraseSegment[];
	wordSegments: SttWordSegment[];
	detectedLanguage?: string;
	backend?: SttBackend;
}

/**
 * Marker carried in the error message when audio extraction could not read the
 * `sourcePath` itself: the OS refused the read, or ffmpeg hung opening the file
 * (macOS holds the read behind a pending folder-access prompt, issue #968).
 *
 * Only `extractAudio.ts` sets it, so the renderer can tell "this file's folder is
 * not readable" from an engine failure that happens to mention a permission (model
 * loading, the whisper helper). A string rather than an error class because this
 * crosses `ipcRenderer.invoke`, which rebuilds a plain `Error` from the message.
 */
export const STT_MEDIA_UNREADABLE = "stt:media-unreadable";

/** IPC response: main → renderer. */
export interface SttTranscribeResponse {
	segments: SttPhraseSegment[];
	wordSegments: SttWordSegment[];
	detectedLanguage: string;
	backend: SttBackend;
	/**
	 * Summed over every chunk of this request — and absent unless ALL of them
	 * reported, because a total that quietly skips a chunk describes a shorter
	 * recording than the one that was transcribed.
	 */
	timing?: SttTiming;
	/** Spans this response covers (landed + skipped), merged and sorted. */
	completedRanges?: SttTimeRange[];
	/** Preset actually used. */
	modelId?: SttPassModelId;
}

/** IPC success envelope; thrown errors cross as a rejection. */
export type SttTranscribeResult = SttTranscribeResponse;
/**
 * Streaming PCM session (teleprompter follow). Unlike `/inference`, which takes
 * a complete WAV per call, a stream keeps a rolling audio buffer and the
 * language/prompt context inside `whisper-stt-server`; each push appends PCM16
 * (or mono-16k Float32 samples, converted by main) and returns the partial
 * transcript of the rolling window — no temp WAV, no multipart upload.
 */
export interface SttStreamStartRequest {
	language?: string;
	prompt?: string;
}
export interface SttStreamStartResponse {
	streamId: string;
	sampleRate: number;
	format: "pcm16le";
	/** Length of the helper's rolling window, in seconds. */
	maxWindowSec: number;
}
export interface SttStreamPushRequest {
	streamId: string;
	/** Mono 16 kHz samples, converted to PCM16 by the main process. */
	samples?: Float32Array;
	/** Raw PCM16LE mono 16 kHz bytes; used instead of `samples` when present. */
	pcm?: Uint8Array;
	/** Replace the helper's rolling buffer with this chunk instead of appending. */
	reset?: boolean;
	language?: string;
	prompt?: string;
}
export interface SttStreamPartial extends SttTranscribeResponse {
	streamId: string;
	/** Length of the rolling window the helper decoded, in seconds. */
	bufferedSec: number;
	partial: true;
}

/** One model file's presence on disk, for the settings surface. */
export interface SttModelPresence {
	path: string;
	present: boolean;
	bytes: number;
}

export interface SttWhisperModelChoice {
	id: string;
	label: string;
	file: string;
	approximateBytes: number;
	noteKey: string;
	selected: boolean;
}

/**
 * What Settings → AI shows about the local engine: whether the native helper was found,
 * which backend it targets, and whether the GGML models are already downloaded.
 */
export interface SttRuntimeStatus {
	engine: {
		available: boolean;
		path: string | null;
		backend: SttBackend;
		/** True when the path came from the user's chosen file rather than the bundled one. */
		customPath: boolean;
		running: boolean;
		lastError: string | null;
	};
	models: {
		dir: string;
		ready: boolean;
		whisper: SttModelPresence;
		vad: SttModelPresence;
	};
	/** The selectable Whisper presets, with the currently selected one flagged. */
	whisperModels: SttWhisperModelChoice[];
}

export interface SttChooseBinaryResult {
	canceled: boolean;
	status: SttRuntimeStatus;
}

/** A detected speech segment with timestamps in seconds. */
export interface SttVadSegment {
	startSec: number;
	endSec: number;
}

/**
 * Payload the renderer hands the main process to remember a (possibly partial)
 * transcription across editor sessions. The main process adds the source
 * file's size/mtime fingerprint and refuses to restore it once the file has
 * changed.
 */
export interface SttJobSaveInput {
	key: string;
	sourcePath: string;
	completedRanges: SttTimeRange[];
	segments: SttPhraseSegment[];
	wordSegments: SttWordSegment[];
	detectedLanguage: string;
	/** True once the quality pass has replaced the fast pass. */
	quality: boolean;
	/** Which model produced `segments` (diagnostics). */
	modelId?: SttPassModelId;
}

/** One persisted transcription job as read back by the renderer. */
export interface SttSavedJob extends SttJobSaveInput {
	size: number;
	mtimeMs: number;
	updatedAtMs: number;
}
