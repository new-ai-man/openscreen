import { describe, expect, it } from "vitest";
import fixture from "../../../contracts/audio-contract.json";
import { resolveFadeSecs } from "./document/audioTracks";
import { AUDIO_GAIN_DB_LIMIT, audioGainScalar } from "./store/editorSettings";

// Shared with `crates/compositor/src/audio.rs`'s contract test. The JS preview
// and the native render must agree on fade lengths and gain bounds; if either
// side changes without updating the fixture, one of the two suites fails.
describe("cross-language audio contract", () => {
	it("keeps the gain bound in sync with the native clamp", () => {
		expect(AUDIO_GAIN_DB_LIMIT).toBe(fixture.gainDbLimit);
	});

	it.each(fixture.fadeCases)("resolves fades like the renderer: $name", (testCase) => {
		const resolved = resolveFadeSecs(testCase.fadeInMs, testCase.fadeOutMs, testCase.spanSec);
		expect(resolved.fadeInSec).toBeCloseTo(testCase.fadeInSec, 9);
		expect(resolved.fadeOutSec).toBeCloseTo(testCase.fadeOutSec, 9);
	});

	it.each(
		fixture.gainCases,
	)("maps gain dB to the same scalar as finish_audio: $gainDb", (testCase) => {
		const clamped = Math.min(fixture.gainDbLimit, Math.max(-fixture.gainDbLimit, testCase.gainDb));
		expect(clamped).toBe(testCase.clampedDb);
		expect(audioGainScalar(clamped)).toBeCloseTo(testCase.expectedScalar, 9);
	});
});
