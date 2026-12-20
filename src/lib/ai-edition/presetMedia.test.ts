import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	findPresetMedia,
	isPresetSoundPath,
	PRESET_MEDIA,
	PRESET_SOUNDS,
	PRESET_WALLPAPERS,
} from "./presetMedia";

const publicRoot = resolve(process.cwd(), "public");

describe("presetMedia", () => {
	it("lists 18 wallpapers with unique ids and both bundled sound effects", () => {
		expect(PRESET_WALLPAPERS).toHaveLength(18);
		expect(PRESET_SOUNDS.map((preset) => preset.id)).toEqual(["sfx-click-down", "sfx-click-up"]);
		expect(PRESET_MEDIA).toHaveLength(20);
		const ids = PRESET_MEDIA.map((preset) => preset.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("points every preset at files that are actually shipped", () => {
		for (const preset of PRESET_MEDIA) {
			expect(existsSync(resolve(publicRoot, preset.path)), preset.path).toBe(true);
			if (preset.thumbPath) {
				expect(existsSync(resolve(publicRoot, preset.thumbPath)), preset.thumbPath).toBe(true);
			}
		}
	});

	it("finds presets by id and rejects unknown ones", () => {
		expect(findPresetMedia("wallpaper-01")?.path).toBe("wallpapers/wallpaper1.jpg");
		expect(findPresetMedia("wallpaper-18")?.path).toBe("wallpapers/wallpaper18.jpg");
		expect(findPresetMedia("sfx-click-up")?.kind).toBe("audio");
		expect(findPresetMedia("../wallpapers/wallpaper1.jpg")).toBeUndefined();
	});

	it("recognises imported preset sound copies on any platform", () => {
		expect(
			isPresetSoundPath(
				"/Users/me/Library/Application Support/Bluer Screen/preset-media/click-down.wav",
			),
		).toBe(true);
		expect(
			isPresetSoundPath(
				"C:\\Users\\me\\AppData\\Roaming\\Bluer Screen\\preset-media\\click-up.WAV",
			),
		).toBe(true);
		expect(isPresetSoundPath("/Music/click-down.wav")).toBe(false);
		expect(isPresetSoundPath("/Music/preset-media/other.wav")).toBe(false);
	});
});
