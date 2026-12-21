// Split out of RightPanes.tsx (third batch refactor).
import { HelpCircle, RotateCcw, X } from "lucide-react";

import { type CSSProperties, type ReactNode, useRef, useState } from "react";

import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";

import { useScopedT } from "@/contexts/I18nContext";

import styles from "../NewEditorShell.module.css";

import { RecHelp } from "../v4/RecHelp";

export interface PaneProps {
	title: string;
	icon: ReactNode;
	// P3.3 — contextual help shown in a popover when the ? button is clicked.
	helpText: string;
	// A control that belongs to the pane as a whole rather than to any one of its
	// rows, sitting left of the Help button.
	actions?: ReactNode;
	onClose?: () => void;
	children: ReactNode;
}

export function Pane({ title, icon, helpText, actions, onClose, children }: PaneProps) {
	const ts = useScopedT("settings");
	const tc = useScopedT("common");
	const helpLabel = ts("panes.help");
	const [helpOpen, setHelpOpen] = useState(false);
	// Its own provider, like `Toggle`: a pane renders without the app's root one in the tests,
	// and every icon-only control inside it has a tooltip.
	return (
		<TooltipProvider>
			<div className={`${styles.pane} ${styles.isActive}`}>
				<header
					className={styles.paneHead}
					style={{
						position: "relative",
						...(onClose ? { paddingRight: "var(--sp-4)" } : {}),
					}}
				>
					{icon ? (
						<span style={{ display: "inline-flex", alignItems: "center", color: "var(--muted)" }}>
							{icon}
						</span>
					) : null}
					<h2>{title}</h2>
					<span
						style={{ marginLeft: "auto", display: "inline-flex", gap: 4, alignItems: "center" }}
					>
						{actions}
						<Tooltip content={helpLabel}>
							<button
								type="button"
								className={styles.iconBtn}
								aria-label={helpLabel}
								aria-expanded={helpOpen}
								onClick={() => setHelpOpen((v) => !v)}
							>
								<HelpCircle size={16} />
							</button>
						</Tooltip>
						{onClose ? (
							<Tooltip content={tc("actions.close")}>
								<button
									type="button"
									className={styles.iconBtn}
									aria-label={tc("actions.close")}
									onClick={onClose}
								>
									<X size={16} />
								</button>
							</Tooltip>
						) : null}
					</span>
					{helpOpen ? (
						<div
							role="note"
							style={{
								position: "absolute",
								top: "calc(100% + 4px)",
								right: 8,
								zIndex: 60,
								maxWidth: 240,
								padding: "10px 12px",
								background: "var(--surface)",
								border: "1px solid var(--border)",
								borderRadius: "var(--r-md)",
								boxShadow: "var(--elev-pop)",
								color: "var(--fg-2)",
								font: "400 12px/1.5 var(--font-body)",
							}}
							onClick={() => setHelpOpen(false)}
						>
							{helpText}
						</div>
					) : null}
				</header>
				<div className={styles.paneBody}>{children}</div>
			</div>
		</TooltipProvider>
	);
}

// ─── Background (section of the Effects pane) ──────────────────────

// keep the gradient palette small and curated — every block renders
// in the picker and gets serialized to legacyEditor on save.
// Spans the same hues as COLOR_PALETTE below rather than leaning on the
// brand mint for half the grid — a wall of green reads as "we only
// have one color" rather than "pick a gradient."

// ─── Timeline (trim waveform) ──────────────────────────────────────

// ─── primitives ───────────────────────────────────────────────────

/** La pilule on/off des panneaux — exportée pour que l'inspecteur V4 l'emploie au lieu d'une
 *  case à cocher système, qui jurait avec tout le reste. */
export function Toggle({
	checked,
	disabled,
	ariaLabel,
	tooltip,
	onChange,
}: {
	checked: boolean;
	disabled?: boolean;
	/** The switch renders no text of its own, so a screen reader has nothing to announce
	 *  unless a caller names it. Optional only because the existing call sites predate it. */
	ariaLabel?: string;
	/** What the switch does, for a label that is jargon ("Click impact"). The trigger is the
	 *  switch itself, so a keyboard user reaches it too. A label that is clear gets none. */
	tooltip?: string;
	onChange: (next: boolean) => void;
}) {
	const button = (
		<button
			type="button"
			className={`${styles.toggle} ${checked ? styles.isOn : ""}`}
			aria-pressed={checked}
			aria-label={ariaLabel}
			disabled={disabled}
			onClick={() => onChange(!checked)}
		/>
	);
	// Its own provider, like the timeline toolbar: a pane renders without the app's root one in
	// the tests, and a Radix tooltip throws without any.
	return tooltip ? (
		<TooltipProvider>
			<Tooltip content={tooltip}>{button}</Tooltip>
		</TooltipProvider>
	) : (
		button
	);
}

/** Un choix parmi quelques valeurs fixes, en une rangée de boutons : tout est visible et un clic
 *  suffit, là où un `<select>` demandait d'ouvrir puis de choisir (même motif que le niveau de
 *  zoom, #694). Des boutons `aria-pressed` dans un `role="group"` nommé, comme
 *  `TranscriptLaneSwitch`, donc chaque choix reste un arrêt de tabulation. Les flèches passent
 *  d'un choix au voisin depuis le bouton qui a le focus. Ni elles ni Espace/Entrée ne remontent
 *  jusqu'aux raccourcis de l'éditeur, qui écoutent sur `window` : Espace y lance la lecture (et
 *  son `preventDefault` tuait l'activation du bouton), les flèches y déplacent la tête. */
export function ChoiceRow<T extends string | number>({
	label,
	options,
	value,
	onChange,
	disabled,
	columns,
	tiles,
	display,
	describedBy,
}: {
	label: string;
	/** `null` leaves a hole in the grid: the middle of the camera's position grid. An option
	 *  can be `disabled` on its own: a disabled button takes no focus and opens no tooltip, so
	 *  the reason must be visible text the row points at (`describedBy`).
	 *  `title` is a tooltip that adds to the label (a clip count). An icon-only option gets its
	 *  label as its tooltip; one whose label is visible gets none. `null` is for an icon that
	 *  already spells the label, a font drawn in its own face. */
	options: ReadonlyArray<{
		value: T;
		label: string;
		icon?: ReactNode;
		disabled?: boolean;
		title?: string | null;
	} | null>;
	value: T;
	onChange: (next: T) => void;
	disabled?: boolean;
	/** Colonnes de la grille ; par défaut, toutes les options sur une rangée. */
	columns?: number;
	/** Des vignettes plus hautes, pour des icônes qui dessinent le choix. */
	tiles?: boolean;
	/** Ce que montre un bouton. Par défaut l'icône s'il y en a une, et alors `label` lui sert de
	 *  nom ; sinon le texte. */
	display?: "text" | "icon" | "both";
	/** Id of the visible text that explains the row, typically why some options are disabled. */
	describedBy?: string;
}) {
	const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);
	const mode = display ?? (options.some((o) => o?.icon) ? "icon" : "text");
	// Its own provider, like `Toggle`: the row is also drawn outside a pane (the selection
	// panes, the dialogs), and a Radix tooltip throws without any.
	return (
		<TooltipProvider>
			<div
				role="group"
				aria-label={label}
				aria-describedby={describedBy}
				className={`${styles.choiceRow} ${tiles ? styles.choiceRowTiles : ""}`}
				style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.nativeEvent.stopPropagation();
						return;
					}
					const step =
						e.key === "ArrowRight" || e.key === "ArrowDown"
							? 1
							: e.key === "ArrowLeft" || e.key === "ArrowUp"
								? -1
								: 0;
					if (step === 0) return;
					e.preventDefault();
					e.nativeEvent.stopPropagation();
					const focused = buttonsRef.current.findIndex((b) => b === document.activeElement);
					const from = focused >= 0 ? focused : options.findIndex((o) => o?.value === value);
					// Holes and disabled options are stepped over, not landed on.
					let to = from + step;
					while (to >= 0 && to < options.length && (options[to] ?? { disabled: true }).disabled) {
						to += step;
					}
					const next = options[to];
					if (!next) return;
					buttonsRef.current[to]?.focus();
					if (next.value !== value) onChange(next.value);
				}}
			>
				{options.map((option, i) => {
					if (option === null) return <span key={`hole-${i}`} aria-hidden="true" />;
					const pressed = option.value === value;
					// A tooltip only where it tells something the button does not: the name of an
					// icon-only option, or the text a caller passes. A visible label is never repeated
					// (technical-documentation/engineering/tooltips.md, rule 3).
					const tip = option.title === undefined && mode === "icon" ? option.label : option.title;
					const button = (
						<button
							key={String(option.value)}
							ref={(el) => {
								buttonsRef.current[i] = el;
							}}
							type="button"
							className={`${styles.choiceBtn} ${pressed ? styles.isActive : ""}`}
							aria-pressed={pressed}
							aria-label={mode === "icon" ? option.label : undefined}
							disabled={disabled || option.disabled}
							// Re-choisir la valeur en place n'est pas une modification : ni sauvegarde ni
							// entrée d'annulation.
							onClick={() => {
								if (!pressed) onChange(option.value);
							}}
						>
							{mode === "text" ? option.label : null}
							{mode === "icon" ? option.icon : null}
							{mode === "both" ? (
								<>
									{option.icon}
									<span className={styles.choiceBtnLabel}>{option.label}</span>
								</>
							) : null}
						</button>
					);
					return tip ? (
						<Tooltip key={String(option.value)} content={tip}>
							{button}
						</Tooltip>
					) : (
						button
					);
				})}
			</div>
		</TooltipProvider>
	);
}

/**
 * The named levels that replace a slider for a value whose number means nothing to a user.
 * Screen Studio's rule: a style is chosen by what it looks like, never by "30.0". Each list
 * holds the default (`DEFAULT_PROJECT_APPEARANCE`) and stays inside `SETTING_BOUNDS`.
 */
export const CLICK_BOUNCE_LEVELS = [
	{ value: 0, labelKey: "cursor.bounceNone" },
	{ value: 1, labelKey: "cursor.bounceLight" },
	{ value: 2, labelKey: "cursor.bounceStrong" },
] as const;
export const SHADOW_LEVELS = [
	{ value: 0, labelKey: "effects.shadowNone" },
	{ value: 0.3, labelKey: "effects.shadowLight" },
	{ value: 0.6, labelKey: "effects.shadowMedium" },
	{ value: 0.9, labelKey: "effects.shadowStrong" },
] as const;

/** A labelled row of named levels. A stored value between two levels (an older project, a
 *  preset) presses no button, the way a speed outside the row does. */
export function namedLevelRow(
	label: string,
	options: ReadonlyArray<{ value: number; label: string }>,
	value: number,
	disabled: boolean,
	onChange: (next: number) => void,
) {
	return (
		<div className={`${styles.field} ${styles.fieldStack}`}>
			<span className={styles.fieldLabel}>{label}</span>
			<ChoiceRow<number>
				label={label}
				options={options}
				value={value}
				disabled={disabled}
				onChange={onChange}
			/>
		</div>
	);
}

/** Le slider commun des panneaux — exporté pour que l'inspecteur V4 s'en serve au lieu de
 *  restyler un `<input type="range">` isolé qui ne ressemblait à rien de l'app. Il porte aussi
 *  la bonne cadence : `onChange` en direct, `onCommit` à la fin du geste. */
export function SliderCell({
	label,
	value,
	min,
	max,
	step = 1,
	decimals = 0,
	suffix = "",
	disabled,
	onChange,
	onCommit,
	// A number with no unit ("30.0" for a cursor size) still says something a user can act on:
	// every slider gets its value unless a caller says the label already carries it.
	showValue = true,
	full = false,
	hint,
	defaultValue,
	helpKey,
	helpTitle,
}: {
	label: string;
	helpKey?: string;
	helpTitle?: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	decimals?: number;
	suffix?: string;
	disabled?: boolean;
	onChange: (next: number) => void;
	onCommit: () => void;
	/** À passer `false` quand le libellé porte déjà la valeur (certaines chaînes i18n
	 *  l'interpolent), sans quoi elle s'affiche deux fois. */
	showValue?: boolean;
	full?: boolean;
	/** Une phrase qui dit ce que la course du slider signifie quand ce n'est pas l'évidence
	 *  (Roundness sous un cadre) : l'infobulle du libellé et du slider. */
	hint?: string;
	/** The value a reset returns to, in the slider's own units. With it, a slider moved off it
	 *  shows a reset button. Not a double-click on the track: its two mouse-ups would each
	 *  commit, leaving intermediate values in the undo history before the reset. */
	defaultValue?: number;
}) {
	const tc = useScopedT("common");
	const pct = Math.max(0, Math.min(100, max > min ? ((value - min) / (max - min)) * 100 : 0));
	// Within a thousandth of a step: a stored value comes back through a unit conversion.
	const modified = defaultValue !== undefined && Math.abs(value - defaultValue) > step / 1000;
	const reset = () => {
		if (!modified || disabled || defaultValue === undefined) return;
		onChange(defaultValue);
		onCommit();
	};
	return (
		<div className={`${styles.sliderCell}${full ? ` ${styles.full}` : ""}`}>
			<div className={styles.head}>
				<span
					className={styles.label}
					title={hint}
					style={helpKey ? { display: "inline-flex", alignItems: "center", gap: 6 } : undefined}
				>
					<span>{label}</span>
					{helpKey ? <RecHelp title={helpTitle ?? label} helpKey={helpKey} /> : null}
				</span>
				{showValue ? (
					<span className={styles.val}>
						{value.toFixed(decimals)}
						{suffix}
					</span>
				) : null}
				{/* Only once the value has moved: at the default there is nothing to go back to. */}
				{/* Its own provider, like `Toggle`: the slider is also drawn outside a pane. */}
				{modified ? (
					<TooltipProvider>
						<Tooltip content={tc("actions.resetToDefault")}>
							<button
								type="button"
								className={styles.sliderReset}
								aria-label={`${tc("actions.resetToDefault")}: ${label}`}
								disabled={disabled}
								onClick={reset}
							>
								<RotateCcw size={12} aria-hidden="true" />
							</button>
						</Tooltip>
					</TooltipProvider>
				) : null}
			</div>
			{/* The visible label is a <span>, not a <label htmlFor>, so without this the
			    input has no accessible name at all — a screen reader announces "slider",
			    and a test cannot tell two of them apart. That was survivable while a pane
			    held one slider; the webcam framing row makes it four. */}
			<input
				aria-label={label}
				type="range"
				min={min}
				max={max}
				step={step}
				value={value}
				disabled={disabled}
				title={hint}
				style={{ "--slider-pct": `${pct}%` } as CSSProperties}
				onChange={(e) => onChange(Number(e.target.value))}
				// A mouse released off the slider needs nothing more: the browser captures a range
				// drag, so its mouseup still lands here. A touch the system cancels ends it too.
				onMouseUp={onCommit}
				onTouchEnd={onCommit}
				onTouchCancel={onCommit}
				onKeyUp={onCommit}
			/>
		</div>
	);
}

// legacy color wheel / hue track styling was a cosmetic placeholder —
// the active BackgroundColorTab uses real pickers (color input + hex text) so
// the static style helpers are no longer needed.
