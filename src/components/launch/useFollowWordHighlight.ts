import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import {
	getTeleprompterMaxScroll,
	getTeleprompterScrollPosition,
	getTeleprompterWords,
	isVerticalTeleprompterDirection,
	setTeleprompterScrollPosition,
	type TeleprompterTextDirection,
} from "./notesTeleprompter";

const SPOKEN_HIGHLIGHT = "notes-spoken";
const HIDDEN_HIGHLIGHT = "notes-hidden";
const NEXT_WORD_HIGHLIGHT = "notes-next";

type HighlightRegistry = {
	set(name: string, highlight: unknown): void;
	delete(name: string): void;
};
type HighlightCtor = new (...ranges: AbstractRange[]) => unknown;

type HighlightApi = { registry: HighlightRegistry; create: HighlightCtor } | null;

/** Chromium's CSS Custom Highlight API — absent in jsdom, where this is a no-op. */
function getHighlightApi(): HighlightApi {
	const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
	const create = (globalThis as { Highlight?: HighlightCtor }).Highlight;
	if (!css?.highlights || typeof create !== "function") {
		return null;
	}
	return { registry: css.highlights, create };
}

type MeasuredWord = {
	range: Range;
	/** Position along the reading axis, in content coordinates from the block start. */
	start: number;
	end: number;
	center: number;
	text: string;
};
type MeasuredLayout = {
	words: MeasuredWord[];
	/** Word indices grouped into visual lines (or columns in vertical text), in reading order. */
	lines: number[][];
	/** Start coordinate along the reading axis for every line. */
	lineStarts: number[];
	/** Line index for every word. */
	tokenLine: number[];
};

/**
 * Word ranges with their block-axis position in the scroll content's own coordinates.
 * Horizontal text measures rows down from the content top; vertical-rl measures columns
 * leftwards from the content right edge, and vertical-lr columns rightwards from the left.
 */
function measureLayout(
	editor: Editor,
	lineHeightPx: number,
	direction: TeleprompterTextDirection,
): MeasuredLayout {
	const scrollElement = editor.view.dom;
	const doc = scrollElement.ownerDocument;
	const scrollRect = scrollElement.getBoundingClientRect();
	const vertical = isVerticalTeleprompterDirection(direction);
	const progress = getTeleprompterScrollPosition(scrollElement, direction);
	const words: MeasuredWord[] = [];
	const walker = doc.createTreeWalker(scrollElement, NodeFilter.SHOW_TEXT);
	let node = walker.nextNode();
	while (node) {
		const text = node.textContent ?? "";
		for (const { start, end } of getTeleprompterWords(text)) {
			const range = doc.createRange();
			range.setStart(node, start);
			range.setEnd(node, end);
			const rect = range.getBoundingClientRect();
			if (rect.height > 0 || rect.width > 0) {
				let axisStart: number;
				let axisEnd: number;
				if (!vertical) {
					axisStart = rect.top - scrollRect.top + progress;
					axisEnd = rect.bottom - scrollRect.top + progress;
				} else if (direction === "vertical-rl") {
					axisStart = scrollRect.right - rect.right + progress;
					axisEnd = scrollRect.right - rect.left + progress;
				} else {
					axisStart = rect.left - scrollRect.left + progress;
					axisEnd = rect.right - scrollRect.left + progress;
				}
				words.push({
					range,
					start: axisStart,
					end: axisEnd,
					center: (axisStart + axisEnd) / 2,
					text: text.slice(start, end),
				});
			}
		}
		node = walker.nextNode();
	}

	const lines: number[][] = [];
	const lineStarts: number[] = [];
	const tokenLine: number[] = [];
	const tolerance = Math.max(6, lineHeightPx * 0.5);
	for (let index = 0; index < words.length; index += 1) {
		const word = words[index];
		const lineIndex = lines.length - 1;
		if (lineIndex < 0 || Math.abs(word.center - words[lines[lineIndex][0]].center) > tolerance) {
			lines.push([index]);
			lineStarts.push(word.start);
		} else {
			lines[lineIndex].push(index);
			lineStarts[lineIndex] = Math.min(lineStarts[lineIndex], word.start);
		}
		tokenLine.push(lines.length - 1);
	}
	return { words, lines, lineStarts, tokenLine };
}

export interface FollowLayoutOptions {
	/** Next script token to read (cursor) — drives the line divider and scrolling. */
	cursor: number;
	/** Distance from the block-start edge where the current line starts (below the divider). */
	focusInsetPx: number;
	lineHeightPx: number;
	direction: TeleprompterTextDirection;
	isPlaying: boolean;
	/** Filled with the script's tokens in reading order whenever the layout is measured. */
	tokensRef: { current: string[] };
}

/**
 * Follow mode's layout tracking:
 * - measures script tokens into visual lines (shared with speech alignment through
 *   `tokensRef`);
 * - paints the line above the red divider (already read) dimmed and hides lines further
 *   back via CSS Custom Highlight API, leaving only one faded spoken line above;
 * - marks the next token with its own highlight so progress is visible word by word even
 *   before the cursor reaches the end of a line;
 * - scrolls line by line so the line being spoken sits just below the red divider.
 */
export function useFollowWordHighlight(
	editor: Editor | null,
	enabled: boolean,
	layoutKey: string,
	options: FollowLayoutOptions,
): void {
	const { cursor, focusInsetPx, lineHeightPx, direction, isPlaying, tokensRef } = options;
	const [layout, setLayout] = useState<MeasuredLayout | null>(null);

	useEffect(() => {
		// `layoutKey` is part of the dependency list on purpose: any typography/content change
		// invalidates measured line geometry, so the effect re-runs and remeasures.
		void layoutKey;
		if (!enabled || !editor) {
			setLayout(null);
			tokensRef.current = [];
			return;
		}
		const scrollElement = editor.view.dom;
		let disposed = false;
		let frame: number | null = null;
		const rebuild = () => {
			if (disposed) {
				return;
			}
			const next = measureLayout(editor, lineHeightPx, direction);
			tokensRef.current = next.words.map((word) => word.text);
			setLayout(next);
		};
		const scheduleRebuild = () => {
			if (frame === null) {
				frame = requestAnimationFrame(() => {
					frame = null;
					rebuild();
				});
			}
		};
		rebuild();
		const resizeObserver =
			typeof ResizeObserver === "function" ? new ResizeObserver(scheduleRebuild) : null;
		resizeObserver?.observe(scrollElement);
		editor.on("update", scheduleRebuild);
		const fonts = (
			scrollElement.ownerDocument as Document & { fonts?: { ready?: Promise<unknown> } }
		).fonts;
		void fonts?.ready
			?.then(() => {
				if (!disposed) {
					scheduleRebuild();
				}
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			if (frame !== null) {
				cancelAnimationFrame(frame);
			}
			resizeObserver?.disconnect();
			editor.off("update", scheduleRebuild);
			tokensRef.current = [];
		};
	}, [direction, editor, enabled, layoutKey, lineHeightPx, tokensRef]);

	const currentLineIndex =
		layout && layout.words.length > 0
			? layout.tokenLine[Math.min(Math.max(cursor, 0), layout.words.length - 1)]
			: -1;

	useEffect(() => {
		const api = getHighlightApi();
		if (!api) {
			return;
		}
		api.registry.delete(SPOKEN_HIGHLIGHT);
		api.registry.delete(HIDDEN_HIGHLIGHT);
		api.registry.delete(NEXT_WORD_HIGHLIGHT);
		if (!enabled || !layout || currentLineIndex < 0) {
			return;
		}
		const spokenLine = layout.lines[currentLineIndex - 1];
		if (spokenLine && spokenLine.length > 0) {
			api.registry.set(
				SPOKEN_HIGHLIGHT,
				new api.create(...spokenLine.map((index) => layout.words[index].range)),
			);
		}
		const earlierRanges = layout.lines
			.slice(0, Math.max(0, currentLineIndex - 1))
			.flat()
			.map((index) => layout.words[index].range);
		if (earlierRanges.length > 0) {
			api.registry.set(HIDDEN_HIGHLIGHT, new api.create(...earlierRanges));
		}
		const nextWord = layout.words[cursor];
		if (nextWord) {
			api.registry.set(NEXT_WORD_HIGHLIGHT, new api.create(nextWord.range));
		}
		return () => {
			api.registry.delete(SPOKEN_HIGHLIGHT);
			api.registry.delete(HIDDEN_HIGHLIGHT);
			api.registry.delete(NEXT_WORD_HIGHLIGHT);
		};
	}, [cursor, enabled, layout, currentLineIndex]);

	useEffect(() => {
		if (!enabled || !editor || !layout || !isPlaying || currentLineIndex < 0) {
			return;
		}
		const line = layout.lines[currentLineIndex];
		if (!line || line.length === 0) {
			return;
		}
		const scrollElement = editor.view.dom;
		const lineStart = layout.lineStarts[currentLineIndex] ?? layout.words[line[0]].start;
		let cancelled = false;
		let frame: number | null = null;
		const step = () => {
			frame = null;
			if (cancelled) {
				return;
			}
			const maximum = getTeleprompterMaxScroll(scrollElement, direction);
			const target = Math.min(Math.max(0, lineStart - focusInsetPx), maximum);
			const current = getTeleprompterScrollPosition(scrollElement, direction);
			const delta = target - current;
			if (Math.abs(delta) > 0.5) {
				setTeleprompterScrollPosition(scrollElement, current + delta * 0.28, direction);
			} else if (delta !== 0) {
				setTeleprompterScrollPosition(scrollElement, target, direction);
			}
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => {
			cancelled = true;
			if (frame !== null) {
				cancelAnimationFrame(frame);
			}
		};
	}, [direction, editor, enabled, layout, isPlaying, currentLineIndex, focusInsetPx]);
}
