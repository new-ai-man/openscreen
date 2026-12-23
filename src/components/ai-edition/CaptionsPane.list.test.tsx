// @vitest-environment jsdom
// The default view of the captions pane is the timeline's caption list: lines in
// playback order, time-coded, searchable, and wired to the playhead. It is a view
// of the transcript, so it stays populated while the caption layer is toggled off.

import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import type { AxcutAsset, AxcutDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import { CaptionsPane } from "./CaptionsPane";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ASSET: AxcutAsset = {
	id: "asset_1",
	kind: "video",
	label: "recording.mp4",
	originalPath: "/rec.mp4",
	durationSec: 10,
	cameraTrack: null,
};

function documentWith(enabled = true): AxcutDocument {
	const words = [
		{ id: "w1", segmentId: "s1", startSec: 0, endSec: 0.4, text: "First" },
		{ id: "w2", segmentId: "s1", startSec: 0.4, endSec: 0.8, text: "line." },
		{ id: "w3", segmentId: "s2", startSec: 3, endSec: 3.4, text: "Second" },
		{ id: "w4", segmentId: "s2", startSec: 3.4, endSec: 3.8, text: "line." },
		{ id: "w5", segmentId: "s3", startSec: 6, endSec: 6.4, text: "Third" },
		{ id: "w6", segmentId: "s3", startSec: 6.4, endSec: 6.8, text: "line." },
	];
	return {
		schemaVersion: 9,
		project: {
			id: "proj_1",
			title: "Test",
			createdAt: "2026-06-25T10:00:00.000Z",
			updatedAt: "2026-06-25T10:00:00.000Z",
			primaryAssetId: ASSET.id,
		},
		assets: [ASSET],
		transcript: null,
		transcripts: [
			{
				assetId: ASSET.id,
				language: "en",
				segments: [
					{
						id: "s1",
						kind: "speech",
						startSec: 0,
						endSec: 0.8,
						text: "First line.",
						wordIds: ["w1", "w2"],
					},
					{
						id: "s2",
						kind: "speech",
						startSec: 3,
						endSec: 3.8,
						text: "Second line.",
						wordIds: ["w3", "w4"],
					},
					{
						id: "s3",
						kind: "speech",
						startSec: 6,
						endSec: 6.8,
						text: "Third line.",
						wordIds: ["w5", "w6"],
					},
				],
				words,
			},
		],
		timeline: {
			clips: [
				{
					id: "clip_1",
					assetId: ASSET.id,
					sourceStartSec: 0,
					sourceEndSec: 10,
					timelineStartSec: 0,
					timelineEndSec: 10,
					wordRefs: [],
					origin: "user",
					reason: "",
				},
			],
			gaps: [],
			trimRanges: [],
			muteRanges: [],
			speedRanges: [],
			captionRanges: [],
		},
		annotations: [],
		zoomRanges: [],
		legacyEditor: { captions: { enabled } },
	} as unknown as AxcutDocument;
}

function load(enabled = true) {
	const document = documentWith(enabled);
	useProjectStore.setState({
		projectId: document.project.id,
		document,
		status: "ready",
		error: null,
		dirty: false,
		currentTimeSec: 0,
	});
	return document;
}

function mount(onSeek?: (sec: number) => void) {
	render(
		<I18nProvider>
			<CaptionsPane onSeek={onSeek} />
		</I18nProvider>,
	);
}

const list = () => screen.getByRole("list", { name: "Captions" });
const rows = () => within(list()).getAllByRole("button", { name: /^\d+:\d+\.\d/ });

beforeEach(() => {
	useTranscriptionStore.getState().reset();
	useProjectStore.getState().clear();
});

afterEach(() => {
	cleanup();
});

describe("caption list", () => {
	it("shows the caption lines in timeline order with time codes", () => {
		load();
		mount();
		expect(rows().map((row) => row.textContent)).toEqual([
			"0:00.0First line.",
			"0:03.0Second line.",
			"0:06.0Third line.",
		]);
	});

	it("seeks to the clicked line", () => {
		load();
		const onSeek = vi.fn();
		mount(onSeek);
		fireEvent.click(within(list()).getByRole("button", { name: /Second line/ }));
		expect(onSeek).toHaveBeenCalledWith(3);
	});

	it("falls back to the project clock when no seek handler is given", () => {
		load();
		mount();
		fireEvent.click(within(list()).getByRole("button", { name: /Third line/ }));
		expect(useProjectStore.getState().currentTimeSec).toBe(6);
		expect(within(list()).getByRole("button", { name: /Third line/ })).toHaveAttribute(
			"aria-current",
			"true",
		);
	});

	it("filters by search and reports when nothing matches", () => {
		load();
		mount();
		const search = screen.getByRole("searchbox", { name: "Search captions" });
		fireEvent.change(search, { target: { value: "second" } });
		expect(rows()).toHaveLength(1);
		expect(within(list()).getByRole("button", { name: /Second line/ })).toBeInTheDocument();
		fireEvent.change(search, { target: { value: "missing" } });
		expect(screen.queryByRole("list", { name: "Captions" })).not.toBeInTheDocument();
		expect(screen.getByText("No captions match your search.")).toBeInTheDocument();
	});

	it("edits a whole caption line in place", async () => {
		load();
		const saveDocument = vi.fn(async (next: AxcutDocument) => {
			useProjectStore.setState({ document: next });
			return true;
		});
		useProjectStore.setState({ saveDocument });
		mount();
		fireEvent.click(within(list()).getAllByRole("button", { name: "Edit caption text" })[0]);
		const input = within(list()).getByRole("textbox", { name: "Edit caption text" });
		fireEvent.change(input, { target: { value: "Hello brave world" } });
		fireEvent.keyDown(input, { key: "Enter" });
		await waitFor(() => {
			expect(within(list()).getByRole("button", { name: /Hello brave world/ })).toBeInTheDocument();
		});
		expect(saveDocument).toHaveBeenCalledTimes(1);
		const doc = useProjectStore.getState().document;
		expect(doc?.transcripts[0].words.slice(0, 2).map((word) => word.text)).toEqual([
			"Hello",
			"brave world",
		]);
	});

	it("keeps listing captions while the caption layer is hidden", () => {
		load(false);
		mount();
		expect(rows()).toHaveLength(3);
		expect(screen.getByRole("button", { name: "Show captions" })).toHaveAttribute(
			"aria-pressed",
			"false",
		);
	});
});
