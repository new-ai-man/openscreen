import { describe, expect, it } from "vitest";
import { alignFollowTranscript, tokenizeFollowSpeech } from "./notesFollowAlign";

describe("follow-mode speech alignment", () => {
	it("tokenizes Chinese characters individually and Latin words as words", () => {
		expect(tokenizeFollowSpeech("Good Morning 早安!")).toEqual(["good", "morning", "早", "安"]);
	});

	it("advances the cursor to the token after the last matched script token", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天气", 0);
		expect(alignment.nextIndex).toBe(4);
		expect(alignment.matched).toBe(4);
	});

	it("never moves backwards when the transcript repeats earlier text", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天气", 6);
		expect(alignment.nextIndex).toBe(6);
	});

	it("keeps following through a misrecognised word", () => {
		const script = [..."宜早起宜喝一杯温水"];
		// One character is misrecognised; the surrounding matches still carry the alignment.
		const alignment = alignFollowTranscript(script, "宜早骑宜喝一杯", 0);
		expect(alignment.nextIndex).toBeGreaterThanOrEqual(5);
	});

	it("chains matches across several misrecognised characters instead of discarding the chunk", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天汽很坏我们", 0);
		expect(alignment.nextIndex).toBe(8);
	});

	it("catches up when the cursor fell far behind the reader", () => {
		const script = Array.from({ length: 160 }, (_, index) => `w${index}`);
		const alignment = alignFollowTranscript(script, "w80 w81 w82", 0);
		expect(alignment.nextIndex).toBe(83);
	});

	it("ignores unrelated noise instead of jumping", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "嗯嗯啊啊", 0);
		expect(alignment.nextIndex).toBe(0);
	});

	it("matches English words in order", () => {
		const script = ["welcome", "to", "the", "show", "today"];
		const alignment = alignFollowTranscript(script, "welcome to the", 0);
		expect(alignment.nextIndex).toBe(3);
	});

	it("returns the end of the script once the last token is spoken", () => {
		const script = [..."开始吧"];
		const alignment = alignFollowTranscript(script, "开始吧", 0);
		expect(alignment.nextIndex).toBe(3);
	});
});
