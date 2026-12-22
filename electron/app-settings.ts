import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
	DEFAULT_WEBCAM_QUALITY,
	WEBCAM_QUALITY_IDS,
	type WebcamQualityId,
	webcamQualityFrom,
} from "../src/hooks/webcamCaptureTarget";
import { DEFAULT_AVATAR_PACK, normalizeAvatarPackId } from "../src/lib/avatarPacks";
import { DEFAULT_WEBCAM_BEAUTY } from "../src/lib/projectDefaults";
import type { CursorCaptureMode } from "../src/lib/recordingSession";
import { renameSyncWithFallback } from "./atomic-rename";

export type RecordingCameraShape = "square" | "circle";
export type RecordingCameraBackground = "none" | "blur" | "custom";

export interface RecordingPreferences {
	micEnabled: boolean;
	micDeviceId: string | null;
	micDeviceName: string | null;
	camEnabled: boolean;
	camDeviceId: string | null;
	camDeviceName: string | null;
	/** Capture resolution for the camera. See WEBCAM_QUALITY_PRESETS. */
	camQuality: WebcamQualityId;
	/** Built-in camera beauty for the live self-view. Defaults on for new and old settings. */
	camBeautyEnabled: boolean;
	/** Beauty pass amounts (0..1), the same five the editor exposes. */
	camBeautySmooth: number;
	camBeautyBrighten: number;
	camBeautyTone: number;
	camBeautySlim: number;
	camBeautyClarity: number;
	/** Camera pip shape in recordings: square crop or fully round. */
	camShape: RecordingCameraShape;
	/** Corner rounding for the square camera pip, 0 square to 1 fully round. */
	camRoundness: number;
	/** Mirrors the camera horizontally, in preview and in the saved project. */
	camMirrored: boolean;
	/** In-app camera background (non-destructive: seeds the new project's editor look). */
	camBackgroundMode: RecordingCameraBackground;
	/** Blur strength for `camBackgroundMode: "blur"`, 0 sharp to 1 strongest. */
	camBackgroundBlur: number;
	/** Background paint (color, gradient, or `/wallpapers/...` path) for `"custom"`. */
	camBackgroundWallpaper: string | null;
	/** Virtual avatar replacing the camera person (non-destructive: seeds the project look). */
	camAvatarEnabled: boolean;
	/** Avatar pack id: `"procedural"` or an absolute GLB path. */
	camAvatarPackId: string;
	/** Avatar scale inside the camera frame, 0.6–1.8. */
	camAvatarSize: number;
	/** Experimental feature switch for the virtual avatar; off by default. */
	experimentalVirtualAvatarEnabled: boolean;
	/** macOS system video effects applied as defaults by OpenScreen. */
	camCenterStageEnabled: boolean;
	camPortraitEnabled: boolean;
	/** macOS microphone mode: Voice Isolation by default. */
	micVoiceIsolation: boolean;
	systemAudioEnabled: boolean;
	cursorCaptureMode: CursorCaptureMode;
	/** Display captures on macOS and Windows. Opt-in: on Windows the icons also leave the real desktop while recording. */
	hideDesktopIcons: boolean;
	/**
	 * Whether the editor decorates a fresh take with automatic zooms when it imports it.
	 *
	 * Absent from a settings file written before this preference existed, which is why
	 * `parseRecording` reads a missing key as the default rather than as "off": the
	 * behaviour it gates has been on for every such installation.
	 */
	autoZoomEnabled: boolean;
	/**
	 * Whether clicking Start on the launch/record stage opens the HUD and starts the take
	 * (after `countdownSeconds`) instead of only opening the HUD to wait for a manual click.
	 */
	autoStartRecording: boolean;
	/** Seconds to count down after starting a recording before capture begins. 0 starts immediately. */
	countdownSeconds: number;
	/** Whether the start countdown plays soft synthesized cue tones. Defaults on. */
	countdownSoundEnabled: boolean;
	/** Loudness of the countdown cues, 0 silent to 1 loudest. */
	countdownSoundVolume: number;
	/** Shrink the HUD recording bar into an edge ball after the pointer leaves. */
	hudAutoCollapse?: boolean;
	/** Seconds the pointer must stay away before the HUD collapses. */
	hudAutoCollapseDelaySec?: number;
	/** Screen edge the collapsed recording ball is parked on. */
	hudCollapsedSide?: "left" | "right";
}

export const DEFAULT_RECORDING_PREFERENCES: RecordingPreferences = {
	micEnabled: false,
	micDeviceId: null,
	micDeviceName: null,
	camEnabled: false,
	camDeviceId: null,
	camDeviceName: null,
	camQuality: DEFAULT_WEBCAM_QUALITY,
	camBeautyEnabled: false,
	camBeautySmooth: DEFAULT_WEBCAM_BEAUTY.smooth,
	camBeautyBrighten: DEFAULT_WEBCAM_BEAUTY.brighten,
	camBeautyTone: DEFAULT_WEBCAM_BEAUTY.tone,
	camBeautySlim: DEFAULT_WEBCAM_BEAUTY.slim,
	camBeautyClarity: DEFAULT_WEBCAM_BEAUTY.clarity,
	camShape: "square",
	camRoundness: 0.7,
	camMirrored: true,
	camBackgroundMode: "none",
	camBackgroundBlur: 0.5,
	camBackgroundWallpaper: null,
	camAvatarEnabled: false,
	camAvatarPackId: DEFAULT_AVATAR_PACK,
	camAvatarSize: 1,
	experimentalVirtualAvatarEnabled: false,
	camCenterStageEnabled: true,
	camPortraitEnabled: false,
	micVoiceIsolation: true,
	systemAudioEnabled: false,
	cursorCaptureMode: "editable-overlay",
	hideDesktopIcons: false,
	autoZoomEnabled: true,
	autoStartRecording: false,
	countdownSeconds: 3,
	countdownSoundEnabled: true,
	countdownSoundVolume: 0.65,
	hudAutoCollapse: true,
	hudAutoCollapseDelaySec: 3,
	hudCollapsedSide: "right",
};

export interface RecordingSourceDescriptor {
	platform: NodeJS.Platform;
	kind: "screen" | "window";
	id: string;
	name: string;
	displayId: string | null;
}

/** How far the one-time "star the repo" ask has got on this installation. Local only: nothing
 *  here is reported anywhere, it exists so the ask can happen once and then never again. */
export interface StarPromptPreferences {
	successfulExports: number;
	dismissed: boolean;
}

export const DEFAULT_STAR_PROMPT: StarPromptPreferences = {
	successfulExports: 0,
	dismissed: false,
};

export interface AppSettingsSnapshot {
	recording: RecordingPreferences;
	lastSource: RecordingSourceDescriptor | null;
	starPrompt: StarPromptPreferences;
}

type RawSettings = Record<string, unknown>;

/** Bumped when the shipped beauty preset changes so untouched installs follow the new one. */
const BEAUTY_DEFAULTS_VERSION = 3;

const LEGACY_BEAUTY_KEYS = [
	["camBeautySmooth", "smooth"],
	["camBeautyBrighten", "brighten"],
	["camBeautyTone", "tone"],
	["camBeautySlim", "slim"],
	["camBeautyClarity", "clarity"],
] as const;

/** Shipped beauty presets from older builds. Color-shifting defaults must not linger. */
const LEGACY_BEAUTY_PRESETS = [
	{ smooth: 0.6, brighten: 0.5, tone: 0.05, slim: 0.2, clarity: 0.5 },
	{ smooth: 0.35, brighten: 0.2, tone: 0.05, slim: 0, clarity: 0 },
] as const;

/**
 * Moves an install still on an old shipped beauty preset onto the neutral default. Values the
 * user actually customised are left alone; only an exact match of all five old defaults is
 * treated as "never touched". Runs on read and is persisted on the next write.
 */
function migrateBeautyDefaults(raw: RawSettings): RawSettings {
	if (raw.cameraBeautyDefaultsVersion === BEAUTY_DEFAULTS_VERSION) return raw;
	const untouched = LEGACY_BEAUTY_PRESETS.some((preset) =>
		LEGACY_BEAUTY_KEYS.every(([preference, key]) => raw[preference] === preset[key]),
	);
	// Version 2 shipped brightening/tone/slim/clarity on by choice and many installs
	// tuned them from there; move that whole generation to the neutral defaults once.
	const fromPreviousDefaults = raw.cameraBeautyDefaultsVersion === 2;
	if (!untouched && !fromPreviousDefaults) {
		return { ...raw, cameraBeautyDefaultsVersion: BEAUTY_DEFAULTS_VERSION };
	}
	const migrated: RawSettings = {
		...raw,
		cameraBeautyDefaultsVersion: BEAUTY_DEFAULTS_VERSION,
	};
	for (const [preference] of LEGACY_BEAUTY_KEYS) {
		migrated[preference] = DEFAULT_RECORDING_PREFERENCES[preference];
	}
	return migrated;
}

/** Bumped when the shipped camera system-effect defaults change. */
const CAMERA_DEFAULTS_VERSION = 2;

/**
 * Older builds shipped Center Stage, Portrait and live beauty switched on. Version 1 moved
 * everything off; version 2 ships Center Stage (portrait centering) on by default while
 * keeping Portrait, beauty, background replacement and avatar off. Existing installs move
 * to that default once; later toggles are stored beside the version and kept.
 */
function migrateCameraDefaults(raw: RawSettings): RawSettings {
	if (raw.cameraDefaultsVersion === CAMERA_DEFAULTS_VERSION) return raw;
	const base =
		raw.cameraDefaultsVersion === 1
			? { ...raw }
			: {
					...raw,
					camPortraitEnabled: false,
					camBeautyEnabled: false,
					camBackgroundMode: "none",
					camAvatarEnabled: false,
				};
	return {
		...base,
		cameraDefaultsVersion: CAMERA_DEFAULTS_VERSION,
		camCenterStageEnabled: true,
	};
}

function migrateRecordingDefaults(raw: RawSettings): RawSettings {
	return migrateCameraDefaults(migrateBeautyDefaults(raw));
}

function readRaw(userData: string): RawSettings {
	try {
		const value: unknown = JSON.parse(
			readFileSync(path.join(userData, "recording-settings.json"), "utf8"),
		);
		return value !== null && typeof value === "object" && !Array.isArray(value)
			? (value as RawSettings)
			: {};
	} catch {
		return {};
	}
}

function atomicWrite(userData: string, value: RawSettings): void {
	const destination = path.join(userData, "recording-settings.json");
	const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
		renameSyncWithFallback(temporary, destination);
	} finally {
		rmSync(temporary, { force: true });
	}
}

const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const nullableString = (value: unknown, fallback: string | null) =>
	value === null || typeof value === "string" ? value : fallback;
const cameraShape = (value: unknown): RecordingCameraShape =>
	value === "circle" || value === "square" ? value : DEFAULT_RECORDING_PREFERENCES.camShape;
const cameraBackgroundMode = (value: unknown): RecordingCameraBackground =>
	value === "blur" || value === "custom" ? value : DEFAULT_RECORDING_PREFERENCES.camBackgroundMode;
const roundnessFraction = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
const avatarSize = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(1.8, Math.max(0.6, value))
		: DEFAULT_RECORDING_PREFERENCES.camAvatarSize;
const countdownSeconds = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(10, Math.max(0, Math.round(value)))
		: DEFAULT_RECORDING_PREFERENCES.countdownSeconds;
const countdownSoundVolume = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(1, Math.max(0, value))
		: DEFAULT_RECORDING_PREFERENCES.countdownSoundVolume;
const hudCollapseDelay = (value: unknown): number =>
	typeof value === "number" && Number.isFinite(value)
		? Math.min(10, Math.max(1, Math.round(value)))
		: (DEFAULT_RECORDING_PREFERENCES.hudAutoCollapseDelaySec ?? 3);
const hudCollapsedSide = (value: unknown): "left" | "right" =>
	value === "left" || value === "right"
		? value
		: (DEFAULT_RECORDING_PREFERENCES.hudCollapsedSide ?? "right");

function parseRecording(raw: RawSettings): RecordingPreferences {
	return {
		micEnabled: bool(raw.micEnabled, DEFAULT_RECORDING_PREFERENCES.micEnabled),
		micDeviceId: nullableString(raw.micDeviceId, DEFAULT_RECORDING_PREFERENCES.micDeviceId),
		micDeviceName: nullableString(raw.micDeviceName, DEFAULT_RECORDING_PREFERENCES.micDeviceName),
		camEnabled: bool(raw.camEnabled, DEFAULT_RECORDING_PREFERENCES.camEnabled),
		camDeviceId: nullableString(raw.camDeviceId, DEFAULT_RECORDING_PREFERENCES.camDeviceId),
		camDeviceName: nullableString(raw.camDeviceName, DEFAULT_RECORDING_PREFERENCES.camDeviceName),
		// Unset in every settings file written before the camera had a quality
		// setting, and `webcamQualityFrom` answers those with the default.
		camQuality: webcamQualityFrom(raw.camQuality),
		camBeautyEnabled: bool(raw.camBeautyEnabled, DEFAULT_RECORDING_PREFERENCES.camBeautyEnabled),
		camBeautySmooth: roundnessFraction(
			raw.camBeautySmooth,
			DEFAULT_RECORDING_PREFERENCES.camBeautySmooth,
		),
		camBeautyBrighten: roundnessFraction(
			raw.camBeautyBrighten,
			DEFAULT_RECORDING_PREFERENCES.camBeautyBrighten,
		),
		camBeautyTone: roundnessFraction(
			raw.camBeautyTone,
			DEFAULT_RECORDING_PREFERENCES.camBeautyTone,
		),
		camBeautySlim: roundnessFraction(
			raw.camBeautySlim,
			DEFAULT_RECORDING_PREFERENCES.camBeautySlim,
		),
		camBeautyClarity: roundnessFraction(
			raw.camBeautyClarity,
			DEFAULT_RECORDING_PREFERENCES.camBeautyClarity,
		),
		camShape: cameraShape(raw.camShape),
		camRoundness: roundnessFraction(raw.camRoundness, DEFAULT_RECORDING_PREFERENCES.camRoundness),
		camMirrored: bool(raw.camMirrored, DEFAULT_RECORDING_PREFERENCES.camMirrored),
		camBackgroundMode: cameraBackgroundMode(raw.camBackgroundMode),
		camBackgroundBlur: roundnessFraction(
			raw.camBackgroundBlur,
			DEFAULT_RECORDING_PREFERENCES.camBackgroundBlur,
		),
		camBackgroundWallpaper:
			typeof raw.camBackgroundWallpaper === "string" && raw.camBackgroundWallpaper.trim()
				? raw.camBackgroundWallpaper
				: null,
		camAvatarEnabled: bool(raw.camAvatarEnabled, DEFAULT_RECORDING_PREFERENCES.camAvatarEnabled),
		camAvatarPackId: normalizeAvatarPackId(
			raw.camAvatarPackId,
			DEFAULT_RECORDING_PREFERENCES.camAvatarPackId,
		),
		camAvatarSize: avatarSize(raw.camAvatarSize),
		experimentalVirtualAvatarEnabled: bool(raw.experimentalVirtualAvatarEnabled, false),
		camCenterStageEnabled: bool(
			raw.camCenterStageEnabled,
			DEFAULT_RECORDING_PREFERENCES.camCenterStageEnabled,
		),
		camPortraitEnabled: bool(
			raw.camPortraitEnabled,
			DEFAULT_RECORDING_PREFERENCES.camPortraitEnabled,
		),
		micVoiceIsolation: bool(raw.micVoiceIsolation, DEFAULT_RECORDING_PREFERENCES.micVoiceIsolation),
		systemAudioEnabled: bool(
			raw.systemAudioEnabled,
			DEFAULT_RECORDING_PREFERENCES.systemAudioEnabled,
		),
		cursorCaptureMode:
			raw.cursorCaptureMode === "system" || raw.cursorCaptureMode === "editable-overlay"
				? raw.cursorCaptureMode
				: DEFAULT_RECORDING_PREFERENCES.cursorCaptureMode,
		hideDesktopIcons: bool(raw.hideDesktopIcons, DEFAULT_RECORDING_PREFERENCES.hideDesktopIcons),
		autoZoomEnabled: bool(raw.autoZoomEnabled, DEFAULT_RECORDING_PREFERENCES.autoZoomEnabled),
		autoStartRecording: bool(
			raw.autoStartRecording,
			DEFAULT_RECORDING_PREFERENCES.autoStartRecording,
		),
		countdownSeconds: countdownSeconds(raw.countdownSeconds),
		countdownSoundEnabled: bool(
			raw.countdownSoundEnabled,
			DEFAULT_RECORDING_PREFERENCES.countdownSoundEnabled,
		),
		countdownSoundVolume: countdownSoundVolume(raw.countdownSoundVolume),
		hudAutoCollapse: bool(
			raw.hudAutoCollapse,
			DEFAULT_RECORDING_PREFERENCES.hudAutoCollapse ?? true,
		),
		hudAutoCollapseDelaySec: hudCollapseDelay(raw.hudAutoCollapseDelaySec),
		hudCollapsedSide: hudCollapsedSide(raw.hudCollapsedSide),
	};
}

function parseSource(value: unknown): RecordingSourceDescriptor | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const candidate = value as Record<string, unknown>;
	if (
		(candidate.platform !== "win32" &&
			candidate.platform !== "darwin" &&
			candidate.platform !== "linux") ||
		(candidate.kind !== "screen" && candidate.kind !== "window") ||
		typeof candidate.id !== "string" ||
		candidate.id.length === 0 ||
		typeof candidate.name !== "string" ||
		candidate.name.length === 0 ||
		!(candidate.displayId === null || typeof candidate.displayId === "string")
	) {
		return null;
	}
	return candidate as unknown as RecordingSourceDescriptor;
}

/** A hand-edited or truncated settings file must not make the prompt reappear forever, so a
 *  count that is not a finite, non-negative integer reads as 0 rather than as "keep asking".
 *  `dismissed` is sticky the same way: anything unparseable leaves it false, and the single
 *  offer point in `offersStarPrompt` caps the damage at one ask. */
function parseStarPrompt(value: unknown): StarPromptPreferences {
	if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_STAR_PROMPT;
	const candidate = value as Record<string, unknown>;
	const count = candidate.successfulExports;
	return {
		successfulExports:
			typeof count === "number" && Number.isInteger(count) && count >= 0
				? count
				: DEFAULT_STAR_PROMPT.successfulExports,
		dismissed: bool(candidate.dismissed, DEFAULT_STAR_PROMPT.dismissed),
	};
}

function validateRecordingPatch(patch: Partial<RecordingPreferences>): void {
	const allowed = new Set(Object.keys(DEFAULT_RECORDING_PREFERENCES));
	for (const [key, value] of Object.entries(patch)) {
		if (!allowed.has(key)) throw new TypeError(`unknown recording preference: ${key}`);
		if (value === undefined) continue;
		if (
			(key.endsWith("Enabled") ||
				key === "hideDesktopIcons" ||
				key === "autoStartRecording" ||
				key === "hudAutoCollapse") &&
			typeof value !== "boolean"
		) {
			throw new TypeError(`${key} must be a boolean`);
		}
		if (
			key === "hudAutoCollapseDelaySec" &&
			(typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10)
		) {
			throw new TypeError("hudAutoCollapseDelaySec must be an integer between 1 and 10");
		}
		if (key === "hudCollapsedSide" && value !== "left" && value !== "right") {
			throw new TypeError("hudCollapsedSide is invalid");
		}
		if (
			key === "countdownSeconds" &&
			(typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10)
		) {
			throw new TypeError("countdownSeconds must be an integer between 0 and 10");
		}
		if (
			key === "countdownSoundVolume" &&
			(typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
		) {
			throw new TypeError("countdownSoundVolume must be between 0 and 1");
		}
		if (
			(key.endsWith("DeviceId") || key.endsWith("DeviceName")) &&
			value !== null &&
			typeof value !== "string"
		) {
			throw new TypeError(`${key} must be a string or null`);
		}
		if (key === "cursorCaptureMode" && value !== "system" && value !== "editable-overlay") {
			throw new TypeError("cursorCaptureMode is invalid");
		}
		// Rejected here rather than coerced on read, so a bad write is a visible
		// error at its source instead of a resolution that silently is not the
		// one the caller asked for.
		if (key === "camQuality" && !WEBCAM_QUALITY_IDS.includes(value as WebcamQualityId)) {
			throw new TypeError("camQuality is invalid");
		}
		if (key === "camShape" && value !== "square" && value !== "circle") {
			throw new TypeError("camShape is invalid");
		}
		if (key === "camMirrored" && typeof value !== "boolean") {
			throw new TypeError("camMirrored must be a boolean");
		}
		if (
			(key === "camBeautySmooth" ||
				key === "camBeautyBrighten" ||
				key === "camBeautyTone" ||
				key === "camBeautySlim" ||
				key === "camBeautyClarity") &&
			(typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
		) {
			throw new TypeError(`${key} must be between 0 and 1`);
		}
		if (
			key === "camRoundness" &&
			(typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
		) {
			throw new TypeError("camRoundness must be between 0 and 1");
		}
		if (key === "camBackgroundMode" && value !== "none" && value !== "blur" && value !== "custom") {
			throw new TypeError("camBackgroundMode is invalid");
		}
		if (
			key === "camBackgroundBlur" &&
			(typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
		) {
			throw new TypeError("camBackgroundBlur must be between 0 and 1");
		}
		if (key === "camBackgroundWallpaper" && value !== null && typeof value !== "string") {
			throw new TypeError("camBackgroundWallpaper must be a string or null");
		}
		if (key === "camAvatarPackId" && (typeof value !== "string" || value.length === 0)) {
			throw new TypeError("camAvatarPackId must be a non-empty string");
		}
		if (
			key === "camAvatarSize" &&
			(typeof value !== "number" || !Number.isFinite(value) || value < 0.6 || value > 1.8)
		) {
			throw new TypeError("camAvatarSize must be between 0.6 and 1.8");
		}
	}
}

export class AppSettingsStore {
	constructor(private readonly userData: string) {}

	getSnapshot(): AppSettingsSnapshot {
		const raw = migrateRecordingDefaults(readRaw(this.userData));
		return {
			recording: parseRecording(raw),
			lastSource: parseSource(raw.lastSource),
			starPrompt: parseStarPrompt(raw.starPrompt),
		};
	}

	setRecordingPreferences(patch: Partial<RecordingPreferences>): AppSettingsSnapshot {
		validateRecordingPatch(patch);
		const raw = migrateRecordingDefaults(readRaw(this.userData));
		const current = parseRecording(raw);
		const next = Object.fromEntries(
			Object.entries(patch).filter(([, value]) => value !== undefined),
		) as Partial<RecordingPreferences>;
		atomicWrite(this.userData, { ...raw, ...current, ...next });
		return this.getSnapshot();
	}

	setLastSource(source: RecordingSourceDescriptor | null): AppSettingsSnapshot {
		if (source !== null && !parseSource(source)) throw new TypeError("last source is invalid");
		const raw = readRaw(this.userData);
		atomicWrite(this.userData, { ...raw, lastSource: source });
		return this.getSnapshot();
	}

	/** Counts one finished export. Stops counting once the user has answered: past the single
	 *  offer point the number cannot change any decision, and a counter that keeps climbing for
	 *  the life of the install is a usage statistic nobody asked for. */
	recordSuccessfulExport(): StarPromptPreferences {
		const raw = readRaw(this.userData);
		const current = parseStarPrompt(raw.starPrompt);
		if (current.dismissed) return current;
		const next: StarPromptPreferences = {
			...current,
			successfulExports: current.successfulExports + 1,
		};
		atomicWrite(this.userData, { ...raw, starPrompt: next });
		return next;
	}

	/** Both answers land here — starring and declining are the same thing to this file. */
	dismissStarPrompt(): StarPromptPreferences {
		const raw = readRaw(this.userData);
		const next: StarPromptPreferences = { ...parseStarPrompt(raw.starPrompt), dismissed: true };
		atomicWrite(this.userData, { ...raw, starPrompt: next });
		return next;
	}
}
