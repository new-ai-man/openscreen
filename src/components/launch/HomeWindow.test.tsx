// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeWindow } from "./HomeWindow";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: () => (key: string) => key,
}));

const toggleTheme = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useTheme", () => ({
	useTheme: () => ({ theme: "dark", toggle: toggleTheme }),
}));

const listProjects = vi.hoisted(() => vi.fn());
vi.mock("@/native", () => ({
	nativeBridgeClient: { aiEdition: { listProjects: () => listProjects() } },
}));

// The real RecStage is covered by its own suite; here it only has to prove
// the recording setup step wires its start button through to the main process.
vi.mock("@/components/ai-edition/v4/RecStage", () => ({
	RecStage: ({ onStartRecording }: { onStartRecording: () => void }) => (
		<button type="button" onClick={onStartRecording}>
			rec-stage-start
		</button>
	),
}));

const startNewRecording = vi.fn(async () => ({ success: true }));
const switchToEditor = vi.fn(async () => undefined);
const openNotes = vi.fn(async () => ({ opened: true }));

beforeEach(() => {
	startNewRecording.mockClear();
	startNewRecording.mockResolvedValue({ success: true });
	switchToEditor.mockClear();
	switchToEditor.mockResolvedValue(undefined);
	openNotes.mockClear();
	openNotes.mockResolvedValue({ opened: true });
	listProjects.mockReset();
	listProjects.mockResolvedValue([]);
	Object.defineProperty(window, "electronAPI", {
		value: { startNewRecording, switchToEditor, openNotes },
		configurable: true,
	});
});

afterEach(() => {
	cleanup();
	toggleTheme.mockClear();
});

/** Renders the landing view and lets the initial project-list request settle. */
async function renderHome() {
	const view = render(<HomeWindow />);
	await waitFor(() => expect(listProjects).toHaveBeenCalled());
	return view;
}

describe("HomeWindow", () => {
	it("shows the landing actions, entry cards and recent section", async () => {
		await renderHome();
		expect(screen.getByRole("heading", { name: "OpenScreen" })).toBeInTheDocument();
		expect(screen.getByText("brand.subtitle")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.startRecording" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.newProject" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.openProject" })).toBeInTheDocument();
		expect(screen.getByText("cards.prompter.title")).toBeInTheDocument();
		expect(screen.getByText("cards.ai.title")).toBeInTheDocument();
		expect(screen.getByText("recent.title")).toBeInTheDocument();
		expect(screen.getByText("recent.empty")).toBeInTheDocument();
	});

	it("steps into the recording setup and starts a take from there", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.startRecording" }));
		expect(screen.getByText("setup.title")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "rec-stage-start" }));
		expect(startNewRecording).toHaveBeenCalledTimes(1);
	});

	it("returns from the recording setup to the landing view", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.startRecording" }));
		fireEvent.click(screen.getByRole("button", { name: "setup.back" }));
		expect(screen.getByRole("button", { name: "actions.startRecording" })).toBeInTheDocument();
	});

	it("opens the new-project and open-project dialogs in the editor", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.newProject" }));
		expect(switchToEditor).toHaveBeenLastCalledWith({ intent: "new" });
		fireEvent.click(screen.getByRole("button", { name: "actions.openProject" }));
		expect(switchToEditor).toHaveBeenLastCalledWith({ intent: "open" });
	});

	it("opens the prompter and the AI editor from the entry cards", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.prompter\.title/ }));
		expect(openNotes).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("button", { name: /cards\.ai\.title/ }));
		expect(switchToEditor).toHaveBeenLastCalledWith(undefined);
	});

	it("lists recent projects and opens the clicked one", async () => {
		listProjects.mockResolvedValue([
			{
				id: "proj_1",
				title: "产品演示",
				updatedAt: "2026-12-17T10:00:00.000Z",
				assetCount: 2,
			},
		]);
		render(<HomeWindow />);
		const project = await screen.findByRole("button", { name: "recent.openProject" });
		fireEvent.click(project);
		expect(switchToEditor).toHaveBeenLastCalledWith({ projectId: "proj_1" });
	});

	it("toggles the theme from the title bar", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "theme.toLight" }));
		expect(toggleTheme).toHaveBeenCalledTimes(1);
	});
});
