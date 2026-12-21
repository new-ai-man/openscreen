import type { ReactNode } from "react";
import { ChoiceRow, SliderCell } from "../../RightPanes";
import { paneStack } from "./primitives";

export interface PrivacyShapeOption<S extends string> {
	value: S;
	label: string;
}

interface PrivacyEffectControlsProps<S extends string> {
	shapeLabel: string;
	shape: S;
	shapeOptions: ReadonlyArray<PrivacyShapeOption<S>>;
	onShapeChange: (shape: S) => void;
	strengthLabel: string;
	/** 0..100 */
	strength: number;
	strengthDefault: number;
	onStrengthChange: (next: number) => void;
	onStrengthCommit: () => void;
	children?: ReactNode;
}

/**
 * Réglages communs au projecteur et au masque de confidentialité : forme + intensité.
 * Les effets diffèrent (halo / flou ou mosaïque), les gestes et leur lecture non.
 */
export function PrivacyEffectControls<S extends string>({
	shapeLabel,
	shape,
	shapeOptions,
	onShapeChange,
	strengthLabel,
	strength,
	strengthDefault,
	onStrengthChange,
	onStrengthCommit,
	children,
}: PrivacyEffectControlsProps<S>) {
	return (
		<>
			{paneStack(
				shapeLabel,
				<ChoiceRow<S>
					label={shapeLabel}
					options={shapeOptions}
					value={shape}
					onChange={onShapeChange}
				/>,
			)}
			<SliderCell
				label={strengthLabel}
				value={strength}
				min={0}
				max={100}
				suffix="%"
				defaultValue={strengthDefault}
				onChange={onStrengthChange}
				onCommit={onStrengthCommit}
			/>
			{children}
		</>
	);
}
