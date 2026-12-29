// Narration helpers: split a transcript into timed narration cues (so each
// segment can be voiced and placed where it was spoken) and parse the macOS
// `say -v ?` voice listing. Pure: no IO, no Electron.

import type { AxcutDocument } from "../schema";

export interface NarrationCue {
	id: string;
	text: string;
	/** Source asset seconds of the transcript segment. */
	sourceStartSec: number;
	sourceEndSec: number;
	/** Raw timeline seconds where a clip for this segment should start. */
	timelineStartSec: number;
}

export interface NarrationVoice {
	name: string;
	locale: string;
}

function transcriptForNarration(document: AxcutDocument) {
	return (
		document.transcripts.find((entry) => entry.assetId === document.project.primaryAssetId) ??
		document.transcript ??
		document.transcripts[0] ??
		null
	);
}

/** Plain script from the transcript's speech segments, one segment per line. */
export function narrationScriptFor(document: AxcutDocument): string {
	const transcript = transcriptForNarration(document);
	if (!transcript) return "";
	return transcript.segments
		.map((segment) => segment.text.trim())
		.filter(Boolean)
		.join("\n");
}

/** One cue per spoken transcript segment, mapped onto the raw timeline. */
export function narrationCuesFromTranscript(document: AxcutDocument): NarrationCue[] {
	const transcript = transcriptForNarration(document);
	if (!transcript) return [];
	const clips = document.timeline.clips
		.filter((clip) => clip.assetId === transcript.assetId)
		.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
	return transcript.segments
		.filter((segment) => segment.kind === "speech")
		.map((segment) => {
			const text = segment.text.trim();
			if (!text) return null;
			const clip = clips.find((candidate) => {
				const end =
					candidate.sourceEndSec ??
					document.assets.find((asset) => asset.id === candidate.assetId)?.durationSec ??
					Number.POSITIVE_INFINITY;
				return segment.endSec > candidate.sourceStartSec && segment.startSec < end;
			});
			if (clips.length > 0 && !clip) return null;
			const timelineStartSec = clip
				? clip.timelineStartSec + Math.max(0, segment.startSec - clip.sourceStartSec)
				: segment.startSec;
			return {
				id: `cue_${segment.id}`,
				text,
				sourceStartSec: segment.startSec,
				sourceEndSec: segment.endSec,
				timelineStartSec: Math.max(0, timelineStartSec),
			} satisfies NarrationCue;
		})
		.filter((cue): cue is NarrationCue => cue !== null)
		.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
}

const LOCALE_PATTERN = /^[a-z]{2,3}[-_][A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)?$/;

/**
 * Parses the output of `say -v ?`:
 * `Samantha            en_US    # Hello, my name is Samantha.`
 * Names can contain spaces and parentheses, so the locale is taken as the last
 * whitespace-separated token before the `#` comment.
 */
export function parseSayVoices(stdout: string): NarrationVoice[] {
	const seen = new Set<string>();
	const voices: NarrationVoice[] = [];
	for (const rawLine of stdout.split(/\r?\n/)) {
		const hash = rawLine.indexOf("#");
		const listing = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
		if (!listing) continue;
		const match = /^(.*\S)\s+(\S+)$/.exec(listing);
		if (!match) continue;
		const name = match[1].trim();
		const locale = match[2].trim();
		if (!name || !LOCALE_PATTERN.test(locale)) continue;
		const key = `${name}\u0000${locale}`;
		if (seen.has(key)) continue;
		seen.add(key);
		voices.push({ name, locale });
	}
	return voices;
}
