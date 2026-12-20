import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	createVideoEffectsBridge,
	type VideoEffectsAddon,
	videoEffectsAddonCandidates,
} from "./videoEffects";

describe("videoEffects bridge", () => {
	it("is a no-op outside macOS and never loads the addon", () => {
		const loadAddon = vi.fn();
		const bridge = createVideoEffectsBridge({ platform: "win32", loadAddon });
		expect(
			bridge.apply({
				centerStageEnabled: true,
				portraitEffectEnabled: true,
				voiceIsolationEnabled: true,
			}),
		).toEqual({ supported: false });
		expect(loadAddon).not.toHaveBeenCalled();
	});
	it("reports a missing native addon without throwing", () => {
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => null });
		expect(bridge.apply({ centerStageEnabled: true })).toEqual({ supported: false });
	});
	it("forwards the per-bundle defaults to the addon", () => {
		const applyVideoEffectsState = vi.fn(() => ({
			centerStageApplied: true,
			portraitApplied: false,
			voiceIsolationApplied: true,
		}));
		const addon: VideoEffectsAddon = { applyVideoEffectsState };
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => addon });
		expect(
			bridge.apply({
				centerStageEnabled: true,
				portraitEffectEnabled: false,
				voiceIsolationEnabled: true,
			}),
		).toEqual({
			supported: true,
			centerStageApplied: true,
			portraitApplied: false,
			voiceIsolationApplied: true,
		});
		expect(applyVideoEffectsState).toHaveBeenCalledWith({
			centerStageEnabled: true,
			portraitEffectEnabled: false,
			voiceIsolationEnabled: true,
		});
	});
	it("catches addon exceptions instead of crashing the main process", () => {
		const addon: VideoEffectsAddon = {
			applyVideoEffectsState: () => {
				throw new Error("boom");
			},
		};
		const bridge = createVideoEffectsBridge({ platform: "darwin", loadAddon: () => addon });
		expect(bridge.apply({ centerStageEnabled: true })).toEqual({ supported: true });
	});
	it("looks for the native addon under electron/native/bin/<platform>-<arch>", () => {
		const archTag = process.arch === "arm64" ? "arm64" : "x64";
		const candidates = videoEffectsAddonCandidates("darwin", ["/app/resources"]);
		expect(candidates[0]).toBe(
			join("/app/resources", "electron/native/bin", `darwin-${archTag}`, "video_effects.node"),
		);
		expect(videoEffectsAddonCandidates("linux", ["/app/resources"])).toEqual([]);
	});
});
