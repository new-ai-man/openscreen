// Shared fixture for the studio-tools tests (edit plan / caption cleanup /
// subtitle import / chapters). One recorded 10s asset with filler words, a
// repeated word, a hyphenated split word, a long pause and lowercase "i".

import { type AxcutDocument, createEmptyDocument, documentSchema } from "./schema";

export const STUDIO_TOOLS_WORDS = [
	["w1", "um,", 0.4, 0.7],
	["w2", "hello", 1.0, 1.3],
	["w3", "the", 1.4, 1.6],
	["w4", "the", 1.7, 1.9],
	["w5", "well-", 2.0, 2.3],
	["w6", "known", 2.3, 2.5],
	["w7", "world.", 2.6, 3.0],
	["w8", "i", 6.0, 6.2],
	["w9", "think", 6.3, 6.6],
	["w10", "so.", 6.7, 7.0],
] as const;

export function studioToolsFixture(): AxcutDocument {
	const base = createEmptyDocument({
		title: "Studio tools",
		projectId: "proj_1",
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	const words = STUDIO_TOOLS_WORDS.map(([id, text, startSec, endSec]) => ({
		id,
		segmentId: id === "w8" || id === "w9" || id === "w10" ? "seg_2" : "seg_1",
		startSec,
		endSec,
		text,
	}));
	const seg = (id: string, wordIds: string[], startSec: number, endSec: number) => ({
		id,
		kind: "speech" as const,
		startSec,
		endSec,
		text: words
			.filter((word) => wordIds.includes(word.id))
			.map((word) => word.text)
			.join(" "),
		wordIds,
	});
	return documentSchema.parse({
		...base,
		project: { ...base.project, primaryAssetId: "asset_1" },
		assets: [
			{ id: "asset_1", kind: "video", label: "Rec", originalPath: "/tmp/rec.mp4", durationSec: 10 },
		],
		transcript: null,
		transcripts: [
			{
				assetId: "asset_1",
				language: "en",
				segments: [
					seg("seg_1", ["w1", "w2", "w3", "w4", "w5", "w6", "w7"], 0.4, 3.0),
					seg("seg_2", ["w8", "w9", "w10"], 6.0, 7.0),
				],
				words,
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "clip_1",
					assetId: "asset_1",
					sourceStartSec: 0,
					sourceEndSec: 10,
					timelineStartSec: 0,
					timelineEndSec: 10,
					wordRefs: [],
					origin: "user",
					reason: "",
				},
			],
		},
	});
}
