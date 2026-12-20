// Chapters panel: generate/edit chapter markers on the export clock.

import { Clock, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	CHAPTER_TITLE_MAX_CHARS,
	type ChapterDraft,
	chaptersForDocument,
	programmeDurationSec,
	proposeChapters,
	validateChapterDrafts,
} from "@/lib/ai-edition/chapters";
import {
	projectPlaybackSecToRawTimeline,
	readSpeedRegions,
} from "@/lib/ai-edition/document/timeline";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { getEditorSettings } from "@/lib/ai-edition/store/editorSettings";
import { applySettingsPatch } from "@/lib/ai-edition/store/settingsPatch";
import { formatSec } from "@/lib/ai-edition/timeline/format";
import shellStyles from "../NewEditorShell.module.css";
import styles from "../StudioToolsDialog.module.css";
import type { StudioToolPanelProps } from "./types";

/* ─── 4. Chapters ──────────────────────────────────────────────────────── */

export function ChaptersPanel({
	document,
	onWrite,
	onSeek,
	onClose,
	t,
}: StudioToolPanelProps & { onSeek?: (rawSec: number) => void; onClose?: () => void }) {
	const duration = programmeDurationSec(document);
	const stored = useMemo(() => chaptersForDocument(document), [document]);
	const [draft, setDraft] = useState<ChapterDraft[]>(() =>
		stored.map(({ title, startSec }) => ({ title, startSec })),
	);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const settings = getEditorSettings(document);
	const progressPosition = settings.chapterProgressPosition;
	const setProgressPosition = async (next: "off" | "top" | "bottom") => {
		if (busyRef.current || next === progressPosition) return;
		busyRef.current = true;
		setBusy(true);
		try {
			const nextDoc = applySettingsPatch(document, { chapterProgressPosition: next });
			await onWrite(() => nextDoc);
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	useEffect(() => {
		setDraft(stored.map(({ title, startSec }) => ({ title, startSec })));
		setError(null);
		setNotice(null);
	}, [stored]);

	const addChapter = () => {
		setDraft((previous) => {
			const last = previous.at(-1);
			const nextStart = last ? Math.round(Math.min(duration, last.startSec + 30) * 10) / 10 : 0;
			return [...previous, { title: "", startSec: nextStart }];
		});
		setNotice(null);
		setError(null);
	};

	const updateChapter = (index: number, patch: Partial<ChapterDraft>) => {
		setDraft((previous) =>
			previous.map((chapter, i) => (i === index ? { ...chapter, ...patch } : chapter)),
		);
	};

	const removeChapter = (index: number) => {
		setDraft((previous) => previous.filter((_, i) => i !== index));
	};

	const generate = () => {
		const proposals = proposeChapters(document);
		if (proposals.length === 0) {
			setNotice(t("studioTools.chapters.tooShort", { duration: formatSec(duration) }));
			return;
		}
		setDraft(proposals.map(({ title, startSec }) => ({ title, startSec })));
		setNotice(null);
		setError(null);
	};

	const save = async () => {
		if (busyRef.current) return;
		if (draft.length === 0) {
			setError(t("studioTools.chapters.emptySave"));
			return;
		}
		const validation = validateChapterDrafts(draft, duration);
		if (!validation.ok) {
			setError(validation.error);
			return;
		}
		const { chapters: _previous, ...rest } = document;
		const next: AxcutDocument = { ...rest, chapters: validation.chapters };
		busyRef.current = true;
		setBusy(true);
		setError(null);
		try {
			const ok = await onWrite(() => next);
			if (ok) toast.success(t("studioTools.chapters.saved"));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const clear = async () => {
		if (busyRef.current) return;
		if (stored.length === 0 && draft.length === 0) return;
		const { chapters: _previous, ...rest } = document;
		busyRef.current = true;
		setBusy(true);
		setError(null);
		try {
			const ok = await onWrite(() => rest);
			if (ok) {
				setDraft([]);
				toast.success(t("studioTools.chapters.cleared"));
			}
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const seekTo = (startSec: number) => {
		if (!onSeek) return;
		const rawSec = projectPlaybackSecToRawTimeline(
			document.timeline.clips,
			document.timeline.trimRanges,
			startSec,
			readSpeedRegions(document),
		);
		onSeek(rawSec);
		onClose?.();
	};

	return (
		<>
			<p className={styles.intro}>{t("studioTools.chapters.intro")}</p>
			<p className={styles.muted}>
				{t("studioTools.chapters.duration", { duration: formatSec(duration) })}
			</p>
			{draft.length === 0 ? (
				<p className={styles.muted}>{t("studioTools.chapters.empty")}</p>
			) : null}
			{draft.length > 0 ? (
				<ol className={styles.chapterList}>
					{draft.map((chapter, index) => (
						<li key={index} className={styles.chapterRow}>
							<span className={styles.chapterIndex}>{index + 1}</span>
							<input
								className={styles.input}
								type="text"
								maxLength={CHAPTER_TITLE_MAX_CHARS}
								value={chapter.title}
								placeholder={t("studioTools.chapters.titlePlaceholder")}
								aria-label={`${t("studioTools.chapters.titlePlaceholder")} ${index + 1}`}
								onChange={(event) => updateChapter(index, { title: event.target.value })}
							/>
							<input
								className={`${styles.input} ${styles.numInput}`}
								type="number"
								min={0}
								step={0.1}
								value={Number.isFinite(chapter.startSec) ? chapter.startSec : 0}
								aria-label={`${t("studioTools.chapters.start")} ${index + 1}`}
								onChange={(event) => {
									const next = event.target.valueAsNumber;
									updateChapter(index, { startSec: Number.isFinite(next) ? next : 0 });
								}}
							/>
							<button
								type="button"
								className={styles.iconBtn}
								title={t("studioTools.chapters.seek")}
								aria-label={`${t("studioTools.chapters.seek")} ${index + 1}`}
								disabled={!onSeek}
								onClick={() => seekTo(chapter.startSec)}
							>
								<Clock size={14} />
							</button>
							<button
								type="button"
								className={styles.iconBtn}
								title={t("studioTools.chapters.remove")}
								aria-label={`${t("studioTools.chapters.remove")} ${index + 1}`}
								onClick={() => removeChapter(index)}
							>
								<Trash2 size={14} />
							</button>
						</li>
					))}
				</ol>
			) : null}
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
			<div className={styles.chapterProgressRow}>
				<label className={styles.muted} htmlFor="chapter-progress-position">
					{t("studioTools.chapters.progressBar")}
				</label>
				<select
					id="chapter-progress-position"
					className={styles.input}
					value={progressPosition}
					disabled={busy}
					onChange={(event) =>
						void setProgressPosition(event.target.value as "off" | "top" | "bottom")
					}
				>
					<option value="off">{t("studioTools.chapters.progressOff")}</option>
					<option value="top">{t("studioTools.chapters.progressTop")}</option>
					<option value="bottom">{t("studioTools.chapters.progressBottom")}</option>
				</select>
			</div>
			<div className={styles.actions}>
				<div className={styles.actionGroup}>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={generate}
					>
						{t("studioTools.chapters.auto")}
					</button>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={addChapter}
					>
						<Plus size={14} />
						{t("studioTools.chapters.add")}
					</button>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						disabled={busy || (stored.length === 0 && draft.length === 0)}
						onClick={() => void clear()}
					>
						{t("studioTools.chapters.clear")}
					</button>
				</div>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || draft.length === 0}
					onClick={() => void save()}
				>
					{busy ? t("studioTools.chapters.saving") : t("studioTools.chapters.save")}
				</button>
			</div>
		</>
	);
}
