// @vitest-environment jsdom
// The transcript tab shows ONE unified view: recording speech and voiceover in
// timeline order. There is no source switch — the old "Recording / Voice-over"
// control only made the pane deeper and hid one source at a time.

import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import type {
	AxcutAsset,
	AxcutAudioTrack,
	AxcutClip,
	AxcutTranscript,
} from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { TranscriptPane } from "./RightPanes";

vi.mock("@/native", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("@/native/client", () => ({ nativeBridgeClient: { aiEdition: {} } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ASSETS: AxcutAsset[] = [
	{
		id: "asset_rec",
		kind: "video",
		label: "recording.mp4",
		originalPath: "/rec.mp4",
		durationSec: 12,
		cameraTrack: null,
	},
	{
		id: "asset_vo",
		kind: "audio",
		label: "voiceover.mp3",
		originalPath: "/vo.mp3",
		durationSec: 30,
		cameraTrack: null,
	},
];

const CLIPS: AxcutClip[] = [
	{
		id: "clip_1",
		assetId: "asset_rec",
		sourceStartSec: 0,
		sourceEndSec: 12,
		timelineStartSec: 0,
		timelineEndSec: 12,
		wordRefs: [],
		origin: "user",
		reason: "",
	},
];

function words(...texts: string[]) {
	return texts.map((text, i) => ({
		id: `w${i}`,
		segmentId: "s",
		text,
		startSec: i * 0.5,
		endSec: i * 0.5 + 0.4,
	}));
}

const TRANSCRIPTS = [
	{ assetId: "asset_rec", language: "en", words: words("filmed", "words"), segments: [] },
	{ assetId: "asset_vo", language: "en", words: words("narrated", "words"), segments: [] },
] as unknown as AxcutTranscript[];

const VOICEOVER: AxcutAudioTrack = {
	id: "track_1",
	startMs: 0,
	endMs: 4000,
	clipId: "clip_1",
	sourceStartSec: 0,
	sourceEndSec: 4,
	assetId: "asset_vo",
	kind: "voiceover",
	durationSec: 30,
	offsetMs: 0,
	gainDb: 0,
	loop: false,
	fadeInMs: 0,
	fadeOutMs: 0,
	muted: false,
	label: "",
	origin: "user",
} as unknown as AxcutAudioTrack;

function mount(audioTracks: AxcutAudioTrack[]) {
	// The lane lives in the DOCUMENT now (issue #560), so the switch needs one to write
	// to — it is no longer a piece of component state that answers on its own.
	useProjectStore.setState({
		projectId: "proj_1",
		document: {
			schemaVersion: 9,
			project: {
				id: "proj_1",
				title: "T",
				createdAt: "2026-06-25T10:00:00.000Z",
				updatedAt: "2026-06-25T10:00:00.000Z",
				primaryAssetId: "asset_rec",
			},
			assets: ASSETS,
			transcript: null,
			transcripts: TRANSCRIPTS,
			timeline: {
				clips: CLIPS,
				gaps: [],
				trimRanges: [],
				muteRanges: [],
				speedRanges: [],
				captionRanges: [],
			},
			annotations: [],
			zoomRanges: [],
			audioTracks,
			legacyEditor: null,
			// biome-ignore lint/suspicious/noExplicitAny: fixture, not a schema exercise
		} as any,
		status: "ready",
		error: null,
		dirty: false,
	});
	render(
		<I18nProvider>
			<TranscriptPane
				initialView="transcript"
				clips={CLIPS}
				audioTracks={audioTracks}
				transcripts={TRANSCRIPTS}
				assets={ASSETS}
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
			/>
		</I18nProvider>,
	);
}

afterEach(() => {
	cleanup();
	useProjectStore.getState().clear();
});

describe("unified transcript", () => {
	it("reads the recording when there is no voiceover", () => {
		mount([]);
		expect(screen.queryByRole("group", { name: "Read the transcript from" })).toBeNull();
		expect(screen.getByText("filmed", { exact: false })).toBeInTheDocument();
	});

	it("shows recording speech and voiceover together, with no source switch", () => {
		mount([VOICEOVER]);
		expect(screen.queryByRole("group", { name: "Read the transcript from" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Recording" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Voice-over" })).toBeNull();
		expect(screen.getByText("filmed", { exact: false })).toBeInTheDocument();
		expect(screen.getByText("narrated", { exact: false })).toBeInTheDocument();
	});

	it("ignores music, which is never transcribed", () => {
		mount([{ ...VOICEOVER, kind: "music" } as AxcutAudioTrack]);
		expect(screen.queryByRole("group", { name: "Read the transcript from" })).toBeNull();
		expect(screen.queryByText("narrated", { exact: false })).toBeNull();
		expect(screen.getByText("filmed", { exact: false })).toBeInTheDocument();
	});
});
