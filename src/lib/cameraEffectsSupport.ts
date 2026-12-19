import type { CameraEffectsSupport } from "@/native/contracts";

/** Legacy capability answer for when the native probe cannot answer (no addon/bridge, or an
 *  addon older than `probeCameraEffects`). Before RM-005 only the macOS compositor rendered
 *  beauty/avatar and supplied face tracking, so this preserves the pre-probe recording choice. */
export function legacyCameraEffectsSupport(platform: string | undefined): CameraEffectsSupport {
	const mac = platform === "darwin";
	return { beauty: mac, avatar: mac, faceTracking: mac };
}

/** Whether a take can record the raw camera plus a look snapshot for the native compositor to
 *  replay later. That needs the full look: native beauty, the virtual avatar renderer, and face
 *  tracking for their per-frame data. An answering probe is authoritative; an unanswered one
 *  (`null`) falls back to the legacy platform answer. */
export function supportsNativeCameraLook(
	support: CameraEffectsSupport | null,
	platform: string | undefined,
): boolean {
	const resolved = support ?? legacyCameraEffectsSupport(platform);
	return resolved.beauty && resolved.avatar && resolved.faceTracking;
}
