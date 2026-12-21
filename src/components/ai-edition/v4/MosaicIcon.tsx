interface MosaicIconProps {
	size?: number;
	strokeWidth?: number;
}

/**
 * Checkerboard square for mosaic/censor regions. Lucide has no mosaic glyph, and sharing
 * `EyeOff` with spotlight made the two privacy pills indistinguishable on the timeline.
 */
export function MosaicIcon({ size = 16, strokeWidth = 2 }: MosaicIconProps) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<rect x="3" y="3" width="6" height="6" fill="currentColor" stroke="none" />
			<rect x="15" y="3" width="6" height="6" fill="currentColor" stroke="none" />
			<rect x="9" y="9" width="6" height="6" fill="currentColor" stroke="none" />
			<rect x="3" y="15" width="6" height="6" fill="currentColor" stroke="none" />
			<rect x="15" y="15" width="6" height="6" fill="currentColor" stroke="none" />
		</svg>
	);
}
