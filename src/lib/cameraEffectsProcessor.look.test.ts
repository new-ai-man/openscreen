import { describe, expect, it } from "vitest";
import { DEFAULT_AVATAR_PACK } from "./avatarPacks";
import {
	cameraLookPrefsFromLook,
	cameraLookPrefsFromRecordingPrefs,
} from "./cameraEffectsProcessor";
import { cameraLookFromRecordingPrefs } from "./cameraLook";
import { DEFAULT_WEBCAM_BEAUTY } from "./projectDefaults";

describe("camera effects processor look", () => {
	it("derives defaults from the shared camera look", () => {
		const expected = {
			bgMode: 0,
			blur: 0.5,
			wallpaper: null,
			beauty: DEFAULT_WEBCAM_BEAUTY.enabled,
			smooth: DEFAULT_WEBCAM_BEAUTY.smooth,
			brighten: DEFAULT_WEBCAM_BEAUTY.brighten,
			tone: DEFAULT_WEBCAM_BEAUTY.tone,
			slim: DEFAULT_WEBCAM_BEAUTY.slim,
			clarity: DEFAULT_WEBCAM_BEAUTY.clarity,
			avatarEnabled: false,
			avatarPackId: DEFAULT_AVATAR_PACK,
			avatarSize: 1,
		};
		expect(cameraLookPrefsFromRecordingPrefs({})).toEqual(expected);
		expect(cameraLookPrefsFromRecordingPrefs(null)).toEqual(expected);
	});

	it("normalises and clamps recording prefs exactly like cameraLook", () => {
		const prefs = {
			experimentalVirtualAvatarEnabled: true,
			camBackgroundMode: "custom" as const,
			camBackgroundBlur: 4,
			camBackgroundWallpaper: "  linear-gradient(180deg, #000, #fff)  ",
			camBeautyEnabled: false,
			camBeautySmooth: 3,
			camBeautyBrighten: -2,
			camBeautyTone: Number.NaN,
			camBeautySlim: 0.4,
			camBeautyClarity: 0.9,
			camAvatarEnabled: true,
			camAvatarPackId: "  /avatars/a.glb  ",
			camAvatarSize: 9,
		};
		const look = cameraLookFromRecordingPrefs(prefs);
		const flat = cameraLookPrefsFromRecordingPrefs(prefs);
		expect(flat).toEqual(cameraLookPrefsFromLook(look));
		expect(flat).toEqual({
			bgMode: 2,
			blur: 1,
			wallpaper: "linear-gradient(180deg, #000, #fff)",
			beauty: false,
			smooth: 1,
			brighten: 0,
			tone: DEFAULT_WEBCAM_BEAUTY.tone,
			slim: 0.4,
			clarity: 0.9,
			avatarEnabled: true,
			avatarPackId: "/avatars/a.glb",
			avatarSize: look.avatarSize,
		});
	});

	it("degrades unknown modes and blank wallpapers predictably", () => {
		const flat = cameraLookPrefsFromRecordingPrefs({
			camBackgroundMode: "bogus" as never,
			camBackgroundWallpaper: "   ",
		});
		expect(flat.bgMode).toBe(0);
		expect(flat.wallpaper).toBeNull();
	});
});
