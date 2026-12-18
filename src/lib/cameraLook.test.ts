import { describe, expect, it } from "vitest";
import {
	cameraLookFromEditorSettings,
	cameraLookFromRecordingPrefs,
	cameraLookSignature,
	editorCameraLookPatchFromRecordingPatch,
	editorLegacyCameraSeed,
	recordingCameraLookPatch,
} from "./cameraLook";

describe("camera look mapping", () => {
	it("reads recording preferences into the shared look", () => {
		const look = cameraLookFromRecordingPrefs({
			camBeautyEnabled: false,
			camShape: "circle",
			camRoundness: 0.4,
			camBackgroundMode: "blur",
			camBackgroundBlur: 0.8,
			camBackgroundWallpaper: null,
			camAvatarEnabled: true,
			camAvatarPackId: "/avatars/a.glb",
			camAvatarSize: 1.3,
		});
		expect(look).toEqual({
			maskShape: "square",
			roundness: 1,
			backgroundMode: "blur",
			blurIntensity: 0.8,
			wallpaper: "",
			beautyEnabled: false,
			avatarEnabled: true,
			avatarSize: 1.3,
			avatarPackId: "/avatars/a.glb",
		});
	});

	it("round-trips the shared look into recording preference fields", () => {
		const look = cameraLookFromRecordingPrefs({});
		expect(recordingCameraLookPatch(look)).toMatchObject({
			camShape: "square",
			camRoundness: 0.7,
			camBackgroundMode: "none",
			camBeautyEnabled: true,
			camAvatarEnabled: false,
			camAvatarPackId: "procedural",
			camAvatarSize: 1,
		});
	});

	it("seeds a project's legacy editor slice from the recording look", () => {
		const seed = editorLegacyCameraSeed({
			camShape: "circle",
			camRoundness: 0.3,
			camBeautyEnabled: false,
			camAvatarEnabled: true,
			camAvatarPackId: "/avatars/a.glb",
			camAvatarSize: 1.5,
			camBackgroundMode: "custom",
			camBackgroundBlur: 0.6,
			camBackgroundWallpaper: "rgb(1, 2, 3)",
		});
		expect(seed).toEqual({
			webcamMaskShape: "square",
			webcamRoundness: 1,
			webcamBackgroundMode: "custom",
			webcamBlurIntensity: 0.6,
			webcamWallpaper: "rgb(1, 2, 3)",
			webcamBeauty: { enabled: false },
			webcamAvatar: { enabled: true, size: 1.5, packId: "/avatars/a.glb" },
		});
	});

	it("maps a recording patch onto only the editor fields it touches", () => {
		const current = {
			webcamMaskShape: "square" as const,
			webcamRoundness: 0.7,
			webcamBackgroundMode: "none" as const,
			webcamBlurIntensity: 0.5,
			webcamWallpaper: "/wallpapers/a.jpg",
			webcamBeauty: { enabled: true },
			webcamAvatar: { enabled: false, size: 1, packId: "procedural" },
		};
		expect(editorCameraLookPatchFromRecordingPatch({ camAvatarEnabled: true }, current)).toEqual({
			webcamAvatar: { enabled: true },
		});
		expect(editorCameraLookPatchFromRecordingPatch({ camShape: "circle" }, current)).toEqual({
			webcamRoundness: 1,
			webcamMaskShape: "square",
		});
		expect(editorCameraLookPatchFromRecordingPatch({ camRoundness: 0.25 }, current)).toEqual({
			webcamRoundness: 0.25,
		});
		expect(editorCameraLookPatchFromRecordingPatch({ camBackgroundMode: "blur" }, current)).toEqual(
			{ webcamBackgroundMode: "blur" },
		);
		expect(
			editorCameraLookPatchFromRecordingPatch(
				{ camShape: "square" },
				{ ...current, webcamRoundness: 1 },
			),
		).toEqual({ webcamRoundness: 0.7, webcamMaskShape: "square" });
	});

	it("keeps editor-only values predictably degraded when syncing to recording", () => {
		const source = {
			webcamMaskShape: "rectangle" as const,
			webcamRoundness: 0.4,
			webcamBackgroundMode: "transparent" as const,
			webcamBlurIntensity: 0.5,
			webcamWallpaper: "/wallpapers/a.jpg",
			webcamBeauty: { enabled: true },
			webcamAvatar: { enabled: false, size: 1, packId: "procedural" },
		};
		const look = cameraLookFromEditorSettings(source);
		expect(recordingCameraLookPatch(look)).toMatchObject({
			camShape: "square",
			camRoundness: 0.4,
			camBackgroundMode: "none",
		});
		expect(cameraLookSignature(look)).toBe(
			cameraLookSignature(cameraLookFromEditorSettings(source)),
		);
	});
});
