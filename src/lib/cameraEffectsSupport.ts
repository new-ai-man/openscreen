import type { CameraEffectsSupport } from "@/native/contracts";

/** Legacy capability answer for when the native probe cannot answer (no addon/bridge, or an
 *  addon older than `probeCameraEffects`). Mirrors the compiled compositor capability table:
 *  macOS renders beauty/avatar with face tracking, Linux renders beauty only; Windows and
 *  other platforms render none of them natively yet (RM-005). */
export function legacyCameraEffectsSupport(platform: string | undefined): CameraEffectsSupport {
	const mac = platform === "darwin";
	const linux = platform === "linux";
	return { beauty: mac || linux, avatar: mac, faceTracking: mac };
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
