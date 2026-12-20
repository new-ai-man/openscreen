// Selected-clip inspector: the clip's range plus the actions that manage it.
// Double-clicking a clip on the timeline opens the full EditClipModal; a single
// click lands here so the clip is visible and actionable without leaving the timeline.

import { Copy, Pencil, Scissors, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutClip } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
import shell from "../../NewEditorShell.module.css";
import { PANE_BUTTON, paneHeader, paneRow } from "./primitives";

type TimelineApi = ReturnType<typeof useTimeline>;

const actionStyle = { width: "100%", justifyContent: "flex-start", gap: 8 } as const;

export function ClipPane({
	clips,
	tl,
	onEditClip,
	onClose,
}: {
	clips: AxcutClip[];
	tl: TimelineApi;
	onEditClip: (clip: AxcutClip) => void;
	onClose: () => void;
}) {
	const te = useScopedT("editor");
	const tt = useScopedT("timeline");
	const tc = useScopedT("common");
	const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
	const index = clips.findIndex((clip) => clip.id === tl.clipSelection);
	const clip = index >= 0 ? clips[index] : null;
	if (!clip) return null;
	const canSplit =
		currentTimeSec > clip.timelineStartSec + 1e-4 && currentTimeSec < clip.timelineEndSec - 1e-4;
	const header = paneHeader(
		<Pencil size={16} />,
		te("editClipDialog.title"),
		onClose,
		tc("actions.close"),
	);
	return (
		<>
			{header}
			<div
				style={{
					padding: 16,
					display: "flex",
					flexDirection: "column",
					gap: 14,
					overflowY: "auto",
				}}
			>
				<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
					{paneRow(
						te("editClipDialog.clipLabel", { index: index + 1 }),
						<span style={{ fontVariantNumeric: "tabular-nums", fontSize: 13 }}>
							{formatSeconds(clip.timelineStartSec)}–{formatSeconds(clip.timelineEndSec)}
						</span>,
					)}
				</div>
				<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
					<button
						type="button"
						className={`${PANE_BUTTON}`}
						style={actionStyle}
						onClick={() => onEditClip(clip)}
					>
						<Pencil size={14} />
						{tt("toolbar.editInOutPoints")}
					</button>
					<button
						type="button"
						className={`${PANE_BUTTON}`}
						style={actionStyle}
						disabled={!canSplit}
						onClick={() => {
							void tl.splitClipAtPlayhead(clip.id, currentTimeSec).then((split) => {
								if (!split) toast.error(tt("buttons.splitClipNoTarget"));
							});
						}}
					>
						<Scissors size={14} />
						{te("editClipDialog.splitAtPlayhead")}
					</button>
					<button
						type="button"
						className={`${PANE_BUTTON}`}
						style={actionStyle}
						onClick={() => void tl.duplicateClip(clip.id)}
					>
						<Copy size={14} />
						{te("editClipDialog.duplicate")}
					</button>
					<button
						type="button"
						className={`${PANE_BUTTON} ${shell.dangerBtn}`}
						style={actionStyle}
						onClick={() => void tl.removeClip(clip.id)}
					>
						<Trash2 size={14} />
						{te("editClipDialog.delete")}
					</button>
				</div>
			</div>
		</>
	);
}
