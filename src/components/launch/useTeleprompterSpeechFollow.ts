import { type RefObject, useEffect, useRef, useState } from "react";
import {
	acceptFollowTarget,
	alignFollowWords,
	buildFollowPrompt,
	clearPendingFollowTarget,
	createFollowStabilityGate,
	detectScriptLanguage,
	estimateFollowRate,
	type FollowRecognizedWord,
} from "./notesFollowAlign";
import {
	type FollowSpeechState,
	getFollowClockMs,
	getPlausibleFollowAdvance,
	getRmsLevel,
	getTeleprompterWords,
	TELEPROMPTER_FOLLOW_FULL_LEVEL,
	TELEPROMPTER_FOLLOW_THRESHOLD,
	type TeleprompterFollowDriver,
} from "./notesTeleprompter";

/** Mono samples the local whisper server expects; Chromium resamples the mic for us. */
export const TELEPROMPTER_ASR_SAMPLE_RATE = 16_000;

/** ScriptProcessor batch size at 16 kHz (~32 ms) for the shortest capture-to-send path. */
const PROCESSOR_BUFFER_SIZE = 512;
/** Silence after which the tail of the last phrase is flushed for recognition. */
const FLUSH_SILENCE_MS = 280;
/** Minimum new speech before another rolling-window inference is worth running. */
const MIN_NEW_SPEECH_MS = 220;
/** How much recent audio each rolling-window inference sees. */
const MAX_WINDOW_MS = 2_800;
/** Audio kept from just before speech starts, so the first syllable is not clipped. */
const PREROLL_MS = 300;
/** Floor between two inferences so a fast machine does not hammer the helper. */
const MIN_REQUEST_INTERVAL_MS = 250;

const SAMPLE_RATE = TELEPROMPTER_ASR_SAMPLE_RATE;
const MAX_WINDOW_SAMPLES = Math.round((MAX_WINDOW_MS / 1000) * SAMPLE_RATE);
const PREROLL_SAMPLES = Math.round((PREROLL_MS / 1000) * SAMPLE_RATE);
const MIN_NEW_SPEECH_SAMPLES = Math.round((MIN_NEW_SPEECH_MS / 1000) * SAMPLE_RATE);

type Options = {
	/** True while the teleprompter is following by voice (follow mode + playing). */
	enabled: boolean;
	/** `speech` runs local recognition + alignment; `volume` only opens the microphone meter. */
	driver?: TeleprompterFollowDriver;
	/** Script tokens in reading order, updated whenever the layout is measured. */
	tokensRef: { current: string[] };
	/** Shared cursor (next token to read) read and written by alignment. */
	cursorRef: { current: number };
	voiceMeterRef: RefObject<HTMLDivElement | null>;
	/** Shared speaking-rate estimate (script tokens per second) read by the highlight animator. */
	pacingRef?: { current: number };
	/** Shared voice-activity / recognition-latency state for speculative highlight lead. */
	speechStateRef?: { current: FollowSpeechState };
	onAdvance: (nextIndex: number) => void;
	onEnd: () => void;
};

type SttApi = NonNullable<Window["electronAPI"]>["stt"];
type SttResult = Awaited<ReturnType<SttApi["transcribe"]>>;

function getSttApi(): SttApi | undefined {
	return typeof window === "undefined" ? undefined : window.electronAPI?.stt;
}

/**
 * Join Whisper's word segments into text the script tokenizer can align. The spaces between
 * segments were trimmed by the STT pipeline, so joining with `""` would fuse English words
 * ("welcome" + "to" -> "welcometo") into one token; CJK tokenization ignores spaces, so
 * joining with a space works for both.
 */
export function transcriptText(result: Awaited<ReturnType<SttApi["transcribe"]>>): string {
	if (result.wordSegments && result.wordSegments.length > 0) {
		return result.wordSegments.map((word) => word.word).join(" ");
	}
	return (result.segments ?? []).map((segment) => segment.text).join(" ");
}

/**
 * Flatten the recogniser's words/phrases into the script's token units, keeping word
 * timings so alignment can map each matched token back to when it was spoken.
 */
export function recognizedFollowWords(
	result: Awaited<ReturnType<SttApi["transcribe"]>>,
): FollowRecognizedWord[] {
	const words: FollowRecognizedWord[] = [];
	const pushText = (text: string, startSec?: number, endSec?: number) => {
		for (const { start, end } of getTeleprompterWords(text)) {
			words.push({ text: text.slice(start, end), startSec, endSec });
		}
	};
	if (result.wordSegments && result.wordSegments.length > 0) {
		for (const word of result.wordSegments) {
			pushText(word.word, word.startSec, word.endSec);
		}
	} else {
		for (const segment of result.segments ?? []) {
			pushText(segment.text, segment.startSec, segment.endSec);
		}
	}
	return words;
}

/**
 * Follow mode's speech tracking: records the microphone into a rolling window, repeatedly
 * transcribes the most recent ~2.8 s with the app's local whisper engine, and aligns the
 * tail of each transcript against the script to move the cursor to what the reader has
 * actually said. Re-transcribing overlapping windows every few hundred milliseconds keeps
 * the cursor close to real time without waiting for a whole phrase to end; the wider window
 * gives Whisper enough context that short clips are not cut mid-word. When speech tracking
 * is unavailable the caller falls back to voice-volume scrolling (`recognitionFailed`).
 */
export function useTeleprompterSpeechFollow(options: Options): {
	analyserRef: RefObject<AnalyserNode | null>;
	microphoneFailed: boolean;
	recognitionFailed: boolean;
} {
	const optionsRef = useRef(options);
	optionsRef.current = options;
	const analyserRef = useRef<AnalyserNode | null>(null);
	const [microphoneFailed, setMicrophoneFailed] = useState(false);
	const [recognitionFailed, setRecognitionFailed] = useState(false);

	useEffect(() => {
		const resetFollowState = () => {
			const current = optionsRef.current;
			if (current.pacingRef) {
				current.pacingRef.current = 0;
			}
			if (current.speechStateRef) {
				current.speechStateRef.current.lastVoiceAt = Number.NEGATIVE_INFINITY;
				current.speechStateRef.current.lastResultAt = Number.NEGATIVE_INFINITY;
				current.speechStateRef.current.latencyMs = 0;
			}
		};
		if (!options.enabled) {
			analyserRef.current = null;
			resetFollowState();
			setMicrophoneFailed(false);
			setRecognitionFailed(false);
			return;
		}
		const driver = options.driver ?? "speech";
		resetFollowState();

		let cancelled = false;
		let stream: MediaStream | null = null;
		let audioContext: AudioContext | null = null;
		let processor: ScriptProcessorNode | null = null;
		let muted: GainNode | null = null;
		let recognitionDisabled = false;
		let language: string | undefined;

		// Rolling audio window in batches; trimmed to MAX_WINDOW_SAMPLES from the front.
		let windowChunks: Float32Array[] = [];
		let windowSamples = 0;
		let speaking = false;
		let silenceSamples = 0;
		/** Speech samples captured since the last inference snapshot. */
		let newSpeechSamples = 0;

		let processing = false;
		let pendingForce = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let lastSentAt = 0;
		let lastDurationMs = 0;
		// Streaming PCM session (local whisper helper). Null → whole-window `/inference`.
		let streamId: string | null = null;
		/** Audio captured since the last reset snapshot, sent as the next delta. */
		let pendingChunks: Float32Array[] = [];
		let pendingSamples = 0;
		let needsReset = true;
		const stabilityGate = createFollowStabilityGate();

		function trimWindow(targetSamples: number): void {
			while (windowChunks.length > 0 && windowSamples - windowChunks[0].length >= targetSamples) {
				windowSamples -= windowChunks[0].length;
				windowChunks.shift();
			}
			if (windowSamples > targetSamples && windowChunks.length > 0) {
				const excess = windowSamples - targetSamples;
				windowChunks[0] = windowChunks[0].slice(excess);
				windowSamples = targetSamples;
			}
		}

		function appendWindow(batch: Float32Array): void {
			windowChunks.push(batch);
			windowSamples += batch.length;
			if (windowSamples > MAX_WINDOW_SAMPLES) {
				trimWindow(MAX_WINDOW_SAMPLES);
			}
		}

		function takeWindow(): Float32Array {
			const samples = new Float32Array(windowSamples);
			let offset = 0;
			for (const part of windowChunks) {
				samples.set(part, offset);
				offset += part.length;
			}
			return samples;
		}
		function queuePending(batch: Float32Array): void {
			pendingChunks.push(batch);
			pendingSamples += batch.length;
			while (
				pendingChunks.length > 0 &&
				pendingSamples - pendingChunks[0].length >= MAX_WINDOW_SAMPLES
			) {
				pendingSamples -= pendingChunks[0].length;
				pendingChunks.shift();
			}
			if (pendingSamples > MAX_WINDOW_SAMPLES && pendingChunks.length > 0) {
				const excess = pendingSamples - MAX_WINDOW_SAMPLES;
				pendingChunks[0] = pendingChunks[0].slice(excess);
				pendingSamples = MAX_WINDOW_SAMPLES;
			}
		}
		function clearPending(): void {
			pendingChunks = [];
			pendingSamples = 0;
		}
		function takePending(): Float32Array {
			const samples = new Float32Array(pendingSamples);
			let offset = 0;
			for (const part of pendingChunks) {
				samples.set(part, offset);
				offset += part.length;
			}
			clearPending();
			return samples;
		}

		function minIntervalMs(): number {
			return Math.max(MIN_REQUEST_INTERVAL_MS, Math.round(lastDurationMs + 50));
		}

		function schedule(force: boolean): void {
			if (cancelled || recognitionDisabled) {
				return;
			}
			if (force) {
				pendingForce = true;
			}
			if (newSpeechSamples <= 0) {
				if (force) {
					pendingForce = false;
				}
				return;
			}
			if (processing) {
				return;
			}
			if (!force && newSpeechSamples < MIN_NEW_SPEECH_SAMPLES) {
				return;
			}
			const wait = force ? 0 : Math.max(0, minIntervalMs() - (Date.now() - lastSentAt));
			if (timer !== null) {
				if (!force) {
					return;
				}
				clearTimeout(timer);
			}
			timer = setTimeout(() => {
				timer = null;
				void runTranscribe();
			}, wait);
		}

		async function runTranscribe(): Promise<void> {
			if (cancelled || recognitionDisabled || processing) {
				return;
			}
			const force = pendingForce;
			pendingForce = false;
			if (newSpeechSamples <= 0) {
				return;
			}
			if (!force && newSpeechSamples < MIN_NEW_SPEECH_SAMPLES) {
				// Wait for more speech; the next audio batch reschedules us.
				return;
			}
			const samples = takeWindow();
			if (samples.length === 0) {
				return;
			}
			const reset = needsReset;
			let delta: Float32Array = new Float32Array(0);
			if (streamId && !reset) {
				delta = takePending();
				if (delta.length === 0) {
					// Nothing new was captured (shouldn't happen while newSpeechSamples > 0);
					// keep the window in sync rather than decoding stale audio.
					needsReset = true;
				}
			}
			const requestSpeechSamples = newSpeechSamples;
			newSpeechSamples = 0;
			processing = true;
			lastSentAt = Date.now();
			try {
				const api = getSttApi();
				if (!api?.transcribe) {
					throw new Error("speech recognition unavailable");
				}
				const current = optionsRef.current;
				const tokens = current.tokensRef.current;
				if (!language) {
					const hint = detectScriptLanguage(tokens);
					if (hint) {
						language = hint;
					}
				}
				const prompt = buildFollowPrompt(tokens, current.cursorRef.current);
				const request: { samples: Float32Array; language?: string; prompt?: string } = {
					samples,
				};
				if (language) {
					request.language = language;
				}
				if (prompt) {
					request.prompt = prompt;
				}
				let result: SttResult;
				const activeStreamId = streamId;
				if (activeStreamId && api.streamPush && (reset || delta.length > 0)) {
					const payload = reset ? samples : delta;
					if (reset) {
						clearPending();
						needsReset = false;
					}
					try {
						result = await api.streamPush({
							streamId: activeStreamId,
							samples: payload,
							reset,
							...(language ? { language } : {}),
							...(prompt ? { prompt } : {}),
						});
					} catch (error) {
						if (cancelled) {
							return;
						}
						console.warn(
							"[teleprompter] streaming recognition failed, falling back to whole-window inference:",
							error,
						);
						streamId = null;
						clearPending();
						needsReset = true;
						void api.streamEnd?.(activeStreamId).catch(() => undefined);
						result = await api.transcribe(request);
					}
				} else {
					if (!activeStreamId) {
						needsReset = true;
						clearPending();
					}
					result = await api.transcribe(request);
				}
				if (cancelled) {
					return;
				}
				lastDurationMs = Date.now() - lastSentAt;
				if (current.speechStateRef) {
					current.speechStateRef.current.latencyMs = lastDurationMs;
					current.speechStateRef.current.lastResultAt = getFollowClockMs();
				}
				if (result.detectedLanguage) {
					language = result.detectedLanguage;
				}
				const recognized = recognizedFollowWords(result);
				if (recognized.length === 0 || tokens.length === 0) {
					return;
				}
				const cursor = current.cursorRef.current;
				const alignment = alignFollowWords(tokens, recognized, cursor);
				// A normal advance (alignment starting at/near the cursor) cannot meaningfully
				// outpace the new speech captured since the last request. Rejecting an implausible
				// jump guards against Whisper echoing the prompt glossary on thin audio; a far
				// recovery (cursor fell behind) is exempt because it is catching up on a backlog.
				const farRecovery = alignment.originIndex > cursor + 6;
				const freshSpeechMs = (requestSpeechSamples / SAMPLE_RATE) * 1000;
				if (
					!farRecovery &&
					alignment.nextIndex - cursor > getPlausibleFollowAdvance(freshSpeechMs)
				) {
					clearPendingFollowTarget(stabilityGate);
					return;
				}
				if (alignment.nextIndex === cursor) {
					clearPendingFollowTarget(stabilityGate);
					return;
				}
				const now = getFollowClockMs();
				if (!acceptFollowTarget(stabilityGate, cursor, alignment.nextIndex, now)) {
					return;
				}
				if (alignment.nextIndex > cursor) {
					const rate = estimateFollowRate(alignment.matches, cursor);
					if (rate !== null && current.pacingRef) {
						const previous = current.pacingRef.current;
						current.pacingRef.current =
							Number.isFinite(previous) && previous > 0 ? previous * 0.55 + rate * 0.45 : rate;
					}
				}
				current.cursorRef.current = alignment.nextIndex;
				current.onAdvance(alignment.nextIndex);
				if (alignment.nextIndex >= tokens.length) {
					current.onEnd();
				}
			} catch (error) {
				if (cancelled) {
					return;
				}
				console.warn("[teleprompter] speech tracking failed:", error);
				recognitionDisabled = true;
				setRecognitionFailed(true);
				if (timer !== null) {
					clearTimeout(timer);
					timer = null;
				}
			} finally {
				processing = false;
				if (cancelled || recognitionDisabled) {
					pendingForce = false;
				} else if (newSpeechSamples > 0) {
					schedule(pendingForce);
				} else {
					pendingForce = false;
				}
			}
		}

		const start = async () => {
			try {
				if (!navigator.mediaDevices?.getUserMedia) {
					throw new Error("microphone unavailable");
				}
				const nextStream = await navigator.mediaDevices.getUserMedia({
					audio: true,
					video: false,
				});
				stream = nextStream;
				if (cancelled) {
					nextStream.getTracks().forEach((track) => track.stop());
					return;
				}

				const context = new AudioContext({
					sampleRate: TELEPROMPTER_ASR_SAMPLE_RATE,
				});
				audioContext = context;
				if (context.state === "suspended") {
					await context.resume();
				}

				const analyser = context.createAnalyser();
				analyser.fftSize = 1024;
				analyser.smoothingTimeConstant = 0.55;
				const source = context.createMediaStreamSource(nextStream);
				source.connect(analyser);
				if (cancelled) {
					return;
				}
				analyserRef.current = analyser;
				setMicrophoneFailed(false);

				// Keep the audio graph pulling (and silent) so the voice meter and the
				// fallback scroll still work even when speech tracking is unavailable.
				const canCreateGain = typeof context.createGain === "function";
				const gain = canCreateGain ? context.createGain() : null;
				if (gain) {
					gain.gain.value = 0;
					muted = gain;
					source.connect(gain);
					// The analyser only gets processed while a path reaches the destination;
					// without this the volume-gated fallback reads silence and never scrolls.
					if (typeof analyser.connect === "function") {
						analyser.connect(gain);
					}
					gain.connect(context.destination);
				}

				if (driver !== "speech") {
					// Volume-driven follow only needs the live analyser; skip the local STT model
					// and every recognition request so low-end machines stay light.
					return;
				}

				const api = getSttApi();
				if (api?.getRuntimeStatus) {
					try {
						const status = await api.getRuntimeStatus();
						if (!status.engine.available || !status.models.ready) {
							recognitionDisabled = true;
							setRecognitionFailed(true);
							return;
						}
					} catch {
						// Older builds without a runtime-status answer: try transcribing anyway.
					}
				}

				if (typeof context.createScriptProcessor !== "function" || !gain) {
					recognitionDisabled = true;
					setRecognitionFailed(true);
					return;
				}

				if (
					typeof api?.streamStart === "function" &&
					typeof api.streamPush === "function" &&
					typeof api.streamEnd === "function"
				) {
					try {
						const started = await api.streamStart({});
						if (cancelled) {
							void api.streamEnd(started.streamId).catch(() => undefined);
							return;
						}
						streamId = started.streamId;
					} catch (error) {
						// Helper without the streaming endpoint: whole-window inference still works.
						console.warn(
							"[teleprompter] streaming recognition unavailable, using whole-window inference:",
							error,
						);
						streamId = null;
					}
				}
				const nextProcessor = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
				processor = nextProcessor;

				nextProcessor.onaudioprocess = (event) => {
					if (cancelled || recognitionDisabled) {
						return;
					}
					const input = event.inputBuffer.getChannelData(0);
					const batch = new Float32Array(input.length);
					batch.set(input);
					const level = getRmsLevel(batch);
					const current = optionsRef.current;
					current.voiceMeterRef.current?.style.setProperty(
						"--voice-level",
						String(Math.min(1, level / TELEPROMPTER_FOLLOW_FULL_LEVEL)),
					);
					appendWindow(batch);

					if (level > TELEPROMPTER_FOLLOW_THRESHOLD) {
						if (!speaking) {
							speaking = true;
							trimWindow(PREROLL_SAMPLES);
							// New utterance: the next stream push replaces the helper's window
							// with this preroll + speech snapshot; deltas start after it.
							needsReset = true;
							clearPending();
						} else if (!needsReset) {
							queuePending(batch);
						}
						if (current.speechStateRef) {
							current.speechStateRef.current.lastVoiceAt = getFollowClockMs();
						}
						silenceSamples = 0;
						newSpeechSamples += batch.length;
						schedule(false);
					} else if (speaking) {
						// Include the trailing silence in the stream so the final words decode.
						if (!needsReset) {
							queuePending(batch);
						}
						silenceSamples += batch.length;
						if (silenceSamples / SAMPLE_RATE >= FLUSH_SILENCE_MS / 1000) {
							speaking = false;
							silenceSamples = 0;
							schedule(true);
						}
					}
				};

				source.connect(nextProcessor);
				nextProcessor.connect(gain);
			} catch {
				if (!cancelled) {
					analyserRef.current = null;
					setMicrophoneFailed(true);
					recognitionDisabled = true;
					setRecognitionFailed(true);
				}
			}
		};

		void start();

		return () => {
			cancelled = true;
			if (timer !== null) {
				clearTimeout(timer);
				timer = null;
			}
			windowChunks = [];
			windowSamples = 0;
			clearPending();
			const deadStreamId = streamId;
			streamId = null;
			if (deadStreamId) {
				void getSttApi()
					?.streamEnd?.(deadStreamId)
					.catch(() => undefined);
			}
			analyserRef.current = null;
			if (processor) {
				processor.onaudioprocess = null;
				processor.disconnect();
			}
			muted?.disconnect();
			stream?.getTracks().forEach((track) => track.stop());
			if (audioContext) {
				void audioContext.close();
			}
			optionsRef.current.voiceMeterRef.current?.style.setProperty("--voice-level", "0");
		};
	}, [options.driver, options.enabled]);

	return { analyserRef, microphoneFailed, recognitionFailed };
}
