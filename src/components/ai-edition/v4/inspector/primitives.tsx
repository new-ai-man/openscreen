// Shared inspector row/header primitives and panel wrapping.

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import shell from "../../NewEditorShell.module.css";
import styles from "../EditorShellV4.module.css";

export const PANE_BUTTON = `${shell.btn} ${shell.btnSecondary}`;

export function paneHeader(
	icon: ReactNode,
	title: string,
	onClose: () => void,
	closeLabel: string,
) {
	return (
		<header
			style={{
				display: "flex",
				alignItems: "center",
				gap: 8,
				padding: "14px 16px 12px",
				borderBottom: "1px solid var(--border-soft)",
				// Le corps défile sous l'en-tête : sans ça, l'en-tête se comprime avec lui.
				flexShrink: 0,
			}}
		>
			<span style={{ display: "grid", placeItems: "center", color: "var(--muted)" }}>{icon}</span>
			<h2
				style={{
					margin: 0,
					flex: 1,
					fontSize: 14,
					fontWeight: 600,
					color: "var(--fg-emphasis)",
					letterSpacing: "-0.01em",
				}}
			>
				{title}
			</h2>
			<Tooltip content={closeLabel}>
				<button
					type="button"
					className={styles.iconBtn}
					aria-label={closeLabel}
					onClick={onClose}
					style={{ width: 30, height: 30 }}
				>
					<X size={16} />
				</button>
			</Tooltip>
		</header>
	);
}

export function paneRow(label: string, control: ReactNode) {
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: 10,
			}}
		>
			<span style={{ fontSize: 13, color: "var(--fg-2)", fontWeight: 500 }}>{label}</span>
			{control}
		</div>
	);
}

/** Un libellé au-dessus de son contrôle, pour ceux qui prennent toute la largeur du panneau
 *  (une `ChoiceRow`) : à côté d'un libellé, ils n'auraient plus la place de montrer leurs choix.
 *  `value` nomme le choix courant quand les boutons ne font que le dessiner. */
export function paneStack(label: string, control: ReactNode, value?: string) {
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
			<span style={{ fontSize: 13, color: "var(--fg-2)", fontWeight: 500 }}>
				{label}
				{value ? <span className={shell.sectionLabelValue}>{value}</span> : null}
			</span>
			{control}
		</div>
	);
}

export function wrap(collapse: ReactNode, body: ReactNode) {
	return (
		<div style={{ position: "relative", display: "flex", flexDirection: "column", minHeight: 0 }}>
			{collapse}
			{body}
		</div>
	);
}
