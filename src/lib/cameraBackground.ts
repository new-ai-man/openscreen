/**
 * The editor compositor's blur radius (`max_r_px = intensity * 22 + 1.5`) is expressed in
 * render pixels of the webcam layer. Scale it to a preview canvas by the width of a typical
 * on-screen webcam layer so the preview reads like the exported result instead of an
 * arbitrarily heavy blur.
 */
const BLUR_REFERENCE_WIDTH = 420;

/** Temporal weight of a fresh mask sample against the previous one. */
const MASK_SMOOTHING = 0.7;
/** Mask probabilities below LOW are background, above HIGH fully subject. Tightening the
 *  ramp keeps the 256px mask from leaving a wide translucent fringe around the subject once
 *  it is upscaled to the preview. */
const MASK_EDGE_LOW = 0.12;
const MASK_EDGE_HIGH = 0.72;

export function cameraBackgroundBlurRadius(width: number, intensity: number): number {
	const clamped = Math.min(1, Math.max(0, intensity));
	return Math.max(1, ((clamped * 22 + 1.5) * width) / BLUR_REFERENCE_WIDTH);
}

/**
 * Refines one raw 256x144 subject mask (0 = background, 255 = subject) into alpha bytes:
 * temporal smoothing damps frame-to-frame flicker, and the contrast ramp narrows the soft
 * edge of the low-resolution model so the cutout does not turn the subject's outline
 * translucent. `state` is updated in place across frames; pass `null` for the first frame.
 */
export function refineSubjectMask(
	raw: Uint8Array,
	state: Float32Array | null,
): { alpha: Uint8Array; state: Float32Array } {
	const primed = state !== null && state.length === raw.length;
	const nextState = primed ? (state as Float32Array) : new Float32Array(raw.length);
	const alpha = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i += 1) {
		const value = raw[i] / 255;
		const smoothed = primed ? nextState[i] + (value - nextState[i]) * MASK_SMOOTHING : value;
		nextState[i] = smoothed;
		const t = Math.min(
			1,
			Math.max(0, (smoothed - MASK_EDGE_LOW) / (MASK_EDGE_HIGH - MASK_EDGE_LOW)),
		);
		alpha[i] = Math.round(t * t * (3 - 2 * t) * 255);
	}
	return { alpha, state: nextState };
}
