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
		document.body.style.cursor = "";
		document.body.style.userSelect = "";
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
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const handle = separator(container, "shell.resizeInspector");
		expect(body.style.getPropertyValue("--inspector-w")).toBe("340px");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 500 });
		});
		expect(body.style.getPropertyValue("--inspector-w")).toBe("440px");
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(localStorage.getItem("os-editor-inspector-width")).toBe("440");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 320 });
			fireEvent.pointerUp(window);
		});
		expect(body.style.getPropertyValue("--inspector-w")).toBe("360px");
		expect(localStorage.getItem("os-editor-inspector-width")).toBe("360");
	});

	it("starts an unsaved inspector drag from its minimum width and clamps at both bounds", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const handle = separator(container, "shell.resizeInspector");
		expect(body.style.getPropertyValue("--inspector-w")).toBe("");

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 5000 });
		});
		expect(body.style.getPropertyValue("--inspector-w")).toBe(`${MAX_INSPECTOR_WIDTH_PX}px`);
		act(() => {
			fireEvent.pointerMove(window, { clientX: -5000 });
			fireEvent.pointerUp(window);
		});
		expect(body.style.getPropertyValue("--inspector-w")).toBe(`${MIN_INSPECTOR_WIDTH_PX}px`);
		expect(localStorage.getItem("os-editor-inspector-width")).toBe(String(MIN_INSPECTOR_WIDTH_PX));
	});

	it("restores a saved inspector width within bounds", () => {
		localStorage.setItem("os-editor-inspector-width", "9999");
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		expect(body.style.getPropertyValue("--inspector-w")).toBe(`${MAX_INSPECTOR_WIDTH_PX}px`);
	});

	it("drags the chat panel's left edge and clamps to its bounds", () => {
		const { container } = renderShell();
		const handle = separator(container, "shell.resizeChatPanel");
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		expect(body.style.gridTemplateColumns).toBe(`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX}px`);

		// Dragging left widens the right panel.
		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 300 });
		});
		expect(body.style.gridTemplateColumns).toBe(
			`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX + 100}px`,
		);
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(localStorage.getItem("os-editor-chat-width")).toBe(String(DEFAULT_CHAT_WIDTH_PX + 100));

		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 5000 });
		});
		expect(body.style.gridTemplateColumns).toBe(`auto minmax(0, 1fr) ${MIN_CHAT_WIDTH_PX}px`);
		act(() => {
			fireEvent.pointerMove(window, { clientX: -5000 });
			fireEvent.pointerUp(window);
		});
		expect(body.style.gridTemplateColumns).toBe(`auto minmax(0, 1fr) ${MAX_CHAT_WIDTH_PX}px`);
		expect(localStorage.getItem("os-editor-chat-width")).toBe(String(MAX_CHAT_WIDTH_PX));
	});

	it("keeps the inspector as its own partition beside the preview and chat zones", () => {
		const { container } = renderShell();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const body = stage.parentElement as HTMLElement;
		const inspectorPanel = container.querySelector("[data-inspector-panel]") as HTMLElement;
		expect(inspectorPanel).not.toBeNull();
		// The config panel is a sibling zone in the body grid, not floating inside the preview.
		expect(stage.contains(inspectorPanel)).toBe(false);
		expect(body.children.length).toBe(3);
		expect(body.children[0].contains(inspectorPanel)).toBe(true);
		expect(body.children[1]).toBe(stage);
		expect(body.children[2].getAttribute("aria-label")).toBe("shell.aiEditor");
		// The chat resize handle lives inside the chat panel, on its preview-facing edge.
		expect(body.children[2].querySelector('[role="separator"]')).not.toBeNull();
		// Every partition boundary exposes a separator.
		expect(separator(container, "shell.resizeInspector")).toBeInTheDocument();
		expect(separator(container, "shell.resizeChatPanel")).toBeInTheDocument();
		expect(separator(container, "shell.resizeTimeline")).toBeInTheDocument();
	});

	it("locks the resize cursor while dragging and restores it on pointer up", () => {
		const { container } = renderShell();
		const handle = separator(container, "shell.resizeChatPanel");
		act(() => {
			fireEvent.pointerDown(handle, { clientX: 400 });
		});
		expect(document.body.style.cursor).toBe("col-resize");
		expect(document.body.style.userSelect).toBe("none");
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(document.body.style.cursor).toBe("");
		expect(document.body.style.userSelect).toBe("");
	});

	it("swaps the inspector with the preview by dragging its grip to the middle slot", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		const grip = container.querySelector('[aria-label="shell.dockInspector"]') as HTMLElement;
		expect(grip).not.toBeNull();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		const agent = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;

		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 40, clientY: 80 });
		});
		// Pressing the grip alone is a click: no cursor change and no drag state yet.
		expect(document.body.style.cursor).toBe("");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(agent).not.toHaveAttribute("data-dock-state");

		act(() => {
			fireEvent.pointerMove(window, { clientX: 600, clientY: 350 });
		});
		expect(document.body.style.cursor).toBe("grabbing");
		// No full-body overlay: the real source panel dims, and nothing is highlighted until hover.
		expect(container.querySelector("[data-dock-overlay]")).toBeNull();
		expect(inspectorWrap).toHaveAttribute("data-dock-state", "dragging");
		// Hovering the middle slot highlights the preview directly.
		expect(stage).toHaveAttribute("data-dock-state", "target");
		expect(agent).not.toHaveAttribute("data-dock-state");

		act(() => {
			fireEvent.pointerUp(window, { clientX: 600, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "preview-inspector-chat");
		expect(body.style.gridTemplateColumns).toBe(`minmax(0, 1fr) auto ${DEFAULT_CHAT_WIDTH_PX}px`);
		expect(stage.style.order).toBe("0");
		expect(inspectorWrap?.style.order).toBe("1");
		expect(agent.style.order).toBe("2");
		expect(inspectorWrap).toHaveAttribute("data-side", "right");
		expect(agent).toHaveAttribute("data-side", "right");
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["preview","inspector","chat"]');
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(agent).not.toHaveAttribute("data-dock-state");
		expect(document.body.style.cursor).toBe("");
	});

	it("swaps the preview with the chat by dragging the preview grip to the right slot", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		const agent = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;
		expect(stage.style.order).toBe("1");
		const grip = container.querySelector('[aria-label="shell.dockPreview"]') as HTMLElement;
		expect(grip).not.toBeNull();

		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 600, clientY: 20 });
			fireEvent.pointerMove(window, { clientX: 900, clientY: 350 });
		});
		// Dragging the preview dims it and directly highlights the hovered chat panel.
		expect(stage).toHaveAttribute("data-dock-state", "dragging");
		expect(agent).toHaveAttribute("data-dock-state", "target");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");

		act(() => {
			fireEvent.pointerUp(window, { clientX: 900, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-chat-preview");
		expect(body.style.gridTemplateColumns).toBe(`auto ${DEFAULT_CHAT_WIDTH_PX}px minmax(0, 1fr)`);
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(agent).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap?.style.order).toBe("0");
		expect(agent.style.order).toBe("1");
		expect(stage.style.order).toBe("2");
		expect(inspectorWrap).toHaveAttribute("data-side", "left");
		expect(agent).toHaveAttribute("data-side", "left");
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["inspector","chat","preview"]');
	});

	it("moves the preview to the rightmost slot from the keyboard", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const grip = container.querySelector('[aria-label="shell.dockPreview"]') as HTMLElement;
		act(() => {
			fireEvent.keyDown(grip, { key: "Enter" });
		});
		// The preview starts in the middle slot and shifts to the next one (chat's old slot).
		expect(body).toHaveAttribute("data-panel-layout", "inspector-chat-preview");
		expect(stage.style.order).toBe("2");
		expect(body.style.gridTemplateColumns).toBe(`auto ${DEFAULT_CHAT_WIDTH_PX}px minmax(0, 1fr)`);
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["inspector","chat","preview"]');
	});

	it("swaps the panels by dragging the chat grip across from a restored right-docked inspector", () => {
		localStorage.setItem("os-editor-inspector-side", "right");
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		// The legacy right-docked setting migrates to chat | preview | inspector.
		expect(body).toHaveAttribute("data-panel-layout", "chat-preview-inspector");
		expect(body.style.gridTemplateColumns).toBe(`${DEFAULT_CHAT_WIDTH_PX}px minmax(0, 1fr) auto`);
		const grip = container.querySelector('[aria-label="shell.dockChat"]') as HTMLElement;
		expect(grip).not.toBeNull();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		const agent = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;

		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 300, clientY: 60 });
			fireEvent.pointerMove(window, { clientX: 900, clientY: 350 });
		});
		expect(agent).toHaveAttribute("data-dock-state", "dragging");
		expect(inspectorWrap).toHaveAttribute("data-dock-state", "target");
		expect(stage).not.toHaveAttribute("data-dock-state");

		act(() => {
			fireEvent.pointerUp(window, { clientX: 900, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		expect(body.style.gridTemplateColumns).toBe(`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX}px`);
		expect(agent).toHaveAttribute("data-side", "right");
		expect(inspectorWrap).toHaveAttribute("data-side", "left");
		expect(agent).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["inspector","preview","chat"]');
	});

	it("treats a click or tiny pointer jitter on a dock grip as no drag", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		const grip = container.querySelector('[aria-label="shell.dockInspector"]') as HTMLElement;
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;

		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 600, clientY: 350 });
			fireEvent.pointerUp(window, { clientX: 600, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		expect(document.body.style.cursor).toBe("");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(stage).not.toHaveAttribute("data-dock-state");

		// Sub-threshold movement is still a click, even if the pointer lands on another slot.
		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 600, clientY: 350 });
			fireEvent.pointerMove(window, { clientX: 602, clientY: 351 });
		});
		expect(document.body.style.cursor).toBe("");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(stage).not.toHaveAttribute("data-dock-state");
		act(() => {
			fireEvent.pointerUp(window, { clientX: 602, clientY: 351 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		expect(localStorage.getItem("os-editor-panel-order")).toBeNull();
	});

	it("cancels a dock drag on the current slot, outside the body, or with Escape", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		const grip = container.querySelector('[aria-label="shell.dockInspector"]') as HTMLElement;
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		const agent = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;

		// Dropping on the current slot keeps the layout as it was and highlights no other panel.
		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 40, clientY: 80 });
			fireEvent.pointerMove(window, { clientX: 200, clientY: 350 });
		});
		expect(inspectorWrap).toHaveAttribute("data-dock-state", "dragging");
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(agent).not.toHaveAttribute("data-dock-state");
		act(() => {
			fireEvent.pointerUp(window, { clientX: 200, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		expect(localStorage.getItem("os-editor-panel-order")).toBeNull();
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");

		// Releasing outside the body cancels too, even after hovering a valid target.
		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 40, clientY: 80 });
			fireEvent.pointerMove(window, { clientX: 600, clientY: 350 });
			fireEvent.pointerUp(window, { clientX: 1400, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
		expect(localStorage.getItem("os-editor-panel-order")).toBeNull();
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");

		// Escape aborts an in-flight drag, clears the highlight, and restores the cursor.
		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 40, clientY: 80 });
			fireEvent.pointerMove(window, { clientX: 600, clientY: 350 });
		});
		expect(stage).toHaveAttribute("data-dock-state", "target");
		expect(inspectorWrap).toHaveAttribute("data-dock-state", "dragging");
		act(() => {
			fireEvent.keyDown(window, { key: "Escape" });
		});
		expect(stage).not.toHaveAttribute("data-dock-state");
		expect(inspectorWrap).not.toHaveAttribute("data-dock-state");
		expect(document.body.style.cursor).toBe("");
		expect(body).toHaveAttribute("data-panel-layout", "inspector-preview-chat");
	});

	it("resizes both panels from their inner edges when docked on the right", () => {
		localStorage.setItem("os-editor-inspector-side", "right");
		localStorage.setItem("os-editor-inspector-width", "340");
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		expect(body.style.gridTemplateColumns).toBe(`${DEFAULT_CHAT_WIDTH_PX}px minmax(0, 1fr) auto`);

		// Right-docked inspector: dragging its left edge toward the preview widens it.
		const inspectorHandle = separator(container, "shell.resizeInspector");
		act(() => {
			fireEvent.pointerDown(inspectorHandle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 300 });
		});
		expect(body.style.getPropertyValue("--inspector-w")).toBe("440px");
		act(() => {
			fireEvent.pointerUp(window);
		});

		// Left-docked chat: dragging its right edge toward the preview widens it.
		const chatHandle = separator(container, "shell.resizeChatPanel");
		expect(chatHandle.style.left).toBe("100%");
		act(() => {
			fireEvent.pointerDown(chatHandle, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 500 });
		});
		expect(body.style.gridTemplateColumns).toBe(
			`${DEFAULT_CHAT_WIDTH_PX + 100}px minmax(0, 1fr) auto`,
		);
		act(() => {
			fireEvent.pointerUp(window);
		});
		expect(localStorage.getItem("os-editor-chat-width")).toBe(String(DEFAULT_CHAT_WIDTH_PX + 100));
	});

	it("moves the preview when chat is closed and reopens chat in the last slot", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		mockBodyRect(body);
		const toggleChat = container.querySelector(
			'button[aria-label="topbar.toggleChatPanel"]',
		) as HTMLElement;
		act(() => {
			fireEvent.click(toggleChat);
		});
		expect(container.querySelector('[aria-label="shell.aiEditor"]')).toBeNull();
		expect(body.style.gridTemplateColumns).toBe("auto minmax(0, 1fr)");

		const grip = container.querySelector('[aria-label="shell.dockInspector"]') as HTMLElement;
		act(() => {
			fireEvent.pointerDown(grip, { button: 0, clientX: 40, clientY: 80 });
			fireEvent.pointerMove(window, { clientX: 900, clientY: 350 });
			fireEvent.pointerUp(window, { clientX: 900, clientY: 350 });
		});
		expect(body).toHaveAttribute("data-panel-layout", "preview-inspector");
		expect(body.style.gridTemplateColumns).toBe("minmax(0, 1fr) auto");

		act(() => {
			fireEvent.click(toggleChat);
		});
		expect(body).toHaveAttribute("data-panel-layout", "preview-inspector-chat");
		expect(body.style.gridTemplateColumns).toBe(`minmax(0, 1fr) auto ${DEFAULT_CHAT_WIDTH_PX}px`);
		expect(container.querySelector('[aria-label="shell.aiEditor"]')).toHaveAttribute(
			"data-side",
			"right",
		);
	});

	it("cycles a panel through the visible slots with the keyboard", () => {
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const inspectorGrip = container.querySelector(
			'[aria-label="shell.dockInspector"]',
		) as HTMLElement;
		act(() => {
			fireEvent.keyDown(inspectorGrip, { key: "Enter" });
		});
		expect(body).toHaveAttribute("data-panel-layout", "preview-inspector-chat");
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["preview","inspector","chat"]');

		const chatGrip = container.querySelector('[aria-label="shell.dockChat"]') as HTMLElement;
		act(() => {
			fireEvent.keyDown(chatGrip, { key: " " });
		});
		// Chat was last, so it wraps around and swaps with the first panel (preview).
		expect(body).toHaveAttribute("data-panel-layout", "chat-inspector-preview");
		expect(localStorage.getItem("os-editor-panel-order")).toBe('["chat","inspector","preview"]');
	});

	it("restores a custom saved panel order", () => {
		localStorage.setItem("os-editor-panel-order", JSON.stringify(["inspector", "chat", "preview"]));
		const { container } = renderShell();
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		expect(body).toHaveAttribute("data-panel-layout", "inspector-chat-preview");
		expect(body.style.gridTemplateColumns).toBe(`auto ${DEFAULT_CHAT_WIDTH_PX}px minmax(0, 1fr)`);
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		expect(stage.style.order).toBe("2");
		expect(container.querySelector('[aria-label="shell.aiEditor"]')).toHaveAttribute(
			"data-side",
			"left",
		);
	});

	it("toggles the chat into a full-height sidebar spanning the timeline footer", () => {
		const { container } = renderShell();
		const app = container.firstElementChild as HTMLElement;
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const chat = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;
		const toggle = container.querySelector(
			'button[aria-label="chat.fullHeight"]',
		) as HTMLButtonElement;
		expect(toggle).not.toBeNull();
		expect(toggle).toHaveAttribute("aria-pressed", "false");
		expect(container.querySelector('[aria-label="shell.dockChat"]')).not.toBeNull();
		expect(app).toHaveAttribute("data-chat-layout", "inline");

		act(() => {
			fireEvent.click(toggle);
		});
		expect(app).toHaveAttribute("data-chat-layout", "sidebar");
		expect(toggle).toHaveAttribute("aria-pressed", "true");
		expect(localStorage.getItem("os-editor-chat-full-height")).toBe("true");
		expect(app.style.gridTemplateColumns).toBe(`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX}px`);
		// The chat panel stays in the same React tree position (so its conversation state
		// survives); only its grid placement changes.
		expect(chat.parentElement).toBe(body);
		expect(chat.style.gridColumn).toBe("3");
		expect(chat.style.gridRow).toBe("2 / 4");
		expect(chat).toHaveAttribute("data-side", "right");
		expect(container.querySelector('[aria-label="shell.dockChat"]')).toBeNull();

		// Only inspector and preview remain in the dock row; the timeline footer spans those
		// main columns and stops where the sidebar begins.
		expect(body.style.gridTemplateColumns).toBe("auto minmax(0, 1fr)");
		const timelineFooter = separator(container, "shell.resizeTimeline")
			.parentElement as HTMLElement;
		expect(timelineFooter.style.gridColumn).toBe("1 / 3");
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		expect(inspectorWrap?.style.gridColumn).toBe("1");
		expect(inspectorWrap?.style.gridRow).toBe("2");
		expect(stage.style.gridColumn).toBe("2");
		expect(stage.style.gridRow).toBe("2");

		// Dragging the sidebar edge resizes the app-level sidebar column, not the body grid.
		const resize = separator(container, "shell.resizeChatPanel");
		act(() => {
			fireEvent.pointerDown(resize, { clientX: 400 });
			fireEvent.pointerMove(window, { clientX: 350 });
		});
		expect(app.style.gridTemplateColumns).toBe(
			`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX + 50}px`,
		);
		expect(body.style.gridTemplateColumns).toBe("auto minmax(0, 1fr)");
		act(() => {
			fireEvent.pointerUp(window);
		});

		act(() => {
			fireEvent.click(toggle);
		});
		expect(app).toHaveAttribute("data-chat-layout", "inline");
		expect(chat.parentElement).toBe(body);
		expect(chat.style.gridColumn).toBe("");
		expect(chat.style.gridRow).toBe("");
		expect(chat.style.order).toBe("2");
		expect(body.style.gridTemplateColumns).toBe(
			`auto minmax(0, 1fr) ${DEFAULT_CHAT_WIDTH_PX + 50}px`,
		);
		expect(timelineFooter.style.gridColumn).toBe("");
		expect(app.style.gridTemplateColumns).toBe("");
	});

	it("restores a full-height sidebar on the left from saved layout", () => {
		localStorage.setItem("os-editor-panel-order", JSON.stringify(["chat", "inspector", "preview"]));
		localStorage.setItem("os-editor-chat-full-height", "true");
		const { container } = renderShell();
		const app = container.firstElementChild as HTMLElement;
		const body = container.querySelector('[aria-label="shell.previewStage"]')
			?.parentElement as HTMLElement;
		const chat = container.querySelector('[aria-label="shell.aiEditor"]') as HTMLElement;
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const inspectorWrap = container
			.querySelector("[data-inspector-panel]")
			?.closest("[data-side]") as HTMLElement | null;
		expect(app).toHaveAttribute("data-chat-layout", "sidebar");
		expect(app.style.gridTemplateColumns).toBe(`${DEFAULT_CHAT_WIDTH_PX}px auto minmax(0, 1fr)`);
		expect(chat.style.gridColumn).toBe("1");
		expect(chat.style.gridRow).toBe("2 / 4");
		expect(chat).toHaveAttribute("data-side", "left");
		expect(body.style.gridTemplateColumns).toBe("auto minmax(0, 1fr)");
		expect(inspectorWrap?.style.gridColumn).toBe("2");
		expect(stage.style.gridColumn).toBe("3");
		expect(separator(container, "shell.resizeTimeline").parentElement?.style.gridColumn).toBe(
			"2 / -1",
		);
		expect(container.querySelector('button[aria-label="chat.fullHeight"]')).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	});

	it("keeps the stage size-container wrapper across full-height toggles with a saved inspector width", () => {
		localStorage.setItem("os-editor-inspector-width", "340");
		const { container } = renderShell();
		const stage = container.querySelector('[aria-label="shell.previewStage"]') as HTMLElement;
		const toggle = container.querySelector(
			'button[aria-label="chat.fullHeight"]',
		) as HTMLButtonElement;
		const expectStageShell = () => {
			const inner = stage.firstElementChild as HTMLElement;
			expect(inner.className).toContain("stageInner");
			expect(inner.children).toHaveLength(2);
			expect(inner.children[0]).toHaveAttribute("data-preview-header");
			expect(inner.children[1].className).toContain("stageCanvas");
		};
		expectStageShell();
		act(() => {
			fireEvent.click(toggle);
		});
		expectStageShell();
		act(() => {
			fireEvent.click(toggle);
		});
		expectStageShell();
	});
});

function mockBodyRect(body: HTMLElement) {
	body.getBoundingClientRect = () =>
		({
			left: 0,
			top: 0,
			right: 1200,
			bottom: 700,
			width: 1200,
			height: 700,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		}) as DOMRect;
}
