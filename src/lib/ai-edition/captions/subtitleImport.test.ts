import { describe, expect, it } from "vitest";
import { parseSubtitleFile, transcriptFromSubtitleCues } from "./subtitleImport";

describe("parseSubtitleFile", () => {
	it("parses SRT cues with multi-line text and commas in timestamps", () => {
		const parsed = parseSubtitleFile(
			"1\r\n00:00:00,500 --> 00:00:02,000\r\nHello\r\nthere\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,250\r\n<i>Bye</i>\r\n",
		);
		expect(parsed.format).toBe("srt");
		expect(parsed.cues).toEqual([
			{ startSec: 0.5, endSec: 2, text: "Hello\nthere" },
			{ startSec: 3, endSec: 4.25, text: "Bye" },
		]);
	});

	it("auto-detects WebVTT, skips NOTE blocks and decodes entities", () => {
		const parsed = parseSubtitleFile(
			"\uFEFFWEBVTT\n\nNOTE ignore me\n\nSTYLE\n::cue { color: red }\n\ncue-1\n00:00:01.000 --> 00:00:02.500 align:start\nTom &amp; Jerry &lt;3\n",
		);
		expect(parsed.format).toBe("vtt");
		expect(parsed.cues).toEqual([{ startSec: 1, endSec: 2.5, text: "Tom & Jerry <3" }]);
	});

	it("skips reversed cues with a warning and sorts by start time", () => {
		const parsed = parseSubtitleFile(
			"00:00:05,000 --> 00:00:04,000\nbad\n\n00:00:03,000 --> 00:00:04,000\nlater\n\n00:00:01,000 --> 00:00:02,000\nfirst\n",
		);
		expect(parsed.cues.map((c) => c.text)).toEqual(["first", "later"]);
		expect(parsed.warnings.length).toBe(1);
	});

	it("forces the format when asked and reports unusable content as a warning", () => {
		const parsed = parseSubtitleFile("not a subtitle file", "srt");
		expect(parsed.format).toBe("srt");
		expect(parsed.cues).toEqual([]);
		expect(parsed.warnings.length).toBeGreaterThan(0);
	});
});

describe("transcriptFromSubtitleCues", () => {
	it("turns cues into speech segments with no word timings", () => {
		const transcript = transcriptFromSubtitleCues(
			"asset_1",
			[
				{ startSec: 0.5, endSec: 2, text: "Hello there" },
				{ startSec: 3, endSec: 4.25, text: "Bye" },
			],
			"fr",
		);
		expect(transcript.assetId).toBe("asset_1");
		expect(transcript.language).toBe("fr");
		expect(transcript.words).toEqual([]);
		expect(transcript.segments.map((s) => s.kind)).toEqual(["speech", "speech"]);
		expect(transcript.segments.map((s) => s.wordIds)).toEqual([[], []]);
		expect(transcript.segments[0].text).toBe("Hello there");
		expect(transcriptFromSubtitleCues("a", [], undefined).language).toBe("und");
	});
});
