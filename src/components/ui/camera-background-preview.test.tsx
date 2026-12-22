// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraBackgroundPreview } from "./camera-background-preview";

const frameCanvas = { width: 1920, height: 1080 } as HTMLCanvasElement;
const frame = {
	canvas: frameCanvas,
	hasFrame: () => true,
	subscribe: () => () => undefined,
};

vi.mock("../../lib/cameraEffectsProcessor", () => ({
	isProcessedCameraStream: () => true,
	processedCameraFrame: () => frame,
}));
vi.mock("../../lib/cameraBackground", () => ({
	cameraBackgroundBlurRadius: () => 4,
	refineSubjectMask: () => ({ alpha: new Uint8ClampedArray(), state: null }),
}));
vi.mock("../../lib/wallpaper", () => ({ wallpaperStyle: () => ({}) }));
vi.mock("../../native/compositorViewClient", () => ({
	SEGMENTATION_HEIGHT: 144,
	SEGMENTATION_WIDTH: 256,
	segmentCameraFrame: async () => null,
}));

const drawImage = vi.fn();

beforeEach(() => {
	vi.clearAllMocks();
	Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(170);
	vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(170);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		drawImage,
	} as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("CameraBackgroundPreview processed frames", () => {
	it("paints the RGB processor frame at the box's physical pixels, cropped like CSS cover", () => {
		const { container } = render(
			<CameraBackgroundPreview stream={{} as MediaStream} mode="none" />,
		);
		const canvas = container.querySelector("canvas");
		expect(canvas?.width).toBe(340);
		expect(canvas?.height).toBe(340);
		expect(drawImage).toHaveBeenCalledWith(frameCanvas, 420, 0, 1080, 1080, 0, 0, 340, 340);
		// A square PiP must keep the full square source instead of stretching a 16:9 buffer.
		expect(container.querySelector("video")).toBeNull();
	});
});
