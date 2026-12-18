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
	NotesWindowActions,
	type NotesWindowActionsProps,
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
		followDriver: "speech",
		onSelectMode: vi.fn(),
		onSelectFollowDriver: vi.fn(),
		...overrides,
	};
}

function createActionProps(
	overrides: Partial<NotesWindowActionsProps> = {},
): NotesWindowActionsProps {
	return {
		isEditing: false,
		settingsOpen: false,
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
		followDriver: "speech",
		isPlaying: false,
		speed: 40,
		onTogglePlaying: vi.fn(),
		onBackToTop: vi.fn(),
		onDecreaseSpeed: vi.fn(),
		onIncreaseSpeed: vi.fn(),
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
	it("selects a teleprompter mode and toggles the follow driver", async () => {
		const user = userEvent.setup();
		const props = createToolbarProps({ mode: "follow" });
		renderWithI18n(<NotesToolbar {...props} />);

		const modes = within(screen.getByRole("group", { name: "Teleprompter mode" }));
		expect(modes.getByRole("button", { name: "Follow" })).toHaveAttribute("aria-pressed", "true");
		expect(modes.getByRole("button", { name: "Constant" })).toHaveAttribute(
			"aria-pressed",
			"false",
		);

		await user.click(modes.getByRole("button", { name: "Constant" }));
		await user.click(modes.getByRole("button", { name: "Manual" }));
		await user.click(screen.getByTestId("notes-follow-driver-toggle"));

		expect(props.onSelectMode).toHaveBeenNthCalledWith(1, "constant");
		expect(props.onSelectMode).toHaveBeenNthCalledWith(2, "manual");
		expect(props.onSelectFollowDriver).toHaveBeenCalledWith("volume");
	});
});

describe("NotesWindowActions", () => {
	it("exposes the edit/settings/AI actions and switches the edit label to Done", async () => {
		const user = userEvent.setup();
		const props = createActionProps({ isEditing: true, settingsOpen: true });
		renderWithI18n(<NotesWindowActions {...props} />);

		expect(screen.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("button", { name: "Teleprompter settings" })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		await user.click(screen.getByRole("button", { name: "Generate with AI" }));
		await user.click(screen.getByRole("button", { name: "Done" }));
		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		expect(props.onOpenAi).toHaveBeenCalledOnce();
		expect(props.onToggleEditing).toHaveBeenCalledOnce();
		expect(props.onToggleSettings).toHaveBeenCalledOnce();
	});

	it("has no collapse control", () => {
		renderWithI18n(<NotesWindowActions {...createActionProps()} />);
		expect(screen.getByRole("button", { name: "Edit" })).toHaveAttribute("aria-pressed", "false");
		expect(screen.queryByRole("button", { name: "Collapse controls" })).not.toBeInTheDocument();
	});
});

describe("NotesControlDock teleprompter controls", () => {
	it("exposes the speed value and dispatches transport controls", async () => {
		const user = userEvent.setup();
		const props = createDockProps();
		renderWithI18n(<NotesControlDock {...props} />);

		const speed = within(screen.getByRole("group", { name: "Scroll speed" })).getByRole("status");
		expect(speed).not.toHaveAccessibleName();
		expect(speed).toHaveTextContent("40 px/s");
		expect(screen.getByRole("button", { name: "Decrease scroll speed" })).not.toHaveAttribute(
			"aria-pressed",
		);

		await user.click(screen.getByRole("button", { name: "Start auto-scroll" }));
		await user.click(screen.getByRole("button", { name: "Decrease scroll speed" }));
		await user.click(screen.getByRole("button", { name: "Increase scroll speed" }));

		expect(props.onTogglePlaying).toHaveBeenCalledOnce();
		expect(props.onDecreaseSpeed).toHaveBeenCalledOnce();
		expect(props.onIncreaseSpeed).toHaveBeenCalledOnce();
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

	it("shows speed controls in constant and volume-follow modes only", () => {
		const { rerender } = renderWithI18n(
			<NotesControlDock {...createDockProps({ mode: "constant" })} />,
		);
		expect(screen.getByRole("group", { name: "Scroll speed" })).toBeInTheDocument();

		for (const overrides of [
			{ mode: "follow" as const, followDriver: "speech" as const },
			{ mode: "manual" as const, followDriver: "speech" as const },
		]) {
			rerender(
				<I18nProvider>
					<ActiveLocale locale="en">
						<NotesControlDock {...createDockProps(overrides)} />
					</ActiveLocale>
				</I18nProvider>,
			);
			expect(screen.queryByRole("group", { name: "Scroll speed" })).not.toBeInTheDocument();
		}

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<NotesControlDock {...createDockProps({ mode: "follow", followDriver: "volume" })} />
				</ActiveLocale>
			</I18nProvider>,
		);
		expect(screen.getByRole("group", { name: "Scroll speed" })).toBeInTheDocument();
	});

	it("does not render a voice meter beside the primary control", () => {
		const { rerender } = renderWithI18n(
			<NotesControlDock {...createDockProps({ mode: "follow" })} />,
		);
		expect(screen.queryByTestId("notes-voice-meter")).not.toBeInTheDocument();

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
		const { rerender } = renderWithI18n(<NotesControlDock {...createDockProps({ speed: 10 })} />);
		expect(screen.getByRole("button", { name: "Decrease scroll speed" })).toBeDisabled();

		rerender(
			<I18nProvider>
				<ActiveLocale locale="en">
					<NotesControlDock {...createDockProps({ speed: 100 })} />
				</ActiveLocale>
			</I18nProvider>,
		);
		expect(screen.getByRole("button", { name: "Increase scroll speed" })).toBeDisabled();
	});

	it("disables the primary control until the editor is ready", () => {
		renderWithI18n(<NotesControlDock {...createDockProps({ editor: null })} />);
		expect(screen.getByRole("button", { name: "Start auto-scroll" })).toBeDisabled();
	});

	it("formats readout values for the active locale", () => {
		renderWithI18n(<NotesControlDock {...createDockProps()} />, "ar");
		const speed = within(screen.getByRole("group", { name: "سرعة التمرير" })).getByRole("status");

		expect(speed).toHaveTextContent(`${new Intl.NumberFormat("ar").format(40)} بكسل/ثانية`);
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
		expect(controls).toHaveLength(3);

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
