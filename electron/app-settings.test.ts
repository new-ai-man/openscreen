import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_AVATAR_PACK } from "../src/lib/avatarPacks";
import { AppSettingsStore, DEFAULT_RECORDING_PREFERENCES } from "./app-settings";

const dirs: string[] = [];
const temp = () => {
	const dir = mkdtempSync(path.join(os.tmpdir(), "openscreen-app-settings-"));
	dirs.push(dir);
	return dir;
};
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("app settings store", () => {
	it("uses defaults for absent fields and preserves unknown keys", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		writeFileSync(file, JSON.stringify({ future: { keep: true } }));
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toEqual(DEFAULT_RECORDING_PREFERENCES);
		store.setRecordingPreferences({ micEnabled: true, camDeviceName: "Camera A" });
		expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
			future: { keep: true },
			micEnabled: true,
			camDeviceName: "Camera A",
		});
	});

	it("uses validated defaults for absent, corrupt, and invalid fields", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toEqual(DEFAULT_RECORDING_PREFERENCES);
		for (const raw of ["{broken", "[]", JSON.stringify({ micEnabled: "yes" })]) {
			writeFileSync(file, raw);
			expect(store.getSnapshot().recording.micEnabled).toBe(false);
		}
	});

	// getopenscreen/openscreen#723 — the auto-zoom choice has to survive a restart, and a
	// file written before the preference existed must read as on rather than as off.
	it("persists the auto-zoom choice and reads a missing key as on", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording.autoZoomEnabled).toBe(true);
		expect(
			store.setRecordingPreferences({ autoZoomEnabled: false }).recording.autoZoomEnabled,
		).toBe(false);
		expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ autoZoomEnabled: false });
		expect(new AppSettingsStore(dir).getSnapshot().recording.autoZoomEnabled).toBe(false);

		writeFileSync(file, JSON.stringify({ micEnabled: true }), "utf8");
		expect(store.getSnapshot().recording.autoZoomEnabled).toBe(true);
		writeFileSync(file, JSON.stringify({ autoZoomEnabled: "false" }), "utf8");
		expect(store.getSnapshot().recording.autoZoomEnabled).toBe(true);
		expect(() => store.setRecordingPreferences({ autoZoomEnabled: "no" as never })).toThrow(
			TypeError,
		);
	});

	it("persists the recording avatar choice and validates its bounds", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toMatchObject({
			camAvatarEnabled: false,
			camAvatarPackId: DEFAULT_AVATAR_PACK,
			camAvatarSize: 1,
		});
		store.setRecordingPreferences({
			camAvatarEnabled: true,
			camAvatarPackId: "/Users/me/avatar.glb",
			camAvatarSize: 1.4,
		});
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			camAvatarEnabled: true,
			camAvatarPackId: "/Users/me/avatar.glb",
			camAvatarSize: 1.4,
		});
		expect(() => store.setRecordingPreferences({ camAvatarSize: 3 })).toThrow(TypeError);
		expect(() => store.setRecordingPreferences({ camAvatarPackId: "" })).toThrow(TypeError);
		expect(() => store.setRecordingPreferences({ camAvatarEnabled: "yes" as never })).toThrow(
			TypeError,
		);
	});

	it("persists the five beauty amounts and validates their bounds", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toMatchObject({
			camBeautySmooth: 0.2,
			camBeautyBrighten: 0,
			camBeautyTone: 0,
			camBeautySlim: 0,
			camBeautyClarity: 0.1,
		});
		store.setRecordingPreferences({ camBeautySmooth: 0.7, camBeautySlim: 0.4 });
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			camBeautySmooth: 0.7,
			camBeautySlim: 0.4,
		});
		expect(() => store.setRecordingPreferences({ camBeautySmooth: 2 })).toThrow(TypeError);
		expect(() => store.setRecordingPreferences({ camBeautyClarity: "x" as never })).toThrow(
			TypeError,
		);
	});

	it("migrates an untouched legacy beauty preset and keeps customised values", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		const legacy = {
			camBeautySmooth: 0.6,
			camBeautyBrighten: 0.5,
			camBeautyTone: 0.05,
			camBeautySlim: 0.2,
			camBeautyClarity: 0.5,
		};
		writeFileSync(file, JSON.stringify({ ...legacy, micEnabled: true }));
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toMatchObject({
			camBeautySmooth: 0.2,
			camBeautyBrighten: 0,
			camBeautyTone: 0,
			camBeautySlim: 0,
			camBeautyClarity: 0.1,
			micEnabled: true,
		});
		store.setRecordingPreferences({ camDeviceName: "Camera A" });
		expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
			camBeautySmooth: 0.2,
			camBeautyBrighten: 0,
			camBeautySlim: 0,
			camBeautyClarity: 0.1,
			cameraBeautyDefaultsVersion: 3,
		});

		writeFileSync(file, JSON.stringify({ ...legacy, camBeautySmooth: 0.8 }));
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			camBeautySmooth: 0.8,
			camBeautyBrighten: 0.5,
			camBeautySlim: 0.2,
		});
	});

	it("migrates legacy camera effects once with Center Stage on and keeps later toggles", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		writeFileSync(
			file,
			JSON.stringify({
				camBeautyEnabled: true,
				camCenterStageEnabled: false,
				camPortraitEnabled: true,
				camBeautySmooth: 0.35,
				camBeautyBrighten: 0.2,
				camBeautyTone: 0.05,
				camBeautySlim: 0.3,
				camBeautyClarity: 1,
				cameraBeautyDefaultsVersion: 2,
			}),
		);
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().recording).toMatchObject({
			camBeautyEnabled: false,
			camCenterStageEnabled: true,
			camPortraitEnabled: false,
			camBeautySmooth: 0.2,
			camBeautyBrighten: 0,
			camBeautyTone: 0,
			camBeautySlim: 0,
			camBeautyClarity: 0.1,
		});
		store.setRecordingPreferences({
			camCenterStageEnabled: false,
			camPortraitEnabled: true,
			camBeautyEnabled: true,
		});
		expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
			cameraBeautyDefaultsVersion: 3,
			cameraDefaultsVersion: 2,
		});
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			camCenterStageEnabled: false,
			camPortraitEnabled: true,
			camBeautyEnabled: true,
		});
	});

	it("stores the last source beside the recording preferences", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		const source = {
			platform: "win32",
			kind: "screen",
			id: "screen:1",
			name: "Display",
			displayId: "1",
		} as const;
		store.setRecordingPreferences({ micEnabled: true, micDeviceId: "mic" });
		expect(store.setLastSource(source).lastSource).toEqual(source);
		expect(
			JSON.parse(readFileSync(path.join(dir, "recording-settings.json"), "utf8")),
		).toMatchObject({ micEnabled: true, micDeviceId: "mic", lastSource: source });
		expect(store.setLastSource(null).lastSource).toBeNull();
		expect(store.getSnapshot().recording).toMatchObject({ micEnabled: true, micDeviceId: "mic" });
	});

	it("rejects invalid or failed writes without changing the published durable value", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		store.setRecordingPreferences({ micEnabled: true });
		expect(() => store.setRecordingPreferences({ micEnabled: "yes" as never })).toThrow(TypeError);
		expect(() => store.setRecordingPreferences({ hideDesktopIcons: 1 as never })).toThrow(
			TypeError,
		);
		expect(store.getSnapshot().recording.micEnabled).toBe(true);
		const missing = new AppSettingsStore(path.join(dir, "missing"));
		expect(() => missing.setRecordingPreferences({ micEnabled: true })).toThrow();
		expect(missing.getSnapshot().recording.micEnabled).toBe(false);
	});

	it("counts exports until the user answers, then stops counting for good", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		expect(store.getSnapshot().starPrompt).toEqual({ successfulExports: 0, dismissed: false });
		expect(store.recordSuccessfulExport().successfulExports).toBe(1);
		expect(store.recordSuccessfulExport().successfulExports).toBe(2);
		store.dismissStarPrompt();
		// Past the answer the number cannot change any decision, so it stops moving rather than
		// quietly becoming a lifetime usage count.
		expect(store.recordSuccessfulExport()).toEqual({ successfulExports: 2, dismissed: true });
		expect(store.getSnapshot().starPrompt).toEqual({ successfulExports: 2, dismissed: true });
	});

	it("survives a settings file that lies about the prompt state", () => {
		const dir = temp();
		const file = path.join(dir, "recording-settings.json");
		// A hand-edited or truncated file must never turn into "ask on every export".
		for (const bad of ['{"starPrompt":{"successfulExports":-4}}', '{"starPrompt":"nope"}']) {
			writeFileSync(file, bad, "utf8");
			expect(new AppSettingsStore(dir).getSnapshot().starPrompt).toEqual({
				successfulExports: 0,
				dismissed: false,
			});
		}
	});

	it("keeps the recording preferences untouched when the prompt state changes", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);
		store.setRecordingPreferences({ micEnabled: true, micDeviceId: "mic" });
		store.recordSuccessfulExport();
		store.dismissStarPrompt();
		expect(store.getSnapshot().recording).toMatchObject({ micEnabled: true, micDeviceId: "mic" });
	});

	it("stores a camera quality and rejects one it cannot capture at", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.setRecordingPreferences({ camQuality: "1080p" }).recording.camQuality).toBe(
			"1080p",
		);
		expect(() => store.setRecordingPreferences({ camQuality: "4320p" as never })).toThrow(
			TypeError,
		);
		expect(store.getSnapshot().recording.camQuality).toBe("1080p");
	});

	it("leaves the camera quality alone when a patch does not mention it", () => {
		// Every other window writes narrow patches; a camera toggle from the HUD
		// must not quietly reset the resolution the user picked.
		const dir = temp();
		const store = new AppSettingsStore(dir);
		store.setRecordingPreferences({ camQuality: "1440p" });

		store.setRecordingPreferences({ camEnabled: true });

		expect(store.getSnapshot().recording.camQuality).toBe("1440p");
	});

	it("reads a settings file written before the camera had a quality", () => {
		const dir = temp();
		writeFileSync(
			path.join(dir, "recording-settings.json"),
			JSON.stringify({ micEnabled: true }),
			"utf8",
		);

		expect(new AppSettingsStore(dir).getSnapshot().recording.camQuality).toBe("2160p");
	});

	it("keeps auto-start off by default and persists an explicit opt-in", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.getSnapshot().recording.autoStartRecording).toBe(false);
		expect(
			store.setRecordingPreferences({ autoStartRecording: true }).recording.autoStartRecording,
		).toBe(true);
		expect(new AppSettingsStore(dir).getSnapshot().recording.autoStartRecording).toBe(true);
		expect(() => store.setRecordingPreferences({ autoStartRecording: "yes" as never })).toThrow(
			TypeError,
		);
	});

	it("defaults the start countdown to 3 seconds and persists a valid change", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.getSnapshot().recording.countdownSeconds).toBe(3);
		expect(store.setRecordingPreferences({ countdownSeconds: 5 }).recording.countdownSeconds).toBe(
			5,
		);
		expect(new AppSettingsStore(dir).getSnapshot().recording.countdownSeconds).toBe(5);
		store.setRecordingPreferences({ countdownSeconds: 0 });
		expect(new AppSettingsStore(dir).getSnapshot().recording.countdownSeconds).toBe(0);
		for (const invalid of [-1, 11, 2.5, "3"]) {
			expect(() => store.setRecordingPreferences({ countdownSeconds: invalid as never })).toThrow(
				TypeError,
			);
		}
	});

	it("defaults the countdown sound on with a moderate volume and persists valid changes", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.getSnapshot().recording).toMatchObject({
			countdownSoundEnabled: true,
			countdownSoundVolume: 0.65,
		});
		store.setRecordingPreferences({ countdownSoundEnabled: false, countdownSoundVolume: 0.4 });
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			countdownSoundEnabled: false,
			countdownSoundVolume: 0.4,
		});
		expect(() => store.setRecordingPreferences({ countdownSoundEnabled: "no" as never })).toThrow(
			TypeError,
		);
		for (const invalid of [-0.1, 1.1, Number.NaN, "0.5"]) {
			expect(() =>
				store.setRecordingPreferences({ countdownSoundVolume: invalid as never }),
			).toThrow(TypeError);
		}
	});

	it("defaults HUD auto-collapse on with a 3 second delay and validates changes", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.getSnapshot().recording).toMatchObject({
			hudAutoCollapse: true,
			hudAutoCollapseDelaySec: 3,
			hudCollapsedSide: "right",
		});
		store.setRecordingPreferences({
			hudAutoCollapse: false,
			hudAutoCollapseDelaySec: 8,
			hudCollapsedSide: "left",
		});
		expect(new AppSettingsStore(dir).getSnapshot().recording).toMatchObject({
			hudAutoCollapse: false,
			hudAutoCollapseDelaySec: 8,
			hudCollapsedSide: "left",
		});
		for (const invalid of [0, 11, 2.5, "3"]) {
			expect(() =>
				store.setRecordingPreferences({ hudAutoCollapseDelaySec: invalid as never }),
			).toThrow(TypeError);
		}
		expect(() => store.setRecordingPreferences({ hudCollapsedSide: "top" as never })).toThrow(
			TypeError,
		);
	});

	it("stores the camera shape and corner roundness", () => {
		const dir = temp();
		const store = new AppSettingsStore(dir);

		expect(store.getSnapshot().recording).toMatchObject({
			camShape: "square",
			camRoundness: 0.7,
		});
		store.setRecordingPreferences({ camShape: "circle", camRoundness: 0.35 });
		expect(store.getSnapshot().recording).toMatchObject({
			camShape: "circle",
			camRoundness: 0.35,
		});
		expect(() => store.setRecordingPreferences({ camRoundness: 1.5 })).toThrow(TypeError);
	});
});
