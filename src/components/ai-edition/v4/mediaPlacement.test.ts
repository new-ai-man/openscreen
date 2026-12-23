import { describe, expect, it } from "vitest";
import { insertionIndexForTime } from "./mediaPlacement";

const clips = [
	{ timelineStartSec: 0, timelineEndSec: 10 },
	{ timelineStartSec: 10, timelineEndSec: 20 },
];

describe("insertionIndexForTime", () => {
	it("inserts before the first clip when dropped in its first half", () => {
		expect(insertionIndexForTime(clips, 0)).toBe(0);
		expect(insertionIndexForTime(clips, 4.9)).toBe(0);
	});

	it("inserts at the nearest boundary inside and after the clips", () => {
		expect(insertionIndexForTime(clips, 6)).toBe(1);
		expect(insertionIndexForTime(clips, 14)).toBe(1);
		expect(insertionIndexForTime(clips, 16)).toBe(2);
		expect(insertionIndexForTime(clips, 999)).toBe(2);
	});

	it("inserts at index 0 on an empty timeline", () => {
		expect(insertionIndexForTime([], 3)).toBe(0);
	});
});
