// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/ShortcutsContext", async () => {
	const { DEFAULT_SHORTCUTS } = await import("@/lib/shortcuts");
	return {
		useShortcuts: () => ({
			shortcuts: DEFAULT_SHORTCUTS,
			isMac: false,
			isConfigOpen: false,
			openConfig: vi.fn(),
			closeConfig: vi.fn(),
			setShortcuts: vi.fn(),
			persistShortcuts: () => Promise.resolve(true),
		}),
	};
});

vi.mock("@/contexts/I18nContext", () => ({
	useI18n: () => ({
		locale: "en",
		setLocale: vi.fn(),
	}),
	useScopedT: () => (key: string) => key,
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { EditorDialogsProvider } from "@/contexts/EditorDialogsContext";
import {
	DEFAULT_CHAT_WIDTH_PX,
	MAX_CHAT_WIDTH_PX,
	MAX_INSPECTOR_WIDTH_PX,
	MIN_CHAT_WIDTH_PX,
	MIN_INSPECTOR_WIDTH_PX,
	NewEditorShell,
} from "./NewEditorShell";

function renderShell() {
	return render(
		<TooltipProvider>
			<EditorDialogsProvider>
				<NewEditorShell />
			</EditorDialogsProvider>
		</TooltipProvider>,
	);
}

function separator(container: HTMLElement, label: string) {
	const handle = container.querySelector(
		`[role="separator"][aria-label="${label}"]`,
	) as HTMLElement | null;
	expect(handle).not.toBeNull();
	return handle as HTMLElement;
}

describe("NewEditorShell side panel resizing", () => {
	beforeEach(() => {
		localStorage.clear();
		(window as unknown as { electronAPI?: unknown }).electronAPI = {
			onAiEditionChatEvent: () => () => {
				/* unsubscribe */
			},
			sendAiEditionChatPrompt: () => {
				/* mock */
			},
			setTitleBarOverlay: () => {
				/* noop */
			},
			setHasUnsavedChanges: () => {
				/* noop */
			},
			onRequestCloseConfirm: () => () => {
				/* unsubscribe */
			},
			onRequestSaveBeforeClose: () => () => {
				/* unsubscribe */
			},
			sendCloseConfirmResponse: () => {
				/* noop */
			},
			findRecordingCamera: () => Promise.resolve(null),
			preparePreviewAudioTrack: () => Promise.resolve(null),
			isAppPackaged: () => false,
		};
		Element.prototype.scrollTo = () => {
			/* no scrolling in jsdom */
		};
		(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver = class {
			observe() {
				/* noop */
			}
			unobserve() {
				/* noop */
			}
			disconnect() {
				/* noop */
			}
		};
	});

	afterEach(() => {
		cleanup();
		localStorage.clear();
	});

	it("drags the inspector's right edge wider and narrower, persisting the width", () => {
		localStorage.setItem("os-editor-inspector-width", "340");
		const { container } = renderShell();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const handle = separator(container, "shell.resizeInspector");
		expect(stage.style.getPropertyValue("--inspector-w")).toBe("340px");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 500 });
		});
		expect(stage.style.getPropertyValue("--inspector-w")).toBe("440px");
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(localStorage.getItem("os-editor-inspector-width")).toBe("440");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 320 });
			fireEvent.pointerUp(window);
		});
		expect(stage.style.getPropertyValue("--inspector-w")).toBe("360px");
		expect(localStorage.getItem("os-editor-inspector-width")).toBe("360");
	});

	it("starts an unsaved inspector drag from its minimum width and clamps at both bounds", () => {
		const { container } = renderShell();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const handle = separator(container, "shell.resizeInspector");
		expect(stage.style.getPropertyValue("--inspector-w")).toBe("");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 5000 });
		});
		expect(stage.style.getPropertyValue("--inspector-w")).toBe(`${MAX_INSPECTOR_WIDTH_PX}px`);
		act(() => {
			fireEvent.pointerMove(window, { clientX: -5000 });
			fireEvent.pointerUp(window);
		});
		expect(stage.style.getPropertyValue("--inspector-w")).toBe(`${MIN_INSPECTOR_WIDTH_PX}px`);
		expect(localStorage.getItem("os-editor-inspector-width")).toBe(String(MIN_INSPECTOR_WIDTH_PX));
	});

	it("restores a saved inspector width within bounds", () => {
		localStorage.setItem("os-editor-inspector-width", "9999");
		const { container } = renderShell();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		expect(stage.style.getPropertyValue("--inspector-w")).toBe(`${MAX_INSPECTOR_WIDTH_PX}px`);
	});

	it("drags the chat panel's left edge and clamps to its bounds", () => {
		const { container } = renderShell();
		const handle = separator(container, "shell.resizeChatPanel");
		const body = handle.parentElement as HTMLElement;
		expect(body.style.gridTemplateColumns).toBe(`1fr ${DEFAULT_CHAT_WIDTH_PX}px`);

		// Dragging left widens the right panel.
		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 300 });
		});
		expect(body.style.gridTemplateColumns).toBe(`1fr ${DEFAULT_CHAT_WIDTH_PX + 100}px`);
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(localStorage.getItem("os-editor-chat-width")).toBe(String(DEFAULT_CHAT_WIDTH_PX + 100));

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 5000 });
		});
		expect(body.style.gridTemplateColumns).toBe(`1fr ${MIN_CHAT_WIDTH_PX}px`);
		act(() => {
			fireEvent.pointerMove(window, { clientX: -5000 });
			fireEvent.pointerUp(window);
		});
		expect(body.style.gridTemplateColumns).toBe(`1fr ${MAX_CHAT_WIDTH_PX}px`);
		expect(localStorage.getItem("os-editor-chat-width")).toBe(String(MAX_CHAT_WIDTH_PX));
	});
});
