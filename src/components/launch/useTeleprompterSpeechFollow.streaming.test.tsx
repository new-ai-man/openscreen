// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTeleprompterSpeechFollow } from "./useTeleprompterSpeechFollow";

const BATCH_SAMPLES = 1024;

type FakeProcessor = {
	onaudioprocess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null;
	connect: () => void;
	disconnect: () => void;
};

class FakeAudioContext {
	static latest: FakeAudioContext | null = null;
	state = "running";
	destination = {};
	processor: FakeProcessor | null = null;

	constructor() {
		FakeAudioContext.latest = this;
	}

	resume = vi.fn(() => Promise.resolve());
	close = vi.fn(() => Promise.resolve());
	createAnalyser = () => ({ fftSize: 0, smoothingTimeConstant: 0 });
	createMediaStreamSource = () => ({ connect: vi.fn() });
	createGain = () => ({
		gain: { value: 1 },
		connect: vi.fn(),
		disconnect: vi.fn(),
	});
	createScriptProcessor = () => {
		const processor: FakeProcessor = {
			onaudioprocess: null,
			connect: vi.fn(),
			disconnect: vi.fn(),
		};
		this.processor = processor;
		return processor;
	};
}

async function flushAsync(): Promise<void> {
	for (let index = 0; index < 6; index += 1) {
		await Promise.resolve();
	}
}

function emitSpeechBatches(processor: FakeProcessor, count: number): void {
	const samples = new Float32Array(BATCH_SAMPLES).fill(0.1);
	for (let index = 0; index < count; index += 1) {
		processor.onaudioprocess?.({
			inputBuffer: { getChannelData: () => samples },
		});
	}
}

describe("useTeleprompterSpeechFollow rolling window", () => {
	const transcribe = vi.fn();

	beforeEach(() => {
		vi.useFakeTimers();
		FakeAudioContext.latest = null;
		transcribe.mockReset();
		transcribe.mockResolvedValue({
			wordSegments: [],
			segments: [{ text: "甲乙", startSec: 0, endSec: 0.4 }],
			detectedLanguage: "zh",
			backend: "whispercpp-cpu",
		});
		vi.stubGlobal("AudioContext", FakeAudioContext);
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(() =>
					Promise.resolve({
						getTracks: () => [{ stop: vi.fn() }],
					}),
				),
			},
		});
		Object.defineProperty(window, "electronAPI", {
			configurable: true,
			value: {
				stt: {
					getRuntimeStatus: vi.fn().mockResolvedValue({
						engine: { available: true },
						models: { ready: true },
					}),
					transcribe,
				},
			},
		});
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, "mediaDevices");
		Reflect.deleteProperty(window, "electronAPI");
	});

	it("transcribes overlapping recent audio while speaking and advances the cursor each time", async () => {
		const tokensRef = { current: [..."甲乙丙丁"] };
		const cursorRef = { current: 0 };
		const onAdvance = vi.fn((index: number) => {
			cursorRef.current = index;
		});
		const onEnd = vi.fn();

		const { unmount } = renderHook(() =>
			useTeleprompterSpeechFollow({
				enabled: true,
				tokensRef,
				cursorRef,
				voiceMeterRef: { current: null },
				onAdvance,
				onEnd,
			}),
		);

		await act(async () => {
			await flushAsync();
		});
		const processor = FakeAudioContext.latest?.processor;
		expect(processor).not.toBeNull();

		// Five 64 ms speech batches clear the minimum new-speech budget and schedule an inference.
		act(() => emitSpeechBatches(processor as FakeProcessor, 5));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
			await flushAsync();
		});

		expect(transcribe).toHaveBeenCalledTimes(1);
		expect(transcribe.mock.calls[0][0].samples.length).toBe(5 * BATCH_SAMPLES);
		expect(transcribe.mock.calls[0][0].prompt).toBe("甲乙丙丁");
		expect(transcribe.mock.calls[0][0].language).toBe("zh");
		expect(onAdvance).toHaveBeenLastCalledWith(2);

		// More speech arrives; after the interval another rolling window is transcribed.
		transcribe.mockResolvedValueOnce({
			wordSegments: [],
			segments: [{ text: "甲乙丙丁", startSec: 0, endSec: 0.6 }],
			detectedLanguage: "zh",
			backend: "whispercpp-cpu",
		});
		act(() => emitSpeechBatches(processor as FakeProcessor, 8));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
			await flushAsync();
		});

		expect(transcribe).toHaveBeenCalledTimes(2);
		expect(transcribe.mock.calls[1][0].samples.length).toBeGreaterThan(0);
		expect(onAdvance).toHaveBeenLastCalledWith(4);
		expect(onEnd).toHaveBeenCalled();

		unmount();
	});

	it("only opens the microphone meter when the volume driver is selected", async () => {
		const tokensRef = { current: [..."甲乙丙丁"] };
		const cursorRef = { current: 0 };
		const onAdvance = vi.fn();

		const { unmount } = renderHook(() =>
			useTeleprompterSpeechFollow({
				enabled: true,
				driver: "volume",
				tokensRef,
				cursorRef,
				voiceMeterRef: { current: null },
				onAdvance,
				onEnd: vi.fn(),
			}),
		);

		await act(async () => {
			await flushAsync();
		});
		expect(FakeAudioContext.latest).not.toBeNull();
		expect(FakeAudioContext.latest?.processor).toBeNull();
		expect(transcribe).not.toHaveBeenCalled();
		expect(onAdvance).not.toHaveBeenCalled();
		unmount();
	});
});

describe("useTeleprompterSpeechFollow streaming PCM session", () => {
	const transcribe = vi.fn();
	const streamStart = vi.fn();
	const streamPush = vi.fn();
	const streamEnd = vi.fn();
	const okTranscript = {
		wordSegments: [],
		segments: [{ text: "甲乙", startSec: 0, endSec: 0.4 }],
		detectedLanguage: "zh",
		backend: "whispercpp-cpu",
	};
	beforeEach(() => {
		vi.useFakeTimers();
		FakeAudioContext.latest = null;
		transcribe.mockReset();
		streamStart.mockReset();
		streamPush.mockReset();
		streamEnd.mockReset();
		transcribe.mockResolvedValue(okTranscript);
		streamStart.mockResolvedValue({
			streamId: "s1",
			sampleRate: 16000,
			format: "pcm16le",
			maxWindowSec: 2.8,
		});
		streamPush.mockResolvedValue({
			...okTranscript,
			streamId: "s1",
			bufferedSec: 0.32,
			partial: true,
		});
		streamEnd.mockResolvedValue(undefined);
		vi.stubGlobal("AudioContext", FakeAudioContext);
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(() =>
					Promise.resolve({
						getTracks: () => [{ stop: vi.fn() }],
					}),
				),
			},
		});
		Object.defineProperty(window, "electronAPI", {
			configurable: true,
			value: {
				stt: {
					getRuntimeStatus: vi.fn().mockResolvedValue({
						engine: { available: true },
						models: { ready: true },
					}),
					transcribe,
					streamStart,
					streamPush,
					streamEnd,
				},
			},
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, "mediaDevices");
		Reflect.deleteProperty(window, "electronAPI");
	});
	function mountFollow() {
		const tokensRef = { current: [..."甲乙丙丁"] };
		const cursorRef = { current: 0 };
		const onAdvance = vi.fn((index: number) => {
			cursorRef.current = index;
		});
		const onEnd = vi.fn();
		const rendered = renderHook(() =>
			useTeleprompterSpeechFollow({
				enabled: true,
				tokensRef,
				cursorRef,
				voiceMeterRef: { current: null },
				onAdvance,
				onEnd,
			}),
		);
		return { ...rendered, onAdvance, onEnd };
	}
	it("sends the first window as a reset and then only new audio deltas, closing on unmount", async () => {
		const { unmount, onAdvance, onEnd } = mountFollow();
		await act(async () => {
			await flushAsync();
		});
		expect(streamStart).toHaveBeenCalledTimes(1);
		expect(streamStart).toHaveBeenCalledWith({});
		const processor = FakeAudioContext.latest?.processor as FakeProcessor;
		expect(processor).toBeTruthy();
		act(() => emitSpeechBatches(processor, 5));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
			await flushAsync();
		});
		expect(transcribe).not.toHaveBeenCalled();
		expect(streamPush).toHaveBeenCalledTimes(1);
		expect(streamPush.mock.calls[0][0]).toMatchObject({
			streamId: "s1",
			reset: true,
			language: "zh",
			prompt: "甲乙丙丁",
		});
		expect(streamPush.mock.calls[0][0].samples.length).toBe(5 * BATCH_SAMPLES);
		expect(onAdvance).toHaveBeenLastCalledWith(2);
		streamPush.mockResolvedValueOnce({
			wordSegments: [],
			segments: [{ text: "甲乙丙丁", startSec: 0, endSec: 0.6 }],
			detectedLanguage: "zh",
			backend: "whispercpp-cpu",
			streamId: "s1",
			bufferedSec: 0.8,
			partial: true,
		});
		act(() => emitSpeechBatches(processor, 8));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
			await flushAsync();
		});
		expect(streamPush).toHaveBeenCalledTimes(2);
		expect(streamPush.mock.calls[1][0]).toMatchObject({ streamId: "s1", reset: false });
		expect(streamPush.mock.calls[1][0].samples.length).toBe(8 * BATCH_SAMPLES);
		expect(onAdvance).toHaveBeenLastCalledWith(4);
		expect(onEnd).toHaveBeenCalled();
		unmount();
		expect(streamEnd).toHaveBeenCalledWith("s1");
	});
	it("falls back to whole-window inference when a stream push fails", async () => {
		streamPush.mockRejectedValueOnce(new Error("stream died"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const { result, unmount, onAdvance } = mountFollow();
		await act(async () => {
			await flushAsync();
		});
		const processor = FakeAudioContext.latest?.processor as FakeProcessor;
		act(() => emitSpeechBatches(processor, 5));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
			await flushAsync();
		});
		expect(streamEnd).toHaveBeenCalledWith("s1");
		expect(transcribe).toHaveBeenCalledTimes(1);
		expect(transcribe.mock.calls[0][0].samples.length).toBe(5 * BATCH_SAMPLES);
		expect(onAdvance).toHaveBeenLastCalledWith(2);
		expect(result.current.recognitionFailed).toBe(false);
		// Subsequent rounds stay on the legacy path.
		act(() => emitSpeechBatches(processor, 8));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(500);
			await flushAsync();
		});
		expect(transcribe).toHaveBeenCalledTimes(2);
		expect(streamPush).toHaveBeenCalledTimes(1);
		warn.mockRestore();
		unmount();
	});
	it("falls back to whole-window inference when the helper cannot open a stream", async () => {
		streamStart.mockRejectedValueOnce(new Error("no /stream/start"));
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const { result, unmount, onAdvance } = mountFollow();
		await act(async () => {
			await flushAsync();
		});
		const processor = FakeAudioContext.latest?.processor as FakeProcessor;
		act(() => emitSpeechBatches(processor, 5));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
			await flushAsync();
		});
		expect(streamPush).not.toHaveBeenCalled();
		expect(transcribe).toHaveBeenCalledTimes(1);
		expect(onAdvance).toHaveBeenLastCalledWith(2);
		expect(result.current.recognitionFailed).toBe(false);
		warn.mockRestore();
		unmount();
	});
});
