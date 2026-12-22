import { describe, expect, it } from "vitest";
import {
	magnifierCenterAt,
	magnifierPathKeyframes,
	magnifierTimeFraction,
	removeMagnifierKeyframe,
	upsertMagnifierKeyframe,
} from "./magnifier";

const box = { position: { x: 20, y: 30 }, size: { width: 30, height: 20 } };

describe("magnifier keyframes", () => {
	it("clamps the time fraction to the annotation span", () => {
		expect(magnifierTimeFraction(5, 10, 20)).toBe(0);
		expect(magnifierTimeFraction(15, 10, 20)).toBe(0.5);
		expect(magnifierTimeFraction(25, 10, 20)).toBe(1);
	});

	it("interpolates the centre between sorted keyframes", () => {
		const data = {
			keyframes: [
				{ t: 1, x: 70, y: 60 },
				{ t: 0, x: 30, y: 20 },
			],
		};
		expect(magnifierCenterAt(data, box, 10, 10, 20)).toEqual({ x: 30, y: 20 });
		expect(magnifierCenterAt(data, box, 15, 10, 20)).toEqual({ x: 50, y: 40 });
		expect(magnifierCenterAt(data, box, 25, 10, 20)).toEqual({ x: 70, y: 60 });
	});

	it("uses the box centre without keyframes", () => {
		expect(magnifierCenterAt(undefined, box, 12, 10, 20)).toEqual({ x: 35, y: 40 });
	});

	it("creates two equal end keyframes at the box centre", () => {
		expect(magnifierPathKeyframes({ keyframes: [] }, box)).toEqual([
			{ t: 0, x: 35, y: 40 },
			{ t: 1, x: 35, y: 40 },
		]);
	});

	it("replaces a keyframe at the same rounded time and removes by index", () => {
		const first = upsertMagnifierKeyframe(undefined, 0.25, 40, 50);
		expect(first).toHaveLength(1);
		const replaced = upsertMagnifierKeyframe({ keyframes: first }, 0.2504, 55, 65);
		expect(replaced).toEqual([{ t: 0.25, x: 55, y: 65 }]);
		expect(removeMagnifierKeyframe({ keyframes: replaced }, 0)).toEqual([]);
	});
});
