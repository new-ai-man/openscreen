import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ArrowUpToLine, ChevronUp, GripHorizontal, Pause, Play, X } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { NotesGenerateScriptResult } from "@/lib/notesAi";
import { NotesAiPanel } from "./NotesAiPanel";
import { NotesSettingsPanel } from "./NotesSettingsPanel";
import { NotesControlDock, NotesFormatBar, NotesToolbar } from "./NotesToolbar";
import {
	clampNotesFontSize,
	clampTeleprompterSpeed,
	getFollowSpeechFactor,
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
	NOTES_FONT_SIZE_STEP,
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
	const [controlsCollapsed, setControlsCollapsed] = useState(false);
	const [followCursor, setFollowCursor] = useState(0);
	const followCursorRef = useRef(0);
	const followTokensRef = useRef<string[]>([]);
	const voiceMeterRef = useRef<HTMLDivElement>(null);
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
	const dividerOffsetPx = verticalDirection
		? DIVIDER_TOP_GAP_PX + lineHeightPx
		: DRAG_BAR_HEIGHT_PX + DIVIDER_TOP_GAP_PX + lineHeightPx;
	const focusInsetPx = dividerOffsetPx + DIVIDER_CONTENT_GAP_PX;
	const followVisual = settings.mode === "follow" && !isEditing;
	const followListening = settings.mode === "follow" && isPlaying;

	const setFollowCursorBoth = useCallback((index: number) => {
		followCursorRef.current = index;
		setFollowCursor(index);
	}, []);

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
		},
	);

	const { analyserRef, microphoneFailed, recognitionFailed } = useTeleprompterSpeechFollow({
		enabled: followListening,
		tokensRef: followTokensRef,
		cursorRef: followCursorRef,
		voiceMeterRef,
		onAdvance: setFollowCursorBoth,
		onEnd: () => setIsPlaying(false),
	});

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
	const followFallback = settings.mode === "follow" && recognitionFailed;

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
					effectiveSpeed = speed * getFollowSpeechFactor(level);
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

	const changeFontSize = useCallback((delta: number) => {
		setSettings((current) => ({
			...current,
			fontSize: clampNotesFontSize(current.fontSize + delta),
		}));
	}, []);

	const selectMode = useCallback((mode: TeleprompterMode) => {
		setSettings((current) => ({ ...current, mode }));
		if (mode === "manual") {
			setIsPlaying(false);
			setIsEditing(false);
		}
	}, []);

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

			{followVisual ? (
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
						backgroundColor: "rgba(239, 68, 68, 0.95)",
					}}
				/>
			) : null}

			<div
				data-testid="notes-drag-bar"
				title={t("tooltips.notesToolbar.dragWindow")}
				className="notes-drag-region absolute inset-x-0 top-0 z-20 flex h-7 cursor-grab select-none items-center justify-center gap-1.5 border-b border-white/10 bg-black/45 text-[11px] font-medium tracking-wide text-white/65 backdrop-blur-md active:cursor-grabbing"
			>
				<GripHorizontal size={14} aria-hidden="true" />
				<span>{t("tooltips.notesToolbar.dragWindow")}</span>
				<button
					type="button"
					data-testid="notes-close-button"
					aria-label={tCommon("actions.close")}
					title={tCommon("actions.close")}
					onClick={() => window.close()}
					className="notes-no-drag absolute right-2 inline-flex h-5 w-5 items-center justify-center rounded-md border-0 bg-transparent text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70"
				>
					<X size={14} aria-hidden="true" />
				</button>
			</div>

			{!hasContent && !isEditing && !aiOpen && (
				<div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center p-6">
					<div className="pointer-events-auto flex w-full max-w-[19rem] flex-col items-center gap-3 rounded-2xl border border-white/10 bg-black/45 p-4 text-center text-white backdrop-blur-md">
						<p className="text-sm text-white/80">{t("tooltips.notesToolbar.emptyTitle")}</p>
						<div className="flex items-center gap-2">
							<button
								type="button"
								onClick={() => setIsEditing(true)}
								className="rounded-md border-0 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-white/90"
							>
								{t("tooltips.notesToolbar.emptyInput")}
							</button>
							<button
								type="button"
								onClick={() => setAiOpen(true)}
								className="rounded-md border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15"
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
				{controlsCollapsed ? (
					<div
						data-testid="notes-collapsed-controls"
						className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/10 bg-black/45 px-1.5 py-1 backdrop-blur-md"
					>
						<Tooltip
							content={
								settings.mode === "manual"
									? t("tooltips.notesToolbar.manualBackToTop")
									: isPlaying
										? t("tooltips.notesToolbar.pause")
										: t("tooltips.notesToolbar.play")
							}
						>
							<button
								type="button"
								aria-label={
									settings.mode === "manual"
										? t("tooltips.notesToolbar.manualBackToTop")
										: isPlaying
											? t("tooltips.notesToolbar.pause")
											: t("tooltips.notesToolbar.play")
								}
								disabled={!editor}
								data-testid="notes-compact-play"
								onClick={settings.mode === "manual" ? scrollToTop : togglePlaying}
								className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-0 bg-white text-slate-900 transition-colors hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70 disabled:cursor-not-allowed disabled:opacity-30"
							>
								{settings.mode === "manual" ? (
									<ArrowUpToLine size={16} />
								) : isPlaying ? (
									<Pause size={16} />
								) : (
									<Play size={16} />
								)}
							</button>
						</Tooltip>
						<Tooltip content={t("tooltips.notesToolbar.expandControls")}>
							<button
								type="button"
								aria-label={t("tooltips.notesToolbar.expandControls")}
								title={t("tooltips.notesToolbar.expandControls")}
								data-testid="notes-expand-controls"
								onClick={() => setControlsCollapsed(false)}
								className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70"
							>
								<ChevronUp size={16} />
							</button>
						</Tooltip>
					</div>
				) : (
					<>
						<NotesToolbar
							mode={settings.mode}
							isEditing={isEditing}
							settingsOpen={settingsOpen}
							onSelectMode={selectMode}
							onToggleEditing={toggleEditing}
							onToggleSettings={() => setSettingsOpen((open) => !open)}
							onOpenAi={() => setAiOpen(true)}
							onToggleCollapsed={() => setControlsCollapsed(true)}
						/>
						{isEditing && <NotesFormatBar editor={editor} />}
						{settings.mode === "follow" && microphoneFailed && (
							<div
								role="status"
								className="rounded-full border border-red-400/25 bg-red-500/25 px-3 py-1 text-[11px] text-red-50 backdrop-blur-md"
							>
								{t("tooltips.notesToolbar.followMicError")}
							</div>
						)}
						{settings.mode === "follow" && isPlaying && recognitionFailed && (
							<div
								role="status"
								data-testid="notes-follow-fallback"
								className="rounded-full border border-amber-400/25 bg-amber-500/20 px-3 py-1 text-[11px] text-amber-50 backdrop-blur-md"
							>
								{t("tooltips.notesToolbar.followFallback")}
							</div>
						)}
						{settings.mode === "manual" && !isEditing && (
							<div className="rounded-full border border-white/10 bg-black/45 px-3 py-1 text-[11px] text-white/70 backdrop-blur-md">
								{t("tooltips.notesToolbar.manualHint")}
							</div>
						)}
						<NotesControlDock
							editor={editor}
							mode={settings.mode}
							isPlaying={isPlaying}
							speed={settings.speed}
							fontSize={settings.fontSize}
							voiceMeterRef={voiceMeterRef}
							onTogglePlaying={togglePlaying}
							onBackToTop={scrollToTop}
							onDecreaseSpeed={() => changeSpeed(-TELEPROMPTER_SPEED_STEP)}
							onIncreaseSpeed={() => changeSpeed(TELEPROMPTER_SPEED_STEP)}
							onDecreaseFontSize={() => changeFontSize(-NOTES_FONT_SIZE_STEP)}
							onIncreaseFontSize={() => changeFontSize(NOTES_FONT_SIZE_STEP)}
						/>
					</>
				)}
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
