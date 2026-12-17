// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { NotesWindow } from "./NotesWindow";

// The sibling suite stubs `@tiptap/react`, so nothing in it can show that the real note ever
// stops accepting edits. `useEditor` honours `editable` only when it CREATES the editor and
// pins every later option pass to the editor's own `isEditable`, which makes `setEditable` the
// one path that carries the edit lock — and losing it, to a refactor or a Tiptap upgrade,
// leaves every mocked assertion green. So this one drives the real editor and reads
// `contenteditable` back off the DOM. (The constructor option stays pinned at the mocked
// boundary: React flushes the effect before a test can observe the first paint.)
vi.mock("@/components/ui/tooltip", () => ({
	Tooltip: ({ children }: { children: React.ReactNode }) => children,
}));

beforeEach(() => {
	localStorage.clear();
});

function noteBody(): HTMLElement {
	const body = document.querySelector<HTMLElement>(".tiptap");
	if (!body) {
		throw new Error("the editor never mounted");
	}

	return body;
}

describe("NotesWindow read-only wiring against the real editor", () => {
	it("keeps editing across text direction changes and locks only in presentation mode", async () => {
		const user = userEvent.setup();
		render(
			<I18nProvider>
				<NotesWindow />
			</I18nProvider>,
		);

		// An empty note opens ready to type.
		expect(noteBody()).toHaveAttribute("contenteditable", "true");

		await user.click(screen.getByRole("button", { name: "Teleprompter settings" }));
		await user.click(screen.getByRole("tab", { name: "Appearance" }));
		const verticalRtl = screen.getByRole("button", { name: "Vertical R→L" });

		await user.click(verticalRtl);
		expect(verticalRtl).toHaveAttribute("aria-pressed", "true");
		expect(noteBody()).toHaveAttribute("contenteditable", "true");

		// Leaving edit mode locks the note; the chosen direction stays applied.
		await user.click(screen.getByRole("button", { name: "Done" }));
		expect(noteBody()).toHaveAttribute("contenteditable", "false");
		expect(screen.getByTestId("notes-teleprompter-content")).toHaveAttribute(
			"data-text-direction",
			"vertical-rl",
		);

		await user.click(screen.getByRole("button", { name: "Edit" }));
		expect(noteBody()).toHaveAttribute("contenteditable", "true");
	});
});
