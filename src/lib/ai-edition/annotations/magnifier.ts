import type { MagnifierData, MagnifierKeyframe } from "@/components/video-editor/types";

type MagnifierKeyframes = Pick<MagnifierData, "keyframes">;

export interface MagnifierBox {
	position: { x: number; y: number };
	size: { width: number; height: number };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Time fraction 0..1 within an annotation's span. */
export function magnifierTimeFraction(timeSec: number, startSec: number, endSec: number): number {
	const span = Math.max(endSec - startSec, 1e-6);
	return clamp((timeSec - startSec) / span, 0, 1);
}

/**
 * Lens centre in frame percentages at `timeSec`. Without keyframes this is the box centre;
 * with keyframes it follows the same sorted linear interpolation as the native compositor.
 */
export function magnifierCenterAt(
	data: MagnifierKeyframes | undefined,
	box: MagnifierBox,
	timeSec: number,
	startSec: number,
	endSec: number,
): { x: number; y: number } {
	const keyframes = [...(data?.keyframes ?? [])].sort((a, b) => a.t - b.t);
	if (keyframes.length === 0) {
		return {
			x: box.position.x + box.size.width / 2,
			y: box.position.y + box.size.height / 2,
		};
	}
	const u = magnifierTimeFraction(timeSec, startSec, endSec);
	const first = keyframes[0];
	if (keyframes.length === 1 || u <= first.t) return { x: first.x, y: first.y };
	for (let index = 0; index < keyframes.length - 1; index++) {
		const from = keyframes[index];
		const to = keyframes[index + 1];
		if (u <= to.t) {
			const span = Math.max(to.t - from.t, 1e-6);
			const f = clamp((u - from.t) / span, 0, 1);
			return { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f };
		}
	}
	const last = keyframes[keyframes.length - 1];
	return { x: last.x, y: last.y };
}

/** Add or replace a keyframe at `t` (0..1), keeping the path sorted and bounded. */
export function upsertMagnifierKeyframe(
	data: MagnifierKeyframes | undefined,
	t: number,
	x: number,
	y: number,
): MagnifierKeyframe[] {
	const nextT = Math.round(clamp(t, 0, 1) * 1000) / 1000;
	const next = (data?.keyframes ?? []).filter((keyframe) => Math.abs(keyframe.t - nextT) > 0.0005);
	next.push({
		t: nextT,
		x: Math.round(clamp(x, 0, 100) * 100) / 100,
		y: Math.round(clamp(y, 0, 100) * 100) / 100,
	});
	return next.sort((a, b) => a.t - b.t).slice(-24);
}

/** Two equal end keyframes at the box centre: the "start motion path" action. */
export function magnifierPathKeyframes(
	data: MagnifierKeyframes,
	box: MagnifierBox,
): MagnifierKeyframe[] {
	const centreX = box.position.x + box.size.width / 2;
	const centreY = box.position.y + box.size.height / 2;
	const withStart = upsertMagnifierKeyframe(data, 0, centreX, centreY);
	return upsertMagnifierKeyframe({ ...data, keyframes: withStart }, 1, centreX, centreY);
}

export function removeMagnifierKeyframe(
	data: MagnifierKeyframes | undefined,
	index: number,
): MagnifierKeyframe[] {
	return (data?.keyframes ?? []).filter((_, at) => at !== index);
}
