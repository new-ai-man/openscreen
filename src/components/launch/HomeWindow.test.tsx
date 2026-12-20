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
	useTheme: () => ({ theme: "dark", preference: "dark", toggle: toggleTheme }),
}));

const listProjects = vi.hoisted(() => vi.fn());
const createProject = vi.hoisted(() => vi.fn());
const getProject = vi.hoisted(() => vi.fn());
const saveProject = vi.hoisted(() => vi.fn());
const deleteProject = vi.hoisted(() => vi.fn());
const projectRecordings = vi.hoisted(() => vi.fn());
const llmGetSnapshot = vi.hoisted(() => vi.fn());
const mcpGetStatus = vi.hoisted(() => vi.fn());
vi.mock("@/native", () => ({
	nativeBridgeClient: {
		aiEdition: {
			listProjects: () => listProjects(),
			create: (title?: string) => createProject(title),
			get: (projectId: string) => getProject(projectId),
			save: (document: unknown) => saveProject(document),
			delete: (projectId: string, disposal?: string) => deleteProject(projectId, disposal),
			recordings: (projectId: string) => projectRecordings(projectId),
			llmGetSnapshot: () => llmGetSnapshot(),
			mcpGetStatus: () => mcpGetStatus(),
		},
	},
}));

vi.mock("@/components/ai-edition/ProviderSettings", () => ({
	ProviderSettingsPanel: () => <div data-testid="provider-settings-panel" />,
}));

vi.mock("@/components/ai-edition/McpServerSettings", () => ({
	McpServerSettings: () => <div data-testid="mcp-settings" />,
}));

vi.mock("@/components/ai-edition/AiSettingsPanel", () => ({
	AiSettingsPanel: ({
		tab,
		onTabChange,
	}: {
		tab: "builtin" | "external";
		onTabChange?: (tab: "builtin" | "external") => void;
	}) => (
		<div>
			<button
				type="button"
				role="tab"
				aria-selected={tab === "builtin"}
				onClick={() => onTabChange?.("builtin")}
			>
				ai.tabs.builtin
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={tab === "external"}
				onClick={() => onTabChange?.("external")}
			>
				ai.tabs.external
			</button>
			{tab === "builtin" ? (
				<div data-testid="provider-settings-panel" />
			) : (
				<div data-testid="mcp-settings" />
			)}
		</div>
	),
}));

const importProjectFile = vi.hoisted(() => vi.fn());
vi.mock("@/components/ai-edition/importProjectFile", () => ({
	importProjectFile: (...args: unknown[]) => importProjectFile(...args),
}));

vi.mock("sonner", () => ({
	toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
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
const openSystemSettings = vi.fn(async () => ({ success: true }));
const getProjectThumbnail = vi.fn(async (_projectId: string) => null as string | null);
const revealProjectFile = vi.fn(async (_projectId: string) => ({ success: true }));
const copyToClipboard = vi.fn(async (_text: string) => undefined);
const loadProjectFile = vi.fn(async () => ({
	success: true,
	project: { schemaVersion: 5, timeline: { clips: [] } },
	storedProjectId: "stored_1",
}));

const SAMPLE_PROJECTS = [
	{
		id: "proj_1",
		title: "产品演示",
		updatedAt: "2026-12-17T10:00:00.000Z",
		assetCount: 2,
	},
	{
		id: "proj_2",
		title: "第二个工程",
		updatedAt: "2026-12-16T10:00:00.000Z",
		assetCount: 1,
	},
];

beforeEach(() => {
	startNewRecording.mockClear();
	startNewRecording.mockResolvedValue({ success: true });
	switchToEditor.mockClear();
	switchToEditor.mockResolvedValue(undefined);
	openNotes.mockClear();
	openNotes.mockResolvedValue({ opened: true });
	getProjectThumbnail.mockReset();
	getProjectThumbnail.mockResolvedValue(null);
	listProjects.mockReset();
	listProjects.mockResolvedValue([]);
	createProject.mockReset();
	createProject.mockResolvedValue({
		success: true,
		document: { project: { id: "proj_new" } },
	});
	getProject.mockReset();
	getProject.mockResolvedValue({
		success: true,
		document: { project: { id: "proj_1", title: "产品演示" }, assets: [] },
	});
	saveProject.mockReset();
	saveProject.mockResolvedValue({
		success: true,
		document: { project: { updatedAt: "2026-12-18T10:00:00.000Z" } },
	});
	deleteProject.mockReset();
	deleteProject.mockResolvedValue({ success: true });
	projectRecordings.mockReset();
	projectRecordings.mockResolvedValue({
		success: true,
		count: 0,
		sizeBytes: 0,
		keptFor: [],
		unreadable: 0,
	});
	revealProjectFile.mockClear();
	revealProjectFile.mockResolvedValue({ success: true });
	copyToClipboard.mockClear();
	copyToClipboard.mockResolvedValue(undefined);
	llmGetSnapshot.mockReset();
	llmGetSnapshot.mockResolvedValue({ config: null, connectedProviders: [] });
	mcpGetStatus.mockReset();
	mcpGetStatus.mockResolvedValue({
		enabled: true,
		port: 47821,
		running: true,
		allowEdits: true,
		url: "http://127.0.0.1:47821/mcp",
		token: null,
		error: null,
	});
	importProjectFile.mockReset();
	importProjectFile.mockResolvedValue({ projectId: "proj_imported", legacy: false });
	loadProjectFile.mockClear();
	loadProjectFile.mockResolvedValue({
		success: true,
		project: { schemaVersion: 5, timeline: { clips: [] } },
		storedProjectId: "stored_1",
	});
	Object.defineProperty(window, "electronAPI", {
		value: {
			startNewRecording,
			switchToEditor,
			openNotes,
			openSystemSettings,
			getProjectThumbnail,
			revealProjectFile,
			copyToClipboard,
			loadProjectFile,
		},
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
		expect(screen.getByRole("heading", { name: "Bluer Screen" })).toBeInTheDocument();
		expect(screen.getByText("brand.subtitle")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.startRecording" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.newProject" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "actions.openProject" })).toBeInTheDocument();
		expect(screen.getByText("cards.prompter.title")).toBeInTheDocument();
		expect(screen.getByText("cards.ai.title")).toBeInTheDocument();
		expect(screen.getByText("recent.title")).toBeInTheDocument();
		expect(screen.getByText("recent.empty")).toBeInTheDocument();
	});

	it("starts a take straight from the landing without an intermediate page", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.startRecording" }));
		expect(screen.queryByText("setup.title")).not.toBeInTheDocument();
		expect(startNewRecording).toHaveBeenCalledTimes(1);
	});

	it("opens the system settings window from the top bar", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.systemSettings" }));
		expect(openSystemSettings).toHaveBeenCalledTimes(1);
	});

	it("steps into the recording setup and starts a take from there", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.recordingSetup" }));
		expect(screen.getByText("setup.title")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "rec-stage-start" }));
		expect(startNewRecording).toHaveBeenCalledTimes(1);
	});

	it("returns from the recording setup to the landing view", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.recordingSetup" }));
		fireEvent.click(screen.getByRole("button", { name: "setup.back" }));
		expect(screen.getByRole("button", { name: "actions.startRecording" })).toBeInTheDocument();
	});

	it("creates a blank project here and enters its console directly", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.newProject" }));
		await waitFor(() =>
			expect(createProject).toHaveBeenCalledWith("newProjectDialog.defaultTitle"),
		);
		await waitFor(() => expect(switchToEditor).toHaveBeenLastCalledWith({ projectId: "proj_new" }));
	});

	it("opens the project library in the window instead of an editor dialog", async () => {
		listProjects.mockResolvedValue(SAMPLE_PROJECTS);
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.openProject" }));
		expect(screen.getByRole("heading", { name: "projects.title" })).toBeInTheDocument();
		expect(screen.getByRole("searchbox")).toBeInTheDocument();
		expect(switchToEditor).not.toHaveBeenCalled();
	});

	it("opens the prompter from its entry card", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.prompter\.title/ }));
		expect(openNotes).toHaveBeenCalledTimes(1);
	});

	it("opens a tabbed AI editing view with config expanded and examples behind help", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.ai\.title/ }));
		expect(screen.getByRole("heading", { name: "ai.title" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "ai.tabs.builtin" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		expect(screen.getByTestId("provider-settings-panel")).toBeInTheDocument();
		expect(screen.queryByText("chat.welcome.feature1")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "ai.howToTitle" }));
		expect(screen.getByText("ai.builtinHint")).toBeInTheDocument();
		expect(screen.getByText("chat.welcome.feature1")).toBeInTheDocument();
		expect(switchToEditor).not.toHaveBeenCalled();
	});

	it("switches to the external AI tab with MCP settings already expanded", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.ai\.title/ }));
		fireEvent.click(screen.getByRole("tab", { name: "ai.tabs.external" }));
		expect(screen.getByTestId("mcp-settings")).toBeInTheDocument();
		expect(screen.queryByText("chat.welcome.feature1")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "ai.howToTitle" }));
		expect(screen.getByText("ai.externalHint")).toBeInTheDocument();
		expect(screen.getByText("chat.welcome.feature1")).toBeInTheDocument();
	});

	it("copies an example prompt from the external AI help panel", async () => {
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.ai\.title/ }));
		fireEvent.click(screen.getByRole("tab", { name: "ai.tabs.external" }));
		fireEvent.click(screen.getByRole("button", { name: "ai.howToTitle" }));
		fireEvent.click(screen.getByRole("button", { name: /chat\.welcome\.feature1/ }));
		await waitFor(() => expect(copyToClipboard).toHaveBeenCalledWith("chat.welcome.feature1"));
	});

	it("runs a built-in example from the help panel with the chat open", async () => {
		listProjects.mockResolvedValue(SAMPLE_PROJECTS);
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: /cards\.ai\.title/ }));
		fireEvent.click(screen.getByRole("button", { name: "ai.howToTitle" }));
		fireEvent.click(screen.getByRole("button", { name: /chat\.welcome\.feature1/ }));
		expect(switchToEditor).toHaveBeenLastCalledWith({
			projectId: "proj_1",
			chat: true,
			prompt: "chat.welcome.feature1",
		});
	});

	it("lists recent projects with cover art and opens the clicked one", async () => {
		listProjects.mockResolvedValue([
			{
				id: "proj_cover_1",
				title: "带封面的工程",
				updatedAt: "2026-12-17T10:00:00.000Z",
				assetCount: 1,
			},
		]);
		getProjectThumbnail.mockResolvedValue("data:image/jpeg;base64,AAAA");
		render(<HomeWindow />);
		const projects = await screen.findAllByRole("button", { name: "recent.openProject" });
		await waitFor(() => {
			expect(document.querySelector('img[src="data:image/jpeg;base64,AAAA"]')).not.toBeNull();
		});
		fireEvent.click(projects[0]);
		expect(switchToEditor).toHaveBeenLastCalledWith({ projectId: "proj_cover_1" });
	});

	it("shows all projects in the window itself instead of opening the editor dialog", async () => {
		listProjects.mockResolvedValue(SAMPLE_PROJECTS);
		const view = await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "recent.all" }));
		expect(screen.getByRole("heading", { name: "projects.title" })).toBeInTheDocument();
		expect(screen.getByText("第二个工程")).toBeInTheDocument();
		expect(switchToEditor).not.toHaveBeenCalled();
		fireEvent.click(screen.getAllByRole("button", { name: "recent.openProject" })[1]);
		expect(switchToEditor).toHaveBeenLastCalledWith({ projectId: "proj_2" });
		fireEvent.click(screen.getByRole("button", { name: "projects.back" }));
		expect(screen.getByRole("button", { name: "actions.startRecording" })).toBeInTheDocument();
		view.unmount();
	});

	it("searches the project library", async () => {
		listProjects.mockResolvedValue(SAMPLE_PROJECTS);
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "recent.all" }));
		fireEvent.change(screen.getByRole("searchbox"), { target: { value: "第二个" } });
		expect(screen.getByText("第二个工程")).toBeInTheDocument();
		expect(screen.queryByText("产品演示")).not.toBeInTheDocument();
	});

	it("opens a project file from disk through the library toolbar", async () => {
		listProjects.mockResolvedValue(SAMPLE_PROJECTS);
		await renderHome();
		fireEvent.click(screen.getByRole("button", { name: "actions.openProject" }));
		fireEvent.click(screen.getByRole("button", { name: "openProjectDialog.browseFiles" }));
		await waitFor(() => expect(loadProjectFile).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(importProjectFile).toHaveBeenCalledTimes(1));
		expect(switchToEditor).toHaveBeenLastCalledWith({ projectId: "proj_imported" });
	});

	it("renames a project from its context menu inline", async () => {
		listProjects.mockResolvedValue([SAMPLE_PROJECTS[0]]);
		await renderHome();
		const card = await screen.findByRole("button", { name: "recent.openProject" });
		fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
		expect(screen.getByRole("menu")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("menuitem", { name: "topbar.renameProject" }));
		const input = screen.getByRole("textbox", { name: "recent.openProject" });
		fireEvent.change(input, { target: { value: "新标题" } });
		fireEvent.keyDown(input, { key: "Enter" });
		await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
		expect((saveProject.mock.calls[0][0] as { project: { title: string } }).project.title).toBe(
			"新标题",
		);
		expect(await screen.findByText("新标题")).toBeInTheDocument();
	});

	it("reveals a project file from its context menu", async () => {
		listProjects.mockResolvedValue([SAMPLE_PROJECTS[0]]);
		await renderHome();
		const card = await screen.findByRole("button", { name: "recent.openProject" });
		fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
		fireEvent.click(screen.getByRole("menuitem", { name: "actions.showInFolder" }));
		await waitFor(() => expect(revealProjectFile).toHaveBeenCalledWith("proj_1"));
	});

	it("deletes a project after confirming in the home dialog", async () => {
		listProjects.mockResolvedValue([SAMPLE_PROJECTS[0]]);
		await renderHome();
		const card = await screen.findByRole("button", { name: "recent.openProject" });
		fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
		fireEvent.click(screen.getByRole("menuitem", { name: "openProjectDialog.deleteProject" }));
		await waitFor(() => expect(projectRecordings).toHaveBeenCalledWith("proj_1"));
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "actions.delete" }));
		await waitFor(() => expect(deleteProject).toHaveBeenCalledWith("proj_1", "keep"));
		await waitFor(() =>
			expect(screen.queryByRole("button", { name: "recent.openProject" })).not.toBeInTheDocument(),
		);
	});

	it("shows the current theme in the title bar and cycles it on click", async () => {
		await renderHome();
		const button = screen.getByRole("button", { name: "theme.dark" });
		expect(button).toHaveTextContent("theme.dark");
		fireEvent.click(button);
		expect(toggleTheme).toHaveBeenCalledTimes(1);
	});
});
