import { describe, expect, it } from "vitest";
import { recognizedFollowWords, transcriptText } from "./useTeleprompterSpeechFollow";

describe("teleprompter speech transcript text", () => {
	it("joins trimmed word segments with spaces so Latin words stay separate", () => {
		expect(
			transcriptText({
				wordSegments: [
					{ word: "Welcome", startSec: 0, endSec: 0.5 },
					{ word: "to", startSec: 0.5, endSec: 1 },
					{ word: "the", startSec: 1, endSec: 1.5 },
				],
				segments: [],
				detectedLanguage: "en",
				backend: "whispercpp-cpu",
			}),
		).toBe("Welcome to the");
	});

	it("falls back to phrase segments when word timings are absent", () => {
		expect(
			transcriptText({
				wordSegments: [],
				segments: [
					{ text: "你好", startSec: 0, endSec: 0.8 },
					{ text: "世界", startSec: 0.8, endSec: 1.6 },
				],
				detectedLanguage: "zh",
				backend: "whispercpp-metal",
			}),
		).toBe("你好 世界");
	});

	it("flattens word segments into script tokens with their timings", () => {
		expect(
			recognizedFollowWords({
				wordSegments: [
					{ word: "你好", startSec: 0.1, endSec: 0.5 },
					{ word: " world", startSec: 0.5, endSec: 0.9 },
					{ word: "，", startSec: 0.9, endSec: 1 },
				],
				segments: [],
				detectedLanguage: "zh",
				backend: "whispercpp-metal",
			}),
		).toEqual([
			{ text: "你", startSec: 0.1, endSec: 0.5 },
			{ text: "好", startSec: 0.1, endSec: 0.5 },
			{ text: "world", startSec: 0.5, endSec: 0.9 },
		]);
	});

	it("falls back to phrase timings when word segments are absent", () => {
		expect(
			recognizedFollowWords({
				wordSegments: [],
				segments: [{ text: "早安", startSec: 0, endSec: 0.8 }],
				detectedLanguage: "zh",
				backend: "whispercpp-metal",
			}),
		).toEqual([
			{ text: "早", startSec: 0, endSec: 0.8 },
			{ text: "安", startSec: 0, endSec: 0.8 },
		]);
	});
});
