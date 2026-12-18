import { describe, expect, it } from "vitest";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "../schema";
import { chapterProgressAnnotations, solidColorDataUri } from "./overlay";

function fixture(durationSec = 30): AxcutDocument {
	const base = createEmptyDocument({
		title: "Chapters",
		projectId: "proj_1",
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	return documentSchema.parse({
		...base,
		assets: [
			{
				id: "asset_1",
				kind: "video",
				label: "Recording",
				originalPath: "/tmp/rec.mp4",
				durationSec,
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "clip_1",
					assetId: "asset_1",
					sourceStartSec: 0,
					sourceEndSec: durationSec,
					timelineStartSec: 0,
					timelineEndSec: durationSec,
					origin: "user",
				},
			],
		},
		chapters: [
			{ id: "ch_1", title: "Intro", startSec: 0 },
			{ id: "ch_2", title: "Second part", startSec: 12 },
		],
	});
}

describe("chapter progress overlays", () => {
	it("encodes a solid colour as a valid 1x1 PNG data URI", () => {
		const uri = solidColorDataUri([255, 0, 0, 255]);
		expect(uri.startsWith("data:image/png;base64,")).toBe(true);
		const bytes = Buffer.from(uri.split(",")[1], "base64");
		expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
	});

	it("returns nothing when off or when there are no chapters", () => {
		expect(chapterProgressAnnotations(fixture(), "off")).toEqual([]);
		const empty = documentSchema.parse({ ...fixture(), chapters: undefined });
		expect(chapterProgressAnnotations(empty, "bottom")).toEqual([]);
	});

	it("builds a track, one segment and one title per chapter on the programme clock", () => {
		const overlays = chapterProgressAnnotations(fixture(), "bottom");
		const track = overlays.find((o) => o.id === "chapter-progress-track");
		expect(track).toMatchObject({ startMs: 0, endMs: 30_000, type: "image" });
		const segments = overlays.filter((o) => o.id.startsWith("chapter-progress-segment-"));
		expect(segments).toHaveLength(2);
		expect(segments[1]).toMatchObject({
			startMs: 12_000,
			endMs: 30_000,
			position: { x: 3 + 94 * 0.4 },
		});
		const titles = overlays.filter((o) => o.id.startsWith("chapter-progress-title-"));
		expect(titles.map((t) => t.content)).toEqual(["Intro", "Second part"]);
	});

	it("moves the bar and title to the top edge when asked", () => {
		const bottom = chapterProgressAnnotations(fixture(), "bottom");
		const top = chapterProgressAnnotations(fixture(), "top");
		const bottomTrack = bottom.find((o) => o.id === "chapter-progress-track");
		const topTrack = top.find((o) => o.id === "chapter-progress-track");
		expect(bottomTrack?.position.y).toBeGreaterThan(90);
		expect(topTrack?.position.y).toBeLessThan(10);
	});
});
