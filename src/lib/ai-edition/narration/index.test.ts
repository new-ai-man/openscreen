import { describe, expect, it } from "vitest";
import { documentSchema } from "../schema";
import { studioToolsFixture } from "../studio-tools-fixture";
import { narrationCuesFromTranscript, narrationScriptFor, parseSayVoices } from "./index";

describe("narration cues", () => {
	it("builds one cue per speech segment in source order", () => {
		const cues = narrationCuesFromTranscript(studioToolsFixture());
		expect(cues).toHaveLength(2);
		expect(cues[0]).toMatchObject({ text: expect.stringContaining("um,"), timelineStartSec: 0.4 });
		expect(cues[1]).toMatchObject({ text: "i think so.", timelineStartSec: 6 });
	});

	it("maps segment times through a trimmed clip's timeline offset", () => {
		const base = studioToolsFixture();
		const doc = documentSchema.parse({
			...base,
			timeline: {
				...base.timeline,
				clips: [
					{
						...base.timeline.clips[0],
						sourceStartSec: 5,
						timelineStartSec: 12,
						timelineEndSec: 17,
					},
				],
			},
		});
		const cues = narrationCuesFromTranscript(doc);
		expect(cues).toHaveLength(1);
		expect(cues[0].text).toBe("i think so.");
		expect(cues[0].timelineStartSec).toBe(13);
	});

	it("returns no cues or script without a transcript", () => {
		const base = studioToolsFixture();
		const doc = documentSchema.parse({ ...base, transcripts: [] });
		expect(narrationCuesFromTranscript(doc)).toEqual([]);
		expect(narrationScriptFor(doc)).toBe("");
	});

	it("still produces the full script from all segments", () => {
		expect(narrationScriptFor(studioToolsFixture()).split("\n")).toHaveLength(2);
	});
});

describe("parseSayVoices", () => {
	it("parses names with spaces and dedupes identical entries", () => {
		const stdout = [
			"Alex                en_US    # Most people recognize me by my voice.",
			"Eddy (English (UK)) en_GB    # Hello, my name is Eddy.",
			"Moira               en_US    # Hello, my name is Moira.",
			"Moira               en_US    # duplicate",
			"Tingting            zh_CN    # 你好，我叫Tingting。",
			"not a voice line",
		].join("\n");
		expect(parseSayVoices(stdout)).toEqual([
			{ name: "Alex", locale: "en_US" },
			{ name: "Eddy (English (UK))", locale: "en_GB" },
			{ name: "Moira", locale: "en_US" },
			{ name: "Tingting", locale: "zh_CN" },
		]);
	});
});
