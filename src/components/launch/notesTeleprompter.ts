export const NOTES_TELEPROMPTER_STORAGE_KEY = "notesTeleprompterSettings";

export const MIN_TELEPROMPTER_SPEED = 10;
export const MAX_TELEPROMPTER_SPEED = 100;
export const TELEPROMPTER_SPEED_STEP = 10;

export const MIN_NOTES_FONT_SIZE = 14;
export const MAX_NOTES_FONT_SIZE = 96;
export const NOTES_FONT_SIZE_STEP = 2;

export const MIN_NOTES_LINE_HEIGHT = 1.1;
export const MAX_NOTES_LINE_HEIGHT = 2.4;
export const NOTES_LINE_HEIGHT_STEP = 0.1;

export const MAX_TELEPROMPTER_FRAME_MS = 100;

/** Where follow mode anchors the word being read, measured down from the scroll viewport top. */
export const TELEPROMPTER_FOCUS_LINE_PX = 64;

/** How many tokens after the current one are marked as coming up. */
export const TELEPROMPTER_NEXT_WORD_COUNT = 10;

/**
 * Tokens the follow highlighter steps through: every CJK character on its own (Chinese
 * has no spaces), and each run of Latin letters/digits as one word.
 */
export function getTeleprompterWords(text: string): Array<{ start: number; end: number }> {
	const pattern =
		/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]|[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
	const words: Array<{ start: number; end: number }> = [];
	let match: RegExpExecArray | null = pattern.exec(text);
	while (match !== null) {
		words.push({ start: match.index, end: match.index + match[0].length });
		match = pattern.exec(text);
	}
	return words;
}

export type TeleprompterWordBox = { top: number; bottom: number };

/**
 * Index of the word crossing `readingLine` (content coordinates), which is the first word
 * whose bottom edge is below the line. Once the line is past every word, the last one stays
 * current; an empty script has none.
 */
export function findTeleprompterWordIndex(
	words: readonly TeleprompterWordBox[],
	readingLine: number,
): number {
	if (words.length === 0) {
		return -1;
	}
	for (let index = 0; index < words.length; index += 1) {
		if (words[index].bottom > readingLine) {
			return index;
		}
	}
	return words.length - 1;
}

/**
 * How far the DOM scroll position may drift from the tracked one before the DOM wins.
 * Also the slack used to decide the teleprompter has reached the bottom.
 */
export const TELEPROMPTER_SCROLL_TOLERANCE_PX = 1;

/**
 * Voice-gated scrolling: below the threshold the microphone is treated as silence and
 * the teleprompter holds still. Between the threshold and the full level the scroll
 * speed ramps from `MIN_FACTOR` to `MAX_FACTOR` times the chosen speed, so a louder
 * voice reads a little faster without ever running away.
 */
export const TELEPROMPTER_FOLLOW_THRESHOLD = 0.015;
export const TELEPROMPTER_FOLLOW_FULL_LEVEL = 0.09;
export const TELEPROMPTER_FOLLOW_MIN_FACTOR = 0.35;
export const TELEPROMPTER_FOLLOW_MAX_FACTOR = 1.25;

export type TeleprompterMode = "follow" | "constant" | "manual";
export const TELEPROMPTER_MODES: readonly TeleprompterMode[] = ["follow", "constant", "manual"];
export const DEFAULT_TELEPROMPTER_MODE: TeleprompterMode = "constant";

/**
 * How follow mode advances:
 * - `speech`: local speech recognition aligns recognized words to the script and highlights
 *   the current word (accurate, but loads the STT model and costs more CPU/GPU);
 * - `volume`: only maps microphone volume to scroll speed (no model, no recognition requests;
 *   the light option for lower-end machines or when recognition feels too heavy).
 */
export type TeleprompterFollowDriver = "speech" | "volume";
export const TELEPROMPTER_FOLLOW_DRIVERS: readonly TeleprompterFollowDriver[] = [
	"speech",
	"volume",
];
export const DEFAULT_TELEPROMPTER_FOLLOW_DRIVER: TeleprompterFollowDriver = "speech";

export type TeleprompterFontFamily = "sans" | "serif" | "mono";
export const TELEPROMPTER_FONT_FAMILIES: readonly TeleprompterFontFamily[] = [
	"sans",
	"serif",
	"mono",
];

export type TeleprompterFontWeight = "normal" | "bold";

export type TeleprompterTextDirection =
	| "horizontal-ltr"
	| "horizontal-rtl"
	| "vertical-rl"
	| "vertical-lr";

export const TELEPROMPTER_TEXT_DIRECTIONS: readonly TeleprompterTextDirection[] = [
	"horizontal-ltr",
	"horizontal-rtl",
	"vertical-rl",
	"vertical-lr",
];
export const DEFAULT_TELEPROMPTER_TEXT_DIRECTION: TeleprompterTextDirection = "horizontal-ltr";

export function isVerticalTeleprompterDirection(direction: TeleprompterTextDirection): boolean {
	return direction === "vertical-rl" || direction === "vertical-lr";
}

export const TELEPROMPTER_FONT_STACKS: Record<TeleprompterFontFamily, string> = {
	sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif',
	serif: 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif',
	mono: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
};

export const DEFAULT_NOTES_BACKGROUND_COLOR = "#0b0d12";
export const DEFAULT_NOTES_TEXT_COLOR = "#ffffff";
export const DEFAULT_NOTES_BACKGROUND_OPACITY = 0.88;

export type NotesTeleprompterSettings = {
	mode: TeleprompterMode;
	followDriver: TeleprompterFollowDriver;
	speed: number;
	fontSize: number;
	fontFamily: TeleprompterFontFamily;
	fontWeight: TeleprompterFontWeight;
	lineHeight: number;
	backgroundColor: string;
	backgroundOpacity: number;
	textColor: string;
	textDirection: TeleprompterTextDirection;
};

export const DEFAULT_NOTES_TELEPROMPTER_SETTINGS: NotesTeleprompterSettings = {
	mode: DEFAULT_TELEPROMPTER_MODE,
	followDriver: DEFAULT_TELEPROMPTER_FOLLOW_DRIVER,
	speed: 40,
	fontSize: 16,
	fontFamily: "sans",
	fontWeight: "normal",
	lineHeight: 1.5,
	backgroundColor: DEFAULT_NOTES_BACKGROUND_COLOR,
	backgroundOpacity: DEFAULT_NOTES_BACKGROUND_OPACITY,
	textColor: DEFAULT_NOTES_TEXT_COLOR,
	textDirection: DEFAULT_TELEPROMPTER_TEXT_DIRECTION,
};

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "setItem">;

const HEX_COLOR_PATTERN = /^#([0-9a-f]{6})$/i;

function clampNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}

	return Math.min(maximum, Math.max(minimum, value));
}

function normalizeHexColor(value: unknown, fallback: string): string {
	if (typeof value !== "string") {
		return fallback;
	}

	const trimmed = value.trim();
	return HEX_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function clampTeleprompterSpeed(value: number): number {
	return clampNumber(
		value,
		DEFAULT_NOTES_TELEPROMPTER_SETTINGS.speed,
		MIN_TELEPROMPTER_SPEED,
		MAX_TELEPROMPTER_SPEED,
	);
}

export function clampNotesFontSize(value: number): number {
	return clampNumber(
		value,
		DEFAULT_NOTES_TELEPROMPTER_SETTINGS.fontSize,
		MIN_NOTES_FONT_SIZE,
		MAX_NOTES_FONT_SIZE,
	);
}

export function clampNotesLineHeight(value: number): number {
	const clamped = clampNumber(
		value,
		DEFAULT_NOTES_TELEPROMPTER_SETTINGS.lineHeight,
		MIN_NOTES_LINE_HEIGHT,
		MAX_NOTES_LINE_HEIGHT,
	);
	return Math.round(clamped * 10) / 10;
}

export function clampNotesBackgroundOpacity(value: number): number {
	return clampNumber(value, DEFAULT_NOTES_TELEPROMPTER_SETTINGS.backgroundOpacity, 0, 1);
}

export function normalizeNotesTeleprompterSettings(value: unknown): NotesTeleprompterSettings {
	if (!value || typeof value !== "object") {
		return { ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS };
	}

	// `mirrored` was the old boolean switch; a stored `true` migrates to right-to-left reading.
	const candidate = value as Partial<NotesTeleprompterSettings> & { mirrored?: unknown };
	const textDirection = TELEPROMPTER_TEXT_DIRECTIONS.includes(
		candidate.textDirection as TeleprompterTextDirection,
	)
		? (candidate.textDirection as TeleprompterTextDirection)
		: candidate.mirrored === true
			? "horizontal-rtl"
			: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.textDirection;
	return {
		mode: TELEPROMPTER_MODES.includes(candidate.mode as TeleprompterMode)
			? (candidate.mode as TeleprompterMode)
			: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.mode,
		followDriver: TELEPROMPTER_FOLLOW_DRIVERS.includes(
			candidate.followDriver as TeleprompterFollowDriver,
		)
			? (candidate.followDriver as TeleprompterFollowDriver)
			: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.followDriver,
		speed: clampTeleprompterSpeed(candidate.speed ?? Number.NaN),
		fontSize: clampNotesFontSize(candidate.fontSize ?? Number.NaN),
		fontFamily: TELEPROMPTER_FONT_FAMILIES.includes(candidate.fontFamily as TeleprompterFontFamily)
			? (candidate.fontFamily as TeleprompterFontFamily)
			: DEFAULT_NOTES_TELEPROMPTER_SETTINGS.fontFamily,
		fontWeight:
			candidate.fontWeight === "bold" ? "bold" : DEFAULT_NOTES_TELEPROMPTER_SETTINGS.fontWeight,
		lineHeight: clampNotesLineHeight(candidate.lineHeight ?? Number.NaN),
		backgroundColor: normalizeHexColor(
			candidate.backgroundColor,
			DEFAULT_NOTES_TELEPROMPTER_SETTINGS.backgroundColor,
		),
		backgroundOpacity: clampNotesBackgroundOpacity(candidate.backgroundOpacity ?? Number.NaN),
		textColor: normalizeHexColor(
			candidate.textColor,
			DEFAULT_NOTES_TELEPROMPTER_SETTINGS.textColor,
		),
		textDirection,
	};
}

export function loadNotesTeleprompterSettings(
	storage: ReadableStorage = localStorage,
): NotesTeleprompterSettings {
	try {
		const stored = storage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY);
		return stored
			? normalizeNotesTeleprompterSettings(JSON.parse(stored))
			: { ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS };
	} catch {
		return { ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS };
	}
}

export function saveNotesTeleprompterSettings(
	settings: NotesTeleprompterSettings,
	storage: WritableStorage = localStorage,
): boolean {
	try {
		storage.setItem(
			NOTES_TELEPROMPTER_STORAGE_KEY,
			JSON.stringify(normalizeNotesTeleprompterSettings(settings)),
		);
		return true;
	} catch {
		return false;
	}
}

export function loadInitialNotesContent(storage: ReadableStorage = localStorage): string {
	let stored: string | null;
	try {
		stored = storage.getItem("notes");
	} catch {
		return "";
	}

	if (!stored) {
		return "";
	}

	// Notes saved before Tiptap were plain text; wrap so StarterKit can parse them.
	if (!stored.trim().startsWith("<")) {
		const escaped = stored.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
		return `<p>${escaped.replace(/\n/g, "</p><p>")}</p>`;
	}

	return stored;
}

export function saveNotesContent(html: string, storage: WritableStorage = localStorage): boolean {
	try {
		storage.setItem("notes", html);
		return true;
	} catch {
		return false;
	}
}

export function getTeleprompterFontStack(family: TeleprompterFontFamily): string {
	return TELEPROMPTER_FONT_STACKS[family] ?? TELEPROMPTER_FONT_STACKS.sans;
}

export function hexToRgba(hex: string, alpha: number): string {
	const normalized = normalizeHexColor(hex, DEFAULT_NOTES_BACKGROUND_COLOR);
	const red = Number.parseInt(normalized.slice(1, 3), 16);
	const green = Number.parseInt(normalized.slice(3, 5), 16);
	const blue = Number.parseInt(normalized.slice(5, 7), 16);
	const safeAlpha = clampNotesBackgroundOpacity(alpha);
	return `rgba(${red}, ${green}, ${blue}, ${safeAlpha})`;
}

export function getNextTeleprompterScrollTopForSpeed(
	currentScrollTop: number,
	pixelsPerSecond: number,
	elapsedMs: number,
	maxScrollTop: number,
): number {
	const safeCurrent = Number.isFinite(currentScrollTop) ? Math.max(0, currentScrollTop) : 0;
	const safeMaximum = Number.isFinite(maxScrollTop) ? Math.max(0, maxScrollTop) : 0;
	const safeElapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
	const safeSpeed = Number.isFinite(pixelsPerSecond) ? Math.max(0, pixelsPerSecond) : 0;
	const distance = (safeSpeed * safeElapsed) / 1_000;

	return Math.min(safeMaximum, safeCurrent + distance);
}

export function getNextTeleprompterScrollTop(
	currentScrollTop: number,
	speed: number,
	elapsedMs: number,
	maxScrollTop: number,
): number {
	return getNextTeleprompterScrollTopForSpeed(
		currentScrollTop,
		clampTeleprompterSpeed(speed),
		elapsedMs,
		maxScrollTop,
	);
}

export function getRmsLevel(samples: ArrayLike<number>): number {
	if (!samples || samples.length === 0) {
		return 0;
	}

	let sum = 0;
	for (let index = 0; index < samples.length; index++) {
		const sample = samples[index];
		if (typeof sample === "number" && Number.isFinite(sample)) {
			sum += sample * sample;
		}
	}

	return Math.sqrt(sum / samples.length);
}

export function getFollowSpeechFactor(level: number): number {
	if (!Number.isFinite(level) || level <= TELEPROMPTER_FOLLOW_THRESHOLD) {
		return 0;
	}

	const span = TELEPROMPTER_FOLLOW_FULL_LEVEL - TELEPROMPTER_FOLLOW_THRESHOLD;
	const progress = Math.min(1, (level - TELEPROMPTER_FOLLOW_THRESHOLD) / span);
	return (
		TELEPROMPTER_FOLLOW_MIN_FACTOR +
		progress * (TELEPROMPTER_FOLLOW_MAX_FACTOR - TELEPROMPTER_FOLLOW_MIN_FACTOR)
	);
}

/** Lines of script per second at full voice — paced for reading aloud, not skimming. */
export const TELEPROMPTER_VOLUME_FOLLOW_LINES_PER_SECOND = 0.16;

/**
 * Volume-follow scroll speed in px/s: paced against the rendered line height and scaled
 * relative to the speed setting's default, so the visible speed control stays meaningful
 * without letting the default setting race through the script.
 */
export function getFollowVolumeScrollSpeed(
	fontSize: number,
	lineHeight: number,
	level: number,
	speed: number = DEFAULT_NOTES_TELEPROMPTER_SETTINGS.speed,
): number {
	const factor = getFollowSpeechFactor(level);
	const lineHeightPx = fontSize * lineHeight;
	if (factor <= 0 || !Number.isFinite(lineHeightPx) || lineHeightPx <= 0) {
		return 0;
	}
	const speedScale = clampTeleprompterSpeed(speed) / DEFAULT_NOTES_TELEPROMPTER_SETTINGS.speed;
	return lineHeightPx * TELEPROMPTER_VOLUME_FOLLOW_LINES_PER_SECOND * factor * speedScale;
}

export const FOLLOW_CURSOR_DEFAULT_RATE = 4;
export const FOLLOW_CURSOR_MIN_RATE = 1.5;
/** Floor for the displayed cursor so a batch never crawls at reading speed and adds lag. */
export const FOLLOW_CURSOR_VISUAL_FLOOR_RATE = 8;
export const FOLLOW_CURSOR_MAX_RATE = 40;
export const FOLLOW_CURSOR_CATCHUP_ACCELERATION = 4;

/** Voice activity is treated as ongoing for this long after the last above-threshold batch. */
export const FOLLOW_VOICE_HOLD_MS = 240;
/** Speculative lead stops growing when the last recognition result is older than this. */
export const FOLLOW_RESULT_FRESH_MS = 3_000;
/** Cap for the speculative visual lead that compensates recognition latency. */
export const FOLLOW_MAX_SPECULATIVE_TOKENS = 3;
export const FOLLOW_SPECULATION_FACTOR = 0.8;

/**
 * Shared state written by the speech tracker and read by the highlight animator to hide
 * recognition latency: while the reader is still speaking, the highlight can lead the last
 * confirmed cursor by roughly `rate * recognition latency` tokens.
 */
export interface FollowSpeechState {
	/** Clock time (ms, same timebase as `getFollowClockMs`) of the last voice-active batch. */
	lastVoiceAt: number;
	/** Clock time of the last accepted recognition result. */
	lastResultAt: number;
	/** Duration of the last recognition request in ms. */
	latencyMs: number;
}

export function getFollowClockMs(): number {
	return typeof performance !== "undefined" && typeof performance.now === "function"
		? performance.now()
		: Date.now();
}

/**
 * Visual cursor speed in tokens per second. Results from the recogniser arrive in batches,
 * so the highlight glides through the newly matched tokens instead of jumping; the floor
 * and acceleration keep that sweep short (~100–150 ms) so smoothing adds almost no lag.
 */
export function getFollowCursorSpeed(gap: number, baseRate?: number): number {
	const safeBase =
		typeof baseRate === "number" && Number.isFinite(baseRate) && baseRate > 0
			? Math.min(14, Math.max(FOLLOW_CURSOR_MIN_RATE, baseRate))
			: FOLLOW_CURSOR_DEFAULT_RATE;
	const safeGap = Number.isFinite(gap) ? Math.max(0, gap) : 0;
	const speed =
		Math.max(FOLLOW_CURSOR_VISUAL_FLOOR_RATE, safeBase) +
		Math.max(0, safeGap - 1) * FOLLOW_CURSOR_CATCHUP_ACCELERATION;
	return Math.min(FOLLOW_CURSOR_MAX_RATE, speed);
}

/** Advance the visual cursor toward `target` for one frame; never passes the target. */
export function advanceFollowCursor(
	position: number,
	target: number,
	elapsedMs: number,
	baseRate?: number,
): number {
	const safePosition = Number.isFinite(position) ? Math.max(0, position) : 0;
	const safeTarget = Number.isFinite(target) ? Math.max(0, target) : 0;
	if (safeTarget <= safePosition) {
		return safeTarget;
	}
	const safeElapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
	const speed = getFollowCursorSpeed(safeTarget - safePosition, baseRate);
	return Math.min(safeTarget, safePosition + (speed * safeElapsed) / 1000);
}

/** Upper bound on tokens an average speaker can produce per second (used for sanity caps). */
export const FOLLOW_MAX_TOKENS_PER_SECOND = 10;

/**
 * Largest normal cursor advance new speech can plausibly justify. A larger jump with an
 * alignment starting at the cursor is treated as a transcription artifact (for example
 * Whisper echoing the prompt) rather than real reading progress.
 */
export function getPlausibleFollowAdvance(freshSpeechMs: number): number {
	const safeMs = Number.isFinite(freshSpeechMs) ? Math.max(0, freshSpeechMs) : 0;
	return Math.max(4, Math.ceil((safeMs / 1000) * FOLLOW_MAX_TOKENS_PER_SECOND) + 2);
}

/**
 * Speculative lead (in tokens) added ahead of the confirmed cursor while the reader is
 * speaking. It compensates the recognition request's latency plus the time waited since the
 * last result, bounded so a slow round cannot run away ahead of the actual speech.
 */
export function getFollowSpeculativeLead(
	rate: number,
	latencyMs: number,
	sinceResultMs: number,
): number {
	const safeRate =
		typeof rate === "number" && Number.isFinite(rate) && rate > 0
			? Math.min(14, Math.max(FOLLOW_CURSOR_MIN_RATE, rate))
			: FOLLOW_CURSOR_DEFAULT_RATE;
	const latencySec = Math.min(0.9, Math.max(0, Number.isFinite(latencyMs) ? latencyMs : 0) / 1000);
	const sinceSec = Math.max(0, Number.isFinite(sinceResultMs) ? sinceResultMs : 0) / 1000;
	return Math.min(
		FOLLOW_MAX_SPECULATIVE_TOKENS,
		safeRate * (latencySec + sinceSec) * FOLLOW_SPECULATION_FACTOR,
	);
}

export function escapeNotesText(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function plainTextToNotesHtml(text: string): string {
	const lines = text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0);

	return lines.map((line) => `<p>${escapeNotesText(line)}</p>`).join("");
}

export function isEmptyNotesHtml(html: string): boolean {
	return (
		html
			.replace(/<[^>]*>/g, "")
			.replace(/&nbsp;/gi, " ")
			.trim().length === 0
	);
}

export type TeleprompterFrame = {
	elapsedMs: number;
	nextTimestamp: number | null;
};

export function getTeleprompterFrame(
	previousTimestamp: number | null,
	currentTimestamp: number,
): TeleprompterFrame {
	if (!Number.isFinite(currentTimestamp)) {
		return { elapsedMs: 0, nextTimestamp: null };
	}

	if (
		previousTimestamp === null ||
		!Number.isFinite(previousTimestamp) ||
		currentTimestamp <= previousTimestamp
	) {
		return { elapsedMs: 0, nextTimestamp: currentTimestamp };
	}

	return {
		elapsedMs: Math.min(currentTimestamp - previousTimestamp, MAX_TELEPROMPTER_FRAME_MS),
		nextTimestamp: currentTimestamp,
	};
}

/**
 * Playback tracks its own fractional position instead of reading `scrollTop` back every
 * frame: at the slowest speed a frame advances ~0.17px, and an engine that snaps scroll
 * offsets to whole pixels would round that away, stalling the teleprompter outright.
 * The DOM still wins once it drifts beyond the tolerance, so scrolling by hand mid-playback
 * moves the teleprompter rather than fighting it.
 */
export function resolveTeleprompterPosition(
	trackedPosition: number,
	actualScrollTop: number,
): number {
	if (!Number.isFinite(actualScrollTop)) {
		return Number.isFinite(trackedPosition) ? Math.max(0, trackedPosition) : 0;
	}

	if (!Number.isFinite(trackedPosition)) {
		return Math.max(0, actualScrollTop);
	}

	const drift = Math.abs(actualScrollTop - trackedPosition);
	return Math.max(0, drift > TELEPROMPTER_SCROLL_TOLERANCE_PX ? actualScrollTop : trackedPosition);
}

/**
 * Content that fits the window is never "at the end" — it has nowhere to scroll, so
 * playback stays armed and starts moving as soon as the note grows past the viewport.
 */
export function isAtTeleprompterEnd(scrollTop: number, maxScrollTop: number): boolean {
	if (!Number.isFinite(maxScrollTop) || maxScrollTop <= 0) {
		return false;
	}

	const safeScrollTop = Number.isFinite(scrollTop) ? scrollTop : 0;
	return safeScrollTop >= maxScrollTop - TELEPROMPTER_SCROLL_TOLERANCE_PX;
}

export function getMaxScrollTop(
	element: Pick<HTMLElement, "scrollHeight" | "clientHeight">,
): number {
	return Math.max(0, element.scrollHeight - element.clientHeight);
}

/**
 * Progress along the reading axis. Horizontal text scrolls on `scrollTop`; vertical text
 * scrolls on `scrollLeft`, and `vertical-rl` grows negatively in Chromium, so its progress
 * is the negated offset to keep every direction moving from 0 to the maximum.
 */
export function getTeleprompterScrollPosition(
	element: Pick<HTMLElement, "scrollTop" | "scrollLeft">,
	direction: TeleprompterTextDirection,
): number {
	if (direction === "vertical-rl") {
		return Math.max(0, -element.scrollLeft);
	}
	if (direction === "vertical-lr") {
		return Math.max(0, element.scrollLeft);
	}
	return Math.max(0, element.scrollTop);
}

export function setTeleprompterScrollPosition(
	element: Pick<HTMLElement, "scrollTop" | "scrollLeft">,
	position: number,
	direction: TeleprompterTextDirection,
): void {
	const target = Number.isFinite(position) ? Math.max(0, position) : 0;
	if (direction === "vertical-rl") {
		element.scrollLeft = -target;
		return;
	}
	if (direction === "vertical-lr") {
		element.scrollLeft = target;
		return;
	}
	element.scrollTop = target;
}

export function getTeleprompterMaxScroll(
	element: Pick<HTMLElement, "scrollHeight" | "clientHeight" | "scrollWidth" | "clientWidth">,
	direction: TeleprompterTextDirection,
): number {
	if (isVerticalTeleprompterDirection(direction)) {
		return Math.max(0, element.scrollWidth - element.clientWidth);
	}
	return getMaxScrollTop(element);
}
