// Studio tools dialog (Oil Studio parity): desktop entry points for the four
// capabilities that first shipped as AI tools only —
//   1. Edit plan  — detect filler/repeat/pause candidates, pick cut/keep, apply.
//   2. Clean captions — cut fillers + text clean-up (split words, repeats,
//      find/replace rules, casing) in place.
//   3. Import subtitles — read an .srt / .vtt file as an asset's transcript.
//   4. Chapters — generate/edit chapter markers on the export clock.
//
// This file is only the dialog shell: tab chrome, open/close and dispatch.
// Each view lives in `studio/`, and every write goes through the shell's
// `onWrite` (serialized + undoable). The captions inspector renders the same
// views directly from `studio/`.

import { AudioLines, Captions, FileUp, ListTree, Scissors } from "lucide-react";
import { useEffect, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { ModalShell } from "./Modals";
import shellStyles from "./NewEditorShell.module.css";
import styles from "./StudioToolsDialog.module.css";
import { ChaptersPanel } from "./studio/ChaptersPanel";
import { CleanupPanel } from "./studio/CleanupPanel";
import { EditPlanPanel } from "./studio/EditPlanPanel";
import { NarrationPanel } from "./studio/NarrationPanel";
import { SubtitlesPanel } from "./studio/SubtitlesPanel";

export { ChaptersPanel } from "./studio/ChaptersPanel";
export { CleanupPanel } from "./studio/CleanupPanel";
export { EditPlanPanel } from "./studio/EditPlanPanel";
export { NarrationPanel } from "./studio/NarrationPanel";
export { SubtitlesPanel } from "./studio/SubtitlesPanel";

export const STUDIO_TOOLS_TABS = [
	"editPlan",
	"cleanup",
	"subtitles",
	"chapters",
	"narration",
] as const;
export type StudioToolsTab = (typeof STUDIO_TOOLS_TABS)[number];

export interface StudioToolsDialogProps {
	open: boolean;
	initialTab?: StudioToolsTab;
	onClose: () => void;
	document: AxcutDocument | null;
	/** Persist a document change through the shell's serialized write queue. */
	onWrite: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	/** Jump the playhead to RAW timeline seconds (chapters live on the export clock). */
	onSeek?: (rawSec: number) => void;
}

const TAB_ICONS: Record<StudioToolsTab, React.ReactNode> = {
	narration: <AudioLines size={14} />,
	editPlan: <Scissors size={13} />,
	cleanup: <Captions size={13} />,
	subtitles: <FileUp size={13} />,
	chapters: <ListTree size={13} />,
};

export function StudioToolsDialog({
	open,
	initialTab = "editPlan",
	onClose,
	document,
	onWrite,
	onSeek,
}: StudioToolsDialogProps) {
	const t = useScopedT("editor");
	const tc = useScopedT("common");
	const [tab, setTab] = useState<StudioToolsTab>(initialTab);
	useEffect(() => {
		if (open) setTab(initialTab);
	}, [open, initialTab]);

	return (
		<ModalShell
			open={open}
			onClose={onClose}
			title={t("studioTools.title")}
			subtitle={t("studioTools.subtitle")}
			wide
			footer={
				<div className={styles.foot}>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={onClose}
					>
						{tc("actions.close")}
					</button>
				</div>
			}
		>
			<div className={styles.root}>
				<div className={styles.tabs} role="tablist" aria-label={t("studioTools.tabsLabel")}>
					{STUDIO_TOOLS_TABS.map((id) => (
						<button
							key={id}
							type="button"
							role="tab"
							id={`studio-tools-tab-${id}`}
							aria-selected={tab === id}
							aria-controls={`studio-tools-panel-${id}`}
							className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
							onClick={() => setTab(id)}
						>
							{TAB_ICONS[id]}
							{t(`studioTools.tabs.${id}`)}
						</button>
					))}
				</div>
				<div
					role="tabpanel"
					id={`studio-tools-panel-${tab}`}
					aria-labelledby={`studio-tools-tab-${tab}`}
					className={styles.panel}
				>
					{document ? (
						tab === "editPlan" ? (
							<EditPlanPanel document={document} onWrite={onWrite} t={t} />
						) : tab === "cleanup" ? (
							<CleanupPanel document={document} onWrite={onWrite} t={t} />
						) : tab === "subtitles" ? (
							<SubtitlesPanel document={document} onWrite={onWrite} t={t} />
						) : tab === "chapters" ? (
							<ChaptersPanel
								document={document}
								onWrite={onWrite}
								onSeek={onSeek}
								onClose={onClose}
								t={t}
							/>
						) : (
							<NarrationPanel document={document} t={t} />
						)
					) : (
						<p className={styles.muted}>{t("studioTools.noDocument")}</p>
					)}
				</div>
			</div>
		</ModalShell>
	);
}
