import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { GripHorizontal, TriangleAlert, X } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { NotesGenerateScriptResult } from "@/lib/notesAi";
import { NotesAiPanel } from "./NotesAiPanel";
import { NotesSettingsPanel } from "./NotesSettingsPanel";
import { NotesControlDock, NotesFormatBar, NotesToolbar, NotesWindowActions } from "./NotesToolbar";
import {
	clampTeleprompterSpeed,
	type FollowSpeechState,
	getFollowVolumeScrollSpeed,
	getNextTeleprompterScrollTopForSpeed,
	getRmsLevel,
	getTeleprompterFontStack,
	getTeleprompterFrame,
	getTeleprompterMaxScroll,
	getTeleprompterScrollPosition,
	hexToRgba,
	isAtTeleprompterEnd,
	isEmptyNotesHtml,
	isVerticalTeleprompterDirection,
	loadInitialNotesContent,
	loadNotesTeleprompterSettings,
	type NotesTeleprompterSettings,
	normalizeNotesTeleprompterSettings,
	plainTextToNotesHtml,
	resolveTeleprompterPosition,
	saveNotesContent,
	saveNotesTeleprompterSettings,
	setTeleprompterScrollPosition,
	TELEPROMPTER_FOLLOW_FULL_LEVEL,
	TELEPROMPTER_SPEED_STEP,
	type TeleprompterMode,
} from "./notesTeleprompter";
import { useFollowWordHighlight } from "./useFollowWordHighlight";
import { useTeleprompterSpeechFollow } from "./useTeleprompterSpeechFollow";
import "./NotesWindow.css";

const MANUAL_SCROLL_STEP_PX = 80;
/** Height of the top drag bar (`h-7`). */
const DRAG_BAR_HEIGHT_PX = 28;
/** Gap between the drag bar and the space kept for the last spoken line. */
const DIVIDER_TOP_GAP_PX = 4;
/** Gap between the red divider and the line being spoken. */
const DIVIDER_CONTENT_GAP_PX = 4;
/** Height of the persistent follow-status banner under the drag bar. */
const FOLLOW_NOTICE_HEIGHT_PX = 30;

export function NotesWindow() {
	const { locale } = useI18n();
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const [initialContent] = useState(loadInitialNotesContent);
	const [settings, setSettings] = useState(loadNotesTeleprompterSettings);
	const [isPlaying, setIsPlaying] = useState(false);
	const [isEditing, setIsEditing] = useState(() => isEmptyNotesHtml(initialContent));
	const [hasContent, setHasContent] = useState(() => !isEmptyNotesHtml(initialContent));
	const initiallyEmpty = isEmptyNotesHtml(initialContent);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [aiOpen, setAiOpen] = useState(false);
	const [followCursor, setFollowCursor] = useState(0);
	const followCursorRef = useRef(0);
	const followTokensRef = useRef<string[]>([]);
	const followPacingRef = useRef(0);
	const followSpeechStateRef = useRef<FollowSpeechState>({
		lastVoiceAt: Number.NEGATIVE_INFINITY,
		lastResultAt: Number.NEGATIVE_INFINITY,
		latencyMs: 0,
	});
	const voiceMeterRef = useRef<HTMLDivElement>(null);
	const [sttWarming, setSttWarming] = useState(false);
	const sttPrewarmStateRef = useRef<"idle" | "checking" | "warming" | "ready" | "failed">("idle");
	const dragStateRef = useRef<{
		pointerId: number;
		startX: number;
		startY: number;
		startScroll: number;
	} | null>(null);

	// Whether the note body currently rejects edits. The teleprompter opens display-only
	// (a script being read must not be edited by a stray click); playback locks it because
	// typing makes ProseMirror scroll the caret back into view, which fights the teleprompter.
	const editingLocked = isPlaying || !isEditing;

	const editor = useEditor({
		extensions: [StarterKit],
		content: initialContent,
		autofocus: initiallyEmpty ? "end" : false,
		editable: !editingLocked,
		editorProps: {
			attributes: {
				class: "tiptap",
			},
		},
		onUpdate: ({ editor: nextEditor }) => {
			const html = nextEditor.getHTML();
			saveNotesContent(html);
			setHasContent(!isEmptyNotesHtml(html));
		},
	});

	const lineHeightPx = settings.fontSize * settings.lineHeight;
	const verticalDirection = isVerticalTeleprompterDirection(settings.textDirection);
	const followListening = settings.mode === "follow" && isPlaying;

	const setFollowCursorBoth = useCallback((index: number) => {
		followCursorRef.current = index;
		setFollowCursor(index);
	}, []);

	const { analyserRef, microphoneFailed, recognitionFailed } = useTeleprompterSpeechFollow({
		enabled: followListening,
		driver: settings.followDriver,
		tokensRef: followTokensRef,
		cursorRef: followCursorRef,
		voiceMeterRef,
		pacingRef: followPacingRef,
		speechStateRef: followSpeechStateRef,
		onAdvance: setFollowCursorBoth,
		onEnd: () => setIsPlaying(false),
	});

	// Follow mode has two drivers: speech recognition (word-level highlight) and a light
	// volume-only scroll. When speech recognition fails it falls back to the volume scroll.
	// The word-highlight hook's own line scroll must stay off then — with the cursor pinned
	// at 0 it would pull the view back to the first line every frame and freeze the fallback.
	const followDriver = settings.followDriver;
	const followSpeechMode = settings.mode === "follow" && followDriver === "speech";
	const volumeOnlyFollow = settings.mode === "follow" && followDriver === "volume";
	const followFallback =
		settings.mode === "follow" && !microphoneFailed && (volumeOnlyFollow || recognitionFailed);
	const followVisual =
		settings.mode === "follow" && !isEditing && followDriver === "speech" && !recognitionFailed;
	// The red reading line is the spatial reference in every follow driver (including
	// volume-driven and recognition fallback); only the word-level highlighting is speech-only.
	const followDividerVisible = settings.mode === "follow" && !isEditing;
	const showMicError = settings.mode === "follow" && microphoneFailed;
	const showFallbackNotice =
		followSpeechMode && isPlaying && recognitionFailed && !microphoneFailed;
	const showWarmNotice =
		followSpeechMode && isPlaying && sttWarming && !microphoneFailed && !recognitionFailed;
	const noticeVisible = showMicError || showFallbackNotice || showWarmNotice;
	const noticeOffsetPx = noticeVisible && !verticalDirection ? FOLLOW_NOTICE_HEIGHT_PX : 0;
	const dividerOffsetPx = verticalDirection
		? DIVIDER_TOP_GAP_PX + lineHeightPx
		: DRAG_BAR_HEIGHT_PX + DIVIDER_TOP_GAP_PX + lineHeightPx + noticeOffsetPx;
	const focusInsetPx = dividerOffsetPx + DIVIDER_CONTENT_GAP_PX;

	useFollowWordHighlight(
		editor,
		followVisual,
		`${settings.fontSize}|${settings.lineHeight}|${settings.fontWeight}|${settings.fontFamily}|${settings.textDirection}|${hasContent}`,
		{
			cursor: followCursor,
			focusInsetPx,
			lineHeightPx,
			direction: settings.textDirection,
			isPlaying,
			tokensRef: followTokensRef,
			pacingRef: followPacingRef,
			speechStateRef: followSpeechStateRef,
		},
	);

	// Warm the local STT model/server as soon as the teleprompter opens (when the speech
	// driver is active and the model already exists on disk). Otherwise the first Play press
	// pays for cache verification + model load + helper spawn while the user is already
	// reading. A missing model is left to the explicit download path so opening the
	// teleprompter never starts a large background download on its own.
	useEffect(() => {
		if (settings.followDriver !== "speech") {
			return;
		}
		const api = window.electronAPI?.stt;
		if (!api?.getRuntimeStatus || !api?.prepare) {
			return;
		}
		if (sttPrewarmStateRef.current === "checking" || sttPrewarmStateRef.current === "warming") {
			return;
		}
		if (sttPrewarmStateRef.current === "ready") {
			return;
		}
		if (settings.mode === "follow" && sttPrewarmStateRef.current === "failed") {
			sttPrewarmStateRef.current = "idle";
		}
		let cancelled = false;
		sttPrewarmStateRef.current = "checking";
		void (async () => {
			try {
				const status = await api.getRuntimeStatus();
				if (cancelled) {
					return;
				}
				if (!status.engine.available || !status.models.ready) {
					sttPrewarmStateRef.current = "idle";
					return;
				}
				sttPrewarmStateRef.current = "warming";
				setSttWarming(true);
				// The follow-mode stream is transcribed by the fast-pass pool; start
				// it through the shared warm-up path instead of loading the quality
				// helper as well.
				await api.warm?.();
				if (cancelled) {
					return;
				}
				sttPrewarmStateRef.current = "ready";
				setSttWarming(false);
			} catch (error) {
				if (cancelled) {
					return;
				}
				sttPrewarmStateRef.current = "failed";
				setSttWarming(false);
				console.warn("[notes] speech recognition prewarm failed:", error);
			}
		})();
		return () => {
			cancelled = true;
			setSttWarming(false);
			if (sttPrewarmStateRef.current !== "ready") {
				sttPrewarmStateRef.current = "idle";
			}
		};
	}, [settings.followDriver, settings.mode]);

	// Writing back the settings that were just loaded would create the storage key before the
	// user has touched a single control. Keying off the identity of the initial state rather
	// than a "has run once" flag keeps that true under StrictMode's double-invoked effects.
	const loadedSettingsRef = useRef(settings);
	useEffect(() => {
		if (settings === loadedSettingsRef.current) {
			return;
		}

		saveNotesTeleprompterSettings(settings);
	}, [settings]);

	// `emitUpdate: false` — the content did not change, so there is nothing to persist.
	useEffect(() => {
		editor?.setEditable(!editingLocked, false);
	}, [editor, editingLocked]);

	// Speech tracking drives follow scrolling and the voice meter. Only when it cannot run
	// (no streaming capture or no local STT engine) does the old voice-gated scroll take over.

	useEffect(() => {
		if (!isPlaying || !editor || settings.mode === "manual") {
			return;
		}
		if (settings.mode === "follow" && !followFallback) {
			return;
		}

		const scrollElement = editor.view.dom;
		const mode = settings.mode;
		const speed = settings.speed;
		const fontSize = settings.fontSize;
		const lineHeight = settings.lineHeight;
		const direction = settings.textDirection;

		// Starting from the bottom — the end of a previous run, or a manual scroll —
		// replays from the top instead of leaving the play button looking inert.
		if (
			isAtTeleprompterEnd(
				getTeleprompterScrollPosition(scrollElement, direction),
				getTeleprompterMaxScroll(scrollElement, direction),
			)
		) {
			setTeleprompterScrollPosition(scrollElement, 0, direction);
		}

		let frameId: number | null = null;
		let previousTimestamp: number | null = null;
		let position = getTeleprompterScrollPosition(scrollElement, direction);
		let samples: Float32Array<ArrayBuffer> | null = null;

		const tick = (timestamp: number) => {
			const frame = getTeleprompterFrame(previousTimestamp, timestamp);
			previousTimestamp = frame.nextTimestamp;

			if (frame.elapsedMs > 0) {
				let effectiveSpeed = speed;

				if (mode === "follow") {
					const analyser = analyserRef.current;
					let level = 0;
					if (analyser) {
						if (!samples || samples.length !== analyser.fftSize) {
							samples = new Float32Array(analyser.fftSize);
						}
						analyser.getFloatTimeDomainData(samples);
						level = getRmsLevel(samples);
					}
					effectiveSpeed = getFollowVolumeScrollSpeed(fontSize, lineHeight, level, speed);
					voiceMeterRef.current?.style.setProperty(
						"--voice-level",
						String(Math.min(1, level / TELEPROMPTER_FOLLOW_FULL_LEVEL)),
					);
				}

				if (effectiveSpeed > 0) {
					const maximumScroll = getTeleprompterMaxScroll(scrollElement, direction);
					position = getNextTeleprompterScrollTopForSpeed(
						resolveTeleprompterPosition(
							position,
							getTeleprompterScrollPosition(scrollElement, direction),
						),
						effectiveSpeed,
						frame.elapsedMs,
						maximumScroll,
					);

					if (isAtTeleprompterEnd(position, maximumScroll)) {
						setTeleprompterScrollPosition(scrollElement, maximumScroll, direction);
						setIsPlaying(false);
						return;
					}

					setTeleprompterScrollPosition(scrollElement, position, direction);
				}
			}

			frameId = requestAnimationFrame(tick);
		};

		frameId = requestAnimationFrame(tick);
		return () => {
			if (frameId !== null) {
				cancelAnimationFrame(frameId);
			}
			voiceMeterRef.current?.style.setProperty("--voice-level", "0");
		};
	}, [
		analyserRef,
		editor,
		followFallback,
		isPlaying,
		settings.mode,
		settings.speed,
		settings.fontSize,
		settings.lineHeight,
		settings.textDirection,
	]);

	const scrollToTop = useCallback(() => {
		if (!editor) {
			return;
		}
		setTeleprompterScrollPosition(editor.view.dom, 0, settings.textDirection);
	}, [editor, settings.textDirection]);

	// Manual mode: the reader drives the scroll with the keyboard, the wheel or a drag.
	// While the editor is open, arrow keys belong to the caret instead.
	useEffect(() => {
		if (settings.mode !== "manual" || isEditing || !editor) {
			return;
		}

		const scrollElement = editor.view.dom;
		const direction = settings.textDirection;
		const vertical = isVerticalTeleprompterDirection(direction);

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) {
				return;
			}

			const target = event.target as HTMLElement | null;
			if (
				target &&
				(target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
			) {
				return;
			}

			const maximumScroll = getTeleprompterMaxScroll(scrollElement, direction);
			const viewportExtent = vertical
				? scrollElement.clientWidth || 0
				: scrollElement.clientHeight || 0;
			const viewportStep = Math.max(MANUAL_SCROLL_STEP_PX, viewportExtent * 0.8);
			const current = getTeleprompterScrollPosition(scrollElement, direction);
			let nextScroll: number | null = null;

			switch (event.key) {
				case "ArrowDown":
					nextScroll = current + MANUAL_SCROLL_STEP_PX;
					break;
				case "ArrowUp":
					nextScroll = current - MANUAL_SCROLL_STEP_PX;
					break;
				case "ArrowRight":
					if (!vertical) {
						return;
					}
					nextScroll =
						current +
						(direction === "vertical-lr" ? MANUAL_SCROLL_STEP_PX : -MANUAL_SCROLL_STEP_PX);
					break;
				case "ArrowLeft":
					if (!vertical) {
						return;
					}
					nextScroll =
						current +
						(direction === "vertical-lr" ? -MANUAL_SCROLL_STEP_PX : MANUAL_SCROLL_STEP_PX);
					break;
				case "PageDown":
					nextScroll = current + viewportStep;
					break;
				case "PageUp":
					nextScroll = current - viewportStep;
					break;
				case "Home":
					nextScroll = 0;
					break;
				case "End":
					nextScroll = maximumScroll;
					break;
				default:
					return;
			}

			event.preventDefault();
			setTeleprompterScrollPosition(
				scrollElement,
				Math.max(0, Math.min(maximumScroll, nextScroll)),
				direction,
			);
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [editor, isEditing, settings.mode, settings.textDirection]);

	const updateSettings = useCallback((patch: Partial<NotesTeleprompterSettings>) => {
		setSettings((current) => normalizeNotesTeleprompterSettings({ ...current, ...patch }));
	}, []);

	const changeSpeed = useCallback((delta: number) => {
		setSettings((current) => ({
			...current,
			speed: clampTeleprompterSpeed(current.speed + delta),
		}));
	}, []);

	const selectMode = useCallback((mode: TeleprompterMode) => {
		setSettings((current) => ({ ...current, mode }));
		if (mode === "manual") {
			setIsPlaying(false);
			setIsEditing(false);
		}
	}, []);

	const selectFollowDriver = useCallback(
		(followDriver: NotesTeleprompterSettings["followDriver"]) => {
			setSettings((current) => ({ ...current, followDriver }));
		},
		[],
	);

	const toggleEditing = useCallback(() => {
		if (isEditing) {
			setIsEditing(false);
			setFollowCursorBoth(0);
			return;
		}

		setIsPlaying(false);
		setIsEditing(true);
	}, [isEditing, setFollowCursorBoth]);

	const togglePlaying = useCallback(() => {
		if (settings.mode === "manual") {
			return;
		}

		if (isPlaying) {
			setIsPlaying(false);
			return;
		}

		if (settings.mode === "follow" && followCursorRef.current >= followTokensRef.current.length) {
			setFollowCursorBoth(0);
		}
		setIsEditing(false);
		setIsPlaying(true);
	}, [isPlaying, settings.mode, setFollowCursorBoth]);

	const handlePointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (settings.mode !== "manual" || isEditing || !editor || event.button !== 0) {
				return;
			}

			const scrollElement = editor.view.dom;
			dragStateRef.current = {
				pointerId: event.pointerId,
				startX: event.clientX,
				startY: event.clientY,
				startScroll: getTeleprompterScrollPosition(scrollElement, settings.textDirection),
			};
			event.currentTarget.setPointerCapture?.(event.pointerId);
		},
		[editor, isEditing, settings.mode, settings.textDirection],
	);

	const handlePointerMove = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			const drag = dragStateRef.current;
			if (!drag || drag.pointerId !== event.pointerId || !editor) {
				return;
			}

			const scrollElement = editor.view.dom;
			const direction = settings.textDirection;
			const maximumScroll = getTeleprompterMaxScroll(scrollElement, direction);
			let nextScroll: number;
			if (direction === "vertical-rl") {
				nextScroll = drag.startScroll + (event.clientX - drag.startX);
			} else if (direction === "vertical-lr") {
				nextScroll = drag.startScroll - (event.clientX - drag.startX);
			} else {
				nextScroll = drag.startScroll - (event.clientY - drag.startY);
			}
			setTeleprompterScrollPosition(
				scrollElement,
				Math.max(0, Math.min(maximumScroll, nextScroll)),
				direction,
			);
		},
		[editor, settings.textDirection],
	);

	const handlePointerEnd = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
		if (dragStateRef.current?.pointerId === event.pointerId) {
			dragStateRef.current = null;
		}
	}, []);

	const requestScript = useCallback(
		async (prompt: string): Promise<NotesGenerateScriptResult> => {
			const api = window.electronAPI;
			if (!api?.notesGenerateScript) {
				return { success: false, error: "AI generation is unavailable." };
			}

			return api.notesGenerateScript({ prompt, locale });
		},
		[locale],
	);

	const applyGeneratedScript = useCallback(
		(script: string, append: boolean) => {
			if (!editor) {
				return;
			}

			const nextHtml = plainTextToNotesHtml(script);
			if (!nextHtml) {
				return;
			}

			const html = append ? `${editor.getHTML()}${nextHtml}` : nextHtml;
			editor.commands.setContent(html);
			setHasContent(true);
			setIsEditing(false);
			setFollowCursorBoth(0);
			setTeleprompterScrollPosition(editor.view.dom, 0, settings.textDirection);
		},
		[editor, setFollowCursorBoth, settings.textDirection],
	);

	const shellStyle = {
		backgroundColor: hexToRgba(settings.backgroundColor, settings.backgroundOpacity),
		color: settings.textColor,
		fontFamily: getTeleprompterFontStack(settings.fontFamily),
		"--notes-focus-inset": `${focusInsetPx}px`,
	} as CSSProperties;

	const manualCursor =
		settings.mode === "manual" && !isEditing ? "cursor-grab active:cursor-grabbing" : "";

	return (
		<div
			data-testid="notes-window-shell"
			className="notes-window-shell relative h-screen w-screen overflow-hidden"
			style={shellStyle}
		>
			<div
				data-testid="notes-teleprompter-stage"
				className={`notes-teleprompter-stage absolute inset-0 ${manualCursor}`}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerEnd}
				onPointerCancel={handlePointerEnd}
			>
				<EditorContent
					editor={editor}
					data-testid="notes-teleprompter-content"
					data-text-direction={settings.textDirection}
					className="notes-teleprompter-content h-full w-full"
					style={{
						fontSize: `${settings.fontSize}px`,
						lineHeight: settings.lineHeight,
						fontWeight: settings.fontWeight === "bold" ? 700 : 400,
					}}
				/>
			</div>

			{followDividerVisible ? (
				<div
					data-testid="notes-follow-divider"
					aria-hidden="true"
					className={`pointer-events-none absolute z-[2] ${
						verticalDirection ? "inset-y-3 w-0.5" : "inset-x-3 h-0.5"
					}`}
					style={{
						...(verticalDirection
							? settings.textDirection === "vertical-rl"
								? { right: `${dividerOffsetPx}px` }
								: { left: `${dividerOffsetPx}px` }
							: { top: `${dividerOffsetPx}px` }),
						backgroundColor: "var(--noir-crimson)",
					}}
				/>
			) : null}

			<div
				data-testid="notes-drag-bar"
				title={t("tooltips.notesToolbar.dragWindow")}
				className="notes-drag-region absolute inset-x-0 top-0 z-20 flex h-7 cursor-grab select-none items-center justify-between gap-2 border-b border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.85)] px-2.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--noir-ash)] backdrop-blur-md active:cursor-grabbing"
			>
				<span className="flex min-w-0 items-center gap-1.5 truncate">
					<GripHorizontal size={14} aria-hidden="true" className="shrink-0" />
					<span className="truncate">{t("tooltips.notesToolbar.dragWindow")}</span>
				</span>
				<div className="notes-no-drag flex shrink-0 items-center gap-0.5">
					<NotesWindowActions
						isEditing={isEditing}
						settingsOpen={settingsOpen}
						onToggleEditing={toggleEditing}
						onToggleSettings={() => setSettingsOpen((open) => !open)}
						onOpenAi={() => setAiOpen(true)}
					/>
					<button
						type="button"
						data-testid="notes-close-button"
						aria-label={tCommon("actions.close")}
						title={tCommon("actions.close")}
						onClick={() => window.close()}
						className="notes-no-drag inline-flex h-6 w-6 items-center justify-center rounded-[2px] border-0 bg-transparent text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]"
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			</div>

			{noticeVisible && (
				<div
					role="alert"
					data-testid={
						showMicError
							? "notes-follow-mic-error"
							: showFallbackNotice
								? "notes-follow-fallback"
								: "notes-follow-warming"
					}
					className={`notes-follow-notice pointer-events-none absolute inset-x-0 top-7 z-[25] flex h-[30px] items-center justify-center gap-1.5 px-3 text-xs font-medium backdrop-blur-md ${
						showMicError
							? "border-b border-[rgb(var(--noir-crimson-rgb)/0.5)] bg-[var(--noir-error-bg)] text-[var(--noir-crimson-pale)]"
							: showFallbackNotice
								? "border-b border-[rgb(var(--noir-brass-rgb)/0.45)] bg-[var(--noir-warn-bg-strong)] text-[var(--noir-brass-pale)]"
								: "border-b border-[rgb(var(--noir-brass-rgb)/0.35)] bg-[var(--noir-warn-bg)] text-[var(--noir-brass-pale)]"
					}`}
				>
					<TriangleAlert size={13} aria-hidden="true" />
					<span>
						{showMicError
							? t("tooltips.notesToolbar.followMicError")
							: showFallbackNotice
								? t("tooltips.notesToolbar.followFallback")
								: t("tooltips.notesToolbar.followWarming")}
					</span>
				</div>
			)}

			{!hasContent && !isEditing && !aiOpen && (
				<div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center p-6">
					<div className="pointer-events-auto flex w-full max-w-[19rem] flex-col items-center gap-3 rounded-[4px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.85)] p-5 text-center text-[var(--noir-smoke)] shadow-[0_18px_60px_rgba(0,0,0,0.55)] backdrop-blur-md">
						<p className="text-sm text-[var(--noir-silver)]">
							{t("tooltips.notesToolbar.emptyTitle")}
						</p>
						<div className="flex items-center gap-2">
							<button
								type="button"
								onClick={() => setIsEditing(true)}
								className="rounded-[2px] border-0 bg-[var(--noir-smoke)] px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--noir-black)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)]"
							>
								{t("tooltips.notesToolbar.emptyInput")}
							</button>
							<button
								type="button"
								onClick={() => setAiOpen(true)}
								className="rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.2)] bg-[rgb(var(--noir-smoke-rgb)/0.08)] px-3 py-1.5 text-xs font-medium uppercase tracking-[0.08em] text-[var(--noir-smoke)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.16)]"
							>
								{t("tooltips.notesToolbar.aiGenerate")}
							</button>
						</div>
					</div>
				</div>
			)}

			{settingsOpen && (
				<NotesSettingsPanel
					settings={settings}
					onChange={updateSettings}
					onClose={() => setSettingsOpen(false)}
				/>
			)}

			<div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-1.5 px-2 pb-2">
				{isEditing && <NotesFormatBar editor={editor} />}
				{settings.mode === "manual" && !isEditing && (
					<div className="rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.72)] px-3 py-1 text-[11px] uppercase tracking-[0.1em] text-[var(--noir-ash)] backdrop-blur-md">
						{t("tooltips.notesToolbar.manualHint")}
					</div>
				)}
				<div
					data-testid="notes-top-bar"
					className="pointer-events-auto flex max-w-full items-center gap-1 overflow-hidden rounded-[3px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.85)] px-1 py-1 shadow-[0_12px_40px_rgba(0,0,0,0.5)] backdrop-blur-md"
				>
					<NotesToolbar
						mode={settings.mode}
						followDriver={settings.followDriver}
						onSelectMode={selectMode}
						onSelectFollowDriver={selectFollowDriver}
					/>
					<NotesControlDock
						editor={editor}
						mode={settings.mode}
						followDriver={settings.followDriver}
						isPlaying={isPlaying}
						speed={settings.speed}
						onTogglePlaying={togglePlaying}
						onBackToTop={scrollToTop}
						onDecreaseSpeed={() => changeSpeed(-TELEPROMPTER_SPEED_STEP)}
						onIncreaseSpeed={() => changeSpeed(TELEPROMPTER_SPEED_STEP)}
					/>
				</div>
			</div>

			{aiOpen && (
				<NotesAiPanel
					hasContent={hasContent}
					onClose={() => setAiOpen(false)}
					onApply={applyGeneratedScript}
					onGenerate={requestScript}
				/>
			)}
		</div>
	);
}
