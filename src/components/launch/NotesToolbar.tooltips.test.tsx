// @vitest-environment jsdom
// The teleprompter controls keep their names as the tooltips. Mode buttons expose a short
// visible name and explain what the mode does in the tooltip; Play/Pause is one action button
// whose name and tooltip change together (no `aria-pressed`, see
// technical-documentation/engineering/tooltips.md).

import "@testing-library/jest-dom";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/contexts/I18nContext";
import { LOCALE_STORAGE_KEY } from "@/i18n/config";
import { NotesControlDock, NotesToolbar, type NotesToolbarProps } from "./NotesToolbar";

// jsdom has none, and a Radix tooltip measures its trigger when it opens.
class StubResizeObserver {
	observe() {
		return undefined;
	}
	unobserve() {
		return undefined;
	}
	disconnect() {
		return undefined;
	}
}

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", StubResizeObserver);
	localStorage.clear();
	localStorage.setItem(LOCALE_STORAGE_KEY, "en");
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	localStorage.clear();
});

const editor = {
	isActive: () => false,
	on: vi.fn(),
	off: vi.fn(),
} as unknown as Editor;

function renderToolbar(overrides: Partial<NotesToolbarProps> = {}) {
	render(
		<I18nProvider>
			<TooltipProvider>
				<NotesToolbar
					mode="constant"
					isEditing={false}
					settingsOpen={false}
					onSelectMode={vi.fn()}
					onToggleEditing={vi.fn()}
					onToggleSettings={vi.fn()}
					onOpenAi={vi.fn()}
					{...overrides}
				/>
			</TooltipProvider>
		</I18nProvider>,
	);
}

function renderDock(isPlaying = false) {
	render(
		<I18nProvider>
			<TooltipProvider>
				<NotesControlDock
					editor={editor}
					mode="constant"
					isPlaying={isPlaying}
					speed={40}
					fontSize={16}
					onTogglePlaying={vi.fn()}
					onBackToTop={vi.fn()}
					onDecreaseSpeed={vi.fn()}
					onIncreaseSpeed={vi.fn()}
					onDecreaseFontSize={vi.fn()}
					onIncreaseFontSize={vi.fn()}
				/>
			</TooltipProvider>
		</I18nProvider>,
	);
}

// Radix draws the visible tooltip and a visually hidden `role="tooltip"` copy for assistive
// technology, so the styled node is found by its slot.
const visibleTooltip = () => document.querySelector('[data-slot="tooltip-content"]');

describe("NotesToolbar tooltips", () => {
	it("explains what follow-voice mode does while keeping its short name", () => {
		renderToolbar();
		const follow = screen.getByRole("button", { name: "Follow" });
		act(() => follow.focus());

		expect(visibleTooltip()).toHaveTextContent(
			"Follow voice: scroll automatically while you speak",
		);
		expect(follow).toHaveAccessibleDescription(
			"Follow voice: scroll automatically while you speak",
		);
	});

	it("names Play by its action, in the name and the tooltip together, with no pressed state", () => {
		renderDock();
		const play = screen.getByRole("button", { name: "Start auto-scroll" });
		act(() => play.focus());

		expect(visibleTooltip()).toHaveTextContent("Start auto-scroll");
		expect(play).not.toHaveAttribute("aria-pressed");
	});

	it("names Pause by its action while it scrolls", () => {
		renderDock(true);
		const pause = screen.getByRole("button", { name: "Pause auto-scroll" });
		act(() => pause.focus());

		expect(visibleTooltip()).toHaveTextContent("Pause auto-scroll");
		expect(pause).not.toHaveAttribute("aria-pressed");
	});

	it("keeps the plain name as the tooltip of a clear button", () => {
		renderDock();
		const bigger = screen.getByRole("button", { name: "Increase font size" });
		act(() => bigger.focus());

		expect(visibleTooltip()).toHaveTextContent("Increase font size");
	});
});
