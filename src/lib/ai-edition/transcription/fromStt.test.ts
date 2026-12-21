import { describe, expect, it } from "vitest";
import { segmentsFromStt, transcriptFromSegments } from "./fromStt";

describe("segmentsFromStt", () => {
	it("takes the engine's words, one segment each", () => {
		const { segments, granularity } = segmentsFromStt({
			segments: [{ text: "Hi you", startSec: 0, endSec: 1 }],
			wordSegments: [
				{ word: "Hi", startSec: 0, endSec: 0.4 },
				{ word: "you", startSec: 0.4, endSec: 1 },
			],
		});
		expect(granularity).toBe("word");
		expect(segments.map((s) => s.text)).toEqual(["Hi", "you"]);
	});

	it("uses the phrase span when a CJK phrase collapsed into one word", () => {
		const { segments, granularity } = segmentsFromStt({
			segments: [{ text: "好,重新,我重新录制,看看效果怎么样", startSec: 1.76, endSec: 5.91 }],
			wordSegments: [{ word: "好,重新,我重新录制,看看效果怎么样", startSec: 1.76, endSec: 2.46 }],
		});
		expect(granularity).toBe("phrase");
		expect(segments).toEqual([
			{ text: "好,重新,我重新录制,看看效果怎么样", startSec: 1.76, endSec: 5.91 },
		]);
	});

	it("falls back to the phrases when whisper kept no word", () => {
		const { segments, granularity } = segmentsFromStt({
			segments: [{ text: "Hi you", startSec: 0, endSec: 1 }],
			wordSegments: [],
		});
		expect(granularity).toBe("phrase");
		expect(segments).toEqual([{ text: "Hi you", startSec: 0, endSec: 1 }]);
	});
});

describe("transcriptFromSegments", () => {
	it("spreads each segment's tokens over its span, keeping ids by position", () => {
		const transcript = transcriptFromSegments(
			"asset_1",
			[
				{ text: "  ", startSec: 0, endSec: 1 },
				{ text: "two words", startSec: 2, endSec: 3 },
			],
			"fr",
		);
		expect(transcript.language).toBe("fr");
		expect(transcript.segments.map((s) => s.id)).toEqual(["seg_2"]);
		expect(transcript.words).toEqual([
			{ id: "word_1", segmentId: "seg_2", startSec: 2, endSec: 2.5, text: "two" },
			{ id: "word_2", segmentId: "seg_2", startSec: 2.5, endSec: 3, text: "words" },
		]);
	});

	it("splits a Chinese segment into per-character words instead of one giant token", () => {
		const transcript = transcriptFromSegments(
			"asset_1",
			[{ text: "好我们测试一下", startSec: 1, endSec: 1.7 }],
			"zh",
		);
		expect(transcript.words.map((w) => w.text)).toEqual(["好", "我", "们", "测", "试", "一", "下"]);
		expect(transcript.words[0]).toMatchObject({ startSec: 1 });
		expect(transcript.words[6]).toMatchObject({ endSec: 1.7 });
	});

	it("never ends a word before it starts, and says auto when no language came back", () => {
		const transcript = transcriptFromSegments("a", [{ text: "x", startSec: 2, endSec: 1 }], null);
		expect(transcript.language).toBe("auto");
		expect(transcript.words[0]).toMatchObject({ startSec: 2, endSec: 2 });
	});
});
