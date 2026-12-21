// Timeline display preferences shared by the shell (height auto-fit) and the
// timeline toolbar (the "more" popover).

export const TRACK_SCALE_MIN = 0.6;
export const TRACK_SCALE_MAX = 1.5;
export const TRACK_SCALE_STEP_PCT = 5;
export const DEFAULT_TRACK_SCALE = 0.75;

export type WaveformLevel = "low" | "medium" | "high";
export const WAVEFORM_HEIGHT_PCT: Record<WaveformLevel, number> = {
	low: 30,
	medium: 50,
	high: 70,
};
export const DEFAULT_WAVEFORM_LEVEL: WaveformLevel = "medium";

const TRACK_SCALE_STORAGE_KEY = "os-editor-track-scale-size";
// Bumped from the old key so profiles that persisted "high" fall back to the medium default (50%).
const WAVEFORM_LEVEL_STORAGE_KEY = "os-editor-waveform-level-v2";

export function clampTrackScale(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_TRACK_SCALE;
	const clamped = Math.min(TRACK_SCALE_MAX, Math.max(TRACK_SCALE_MIN, value));
	return Math.round(clamped * 100) / 100;
}

export function readTrackScale(): number {
	try {
		const raw = localStorage.getItem(TRACK_SCALE_STORAGE_KEY);
		if (raw === null) return DEFAULT_TRACK_SCALE;
		return clampTrackScale(Number(raw));
	} catch {
		return DEFAULT_TRACK_SCALE;
	}
}

export function writeTrackScale(scale: number): void {
	try {
		localStorage.setItem(TRACK_SCALE_STORAGE_KEY, String(clampTrackScale(scale)));
	} catch {
		/* storage unavailable — keep the in-memory value */
	}
}

export function readWaveformLevel(): WaveformLevel {
	try {
		const raw = localStorage.getItem(WAVEFORM_LEVEL_STORAGE_KEY);
		if (raw === "low" || raw === "medium" || raw === "high") return raw;
	} catch {
		/* storage unavailable */
	}
	return DEFAULT_WAVEFORM_LEVEL;
}

export function writeWaveformLevel(level: WaveformLevel): void {
	try {
		localStorage.setItem(WAVEFORM_LEVEL_STORAGE_KEY, level);
	} catch {
		/* storage unavailable — keep the in-memory value */
	}
}
