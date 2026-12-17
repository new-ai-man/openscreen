import { describe, expect, it, vi } from "vitest";
import {
	clampNotesBackgroundOpacity,
	clampNotesFontSize,
	clampNotesLineHeight,
	clampTeleprompterSpeed,
	DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
	getFollowSpeechFactor,
	getMaxScrollTop,
	getNextTeleprompterScrollTop,
	getNextTeleprompterScrollTopForSpeed,
	getRmsLevel,
	getTeleprompterFontStack,
	getTeleprompterFrame,
	hexToRgba,
	isAtTeleprompterEnd,
	isEmptyNotesHtml,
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
	TELEPROMPTER_FOLLOW_FULL_LEVEL,
	TELEPROMPTER_FOLLOW_MAX_FACTOR,
	TELEPROMPTER_FOLLOW_MIN_FACTOR,
	TELEPROMPTER_FOLLOW_THRESHOLD,
	TELEPROMPTER_SCROLL_TOLERANCE_PX,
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
			mirrored: true,
			isPlaying: true,
		});
		expect(loadNotesTeleprompterSettings({ getItem: () => stored })).toEqual({
			mode: "constant",
			speed: MAX_TELEPROMPTER_SPEED,
			fontSize: MIN_NOTES_FONT_SIZE,
			fontFamily: "sans",
			fontWeight: "normal",
			lineHeight: MAX_NOTES_LINE_HEIGHT,
			backgroundColor: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.backgroundColor,
			backgroundOpacity: 1,
			textColor: "#abcdef",
			mirrored: true,
		});
	});

	it("keeps legacy speed/font/mirror settings and fills new appearance defaults", () => {
		const stored = JSON.stringify({ speed: 70, fontSize: 24, mirrored: true });
		expect(loadNotesTeleprompterSettings({ getItem: () => stored })).toEqual({
			...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
			speed: 70,
			fontSize: 24,
			mirrored: true,
		});
	});

	it("round-trips every setting", () => {
		const settings = {
			mode: "follow" as const,
			speed: 70,
			fontSize: 24,
			fontFamily: "serif" as const,
			fontWeight: "bold" as const,
			lineHeight: 1.8,
			backgroundColor: "#0f172a",
			backgroundOpacity: 0.6,
			textColor: "#fbbf24",
			mirrored: true,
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
});
