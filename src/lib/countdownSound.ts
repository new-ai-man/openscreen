/**
 * Soft synthesized tones for the recording start countdown.
 *
 * Every voice is built from an OscillatorNode + GainNode envelope, so the app
 * ships no audio assets for it. The player stays silent when the user turned
 * the sound off, slid the volume to zero, or the environment has no Web Audio
 * (older embedded browser / tests without an AudioContext stub).
 */

export interface CountdownSoundSettings {
	enabled: boolean;
	volume: number;
}

export type AudioContextFactory = () => AudioContext | null;

export const COUNTDOWN_SOUND_DEFAULTS: CountdownSoundSettings = {
	enabled: true,
	volume: 0.65,
};

/** Regular 3 / 2 second tick. */
export const TICK_HZ = 587.33;
/** Last-second accent: two short notes rising in pitch. */
export const LAST_TICK_LOW_HZ = 880;
export const LAST_TICK_HIGH_HZ = 1108.73;
/** Start chime: a rising fifth when capture begins. */
export const GO_LOW_HZ = 659.25;
export const GO_HIGH_HZ = 880;
/** How far into the final countdown second the go chime begins: just ahead of the overlay
 * clear at the 1 s mark, so the rising notes land on the capture start. */
export const GO_DELAY_MS = 900;
/** Cancel glide, falling so it can't be mistaken for the start chime. */
export const CANCEL_START_HZ = 440;
export const CANCEL_END_HZ = 293.66;

const MAX_OUTPUT_GAIN = 0.8;
const ATTACK_SECONDS = 0.006;

interface ToneOptions {
	type?: OscillatorType;
	glideTo?: number;
}

interface Voice {
	osc: OscillatorNode;
	gain: GainNode;
}

function defaultAudioContextFactory(): AudioContext | null {
	const scope = globalThis as typeof globalThis & {
		AudioContext?: typeof AudioContext;
		webkitAudioContext?: typeof AudioContext;
	};
	const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
	if (!Ctor) return null;
	try {
		return new Ctor();
	} catch {
		return null;
	}
}

export class CountdownSoundPlayer {
	private context: AudioContext | null = null;
	private contextUnavailable = false;
	private settings: CountdownSoundSettings = { ...COUNTDOWN_SOUND_DEFAULTS };
	private active = new Set<Voice>();
	private goTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(private readonly createContext: AudioContextFactory = defaultAudioContextFactory) {}

	setSettings(next: Partial<CountdownSoundSettings>): void {
		this.settings = {
			enabled: typeof next.enabled === "boolean" ? next.enabled : this.settings.enabled,
			volume:
				typeof next.volume === "number" && Number.isFinite(next.volume)
					? Math.min(1, Math.max(0, next.volume))
					: this.settings.volume,
		};
		if (!this.isAudible()) this.silence();
	}

	getSettings(): CountdownSoundSettings {
		return { ...this.settings };
	}

	/** Plays the tick for a countdown digit. Values <= 0 are silent. */
	playTick(value: number): void {
		if (!Number.isFinite(value) || value <= 0) return;
		this.silence();
		if (!this.isAudible()) return;
		if (value <= 1) {
			this.tone(LAST_TICK_LOW_HZ, 0, 0.07, 0.26);
			this.tone(LAST_TICK_HIGH_HZ, 0.075, 0.1, 0.3);
			return;
		}
		this.tone(TICK_HZ, 0, 0.085, 0.24);
	}

	/**
	 * Schedules the go chime after the final tick's leading delay. When the
	 * timer fires, `onPlayed` runs even if sound was switched off meanwhile, so
	 * the overlay can tell a natural completion from a cancel.
	 */
	scheduleGo(delayMs = GO_DELAY_MS, onPlayed?: () => void): void {
		this.cancelScheduledGo();
		if (!this.isAudible()) return;
		this.goTimer = setTimeout(
			() => {
				this.goTimer = null;
				onPlayed?.();
				this.playGoNotes();
			},
			Math.max(0, delayMs),
		);
	}

	/** Clears a pending go chime. Returns whether one was actually pending. */
	cancelScheduledGo(): boolean {
		if (this.goTimer === null) return false;
		clearTimeout(this.goTimer);
		this.goTimer = null;
		return true;
	}

	/** Plays the rising two-note chime that confirms capture is starting. */
	playGoNotes(): void {
		if (!this.isAudible()) return;
		this.chime(GO_LOW_HZ, 0, 0.24, 0.34);
		this.chime(GO_HIGH_HZ, 0.09, 0.29, 0.38);
	}

	/** Falling glide for a countdown the user cancelled. */
	playCancel(): void {
		this.silence();
		if (!this.isAudible()) return;
		this.tone(CANCEL_START_HZ, 0, 0.2, 0.26, { glideTo: CANCEL_END_HZ });
	}

	/** Stops pending and sounding voices without discarding preferences. */
	stop(): void {
		this.silence();
	}

	/** Releases the audio context; a later play recreates it. */
	dispose(): void {
		this.silence();
		const context = this.context;
		this.context = null;
		if (context) {
			void Promise.resolve(context.close()).catch(() => undefined);
		}
	}

	private isAudible(): boolean {
		return this.settings.enabled && this.settings.volume > 0;
	}

	private outputGain(): number {
		return this.isAudible() ? this.settings.volume * MAX_OUTPUT_GAIN : 0;
	}

	private resolveContext(): AudioContext | null {
		if (this.context) return this.context;
		if (this.contextUnavailable) return null;
		try {
			this.context = this.createContext();
		} catch {
			this.context = null;
		}
		if (!this.context) this.contextUnavailable = true;
		return this.context;
	}

	private silence(): void {
		this.cancelScheduledGo();
		for (const voice of this.active) {
			try {
				voice.osc.stop();
			} catch {
				// Already stopped or never started; cleanup runs on ended/next tick.
			}
			this.detach(voice);
		}
		this.active.clear();
	}

	private detach(voice: Voice): void {
		voice.osc.onended = null;
		try {
			voice.osc.disconnect();
			voice.gain.disconnect();
		} catch {
			// Disconnecting a node whose context is closing is harmless.
		}
	}

	private chime(freq: number, offset: number, duration: number, peak: number): void {
		this.tone(freq, offset, duration, peak, { type: "sine" });
		// A quiet octave gives the chime a bell-like edge without harshness.
		this.tone(freq * 2, offset, duration * 0.55, peak * 0.28, { type: "sine" });
	}

	private tone(
		freq: number,
		offsetSeconds: number,
		duration: number,
		peak: number,
		options: ToneOptions = {},
	): void {
		const context = this.resolveContext();
		if (!context) return;
		const peakGain = peak * this.outputGain();
		if (peakGain <= 0) return;
		if (context.state === "suspended") {
			void Promise.resolve(context.resume()).catch(() => undefined);
		}
		const start = context.currentTime + Math.max(0, offsetSeconds);
		const end = start + Math.max(0.02, duration);
		const osc = context.createOscillator();
		const gain = context.createGain();
		osc.type = options.type ?? "triangle";
		osc.frequency.setValueAtTime(Math.max(1, freq), start);
		if (options.glideTo !== undefined) {
			osc.frequency.exponentialRampToValueAtTime(Math.max(1, options.glideTo), end);
		}
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(
			peakGain,
			start + Math.min(ATTACK_SECONDS, (end - start) * 0.3),
		);
		gain.gain.exponentialRampToValueAtTime(0.0001, end);
		osc.connect(gain);
		gain.connect(context.destination);
		const voice: Voice = { osc, gain };
		this.active.add(voice);
		osc.onended = () => {
			this.active.delete(voice);
			this.detach(voice);
		};
		osc.start(start);
		osc.stop(end + 0.02);
	}
}
