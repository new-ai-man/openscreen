// @vitest-environment jsdom
// The caption list is the timeline-style face of one transcript: every cue shows
// its words on expand, word edits write through to the document, and fume/pause
// suggestions turn into ordinary timeline trim pills.

import "@testing-library/jest-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { CaptionsPane } from "./CaptionsPane";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {}, recording: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {}, recording: {} } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const WORDS = [
	{ id: "w1", startSec: 0, endSec: 0.5, text: "So" },
	{ id: "w2", startSec: 0.5, endSec: 1, text: "um" },
	{ id: "w3", startSec: 1, endSec: 1.5, text: "today" },
	{ id: "w4", startSec: 1.5, endSec: 2, text: "we" },
	{ id: "w5", startSec: 2, endSec: 2.5, text: "we" },
	{ id: "w6", startSec: 2.5, endSec: 3, text: "start" },
	{ id: "w7", startSec: 5.5, endSec: 6, text: "now" },
];

function makeDocument(): AxcutDocument {
	const base = createEmptyDocument({
		title: "Test",
		projectId: "proj_1",
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	return documentSchema.parse({
		...base,
		project: { ...base.project, primaryAssetId: "asset_1" },
		assets: [
			{
				id: "asset_1",
				kind: "video",
				label: "Recording",
				originalPath: "/tmp/rec.mp4",
				durationSec: 30,
			},
		],
		transcripts: [
			{
				assetId: "asset_1",
				language: "en",
				segments: [
					{
						id: "seg_1",
						kind: "speech",
						startSec: 0,
						endSec: 6,
						text: WORDS.map((w) => w.text).join(" "),
						wordIds: WORDS.map((w) => w.id),
					},
				],
				words: WORDS.map((w) => ({ ...w, segmentId: "seg_1" })),
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "clip_1",
					assetId: "asset_1",
					sourceStartSec: 0,
					sourceEndSec: 30,
					timelineStartSec: 0,
					timelineEndSec: 30,
					origin: "user",
				},
			],
		},
		legacyEditor: { captions: { enabled: true } },
	});
}

function mount() {
	const onSeek = vi.fn();
	const onWriteDocument = vi.fn(async (mutate: (doc: AxcutDocument) => AxcutDocument) => {
		const current = useProjectStore.getState().document;
		if (!current) return false;
		useProjectStore.setState({ document: mutate(current) });
		return true;
	});
	const view = render(
		<I18nProvider>
			<CaptionsPane onSeek={onSeek} onWriteDocument={onWriteDocument} />
		</I18nProvider>,
	);
	return { onSeek, onWriteDocument, ...view };
}

beforeEach(() => {
	useProjectStore.setState({ document: makeDocument(), currentTimeSec: 0 });
});

afterEach(() => cleanup());

describe("timeline-style caption list", () => {
	it("expands a cue to its transcript words and seeks when a word is clicked", async () => {
		const user = userEvent.setup();
		const { onSeek } = mount();
		await user.click(screen.getAllByRole("button", { name: "Edit words" })[0]);
		const word = screen.getByRole("button", { name: "today" });
		expect(screen.getByRole("button", { name: "So" })).toBeInTheDocument();
		expect(screen.getAllByRole("button", { name: "Hide words" })[0]).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		await user.click(word);
		expect(onSeek).toHaveBeenCalledWith(1);
	});

	it("edits a word in place by double-click and writes the transcript back", async () => {
		const user = userEvent.setup();
		const { onWriteDocument } = mount();
		await user.click(screen.getAllByRole("button", { name: "Edit words" })[0]);
		await user.dblClick(screen.getByRole("button", { name: "today" }));
		const input = screen.getByRole("textbox", { name: 'Edit "today"' });
		await user.clear(input);
		await user.type(input, "tomorrow{Enter}");
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(1));
		const next = useProjectStore.getState().document;
		expect(next?.transcripts[0].words.find((w) => w.id === "w3")?.text).toBe("tomorrow");
	});

	it("cuts and restores a word with ordinary trim pills", async () => {
		const user = userEvent.setup();
		const { onWriteDocument } = mount();
		await user.click(screen.getAllByRole("button", { name: "Edit words" })[0]);
		await user.click(screen.getByRole("button", { name: 'Cut "today"' }));
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(1));
		const afterCut = useProjectStore.getState().document;
		expect(afterCut?.timeline.trimRanges.length).toBeGreaterThan(0);
		const restore = await screen.findByRole("button", { name: 'Restore "today"' });
		await user.click(restore);
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(2));
		expect(useProjectStore.getState().document?.timeline.trimRanges).toHaveLength(0);
	});

	it("shows transcript-derived clean-up suggestions and applies one as a trim", async () => {
		const user = userEvent.setup();
		const { onWriteDocument } = mount();
		expect(screen.getByText(/clean-up suggestion/)).toBeInTheDocument();
		const list = screen.getByRole("list", { name: "Captions" });
		const filler = within(list).getByRole("button", { name: /Filler/i });
		await user.click(filler);
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(1));
		const trims = useProjectStore.getState().document?.timeline.trimRanges ?? [];
		expect(trims.some((trim) => trim.reason.includes("edit plan: filler"))).toBe(true);
	});

	it("offers an in-list undo after applying a clean-up suggestion", async () => {
		const user = userEvent.setup();
		const { onWriteDocument } = mount();
		const list = screen.getByRole("list", { name: "Captions" });
		await user.click(within(list).getByRole("button", { name: /Filler/i }));
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(1));
		expect(useProjectStore.getState().document?.timeline.trimRanges).toHaveLength(1);
		const undo = await screen.findByRole("button", { name: "Undo" });
		await user.click(undo);
		await waitFor(() => expect(onWriteDocument).toHaveBeenCalledTimes(2));
		expect(useProjectStore.getState().document?.timeline.trimRanges).toHaveLength(0);
		expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
	});
});
