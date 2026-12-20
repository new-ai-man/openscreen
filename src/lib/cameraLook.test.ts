import { describe, expect, it } from "vitest";
import { DEFAULT_AVATAR_PACK } from "./avatarPacks";
import {
	cameraLookFromEditorSettings,
	cameraLookFromRecordingPrefs,
	cameraLookSignature,
	editorCameraLookPatchFromRecordingPatch,
	editorLegacyCameraSeed,
	normalizeStoredCameraLook,
	recordingCameraLookPatch,
} from "./cameraLook";

describe("camera look mapping", () => {
	it("reads recording preferences into the shared look", () => {
		const look = cameraLookFromRecordingPrefs({
			experimentalVirtualAvatarEnabled: true,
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
			mirrored: true,
			backgroundMode: "blur",
			blurIntensity: 0.8,
			wallpaper: "",
			beautyEnabled: false,
			beauty: { smooth: 0.6, brighten: 0.5, tone: 0.05, slim: 0.2, clarity: 0.5 },
			avatarEnabled: true,
			avatarSize: 1.3,
			avatarPackId: "/avatars/a.glb",
		});
	});

	it("keeps the virtual avatar off until experimental features are enabled", () => {
		expect(cameraLookFromRecordingPrefs({ camAvatarEnabled: true }).avatarEnabled).toBe(false);
		expect(
			cameraLookFromRecordingPrefs({
				camAvatarEnabled: true,
				experimentalVirtualAvatarEnabled: false,
			}).avatarEnabled,
		).toBe(false);
		expect(
			cameraLookFromRecordingPrefs({
				camAvatarEnabled: true,
				experimentalVirtualAvatarEnabled: true,
			}).avatarEnabled,
		).toBe(true);
	});

	it("round-trips the shared look into recording preference fields", () => {
		const look = cameraLookFromRecordingPrefs({});
		expect(recordingCameraLookPatch(look)).toMatchObject({
			camShape: "square",
			camRoundness: 0.7,
			camBackgroundMode: "none",
			camBeautyEnabled: true,
			camBeautySmooth: 0.6,
			camBeautyBrighten: 0.5,
			camBeautyTone: 0.05,
			camBeautySlim: 0.2,
			camBeautyClarity: 0.5,
			camAvatarEnabled: false,
			camAvatarPackId: DEFAULT_AVATAR_PACK,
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
			webcamMirrored: true,
			webcamBackgroundMode: "none",
			webcamBlurIntensity: 0.6,
			webcamWallpaper: "rgb(1, 2, 3)",
			webcamBeauty: {
				enabled: false,
				smooth: 0.6,
				brighten: 0.5,
				tone: 0.05,
				slim: 0.2,
				clarity: 0.5,
			},
			webcamAvatar: { enabled: false, size: 1.5, packId: "/avatars/a.glb" },
			cameraFxBaked: true,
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
		expect(
			editorCameraLookPatchFromRecordingPatch(
				{ camBeautySmooth: 0.6, camBeautyClarity: 1.2 },
				current,
			),
		).toEqual({ webcamBeauty: { smooth: 0.6, clarity: 1 } });
	});

	it("seeds a raw take's stored look enabled and editable", () => {
		const stored = {
			maskShape: "square" as const,
			roundness: 0.8,
			mirrored: false,
			backgroundMode: "custom" as const,
			blurIntensity: 0.6,
			wallpaper: "linear-gradient(180deg, #000, #fff)",
			beautyEnabled: true,
			beauty: { smooth: 0.6, brighten: 0.2, tone: 0.1, slim: 0.3, clarity: 0.5 },
			avatarEnabled: true,
			avatarSize: 1.3,
			avatarPackId: "/Users/me/avatar.glb",
		};
		expect(editorLegacyCameraSeed({}, stored)).toEqual({
			webcamMaskShape: "square",
			webcamRoundness: 0.8,
			webcamMirrored: false,
			webcamBackgroundMode: "custom",
			webcamBlurIntensity: 0.6,
			webcamWallpaper: stored.wallpaper,
			webcamBeauty: { enabled: true, ...stored.beauty },
			webcamAvatar: { enabled: true, size: 1.3, packId: "/Users/me/avatar.glb" },
			cameraFxBaked: false,
		});
		expect(normalizeStoredCameraLook(stored)).toEqual(stored);
		expect(normalizeStoredCameraLook({ backgroundMode: "bogus" })?.backgroundMode).toBe("none");
		expect(normalizeStoredCameraLook(null)).toBeNull();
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
