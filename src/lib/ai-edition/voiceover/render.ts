// Projects the voiceover screen-supplement rail onto the ordinary timeline
// model that the native scene and export already render: one screen stream,
// one portrait camera stream, clip-anchored layouts, and held frames for gaps.
// The source document is never mutated; callers render the returned copy.
import {
	type AxcutAsset,
	type AxcutClip,
	type AxcutDocument,
	type AxcutLayoutRegion,
} from "../schema";
import { programmeEndMsOf } from "./context";
import type { VoiceoverLayoutSegment } from "./schema";
import { outputToSourceMs, screenClipDurationMs, screenFrameAt } from "./screen";

const renderedDocuments = new WeakSet<AxcutDocument>();
const SCREEN_ONLY_PRESET: AxcutLayoutRegion["preset"] = "no-webcam";
function layoutPresetForSegment(
	segment: VoiceoverLayoutSegment | undefined,
	hasScreen: boolean,
): AxcutLayoutRegion["preset"] {
	if (segment?.layout === "camera-only") return "camera-only";
	if (segment?.layout === "hidden") return SCREEN_ONLY_PRESET;
	if (!hasScreen) return "camera-only";
	return "picture-in-picture";
}
function basePortraitAsset(document: AxcutDocument): AxcutAsset | null {
	const clips = [...document.timeline.clips].sort(
		(a, b) => a.timelineStartSec - b.timelineStartSec,
	);
	for (const clip of clips) {
		const asset = document.assets.find((item) => item.id === clip.assetId);
		if (asset?.originalPath) return asset;
	}
	return null;
}
function layoutAt(
	segments: VoiceoverLayoutSegment[],
	outputSec: number,
): VoiceoverLayoutSegment | undefined {
	return segments.find(
		(segment) => outputSec >= segment.startSec - 0.0001 && outputSec < segment.endSec - 0.0001,
	);
}
function renderAsset(
	id: string,
	source: AxcutAsset,
	screenPath: string,
	webcamPath: string,
	durationSec: number,
): AxcutAsset {
	return {
		id,
		kind: "video",
		label: source.label,
		originalPath: screenPath,
		durationSec,
		video: source.video,
		cameraTrack: webcamPath
			? {
					sourcePath: webcamPath,
					startMs: 0,
					offsetMs: 0,
					visible: true,
					width: source.cameraTrack?.width,
					height: source.cameraTrack?.height,
				}
			: null,
	};
}
/**
 * Builds a render-ready copy of a voiceover document. Returns the input
 * unchanged when there are no screen clips, so ordinary projects keep their
 * exact clip stream.
 */
export function buildVoiceoverRenderDocument(document: AxcutDocument): AxcutDocument {
	if (renderedDocuments.has(document)) return document;
	const screenClips = document.screenClips ?? [];
	if (!screenClips.length) return document;
	const programmeEndMs = Math.max(
		programmeEndMsOf(document),
		...screenClips.map((clip) => clip.outputEndMs),
	);
	if (programmeEndMs <= 0) return document;
	const portrait = basePortraitAsset(document);
	const portraitPath = portrait?.originalPath ?? "";
	const segments = document.voiceover?.layoutSegments ?? [];
	const assetById = new Map(document.assets.map((asset) => [asset.id, asset]));
	const boundaries = new Set<number>([0, programmeEndMs]);
	for (const clip of screenClips) {
		for (const ms of [clip.outputStartMs, clip.outputEndMs]) {
			if (ms > 0 && ms < programmeEndMs) boundaries.add(ms);
		}
	}
	for (const segment of segments) {
		for (const ms of [Math.round(segment.startSec * 1000), Math.round(segment.endSec * 1000)]) {
			if (ms > 0 && ms < programmeEndMs) boundaries.add(ms);
		}
	}
	const ordered = [...boundaries].sort((a, b) => a - b);
	const clips: AxcutClip[] = [];
	const layouts: AxcutLayoutRegion[] = [];
	const assets: AxcutAsset[] = [...document.assets];
	for (let i = 0; i < ordered.length - 1; i++) {
		const startMs = ordered[i];
		const endMs = ordered[i + 1];
		if (endMs - startMs < 1) continue;
		const midMs = (startMs + endMs) / 2;
		const frame = screenFrameAt(screenClips, midMs);
		const requestedPreset = layoutPresetForSegment(
			layoutAt(segments, midMs / 1000),
			frame.kind !== "portrait",
		);
		const showPortrait = requestedPreset === "camera-only" || frame.kind === "portrait";
		if (showPortrait && !portraitPath) continue;
		const screenAsset = frame.kind === "portrait" ? undefined : assetById.get(frame.clip.assetId);
		if (!showPortrait && !screenAsset?.originalPath) continue;
		const durationSec = (endMs - startMs) / 1000;
		const source = showPortrait ? portrait : screenAsset;
		if (!source) continue;
		const webcamPath =
			!showPortrait && requestedPreset === "picture-in-picture" && portraitPath ? portraitPath : "";
		const screenPath = showPortrait ? portraitPath : (screenAsset?.originalPath ?? "");
		const assetId = `vo_render_asset_${i}`;
		assets.push(renderAsset(assetId, source, screenPath, webcamPath, endMs / 1000 + durationSec));
		const id = `vo_render_${i}`;
		const sourceStartSec = startMs / 1000;
		const sourceEndSec = endMs / 1000;
		let freezeAtSec: number | undefined;
		let screenSourceStartSec: number | undefined;
		let screenSpeed: number | undefined;
		if (!showPortrait && frame.kind === "screen") {
			screenSourceStartSec = outputToSourceMs(frame.clip, startMs) / 1000;
			screenSpeed = frame.clip.speed ?? 1;
		} else if (!showPortrait && frame.kind === "freeze") {
			freezeAtSec = frame.sourceMs / 1000;
		}
		clips.push({
			id,
			assetId,
			sourceStartSec,
			sourceEndSec,
			timelineStartSec: startMs / 1000,
			timelineEndSec: endMs / 1000,
			wordRefs: [],
			origin: "system",
			reason: "voiceover render projection",
			...(freezeAtSec === undefined ? {} : { freezeAtSec }),
			...(screenSourceStartSec === undefined ? {} : { screenSourceStartSec }),
			...(screenSpeed === undefined || screenSpeed === 1 ? {} : { screenSpeed }),
			// Portrait stays on its own output clock even while the screen holds or
			// changes speed; native uses this as the camera source at clip start.
			...(webcamPath || showPortrait ? { webcamSourceStartSec: startMs / 1000 } : {}),
		});
		layouts.push({
			id: `vo_render_layout_${i}`,
			clipId: id,
			sourceStartSec,
			sourceEndSec,
			startMs,
			endMs,
			preset: showPortrait
				? "camera-only"
				: requestedPreset === SCREEN_ONLY_PRESET
					? SCREEN_ONLY_PRESET
					: "picture-in-picture",
		});
	}
	const renderDocument: AxcutDocument = {
		...document,
		assets,
		timeline: {
			...document.timeline,
			clips,
			gaps: [],
			trimRanges: [],
			muteRanges: [],
			speedRanges: [],
			captionRanges: [],
		},
		layoutRegions: layouts,
		legacyEditor: null,
	};
	renderedDocuments.add(renderDocument);
	return renderDocument;
}
export { screenClipDurationMs };
