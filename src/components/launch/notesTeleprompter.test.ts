import { describe, expect, it, vi } from "vitest";
import {
	advanceFollowCursor,
	clampNotesBackgroundOpacity,
	clampNotesFontSize,
	clampNotesLineHeight,
	clampTeleprompterSpeed,
	DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
	FOLLOW_CURSOR_MAX_RATE,
	FOLLOW_CURSOR_VISUAL_FLOOR_RATE,
	FOLLOW_MAX_SPECULATIVE_TOKENS,
	findTeleprompterWordIndex,
	getFollowCursorSpeed,
	getFollowSpeculativeLead,
	getFollowSpeechFactor,
	getFollowVolumeScrollSpeed,
	getMaxScrollTop,
	getNextTeleprompterScrollTop,
	getNextTeleprompterScrollTopForSpeed,
	getPlausibleFollowAdvance,
	getRmsLevel,
	getTeleprompterFontStack,
	getTeleprompterFrame,
	getTeleprompterMaxScroll,
	getTeleprompterScrollPosition,
	getTeleprompterWords,
	hexToRgba,
	isAtTeleprompterEnd,
	isEmptyNotesHtml,
	isVerticalTeleprompterDirection,
	loadInitialNotesContent,
	loadNotesTeleprompterSettings,
	MAX_NOTES_FONT_SIZE,
	MAX_NOTES_LINE_HEIGHT,
	MAX_TELEPROMPTER_FRAME_MS,
	MAX_TELEPROMPTER_SPEED,
	MIN_NOTES_FONT_SIZE,
	MIN_NOTES_LINE_HEIGHT,
	MIN_TELEPROMPTER_SPEED,
	NOTES_TELEPROMPTER_STORAGE_KEY,
	normalizeNotesTeleprompterSettings,
	plainTextToNotesHtml,
	resolveTeleprompterPosition,
	saveNotesContent,
	saveNotesTeleprompterSettings,
	setTeleprompterScrollPosition,
	TELEPROMPTER_FOLLOW_FULL_LEVEL,
	TELEPROMPTER_FOLLOW_MAX_FACTOR,
	TELEPROMPTER_FOLLOW_MIN_FACTOR,
	TELEPROMPTER_FOLLOW_THRESHOLD,
	TELEPROMPTER_SCROLL_TOLERANCE_PX,
	TELEPROMPTER_VOLUME_FOLLOW_LINES_PER_SECOND,
} from "./notesTeleprompter";

describe("Notes teleprompter settings", () => {
	it("uses defaults when storage is empty, corrupt, or throws", () => {
		expect(loadNotesTeleprompterSettings({ getItem: () => null })).toEqual(
			DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
		);
		expect(loadNotesTeleprompterSettings({ getItem: () => "not json" })).toEqual(
			DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
		);
		expect(
			loadNotesTeleprompterSettings({
				getItem: () => {
					throw new Error("denied");
				},
			}),
		).toEqual(DEFAULT_NOTES_TELEPROMPTER_SETTINGS);
	});

	it("clamps persisted values and ignores non-setting fields", () => {
		const stored = JSON.stringify({
			mode: "bogus",
			speed: 1_000,
			fontSize: 1,
			fontFamily: "comic",
			fontWeight: "heavy",
			lineHeight: 99,
			backgroundColor: "red",
			backgroundOpacity: 5,
			textColor: "#ABCDEF",
			textDirection: "diagonal",
			isPlaying: true,
		});
		expect(loadNotesTeleprompterSettings({ getItem: () => stored })).toEqual({
			mode: "constant",
			followDriver: "speech",
			speed: MAX_TELEPROMPTER_SPEED,
			fontSize: MIN_NOTES_FONT_SIZE,
			fontFamily: "sans",
			fontWeight: "normal",
			lineHeight: MAX_NOTES_LINE_HEIGHT,
			backgroundColor: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.backgroundColor,
			backgroundOpacity: 1,
			textColor: "#abcdef",
			textDirection: "horizontal-ltr",
		});
	});

	it("keeps legacy speed/font settings and migrates a stored mirror to right-to-left", () => {
		const stored = JSON.stringify({ speed: 70, fontSize: 24, mirrored: true });
		expect(loadNotesTeleprompterSettings({ getItem: () => stored })).toEqual({
			...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
			speed: 70,
			fontSize: 24,
			textDirection: "horizontal-rtl",
		});
	});

	it("normalizes the follow driver and defaults to speech recognition", () => {
		expect(DEFAULT_NOTES_TELEPROMPTER_SETTINGS.followDriver).toBe("speech");
		expect(normalizeNotesTeleprompterSettings({ followDriver: "volume" }).followDriver).toBe(
			"volume",
		);
		expect(normalizeNotesTeleprompterSettings({ followDriver: "bogus" }).followDriver).toBe(
			"speech",
		);
	});

	it("accepts all four text directions", () => {
		for (const textDirection of [
			"horizontal-ltr",
			"horizontal-rtl",
			"vertical-rl",
			"vertical-lr",
		] as const) {
			const stored = JSON.stringify({ textDirection });
			expect(loadNotesTeleprompterSettings({ getItem: () => stored }).textDirection).toBe(
				textDirection,
			);
		}
	});

	it("round-trips every setting", () => {
		const settings = {
			mode: "follow" as const,
			followDriver: "volume" as const,
			speed: 70,
			fontSize: 24,
			fontFamily: "serif" as const,
			fontWeight: "bold" as const,
			lineHeight: 1.8,
			backgroundColor: "#0f172a",
			backgroundOpacity: 0.6,
			textColor: "#fbbf24",
			textDirection: "vertical-rl" as const,
		};
		const setItem = vi.fn();
		expect(saveNotesTeleprompterSettings(settings, { setItem })).toBe(true);
		expect(setItem).toHaveBeenCalledWith(NOTES_TELEPROMPTER_STORAGE_KEY, JSON.stringify(settings));
	});

	it("tolerates storage write failures", () => {
		expect(
			saveNotesTeleprompterSettings(DEFAULT_NOTES_TELEPROMPTER_SETTINGS, {
				setItem: () => {
					throw new Error("denied");
				},
			}),
		).toBe(false);
	});

	it("enforces bounds on speed, font size, line height and opacity", () => {
		expect(clampTeleprompterSpeed(0)).toBe(MIN_TELEPROMPTER_SPEED);
		expect(clampTeleprompterSpeed(1_000)).toBe(MAX_TELEPROMPTER_SPEED);
		expect(clampNotesFontSize(0)).toBe(MIN_NOTES_FONT_SIZE);
		expect(clampNotesFontSize(1_000)).toBe(MAX_NOTES_FONT_SIZE);
		expect(clampNotesLineHeight(0)).toBe(MIN_NOTES_LINE_HEIGHT);
		expect(clampNotesLineHeight(10)).toBe(MAX_NOTES_LINE_HEIGHT);
		expect(clampNotesLineHeight(1.64)).toBe(1.6);
		expect(clampNotesBackgroundOpacity(-1)).toBe(0);
		expect(clampNotesBackgroundOpacity(2)).toBe(1);
	});

	it("normalizes invalid values back to defaults", () => {
		expect(normalizeNotesTeleprompterSettings(null)).toEqual(DEFAULT_NOTES_TELEPROMPTER_SETTINGS);
		expect(
			normalizeNotesTeleprompterSettings({
				mode: "manual",
				fontFamily: "mono",
				fontWeight: "bold",
				lineHeight: 1.9,
				backgroundColor: "#052E16",
				textColor: "#f5f0e1",
				backgroundOpacity: 0.4,
			}),
		).toMatchObject({
			mode: "manual",
			fontFamily: "mono",
			fontWeight: "bold",
			lineHeight: 1.9,
			backgroundColor: "#052e16",
			textColor: "#f5f0e1",
			backgroundOpacity: 0.4,
		});
	});

	it("builds rgba backgrounds and font stacks", () => {
		expect(hexToRgba("#0f172a", 0.5)).toBe("rgba(15, 23, 42, 0.5)");
		expect(hexToRgba("not-a-color", 2)).toBe("rgba(11, 13, 18, 1)");
		expect(getTeleprompterFontStack("sans")).toContain("sans-serif");
		expect(getTeleprompterFontStack("serif")).toContain("serif");
		expect(getTeleprompterFontStack("mono")).toContain("monospace");
	});
});

describe("Notes content compatibility", () => {
	it("preserves HTML and converts escaped legacy plain text", () => {
		expect(loadInitialNotesContent({ getItem: () => "<p>Saved</p>" })).toBe("<p>Saved</p>");
		expect(loadInitialNotesContent({ getItem: () => "One & <two>\nThree" })).toBe(
			"<p>One &amp; &lt;two&gt;</p><p>Three</p>",
		);
	});

	it("falls back safely when content storage throws", () => {
		expect(
			loadInitialNotesContent({
				getItem: () => {
					throw new Error("denied");
				},
			}),
		).toBe("");
		expect(
			saveNotesContent("<p>Saved</p>", {
				setItem: () => {
					throw new Error("denied");
				},
			}),
		).toBe(false);
	});

	it("turns plain model replies into escaped paragraphs", () => {
		expect(plainTextToNotesHtml("第一段\n\n第二段 & <重点>")).toBe(
			"<p>第一段</p><p>第二段 &amp; &lt;重点&gt;</p>",
		);
		expect(plainTextToNotesHtml("  \n \n ")).toBe("");
		expect(plainTextToNotesHtml("a\r\nb")).toBe("<p>a</p><p>b</p>");
	});

	it("recognizes empty note documents", () => {
		expect(isEmptyNotesHtml("<p></p>")).toBe(true);
		expect(isEmptyNotesHtml("<p>&nbsp;</p>")).toBe(true);
		expect(isEmptyNotesHtml("")).toBe(true);
		expect(isEmptyNotesHtml("<p>Hello</p>")).toBe(false);
	});
});

describe("Notes teleprompter frame math", () => {
	it("initializes and resets without moving for invalid or backward timestamps", () => {
		expect(getTeleprompterFrame(null, 100)).toEqual({
			elapsedMs: 0,
			nextTimestamp: 100,
		});
		expect(getTeleprompterFrame(100, Number.NaN)).toEqual({
			elapsedMs: 0,
			nextTimestamp: null,
		});
		expect(getTeleprompterFrame(100, 90)).toEqual({
			elapsedMs: 0,
			nextTimestamp: 90,
		});
	});

	it("clamps long frame gaps", () => {
		expect(getTeleprompterFrame(100, 1_000)).toEqual({
			elapsedMs: MAX_TELEPROMPTER_FRAME_MS,
			nextTimestamp: 1_000,
		});
	});

	it("advances in pixels per second without crossing the bottom", () => {
		expect(getNextTeleprompterScrollTop(10, 40, 100, 100)).toBe(14);
		expect(getNextTeleprompterScrollTop(98, 40, 100, 100)).toBe(100);
		expect(getNextTeleprompterScrollTop(Number.NaN, 40, -1, 100)).toBe(0);
	});

	it("allows voice-scaled speeds below the manual minimum", () => {
		expect(getNextTeleprompterScrollTopForSpeed(10, 3.5, 100, 100)).toBeCloseTo(10.35);
		expect(getNextTeleprompterScrollTopForSpeed(10, 0, 100, 100)).toBe(10);
		expect(getNextTeleprompterScrollTopForSpeed(10, -5, 100, 100)).toBe(10);
	});
});

describe("Notes follow-voice scrolling", () => {
	it("computes the microphone RMS level", () => {
		expect(getRmsLevel([])).toBe(0);
		expect(getRmsLevel([0, 0, 0, 0])).toBe(0);
		expect(getRmsLevel([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
	});

	it("holds still in silence and scales with voice level", () => {
		expect(getFollowSpeechFactor(Number.NaN)).toBe(0);
		expect(getFollowSpeechFactor(0)).toBe(0);
		expect(getFollowSpeechFactor(TELEPROMPTER_FOLLOW_THRESHOLD)).toBe(0);

		const soft = getFollowSpeechFactor(TELEPROMPTER_FOLLOW_THRESHOLD + 0.001);
		expect(soft).toBeGreaterThan(TELEPROMPTER_FOLLOW_MIN_FACTOR);
		const loud = getFollowSpeechFactor(TELEPROMPTER_FOLLOW_FULL_LEVEL);
		expect(loud).toBeCloseTo(TELEPROMPTER_FOLLOW_MAX_FACTOR);
		expect(getFollowSpeechFactor(TELEPROMPTER_FOLLOW_FULL_LEVEL * 3)).toBeCloseTo(
			TELEPROMPTER_FOLLOW_MAX_FACTOR,
		);
	});

	it("paces volume-follow scrolling by line height and the visible speed setting", () => {
		expect(getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL)).toBeCloseTo(
			24 * TELEPROMPTER_VOLUME_FOLLOW_LINES_PER_SECOND * TELEPROMPTER_FOLLOW_MAX_FACTOR,
		);
		expect(getFollowVolumeScrollSpeed(32, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL)).toBeCloseTo(
			2 * getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL),
		);
		expect(getFollowVolumeScrollSpeed(16, 1.5, 0)).toBe(0);
		expect(getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL)).toBeLessThan(10);
		expect(getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL, 80)).toBeCloseTo(
			2 * getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL),
		);
		expect(getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL, 20)).toBeCloseTo(
			0.5 * getFollowVolumeScrollSpeed(16, 1.5, TELEPROMPTER_FOLLOW_FULL_LEVEL),
		);
	});

	it("paces the visual cursor quickly and accelerates when far behind", () => {
		expect(getFollowCursorSpeed(1, 4)).toBe(FOLLOW_CURSOR_VISUAL_FLOOR_RATE);
		expect(getFollowCursorSpeed(4, 4)).toBeGreaterThan(getFollowCursorSpeed(1, 4));
		expect(getFollowCursorSpeed(1_000, 4)).toBe(FOLLOW_CURSOR_MAX_RATE);
		expect(getFollowCursorSpeed(4, Number.NaN)).toBe(getFollowCursorSpeed(4, undefined) as number);
	});

	it("advances the visual cursor without passing the target", () => {
		expect(advanceFollowCursor(2, 6, 100, 4)).toBeCloseTo(4);
		expect(advanceFollowCursor(5.9, 6, 100, 4)).toBe(6);
		expect(advanceFollowCursor(6, 6, 100, 4)).toBe(6);
		expect(advanceFollowCursor(6, 2, 100, 4)).toBe(2);
		expect(advanceFollowCursor(2, 6, Number.NaN, 4)).toBe(2);
	});

	it("computes a bounded speculative highlight lead from latency and speaking rate", () => {
		expect(getFollowSpeculativeLead(4, 0, 0)).toBe(0);
		expect(getFollowSpeculativeLead(4, 500, 0)).toBeCloseTo(1.6);
		expect(getFollowSpeculativeLead(4, 5_000, 5_000)).toBe(FOLLOW_MAX_SPECULATIVE_TOKENS);
		expect(getFollowSpeculativeLead(Number.NaN, 500, 0)).toBeCloseTo(1.6);
		expect(getFollowSpeculativeLead(4, Number.NaN, Number.NaN)).toBe(0);
	});

	it("caps plausible cursor advances by the amount of new speech", () => {
		expect(getPlausibleFollowAdvance(0)).toBe(4);
		expect(getPlausibleFollowAdvance(500)).toBe(7);
		expect(getPlausibleFollowAdvance(1_000)).toBe(12);
		expect(getPlausibleFollowAdvance(Number.NaN)).toBe(4);
	});
});

describe("Notes teleprompter scroll position tracking", () => {
	it("keeps the tracked sub-pixel position when the DOM only rounds it", () => {
		const tracked = 12.4;
		expect(resolveTeleprompterPosition(tracked, Math.floor(tracked))).toBe(tracked);
		expect(resolveTeleprompterPosition(tracked, tracked + TELEPROMPTER_SCROLL_TOLERANCE_PX)).toBe(
			tracked,
		);
	});

	it("hands control back to the DOM once the reader scrolls by hand", () => {
		expect(resolveTeleprompterPosition(12.4, 300)).toBe(300);
		expect(resolveTeleprompterPosition(300, 12.4)).toBe(12.4);
	});

	it("falls back safely for unusable inputs", () => {
		expect(resolveTeleprompterPosition(12.4, Number.NaN)).toBe(12.4);
		expect(resolveTeleprompterPosition(Number.NaN, 12.4)).toBe(12.4);
		expect(resolveTeleprompterPosition(Number.NaN, Number.NaN)).toBe(0);
		expect(resolveTeleprompterPosition(-5, -5)).toBe(0);
	});

	it("reports the end only when there is something to scroll", () => {
		expect(isAtTeleprompterEnd(100, 100)).toBe(true);
		expect(isAtTeleprompterEnd(100 - TELEPROMPTER_SCROLL_TOLERANCE_PX, 100)).toBe(true);
		expect(isAtTeleprompterEnd(50, 100)).toBe(false);

		// A note that fits the window has nowhere to go — playback stays armed instead of
		// snapping straight back to paused.
		expect(isAtTeleprompterEnd(0, 0)).toBe(false);
		expect(isAtTeleprompterEnd(0, Number.NaN)).toBe(false);
	});

	it("derives the scrollable distance without going negative", () => {
		expect(getMaxScrollTop({ scrollHeight: 200, clientHeight: 100 })).toBe(100);
		expect(getMaxScrollTop({ scrollHeight: 100, clientHeight: 100 })).toBe(0);
		expect(getMaxScrollTop({ scrollHeight: 50, clientHeight: 100 })).toBe(0);
	});

	it("maps vertical text directions to the horizontal scroll axis", () => {
		const element = {
			scrollTop: 24,
			scrollLeft: -120,
			scrollHeight: 800,
			clientHeight: 300,
			scrollWidth: 1000,
			clientWidth: 400,
		};
		expect(isVerticalTeleprompterDirection("horizontal-ltr")).toBe(false);
		expect(isVerticalTeleprompterDirection("horizontal-rtl")).toBe(false);
		expect(isVerticalTeleprompterDirection("vertical-rl")).toBe(true);
		expect(isVerticalTeleprompterDirection("vertical-lr")).toBe(true);
		expect(getTeleprompterScrollPosition(element, "horizontal-ltr")).toBe(24);
		expect(getTeleprompterScrollPosition(element, "horizontal-rtl")).toBe(24);
		expect(getTeleprompterScrollPosition(element, "vertical-rl")).toBe(120);
		expect(getTeleprompterMaxScroll(element, "horizontal-ltr")).toBe(500);
		expect(getTeleprompterMaxScroll(element, "vertical-rl")).toBe(600);
		expect(getTeleprompterMaxScroll(element, "vertical-lr")).toBe(600);

		setTeleprompterScrollPosition(element, 90, "horizontal-rtl");
		expect(element.scrollTop).toBe(90);
		setTeleprompterScrollPosition(element, 90, "vertical-rl");
		expect(element.scrollLeft).toBe(-90);
		expect(getTeleprompterScrollPosition(element, "vertical-rl")).toBe(90);
		setTeleprompterScrollPosition(element, 90, "vertical-lr");
		expect(element.scrollLeft).toBe(90);
		expect(getTeleprompterScrollPosition(element, "vertical-lr")).toBe(90);
	});
});

describe("follow-mode word tracking", () => {
	it("splits each CJK character and each Latin word into its own token", () => {
		const text = "早安，hello world 2026!";
		expect(getTeleprompterWords(text).map(({ start, end }) => text.slice(start, end))).toEqual([
			"早",
			"安",
			"hello",
			"world",
			"2026",
		]);
	});

	it("finds the word crossing the reading line and clamps at the end", () => {
		const words = [
			{ top: 32, bottom: 72 },
			{ top: 32, bottom: 72 },
			{ top: 90, bottom: 130 },
		];
		expect(findTeleprompterWordIndex(words, 40)).toBe(0);
		expect(findTeleprompterWordIndex(words, 80)).toBe(2);
		expect(findTeleprompterWordIndex(words, 500)).toBe(2);
		expect(findTeleprompterWordIndex([], 40)).toBe(-1);
	});
});
