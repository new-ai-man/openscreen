// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotesWindow } from "./NotesWindow";
import {
	DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
	NOTES_TELEPROMPTER_STORAGE_KEY,
} from "./notesTeleprompter";

const tiptapState = vi.hoisted(() => ({
	options: null as null | {
		content: string;
		editable: boolean;
		onUpdate: (payload: { editor: { getHTML: () => string } }) => void;
	},
	editor: null as Editor | null,
}));

vi.mock("@tiptap/react", () => ({
	useEditor: (options: typeof tiptapState.options) => {
		tiptapState.options = options;
		return tiptapState.editor;
	},
	EditorContent: ({
		editor: _editor,
		...props
	}: React.HTMLAttributes<HTMLDivElement> & { editor: Editor | null }) => <div {...props} />,
}));

vi.mock("@tiptap/starter-kit", () => ({ default: {} }));

vi.mock("@/components/ui/tooltip", () => ({
	Tooltip: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/contexts/I18nContext", () => ({
	useI18n: () => ({ locale: "en" }),
	useScopedT: () => (key: string, vars?: Record<string, string | number>) => {
		const labels: Record<string, string> = {
			"tooltips.notesToolbar.bold": "Bold",
			"tooltips.notesToolbar.italic": "Italic",
			"tooltips.notesToolbar.strikethrough": "Strikethrough",
			"tooltips.notesToolbar.bulletList": "Bullet list",
			"tooltips.notesToolbar.numberedList": "Numbered list",
			"tooltips.notesToolbar.blockquote": "Blockquote",
			"tooltips.notesToolbar.codeBlock": "Code block",
			"tooltips.notesToolbar.play": "Play",
			"tooltips.notesToolbar.pause": "Pause",
			"tooltips.notesToolbar.speed": "Scroll speed",
			"tooltips.notesToolbar.decreaseSpeed": "Decrease scroll speed",
			"tooltips.notesToolbar.increaseSpeed": "Increase scroll speed",
			"tooltips.notesToolbar.fontSize": "Font size",
			"tooltips.notesToolbar.decreaseFontSize": "Decrease font size",
			"tooltips.notesToolbar.increaseFontSize": "Increase font size",
			"tooltips.notesToolbar.textDirection": "Text direction",
			"tooltips.notesToolbar.directionHorizontalLtr": "Horizontal L→R",
			"tooltips.notesToolbar.directionHorizontalRtl": "Horizontal R→L",
			"tooltips.notesToolbar.directionVerticalRl": "Vertical R→L",
			"tooltips.notesToolbar.directionVerticalLr": "Vertical L→R",
			"tooltips.notesToolbar.modeGroup": "Teleprompter mode",
			"tooltips.notesToolbar.modeFollow": "Follow",
			"tooltips.notesToolbar.modeFollowTip": "Follow voice",
			"tooltips.notesToolbar.modeConstant": "Constant",
			"tooltips.notesToolbar.modeConstantTip": "Constant speed",
			"tooltips.notesToolbar.modeManual": "Manual",
			"tooltips.notesToolbar.modeManualTip": "Manual scroll",
			"tooltips.notesToolbar.collapseControls": "Collapse controls",
			"tooltips.notesToolbar.expandControls": "Expand controls",
			"tooltips.notesToolbar.dragWindow": "Drag to move window",
			"tooltips.notesToolbar.manualBackToTop": "Back to top",
			"tooltips.notesToolbar.manualHint": "Manual mode hint",
			"tooltips.notesToolbar.followMicError": "Microphone unavailable",
			"tooltips.notesToolbar.followFallback": "Speech tracking unavailable",
			"tooltips.notesToolbar.followWarming": "Preparing speech recognition",
			"tooltips.notesToolbar.aiGenerate": "Generate with AI",
			"tooltips.notesToolbar.aiTitle": "Generate a script with AI",
			"tooltips.notesToolbar.aiPromptLabel": "What is it about?",
			"tooltips.notesToolbar.aiPromptPlaceholder": "e.g. intro",
			"tooltips.notesToolbar.aiChecking": "Checking AI settings",
			"tooltips.notesToolbar.aiModel": "Model: {{model}}",
			"tooltips.notesToolbar.aiNotConfigured": "AI not configured",
			"tooltips.notesToolbar.aiGenerating": "Generating",
			"tooltips.notesToolbar.aiGenerateAction": "Generate script",
			"tooltips.notesToolbar.aiInsertMode": "Placement",
			"tooltips.notesToolbar.aiReplace": "Replace",
			"tooltips.notesToolbar.aiAppend": "Append",
			"tooltips.notesToolbar.aiError": "Couldn't generate: {{error}}",
			"tooltips.notesToolbar.emptyTitle": "No script yet",
			"tooltips.notesToolbar.emptyInput": "Start typing",
			"tooltips.notesToolbar.settings": "Teleprompter settings",
			"tooltips.notesToolbar.settingsFollow": "Follow",
			"tooltips.notesToolbar.followDriver": "Follow method",
			"tooltips.notesToolbar.followDriverSpeech": "Speech recognition",
			"tooltips.notesToolbar.followDriverVolume": "Volume scroll",
			"tooltips.notesToolbar.followDriverSpeechHint": "Speech follow hint",
			"tooltips.notesToolbar.followDriverVolumeHint": "Volume follow hint",
			"tooltips.notesToolbar.settingsAppearance": "Appearance",
			"tooltips.notesToolbar.settingsTypography": "Typography",
			"tooltips.notesToolbar.settingsDisplay": "Display",
			"tooltips.notesToolbar.fontFamily": "Font",
			"tooltips.notesToolbar.fontSans": "Sans",
			"tooltips.notesToolbar.fontSerif": "Serif",
			"tooltips.notesToolbar.fontMono": "Mono",
			"tooltips.notesToolbar.lineHeight": "Line spacing",
			"tooltips.notesToolbar.fontWeight": "Weight",
			"tooltips.notesToolbar.weightNormal": "Regular",
			"tooltips.notesToolbar.weightBold": "Bold",
			"tooltips.notesToolbar.background": "Background",
			"tooltips.notesToolbar.backgroundOpacity": "Background opacity",
			"tooltips.notesToolbar.textColor": "Text color",
			"tooltips.notesToolbar.customBackgroundColor": "Custom background color",
			"tooltips.notesToolbar.customTextColor": "Custom text color",
			"tooltips.notesToolbar.colorBlack": "Black",
			"tooltips.notesToolbar.colorWhite": "White",
			"tooltips.notesToolbar.colorNavy": "Navy",
			"tooltips.notesToolbar.colorForest": "Forest",
			"tooltips.notesToolbar.colorCream": "Cream",
			"tooltips.notesToolbar.colorAmber": "Amber",
			"actions.edit": "Edit",
			"actions.done": "Done",
			"actions.close": "Close",
			"actions.cancel": "Cancel",
			"actions.resetToDefault": "Reset to default",
			"units.pixelsPerSecond": "{{value}} px/s",
			"units.pixels": "{{value}} px",
		};
		return (labels[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
			String(vars?.[name] ?? `{{${name}}}`),
		);
	},
}));

function createStorage(): Storage {
	const values = new Map<string, string>();
	return {
		getItem: (key) => values.get(key) ?? null,
		setItem: (key, value) => values.set(key, String(value)),
		removeItem: (key) => values.delete(key),
		clear: () => values.clear(),
		key: (index) => Array.from(values.keys())[index] ?? null,
		get length() {
			return values.size;
		},
	};
}

const setEditable = vi.fn();
const setContent = vi.fn();
const getHTML = vi.fn(() => "<p></p>");

function createEditor(scrollElement: HTMLElement): Editor {
	const chain: Record<string, ReturnType<typeof vi.fn>> = {};
	for (const command of [
		"focus",
		"toggleBold",
		"toggleItalic",
		"toggleStrike",
		"toggleBulletList",
		"toggleOrderedList",
		"toggleBlockquote",
		"toggleCodeBlock",
	]) {
		chain[command] = vi.fn(() => chain);
	}
	chain.run = vi.fn(() => true);

	return {
		can: () => ({ chain: () => chain }),
		chain: () => chain,
		isActive: () => false,
		on: vi.fn(),
		off: vi.fn(),
		setEditable,
		getHTML,
		commands: { setContent },
		view: { dom: scrollElement },
	} as unknown as Editor;
}

/** Mimics an engine that stores scroll offsets as whole pixels. */
function makeScrollTopRounding(element: HTMLElement): void {
	let value = 0;
	Object.defineProperty(element, "scrollTop", {
		configurable: true,
		get: () => value,
		set: (next: number) => {
			value = Math.floor(next);
		},
	});
}

describe("NotesWindow teleprompter behavior", () => {
	let scrollElement: HTMLElement;
	let frameCallbacks: Map<number, FrameRequestCallback>;
	let nextFrameId: number;

	function flushNextFrame(timestamp: number): void {
		const entry = frameCallbacks.entries().next().value as
			| [number, FrameRequestCallback]
			| undefined;
		if (!entry) {
			throw new Error("No animation frame was scheduled");
		}
		frameCallbacks.delete(entry[0]);
		act(() => entry[1](timestamp));
	}

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		setEditable.mockClear();
		setContent.mockClear();
		getHTML.mockClear();
		getHTML.mockReturnValue("<p></p>");

		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		tiptapState.options = null;

		frameCallbacks = new Map();
		nextFrameId = 1;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				const id = nextFrameId++;
				frameCallbacks.set(id, callback);
				return id;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => {
				frameCallbacks.delete(id);
			}),
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(window, "electronAPI");
		Reflect.deleteProperty(navigator, "mediaDevices");
	});

	it("starts paused, scrolls by elapsed time, resets timing on speed changes, and pauses", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Play" }));
		expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();

		flushNextFrame(0);
		expect(scrollElement.scrollTop).toBe(0);
		flushNextFrame(100);
		expect(scrollElement.scrollTop).toBe(4);

		await user.click(screen.getByRole("button", { name: "Increase scroll speed" }));
		flushNextFrame(1_000);
		expect(scrollElement.scrollTop).toBe(4);
		flushNextFrame(1_100);
		expect(scrollElement.scrollTop).toBe(9);

		await user.click(screen.getByRole("button", { name: "Pause" }));
		expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
		expect(frameCallbacks.size).toBe(0);
	});

	it("stops automatically at the bottom and replays from the top", async () => {
		const user = userEvent.setup();
		scrollElement.scrollTop = 96;
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Play" }));
		flushNextFrame(0);
		flushNextFrame(100);

		expect(scrollElement.scrollTop).toBe(100);
		expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
		expect(frameCallbacks.size).toBe(0);

		await user.click(screen.getByRole("button", { name: "Play" }));
		expect(scrollElement.scrollTop).toBe(0);
		flushNextFrame(0);
		flushNextFrame(100);
		expect(scrollElement.scrollTop).toBe(4);
		expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
	});

	it("stays armed when the note is shorter than the window", async () => {
		const user = userEvent.setup();
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 100, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Play" }));
		flushNextFrame(0);
		flushNextFrame(100);

		expect(scrollElement.scrollTop).toBe(0);
		expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
		expect(frameCallbacks.size).toBe(1);
	});

	it("keeps advancing when the engine rounds scrollTop to whole pixels", async () => {
		const user = userEvent.setup();
		makeScrollTopRounding(scrollElement);
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Play" }));

		let timestamp = 0;
		for (let frame = 0; frame <= 5; frame++) {
			flushNextFrame(timestamp);
			timestamp += 16;
		}

		expect(scrollElement.scrollTop).toBe(3);
	});

	it("shows the red reading divider in follow mode", () => {
		localStorage.setItem("notes", "<p>Read me</p>");
		localStorage.setItem(
			NOTES_TELEPROMPTER_STORAGE_KEY,
			JSON.stringify({ ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS, mode: "follow" }),
		);
		render(<NotesWindow />);
		expect(screen.getByTestId("notes-follow-divider")).toBeInTheDocument();
		expect(screen.getByTestId("notes-follow-divider").style.top).not.toBe("");
	});

	it("keeps the red reading divider in volume-driven follow mode", () => {
		localStorage.setItem("notes", "<p>Read me</p>");
		localStorage.setItem(
			NOTES_TELEPROMPTER_STORAGE_KEY,
			JSON.stringify({
				...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
				mode: "follow",
				followDriver: "volume",
			}),
		);
		render(<NotesWindow />);
		expect(screen.getByTestId("notes-follow-divider")).toBeInTheDocument();
	});

	it("turns the follow divider vertical for vertical text directions", () => {
		localStorage.setItem("notes", "<p>Read me</p>");
		localStorage.setItem(
			NOTES_TELEPROMPTER_STORAGE_KEY,
			JSON.stringify({
				...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
				mode: "follow",
				textDirection: "vertical-rl",
			}),
		);
		render(<NotesWindow />);
		const divider = screen.getByTestId("notes-follow-divider");
		expect(divider.style.right).not.toBe("");
		expect(divider.style.top).toBe("");
	});
});

describe("NotesWindow modes and editing", () => {
	let scrollElement: HTMLElement;

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		setEditable.mockClear();
		setContent.mockClear();

		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		tiptapState.options = null;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn(() => 1),
		);
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(window, "electronAPI");
		Reflect.deleteProperty(navigator, "mediaDevices");
	});

	it("opens display-first on saved content, and unlocks only while editing", async () => {
		const user = userEvent.setup();
		localStorage.setItem("notes", "<p>Saved script</p>");
		render(<NotesWindow />);

		// Saved content opens in presentation mode: no formatting row, not editable.
		expect(tiptapState.options?.editable).toBe(false);
		expect(setEditable).toHaveBeenLastCalledWith(false, false);
		expect(screen.queryByRole("button", { name: "Bold" })).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Edit" }));
		expect(setEditable).toHaveBeenLastCalledWith(true, false);
		expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Bold" })).toBeEnabled();

		await user.click(screen.getByRole("button", { name: "Play" }));
		expect(setEditable).toHaveBeenLastCalledWith(false, false);
		expect(screen.queryByRole("button", { name: "Bold" })).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Pause" }));
		expect(setEditable).toHaveBeenLastCalledWith(false, false);
		expect(screen.queryByRole("button", { name: "Bold" })).not.toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Edit" }));
		expect(setEditable).toHaveBeenLastCalledWith(true, false);
		expect(screen.getByRole("button", { name: "Bold" })).toBeEnabled();
		expect(localStorage.getItem("notes")).toBe("<p>Saved script</p>");
	});

	it("starts editing an empty note so the script can be typed straight away", () => {
		render(<NotesWindow />);
		expect(tiptapState.options?.editable).toBe(true);
		expect(setEditable).toHaveBeenLastCalledWith(true, false);
		expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
	});

	it("applies a restored text direction from the first render", () => {
		localStorage.setItem(
			NOTES_TELEPROMPTER_STORAGE_KEY,
			JSON.stringify({ ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS, textDirection: "vertical-rl" }),
		);
		render(<NotesWindow />);

		expect(screen.getByTestId("notes-teleprompter-content")).toHaveAttribute(
			"data-text-direction",
			"vertical-rl",
		);
	});

	it("changes the text direction from settings without locking editing", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);
		const content = screen.getByTestId("notes-teleprompter-content");

		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		await user.click(screen.getByRole("tab", { name: "Appearance" }));
		await user.click(screen.getByRole("button", { name: "Horizontal R→L" }));

		expect(content).toHaveAttribute("data-text-direction", "horizontal-rtl");
		expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
		expect(setEditable).not.toHaveBeenCalledWith(false, false);

		await user.click(screen.getByRole("button", { name: "Vertical R→L" }));
		expect(content).toHaveAttribute("data-text-direction", "vertical-rl");
		expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
	});

	it("gives manual mode keyboard scrolling and a back-to-top action", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Manual" }));
		expect(screen.queryByRole("button", { name: "Play" })).not.toBeInTheDocument();
		expect(screen.getByText("Manual mode hint")).toBeInTheDocument();

		Object.defineProperty(scrollElement, "scrollHeight", { value: 400, configurable: true });
		scrollElement.scrollTop = 50;
		fireEvent.keyDown(window, { key: "ArrowDown" });
		expect(scrollElement.scrollTop).toBe(130);
		fireEvent.keyDown(window, { key: "PageDown" });
		expect(scrollElement.scrollTop).toBe(210);
		fireEvent.keyDown(window, { key: "ArrowUp" });
		expect(scrollElement.scrollTop).toBe(130);
		fireEvent.keyDown(window, { key: "Home" });
		expect(scrollElement.scrollTop).toBe(0);
		fireEvent.keyDown(window, { key: "End" });
		expect(scrollElement.scrollTop).toBe(300);

		scrollElement.scrollTop = 80;
		await user.click(screen.getByRole("button", { name: "Back to top" }));
		expect(scrollElement.scrollTop).toBe(0);
	});

	it("switching to manual mode while playing stops playback", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Play" }));
		expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Manual" }));
		expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Back to top" })).toBeInTheDocument();
	});
});

describe("NotesWindow follow-voice mode", () => {
	let scrollElement: HTMLElement;
	let frameCallbacks: Map<number, FrameRequestCallback>;
	let nextFrameId: number;
	let sampleValue = 0;
	let tracksStopped = 0;
	let contextClosed = 0;
	let analyserCreated = false;

	function flushNextFrame(timestamp: number): void {
		const entry = frameCallbacks.entries().next().value as
			| [number, FrameRequestCallback]
			| undefined;
		if (!entry) {
			throw new Error("No animation frame was scheduled");
		}
		frameCallbacks.delete(entry[0]);
		act(() => entry[1](timestamp));
	}

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		frameCallbacks = new Map();
		nextFrameId = 1;
		sampleValue = 0;
		tracksStopped = 0;
		contextClosed = 0;
		analyserCreated = false;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn((callback: FrameRequestCallback) => {
				const id = nextFrameId++;
				frameCallbacks.set(id, callback);
				return id;
			}),
		);
		vi.stubGlobal(
			"cancelAnimationFrame",
			vi.fn((id: number) => {
				frameCallbacks.delete(id);
			}),
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, "mediaDevices");
	});

	it("shows a hint when the microphone cannot be opened", async () => {
		const user = userEvent.setup();
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(() => Promise.reject(new Error("denied"))),
			},
		});
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Follow" }));
		await user.click(screen.getByRole("button", { name: "Play" }));

		expect(await screen.findByText("Microphone unavailable")).toBeInTheDocument();
		expect(screen.queryByTestId("notes-voice-meter")).not.toBeInTheDocument();
	});

	it("scrolls with the speed scaled by the microphone level and holds still in silence", async () => {
		const user = userEvent.setup();
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(() =>
					Promise.resolve({
						getTracks: () => [
							{
								stop: () => {
									tracksStopped++;
								},
							},
						],
					}),
				),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class FakeAudioContext {
				state = "running";
				resume = vi.fn(() => Promise.resolve());
				close = vi.fn(() => {
					contextClosed++;
					return Promise.resolve();
				});
				createAnalyser = () => {
					analyserCreated = true;
					return {
						fftSize: 1024,
						smoothingTimeConstant: 0.55,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(sampleValue);
						},
					};
				};
				createMediaStreamSource = () => ({ connect: vi.fn() });
			},
		);

		render(<NotesWindow />);
		await user.click(screen.getByRole("button", { name: "Follow" }));
		await user.click(screen.getByRole("button", { name: "Play" }));
		await waitFor(() => expect(analyserCreated).toBe(true));
		// Without streaming capture / STT this run falls back to the volume-gated scroll.
		expect(await screen.findByTestId("notes-follow-fallback")).toBeInTheDocument();
		// The divider stays as the visual reading reference; only the word-level auto-scroll
		// must be off so it does not pull the view back to line 1 and fight the volume scroll.
		expect(screen.getByTestId("notes-follow-divider")).toBeInTheDocument();

		// Voice above the threshold advances at the line-height paced volume speed.
		sampleValue = 0.09;
		flushNextFrame(0);
		flushNextFrame(100);
		// 16px font * 1.5 line height * 0.16 lines/s * 1.25 factor * 0.1s = 0.48px.
		expect(scrollElement.scrollTop).toBeCloseTo(0.48);

		// Silence holds the scroll position.
		sampleValue = 0;
		flushNextFrame(200);
		expect(scrollElement.scrollTop).toBeCloseTo(0.48);

		await user.click(screen.getByRole("button", { name: "Pause" }));
		expect(tracksStopped).toBeGreaterThan(0);
		expect(contextClosed).toBeGreaterThan(0);
	});
});

describe("NotesWindow settings panel", () => {
	let scrollElement: HTMLElement;

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		tiptapState.options = null;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn(() => 1),
		);
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(window, "electronAPI");
	});

	it("applies and persists appearance, typography and direction settings", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);
		const content = screen.getByTestId("notes-teleprompter-content");
		const shell = screen.getByTestId("notes-window-shell");

		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		const panel = screen.getByTestId("notes-settings-panel");
		const scoped = within(panel);

		await user.click(scoped.getByRole("button", { name: "Serif" }));
		await user.click(scoped.getByRole("button", { name: "Bold" }));
		fireEvent.change(scoped.getByRole("slider", { name: "Font size" }), {
			target: { value: "28" },
		});
		fireEvent.change(scoped.getByRole("slider", { name: "Line spacing" }), {
			target: { value: "1.8" },
		});
		await user.click(scoped.getByRole("tab", { name: "Appearance" }));
		await user.click(scoped.getByRole("button", { name: "Forest" }));
		fireEvent.change(scoped.getByRole("slider", { name: "Background opacity" }), {
			target: { value: "50" },
		});
		await user.click(scoped.getByRole("button", { name: "Amber" }));
		await user.click(scoped.getByRole("button", { name: "Vertical R→L" }));

		expect(content).toHaveStyle({ fontSize: "28px", lineHeight: "1.8", fontWeight: "700" });
		expect(content).toHaveAttribute("data-text-direction", "vertical-rl");
		expect(shell.style.backgroundColor).toBe("rgba(5, 46, 22, 0.5)");
		expect(shell.style.color).toBe("rgb(251, 191, 36)");
		expect(shell.style.fontFamily).toContain("Georgia");

		await waitFor(() => {
			expect(JSON.parse(localStorage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY) ?? "")).toEqual({
				...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
				fontSize: 28,
				fontFamily: "serif",
				fontWeight: "bold",
				lineHeight: 1.8,
				backgroundColor: "#052e16",
				backgroundOpacity: 0.5,
				textColor: "#fbbf24",
				textDirection: "vertical-rl",
			});
		});
	});

	it("prewarms the local speech model when the teleprompter opens", async () => {
		const prepare = vi.fn().mockResolvedValue({});
		const warm = vi.fn().mockResolvedValue(undefined);
		const getRuntimeStatus = vi.fn().mockResolvedValue({
			engine: {
				available: true,
				path: "/fake/whisper-stt-server",
				backend: "whispercpp-metal",
				customPath: false,
				running: false,
				lastError: null,
			},
			models: {
				dir: "/models",
				ready: true,
				whisper: { path: "/models/whisper.bin", present: true, bytes: 1 },
				vad: { path: "/models/vad.bin", present: true, bytes: 1 },
			},
			whisperModels: [],
		});
		Object.defineProperty(window, "electronAPI", {
			configurable: true,
			value: { stt: { getRuntimeStatus, prepare, warm } },
		});
		render(<NotesWindow />);
		await waitFor(() => expect(warm).toHaveBeenCalled());
		expect(prepare).not.toHaveBeenCalled();
		expect(getRuntimeStatus).toHaveBeenCalled();
	});

	it("does not start a model download when the model is missing", async () => {
		const prepare = vi.fn().mockResolvedValue({});
		const getRuntimeStatus = vi.fn().mockResolvedValue({
			engine: {
				available: true,
				path: "/fake/whisper-stt-server",
				backend: "whispercpp-metal",
				customPath: false,
				running: false,
				lastError: null,
			},
			models: {
				dir: "/models",
				ready: false,
				whisper: { path: "/models/whisper.bin", present: false, bytes: 0 },
				vad: { path: "/models/vad.bin", present: true, bytes: 1 },
			},
			whisperModels: [],
		});
		Object.defineProperty(window, "electronAPI", {
			configurable: true,
			value: { stt: { getRuntimeStatus, prepare } },
		});
		render(<NotesWindow />);
		await waitFor(() => expect(getRuntimeStatus).toHaveBeenCalled());
		await Promise.resolve();
		expect(prepare).not.toHaveBeenCalled();
	});

	it("lets the user switch the follow driver from the toolbar", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);
		await user.click(screen.getByRole("button", { name: "Follow" }));
		const toggle = screen.getByTestId("notes-follow-driver-toggle");
		expect(toggle).toHaveAccessibleName("Speech recognition");
		await user.click(toggle);
		expect(screen.getByTestId("notes-follow-driver-toggle")).toHaveAccessibleName("Volume scroll");
		await waitFor(() => {
			expect(JSON.parse(localStorage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY) ?? "")).toMatchObject({
				mode: "follow",
				followDriver: "volume",
			});
		});
	});

	it("lets the user pick the follow driver and persists it", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);
		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		const panel = screen.getByTestId("notes-settings-panel");
		await user.click(within(panel).getByRole("tab", { name: "Follow" }));
		expect(within(panel).getByText("Speech follow hint")).toBeInTheDocument();
		await user.click(within(panel).getByRole("button", { name: "Volume scroll" }));
		expect(within(panel).getByText("Volume follow hint")).toBeInTheDocument();
		await waitFor(() => {
			expect(JSON.parse(localStorage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY) ?? "")).toMatchObject({
				followDriver: "volume",
			});
		});
	});

	it("supports custom colours and resetting back to defaults", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);
		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		const panel = screen.getByTestId("notes-settings-panel");
		const scoped = within(panel);
		const shell = screen.getByTestId("notes-window-shell");
		await user.click(scoped.getByRole("tab", { name: "Appearance" }));

		fireEvent.change(scoped.getByLabelText("Custom background color"), {
			target: { value: "#123456" },
		});
		fireEvent.change(scoped.getByLabelText("Custom text color"), {
			target: { value: "#abcdef" },
		});
		expect(shell.style.backgroundColor).toBe("rgba(18, 52, 86, 0.88)");
		expect(shell.style.color).toBe("rgb(171, 205, 239)");

		await user.click(scoped.getByRole("button", { name: "Reset to default" }));
		expect(shell.style.backgroundColor).toBe("rgba(11, 13, 18, 0.88)");
		expect(shell.style.color).toBe("rgb(255, 255, 255)");
	});
});

describe("NotesWindow AI script generation", () => {
	let scrollElement: HTMLElement;
	const notesAiStatus = vi.fn();
	const notesGenerateScript = vi.fn();

	function stubElectronApi() {
		Object.defineProperty(window, "electronAPI", {
			configurable: true,
			value: { notesAiStatus, notesGenerateScript },
		});
	}

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		notesAiStatus.mockReset();
		notesGenerateScript.mockReset();
		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		tiptapState.options = null;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn(() => 1),
		);
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(window, "electronAPI");
	});

	it("generates a script into the note and closes the panel", async () => {
		const user = userEvent.setup();
		stubElectronApi();
		notesAiStatus.mockResolvedValue({
			configured: true,
			model: "gpt-4o",
			providerLabel: "OpenAI API",
		});
		notesGenerateScript.mockResolvedValue({
			success: true,
			script: "First line\nSecond line & more",
		});
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		const dialog = screen.getByRole("dialog", { name: "Generate a script with AI" });
		expect(await within(dialog).findByText("Model: OpenAI API · gpt-4o")).toBeInTheDocument();

		await user.type(within(dialog).getByRole("textbox", { name: "What is it about?" }), "intro");
		await user.click(within(dialog).getByRole("button", { name: "Generate script" }));

		await waitFor(() => {
			expect(notesGenerateScript).toHaveBeenCalledWith({ prompt: "intro", locale: "en" });
		});
		expect(setContent).toHaveBeenCalledWith("<p>First line</p><p>Second line &amp; more</p>");
		expect(screen.queryByTestId("notes-ai-panel")).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
	});

	it("appends to existing content when requested", async () => {
		const user = userEvent.setup();
		localStorage.setItem("notes", "<p>Old script</p>");
		getHTML.mockReturnValue("<p>Old script</p>");
		stubElectronApi();
		notesAiStatus.mockResolvedValue({ configured: true, model: "gpt-4o" });
		notesGenerateScript.mockResolvedValue({ success: true, script: "New ending" });
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		const dialog = screen.getByRole("dialog", { name: "Generate a script with AI" });
		await within(dialog).findByText("Model: gpt-4o");
		await user.type(within(dialog).getByRole("textbox", { name: "What is it about?" }), "ending");
		await user.click(within(dialog).getByRole("button", { name: "Append" }));
		await user.click(within(dialog).getByRole("button", { name: "Generate script" }));

		await waitFor(() =>
			expect(setContent).toHaveBeenCalledWith("<p>Old script</p><p>New ending</p>"),
		);
	});

	it("explains when AI is not configured and keeps generation disabled", async () => {
		const user = userEvent.setup();
		stubElectronApi();
		notesAiStatus.mockResolvedValue({ configured: false });
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		const dialog = screen.getByRole("dialog", { name: "Generate a script with AI" });
		expect(await within(dialog).findByText("AI not configured")).toBeInTheDocument();
		await user.type(within(dialog).getByRole("textbox", { name: "What is it about?" }), "intro");
		expect(within(dialog).getByRole("button", { name: "Generate script" })).toBeDisabled();
	});

	it("surfaces generation errors in the panel", async () => {
		const user = userEvent.setup();
		stubElectronApi();
		notesAiStatus.mockResolvedValue({ configured: true, model: "gpt-4o" });
		notesGenerateScript.mockResolvedValue({ success: false, error: "rate limited" });
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		const dialog = screen.getByRole("dialog", { name: "Generate a script with AI" });
		await within(dialog).findByText("Model: gpt-4o");
		await user.type(within(dialog).getByRole("textbox", { name: "What is it about?" }), "intro");
		await user.click(within(dialog).getByRole("button", { name: "Generate script" }));

		expect(await within(dialog).findByRole("alert")).toHaveTextContent(
			"Couldn't generate: rate limited",
		);
		expect(screen.getByTestId("notes-ai-panel")).toBeInTheDocument();
	});
});

describe("NotesWindow empty state and persistence", () => {
	let scrollElement: HTMLElement;

	beforeEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			value: createStorage(),
			configurable: true,
		});
		scrollElement = document.createElement("div");
		Object.defineProperties(scrollElement, {
			scrollHeight: { value: 200, configurable: true },
			clientHeight: { value: 100, configurable: true },
		});
		scrollElement.scrollTop = 0;
		tiptapState.editor = createEditor(scrollElement);
		tiptapState.options = null;
		vi.stubGlobal(
			"requestAnimationFrame",
			vi.fn(() => 1),
		);
		vi.stubGlobal("cancelAnimationFrame", vi.fn());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("offers to start typing or generate with AI when the note is empty", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Done" }));
		expect(screen.getByText("No script yet")).toBeInTheDocument();
		expect(screen.getByText("Start typing")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Start typing" }));
		expect(screen.queryByText("No script yet")).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
	});

	it("loads legacy note content and saves editor updates", () => {
		localStorage.setItem("notes", "First\nSecond");
		render(<NotesWindow />);

		expect(tiptapState.options?.content).toBe("<p>First</p><p>Second</p>");
		act(() => {
			tiptapState.options?.onUpdate({
				editor: { getHTML: () => "<p>Updated</p>" },
			});
		});
		expect(localStorage.getItem("notes")).toBe("<p>Updated</p>");
	});

	it("still writes nothing on mount when StrictMode double-invokes effects", () => {
		render(
			<StrictMode>
				<NotesWindow />
			</StrictMode>,
		);

		expect(localStorage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY)).toBeNull();
	});

	it("persists mode changes without persisting playback", async () => {
		const user = userEvent.setup();
		render(<NotesWindow />);

		await user.click(screen.getByRole("button", { name: "Follow" }));
		await user.click(screen.getByRole("button", { name: "Play" }));

		await waitFor(() => {
			expect(JSON.parse(localStorage.getItem(NOTES_TELEPROMPTER_STORAGE_KEY) ?? "")).toEqual({
				...DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
				mode: "follow",
			});
		});
	});
});

describe("NotesWindow stylesheet", () => {
	const read = (file: string) =>
		readFileSync(resolve(process.cwd(), "src/components/launch", file), "utf8");

	it("is imported as plain CSS, never as a CSS module", () => {
		const source = read("NotesWindow.tsx");

		expect(source).toContain('import "./NotesWindow.css"');
		expect(source).not.toContain(".module.css");
	});

	it("keeps the note body a scroll container and starts its text near the top", () => {
		const css = read("NotesWindow.css");
		const body = css.match(/\.tiptap\s*\{[^}]*\}/)?.[0] ?? "";
		const source = read("NotesWindow.tsx");

		expect(body).toMatch(/height:\s*100%/);
		expect(body).toMatch(/overflow-y:\s*auto/);
		expect(body).toMatch(/overflow-x:\s*auto/);
		expect(body).toMatch(/padding-block-start:\s*var\(--notes-focus-inset,\s*2rem\)/);
		expect(body).toMatch(/padding-inline:\s*1\.25rem/);
		expect(body).toMatch(/padding-block-end:\s*calc\(100vh - var\(--notes-focus-inset,\s*2rem\)\)/);
		// The mode/format toolbar lives at the bottom with the transport dock, not above the script.
		expect(source.indexOf("<NotesToolbar")).toBeGreaterThan(source.indexOf("bottom-0"));
	});

	it("drives writing modes from the text direction setting", () => {
		const css = read("NotesWindow.css");

		expect(css).toMatch(/\[data-text-direction="horizontal-rtl"\]\s*\{[^}]*direction:\s*rtl/);
		expect(css).toMatch(
			/\[data-text-direction="vertical-rl"\]\s*\{[^}]*writing-mode:\s*vertical-rl/,
		);
		expect(css).toMatch(
			/\[data-text-direction="vertical-lr"\]\s*\{[^}]*writing-mode:\s*vertical-lr/,
		);
		expect(css).not.toContain("scaleX(-1)");
	});

	it("paints follow-mode line highlights without touching the editor DOM", () => {
		const css = read("NotesWindow.css");

		expect(css).toMatch(/::highlight\(notes-spoken\)/);
		expect(css).toMatch(/::highlight\(notes-hidden\)/);
		expect(css).toMatch(/::highlight\(notes-next\)/);
	});

	it("keeps a window drag region and a quiet settings scrollbar", () => {
		const css = read("NotesWindow.css");
		const source = read("NotesWindow.tsx");

		expect(css).toMatch(/-webkit-app-region:\s*drag/);
		expect(css).toMatch(/-webkit-app-region:\s*no-drag/);
		expect(css).toMatch(/app-region:\s*drag/);
		expect(css).toMatch(/app-region:\s*no-drag/);
		expect(css).toMatch(/\.notes-settings-scroll::-webkit-scrollbar\s*\{[^}]*width:\s*4px/);
		// The dedicated top drag bar is the window's move handle; the toolbar below is not.
		expect(source).toContain('data-testid="notes-drag-bar"');
		expect(source).toContain("notes-drag-region");
		// Frameless window: the drag bar also carries the only way to close it.
		expect(source).toContain('data-testid="notes-close-button"');
		expect(source).toContain("window.close()");
	});
});
