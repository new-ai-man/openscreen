import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
	createVideoEffectsBridge,
	type VideoEffectsAddon,
	videoEffectsAddonCandidates,
} from "./videoEffects";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("videoEffects bridge", () => {
	it("is a no-op outside macOS and never loads the addon", () => {
		const loadAddon = vi.fn();
		const bridge = createVideoEffectsBridge({ platform: "win32", loadAddon });

		expect(bridge.show()).toEqual({ shown: false, supported: false, reason: "not-macos" });
		expect(bridge.getState()).toBeNull();
		expect(loadAddon).not.toHaveBeenCalled();
	});

	it("reports a missing native addon without throwing", () => {
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => null });

		expect(bridge.show()).toEqual({ shown: false, supported: false, reason: "addon-missing" });
		expect(bridge.getState()).toBeNull();
	});

	it("presents the system UI and forwards the read-only state", () => {
		const state = {
			centerStageEnabled: true,
			portraitEffectEnabled: false,
			studioLightEnabled: false,
			backgroundReplacementEnabled: false,
			edgeLightEnabled: false,
			reactionEffectsEnabled: true,
			reactionEffectGesturesEnabled: true,
		};
		const addon: VideoEffectsAddon = {
			showVideoEffectsUI: vi.fn(() => true),
			getVideoEffectsState: vi.fn(() => state),
		};
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => addon });

		expect(bridge.show()).toEqual({ shown: true, supported: true });
		expect(addon.showVideoEffectsUI).toHaveBeenCalledTimes(1);
		expect(bridge.getState()).toEqual(state);
		expect(addon.getVideoEffectsState).toHaveBeenCalledTimes(1);
	});

	it("turns an unavailable system API into a failed result", () => {
		const addon: VideoEffectsAddon = {
			showVideoEffectsUI: () => false,
			getVideoEffectsState: () => null,
		};
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => addon });

		expect(bridge.show()).toEqual({
			shown: false,
			supported: true,
			reason: "system-unavailable",
		});
	});

	it("catches addon exceptions instead of crashing the main process", () => {
		const addon: VideoEffectsAddon = {
			showVideoEffectsUI: () => {
				throw new Error("boom");
			},
			getVideoEffectsState: () => {
				throw new Error("boom");
			},
		};
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => addon });

		expect(bridge.show()).toEqual({
			shown: false,
			supported: true,
			reason: "system-unavailable",
		});
		expect(bridge.getState()).toBeNull();
	});

	it("looks for the native addon under electron/native/bin/<platform>-<arch>", () => {
		const archTag = process.arch === "arm64" ? "arm64" : "x64";
		const candidates = videoEffectsAddonCandidates("darwin", ["/app/resources"]);

		expect(candidates[0]).toBe(
			join("/app/resources", "electron/native/bin", `darwin-${archTag}`, "video_effects.node"),
		);
		expect(videoEffectsAddonCandidates("linux", ["/app/resources"])).toEqual([]);
	});

	it("wires the preload bridge and main-process IPC channel for the UI button", () => {
		const preload = readFileSync(join(repoRoot, "electron/preload.ts"), "utf8");
		const handlers = readFileSync(join(repoRoot, "electron/ipc/handlers.ts"), "utf8");

		expect(preload).toContain('ipcRenderer.invoke("system-video-effects:show")');
		expect(preload).toContain("showSystemVideoEffects:");
		expect(handlers).toContain('ipcMain.handle("system-video-effects:show"');
		expect(handlers).toContain("videoEffectsBridge.show()");
	});
});
