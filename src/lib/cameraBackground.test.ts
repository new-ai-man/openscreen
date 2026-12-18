import { describe, expect, it } from "vitest";
import { cameraBackgroundBlurRadius, refineSubjectMask } from "./cameraBackground";

describe("cameraBackgroundBlurRadius", () => {
	it("scales linearly with the preview width", () => {
		expect(cameraBackgroundBlurRadius(840, 0.5)).toBeCloseTo(
			cameraBackgroundBlurRadius(420, 0.5) * 2,
		);
	});

	it("clamps intensity to 0..1", () => {
		expect(cameraBackgroundBlurRadius(420, -1)).toBe(cameraBackgroundBlurRadius(420, 0));
		expect(cameraBackgroundBlurRadius(420, 2)).toBe(cameraBackgroundBlurRadius(420, 1));
	});

	it("stays a small fraction of the frame width rather than a 256px-scale smear", () => {
		const ratio = cameraBackgroundBlurRadius(640, 0.5) / 640;
		expect(ratio).toBeGreaterThan(0.02);
		expect(ratio).toBeLessThan(0.04);
	});
});

describe("refineSubjectMask", () => {
	it("maps confident background and subject to 0 and 255 on the first frame", () => {
		const raw = new Uint8Array([0, 30, 184, 220, 255]);
		const { alpha, state } = refineSubjectMask(raw, null);
		expect(alpha[0]).toBe(0);
		expect(alpha[4]).toBe(255);
		expect(alpha[1]).toBe(0);
		expect(alpha[3]).toBe(255);
		expect(Array.from(alpha)).toEqual([0, 0, 255, 255, 255]);
		expect(state).toHaveLength(raw.length);
	});

	it("smooths changes across frames instead of snapping to each mask", () => {
		const first = refineSubjectMask(new Uint8Array([255]), null);
		const next = refineSubjectMask(new Uint8Array([0]), first.state);
		// 0.3 of the previous subject weight survives, so the cutout does not flicker.
		expect(next.state[0]).toBeCloseTo(0.3);
		expect(next.alpha[0]).toBeGreaterThan(0);
		expect(next.alpha[0]).toBeLessThan(255);
		const settled = refineSubjectMask(new Uint8Array([0]), next.state);
		expect(settled.alpha[0]).toBeLessThan(next.alpha[0]);
		expect(settled.state[0]).toBeCloseTo(0.09);
	});

	it("keeps a monotonic edge ramp", () => {
		const raw = new Uint8Array([64, 96, 128, 160, 192]);
		const { alpha } = refineSubjectMask(raw, null);
		for (let i = 1; i < alpha.length; i += 1) {
			expect(alpha[i]).toBeGreaterThanOrEqual(alpha[i - 1]);
		}
	});
});
