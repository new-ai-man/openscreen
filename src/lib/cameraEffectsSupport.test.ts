import { describe, expect, it } from "vitest";
import { legacyCameraEffectsSupport, supportsNativeCameraLook } from "./cameraEffectsSupport";

describe("camera effects capability contract", () => {
	it("uses the native capability answer when present", () => {
		expect(
			supportsNativeCameraLook({ beauty: true, avatar: true, faceTracking: true }, "win32"),
		).toBe(true);
		expect(
			supportsNativeCameraLook({ beauty: true, avatar: false, faceTracking: true }, "darwin"),
		).toBe(false);
		expect(
			supportsNativeCameraLook({ beauty: false, avatar: false, faceTracking: false }, "darwin"),
		).toBe(false);
		// Linux can render beauty but has no avatar/face tracking yet, so a look snapshot
		// still cannot replace the renderer-processed camera stream.
		expect(
			supportsNativeCameraLook({ beauty: true, avatar: false, faceTracking: false }, "linux"),
		).toBe(false);
	});

	it("falls back to the legacy platform answer only when the probe is unanswered", () => {
		expect(supportsNativeCameraLook(null, "darwin")).toBe(true);
		expect(supportsNativeCameraLook(null, "win32")).toBe(false);
		expect(supportsNativeCameraLook(null, "linux")).toBe(false);
		expect(supportsNativeCameraLook(null, undefined)).toBe(false);
	});

	it("reports the legacy platform capability for stale addons", () => {
		expect(legacyCameraEffectsSupport("darwin")).toEqual({
			beauty: true,
			avatar: true,
			faceTracking: true,
		});
		expect(legacyCameraEffectsSupport("linux")).toEqual({
			beauty: true,
			avatar: false,
			faceTracking: false,
		});
		expect(legacyCameraEffectsSupport("win32")).toEqual({
			beauty: false,
			avatar: false,
			faceTracking: false,
		});
	});
});
