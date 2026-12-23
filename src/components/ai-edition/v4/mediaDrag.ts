export const ASSET_MIME = "application/x-axcut-asset";
export const MEDIA_DRAG_MIME = "application/x-axcut-media";
const MEDIA_AUDIO_MIME = "application/x-axcut-media-audio";
const MEDIA_VISUAL_MIME = "application/x-axcut-media-visual";

export type MediaDragKind = "audio" | "visual";

export type MediaDragPayload =
	| { source: "asset"; assetId: string }
	| { source: "preset"; presetId: string; kind: "image" | "audio" };

export function writeMediaDragData(
	dataTransfer: DataTransfer,
	payload: MediaDragPayload,
	kind: MediaDragKind = payload.source === "preset" && payload.kind === "audio"
		? "audio"
		: "visual",
): void {
	dataTransfer.setData(MEDIA_DRAG_MIME, JSON.stringify(payload));
	dataTransfer.setData(kind === "audio" ? MEDIA_AUDIO_MIME : MEDIA_VISUAL_MIME, "1");
	if (payload.source === "asset") {
		dataTransfer.setData(ASSET_MIME, payload.assetId);
	}
	dataTransfer.effectAllowed = "copy";
}

export function readMediaDragData(
	dataTransfer: Pick<DataTransfer, "getData">,
): MediaDragPayload | null {
	try {
		const raw = dataTransfer.getData(MEDIA_DRAG_MIME);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			if (parsed && typeof parsed === "object") {
				const value = parsed as Record<string, unknown>;
				if (
					value.source === "asset" &&
					typeof value.assetId === "string" &&
					value.assetId.length > 0
				) {
					return { source: "asset", assetId: value.assetId };
				}
				if (
					value.source === "preset" &&
					typeof value.presetId === "string" &&
					value.presetId.length > 0 &&
					(value.kind === "image" || value.kind === "audio")
				) {
					return { source: "preset", presetId: value.presetId, kind: value.kind };
				}
			}
		}
	} catch {
		// Fall through to the legacy asset MIME set by older drag sources.
	}
	const assetId = dataTransfer.getData(ASSET_MIME);
	return assetId ? { source: "asset", assetId } : null;
}

export function dragMediaKind(types: readonly string[]): MediaDragKind | null {
	if (types.includes(MEDIA_AUDIO_MIME)) return "audio";
	if (types.includes(MEDIA_VISUAL_MIME)) return "visual";
	if (types.includes(ASSET_MIME)) return "visual";
	return null;
}

export function hasMediaDrag(types: readonly string[]): boolean {
	return dragMediaKind(types) !== null;
}
