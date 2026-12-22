// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFloatingCameraPreview } from "./useFloatingCameraPreview";

vi.mock("../utils/platformUtils", () => ({ getPlatform: () => platform }));
let platform = "darwin";
let hidden: (() => void) | undefined;
let availability: ((available: boolean) => void) | undefined;
let metrics: ((metrics: { cssSide: number; pixelRatio: number }) => void) | undefined;
const configure = vi.fn().mockResolvedValue(undefined);
const send = vi.fn().mockResolvedValue(undefined);
const unsubscribe = vi.fn();
const drawImage = vi.fn();
const toDataURL = vi.fn().mockReturnValue("data:image/png;base64,frame");
const stop = vi.fn();
const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;

beforeEach(() => {
	vi.useFakeTimers();
	platform = "darwin";
	vi.clearAllMocks();
	Object.defineProperty(window, "electronAPI", {
		configurable: true,
		value: {
			configureCameraPreview: configure,
			sendCameraPreviewFrame: send,
			onCameraPreviewAvailability: (callback: (available: boolean) => void) => {
				availability = callback;
				return () => undefined;
			},
			onCameraPreviewHidden: (callback: () => void) => {
				hidden = callback;
				return unsubscribe;
			},
			onCameraPreviewMetrics: (
				callback: (metrics: { cssSide: number; pixelRatio: number }) => void,
			) => {
				metrics = callback;
				return () => undefined;
			},
		},
	});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
	vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		drawImage,
	} as unknown as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(toDataURL);
	vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
	vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1280);
	vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(720);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("floating camera publisher", () => {
	it("shares frames without acquiring or stopping the recording camera", async () => {
		const { unmount } = renderHook(() => useFloatingCameraPreview(stream, true));
		expect(configure).toHaveBeenLastCalledWith(true, true);
		expect(send).toHaveBeenCalledOnce();
		expect(send).toHaveBeenCalledWith("data:image/png;base64,frame", 1);
		expect(toDataURL).toHaveBeenCalledWith("image/png");
		// Legacy path composites 16:9, then center-crops to the default 1x preview square.
		expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1200, 675);
		expect(drawImage).toHaveBeenLastCalledWith(
			expect.anything(),
			262.5,
			0,
			675,
			675,
			0,
			0,
			224,
			224,
		);
		// One preview frame per camera frame (~30 fps), instead of the old 20 fps timer
		// that beat against the 30 fps stream and made the floating preview judder.
		await act(() => vi.advanceTimersByTimeAsync(300));
		expect(send).toHaveBeenCalledTimes(10);
		unmount();
		await vi.advanceTimersByTimeAsync(500);
		expect(send).toHaveBeenCalledTimes(10);
		expect(stop).not.toHaveBeenCalled();
		expect(configure).toHaveBeenLastCalledWith(false, false);
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	it("hides without disabling the camera, then resumes from the HUD control", () => {
		const { result } = renderHook(() => useFloatingCameraPreview(stream, true));
		act(() => hidden?.());
		expect(configure).toHaveBeenLastCalledWith(true, false);
		expect(result.current.visible).toBe(false);
		act(() => result.current.toggle());
		expect(configure).toHaveBeenLastCalledWith(true, true);
		expect(stop).not.toHaveBeenCalled();
	});

	it("applies backpressure while a previous frame is still being delivered", async () => {
		let delivered: (() => void) | undefined;
		send.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					delivered = resolve;
				}),
		);
		renderHook(() => useFloatingCameraPreview(stream, true));
		await act(() => vi.advanceTimersByTimeAsync(1000));
		expect(send).toHaveBeenCalledOnce();
		await act(async () => {
			delivered?.();
		});
		await act(() => vi.advanceTimersByTimeAsync(50));
		expect(send).toHaveBeenCalledTimes(2);
	});

	it("waits for the recorder stream and ignores unsupported platforms", () => {
		const { rerender, unmount } = renderHook(
			({ enabled }) => useFloatingCameraPreview(null, enabled),
			{ initialProps: { enabled: true } },
		);
		expect(configure).toHaveBeenLastCalledWith(true, false);
		expect(send).not.toHaveBeenCalled();
		rerender({ enabled: false });
		expect(configure).toHaveBeenLastCalledWith(false, false);
		unmount();
		configure.mockClear();
		platform = "unknown";
		renderHook(() => useFloatingCameraPreview(stream, true));
		expect(configure).not.toHaveBeenCalled();
		expect(send).not.toHaveBeenCalled();
	});
	it.each(["darwin", "win32", "linux"])("publishes preview frames on %s", (value) => {
		platform = value;
		const { result } = renderHook(() => useFloatingCameraPreview(stream, true));
		expect(result.current.supported).toBe(true);
		expect(configure).toHaveBeenLastCalledWith(true, true);
		expect(send).toHaveBeenCalledOnce();
	});

	it("keeps the window visible after Windows hands the camera to the native recorder", () => {
		platform = "win32";
		const { rerender } = renderHook(
			({ camera, native }) => useFloatingCameraPreview(camera, true, native),
			{ initialProps: { camera: stream as MediaStream | null, native: false } },
		);
		rerender({ camera: null, native: true });
		expect(configure).toHaveBeenLastCalledWith(true, true);
		expect(stop).not.toHaveBeenCalled();
	});

	it("suspends publishing for Linux monitor capture and restores the visibility preference", async () => {
		platform = "linux";
		const { result } = renderHook(() => useFloatingCameraPreview(stream, true));
		act(() => availability?.(false));
		expect(result.current.available).toBe(false);
		expect(result.current.visible).toBe(true);
		await act(() => vi.advanceTimersByTimeAsync(500));
		expect(send).toHaveBeenCalledOnce();
		act(() => availability?.(true));
		expect(result.current.available).toBe(true);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it("renders the next frame at the preview window's physical pixel size", async () => {
		renderHook(() => useFloatingCameraPreview(stream, true));
		expect(send).toHaveBeenCalledOnce();
		act(() => metrics?.({ cssSide: 320, pixelRatio: 2 }));
		await act(() => vi.advanceTimersByTimeAsync(50));
		expect(send).toHaveBeenCalledTimes(2);
		expect(drawImage).toHaveBeenLastCalledWith(
			expect.anything(),
			262.5,
			0,
			675,
			675,
			0,
			0,
			640,
			640,
		);
	});
});
