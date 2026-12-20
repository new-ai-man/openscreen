import { describe, expect, it } from "vitest";
import {
	advanceFacePresence,
	CAMERA_FRAGMENT_SHADER,
	computeSlimGrid,
	faceRollFromBoxes,
	predictFaceTrack,
	smoothFaceTracking,
	updateFaceVelocity,
} from "./cameraEffectsProcessor";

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
		expect(CAMERA_FRAGMENT_SHADER).toContain(
			"float regionMask = mix(baseSkin, skin * faceMask, clamp(uFacePresence, 0.0, 1.0));",
		);
		// Eyes and lips are guarded only in the smoothing mask with a feathered soft guard so
		// feature edges stay crisp without revealing selection boxes.
		expect(CAMERA_FRAGMENT_SHADER).toContain(
			"float smoothMask = regionMask * (1.0 - featureGuard);",
		);
		expect(CAMERA_FRAGMENT_SHADER).toContain(
			"float toneMask = regionMask * lipAttenuation(uMouth, maskUv);",
		);
		expect(CAMERA_FRAGMENT_SHADER).toContain("float retain = mix(0.35, 0.05, smoothStrength);");
		expect(CAMERA_FRAGMENT_SHADER).toContain(
			"float clarityMask = featureGuard * clamp(uFacePresence, 0.0, 1.0);",
		);
		expect(CAMERA_FRAGMENT_SHADER).not.toContain("featFeature");
		expect(CAMERA_FRAGMENT_SHADER).not.toContain("baseSkin * 0.75");
	});

	it("fades face presence in and out instead of switching the beauty mask in one frame", () => {
		expect(advanceFacePresence(0, false)).toBe(0);
		const first = advanceFacePresence(0, true);
		expect(first).toBeGreaterThan(0.05);
		expect(first).toBeLessThan(0.3);
		let full = first;
		for (let i = 0; i < 40; i += 1) full = advanceFacePresence(full, true);
		expect(full).toBeGreaterThan(0.999);
		expect(full).toBeLessThanOrEqual(1);
		const fading = advanceFacePresence(1, false);
		expect(fading).toBeLessThan(1);
		expect(fading).toBeGreaterThan(0.5);
		let rest = fading;
		for (let i = 0; i < 30; i += 1) rest = advanceFacePresence(rest, false);
		expect(rest).toBe(0);
	});

	it("evaluates slimming with a roll-aligned 14x16 grid and gates", () => {
		expect(CAMERA_FRAGMENT_SHADER).toContain("uniform vec4 uSlimPairs[112];");
		expect(CAMERA_FRAGMENT_SHADER).toContain("const int COLS = 14;");
		expect(CAMERA_FRAGMENT_SHADER).toContain("const int ROWS = 16;");
		expect(CAMERA_FRAGMENT_SHADER).toContain(
			"float faceRoll(vec4 eyeL, vec4 eyeR, vec2 fc, vec2 fh)",
		);
		const flat = baseTrack();
		flat[66] = 0;
		flat[69] = 0;
		const grid = computeSlimGrid(flat);
		expect(grid.pairs.length).toBe(112 * 4);
		const peak = (pairs: Float32Array) => {
			let max = 0;
			for (let i = 0; i < pairs.length; i += 2) max = Math.max(max, Math.abs(pairs[i]));
			return max;
		};
		const basePeak = peak(grid.pairs);
		expect(basePeak).toBeGreaterThan(1e-4);
		// Outer 3 control rings stay fixed at zero like the Oil grid.
		const border = 0 * 14 + 0;
		expect(grid.pairs[border * 2]).toBe(0);
		// Profile view fades slimming down.
		const profile = baseTrack();
		profile[66] = 1.4;
		profile[69] = 0;
		expect(peak(computeSlimGrid(profile).pairs)).toBeLessThan(basePeak * 0.3);
		// Open mouth softens slimming slightly.
		const open = baseTrack();
		open[66] = 0;
		open[69] = 1;
		expect(peak(computeSlimGrid(open).pairs)).toBeLessThan(basePeak * 0.85);
		// Eye-line tilt produces a bounded face roll, and missing boxes stay neutral.
		expect(faceRollFromBoxes(null, null, [0.36, 0.28, 0.64, 0.7])).toBe(0);
		const tilted = new Float32Array(flat);
		tilted[4] = 0.36;
		tilted[5] = 0.42;
		tilted[6] = 0.46;
		tilted[7] = 0.48;
		tilted[8] = 0.56;
		tilted[9] = 0.36;
		tilted[10] = 0.66;
		tilted[11] = 0.42;
		expect(
			faceRollFromBoxes(tilted.subarray(4, 8), tilted.subarray(8, 12), [0.36, 0.28, 0.64, 0.7]),
		).toBeLessThan(-0.1);
	});

	it("tapers the slimming field to zero at the face domain edge", () => {
		// A hard cutoff at the domain border used to draw a moving seam across the background.
		expect(CAMERA_FRAGMENT_SHADER).toContain("dom.x) * (1.0 - smoothstep(0.84, 1.0, dom.x))");
	});

	it("follows steady head motion with a bounded dead-band lag instead of falling behind", () => {
		let raw = baseTrack();
		let filtered: Float32Array | null = smoothFaceTracking(null, raw);
		for (let step = 0; step < 15; step += 1) {
			raw = new Float32Array(raw);
			raw[0] += 0.01;
			raw[2] += 0.01;
			filtered = smoothFaceTracking(filtered, raw);
			const lag = raw[0] - (filtered as Float32Array)[0];
			// The residual stays at the jitter dead-band on every frame and never grows
			// with speed, as the old 25%/45% follower did.
			expect(lag).toBeGreaterThan(0.0064);
			expect(lag).toBeLessThan(0.0066);
		}
		// While the track is moving, the live loop uses a tighter dead-band.
		const tight = smoothFaceTracking(filtered, raw, 0.002);
		expect(Math.abs((tight as Float32Array)[2] - raw[2])).toBeLessThan(0.0021);
		expect(raw[2] - smoothFaceTracking(tight, raw, 0.002)[2]).toBeLessThan(0.0021);
	});

	it("estimates face velocity from coherent motion and ignores Vision jitter", () => {
		let velocity = { x: 0, y: 0 };
		let previous = baseTrack();
		for (let sample = 0; sample < 6; sample += 1) {
			const next = new Float32Array(previous);
			next[0] += 0.02;
			next[2] += 0.02;
			velocity = updateFaceVelocity(previous, next, 33, velocity);
			previous = next;
		}
		expect(velocity.x).toBeGreaterThan(0.3);
		expect(Math.abs(velocity.y)).toBeLessThan(1e-6);

		let jitterVelocity = { x: 0, y: 0 };
		let prevJitter = baseTrack();
		for (let n = 0; n < 60; n += 1) {
			const next = withJitter(baseTrack(), 0.006, n + 1);
			jitterVelocity = updateFaceVelocity(prevJitter, next, 33, jitterVelocity);
			prevJitter = next;
			expect(Math.hypot(jitterVelocity.x, jitterVelocity.y)).toBeLessThan(0.12);
		}
	});

	it("extrapolates the tracked face between detections without moving expressions", () => {
		const filtered = baseTrack();
		const velocity = { x: 0.6, y: -0.3 };
		const predicted = predictFaceTrack(filtered, velocity, 33);
		expect(predicted).not.toBeNull();
		const out = predicted as Float32Array;
		expect(out[0] - filtered[0]).toBeCloseTo(0.6 * 0.033, 5);
		expect(out[1] - filtered[1]).toBeCloseTo(-0.3 * 0.033, 5);
		expect(out[2] - filtered[2]).toBeCloseTo(0.6 * 0.033, 5);
		// Eye/mouth boxes and jaw contour translate with the face.
		expect(out[4] - filtered[4]).toBeCloseTo(0.6 * 0.033, 5);
		expect(out[12 + 1] - filtered[12 + 1]).toBeCloseTo(-0.3 * 0.033, 5);
		expect(out[17] - filtered[17]).toBeCloseTo(0.6 * 0.033, 5);
		expect(out[65]).toBe(filtered[65]);
		// Still faces are never extrapolated, and stale elapsed time is capped.
		expect(predictFaceTrack(filtered, { x: 0, y: 0 }, 33)).toBe(filtered);
		const capped = predictFaceTrack(filtered, { x: 3, y: 3 }, 500) as Float32Array;
		expect(Math.hypot(capped[0] - filtered[0], capped[1] - filtered[1])).toBeLessThan(0.12 + 1e-4);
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
