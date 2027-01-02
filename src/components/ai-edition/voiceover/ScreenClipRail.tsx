import { useMemo, useRef, useState } from "react";
import { applyAgentDocumentIfCurrent } from "@/lib/ai-edition/store/agentDocumentApply";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { documentFingerprint, screenDiagnostics } from "@/lib/ai-edition/voiceover/context";
import {
	applyLayoutSegmentEdit,
	applyScreenClipEdit,
	type ScreenClipEdit,
} from "@/lib/ai-edition/voiceover/proposal";
import type { VoiceoverLayout } from "@/lib/ai-edition/voiceover/schema";
import { AppendRecordingButton } from "./AppendRecordingButton";
import styles from "./ScreenClipRail.module.css";

interface Props {
	onAppendRecording?: (path: string) => Promise<void>;
}

interface DragState {
	kind: "move" | "trim-start" | "trim-end";
	id: string;
	startX: number;
	startMs: number;
	endMs: number;
	pxPerMs: number;
}

function formatMs(ms: number): string {
	const total = Math.max(0, Math.round(ms / 100) / 10);
	return `${total.toFixed(1)}s`;
}

/**
 * Voiceover screen-supplement rail: shows screen clips laid over programme time,
 * marks uncovered gaps, and lets the user move, trim, speed-adjust, delete or
 * supplement one clip. Every edit goes through the same fingerprint-guarded path
 * as the CLI/MCP tools and lands as one undo step.
 */
export function ScreenClipRail({ onAppendRecording }: Props) {
	const document = useProjectStore((s) => s.document);
	const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [preview, setPreview] = useState<{ id: string; deltaMs: number } | null>(null);
	const railRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<DragState | null>(null);

	const clips = document?.screenClips ?? [];
	const programmeEndMs = useMemo(() => {
		if (!document) return 0;
		let max = 0;
		for (const clip of document.timeline.clips) max = Math.max(max, clip.timelineEndSec * 1000);
		for (const track of document.audioTracks ?? []) {
			if (track.kind === "voiceover") max = Math.max(max, track.endMs);
		}
		return max;
	}, [document]);
	const diagnostics = useMemo(
		() => screenDiagnostics(clips, programmeEndMs),
		[clips, programmeEndMs],
	);

	const isVoiceoverProject = document?.project.presentationMode === "voiceover";
	if (!document || (clips.length === 0 && !isVoiceoverProject)) return null;

	const apply = async (edit: ScreenClipEdit) => {
		setError(null);
		try {
			const current = useProjectStore.getState().document;
			if (!current) return;
			const next = applyScreenClipEdit(current, edit, documentFingerprint(current));
			await applyAgentDocumentIfCurrent(next);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};

	const applyLayout = async (layout: VoiceoverLayout | null) => {
		setError(null);
		try {
			const current = useProjectStore.getState().document;
			if (!current) return;
			const clip = clips.find((item) => item.id === selectedId);
			const programmeEndSec = Math.max(programmeEndMs / 1000, 0.1);
			const startSec = clip
				? clip.outputStartMs / 1000
				: Math.min(currentTimeSec, Math.max(0, programmeEndSec - 0.1));
			const endSec = clip ? clip.outputEndMs / 1000 : programmeEndSec;
			const next = applyLayoutSegmentEdit(
				current,
				{ startSec, endSec, layout },
				documentFingerprint(current),
			);
			await applyAgentDocumentIfCurrent(next);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	};
	const startDrag = (
		event: React.PointerEvent,
		kind: DragState["kind"],
		id: string,
		startMs: number,
		endMs: number,
	) => {
		event.preventDefault();
		event.stopPropagation();
		const width = railRef.current?.getBoundingClientRect().width ?? 1;
		dragRef.current = {
			kind,
			id,
			startX: event.clientX,
			startMs,
			endMs,
			pxPerMs: width / Math.max(programmeEndMs, 1000),
		};
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
	};

	const moveDrag = (event: React.PointerEvent) => {
		const drag = dragRef.current;
		if (!drag) return;
		const deltaMs = (event.clientX - drag.startX) / drag.pxPerMs;
		setPreview({ id: drag.id, deltaMs });
	};

	const endDrag = async (event: React.PointerEvent) => {
		const drag = dragRef.current;
		dragRef.current = null;
		setPreview(null);
		if (!drag) return;
		const deltaMs = Math.round((event.clientX - drag.startX) / drag.pxPerMs);
		if (Math.abs(deltaMs) < 10) return;
		if (drag.kind === "move") {
			await apply({ op: "move", id: drag.id, outputStartMs: Math.max(0, drag.startMs + deltaMs) });
		} else if (drag.kind === "trim-start") {
			await apply({
				op: "trim",
				id: drag.id,
				outputStartMs: Math.min(drag.endMs - 100, Math.max(0, drag.startMs + deltaMs)),
				outputEndMs: drag.endMs,
			});
		} else {
			await apply({
				op: "trim",
				id: drag.id,
				outputStartMs: drag.startMs,
				outputEndMs: Math.max(drag.startMs + 100, drag.endMs + deltaMs),
			});
		}
	};

	const selected = clips.find((clip) => clip.id === selectedId) ?? null;

	return (
		<section className={styles.rail} aria-label="录屏补画面轨">
			<div className={styles.layoutRow} role="group" aria-label="人像布局">
				<span>人像布局{selected ? "（选中片段）" : "（当前位置到结尾）"}</span>
				<button type="button" onClick={() => void applyLayout("picture-in-picture")}>
					小窗
				</button>
				<button type="button" onClick={() => void applyLayout("camera-only")}>
					全屏人像
				</button>
				<button type="button" onClick={() => void applyLayout("hidden")}>
					隐藏人像
				</button>
				<button type="button" onClick={() => void applyLayout(null)}>
					自动
				</button>
			</div>
			<header className={styles.header}>
				<span className={styles.title}>录屏画面</span>
				{onAppendRecording ? <AppendRecordingButton onAppend={onAppendRecording} /> : null}
				<span className={styles.summary}>
					覆盖 {formatMs(diagnostics.coveredMs)} / {formatMs(diagnostics.programmeEndMs)}
					{diagnostics.uncoveredMs > 0 ? ` · 空档 ${formatMs(diagnostics.uncoveredMs)}` : ""}
					{diagnostics.durationMismatchMs > 0
						? ` · 时长差 ${formatMs(diagnostics.durationMismatchMs)}`
						: ""}
				</span>
				{selected ? (
					<div className={styles.controls}>
						<button
							type="button"
							onClick={() =>
								void apply({
									op: "move",
									id: selected.id,
									outputStartMs: Math.max(0, selected.outputStartMs - 100),
								})
							}
							aria-label="左移 100 毫秒"
						>
							←
						</button>
						<button
							type="button"
							onClick={() =>
								void apply({
									op: "move",
									id: selected.id,
									outputStartMs: selected.outputStartMs + 100,
								})
							}
							aria-label="右移 100 毫秒"
						>
							→
						</button>
						<label>
							速度
							<select
								value={selected.speed}
								onChange={(event) =>
									void apply({ op: "speed", id: selected.id, speed: Number(event.target.value) })
								}
							>
								{[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => (
									<option key={speed} value={speed}>
										{speed}x
									</option>
								))}
							</select>
						</label>
						<button
							type="button"
							className={styles.remove}
							onClick={() => {
								setSelectedId(null);
								void apply({ op: "remove", id: selected.id });
							}}
						>
							删除
						</button>
					</div>
				) : null}
			</header>
			<div
				ref={railRef}
				className={styles.track}
				onPointerMove={moveDrag}
				onPointerUp={(event) => void endDrag(event)}
			>
				{diagnostics.gaps.map((gap) => (
					<div
						key={`${gap.startMs}-${gap.endMs}`}
						className={styles.gap}
						style={{
							left: `${(gap.startMs / programmeEndMs) * 100}%`,
							width: `${((gap.endMs - gap.startMs) / programmeEndMs) * 100}%`,
						}}
					/>
				))}
				{clips.map((clip) => {
					const delta =
						preview?.id === clip.id && dragRef.current?.kind === "move" ? preview.deltaMs : 0;
					const active = clip.id === selectedId;
					return (
						<div
							key={clip.id}
							role="button"
							tabIndex={0}
							aria-label={`录屏片段 ${clip.id}`}
							className={`${styles.clip} ${active ? styles.clipSelected : ""}`}
							style={{
								left: `${(clip.outputStartMs / programmeEndMs) * 100}%`,
								width: `${((clip.outputEndMs - clip.outputStartMs) / programmeEndMs) * 100}%`,
								transform: `translateX(${(delta / programmeEndMs) * 100}%)`,
							}}
							onClick={() => setSelectedId(clip.id)}
							onPointerDown={(event) =>
								startDrag(event, "move", clip.id, clip.outputStartMs, clip.outputEndMs)
							}
						>
							<span
								className={styles.handle}
								aria-label="裁剪起点"
								onPointerDown={(event) =>
									startDrag(event, "trim-start", clip.id, clip.outputStartMs, clip.outputEndMs)
								}
							/>
							<span className={styles.label}>{clip.reason || clip.id}</span>
							<span
								className={styles.handle}
								aria-label="裁剪终点"
								onPointerDown={(event) =>
									startDrag(event, "trim-end", clip.id, clip.outputStartMs, clip.outputEndMs)
								}
							/>
						</div>
					);
				})}
			</div>
			{error ? (
				<p className={styles.error} role="alert">
					{error}
				</p>
			) : null}
		</section>
	);
}
