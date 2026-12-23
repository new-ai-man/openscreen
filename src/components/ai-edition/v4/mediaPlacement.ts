type ClipSpan = { timelineStartSec: number; timelineEndSec: number };

/** Insert a visual clip at the nearest clip boundary to the drop position. */
export function insertionIndexForTime(clips: ClipSpan[], timeSec: number): number {
	for (let i = 0; i < clips.length; i += 1) {
		const clip = clips[i];
		const midpoint = (clip.timelineStartSec + clip.timelineEndSec) / 2;
		if (timeSec < midpoint) return i;
	}
	return clips.length;
}
