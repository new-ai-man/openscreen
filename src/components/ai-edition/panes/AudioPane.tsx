// Split out of RightPanes.tsx (third batch refactor).

import { AudioLines, Music, Trash2 } from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import {
	AUDIO_FADE_MAX_MS,
	collapseTracksToPills,
	trackGroupId,
} from "@/lib/ai-edition/document/audioTracks";
import { audioTrackDefaults } from "@/lib/ai-edition/schema";
import {
	AUDIO_GAIN_DB_LIMIT,
	AUDIO_TRACK_GAIN_DB_MAX,
	AUDIO_TRACK_GAIN_DB_MIN,
} from "@/lib/ai-edition/store/editorSettings";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import styles from "../NewEditorShell.module.css";
import { Pane, SliderCell, Toggle } from "./shared";

// ─── Audio ────────────────────────────────────────────────────────

export function AudioPane() {
	const ts = useScopedT("settings");
	const { settings, set, setLive, commit, hasDocument } = useEditorSettings();
	return (
		<Pane title={ts("audio.title")} icon={<AudioLines size={16} />} helpText={ts("audio.help")}>
			<div className={styles.sliderGrid}>
				<SliderCell
					label={ts("audio.outputGain")}
					value={settings.audioGainDb}
					min={-AUDIO_GAIN_DB_LIMIT}
					max={AUDIO_GAIN_DB_LIMIT}
					defaultValue={0}
					step={0.5}
					decimals={1}
					suffix=" dB"
					disabled={!hasDocument}
					onChange={(value) => setLive({ audioGainDb: value })}
					onCommit={() => void commit()}
				/>
			</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("audio.muteRecording")}</span>
				<Toggle
					checked={settings.recordingMuted}
					disabled={!hasDocument}
					ariaLabel={ts("audio.muteRecording")}
					onChange={(v) => void set({ recordingMuted: v })}
				/>
			</div>
			<button
				type="button"
				className={styles.secondaryBtn}
				disabled={!hasDocument}
				onClick={() => void set({ audioGainDb: 0, recordingMuted: false })}
			>
				{ts("audio.reset")}
			</button>
		</Pane>
	);
}

type TimelineApi = ReturnType<typeof useTimeline>;

// Per-track controls for the selected imported audio track (issue #350). Shown by
// the inspector in place of the facet when an audio track is selected (see
// FloatingInspector). The header is the generic "Audio track"; the body leads
// with the file name, then the volume (a local live value during the drag,
// committed as one undo step on release), then a delete button styled like the
// region panes' (position and mute are edited on the lane itself).
/**
 * Per-track controls for the selected imported audio track (issue #350). Shown by
 * the inspector in place of the facet when an audio track is selected (see
 * FloatingInspector). The header is the generic "Audio track"; the body leads
 * with the file name, then the volume, fade in/out, mute, and loop controls,
 * with actions to reset all parameters or delete the track.
 */
export function AudioTrackPane({ tl, onClose }: { tl: TimelineApi; onClose?: () => void }) {
	const ts = useScopedT("settings");
	const trackId = tl.selectedAudioTrackId;
	// The document stores one clip-anchored fragment per clip the track covers;
	// the inspector edits the user-visible TRACK, so collapse first. Editing a
	// single fragment would let the halves of a split take disagree.
	const track = trackId
		? collapseTracksToPills(tl.audioTracks.filter((t) => trackGroupId(t) === trackId))[0]
		: undefined;
	const asset = track ? tl.assets.find((a) => a.id === track.assetId) : undefined;
	// Live-drag values; null means "show the committed value".
	const [liveGain, setLiveGain] = useState<number | null>(null);
	const [liveFadeIn, setLiveFadeIn] = useState<number | null>(null);
	const [liveFadeOut, setLiveFadeOut] = useState<number | null>(null);
	// Drop the live value when the selected track changes: a drag released outside
	// the input never fires onCommit, so without this an uncommitted -10 dB from
	// track A would show as track B's gain the moment B is selected.
	// biome-ignore lint/correctness/useExhaustiveDependencies: trackId is the trigger, not a read — the body only resets the live value.
	useEffect(() => {
		setLiveGain(null);
		setLiveFadeIn(null);
		setLiveFadeOut(null);
	}, [trackId]);
	if (!track) return null;
	const fileName = track.label || asset?.label || asset?.originalPath?.split(/[\\/]/).pop() || "";

	// Match the region panes' danger-outlined delete button (see SelectionPane).
	const deleteBtnStyle: CSSProperties = {
		display: "flex",
		width: "100%",
		alignItems: "center",
		justifyContent: "center",
		gap: 7,
		padding: "9px 14px",
		borderRadius: 10,
		border: "1px solid var(--danger)",
		background: "var(--danger-soft)",
		color: "var(--danger)",
		font: "600 13px var(--font-display)",
		cursor: "pointer",
	};

	return (
		<Pane
			title={ts("audioTrack.defaultLabel")}
			icon={<Music size={16} />}
			helpText={ts("audioTrack.help")}
			onClose={onClose ?? (() => tl.clearSelection())}
		>
			<div
				title={fileName}
				style={{
					fontSize: 13,
					fontWeight: 600,
					color: "var(--fg)",
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
					margin: "0 0 10px",
				}}
			>
				{fileName}
			</div>
			<div className={styles.sliderGrid}>
				<SliderCell
					label={ts("audio.outputGain")}
					value={liveGain ?? track.gainDb}
					min={AUDIO_TRACK_GAIN_DB_MIN}
					max={AUDIO_TRACK_GAIN_DB_MAX}
					step={0.5}
					decimals={1}
					suffix=" dB"
					onChange={(value) => setLiveGain(value)}
					onCommit={async () => {
						if (liveGain !== null) {
							const target = liveGain;
							try {
								await tl.setAudioTrackGain(track.id, target);
							} finally {
								setLiveGain((current) => (current === target ? null : current));
							}
						}
					}}
				/>
				<SliderCell
					label={ts("audioTrack.fadeIn")}
					value={liveFadeIn ?? track.fadeInMs}
					min={0}
					max={AUDIO_FADE_MAX_MS}
					step={50}
					decimals={0}
					suffix=" ms"
					onChange={setLiveFadeIn}
					onCommit={async () => {
						if (liveFadeIn !== null) {
							const target = liveFadeIn;
							try {
								await tl.updateAudioTrack(track.id, { fadeInMs: target });
							} finally {
								setLiveFadeIn((current) => (current === target ? null : current));
							}
						}
					}}
				/>
				<SliderCell
					label={ts("audioTrack.fadeOut")}
					value={liveFadeOut ?? track.fadeOutMs}
					min={0}
					max={AUDIO_FADE_MAX_MS}
					step={50}
					decimals={0}
					suffix=" ms"
					onChange={setLiveFadeOut}
					onCommit={async () => {
						if (liveFadeOut !== null) {
							const target = liveFadeOut;
							try {
								await tl.updateAudioTrack(track.id, { fadeOutMs: target });
							} finally {
								setLiveFadeOut((current) => (current === target ? null : current));
							}
						}
					}}
				/>
			</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("audioTrack.mute")}</span>
				<Toggle
					checked={track.muted}
					ariaLabel={ts("audioTrack.mute")}
					onChange={(v) => void tl.updateAudioTrack(track.id, { muted: v })}
				/>
			</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("audioTrack.loop")}</span>
				<Toggle
					checked={track.loop}
					ariaLabel={ts("audioTrack.loop")}
					// Fills the rest of the programme on the way on — see
					// setAudioTrackLoop for why the toggle moves the edge for you.
					onChange={(v) => void tl.setAudioTrackLoop(track.id, v)}
				/>
			</div>
			<button
				type="button"
				className={styles.secondaryBtn}
				onClick={() => {
					setLiveGain(null);
					setLiveFadeIn(null);
					setLiveFadeOut(null);
					// Back to what a new track of this kind starts at: a bed returns UNDER the
					// voice, not to a 0 dB level that buries it.
					void tl.updateAudioTrack(track.id, {
						...audioTrackDefaults(track.kind),
						muted: false,
						loop: false,
					});
				}}
			>
				{ts("audio.reset")}
			</button>
			<button
				type="button"
				onClick={() => void tl.removeAudioTrack(track.id)}
				style={deleteBtnStyle}
			>
				<Trash2 size={14} />
				{ts("audioTrack.remove")}
			</button>
		</Pane>
	);
}
