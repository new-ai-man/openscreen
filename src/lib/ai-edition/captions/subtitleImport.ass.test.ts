import { describe, expect, it } from "vitest";
import { parseSubtitleFile } from "./subtitleImport";

const ASS = `[Script Info]
Title: Demo
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}Hello, world!
Dialogue: 0,0:00:04.20,0:00:06.00,Default,,0,0,0,,Second\\Nline
Comment: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,Ignored
`;

describe("ASS/SSA subtitle import", () => {
	it("auto-detects and parses ASS dialogue cues", () => {
		const parsed = parseSubtitleFile(ASS);
		expect(parsed.format).toBe("ass");
		expect(parsed.cues).toEqual([
			{ startSec: 1, endSec: 3.5, text: "Hello, world!" },
			{ startSec: 4.2, endSec: 6, text: "Second\nline" },
		]);
	});

	it("detects SSA via the V4 styles header and accepts an explicit hint", () => {
		const ssa = ASS.replace("[V4+ Styles]", "[V4 Styles]");
		expect(parseSubtitleFile(ssa).format).toBe("ssa");
		expect(parseSubtitleFile(ASS, "ssa").cues).toHaveLength(2);
	});
});
