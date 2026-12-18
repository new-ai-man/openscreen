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
import { clampAvatarSize } from "./avatarPreview";

export type CameraLookBackgroundMode = "none" | "transparent" | "blur" | "custom";

export interface CameraLook {
	maskShape: "square" | "rectangle";
	roundness: number;
	backgroundMode: CameraLookBackgroundMode;
	blurIntensity: number;
	wallpaper: string;
	beautyEnabled: boolean;
	avatarEnabled: boolean;
	avatarSize: number;
	avatarPackId: string;
}

export interface RecordingCameraLookSource {
	camBeautyEnabled?: boolean;
	camAvatarEnabled?: boolean;
	camAvatarPackId?: string;
	camAvatarSize?: number;
	camShape?: "square" | "circle";
	camRoundness?: number;
	camBackgroundMode?: "none" | "blur" | "custom";
	camBackgroundBlur?: number;
	camBackgroundWallpaper?: string | null;
}

export interface EditorCameraLookSource {
	webcamMaskShape: "square" | "rectangle";
	webcamRoundness: number;
	webcamBackgroundMode: CameraLookBackgroundMode;
	webcamBlurIntensity: number;
	webcamWallpaper: string;
	webcamBeauty: { enabled: boolean };
	webcamAvatar: { enabled: boolean; size: number; packId: string };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const clamp = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** The look currently configured for recording (what a fresh take starts from). */
export function cameraLookFromRecordingPrefs(prefs: RecordingCameraLookSource): CameraLook {
	const roundness = prefs.camShape === "circle" ? 1 : clamp01(clamp(prefs.camRoundness, 0.7));
	return {
		maskShape: "square",
		roundness,
		backgroundMode:
			prefs.camBackgroundMode === "blur" || prefs.camBackgroundMode === "custom"
				? prefs.camBackgroundMode
				: "none",
		blurIntensity: clamp01(clamp(prefs.camBackgroundBlur, 0.5)),
		wallpaper:
			typeof prefs.camBackgroundWallpaper === "string" ? prefs.camBackgroundWallpaper.trim() : "",
		beautyEnabled: prefs.camBeautyEnabled !== false,
		avatarEnabled: prefs.camAvatarEnabled === true,
		avatarSize: clampAvatarSize(prefs.camAvatarSize),
		avatarPackId:
			typeof prefs.camAvatarPackId === "string" && prefs.camAvatarPackId.trim()
				? prefs.camAvatarPackId
				: "procedural",
	};
}

/** The look saved in a project's editor settings. */
export function cameraLookFromEditorSettings(settings: EditorCameraLookSource): CameraLook {
	return {
		maskShape: settings.webcamMaskShape,
		roundness: clamp01(settings.webcamRoundness),
		backgroundMode: settings.webcamBackgroundMode,
		blurIntensity: clamp01(settings.webcamBlurIntensity),
		wallpaper: settings.webcamWallpaper,
		beautyEnabled: settings.webcamBeauty.enabled,
		avatarEnabled: settings.webcamAvatar.enabled,
		avatarSize: clampAvatarSize(settings.webcamAvatar.size),
		avatarPackId: settings.webcamAvatar.packId || "procedural",
	};
}

export function cameraLookFromEditorSnapshot(settings: EditorSettingsSnapshot): CameraLook {
	return cameraLookFromEditorSettings(settings);
}

export function cameraLookSignature(look: CameraLook): string {
	return JSON.stringify([
		look.maskShape,
		look.roundness,
		look.backgroundMode,
		look.blurIntensity,
		look.wallpaper,
		look.beautyEnabled,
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
		camBackgroundMode:
			look.backgroundMode === "blur" || look.backgroundMode === "custom"
				? look.backgroundMode
				: "none",
		camBackgroundBlur: clamp01(look.blurIntensity),
		camBackgroundWallpaper: look.wallpaper.trim() ? look.wallpaper : null,
		camBeautyEnabled: look.beautyEnabled,
		camAvatarEnabled: look.avatarEnabled,
		camAvatarPackId: look.avatarPackId || "procedural",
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

	if (has("camBeautyEnabled")) out.webcamBeauty = { enabled: patch.camBeautyEnabled === true };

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

/** The `legacyEditor` slice a freshly imported take starts from. */
export function editorLegacyCameraSeed(prefs: RecordingCameraLookSource): Record<string, unknown> {
	const look = cameraLookFromRecordingPrefs(prefs);
	return {
		webcamMaskShape: look.maskShape,
		webcamRoundness: look.roundness,
		webcamBackgroundMode: look.backgroundMode,
		webcamBlurIntensity: look.blurIntensity,
		...(look.wallpaper ? { webcamWallpaper: look.wallpaper } : {}),
		webcamBeauty: { enabled: look.beautyEnabled },
		webcamAvatar: {
			enabled: look.avatarEnabled,
			size: look.avatarSize,
			packId: look.avatarPackId,
		},
	};
}
