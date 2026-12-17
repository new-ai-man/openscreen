import { Loader2 } from "lucide-react";
import { BsPauseCircle, BsPlayCircle } from "react-icons/bs";
import { FaFolderOpen } from "react-icons/fa6";
import { FiMinus, FiX } from "react-icons/fi";
import { MdCancel, MdRestartAlt, MdVideoFile } from "react-icons/md";
import { RxDragHandleDots2 } from "react-icons/rx";

export const ICON_SIZE = 20;

const ICON_CONFIG = {
	drag: { icon: RxDragHandleDots2, size: ICON_SIZE },
	pause: { icon: BsPauseCircle, size: ICON_SIZE },
	resume: { icon: BsPlayCircle, size: ICON_SIZE },
	restart: { icon: MdRestartAlt, size: ICON_SIZE },
	cancel: { icon: MdCancel, size: ICON_SIZE },
	videoFile: { icon: MdVideoFile, size: ICON_SIZE },
	folder: { icon: FaFolderOpen, size: ICON_SIZE },
	minimize: { icon: FiMinus, size: ICON_SIZE },
	close: { icon: FiX, size: ICON_SIZE },
	spinner: { icon: Loader2, size: ICON_SIZE },
} as const;

export type IconName = keyof typeof ICON_CONFIG;

/** Renders the configured icon for a HUD control. */
export function getIcon(name: IconName, className?: string) {
	const { icon: Icon, size } = ICON_CONFIG[name];
	return <Icon size={size} className={className} />;
}

// Custom glyphs matching the Claude Design "OpenScreen Recording Widget"
// spec exactly (source/audio/mic/camera/cursor/record) — these are the
// controls most visible in the collapsed toolbar, so the design's own paths
// are used verbatim rather than the closest lucide/react-icons stand-in.
const HUD_SVG_PROPS = {
	width: ICON_SIZE,
	height: ICON_SIZE,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	strokeWidth: 2.25,
	strokeLinecap: "round",
	strokeLinejoin: "round",
} as const;

export function OrientationIcon({
	vertical,
	className,
}: {
	vertical: boolean;
	className?: string;
}) {
	return (
		<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
			{vertical ? (
				<>
					<rect x="3" y="7" width="18" height="10" rx="3" />
					<path d="M12 7v10" />
				</>
			) : (
				<>
					<rect x="7" y="3" width="10" height="18" rx="3" />
					<path d="M7 12h10" />
				</>
			)}
		</svg>
	);
}

export function SourceIcon({ className }: { className?: string }) {
	return (
		<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
			<rect x="2.5" y="4.5" width="19" height="13" rx="2.2" />
			<path d="M8.5 21h7M12 17.5v3.3" />
		</svg>
	);
}

/**
 * Maps a 0..100 meter reading (from `useAudioLevelMeter` or the system-audio helper) to a
 * visual energy 0..1. Gated at the bottom so room hiss stays still, then curved so ordinary
 * speech reaches the top of the range — the icon has to read at a glance in a 28px tile.
 */
export function getHudAudioEnergy(level: number): number {
	if (!Number.isFinite(level) || level <= 3) {
		return 0;
	}
	const normalized = Math.min(1, Math.max(0, (level - 3) / 42));
	return Math.min(1, normalized ** 0.62);
}

export function VolumeIcon({
	muted,
	level = 0,
	className,
}: {
	muted: boolean;
	/** Live system-audio level 0..100; drives the equalizer bars while audio is on. */
	level?: number;
	className?: string;
}) {
	if (muted) {
		return (
			<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
				<path
					d="M10.2 5.6 5.6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.6l4.6 3.4a.6.6 0 0 0 1-.48V6.08a.6.6 0 0 0-1-.48Z"
					fill="currentColor"
					stroke="none"
				/>
				<path d="M15.2 9.3 19.4 14.7M19.4 9.3l-4.2 5.4" />
			</svg>
		);
	}

	const energy = getHudAudioEnergy(level);
	const bars = [
		{ x: 13.4, maxHeight: 9, rest: 0.3, curve: 0.9 },
		{ x: 16.7, maxHeight: 15, rest: 0.46, curve: 1 },
		{ x: 20, maxHeight: 11, rest: 0.26, curve: 1.15 },
	];
	const barOpacity = 0.45 + energy * 0.55;

	return (
		<svg
			{...HUD_SVG_PROPS}
			className={className}
			aria-hidden="true"
			style={{ overflow: "visible" }}
		>
			<path
				d="M10.2 5.6 5.6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.6l4.6 3.4a.6.6 0 0 0 1-.48V6.08a.6.6 0 0 0-1-.48Z"
				fill="currentColor"
				stroke="none"
			/>
			<g fill="currentColor" stroke="none" opacity={barOpacity}>
				{bars.map((bar) => {
					const scale = bar.rest + (1 - bar.rest) * Math.min(1, energy * bar.curve);
					return (
						<rect
							key={bar.x}
							x={bar.x}
							y={12 - bar.maxHeight / 2}
							width="2.2"
							height={bar.maxHeight}
							rx="1.1"
							style={{
								transform: `scaleY(${scale})`,
								transformBox: "fill-box",
								transformOrigin: "center",
								transition: "transform 110ms linear",
							}}
						/>
					);
				})}
			</g>
		</svg>
	);
}

export function MicIcon({
	muted,
	level = 0,
	className,
}: {
	muted: boolean;
	/** Live input level 0..100; drives the capsule fill and sound waves while the mic is on. */
	level?: number;
	className?: string;
}) {
	if (muted) {
		return (
			<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
				<rect x="9" y="3" width="6" height="11" rx="3" />
				<path d="M18.5 11a6.5 6.5 0 0 1-13 0" />
				<path d="M12 17.5v3" />
				<path d="M4 4l16 16" />
			</svg>
		);
	}

	const energy = getHudAudioEnergy(level);
	const fillScale = 0.12 + energy * 0.88;
	const bodyScale = 1 + energy * 0.14;
	const waveOpacity = 0.14 + energy * 0.86;
	const waveScale = 1 + energy * 0.32;

	return (
		<svg
			width={ICON_SIZE}
			height={ICON_SIZE}
			viewBox="0 0 24 24"
			className={className}
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.1"
			strokeLinecap="round"
			strokeLinejoin="round"
			style={{ overflow: "visible" }}
		>
			<g transform={`translate(12 11) scale(${bodyScale}) translate(-12 -11)`}>
				{/* Level meter filling the microphone capsule from the bottom up. */}
				<rect
					x="10.15"
					y="4.15"
					width="3.7"
					height="8.7"
					rx="1.85"
					fill="currentColor"
					stroke="none"
					transform={`translate(12 12.85) scale(1 ${fillScale}) translate(-12 -12.85)`}
				/>
				<rect x="9" y="3" width="6" height="11" rx="3" />
				<path d="M18 11a6 6 0 0 1-12 0" />
				<path d="M12 17v3.4" />
				<path d="M8.4 20.4h7.2" strokeWidth="1.8" />
			</g>
			<g
				opacity={waveOpacity}
				strokeWidth={1.35 + energy * 0.65}
				transform={`translate(12 10.5) scale(${waveScale}) translate(-12 -10.5)`}
			>
				<path d="M5.3 8.2a6.6 6.6 0 0 0 0 6.4" />
				<path d="M18.7 8.2a6.6 6.6 0 0 1 0 6.4" />
				<path d="M2.3 6.2a9.8 9.8 0 0 0 0 10.4" strokeWidth="1.1" opacity="0.7" />
				<path d="M21.7 6.2a9.8 9.8 0 0 1 0 10.4" strokeWidth="1.1" opacity="0.7" />
			</g>
		</svg>
	);
}

export function CameraIcon({ off, className }: { off: boolean; className?: string }) {
	return (
		<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
			<rect x="3" y="6.5" width="13" height="11" rx="2.4" />
			<path d="M16 10.3 21 7v10l-5-3.3" />
			{off ? <path d="M4 4l16 16" /> : null}
		</svg>
	);
}

/** `off` slashes the arrow, like the mic and camera, so the state is not carried by colour alone. */
export function CursorIcon({ off = false, className }: { off?: boolean; className?: string }) {
	return (
		<svg
			width={ICON_SIZE}
			height={ICON_SIZE}
			viewBox="0 0 24 24"
			fill="currentColor"
			stroke="none"
			className={className}
			aria-hidden="true"
		>
			<path d="M6.7 3.3 6.7 18.3 10.3 14.8 12.7 20.7 15.1 19.7 12.7 13.8 17.3 13.8Z" />
			{off ? (
				<path
					d="M4 4l16 16"
					fill="none"
					stroke="currentColor"
					strokeWidth={2.25}
					strokeLinecap="round"
				/>
			) : null}
		</svg>
	);
}

export function RecordGlyph({ recording, className }: { recording: boolean; className?: string }) {
	return (
		<svg
			width={ICON_SIZE}
			height={ICON_SIZE}
			viewBox="0 0 24 24"
			className={className}
			aria-hidden="true"
		>
			{recording ? (
				<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" />
			) : (
				<circle cx="12" cy="12" r="7.5" fill="currentColor" />
			)}
		</svg>
	);
}

export function OpenInEditorIcon({ className }: { className?: string }) {
	return (
		<svg {...HUD_SVG_PROPS} className={className} aria-hidden="true">
			<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z" />
			<path d="m6.2 5.3 3.1 5.4" />
			<path d="m12.4 3.4 3.1 5.4" />
			<path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
		</svg>
	);
}
