// Captions are painted by the native compositor, not by a DOM layer, so the
// preview needs an invisible-but-clickable copy of the live text to make a
// caption selectable. The box comes from `captionBoxRect`, the same geometry
// the compositor measures, and the transparent button matches the rendered
// text's font, wrapping and anchor so the hit target sits where the words are.

import type { CSSProperties } from "react";
import { type CaptionCue, type CaptionSettings, captionBoxRect } from "@/lib/ai-edition/captions";

export interface CaptionHitLayerProps {
	cues: CaptionCue[];
	settings: CaptionSettings;
	/** Output frame aspect (width / height), same value the caption layout uses. */
	aspectValue: number;
	currentTimeSec: number;
	frameHeight: number;
	selectedCueId?: string | null;
	onSelectCue?: (id: string) => void;
}

export function CaptionHitLayer({
	cues,
	settings,
	aspectValue,
	currentTimeSec,
	frameHeight,
	selectedCueId,
	onSelectCue,
}: CaptionHitLayerProps) {
	if (!onSelectCue || cues.length === 0 || frameHeight <= 0 || !Number.isFinite(aspectValue)) {
		return null;
	}
	if (aspectValue <= 0) return null;
	const timeMs = Math.round(currentTimeSec * 1000);
	const active = cues
		.filter((cue) => timeMs >= cue.startMs && timeMs < cue.endMs)
		.sort((a, b) => a.startMs - b.startMs);
	if (active.length === 0) return null;

	const rect = captionBoxRect(settings, aspectValue);
	const fontSize = (settings.fontSize * frameHeight) / 1080;
	const alignItems =
		settings.anchorH === "center"
			? "center"
			: settings.anchorH === "right"
				? "flex-end"
				: "flex-start";

	return (
		<div
			className="absolute inset-0"
			style={{ pointerEvents: "none", zIndex: 1 }}
			data-testid="caption-hit-layer"
		>
			{active.map((cue) => {
				const selected = cue.id === selectedCueId;
				const boxStyle: CSSProperties = {
					position: "absolute",
					left: `${rect.x}%`,
					top: `${rect.y}%`,
					width: `${rect.width}%`,
					height: `${rect.height}%`,
					display: "flex",
					flexDirection: "column",
					justifyContent: rect.verticalAlign === "bottom" ? "flex-end" : "flex-start",
					alignItems,
					pointerEvents: "none",
				};
				const textStyle: CSSProperties = {
					pointerEvents: "auto",
					display: "inline-block",
					maxWidth: "100%",
					margin: 0,
					padding: 0,
					border: 0,
					borderRadius: 4,
					background: "transparent",
					color: "transparent",
					fontFamily: settings.fontFamily,
					fontSize: `${fontSize}px`,
					fontWeight: settings.fontWeight,
					fontStyle: "normal",
					lineHeight: 1.5,
					textAlign: settings.anchorH,
					whiteSpace: "pre-wrap",
					overflowWrap: "break-word",
					cursor: "pointer",
					userSelect: "none",
					outline: selected ? "2px solid var(--accent)" : "none",
					outlineOffset: 4,
				};
				return (
					<div key={cue.id} style={boxStyle}>
						<button
							type="button"
							aria-pressed={selected}
							data-testid={`caption-hit-${cue.id}`}
							data-caption-id={cue.id}
							style={textStyle}
							onPointerDown={(event) => event.stopPropagation()}
							onClick={(event) => {
								event.stopPropagation();
								onSelectCue(cue.id);
							}}
						>
							{cue.text}
						</button>
					</div>
				);
			})}
		</div>
	);
}
