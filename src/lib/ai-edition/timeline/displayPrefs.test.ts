// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
	clampTrackScale,
	DEFAULT_TRACK_SCALE,
	DEFAULT_WAVEFORM_LEVEL,
	readTrackScale,
	readWaveformLevel,
	TRACK_SCALE_MAX,
	TRACK_SCALE_MIN,
	WAVEFORM_HEIGHT_PCT,
	writeTrackScale,
	writeWaveformLevel,
} from "./displayPrefs";

describe("timeline display preferences", () => {
	afterEach(() => {
		localStorage.removeItem("os-editor-track-scale-size");
		localStorage.removeItem("os-editor-waveform-level");
		localStorage.removeItem("os-editor-waveform-level-v2");
	});

	it("starts compact at 75% and clamps the track scale to 60%–150%, rounded to 1%", () => {
		expect(DEFAULT_TRACK_SCALE).toBe(0.75);
		expect(TRACK_SCALE_MIN).toBe(0.6);
		expect(TRACK_SCALE_MAX).toBe(1.5);
		expect(clampTrackScale(Number.NaN)).toBe(DEFAULT_TRACK_SCALE);
		expect(clampTrackScale(0.2)).toBe(TRACK_SCALE_MIN);
		expect(clampTrackScale(9)).toBe(TRACK_SCALE_MAX);
		expect(clampTrackScale(1.237)).toBe(1.24);
	});

	it("round-trips stored preferences, ignores the old key and falls back on corrupt values", () => {
		// The previous key stored the old taller baseline (1 = 100%); it must not
		// keep masking the new compact default after upgrading.
		localStorage.setItem("os-editor-track-scale", "1");
		localStorage.setItem("os-editor-waveform-level", "high");
		expect(readTrackScale()).toBe(DEFAULT_TRACK_SCALE);
		expect(readWaveformLevel()).toBe(DEFAULT_WAVEFORM_LEVEL);

		writeTrackScale(1.25);
		writeWaveformLevel("high");
		expect(readTrackScale()).toBe(1.25);
		expect(readWaveformLevel()).toBe("high");

		localStorage.setItem("os-editor-track-scale-size", "not-a-number");
		localStorage.setItem("os-editor-waveform-level-v2", "giant");
		expect(readTrackScale()).toBe(DEFAULT_TRACK_SCALE);
		expect(readWaveformLevel()).toBe(DEFAULT_WAVEFORM_LEVEL);
	});

	it("spaces waveform band heights evenly: low 30%, medium 50%, high 70%", () => {
		expect(WAVEFORM_HEIGHT_PCT).toEqual({ low: 30, medium: 50, high: 70 });
	});
});
