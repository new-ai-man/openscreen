/**
 * One camera-appearance contract shared by the recording settings (global defaults,
 * persisted in the main process) and the editor's layout pane (per-project look,
 * persisted in `document.legacyEditor`).
 *
 * Recording settings never had the editor's `rectangle` mask or `transparent`
 * background, so those two editor-only values degrade predictably on the way out
 * (roundness still carries the shape, `transparent` reads as `none`) instead of
 * waiting for the two stores to drift apart.
 */

import type {
	EditorSettingsPatch,
	EditorSettingsSnapshot,
} from "@/lib/ai-edition/store/editorSettings";
import { DEFAULT_AVATAR_PACK, normalizeAvatarPackId } from "./avatarPacks";
import { clampAvatarSize } from "./avatarPreview";
import { cameraRoundness } from "./cameraShape";
import { DEFAULT_WEBCAM_BEAUTY, type WebcamBeautySettings } from "./projectDefaults";

export type CameraLookBackgroundMode = "none" | "transparent" | "blur" | "custom";

export interface CameraLookBeauty {
	smooth: number;
	brighten: number;
	tone: number;
	slim: number;
	clarity: number;
}

export interface CameraLook {
	maskShape: "square" | "rectangle";
	roundness: number;
	mirrored: boolean;
	backgroundMode: CameraLookBackgroundMode;
	blurIntensity: number;
	wallpaper: string;
	beautyEnabled: boolean;
	beauty: CameraLookBeauty;
	avatarEnabled: boolean;
	avatarSize: number;
	avatarPackId: string;
}

export type RecordingCameraLookSource = {
	camBeautyEnabled?: boolean;
	camBeautySmooth?: number;
	camBeautyBrighten?: number;
	camBeautyTone?: number;
	camBeautySlim?: number;
	camBeautyClarity?: number;
	camAvatarEnabled?: boolean;
	camAvatarPackId?: string;
	camAvatarSize?: number;
	camShape?: "square" | "circle";
	camRoundness?: number;
	camMirrored?: boolean;
	camBackgroundMode?: "none" | "blur" | "custom";
	camBackgroundBlur?: number;
	camBackgroundWallpaper?: string | null;
	/** Experimental feature switch; the virtual avatar is only applied while it is on. */
	experimentalVirtualAvatarEnabled?: boolean;
};

export interface EditorCameraLookSource {
	webcamMaskShape: "square" | "rectangle";
	webcamRoundness: number;
	webcamMirrored?: boolean;
	webcamBackgroundMode: CameraLookBackgroundMode;
	webcamBlurIntensity: number;
	webcamWallpaper: string;
	webcamBeauty: Partial<WebcamBeautySettings> & { enabled: boolean };
	webcamAvatar: { enabled: boolean; size: number; packId: string };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const clamp = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback;
const beautyAmount = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? clamp01(value) : fallback;

const DEFAULT_LOOK_BEAUTY: CameraLookBeauty = {
	smooth: DEFAULT_WEBCAM_BEAUTY.smooth,
	brighten: DEFAULT_WEBCAM_BEAUTY.brighten,
	tone: DEFAULT_WEBCAM_BEAUTY.tone,
	slim: DEFAULT_WEBCAM_BEAUTY.slim,
	clarity: DEFAULT_WEBCAM_BEAUTY.clarity,
};

/** The look currently configured for recording (what a fresh take starts from). */
export function cameraLookFromRecordingPrefs(prefs: RecordingCameraLookSource): CameraLook {
	const roundness = cameraRoundness(prefs.camShape, prefs.camRoundness);
	return {
		maskShape: "square",
		roundness,
		mirrored: prefs.camMirrored !== false,
		backgroundMode:
			prefs.camBackgroundMode === "blur" || prefs.camBackgroundMode === "custom"
				? prefs.camBackgroundMode
				: "none",
		blurIntensity: clamp01(clamp(prefs.camBackgroundBlur, 0.5)),
		wallpaper:
			typeof prefs.camBackgroundWallpaper === "string" ? prefs.camBackgroundWallpaper.trim() : "",
		beautyEnabled: prefs.camBeautyEnabled !== false,
		beauty: {
			smooth: beautyAmount(prefs.camBeautySmooth, DEFAULT_LOOK_BEAUTY.smooth),
			brighten: beautyAmount(prefs.camBeautyBrighten, DEFAULT_LOOK_BEAUTY.brighten),
			tone: beautyAmount(prefs.camBeautyTone, DEFAULT_LOOK_BEAUTY.tone),
			slim: beautyAmount(prefs.camBeautySlim, DEFAULT_LOOK_BEAUTY.slim),
			clarity: beautyAmount(prefs.camBeautyClarity, DEFAULT_LOOK_BEAUTY.clarity),
		},
		avatarEnabled:
			prefs.camAvatarEnabled === true && prefs.experimentalVirtualAvatarEnabled === true,
		avatarSize: clampAvatarSize(prefs.camAvatarSize),
		avatarPackId: normalizeAvatarPackId(prefs.camAvatarPackId, DEFAULT_AVATAR_PACK),
	};
}

/** The look saved in a project's editor settings. */
export function cameraLookFromEditorSettings(settings: EditorCameraLookSource): CameraLook {
	return {
		maskShape: settings.webcamMaskShape,
		roundness: clamp01(settings.webcamRoundness),
		mirrored: settings.webcamMirrored !== false,
		backgroundMode: settings.webcamBackgroundMode,
		blurIntensity: clamp01(settings.webcamBlurIntensity),
		wallpaper: settings.webcamWallpaper,
		beautyEnabled: settings.webcamBeauty.enabled,
		beauty: {
			smooth: beautyAmount(settings.webcamBeauty.smooth, DEFAULT_LOOK_BEAUTY.smooth),
			brighten: beautyAmount(settings.webcamBeauty.brighten, DEFAULT_LOOK_BEAUTY.brighten),
			tone: beautyAmount(settings.webcamBeauty.tone, DEFAULT_LOOK_BEAUTY.tone),
			slim: beautyAmount(settings.webcamBeauty.slim, DEFAULT_LOOK_BEAUTY.slim),
			clarity: beautyAmount(settings.webcamBeauty.clarity, DEFAULT_LOOK_BEAUTY.clarity),
		},
		avatarEnabled: settings.webcamAvatar.enabled,
		avatarSize: clampAvatarSize(settings.webcamAvatar.size),
		avatarPackId: normalizeAvatarPackId(settings.webcamAvatar.packId, DEFAULT_AVATAR_PACK),
	};
}

export function cameraLookFromEditorSnapshot(settings: EditorSettingsSnapshot): CameraLook {
	return cameraLookFromEditorSettings(settings);
}

/** Re-validate a camera look persisted on a recording session. */
export function normalizeStoredCameraLook(candidate: unknown): CameraLook | null {
	if (!candidate || typeof candidate !== "object") return null;
	const raw = candidate as Partial<CameraLook> & {
		beauty?: Partial<CameraLookBeauty> | null;
	};
	const beauty: Partial<CameraLookBeauty> =
		raw.beauty && typeof raw.beauty === "object" ? raw.beauty : {};
	const backgroundMode: CameraLookBackgroundMode =
		raw.backgroundMode === "blur" ||
		raw.backgroundMode === "custom" ||
		raw.backgroundMode === "transparent"
			? raw.backgroundMode
			: "none";
	return {
		maskShape: raw.maskShape === "rectangle" ? "rectangle" : "square",
		roundness: clamp01(clamp(raw.roundness, 0.7)),
		mirrored: raw.mirrored !== false,
		backgroundMode,
		blurIntensity: clamp01(clamp(raw.blurIntensity, 0.5)),
		wallpaper: typeof raw.wallpaper === "string" ? raw.wallpaper.trim() : "",
		beautyEnabled: raw.beautyEnabled !== false,
		beauty: {
			smooth: beautyAmount(beauty.smooth, DEFAULT_LOOK_BEAUTY.smooth),
			brighten: beautyAmount(beauty.brighten, DEFAULT_LOOK_BEAUTY.brighten),
			tone: beautyAmount(beauty.tone, DEFAULT_LOOK_BEAUTY.tone),
			slim: beautyAmount(beauty.slim, DEFAULT_LOOK_BEAUTY.slim),
			clarity: beautyAmount(beauty.clarity, DEFAULT_LOOK_BEAUTY.clarity),
		},
		avatarEnabled: raw.avatarEnabled === true,
		avatarSize: clampAvatarSize(raw.avatarSize),
		avatarPackId: normalizeAvatarPackId(raw.avatarPackId, DEFAULT_AVATAR_PACK),
	};
}

export function cameraLookSignature(look: CameraLook): string {
	return JSON.stringify([
		look.maskShape,
		look.roundness,
		look.mirrored,
		look.backgroundMode,
		look.blurIntensity,
		look.wallpaper,
		look.beautyEnabled,
		look.beauty.smooth,
		look.beauty.brighten,
		look.beauty.tone,
		look.beauty.slim,
		look.beauty.clarity,
		look.avatarEnabled,
		look.avatarSize,
		look.avatarPackId,
	]);
}

/** The recording-preference fields that carry a camera look. */
export function recordingCameraLookPatch(look: CameraLook): RecordingCameraLookSource {
	return {
		camShape: look.roundness >= 1 ? "circle" : "square",
		camRoundness: clamp01(look.roundness),
		camMirrored: look.mirrored,
		camBackgroundMode:
			look.backgroundMode === "blur" || look.backgroundMode === "custom"
				? look.backgroundMode
				: "none",
		camBackgroundBlur: clamp01(look.blurIntensity),
		camBackgroundWallpaper: look.wallpaper.trim() ? look.wallpaper : null,
		camBeautyEnabled: look.beautyEnabled,
		camBeautySmooth: look.beauty.smooth,
		camBeautyBrighten: look.beauty.brighten,
		camBeautyTone: look.beauty.tone,
		camBeautySlim: look.beauty.slim,
		camBeautyClarity: look.beauty.clarity,
		camAvatarEnabled: look.avatarEnabled,
		camAvatarPackId: normalizeAvatarPackId(look.avatarPackId, DEFAULT_AVATAR_PACK),
		camAvatarSize: clampAvatarSize(look.avatarSize),
	};
}

/** Convert a partial recording-preference change into the editor settings patch for it. */
export function editorCameraLookPatchFromRecordingPatch(
	patch: RecordingCameraLookSource,
	current: EditorCameraLookSource,
): EditorSettingsPatch | null {
	const has = (key: keyof RecordingCameraLookSource) => key in patch && patch[key] !== undefined;
	const out: EditorSettingsPatch = {};

	if (
		has("camBeautyEnabled") ||
		has("camBeautySmooth") ||
		has("camBeautyBrighten") ||
		has("camBeautyTone") ||
		has("camBeautySlim") ||
		has("camBeautyClarity")
	) {
		const beauty: Partial<WebcamBeautySettings> & { enabled?: boolean } = {
			...(out.webcamBeauty ?? {}),
		};
		if (has("camBeautyEnabled")) beauty.enabled = patch.camBeautyEnabled === true;
		if (has("camBeautySmooth")) beauty.smooth = clamp01(patch.camBeautySmooth as number);
		if (has("camBeautyBrighten")) beauty.brighten = clamp01(patch.camBeautyBrighten as number);
		if (has("camBeautyTone")) beauty.tone = clamp01(patch.camBeautyTone as number);
		if (has("camBeautySlim")) beauty.slim = clamp01(patch.camBeautySlim as number);
		if (has("camBeautyClarity")) beauty.clarity = clamp01(patch.camBeautyClarity as number);
		out.webcamBeauty = beauty as EditorSettingsPatch["webcamBeauty"];
	}

	if (has("camAvatarEnabled") || has("camAvatarSize") || has("camAvatarPackId")) {
		out.webcamAvatar = {};
		if (has("camAvatarEnabled")) out.webcamAvatar.enabled = patch.camAvatarEnabled === true;
		if (has("camAvatarSize")) out.webcamAvatar.size = clampAvatarSize(patch.camAvatarSize);
		if (
			has("camAvatarPackId") &&
			typeof patch.camAvatarPackId === "string" &&
			patch.camAvatarPackId
		) {
			out.webcamAvatar.packId = patch.camAvatarPackId;
		}
		if (Object.keys(out.webcamAvatar).length === 0) delete out.webcamAvatar;
	}

	if (has("camMirrored")) {
		out.webcamMirrored = patch.camMirrored !== false;
	}
	if (has("camShape") || has("camRoundness")) {
		let roundness = current.webcamRoundness;
		if (patch.camShape === "circle") roundness = 1;
		else if (typeof patch.camRoundness === "number") roundness = clamp01(patch.camRoundness);
		else if (patch.camShape === "square" && current.webcamRoundness >= 1) roundness = 0.7;
		out.webcamRoundness = roundness;
		// Recording shapes are square-crop only; a square/circle choice writes the
		// editor's square proportion and lets the roundness above carry the circle.
		if (has("camShape")) out.webcamMaskShape = "square";
	}

	if (has("camBackgroundMode")) {
		out.webcamBackgroundMode =
			patch.camBackgroundMode === "blur" || patch.camBackgroundMode === "custom"
				? patch.camBackgroundMode
				: "none";
	}
	if (has("camBackgroundBlur") && typeof patch.camBackgroundBlur === "number") {
		out.webcamBlurIntensity = clamp01(patch.camBackgroundBlur);
	}
	if (
		has("camBackgroundWallpaper") &&
		typeof patch.camBackgroundWallpaper === "string" &&
		patch.camBackgroundWallpaper.trim()
	) {
		out.webcamWallpaper = patch.camBackgroundWallpaper;
	}

	return Object.keys(out).length > 0 ? out : null;
}

/**
 * The `legacyEditor` slice a freshly imported take starts from.
 *
 * When the take was recorded raw (macOS non-destructive path), `storedLook` is the
 * look captured at take start: seed every camera field enabled and editable, and mark
 * the file as raw so the native compositor replays that look on preview/export.
 *
 * Otherwise the live processor already baked beauty/background/avatar into the webcam
 * file, so the editor must NOT apply the same look a second time. Shape/mirror still
 * come from the recording prefs because they are layout properties of the composited
 * webcam, not baked pixels.
 */
export function editorLegacyCameraSeed(
	prefs: RecordingCameraLookSource,
	storedLook?: CameraLook | null,
): Record<string, unknown> {
	if (storedLook) {
		return {
			webcamMaskShape: storedLook.maskShape,
			webcamRoundness: storedLook.roundness,
			webcamMirrored: storedLook.mirrored,
			webcamBackgroundMode: storedLook.backgroundMode,
			webcamBlurIntensity: storedLook.blurIntensity,
			...(storedLook.wallpaper ? { webcamWallpaper: storedLook.wallpaper } : {}),
			webcamBeauty: {
				enabled: storedLook.beautyEnabled,
				smooth: storedLook.beauty.smooth,
				brighten: storedLook.beauty.brighten,
				tone: storedLook.beauty.tone,
				slim: storedLook.beauty.slim,
				clarity: storedLook.beauty.clarity,
			},
			webcamAvatar: {
				enabled: storedLook.avatarEnabled,
				size: storedLook.avatarSize,
				packId: storedLook.avatarPackId,
			},
			cameraFxBaked: false,
		};
	}
	const look = cameraLookFromRecordingPrefs(prefs);
	return {
		webcamMaskShape: look.maskShape,
		webcamRoundness: look.roundness,
		webcamMirrored: look.mirrored,
		webcamBackgroundMode: "none",
		webcamBlurIntensity: look.blurIntensity,
		...(look.wallpaper ? { webcamWallpaper: look.wallpaper } : {}),
		webcamBeauty: {
			enabled: false,
			smooth: look.beauty.smooth,
			brighten: look.beauty.brighten,
			tone: look.beauty.tone,
			slim: look.beauty.slim,
			clarity: look.beauty.clarity,
		},
		webcamAvatar: {
			enabled: false,
			size: look.avatarSize,
			packId: look.avatarPackId,
		},
		cameraFxBaked: true,
	};
}
