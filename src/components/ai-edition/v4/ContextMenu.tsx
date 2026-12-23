import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { moveMenuFocus } from "@/lib/menuKeyboard";
import styles from "./ContextMenu.module.css";

export type ContextMenuItem =
	| {
			type?: "item";
			label: string;
			icon?: ReactNode;
			hint?: string;
			disabled?: boolean;
			danger?: boolean;
			onSelect: () => void;
	  }
	| { type: "separator" };

const VIEWPORT_MARGIN = 8;

export function ContextMenu({
	x,
	y,
	items,
	onClose,
	ariaLabel,
	testId,
	title,
	children,
	footer,
	className,
}: {
	x: number;
	y: number;
	items: ContextMenuItem[];
	onClose: () => void;
	ariaLabel?: string;
	testId?: string;
	title?: ReactNode;
	children?: ReactNode;
	footer?: ReactNode;
	className?: string;
}) {
	const menuRef = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState({ left: x, top: y });

	useLayoutEffect(() => {
		const menu = menuRef.current;
		if (!menu) return;
		const rect = menu.getBoundingClientRect();
		const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN);
		const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN);
		setPosition({
			left: Math.min(Math.max(VIEWPORT_MARGIN, x), maxLeft),
			top: Math.min(Math.max(VIEWPORT_MARGIN, y), maxTop),
		});
	}, [x, y]);

	useEffect(() => {
		const menu = menuRef.current;
		menu
			?.querySelector<HTMLElement>(
				'[data-menu-autofocus]:not(:disabled), textarea:not(:disabled), [role="menuitem"]:not(:disabled), button:not(:disabled), input:not(:disabled)',
			)
			?.focus({ preventScroll: true });
	}, []);

	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) onClose();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		const onScroll = (event: Event) => {
			if (!menuRef.current?.contains(event.target as Node)) onClose();
		};
		const onResize = () => onClose();
		document.addEventListener("pointerdown", onPointerDown, true);
		document.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("resize", onResize);
		window.addEventListener("scroll", onScroll, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown, true);
			document.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("resize", onResize);
			window.removeEventListener("scroll", onScroll, true);
		};
	}, [onClose]);

	if (typeof document === "undefined") return null;

	return createPortal(
		<div
			ref={menuRef}
			className={`${styles.menu}${className ? ` ${className}` : ""}`}
			style={{ left: position.left, top: position.top }}
			role="menu"
			aria-label={ariaLabel}
			data-testid={testId}
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={(event) => {
				if ((event.target as HTMLElement).getAttribute("role") !== "menuitem") return;
				moveMenuFocus(event);
			}}
		>
			{title ? (
				<div className={styles.title} data-context-menu-title="">
					{title}
				</div>
			) : null}
			{items.map((item, index) =>
				item.type === "separator" ? (
					<div key={`separator-${index}`} className={styles.separator} role="separator" />
				) : (
					<button
						key={item.label}
						type="button"
						role="menuitem"
						className={`${styles.item} ${item.danger ? styles.danger : ""}`}
						disabled={item.disabled}
						onClick={() => {
							onClose();
							item.onSelect();
						}}
					>
						{item.icon ? <span className={styles.icon}>{item.icon}</span> : null}
						<span className={styles.label}>{item.label}</span>
						{item.hint ? <span className={styles.hint}>{item.hint}</span> : null}
					</button>
				),
			)}
			{children ? <div className={styles.custom}>{children}</div> : null}
			{footer ? (
				<>
					<div className={styles.separator} role="separator" />
					<div className={styles.custom}>{footer}</div>
				</>
			) : null}
		</div>,
		document.body,
	);
}
