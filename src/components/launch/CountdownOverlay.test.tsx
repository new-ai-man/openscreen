// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CANCEL_END_HZ,
	GO_DELAY_MS,
	GO_HIGH_HZ,
	GO_LOW_HZ,
	LAST_TICK_HIGH_HZ,
	LAST_TICK_LOW_HZ,
	TICK_HZ,
} from "@/lib/countdownSound";
import { CLEARED_AFTER_FRAMES, CountdownOverlay } from "./CountdownOverlay";

type ValueListener = (value: number | null, runId: number) => void;
type PrefsListener = (prefs: {
	countdownSoundEnabled?: boolean;
	countdownSoundVolume?: number;
}) => void;

interface FakeParam {
	value: number;
	ramps: Array<{ value: number; time: number }>;
	setValueAtTime: (value: number, time: number) => FakeParam;
	exponentialRampToValueAtTime: (value: number, time: number) => FakeParam;
}

function fakeParam(value: number): FakeParam {
	const param: FakeParam = {
		value,
		ramps: [],
		setValueAtTime(next) {
			param.value = next;
			return param;
		},
		exponentialRampToValueAtTime(next, time) {
			param.ramps.push({ value: next, time });
			param.value = next;
			return param;
		},
	};
	return param;
}

class FakeOscillator {
	type: OscillatorType = "sine";
	frequency = fakeParam(440);
	onended: (() => void) | null = null;
	startedAt: number | null = null;
	stoppedAt: number | null = null;
	start = (time: number) => {
		this.startedAt = time;
	};
	stop = (time?: number) => {
		if (this.stoppedAt === null) this.stoppedAt = time ?? null;
	};
	connect = () => undefined;
	disconnect = () => undefined;
}

let audioContexts: FakeAudioContext[] = [];

class FakeAudioContext {
	state: AudioContextState = "running";
	currentTime = 20;
	destination = {};
	oscillators: FakeOscillator[] = [];
	resume = vi.fn(async () => undefined);
	close = vi.fn(async () => undefined);
	constructor() {
		audioContexts.push(this);
	}
	createOscillator() {
		const oscillator = new FakeOscillator();
		this.oscillators.push(oscillator);
		return oscillator;
	}
	createGain() {
		return { gain: fakeParam(1), connect: () => undefined, disconnect: () => undefined };
	}
}

describe("CountdownOverlay", () => {
	let pushValue: ValueListener = () => undefined;
	let pushPrefs: PrefsListener = () => undefined;
	let frames: FrameRequestCallback[] = [];
	let textAtFrameRequest: string[] = [];
	let notifyCleared: ReturnType<typeof vi.fn>;
	let container: HTMLElement;

	beforeEach(() => {
		frames = [];
		audioContexts = [];
		textAtFrameRequest = [];
		notifyCleared = vi.fn();
		vi.stubGlobal("AudioContext", FakeAudioContext);
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			textAtFrameRequest.push(container?.textContent ?? "");
			frames.push(callback);
			return frames.length;
		});
		window.electronAPI = {
			...window.electronAPI,
			onCountdownOverlayValue: (listener: ValueListener) => {
				pushValue = listener;
				return () => undefined;
			},
			onRecordingPrefsChanged: (listener: PrefsListener) => {
				pushPrefs = listener;
				return () => undefined;
			},
			getRecordingPrefs: vi.fn(async () => ({
				countdownSoundEnabled: true,
				countdownSoundVolume: 0.65,
			})),
			notifyCountdownOverlayCleared: notifyCleared,
		} as unknown as typeof window.electronAPI;
		({ container } = render(<CountdownOverlay />));
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	/** Runs the display frame the renderer is waiting on. */
	const nextFrame = () => {
		const callback = frames.shift();
		if (!callback) {
			throw new Error("no animation frame was requested");
		}
		act(() => callback(performance.now()));
	};

	it("reports the clear only after the empty state has been painted for a few frames", () => {
		act(() => pushValue(1, 9));
		expect(container.textContent).toBe("1");

		act(() => pushValue(null, 9));

		// The digit is gone before the first frame is even requested, so every frame counted
		// is a frame without it — a batched update would have counted one that still had it.
		expect(textAtFrameRequest[0]).toBe("");
		for (let frame = 1; frame < CLEARED_AFTER_FRAMES; frame += 1) {
			nextFrame();
			expect(notifyCleared).not.toHaveBeenCalled();
		}
		nextFrame();
		expect(notifyCleared).toHaveBeenCalledExactlyOnceWith(9);
		expect(frames).toHaveLength(0);
	});

	it("reports nothing while it is showing a digit", () => {
		act(() => pushValue(3, 2));
		act(() => pushValue(2, 2));

		expect(frames).toHaveLength(0);
		expect(notifyCleared).not.toHaveBeenCalled();
	});

	it("ticks each second, accents the last second, and glides down on cancel", () => {
		act(() => pushValue(3, 4));
		expect(audioContexts).toHaveLength(1);
		const context = audioContexts[0];
		const firstTick = context.oscillators.at(-1);
		expect(firstTick?.type).toBe("triangle");
		expect(firstTick?.frequency.value).toBe(TICK_HZ);
		expect(firstTick?.startedAt).toBe(20);

		act(() => pushValue(2, 4));
		expect(context.oscillators).toHaveLength(2);
		expect(context.oscillators.at(-1)?.frequency.value).toBe(TICK_HZ);

		act(() => pushValue(1, 4));
		expect(context.oscillators).toHaveLength(4);
		expect(context.oscillators[2].frequency.value).toBe(LAST_TICK_LOW_HZ);
		expect(context.oscillators[3].frequency.value).toBe(LAST_TICK_HIGH_HZ);
		expect(context.oscillators[3].startedAt).toBeCloseTo(20.075);

		act(() => pushValue(null, 4));
		const cancel = context.oscillators.at(-1);
		expect(context.oscillators).toHaveLength(5);
		expect(cancel?.frequency.value).toBe(CANCEL_END_HZ);
		expect(cancel?.frequency.ramps).toEqual([{ value: CANCEL_END_HZ, time: 20.2 }]);
	});

	it("plays the rising go chime after the final tick on natural completion", () => {
		vi.useFakeTimers();
		act(() => pushValue(1, 7));
		const context = audioContexts[0];
		expect(context.oscillators).toHaveLength(2);

		act(() => vi.advanceTimersByTime(GO_DELAY_MS - 1));
		expect(context.oscillators).toHaveLength(2);
		act(() => vi.advanceTimersByTime(1));
		expect(context.oscillators).toHaveLength(6);
		expect(context.oscillators.slice(2).map((oscillator) => oscillator.frequency.value)).toEqual([
			GO_LOW_HZ,
			GO_LOW_HZ * 2,
			GO_HIGH_HZ,
			GO_HIGH_HZ * 2,
		]);
		expect(context.oscillators[4].startedAt).toBeCloseTo(20.09);

		// A natural completion keeps the chime and adds no cancel glide.
		act(() => pushValue(null, 7));
		expect(context.oscillators).toHaveLength(6);
	});

	it("drops the pending go chime and falls into the cancel glide when hidden early", () => {
		vi.useFakeTimers();
		act(() => pushValue(1, 8));
		act(() => vi.advanceTimersByTime(GO_DELAY_MS - 10));
		act(() => pushValue(null, 8));
		act(() => vi.advanceTimersByTime(GO_DELAY_MS));
		const oscillators = audioContexts[0].oscillators;
		expect(oscillators).toHaveLength(3);
		expect(oscillators.at(-1)?.frequency.value).toBe(CANCEL_END_HZ);
	});

	it("does not let a stale clear from an earlier run stop the current countdown", () => {
		vi.useFakeTimers();
		act(() => pushValue(1, 1));
		act(() => pushValue(1, 2));
		const context = audioContexts[0];
		const before = context.oscillators.length;
		act(() => pushValue(null, 1));
		expect(context.oscillators).toHaveLength(before);
		act(() => vi.advanceTimersByTime(GO_DELAY_MS));
		expect(context.oscillators).toHaveLength(before + 4);
	});

	it("stays silent with sound switched off or turned down to zero", () => {
		act(() => pushPrefs({ countdownSoundEnabled: false, countdownSoundVolume: 0.65 }));
		act(() => pushValue(3, 5));
		act(() => pushValue(1, 5));
		expect(audioContexts).toHaveLength(0);

		act(() => pushPrefs({ countdownSoundEnabled: true, countdownSoundVolume: 0 }));
		act(() => pushValue(2, 5));
		expect(audioContexts).toHaveLength(0);
	});
});
