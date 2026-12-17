import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { NotesGenerateScriptResult } from "@/lib/notesAi";
import { NotesAiPanel } from "./NotesAiPanel";
import { NotesSettingsPanel } from "./NotesSettingsPanel";
import { NotesControlDock, NotesFormatBar, NotesToolbar } from "./NotesToolbar";
import {
	clampNotesFontSize,
	clampTeleprompterSpeed,
	getFollowSpeechFactor,
	getMaxScrollTop,
	getNextTeleprompterScrollTopForSpeed,
	getRmsLevel,
	getTeleprompterFontStack,
	getTeleprompterFrame,
	hexToRgba,
	isAtTeleprompterEnd,
	isEmptyNotesHtml,
	loadInitialNotesContent,
	loadNotesTeleprompterSettings,
	NOTES_FONT_SIZE_STEP,
	type NotesTeleprompterSettings,
	normalizeNotesTeleprompterSettings,
	plainTextToNotesHtml,
	resolveTeleprompterPosition,
	saveNotesContent,
	saveNotesTeleprompterSettings,
	TELEPROMPTER_FOLLOW_FULL_LEVEL,
	TELEPROMPTER_SPEED_STEP,
	type TeleprompterMode,
} from "./notesTeleprompter";
import "./NotesWindow.css";

const MANUAL_SCROLL_STEP_PX = 80;

function useTeleprompterMicrophone(enabled: boolean) {
	const analyserRef = useRef<AnalyserNode | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		if (!enabled) {
			analyserRef.current = null;
			setFailed(false);
			return;
		}

		let cancelled = false;
		let stream: MediaStream | null = null;
		let audioContext: AudioContext | null = null;

		const start = async () => {
			try {
				if (!navigator.mediaDevices?.getUserMedia) {
					throw new Error("microphone unavailable");
				}

				const nextStream = await navigator.mediaDevices.getUserMedia({
					audio: true,
					video: false,
				});
				stream = nextStream;
				if (cancelled) {
					nextStream.getTracks().forEach((track) => track.stop());
					return;
				}

				const context = new AudioContext();
				audioContext = context;
				if (context.state === "suspended") {
					await context.resume();
				}

				const analyser = context.createAnalyser();
				analyser.fftSize = 1024;
				analyser.smoothingTimeConstant = 0.55;
				const source = context.createMediaStreamSource(nextStream);
				source.connect(analyser);

				if (cancelled) {
					return;
				}

				analyserRef.current = analyser;
				setFailed(false);
			} catch {
				if (!cancelled) {
					analyserRef.current = null;
					setFailed(true);
				}
			}
		};

		void start();

		return () => {
			cancelled = true;
			analyserRef.current = null;
			stream?.getTracks().forEach((track) => track.stop());
			if (audioContext) {
				void audioContext.close();
			}
		};
	}, [enabled]);

	return { analyserRef, failed };
}

export function NotesWindow() {
	const { locale } = useI18n();
	const t = useScopedT("launch");
	const [initialContent] = useState(loadInitialNotesContent);
	const [settings, setSettings] = useState(loadNotesTeleprompterSettings);
	const [isPlaying, setIsPlaying] = useState(false);
	const [isEditing, setIsEditing] = useState(() => isEmptyNotesHtml(initialContent));
	const [hasContent, setHasContent] = useState(() => !isEmptyNotesHtml(initialContent));
	const initiallyEmpty = isEmptyNotesHtml(initialContent);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [aiOpen, setAiOpen] = useState(false);
	const voiceMeterRef = useRef<HTMLDivElement>(null);
	const dragStateRef = useRef<{
		pointerId: number;
		startY: number;
		startScrollTop: number;
	} | null>(null);

	// Whether the note body currently rejects edits. The teleprompter opens display-only
	// (a script being read must not be edited by a stray click); playback locks it because
	// typing makes ProseMirror scroll the caret back into view, which fights the teleprompter.
	// Mirroring locks it because caret placement is horizontally reversed on screen.
	const editingLocked = isPlaying || settings.mirrored || !isEditing;

	const editor = useEditor({
		extensions: [StarterKit],
		content: initialContent,
		autofocus: initiallyEmpty ? "end" : false,
		// A restored mirror must lock the note from the very first paint — an effect runs
		// only after the first commit, which would leave one editable frame.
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

	const microphoneEnabled = settings.mode === "follow" && isPlaying;
	const { analyserRef, failed: microphoneFailed } = useTeleprompterMicrophone(microphoneEnabled);

	useEffect(() => {
		if (!isPlaying || !editor || settings.mode === "manual") {
			return;
		}

		const scrollElement = editor.view.dom;
		const mode = settings.mode;
		const speed = settings.speed;

		// Starting from the bottom — the end of a previous run, or a manual scroll —
		// replays from the top instead of leaving the play button looking inert.
		if (isAtTeleprompterEnd(scrollElement.scrollTop, getMaxScrollTop(scrollElement))) {
			scrollElement.scrollTop = 0;
		}

		let frameId: number | null = null;
		let previousTimestamp: number | null = null;
		let position = scrollElement.scrollTop;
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
					const maximumScrollTop = getMaxScrollTop(scrollElement);
					position = getNextTeleprompterScrollTopForSpeed(
						resolveTeleprompterPosition(position, scrollElement.scrollTop),
						effectiveSpeed,
						frame.elapsedMs,
						maximumScrollTop,
					);

					if (isAtTeleprompterEnd(position, maximumScrollTop)) {
						scrollElement.scrollTop = maximumScrollTop;
						setIsPlaying(false);
						return;
					}

					scrollElement.scrollTop = position;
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
	}, [analyserRef, editor, isPlaying, settings.mode, settings.speed]);

	const scrollToTop = useCallback(() => {
		if (!editor) {
			return;
		}
		editor.view.dom.scrollTop = 0;
	}, [editor]);

	// Manual mode: the reader drives the scroll with the keyboard, the wheel or a drag.
	// While the editor is open, arrow keys belong to the caret instead.
	useEffect(() => {
		if (settings.mode !== "manual" || isEditing || !editor) {
			return;
		}

		const scrollElement = editor.view.dom;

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

			const maximumScrollTop = getMaxScrollTop(scrollElement);
			const viewportStep = Math.max(MANUAL_SCROLL_STEP_PX, (scrollElement.clientHeight || 0) * 0.8);
			let nextScrollTop: number | null = null;

			switch (event.key) {
				case "ArrowDown":
					nextScrollTop = scrollElement.scrollTop + MANUAL_SCROLL_STEP_PX;
					break;
				case "ArrowUp":
					nextScrollTop = scrollElement.scrollTop - MANUAL_SCROLL_STEP_PX;
					break;
				case "PageDown":
					nextScrollTop = scrollElement.scrollTop + viewportStep;
					break;
				case "PageUp":
					nextScrollTop = scrollElement.scrollTop - viewportStep;
					break;
				case "Home":
					nextScrollTop = 0;
					break;
				case "End":
					nextScrollTop = maximumScrollTop;
					break;
				default:
					return;
			}

			event.preventDefault();
			scrollElement.scrollTop = Math.max(0, Math.min(maximumScrollTop, nextScrollTop));
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [editor, isEditing, settings.mode]);

	const updateSettings = useCallback((patch: Partial<NotesTeleprompterSettings>) => {
		if (patch.mirrored === true) {
			setIsEditing(false);
		}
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
			return;
		}

		setIsPlaying(false);
		setSettings((current) => (current.mirrored ? { ...current, mirrored: false } : current));
		setIsEditing(true);
	}, [isEditing]);

	const togglePlaying = useCallback(() => {
		if (settings.mode === "manual") {
			return;
		}

		if (isPlaying) {
			setIsPlaying(false);
			return;
		}

		setIsEditing(false);
		setIsPlaying(true);
	}, [isPlaying, settings.mode]);

	const handlePointerDown = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			if (settings.mode !== "manual" || isEditing || !editor || event.button !== 0) {
				return;
			}

			const scrollElement = editor.view.dom;
			dragStateRef.current = {
				pointerId: event.pointerId,
				startY: event.clientY,
				startScrollTop: scrollElement.scrollTop,
			};
			event.currentTarget.setPointerCapture?.(event.pointerId);
		},
		[editor, isEditing, settings.mode],
	);

	const handlePointerMove = useCallback(
		(event: React.PointerEvent<HTMLDivElement>) => {
			const drag = dragStateRef.current;
			if (!drag || drag.pointerId !== event.pointerId || !editor) {
				return;
			}

			const scrollElement = editor.view.dom;
			const maximumScrollTop = getMaxScrollTop(scrollElement);
			const nextScrollTop = drag.startScrollTop - (event.clientY - drag.startY);
			scrollElement.scrollTop = Math.max(0, Math.min(maximumScrollTop, nextScrollTop));
		},
		[editor],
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
			editor.view.dom.scrollTop = 0;
		},
		[editor],
	);

	const shellStyle: CSSProperties = {
		backgroundColor: hexToRgba(settings.backgroundColor, settings.backgroundOpacity),
		color: settings.textColor,
		fontFamily: getTeleprompterFontStack(settings.fontFamily),
	};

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
					data-mirrored={settings.mirrored}
					className="notes-teleprompter-content h-full w-full"
					style={{
						fontSize: `${settings.fontSize}px`,
						lineHeight: settings.lineHeight,
						fontWeight: settings.fontWeight === "bold" ? 700 : 400,
					}}
				/>
			</div>

			<div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-1.5 px-2 pt-2">
				<NotesToolbar
					mode={settings.mode}
					isEditing={isEditing}
					settingsOpen={settingsOpen}
					onSelectMode={selectMode}
					onToggleEditing={toggleEditing}
					onToggleSettings={() => setSettingsOpen((open) => !open)}
					onOpenAi={() => setAiOpen(true)}
				/>
				{isEditing && <NotesFormatBar editor={editor} />}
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
				{settings.mode === "follow" && microphoneFailed && (
					<div
						role="status"
						className="rounded-full border border-red-400/25 bg-red-500/25 px-3 py-1 text-[11px] text-red-50 backdrop-blur-md"
					>
						{t("tooltips.notesToolbar.followMicError")}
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
