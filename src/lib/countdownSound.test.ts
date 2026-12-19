import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CANCEL_END_HZ,
	CANCEL_START_HZ,
	CountdownSoundPlayer,
	GO_HIGH_HZ,
	GO_LOW_HZ,
	TICK_HZ,
} from "./countdownSound";

class FakeAudioParam {
	value: number;
	ramps: Array<{ value: number; time: number }> = [];
	constructor(value: number) {
		this.value = value;
	}
	setValueAtTime(value: number, time: number) {
		this.value = value;
		return this;
	}
	exponentialRampToValueAtTime(value: number, time: number) {
		this.ramps.push({ value, time });
		this.value = value;
		return this;
	}
}

class FakeOscillator {
	type: OscillatorType = "sine";
	frequency = new FakeAudioParam(440);
	onended: (() => void) | null = null;
	startedAt: number | null = null;
	stoppedAt: number | null = null;
	stopCalls = 0;
	connect = vi.fn();
	disconnect = vi.fn();
	constructor(private readonly context: FakeAudioContext) {}
	start(time: number) {
		this.startedAt = time;
	}
	stop(time?: number) {
		this.stopCalls += 1;
		if (this.stoppedAt === null) this.stoppedAt = time ?? this.context.currentTime;
	}
	finish() {
		this.onended?.();
	}
}

class FakeGain {
	gain = new FakeAudioParam(1);
	connect = vi.fn();
	disconnect = vi.fn();
}

class FakeAudioContext {
	state: AudioContextState = "running";
	currentTime = 10;
	destination = {} as AudioDestinationNode;
	oscillators: FakeOscillator[] = [];
	gains: FakeGain[] = [];
	resume = vi.fn(async () => {
		this.state = "running";
	});
	close = vi.fn(async () => {
		this.state = "closed";
	});
	createOscillator() {
		const osc = new FakeOscillator(this);
		this.oscillators.push(osc);
		return osc as unknown as OscillatorNode;
	}
	createGain() {
		const gain = new FakeGain();
		this.gains.push(gain);
		return gain as unknown as GainNode;
	}
}

function setup() {
	const contexts: FakeAudioContext[] = [];
	const player = new CountdownSoundPlayer(() => {
		const context = new FakeAudioContext();
		contexts.push(context);
		return context as unknown as AudioContext;
	});
	return { player, contexts };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("CountdownSoundPlayer", () => {
	it("plays the same soft tick for 3, 2 and 1", () => {
		const { player, contexts } = setup();
		for (const value of [3, 2, 1]) {
			player.playTick(value);
			const osc = contexts[0].oscillators.at(-1);
			expect(osc?.type).toBe("triangle");
			expect(osc?.frequency.value).toBe(TICK_HZ);
			expect(osc?.startedAt).toBe(10);
			expect(osc?.stoppedAt).toBeGreaterThan(10);
			const gain = contexts[0].gains.at(-1)?.gain;
			expect(gain?.ramps[0]?.value).toBeGreaterThan(0);
			expect(gain?.ramps.at(-1)?.value).toBeCloseTo(0.0001);
		}
		// Each tick replaced the voices of the previous digit.
		expect(contexts[0].oscillators).toHaveLength(3);
		expect(contexts[0].oscillators[0].stopCalls).toBeGreaterThanOrEqual(2);
	});

	it("plays a distinct rising start chime", () => {
		const { player, contexts } = setup();
		player.playGoNotes();
		const oscs = contexts[0].oscillators;
		expect(oscs.filter((osc) => osc.frequency.value === TICK_HZ)).toHaveLength(0);
		expect(oscs).toHaveLength(4);
		expect(oscs.map((osc) => osc.frequency.value)).toEqual([
			GO_LOW_HZ,
			GO_LOW_HZ * 2,
			GO_HIGH_HZ,
			GO_HIGH_HZ * 2,
		]);
		expect(oscs[2].startedAt).toBeCloseTo(10.11);
	});

	it("stays silent when switched off or turned down to zero", () => {
		const { player, contexts } = setup();
		player.setSettings({ enabled: false });
		player.playTick(3);
		player.playGoNotes();
		expect(contexts).toHaveLength(0);

		const second = setup();
		second.player.setSettings({ volume: 0 });
		second.player.playTick(1);
		second.player.playGoNotes();
		expect(second.contexts).toHaveLength(0);
	});

	it("plays a falling cancel glide and drops earlier cues", () => {
		const { player, contexts } = setup();
		player.playTick(1);
		player.playCancel();

		const oscs = contexts[0].oscillators;
		expect(oscs).toHaveLength(2);
		const cancel = oscs.at(-1);
		expect(cancel?.frequency.value).toBe(CANCEL_END_HZ);
		const glideTime = cancel?.frequency.ramps.at(-1)?.time ?? 0;
		expect(glideTime).toBeCloseTo(10.2);
		// Earlier tick notes were stopped before the glide.
		expect(oscs[0].stopCalls).toBeGreaterThanOrEqual(2);
		expect(CANCEL_END_HZ).toBeLessThan(CANCEL_START_HZ);
	});

	it("resumes a suspended context and tolerates missing Web Audio", () => {
		const contexts: FakeAudioContext[] = [];
		const player = new CountdownSoundPlayer(() => {
			const context = new FakeAudioContext();
			context.state = "suspended";
			contexts.push(context);
			return context as unknown as AudioContext;
		});
		player.playTick(2);
		expect(contexts[0].resume).toHaveBeenCalledOnce();

		const factory = vi.fn(() => null);
		const noAudio = new CountdownSoundPlayer(factory);
		expect(() => {
			noAudio.playTick(3);
			noAudio.playTick(2);
			noAudio.playCancel();
		}).not.toThrow();
		expect(factory).toHaveBeenCalledOnce();
	});

	it("turning sound off stops sounding voices", () => {
		const { player, contexts } = setup();
		player.playTick(3);
		player.playGoNotes();
		player.setSettings({ enabled: false });
		expect(contexts[0].oscillators[0].stopCalls).toBeGreaterThanOrEqual(2);
	});
});
