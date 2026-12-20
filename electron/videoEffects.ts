import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface VideoEffectsDefaults {
	centerStageEnabled: boolean;
	portraitEffectEnabled: boolean;
	voiceIsolationEnabled: boolean;
}

export interface VideoEffectsApplyResult {
	supported: boolean;
	centerStageApplied?: boolean;
	portraitApplied?: boolean;
	voiceIsolationApplied?: boolean;
}

export interface VideoEffectsAddon {
	/** Applies OpenScreen's per-bundle defaults (Center Stage, Portrait, Voice Isolation). */
	applyVideoEffectsState?(
		defaults: VideoEffectsDefaults,
	): Omit<VideoEffectsApplyResult, "supported">;
}
export interface VideoEffectsBridgeDeps {
	platform?: NodeJS.Platform;
	/** Returns the loaded addon, or null when it cannot be loaded. */
	loadAddon?: () => VideoEffectsAddon | null;
}
export interface VideoEffectsBridge {
	apply(defaults: Partial<VideoEffectsDefaults>): VideoEffectsApplyResult;
}
const require = createRequire(import.meta.url);

function defaultBases(): string[] {
	const bases: string[] = [];
	const push = (dir: string | undefined) => {
		if (!dir) return;
		const resolved = resolve(dir);
		if (!bases.includes(resolved)) bases.push(resolved);
	};

	// Packaged app: electron-builder copies electron/native/bin into Resources.
	if (process.resourcesPath) push(process.resourcesPath);
	if (process.env.APP_ROOT) push(process.env.APP_ROOT);
	push(process.cwd());

	// Walk up from this module (dist-electron/main.js in dev) to find the repo
	// root that owns electron/native/bin.
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 6; i += 1) {
		if (existsSync(join(dir, "electron", "native"))) {
			push(dir);
			break;
		}
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return bases;
}

/** Paths to try for the native addon, in priority order. Exported for tests. */
export function videoEffectsAddonCandidates(
	platform: NodeJS.Platform = process.platform,
	bases: string[] = defaultBases(),
): string[] {
	if (platform !== "darwin") return [];
	const tag = process.arch === "arm64" ? "arm64" : "x64";
	const names = [`darwin-${tag}/video_effects.node`, "video_effects.node"];
	const candidates: string[] = [];
	for (const base of bases) {
		for (const name of names) {
			const candidate = join(base, "electron", "native", "bin", name);
			if (!candidates.includes(candidate)) candidates.push(candidate);
		}
	}
	return candidates;
}

let cachedAddon: VideoEffectsAddon | null | undefined;
let loadErrorLogged = false;

function defaultLoadAddon(): VideoEffectsAddon | null {
	if (cachedAddon !== undefined) return cachedAddon;
	cachedAddon = null;
	if (process.platform !== "darwin") return cachedAddon;

	const candidates = videoEffectsAddonCandidates();
	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue;
		try {
			cachedAddon = require(candidate) as VideoEffectsAddon;
			break;
		} catch (error) {
			if (!loadErrorLogged) {
				loadErrorLogged = true;
				console.warn(`[video-effects] failed to load ${candidate}:`, error);
			}
		}
	}
	return cachedAddon;
}

export function createVideoEffectsBridge(deps: VideoEffectsBridgeDeps = {}): VideoEffectsBridge {
	const platform = deps.platform ?? process.platform;
	const loadAddon = deps.loadAddon ?? defaultLoadAddon;

	let addonLoaded = false;
	let addon: VideoEffectsAddon | null = null;
	const getAddon = () => {
		if (!addonLoaded) {
			addonLoaded = true;
			addon = platform === "darwin" ? loadAddon() : null;
		}
		return addon;
	};

	return {
		apply(defaults) {
			if (platform !== "darwin") return { supported: false };
			const bridge = getAddon();
			if (!bridge?.applyVideoEffectsState) return { supported: false };
			try {
				return {
					supported: true,
					...(bridge.applyVideoEffectsState({
						centerStageEnabled: defaults.centerStageEnabled === true,
						portraitEffectEnabled: defaults.portraitEffectEnabled === true,
						voiceIsolationEnabled: defaults.voiceIsolationEnabled === true,
					}) ?? {}),
				};
			} catch (error) {
				console.warn("[video-effects] applyVideoEffectsState threw:", error);
				return { supported: true };
			}
		},
	};
}

export const videoEffectsBridge = createVideoEffectsBridge();

/** Exposed for tests so the module-level cache can be reset if needed. */
export function resetVideoEffectsAddonCacheForTests(): void {
	cachedAddon = undefined;
	loadErrorLogged = false;
}
