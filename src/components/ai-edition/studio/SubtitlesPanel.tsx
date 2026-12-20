// Import subtitles panel: read an .srt / .vtt / .ass / .ssa file and write it
// as the selected asset's transcript.

import { FileUp } from "lucide-react";
import { type ChangeEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import {
	parseSubtitleFile,
	transcriptFromSubtitleCues,
} from "@/lib/ai-edition/captions/subtitleImport";
import { transcriptForAsset } from "@/lib/ai-edition/document/cuts";
import { withTranscript } from "@/lib/ai-edition/document/transcript";
import { isGeneratedAssetId } from "@/lib/ai-edition/timeline/clip-parts";
import { formatSec } from "@/lib/ai-edition/timeline/format";
import shellStyles from "../NewEditorShell.module.css";
import styles from "../StudioToolsDialog.module.css";
import type { StudioToolPanelProps } from "./types";

/* ─── 3. Import subtitles ──────────────────────────────────────────────── */

export function SubtitlesPanel({
	document,
	onWrite,
	onImported,
	t,
}: StudioToolPanelProps & { onImported?: () => void }) {
	const targets = useMemo(
		() => document.assets.filter((asset) => !isGeneratedAssetId(asset.id)),
		[document.assets],
	);
	const [selectedAssetId, setSelectedAssetId] = useState<string>("");
	const assetId =
		targets.find((asset) => asset.id === selectedAssetId)?.id ??
		targets.find((asset) => asset.id === document.project.primaryAssetId)?.id ??
		targets[0]?.id ??
		"";

	const [fileName, setFileName] = useState("");
	const [parsed, setParsed] = useState<ReturnType<typeof parseSubtitleFile> | null>(null);
	const [parseError, setParseError] = useState<string | null>(null);
	const [success, setSuccess] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const existing = assetId ? transcriptForAsset(document, assetId) : null;

	// A new target or file makes the previous outcome stale.
	const resetOutcome = () => {
		setParseError(null);
		setSuccess(null);
	};

	const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = "";
		if (!file) return;
		setFileName(file.name);
		setParsed(null);
		setParseError(null);
		setSuccess(null);
		try {
			const text = await file.text();
			setParsed(parseSubtitleFile(text));
		} catch (error) {
			setParseError(
				t("studioTools.subtitles.parseError", {
					error: error instanceof Error ? error.message : String(error),
				}),
			);
		}
	};

	const importFile = async () => {
		if (busy || !parsed || parsed.cues.length === 0 || !assetId) return;
		const transcript = transcriptFromSubtitleCues(
			assetId,
			parsed.cues,
			existing?.language ?? "und",
		);
		const next = withTranscript(document, transcript);
		const count = parsed.cues.length;
		setBusy(true);
		try {
			const ok = await onWrite(() => next);
			if (ok) {
				setSuccess(t("studioTools.subtitles.imported", { cues: count }));
				setParsed(null);
				setFileName("");
				toast.success(t("studioTools.subtitles.imported", { cues: count }));
				onImported?.();
			}
		} finally {
			setBusy(false);
		}
	};

	if (targets.length === 0) {
		return (
			<>
				<p className={styles.intro}>{t("studioTools.subtitles.intro")}</p>
				<p className={styles.muted}>{t("studioTools.subtitles.noAssets")}</p>
			</>
		);
	}

	return (
		<>
			<p className={styles.intro}>{t("studioTools.subtitles.intro")}</p>
			<label className={styles.field}>
				<span className={styles.label}>{t("studioTools.subtitles.asset")}</span>
				<select
					className={styles.select}
					value={assetId}
					onChange={(event) => {
						setSelectedAssetId(event.target.value);
						resetOutcome();
					}}
				>
					{targets.map((asset) => (
						<option key={asset.id} value={asset.id}>
							{asset.label}
						</option>
					))}
				</select>
			</label>
			{existing ? (
				<p className={styles.muted}>
					{t("studioTools.subtitles.replaceWarning", {
						segments: existing.segments.length,
						words: existing.words.length,
					})}
				</p>
			) : null}
			<div className={styles.actionGroup}>
				<label className={`${shellStyles.btn} ${shellStyles.btnSecondary} ${styles.fileLabel}`}>
					<FileUp size={14} />
					{t("studioTools.subtitles.chooseFile")}
					<input
						type="file"
						className={styles.fileInput}
						accept=".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip"
						aria-label={t("studioTools.subtitles.chooseFile")}
						onChange={(event) => void onFileChange(event)}
					/>
				</label>
				<span className={styles.fileMeta}>
					{fileName || t("studioTools.subtitles.fileHint")}
					{parsed ? (
						<span>
							{t("studioTools.subtitles.parsed", {
								format: parsed.format.toUpperCase(),
								cues: parsed.cues.length,
								first: formatSec(parsed.cues[0]?.startSec ?? 0),
								last: formatSec(parsed.cues[parsed.cues.length - 1]?.endSec ?? 0),
							})}
						</span>
					) : null}
				</span>
			</div>
			{parseError ? (
				<p className={styles.error} role="alert">
					{parseError}
				</p>
			) : null}
			{parsed && parsed.warnings.length > 0 ? (
				<>
					<span className={styles.label}>{t("studioTools.subtitles.warnings")}</span>
					<ul className={styles.warnList}>
						{parsed.warnings.map((warning, index) => (
							<li key={`${index}-${warning}`}>{warning}</li>
						))}
					</ul>
				</>
			) : null}
			{parsed && parsed.cues.length > 0 ? (
				<>
					<span className={styles.label}>{t("studioTools.subtitles.previewTitle")}</span>
					<ul className={styles.changes}>
						{parsed.cues.slice(0, 20).map((cue, index) => (
							<li key={`${index}-${cue.startSec}`} className={styles.cueRow}>
								<span className={styles.cueTime}>
									{formatSec(cue.startSec)} – {formatSec(cue.endSec)}
								</span>
								<span className={styles.changeLine}>{cue.text.replace(/\s+/gu, " ")}</span>
							</li>
						))}
					</ul>
				</>
			) : null}
			{success ? (
				<p className={styles.success} role="status">
					{success}
				</p>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>{t("studioTools.subtitles.fileHint")}</span>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || !parsed || parsed.cues.length === 0}
					onClick={() => void importFile()}
				>
					{busy ? t("studioTools.subtitles.importing") : t("studioTools.subtitles.import")}
				</button>
			</div>
		</>
	);
}
