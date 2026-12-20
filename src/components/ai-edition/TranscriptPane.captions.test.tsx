// @vitest-environment jsdom
// One unified studio inspector: caption views (List, Words, Style) plus clean-up,
// chapters and narration as top-level tabs. Import lives in the header. These
// assertions pin the default face, the transcription gate and the tab wiring.

import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import type {
	AxcutAsset,
	AxcutClip,
	AxcutDocument,
	AxcutTranscript,
} from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { TranscriptPane } from "./RightPanes";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ASSET: AxcutAsset = {
	id: "asset_1",
	kind: "video",
	label: "recording.mp4",
	originalPath: "/rec.mp4",
	durationSec: 12,
	cameraTrack: null,
};

const CLIPS: AxcutClip[] = [
	{
		id: "clip_1",
		assetId: "asset_1",
		sourceStartSec: 0,
		sourceEndSec: 12,
		timelineStartSec: 0,
		timelineEndSec: 12,
		wordRefs: [],
		origin: "user",
		reason: "",
	},
];

const TRANSCRIPT: AxcutTranscript = {
	assetId: "asset_1",
	language: "en",
	words: [
		{ id: "w_1", text: "hello", startSec: 0.2, endSec: 0.6 },
		{ id: "w_2", text: "there", startSec: 0.6, endSec: 1.1 },
	],
	segments: [],
} as unknown as AxcutTranscript;

const DOC = {
	schemaVersion: 9,
	project: { id: "proj_1", title: "Test", createdAt: "", updatedAt: "", primaryAssetId: "asset_1" },
	assets: [ASSET],
	clips: CLIPS,
	audioTracks: [],
	trimRanges: [],
	annotations: [],
	timeline: {
		clips: CLIPS,
		gaps: [],
		trimRanges: [],
		muteRanges: [],
		speedRanges: [],
		captionRanges: [],
	},
	transcripts: [TRANSCRIPT],
} as unknown as AxcutDocument;

function mount(transcripts: AxcutTranscript[]) {
	useProjectStore.setState({ document: DOC });
	return render(
		<I18nProvider>
			<TranscriptPane
				clips={CLIPS}
				audioTracks={[]}
				transcripts={transcripts}
				assets={[ASSET]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={vi.fn()}
				onTrimTimelineSpan={vi.fn()}
				onRemoveTrimRanges={vi.fn()}
				onTranscribe={vi.fn()}
				canTranscribe
				isTranscribing={false}
				onSetWordText={vi.fn()}
				onInsertWord={vi.fn()}
				onRemoveWords={vi.fn()}
				onWriteDocument={vi.fn().mockResolvedValue(true)}
			/>
		</I18nProvider>,
	);
}

afterEach(() => {
	cleanup();
});

describe("unified captions inspector", () => {
	it("shows the transcription gate before any transcript exists", () => {
		mount([]);
		expect(screen.getByRole("heading", { name: "Captions" })).toBeInTheDocument();
		// The single transcription gate stays where it was: on this pane, not
		// hidden one popover deep. Top-level studio tabs remain reachable.
		expect(screen.getByRole("button", { name: "Transcribe now" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Captions" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Narration" })).toBeInTheDocument();
		expect(screen.getAllByRole("button", { name: "Import subtitles" }).length).toBeGreaterThan(0);
	});

	it("opens on the caption list with studio tabs above caption subtabs", () => {
		mount([TRANSCRIPT]);
		// The caption list is the default face of the inspector, not a subpage.
		expect(screen.getByText("Show captions")).toBeInTheDocument();
		expect(screen.getByRole("searchbox")).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Captions" })).toHaveAttribute("aria-selected", "true");
		expect(screen.getByRole("tab", { name: "Clean up" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Chapters" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Narration" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "List" })).toHaveAttribute("aria-selected", "true");
		expect(screen.getByRole("tab", { name: "Words" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "Style" })).toBeInTheDocument();
		// The shell owns the only header/close; the embedded caption view adds neither.
		expect(screen.queryByRole("heading", { name: "Transcript" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Edit words" })).toBeInTheDocument();
	});

	it("switches between caption subtabs and studio tabs without leaving the pane", async () => {
		const user = userEvent.setup();
		mount([TRANSCRIPT]);
		await user.click(screen.getByRole("tab", { name: "Words" }));
		expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
		expect(screen.getByText(/Double-click a word to correct it/)).toBeInTheDocument();
		await user.click(screen.getByRole("tab", { name: "Style" }));
		expect(screen.getByRole("group", { name: "Style" })).toBeInTheDocument();
		await user.click(screen.getByRole("tab", { name: "Clean up" }));
		expect(screen.getByText("Find and replace")).toBeInTheDocument();
		expect(screen.getByText("Proofread checks")).toBeInTheDocument();
		expect(screen.getByText("Editing style")).toBeInTheDocument();
		await user.click(screen.getByRole("tab", { name: "Captions" }));
		await user.click(screen.getByRole("tab", { name: "List" }));
		expect(screen.getByRole("searchbox")).toBeInTheDocument();
	});

	it("opens subtitle import in the pane from the header", async () => {
		const user = userEvent.setup();
		mount([TRANSCRIPT]);
		await user.click(screen.getByRole("button", { name: "Import subtitles" }));
		expect(screen.getByText(/Import an \.srt or \.vtt file/)).toBeInTheDocument();
		expect(screen.getByLabelText("Choose subtitle file")).toBeInTheDocument();
	});
});
