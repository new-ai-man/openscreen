// Narration panel: generate a TTS voiceover from a script and add it to the doc.

import { FileUp } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import shellStyles from "../NewEditorShell.module.css";
import styles from "../StudioToolsDialog.module.css";
import type { StudioToolPanelProps } from "./types";

/* ─── 5. Narration (TTS) ───────────────────────────────────────────────── */

function transcriptScriptFor(document: AxcutDocument): string {
	const transcript =
		document.transcripts.find((entry) => entry.assetId === document.project.primaryAssetId) ??
		document.transcript ??
		document.transcripts[0];
	if (!transcript) return "";
	return transcript.segments
		.map((segment) => segment.text.trim())
		.filter(Boolean)
		.join("\n");
}

export function NarrationPanel({ document, t }: Pick<StudioToolPanelProps, "document" | "t">) {
	const transcriptScript = useMemo(() => transcriptScriptFor(document), [document]);
	const [text, setText] = useState(transcriptScript);
	const [voice, setVoice] = useState("");
	const [rate, setRate] = useState(190);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const generate = async () => {
		if (busy) return;
		if (!text.trim()) {
			setError(t("studioTools.narration.empty"));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const result = await window.electronAPI?.generateNarration?.({
				text,
				voice: voice.trim() || undefined,
				rate: Number.isFinite(rate) && rate > 0 ? rate : undefined,
			});
			if (!result?.success || !result.path) {
				setError(result?.error || t("studioTools.narration.failed"));
				return;
			}
			const store = useProjectStore.getState();
			const asset = await store.addAudioAsset(result.path, t("studioTools.narration.trackLabel"));
			if (!asset) {
				setError(t("studioTools.narration.failed"));
				return;
			}
			const trackId = await store.addAudioTrack(asset.id, 0, {
				kind: "voiceover",
				spanSec: asset.durationSec,
			});
			if (!trackId) {
				setError(t("studioTools.narration.failed"));
				return;
			}
			setNotice(t("studioTools.narration.added"));
			toast.success(t("studioTools.narration.added"));
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<p className={styles.intro}>{t("studioTools.narration.intro")}</p>
			<label className={styles.field}>
				<span className={styles.label}>{t("studioTools.narration.scriptLabel")}</span>
				<textarea
					className={styles.input}
					rows={8}
					value={text}
					aria-label={t("studioTools.narration.scriptLabel")}
					onChange={(event) => setText(event.target.value)}
				/>
			</label>
			<div className={styles.actionGroup}>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
					disabled={!transcriptScript || busy}
					onClick={() => setText(transcriptScript)}
				>
					<FileUp size={14} />
					{t("studioTools.narration.fillScript")}
				</button>
			</div>
			<div className={styles.actionGroup}>
				<label className={styles.field}>
					<span className={styles.label}>{t("studioTools.narration.voice")}</span>
					<input
						className={styles.input}
						type="text"
						value={voice}
						placeholder={t("studioTools.narration.voicePlaceholder")}
						aria-label={t("studioTools.narration.voice")}
						onChange={(event) => setVoice(event.target.value)}
					/>
				</label>
				<label className={styles.field}>
					<span className={styles.label}>{t("studioTools.narration.rate")}</span>
					<input
						className={styles.input}
						type="number"
						min={80}
						max={400}
						step={10}
						value={rate}
						aria-label={t("studioTools.narration.rate")}
						onChange={(event) => {
							const next = event.target.valueAsNumber;
							setRate(Number.isFinite(next) ? next : 190);
						}}
					/>
				</label>
			</div>
			{error ? (
				<p className={styles.error} role="alert">
					{error}
				</p>
			) : null}
			{notice ? (
				<p className={styles.muted} role="status">
					{notice}
				</p>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>{t("studioTools.narration.hint")}</span>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || !text.trim()}
					onClick={() => void generate()}
				>
					{busy ? t("studioTools.narration.generating") : t("studioTools.narration.generate")}
				</button>
			</div>
		</>
	);
}
