// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assetSchema, createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";

vi.mock("@/contexts/I18nContext", () => ({
	useI18n: () => ({ locale: "en", setLocale: vi.fn() }),
	useScopedT: () => (key: string) => key,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { MediaLibraryPane } from "./MediaLibraryPane";
import { ASSET_MIME, MEDIA_DRAG_MIME } from "./mediaDrag";

type ElectronStub = {
	openMediaFilePicker: ReturnType<typeof vi.fn>;
	importPresetMedia: ReturnType<typeof vi.fn>;
	copyToClipboard: ReturnType<typeof vi.fn>;
	revealInFolder: ReturnType<typeof vi.fn>;
};

const videoAsset = assetSchema.parse({
	id: "asset-video",
	label: "demo.mp4",
	originalPath: "/media/demo.mp4",
	kind: "video",
	durationSec: 12,
});
const audioAsset = assetSchema.parse({
	id: "asset-audio",
	label: "voice.mp3",
	originalPath: "/media/voice.mp3",
	kind: "audio",
	durationSec: 5,
});
const imageAsset = assetSchema.parse({
	id: "asset-image",
	label: "photo.jpg",
	originalPath: "/media/photo.jpg.still.mp4",
	kind: "video",
	durationSec: 4,
});

let electron: ElectronStub;
let playSpy: ReturnType<typeof vi.spyOn>;
let pauseSpy: ReturnType<typeof vi.spyOn>;
function presetAddButton(label: string): HTMLElement {
	const preview = screen.getByRole("button", { name: label });
	return within(preview.parentElement as HTMLElement).getByRole("button", {
		name: "mediaLibrary.add",
	});
}

function seedStore(
	document: ReturnType<typeof createEmptyDocument>,
	projectId: string | null = "p",
) {
	useProjectStore.setState({ projectId, document });
}

function openPresetsTab() {
	fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabPresets" }));
}

beforeEach(() => {
	toast.success.mockReset();
	toast.error.mockReset();
	toast.info.mockReset();
	playSpy = vi
		.spyOn(HTMLMediaElement.prototype, "play")
		.mockImplementation(() => Promise.resolve());
	pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
	electron = {
		openMediaFilePicker: vi.fn(),
		importPresetMedia: vi.fn(),
		copyToClipboard: vi.fn(async () => undefined),
		revealInFolder: vi.fn(async () => undefined),
	};
	Object.defineProperty(window, "electronAPI", {
		value: electron,
		configurable: true,
		writable: true,
	});
	const document = createEmptyDocument({ projectId: "p", title: "Demo" });
	seedStore({
		...document,
		assets: [videoAsset, audioAsset, imageAsset],
		audioTracks: [],
	});
});

afterEach(() => {
	cleanup();
	playSpy.mockRestore();
	pauseSpy.mockRestore();
	useProjectStore.setState({ document: null, projectId: null });
});

describe("MediaLibraryPane", () => {
	it("puts the source switch in the header and the media categories in the body", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const importTab = screen.getByRole("tab", { name: "mediaLibrary.tabImport" });
		const presetsTab = screen.getByRole("tab", { name: "mediaLibrary.tabPresets" });
		const categoryTabs = [
			screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }),
			screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }),
			screen.getByRole("tab", { name: "mediaLibrary.tabImage" }),
		];
		expect(screen.getAllByRole("tab")).toHaveLength(5);
		expect(screen.queryByRole("tab", { name: "mediaLibrary.tabAll" })).toBeNull();
		expect(importTab).toHaveAttribute("aria-selected", "true");
		expect(presetsTab).toHaveAttribute("aria-selected", "false");
		expect(categoryTabs[0]).toHaveAttribute("aria-selected", "true");
		for (const tab of categoryTabs.slice(1)) {
			expect(tab).toHaveAttribute("aria-selected", "false");
		}
		// The source switch sits in the pane header, beside the title, not in the body.
		const header = importTab.closest("header");
		expect(header).not.toBeNull();
		expect(header?.contains(presetsTab)).toBe(true);
		expect(header?.contains(categoryTabs[0])).toBe(false);
	});

	it("splits importing and built-in presets into two subtabs, showing one at a time", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const importTab = screen.getByRole("tab", { name: "mediaLibrary.tabImport" });
		const presetsTab = screen.getByRole("tab", { name: "mediaLibrary.tabPresets" });
		expect(screen.getByRole("button", { name: /mediaStage.importMedia/ })).toBeInTheDocument();
		expect(screen.getByPlaceholderText("mediaStage.searchPlaceholder")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();

		openPresetsTab();

		expect(presetsTab).toHaveAttribute("aria-selected", "true");
		expect(importTab).toHaveAttribute("aria-selected", "false");
		expect(screen.queryByRole("button", { name: /mediaStage.importMedia/ })).toBeNull();
		expect(screen.queryByPlaceholderText("mediaStage.searchPlaceholder")).toBeNull();
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickUp" })).toBeInTheDocument();
	});

	it("filters imported media by category", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);

		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.queryByRole("button", { name: "photo.jpg" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getByRole("button", { name: "voice.mp3" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "photo.jpg" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabImage" }));
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.getByRole("button", { name: "photo.jpg" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }));
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.queryByRole("button", { name: "photo.jpg" })).toBeNull();
	});

	it("filters built-in media by category and explains an empty one", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		openPresetsTab();

		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickUp" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }));
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();
		expect(screen.getByText("mediaLibrary.builtinEmpty")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabImage" }));
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();
		expect(screen.queryByText("mediaLibrary.builtinEmpty")).toBeNull();
	});

	it("imports videos, images and audio through the picker, adding audio straight to the timeline", async () => {
		const addAsset = vi.fn(async (path: string, label: string) => ({
			id: `new-${label}`,
			kind: "video",
			label,
			originalPath: path,
		}));
		const addAudioAsset = vi.fn(async (path: string, label: string) => ({
			id: `new-${label}`,
			kind: "audio",
			label,
			originalPath: path,
		}));
		useProjectStore.setState({
			addAsset: addAsset as never,
			addAudioAsset: addAudioAsset as never,
		});
		electron.openMediaFilePicker.mockResolvedValue({
			success: true,
			files: [
				{ kind: "video", path: "/media/a.mp4", name: "a.mp4" },
				{ kind: "audio", path: "/media/b.mp3", name: "b.mp3" },
				{ kind: "video", path: "/media/c.png", name: "c.png" },
			],
		});

		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		fireEvent.click(screen.getByRole("button", { name: /mediaStage.importMedia/ }));

		await waitFor(() => expect(toast.success).toHaveBeenCalledWith("mediaLibrary.importedCount"));
		expect(addAsset).toHaveBeenNthCalledWith(1, "/media/a.mp4", "a.mp4");
		expect(addAudioAsset).toHaveBeenCalledWith("/media/b.mp3", "b.mp3");
		expect(addAsset).toHaveBeenNthCalledWith(2, "/media/c.png", "c.png");
		expect(toast.success).toHaveBeenCalledTimes(1);
	});

	it("disables importing and presets until a project is open", () => {
		seedStore(createEmptyDocument({ projectId: "p", title: "Demo" }), null);
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		expect(screen.getByRole("button", { name: /mediaStage.importMedia/ })).toBeDisabled();
		expect(electron.openMediaFilePicker).not.toHaveBeenCalled();
		openPresetsTab();
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[0]).toBeDisabled();
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeDisabled();
	});

	it("filters the project media list by name", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const search = screen.getByPlaceholderText("mediaStage.searchPlaceholder");
		fireEvent.change(search, { target: { value: "demo" } });
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		fireEvent.change(search, { target: { value: "nothing-matches" } });
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getByText("mediaLibrary.noResults")).toBeInTheDocument();
	});

	it("previews project media with a player before adding it to the timeline", async () => {
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);

		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		expect(onAddToTimeline).not.toHaveBeenCalled();
		let dialog = screen.getByRole("dialog");
		expect(within(dialog).getByText("demo.mp4")).toBeInTheDocument();
		expect(dialog.querySelector("video")).not.toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: "mediaStage.close" }));
		expect(screen.queryByRole("dialog")).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabImage" }));
		fireEvent.click(screen.getByRole("button", { name: "photo.jpg" }));
		expect(onAddToTimeline).not.toHaveBeenCalled();
		dialog = screen.getByRole("dialog");
		expect(dialog.querySelector("video")).not.toBeNull();
		expect(onAddToTimeline).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole("button", { name: "mediaStage.close" }));

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		fireEvent.click(screen.getByRole("button", { name: "voice.mp3" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(playSpy).toHaveBeenCalledTimes(1);
		expect(onAddToTimeline).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "voice.mp3" }));
		expect(pauseSpy).toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.add" }));
		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("asset-audio"));
		expect(toast.success).toHaveBeenCalledWith("mediaStage.addedToTimeline");
	});

	it("adds a project asset to the timeline only from the preview dialog", async () => {
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		const dialog = screen.getByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "mediaStage.addToTimeline" }));
		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("asset-video"));
		expect(toast.success).toHaveBeenCalledWith("mediaStage.addedToTimeline");
	});

	it("tells the user when an audio asset is already on the timeline instead of adding it twice", () => {
		const document = useProjectStore.getState().document;
		if (!document) throw new Error("expected seeded document");
		seedStore({
			...document,
			audioTracks: [{ id: "t1", assetId: "asset-audio" } as never],
		});
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.add" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(onAddToTimeline).not.toHaveBeenCalled();
		expect(toast.info).toHaveBeenCalledWith("mediaLibrary.alreadyOnTimeline");
		expect(playSpy).not.toHaveBeenCalled();
	});

	it("imports a preset wallpaper and places it on the timeline", async () => {
		const created = assetSchema.parse({
			id: "created-wallpaper",
			label: "wallpaper 01",
			originalPath: "/user/preset-media/wallpaper1.jpg",
			kind: "video",
		});
		const addAsset = vi.fn(async () => created);
		useProjectStore.setState({ addAsset: addAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "image",
			path: created.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[0]);
		expect(electron.importPresetMedia).not.toHaveBeenCalled();
		const dialog = screen.getByRole("dialog");
		expect(dialog.querySelector("img")).not.toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: "mediaStage.addToTimeline" }));

		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("created-wallpaper"));
		expect(electron.importPresetMedia).toHaveBeenCalledWith("wallpaper-01");
		expect(addAsset).toHaveBeenCalledWith(
			"/user/preset-media/wallpaper1.jpg",
			"mediaLibrary.wallpaper",
		);
	});

	it("reuses a preset already in the project instead of importing it again", async () => {
		const document = useProjectStore.getState().document;
		if (!document) throw new Error("expected seeded document");
		const existing = assetSchema.parse({
			id: "existing-wallpaper",
			label: "wallpaper 02",
			originalPath: "/user/preset-media/wallpaper2.jpg",
			kind: "video",
		});
		seedStore({ ...document, assets: [...document.assets, existing] });
		const addAsset = vi.fn();
		useProjectStore.setState({ addAsset: addAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "image",
			path: existing.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[1]);
		const dialog = screen.getByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "mediaStage.addToTimeline" }));

		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("existing-wallpaper"));
		expect(addAsset).not.toHaveBeenCalled();
	});

	it("imports a preset sound and adds it as a new audio asset", async () => {
		const created = assetSchema.parse({
			id: "created-sound",
			label: "clickDown",
			originalPath: "/user/preset-media/click-down.wav",
			kind: "audio",
		});
		const addAudioAsset = vi.fn(async () => created);
		useProjectStore.setState({ addAudioAsset: addAudioAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "audio",
			path: created.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.clickDown" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(playSpy).toHaveBeenCalledTimes(1);
		expect(electron.importPresetMedia).not.toHaveBeenCalled();
		fireEvent.click(presetAddButton("mediaLibrary.clickDown"));

		await waitFor(() => expect(toast.success).toHaveBeenCalledWith("mediaStage.addedToTimeline"));
		expect(electron.importPresetMedia).toHaveBeenCalledWith("sfx-click-down");
		expect(addAudioAsset).toHaveBeenCalledWith(
			"/user/preset-media/click-down.wav",
			"mediaLibrary.clickDown",
		);
		expect(onAddToTimeline).toHaveBeenCalledWith("created-sound");
	});

	it("reports a failed preset import", async () => {
		electron.importPresetMedia.mockResolvedValue({
			success: false,
			message: "Preset file is missing",
		});
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		openPresetsTab();
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		fireEvent.click(presetAddButton("mediaLibrary.clickUp"));
		expect(screen.queryByRole("dialog")).toBeNull();
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith("mediaStage.couldNotAddAsset", {
				description: "Preset file is missing",
			}),
		);
	});

	it("starts internal drags for project assets and preset media", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const data = new Map<string, string>();
		const dataTransfer = {
			setData: (type: string, value: string) => {
				data.set(type, value);
			},
			effectAllowed: "",
		} as unknown as DataTransfer;

		fireEvent.dragStart(screen.getByRole("button", { name: "demo.mp4" }), { dataTransfer });
		expect(JSON.parse(data.get(MEDIA_DRAG_MIME) ?? "{}")).toEqual({
			source: "asset",
			assetId: "asset-video",
		});
		expect(data.get(ASSET_MIME)).toBe("asset-video");

		openPresetsTab();
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		data.clear();
		fireEvent.dragStart(screen.getByRole("button", { name: "mediaLibrary.clickDown" }), {
			dataTransfer,
		});
		expect(JSON.parse(data.get(MEDIA_DRAG_MIME) ?? "{}")).toEqual({
			source: "preset",
			presetId: "sfx-click-down",
			kind: "audio",
		});
	});

	it("closes the preview with Escape, the backdrop and tab switches", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		fireEvent.mouseDown(screen.getByTestId("media-preview-overlay"));
		expect(screen.queryByRole("dialog")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("opens a media context menu with preview, copy path and show in folder", async () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const card = screen.getByRole("button", { name: "demo.mp4" });
		fireEvent.contextMenu(card, { clientX: 20, clientY: 30 });
		let menu = screen.getByTestId("media-library-menu");
		expect(
			within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxPreview" }),
		).toBeInTheDocument();

		fireEvent.click(within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxCopyPath" }));
		await waitFor(() => expect(electron.copyToClipboard).toHaveBeenCalledWith("/media/demo.mp4"));
		expect(toast.success).toHaveBeenCalledWith("mediaLibrary.copiedPath");

		fireEvent.contextMenu(card, { clientX: 20, clientY: 30 });
		menu = screen.getByTestId("media-library-menu");
		fireEvent.click(within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxShowInFolder" }));
		await waitFor(() => expect(electron.revealInFolder).toHaveBeenCalledWith("/media/demo.mp4"));

		fireEvent.contextMenu(card, { clientX: 20, clientY: 30 });
		menu = screen.getByTestId("media-library-menu");
		fireEvent.click(within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxPreview" }));
		expect(screen.getByRole("dialog")).toBeInTheDocument();
		expect(screen.queryByTestId("media-library-menu")).toBeNull();
	});

	it("plays audio inline from its context menu without opening a dialog", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		fireEvent.contextMenu(screen.getByRole("button", { name: "voice.mp3" }), {
			clientX: 12,
			clientY: 14,
		});
		const menu = screen.getByTestId("media-library-menu");
		expect(within(menu).queryByRole("menuitem", { name: "mediaLibrary.ctxPreview" })).toBeNull();
		fireEvent.click(within(menu).getByRole("menuitem", { name: "transport.play" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(playSpy).toHaveBeenCalledTimes(1);
	});

	it("supports multi-select, batch add and confirmed removal", async () => {
		const document = useProjectStore.getState().document;
		if (!document) throw new Error("expected seeded document");
		const secondVideo = assetSchema.parse({
			id: "asset-video-2",
			label: "second.mp4",
			originalPath: "/media/second.mp4",
			kind: "video",
			durationSec: 8,
		});
		seedStore({ ...document, assets: [...document.assets, secondVideo] });
		const removeAsset = vi.fn(async () => undefined);
		useProjectStore.setState({ removeAsset: removeAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);

		const demo = screen.getByRole("button", { name: "demo.mp4" });
		const second = screen.getByRole("button", { name: "second.mp4" });
		fireEvent.click(demo, { metaKey: true });
		fireEvent.click(second, { metaKey: true });
		expect(demo).toHaveAttribute("data-selected", "true");
		expect(second).toHaveAttribute("data-selected", "true");

		fireEvent.contextMenu(second, { clientX: 10, clientY: 10 });
		let menu = screen.getByTestId("media-library-menu");
		expect(
			within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxAddMany" }),
		).toBeInTheDocument();
		fireEvent.click(within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxAddMany" }));
		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledTimes(2));
		expect(onAddToTimeline).toHaveBeenNthCalledWith(1, "asset-video");
		expect(onAddToTimeline).toHaveBeenNthCalledWith(2, "asset-video-2");
		expect(toast.success).toHaveBeenCalledWith("mediaLibrary.addedCount");

		fireEvent.contextMenu(second, { clientX: 10, clientY: 10 });
		menu = screen.getByTestId("media-library-menu");
		fireEvent.click(within(menu).getByRole("menuitem", { name: "mediaLibrary.ctxRemoveMany" }));
		expect(screen.getByTestId("media-remove-overlay")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.removeConfirmAction" }));
		await waitFor(() => expect(removeAsset).toHaveBeenCalledTimes(2));
		expect(removeAsset).toHaveBeenCalledWith("asset-video");
		expect(removeAsset).toHaveBeenCalledWith("asset-video-2");
		expect(toast.success).toHaveBeenCalledWith("mediaLibrary.removedCount");
	});

	it("shows play, seek, mute and fullscreen controls in the preview player", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		const dialog = screen.getByRole("dialog");
		expect(
			within(dialog).getByRole("slider", { name: "mediaLibrary.previewSeek" }),
		).toBeInTheDocument();
		expect(
			within(dialog).getByRole("slider", { name: "mediaLibrary.previewVolume" }),
		).toBeInTheDocument();
		expect(
			within(dialog).getByRole("button", { name: "mediaLibrary.previewMute" }),
		).toBeInTheDocument();
		expect(
			within(dialog).getByRole("button", { name: "mediaLibrary.previewFullscreen" }),
		).toBeInTheDocument();
		const playButtons = within(dialog).getAllByRole("button", { name: "transport.play" });
		fireEvent.click(playButtons[0]);
		expect(playSpy).toHaveBeenCalledTimes(1);
		const video = dialog.querySelector("video");
		expect(video).not.toBeNull();
		if (video) fireEvent.play(video);
		expect(
			within(dialog).getAllByRole("button", { name: "transport.pause" }).length,
		).toBeGreaterThan(0);
	});
});
