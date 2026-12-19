import { describe, expect, it } from "vitest";
import { CAMERA_FRAGMENT_SHADER, smoothFaceTracking } from "./cameraEffectsProcessor";

function baseTrack(): Float32Array {
	const t = new Float32Array(71);
	t[0] = 0.36;
	t[1] = 0.28;
	t[2] = 0.64;
	t[3] = 0.7;
	// eyes, mouth boxes
	for (let i = 4; i < 16; i += 1) t[i] = 0.4 + (i % 4) * 0.02;
	// 24 jaw contour points, in the lower half of the face box
	t[16] = 24;
	for (let i = 0; i < 24; i += 1) {
		t[17 + i * 2] = 0.38 + (i / 23) * 0.24;
		t[17 + i * 2 + 1] = 0.5 + Math.sin((i / 23) * Math.PI) * 0.18;
	}
	// roll, yaw, pitch, blink, mouthOpen, smile
	t[65] = 0.0;
	t[66] = 0.02;
	t[67] = -0.01;
	t[68] = 0.1;
	t[69] = 0.05;
	t[70] = 0.3;
	return t;
}

function withJitter(track: Float32Array, amplitude: number, seed: number): Float32Array {
	const next = new Float32Array(track);
	let state = seed;
	const rand = () => {
		state = (state * 1103515245 + 12345) & 0x7fffffff;
		return state / 0x7fffffff - 0.5;
	};
	for (let i = 0; i < 16; i += 1) next[i] = track[i] + rand() * 2 * amplitude;
	for (let i = 17; i < 16 + 1 + 48; i += 1) next[i] = track[i] + rand() * 2 * amplitude;
	return next;
}

describe("smoothFaceTracking", () => {
	it("holds the beauty mask geometry steady under Vision box jitter", () => {
		let filtered: Float32Array | null = null;
		const base = baseTrack();
		filtered = smoothFaceTracking(filtered, base);
		// +/-1.5 px at the 256-wide analysis grid is 0.006 uv; Vision jitters by about this much.
		for (let n = 0; n < 120; n += 1) {
			filtered = smoothFaceTracking(filtered, withJitter(base, 0.006, n + 1));
		}
		expect(filtered).not.toBeNull();
		const out = filtered as Float32Array;
		for (let i = 0; i < 16; i += 1) {
			expect(Math.abs(out[i] - base[i])).toBeLessThan(1e-6);
		}
		for (let i = 17; i < 16 + 1 + 48; i += 1) {
			expect(Math.abs(out[i] - base[i])).toBeLessThan(1e-6);
		}
	});

	it("tracks real head movement instead of freezing on the dead-band", () => {
		const base = baseTrack();
		let filtered: Float32Array | null = smoothFaceTracking(null, base);
		const moved = new Float32Array(base);
		for (let i = 0; i < 4; i += 1) moved[i] += 0.18;
		for (let n = 0; n < 20; n += 1) {
			filtered = smoothFaceTracking(filtered, moved);
		}
		const out = filtered as Float32Array;
		expect(Math.abs(out[0] - moved[0])).toBeLessThan(0.01);
		expect(Math.abs(out[2] - moved[2])).toBeLessThan(0.01);
	});

	it("keeps avatar expression channels responsive", () => {
		const base = baseTrack();
		const next = new Float32Array(base);
		next[68] = 0.9;
		next[70] = 1.0;
		const filtered = smoothFaceTracking(smoothFaceTracking(null, base), next);
		expect(filtered[68]).toBeGreaterThan(0.45);
		expect(filtered[70]).toBeGreaterThan(0.6);
	});

	it("keeps one soft beauty region mask so sliders cannot reveal selection boxes", () => {
		// With a tracked face every slider uses the same soft face ellipse; no
		// eye/lip protection boxes or chroma patches may show as a border at full strength.
		expect(CAMERA_FRAGMENT_SHADER).toContain("float baseSkin = mix(fallback, skin, 0.72);");
		expect(CAMERA_FRAGMENT_SHADER).toContain("float regionMask = hasFace ? faceMask : baseSkin;");
		expect(CAMERA_FRAGMENT_SHADER).toContain("float smoothMask = regionMask;");
		expect(CAMERA_FRAGMENT_SHADER).toContain("float toneMask = regionMask;");
		expect(CAMERA_FRAGMENT_SHADER).not.toContain("float protect");
		expect(CAMERA_FRAGMENT_SHADER).not.toContain("featFeature");
		expect(CAMERA_FRAGMENT_SHADER).not.toContain("baseSkin * 0.75");
	});

	it("adopts a new contour count without blending padded contour points", () => {
		const base = baseTrack();
		const shorter = new Float32Array(base);
		shorter[16] = 17;
		for (let i = 17 + 17 * 2; i < 17 + 48; i += 1) shorter[i] = 0;
		const filtered = smoothFaceTracking(smoothFaceTracking(null, base), shorter);
		expect(filtered[16]).toBe(17);
		expect(Math.abs(filtered[17 + 17 * 2] - shorter[17 + 17 * 2])).toBeLessThan(1e-6);
	});
});
