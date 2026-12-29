// Narration panel: generate a TTS voiceover from a script and add it to the doc,
// either as one track or as timed clips for each transcript segment.

import { FileUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
	type NarrationVoice,
	narrationCuesFromTranscript,
	narrationScriptFor,
} from "@/lib/ai-edition/narration";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import shellStyles from "../NewEditorShell.module.css";
import styles from "../StudioToolsDialog.module.css";
import type { StudioToolPanelProps } from "./types";

/* ─── 5. Narration (TTS) ───────────────────────────────────────────────── */

type NarrationMode = "single" | "cues";

function formatCueTime(sec: number): string {
	const minutes = Math.floor(sec / 60);
	const seconds = sec - minutes * 60;
	return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(1).padStart(4, "0")}`;
}

export function NarrationPanel({ document, t }: Pick<StudioToolPanelProps, "document" | "t">) {
	const cues = useMemo(() => narrationCuesFromTranscript(document), [document]);
	const transcriptScript = useMemo(() => narrationScriptFor(document), [document]);
	const [mode, setMode] = useState<NarrationMode>("single");
	const [text, setText] = useState(transcriptScript);
	const [cueEdits, setCueEdits] = useState<Record<string, string>>({});
	const [voice, setVoice] = useState("");
	const [voices, setVoices] = useState<NarrationVoice[]>([]);
	const [rate, setRate] = useState(190);
	const [busy, setBusy] = useState(false);
	const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		window.electronAPI
			?.listNarrationVoices?.()
			.then((result) => {
				if (!cancelled && result?.voices?.length) setVoices(result.voices);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	const cueText = (cue: (typeof cues)[number]) => cueEdits[cue.id] ?? cue.text;
	const canGenerate =
		mode === "single" ? text.trim().length > 0 : cues.some((cue) => cueText(cue).trim().length > 0);

	const synthesizeAndAdd = async (
		script: string,
		timelineStartSec: number,
		label: string,
	): Promise<{ ok: boolean; error?: string }> => {
		const result = await window.electronAPI?.generateNarration?.({
			text: script,
			voice: voice.trim() || undefined,
			rate: Number.isFinite(rate) && rate > 0 ? rate : undefined,
		});
		if (!result?.success || !result.path) {
			return {
				ok: false,
				error: result?.error || t("studioTools.narration.failed"),
			};
		}
		const store = useProjectStore.getState();
		const asset = await store.addAudioAsset(result.path, label);
		if (!asset) return { ok: false, error: t("studioTools.narration.failed") };
		const trackId = await store.addAudioTrack(asset.id, timelineStartSec, {
			kind: "voiceover",
			spanSec: asset.durationSec,
		});
		if (!trackId) return { ok: false, error: t("studioTools.narration.failed") };
		return { ok: true };
	};

	const generateSingle = async () => {
		setError(null);
		setNotice(null);
		const result = await synthesizeAndAdd(text, 0, t("studioTools.narration.trackLabel"));
		if (!result.ok) {
			setError(result.error || t("studioTools.narration.failed"));
			return;
		}
		setNotice(t("studioTools.narration.added"));
		toast.success(t("studioTools.narration.added"));
	};

	const generateCues = async () => {
		setError(null);
		setNotice(null);
		const tasks = cues
			.map((cue) => ({ cue, script: cueText(cue).trim() }))
			.filter((task) => task.script.length > 0);
		let added = 0;
		let failed = 0;
		let firstError = "";
		for (let index = 0; index < tasks.length; index++) {
			setProgress({ done: index, total: tasks.length });
			const task = tasks[index];
			try {
				const result = await synthesizeAndAdd(
					task.script,
					task.cue.timelineStartSec,
					`${t("studioTools.narration.trackLabel")} ${index + 1}`,
				);
				if (result.ok) {
					added += 1;
				} else {
					failed += 1;
					firstError ||= result.error || "";
				}
			} catch (err) {
				failed += 1;
				firstError ||= err instanceof Error ? err.message : String(err);
			}
		}
		setProgress(null);
		if (added > 0) {
			const message =
				failed === 0
					? t("studioTools.narration.cuesAdded", { count: added })
					: t("studioTools.narration.cuesPartial", {
							added,
							total: added + failed,
							failed,
						});
			setNotice(message);
			toast.success(message);
		}
		if (failed > 0) {
			setError(firstError || t("studioTools.narration.failed"));
		}
	};

	const generate = async () => {
		if (busy) return;
		const hasScript =
			mode === "single" ? text.trim().length > 0 : cues.some((cue) => cueText(cue).trim());
		if (!hasScript) {
			setError(t("studioTools.narration.empty"));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			if (mode === "single") {
				await generateSingle();
			} else {
				await generateCues();
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setProgress(null);
			setBusy(false);
		}
	};

	const buttonLabel = busy
		? mode === "cues" && progress
			? t("studioTools.narration.generatingProgress", {
					done: progress.done,
					total: progress.total,
				})
			: t("studioTools.narration.generating")
		: t("studioTools.narration.generate");

	return (
		<>
			<p className={styles.intro}>{t("studioTools.narration.intro")}</p>
			<div
				className={styles.styleChips}
				role="group"
				aria-label={t("studioTools.narration.modeLabel")}
			>
				<button
					type="button"
					className={`${styles.styleChip} ${mode === "single" ? styles.styleChipActive : ""}`}
					aria-pressed={mode === "single"}
					disabled={busy}
					onClick={() => setMode("single")}
				>
					{t("studioTools.narration.modeSingle")}
				</button>
				<button
					type="button"
					className={`${styles.styleChip} ${mode === "cues" ? styles.styleChipActive : ""}`}
					aria-pressed={mode === "cues"}
					disabled={busy || cues.length === 0}
					onClick={() => setMode("cues")}
				>
					{t("studioTools.narration.modeCues")} ({cues.length})
				</button>
			</div>
			{mode === "single" ? (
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
			) : cues.length > 0 ? (
				<>
					<p className={styles.muted}>{t("studioTools.narration.cuesHint")}</p>
					<div className={styles.cueList}>
						{cues.map((cue, index) => (
							<div className={styles.cueRow} key={cue.id}>
								<span className={styles.cueTime}>{formatCueTime(cue.timelineStartSec)}</span>
								<input
									className={styles.input}
									type="text"
									value={cueText(cue)}
									aria-label={t("studioTools.narration.cueLabel", { index: index + 1 })}
									disabled={busy}
									onChange={(event) =>
										setCueEdits((current) => ({
											...current,
											[cue.id]: event.target.value,
										}))
									}
								/>
							</div>
						))}
					</div>
				</>
			) : (
				<p className={styles.muted}>{t("studioTools.narration.cuesEmpty")}</p>
			)}
			<div className={styles.actionGroup}>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
					disabled={!transcriptScript || busy}
					onClick={() => {
						setText(transcriptScript);
						setCueEdits({});
					}}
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
						list="narration-voice-options"
						value={voice}
						placeholder={t("studioTools.narration.voicePlaceholder")}
						aria-label={t("studioTools.narration.voice")}
						onChange={(event) => setVoice(event.target.value)}
					/>
					<datalist id="narration-voice-options">
						{voices.map((entry) => (
							<option key={`${entry.locale}-${entry.name}`} value={entry.name}>
								{entry.locale}
							</option>
						))}
					</datalist>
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
					disabled={busy || !canGenerate}
					onClick={() => void generate()}
				>
					{buttonLabel}
				</button>
			</div>
		</>
	);
}
