import { describe, expect, it } from "vitest";
import {
	MAX_BLUR_BLOCK_SIZE,
	MAX_BLUR_INTENSITY,
	MIN_BLUR_BLOCK_SIZE,
	MIN_BLUR_INTENSITY,
} from "@/components/video-editor/types";
import { rectQuad } from "./footageQuad";
import {
	fitCircleBox,
	footagePhysicalAspect,
	quadPhysicalAspect,
	redactionAmounts,
	redactionStrengthPercent,
} from "./privacyEffects";

describe("fitCircleBox", () => {
	it("fits the largest physical square with the same centre", () => {
		const fitted = fitCircleBox(
			{ position: { x: 35, y: 40 }, size: { width: 30, height: 20 } },
			16 / 9,
		);
		expect(fitted.size.width * (16 / 9)).toBeCloseTo(fitted.size.height, 9);
		expect(fitted.size.width).toBeCloseTo(11.25, 9);
		expect(fitted.position.x + fitted.size.width / 2).toBeCloseTo(50, 9);
		expect(fitted.position.y + fitted.size.height / 2).toBeCloseTo(50, 9);
	});

	it("keeps the square inside its box and clamps it against the frame edges", () => {
		const fitted = fitCircleBox(
			{ position: { x: 95, y: 0 }, size: { width: 10, height: 10 } },
			16 / 9,
		);
		expect(fitted.position.x + fitted.size.width).toBeLessThanOrEqual(100);
		expect(fitted.position.x).toBeCloseTo(100 - 5.625, 9);
		expect(fitted.size.height).toBeCloseTo(10, 9);
	});
});

describe("physical aspect helpers", () => {
	it("measures the footage rect in physical frame pixels", () => {
		expect(footagePhysicalAspect({ width: 0.8, height: 0.8 }, 16 / 9)).toBeCloseTo(16 / 9, 9);
		expect(footagePhysicalAspect(null, 16 / 9)).toBeCloseTo(16 / 9, 9);
	});

	it("measures a projected footage quad through its edges", () => {
		// 0.4 of a 1600 px wide frame is 640 px; 0.8 of a 900 px tall one is 720 px.
		expect(quadPhysicalAspect(rectQuad(0.1, 0.1, 0.4, 0.8), 1600, 900)).toBeCloseTo(640 / 720, 9);
	});
});

describe("redaction strength", () => {
	it("maps each method's own range from 0 to 100", () => {
		expect(redactionStrengthPercent({ type: "blur", intensity: MIN_BLUR_INTENSITY })).toBe(0);
		expect(redactionStrengthPercent({ type: "blur", intensity: MAX_BLUR_INTENSITY })).toBe(100);
		expect(redactionStrengthPercent({ type: "mosaic", blockSize: MIN_BLUR_BLOCK_SIZE })).toBe(0);
		expect(redactionStrengthPercent({ type: "mosaic", blockSize: MAX_BLUR_BLOCK_SIZE })).toBe(100);
	});

	it("keeps the same percentage when switching between blur and mosaic", () => {
		const amounts = redactionAmounts(50);
		expect(redactionStrengthPercent({ type: "blur", ...amounts })).toBe(50);
		expect(redactionStrengthPercent({ type: "mosaic", ...amounts })).toBe(50);
		expect(redactionStrengthPercent({ type: "blur", ...redactionAmounts(0) })).toBe(0);
		expect(redactionStrengthPercent({ type: "mosaic", ...redactionAmounts(100) })).toBe(100);
	});
});
