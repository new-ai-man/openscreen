export type PresetMediaKind = "image" | "audio";

export interface PresetMedia {
	id: string;
	kind: PresetMediaKind;
	/** Path relative to the public assets root (or extraResources). */
	path: string;
	thumbPath?: string;
	label: "wallpaper" | "clickDown" | "clickUp";
	index?: string;
}

const WALLPAPER_COUNT = 18;

export const PRESET_WALLPAPERS: PresetMedia[] = Array.from({ length: WALLPAPER_COUNT }, (_, i) => {
	const n = i + 1;
	const index = String(n).padStart(2, "0");
	return {
		id: `wallpaper-${index}`,
		kind: "image" as const,
		path: `wallpapers/wallpaper${n}.jpg`,
		thumbPath: `wallpapers/thumbs/wallpaper${n}.jpg`,
		label: "wallpaper" as const,
		index,
	};
});

export const PRESET_SOUNDS: PresetMedia[] = [
	{
		id: "sfx-click-down",
		kind: "audio",
		path: "sounds/click-down.wav",
		label: "clickDown",
	},
	{
		id: "sfx-click-up",
		kind: "audio",
		path: "sounds/click-up.wav",
		label: "clickUp",
	},
];

export const PRESET_MEDIA: PresetMedia[] = [...PRESET_WALLPAPERS, ...PRESET_SOUNDS];

export function findPresetMedia(id: string): PresetMedia | undefined {
	return PRESET_MEDIA.find((preset) => preset.id === id);
}

const PRESET_SOUND_PATH = /preset-media[\\/]+(click-down|click-up)\.wav$/i;

export function isPresetSoundPath(filePath: string): boolean {
	return PRESET_SOUND_PATH.test(filePath);
}
