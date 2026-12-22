import { describe, expect, it } from "vitest";
import { editBoxGeometry } from "./boxGeometry";

describe("editBoxGeometry", () => {
	const box = { position: { x: 20, y: 30 }, size: { width: 40, height: 30 } };

	it("clamps position to the frame against the current size", () => {
		expect(editBoxGeometry(box, "x", 90).position).toEqual({ x: 60, y: 30 });
		expect(editBoxGeometry(box, "x", -5).position).toEqual({ x: 0, y: 30 });
		expect(editBoxGeometry(box, "y", 90).position).toEqual({ x: 20, y: 70 });
	});

	it("keeps a plain box from growing past the right and bottom edges", () => {
		expect(editBoxGeometry(box, "width", 100)).toEqual({
			position: { x: 20, y: 30 },
			size: { width: 80, height: 30 },
		});
		expect(editBoxGeometry(box, "height", 100)).toEqual({
			position: { x: 20, y: 30 },
			size: { width: 40, height: 70 },
		});
	});

	it("preserves a circle's physical aspect and centre when resizing", () => {
		const aspect = 16 / 9;
		const resized = editBoxGeometry(box, "width", 30, aspect);
		expect(resized.size.height).toBeCloseTo(30 * aspect, 9);
		expect(resized.size.width).toBeCloseTo(30, 9);
		expect(resized.position.x + resized.size.width / 2).toBeCloseTo(40, 9);
		expect(resized.position.y + resized.size.height / 2).toBeCloseTo(45, 9);

		const fromHeight = editBoxGeometry(box, "height", 18, aspect);
		expect(fromHeight.size.width).toBeCloseTo(18 / aspect, 9);
		expect(fromHeight.position.y + fromHeight.size.height / 2).toBeCloseTo(45, 9);
	});

	it("treats an invalid aspect as a plain box", () => {
		expect(editBoxGeometry(box, "width", 50, null).size).toEqual({ width: 50, height: 30 });
		expect(editBoxGeometry(box, "width", 50, 0).size).toEqual({ width: 50, height: 30 });
	});
});
