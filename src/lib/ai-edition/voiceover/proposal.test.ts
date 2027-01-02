import { describe, expect, it } from "vitest";
import { documentFingerprint } from "./context";
import { createVoiceoverDocument } from "./project";
import {
	applyScreenClipEdit,
	FingerprintConflictError,
	insertRecordedScreen,
	planRecordedScreenPlacement,
} from "./proposal";
import { voiceoverScreenClipSchema, voiceoverStateSchema } from "./schema";

function projectWithClip() {
	const base = createVoiceoverDocument({ projectId: "p", title: "VO", format: "tutorial" });
	return {
		...base,
		voiceover: voiceoverStateSchema.parse({
			format: "tutorial",
			placements: [{ id: "pl", beatId: "b", takeId: "t", startSec: 0, endSec: 10 }],
		}),
		screenClips: [
			voiceoverScreenClipSchema.parse({
				id: "s1",
				assetId: "a1",
				outputStartMs: 0,
				outputEndMs: 4000,
				sourceEndMs: 4000,
			}),
		],
	};
}

const asset = {
	id: "a2",
	kind: "video" as const,
	label: "take",
	originalPath: "/tmp/take.mp4",
	durationSec: 6,
	cameraTrack: null,
};

describe("voiceover proposal fingerprint guard", () => {
	it("rejects missing and stale fingerprints with the current one", () => {
		const doc = projectWithClip();
		const current = documentFingerprint(doc);
		expect(() => applyScreenClipEdit(doc, { op: "remove", id: "s1" }, "sha256:stale")).toThrowError(
			new RegExp(current),
		);
		expect(() => assertThrow(doc)).toThrow(FingerprintConflictError);
	});

	it("moves a clip and records the new fingerprint", () => {
		const doc = projectWithClip();
		const next = applyScreenClipEdit(
			doc,
			{ op: "move", id: "s1", outputStartMs: 2000 },
			documentFingerprint(doc),
		);
		expect(next.screenClips?.[0]).toMatchObject({ outputStartMs: 2000, outputEndMs: 6000 });
		expect(documentFingerprint(next)).not.toBe(documentFingerprint(doc));
	});

	it("trims and retimes while keeping source mapping coherent", () => {
		const doc = projectWithClip();
		const speed = applyScreenClipEdit(
			doc,
			{ op: "speed", id: "s1", speed: 2 },
			documentFingerprint(doc),
		);
		expect(speed.screenClips?.[0]).toMatchObject({ speed: 2, sourceEndMs: 8000 });
		const trimmed = applyScreenClipEdit(
			speed,
			{ op: "trim", id: "s1", outputStartMs: 1000, outputEndMs: 3000 },
			documentFingerprint(speed),
		);
		expect(trimmed.screenClips?.[0]).toMatchObject({
			outputStartMs: 1000,
			outputEndMs: 3000,
			sourceStartMs: 2000,
			sourceEndMs: 6000,
		});
	});
});

function assertThrow(doc: ReturnType<typeof projectWithClip>) {
	applyScreenClipEdit(doc, { op: "remove", id: "s1" }, "");
}

describe("recording placement", () => {
	it("appends at mainline end by default and previews replacement", () => {
		const doc = projectWithClip();
		expect(planRecordedScreenPlacement(doc, 3000)).toMatchObject({
			atOutputMs: 10000,
			outputEndMs: 13000,
			appendsAtProgrammeEnd: true,
		});
		expect(
			planRecordedScreenPlacement(doc, 3000, { atOutputMs: 2000, replaceUntilOutputMs: 4000 }),
		).toMatchObject({ atOutputMs: 2000, replaceUntilOutputMs: 4000, outputEndMs: 5000 });
	});

	it("inserts and replaces a range only with the current fingerprint", () => {
		const doc = projectWithClip();
		const merged = insertRecordedScreen(
			doc,
			{ asset, clipId: "rec1", atOutputMs: 2000, durationMs: 3000, replaceUntilOutputMs: 4000 },
			documentFingerprint(doc),
		);
		expect(merged.clip).toMatchObject({ outputStartMs: 2000, outputEndMs: 5000 });
		expect(merged.document.screenClips?.map((clip) => clip.id)).toEqual(["s1_a", "rec1"]);
		expect(merged.document.screenClips?.find((clip) => clip.id === "rec1")?.origin).toBe("user");
		expect(() =>
			insertRecordedScreen(
				doc,
				{ asset, clipId: "rec2", atOutputMs: null, durationMs: 1000 },
				"sha256:wrong",
			),
		).toThrow(FingerprintConflictError);
	});
});
