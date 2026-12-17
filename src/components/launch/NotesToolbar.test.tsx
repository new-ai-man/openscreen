// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { type ReactNode, useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, useI18n } from "@/contexts/I18nContext";
import { LOCALE_STORAGE_KEY } from "@/i18n/config";
import {
	NotesControlDock,
	type NotesControlDockProps,
	NotesFormatBar,
	NotesToolbar,
	type NotesToolbarProps,
} from "./NotesToolbar";

vi.mock("@/components/ui/tooltip", () => ({
	Tooltip: ({ children }: { children: React.ReactNode }) => children,
}));

beforeEach(() => {
	localStorage.removeItem(LOCALE_STORAGE_KEY);
});

function createEditor(): Editor {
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
	} as unknown as Editor;
}

function createToolbarProps(overrides: Partial<NotesToolbarProps> = {}): NotesToolbarProps {
	return {
		mode: "constant",
		isEditing: false,
		settingsOpen: false,
		onSelectMode: vi.fn(),
		onToggleEditing: vi.fn(),
		onToggleSettings: vi.fn(),
		onOpenAi: vi.fn(),
		...overrides,
	};
}

function createDockProps(overrides: Partial<NotesControlDockProps> = {}): NotesControlDockProps {
	return {
		editor: createEditor(),
		mode: "constant",
		isPlaying: false,
		speed: 40,
		fontSize: 16,
		onTogglePlaying: vi.fn(),
		onBackToTop: vi.fn(),
		onDecreaseSpeed: vi.fn(),
		onIncreaseSpeed: vi.fn(),
		onDecreaseFontSize: vi.fn(),
		onIncreaseFontSize: vi.fn(),
		...overrides,
	};
}

function ActiveLocale({ children, locale }: { children: ReactNode; locale: string }) {
	const { setLocale } = useI18n();

	useLayoutEffect(() => {
		setLocale(locale);
	}, [locale, setLocale]);

	return children;
}

function renderWithI18n(children: ReactNode, locale = "en") {
	return render(
		<I18nProvider>
			<ActiveLocale locale={locale}>{children}</ActiveLocale>
		</I18nProvider>,
	);
}

describe("NotesToolbar mode bar", () => {
	it("selects a teleprompter mode and exposes the edit/settings/AI actions", async () => {
		const user = userEvent.setup();
		const props = createToolbarProps();
		renderWithI18n(<NotesToolbar {...props} />);

		const modes = within(screen.getByRole("group", { name: "Teleprompter mode" }));
		expect(modes.getByRole("button", { name: "Constant" })).toHaveAttribute("aria-pressed", "true");
		expect(modes.getByRole("button", { name: "Follow" })).toHaveAttribute("aria-pressed", "false");
		expect(modes.getByRole("button", { name: "Manual" })).toBeEnabled();

		await user.click(modes.getByRole("button", { name: "Follow" }));
		await user.click(modes.getByRole("button", { name: "Manual" }));
		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		await user.click(screen.getByRole("button", { name: "Edit" }));
		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));

		expect(props.onSelectMode).toHaveBeenNthCalledWith(1, "follow");
		expect(props.onSelectMode).toHaveBeenNthCalledWith(2, "manual");
		expect(props.onOpenAi).toHaveBeenCalledOnce();
		expect(props.onToggleEditing).toHaveBeenCalledOnce();
		expect(props.onToggleSettings).toHaveBeenCalledOnce();
	});

	it("switches the edit button to Done and announces the open settings panel", () => {
		const { rerender } = renderWithI18n(<ToolbarWithLocale isEditing settingsOpen={false} />);
		const done = screen.getByRole("button", { name: "Done" });
		expect(done).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("button", { name: "Teleprompter settings" })).toHaveAttribute(
			"aria-expanded",
			"false",
		);

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<ToolbarWithLocale isEditing={false} settingsOpen />
				</ActiveLocale>
			</I18nProvider>,
		);
		expect(screen.getByRole("button", { name: "Edit" })).toHaveAttribute("aria-pressed", "false");
		expect(screen.getByRole("button", { name: "Teleprompter settings" })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
	});
});

function ToolbarWithLocale({
	isEditing,
	settingsOpen,
}: {
	isEditing: boolean;
	settingsOpen: boolean;
}) {
	return (
		<NotesToolbar
			{...createToolbarProps({
				isEditing,
				settingsOpen,
			})}
		/>
	);
}

describe("NotesControlDock teleprompter controls", () => {
	it("exposes speed and font values and dispatches every manual control", async () => {
		const user = userEvent.setup();
		const props = createDockProps();
		renderWithI18n(<NotesControlDock {...props} />);

		const speed = within(screen.getByRole("group", { name: "Scroll speed" })).getByRole("status");
		const fontSize = within(screen.getByRole("group", { name: "Font size" })).getByRole("status");
		expect(speed).not.toHaveAccessibleName();
		expect(speed).toHaveTextContent("40 px/s");
		expect(fontSize).not.toHaveAccessibleName();
		expect(fontSize).toHaveTextContent("16 px");
		expect(screen.getByRole("button", { name: "Decrease scroll speed" })).not.toHaveAttribute(
			"aria-pressed",
		);

		await user.click(screen.getByRole("button", { name: "Start auto-scroll" }));
		await user.click(screen.getByRole("button", { name: "Decrease scroll speed" }));
		await user.click(screen.getByRole("button", { name: "Increase scroll speed" }));
		await user.click(screen.getByRole("button", { name: "Decrease font size" }));
		await user.click(screen.getByRole("button", { name: "Increase font size" }));

		expect(props.onTogglePlaying).toHaveBeenCalledOnce();
		expect(props.onDecreaseSpeed).toHaveBeenCalledOnce();
		expect(props.onIncreaseSpeed).toHaveBeenCalledOnce();
		expect(props.onDecreaseFontSize).toHaveBeenCalledOnce();
		expect(props.onIncreaseFontSize).toHaveBeenCalledOnce();
	});

	it("turns the primary control into Back to top in manual mode", async () => {
		const user = userEvent.setup();
		const props = createDockProps({ mode: "manual" });
		renderWithI18n(<NotesControlDock {...props} />);

		expect(screen.queryByRole("button", { name: "Start auto-scroll" })).not.toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Back to top" }));
		expect(props.onBackToTop).toHaveBeenCalledOnce();
		expect(props.onTogglePlaying).not.toHaveBeenCalled();
	});

	it("shows the voice meter only in follow-voice mode", () => {
		const { rerender } = renderWithI18n(
			<NotesControlDock {...createDockProps({ mode: "follow" })} />,
		);
		expect(screen.getByTestId("notes-voice-meter")).toBeInTheDocument();

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<NotesControlDock {...createDockProps({ mode: "constant" })} />
				</ActiveLocale>
			</I18nProvider>,
		);
		expect(screen.queryByTestId("notes-voice-meter")).not.toBeInTheDocument();
	});

	it("switches Play to Pause while scrolling, with no pressed state", () => {
		renderWithI18n(<NotesControlDock {...createDockProps({ isPlaying: true })} />);
		const pause = screen.getByRole("button", { name: "Pause auto-scroll" });
		expect(pause).not.toHaveAttribute("aria-pressed");
		expect(screen.queryByRole("button", { name: "Start auto-scroll" })).not.toBeInTheDocument();
	});

	it("disables controls at their bounds", () => {
		const { rerender } = renderWithI18n(
			<NotesControlDock {...createDockProps({ speed: 10, fontSize: 14 })} />,
		);
		expect(screen.getByRole("button", { name: "Decrease scroll speed" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Decrease font size" })).toBeDisabled();

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<NotesControlDock {...createDockProps({ speed: 100, fontSize: 96 })} />
				</ActiveLocale>
			</I18nProvider>,
		);
		expect(screen.getByRole("button", { name: "Increase scroll speed" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Increase font size" })).toBeDisabled();
	});

	it("disables the primary control until the editor is ready", () => {
		renderWithI18n(<NotesControlDock {...createDockProps({ editor: null })} />);
		expect(screen.getByRole("button", { name: "Start auto-scroll" })).toBeDisabled();
	});

	it("formats readout values for the active locale", () => {
		renderWithI18n(<NotesControlDock {...createDockProps()} />, "ar");
		const speed = within(screen.getByRole("group", { name: "سرعة التمرير" })).getByRole("status");
		const fontSize = within(screen.getByRole("group", { name: "حجم الخط" })).getByRole("status");

		expect(speed).toHaveTextContent(`${new Intl.NumberFormat("ar").format(40)} بكسل/ثانية`);
		expect(fontSize).toHaveTextContent(`${new Intl.NumberFormat("ar").format(16)} بكسل`);
	});
});

describe("NotesFormatBar", () => {
	it("exposes the seven formatting commands and respects the disabled flag", async () => {
		const user = userEvent.setup();
		const editor = createEditor();
		const { rerender } = renderWithI18n(<NotesFormatBar editor={editor} />);

		const formatting = within(screen.getByTestId("notes-formatting-controls")).getAllByRole(
			"button",
		);
		expect(formatting).toHaveLength(7);
		for (const button of formatting) {
			expect(button).toBeEnabled();
		}

		await user.click(screen.getByRole("button", { name: "Bold" }));
		await user.click(screen.getByRole("button", { name: "Code block" }));

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<NotesFormatBar editor={editor} disabled />
				</ActiveLocale>
			</I18nProvider>,
		);
		for (const button of within(screen.getByTestId("notes-formatting-controls")).getAllByRole(
			"button",
		)) {
			expect(button).toBeDisabled();
		}
	});
});

describe("NotesControlDock keyboard reachability", () => {
	it("walks every dock control in order and activates the transport from the keyboard", async () => {
		const user = userEvent.setup();
		const props = createDockProps();
		const { container } = renderWithI18n(<NotesControlDock {...props} />);

		const controls = Array.from(
			container.querySelectorAll<HTMLButtonElement>("[data-teleprompter-control]"),
		);
		expect(controls).toHaveLength(5);

		controls[0]?.focus();
		expect(document.activeElement).toBe(controls[0]);
		for (let index = 1; index < controls.length; index++) {
			await user.tab();
			expect(document.activeElement).toBe(controls[index]);
		}

		controls[0]?.focus();
		await user.keyboard("{Enter}");
		expect(props.onTogglePlaying).toHaveBeenCalledOnce();
	});
});
