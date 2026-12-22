import { describe, expect, it } from "vitest";
import {
	cameraPreviewBorderRadius,
	cameraPreviewBounds,
	coverCropRect,
	previewCanvasSize,
	resizedCameraPreviewBounds,
} from "./cameraPreview";

const workArea = { x: 0, y: 25, width: 1512, height: 900 };
const bar = { x: 300, y: 840, width: 900, height: 64 };

describe("camera preview placement", () => {
	it("starts just above the recording bar's right end", () => {
		const preview = cameraPreviewBounds(workArea, bar);
		expect(preview.x + preview.width).toBe(bar.x + bar.width);
		expect(preview.y + preview.height).toBe(bar.y - 8);
	});

	it("keeps the bottom centre fixed when resized near the bar", () => {
		const before = cameraPreviewBounds(workArea, bar);
		const after = resizedCameraPreviewBounds(before, workArea, 320);
		expect(after.width).toBe(336);
		expect(after.height).toBe(336);
		expect(after.y + after.height).toBe(before.y + before.height);
		expect(after.x + after.width / 2).toBe(before.x + before.width / 2);
	});

	it("stays square regardless of the frame aspect ratio at every preview size", () => {
		for (const ratio of [9 / 16, 16 / 9, 1]) {
			for (const width of [160, 224, 320]) {
				const bounds = resizedCameraPreviewBounds(bar, workArea, width, ratio);
				expect(bounds.width).toBe(bounds.height);
				expect(bounds.width).toBe(width + 16);
			}
		}
		expect(cameraPreviewBounds(workArea, bar)).toMatchObject({ width: 240, height: 240 });
	});

	it("follows the shared camera roundness contract", () => {
		expect(cameraPreviewBorderRadius(undefined, undefined)).toBe("35%");
		expect(cameraPreviewBorderRadius("square", 2)).toBe("50%");
		expect(cameraPreviewBorderRadius("square", -1)).toBe("0%");
		expect(cameraPreviewBorderRadius("circle", 0)).toBe("50%");
	});

	it("keeps a preview on-screen on negative-origin displays and near the screen edge", () => {
		const display = { x: -1280, y: -100, width: 1280, height: 720 };
		const preview = resizedCameraPreviewBounds(
			{ x: -1280, y: -100, width: 176, height: 176 },
			display,
			320,
		);
		expect(preview.x).toBeGreaterThanOrEqual(display.x);
		expect(preview.y).toBeGreaterThanOrEqual(display.y);
		expect(preview.x + preview.width).toBeLessThanOrEqual(0);
		expect(preview.y + preview.height).toBeLessThanOrEqual(620);
	});
});

describe("camera preview canvas sizing", () => {
	it("crops a 16:9 frame to the square PiP at full source height", () => {
		expect(coverCropRect(1920, 1080, 340, 340)).toEqual({
			sx: 420,
			sy: 0,
			sw: 1080,
			sh: 1080,
		});
	});

	it("leaves a matching aspect box uncropped", () => {
		expect(coverCropRect(1920, 1080, 640, 360)).toEqual({
			sx: 0,
			sy: 0,
			sw: 1920,
			sh: 1080,
		});
	});

	it("crops a 16:9 frame vertically for a wider destination box", () => {
		const crop = coverCropRect(1920, 1080, 1920, 540);
		expect(crop.sx).toBe(0);
		expect(crop.sw).toBe(1920);
		expect(crop.sh).toBe(540);
		expect(crop.sy).toBe(270);
	});

	it("renders the preview 1:1 with its physical pixels", () => {
		// The square recording-settings PiP: 170 CSS px on a 2x display used to paint a
		// 16:9 340x191 canvas and let CSS stretch it to 340x340. It must be 340x340.
		expect(previewCanvasSize(170, 170, 2)).toEqual({ width: 340, height: 340 });
		expect(previewCanvasSize(320, 180, 2)).toEqual({ width: 640, height: 360 });
	});

	it("caps an oversized preview without changing its aspect", () => {
		expect(previewCanvasSize(1280, 720, 2)).toEqual({ width: 1280, height: 720 });
	});
});
