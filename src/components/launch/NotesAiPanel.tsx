import { Loader2, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { NotesAiStatus, NotesGenerateScriptResult } from "@/lib/notesAi";
import { cn } from "@/lib/utils";

type NotesAiPanelProps = {
	hasContent: boolean;
	onClose: () => void;
	onApply: (script: string, append: boolean) => void;
	onGenerate: (prompt: string) => Promise<NotesGenerateScriptResult>;
};

export function NotesAiPanel({ hasContent, onClose, onApply, onGenerate }: NotesAiPanelProps) {
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const [prompt, setPrompt] = useState("");
	const [append, setAppend] = useState(false);
	const [generating, setGenerating] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [status, setStatus] = useState<NotesAiStatus | null>(null);

	useEffect(() => {
		let cancelled = false;
		const api = window.electronAPI;

		if (!api?.notesAiStatus) {
			setStatus({ configured: false });
			return;
		}

		api
			.notesAiStatus()
			.then((next) => {
				if (!cancelled) setStatus(next);
			})
			.catch(() => {
				if (!cancelled) setStatus({ configured: false });
			});

		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !generating) {
				onClose();
			}
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [generating, onClose]);

	const configured = status?.configured ?? false;
	const canGenerate = configured && prompt.trim().length > 0 && !generating;

	const handleGenerate = async () => {
		if (!canGenerate) {
			return;
		}

		setGenerating(true);
		setError(null);
		try {
			const result = await onGenerate(prompt.trim());
			if (result.success && result.script) {
				onApply(result.script, append);
				onClose();
			} else {
				setError(
					t("tooltips.notesToolbar.aiError", {
						error: result.error ?? "",
					}),
				);
			}
		} catch (caught) {
			setError(
				t("tooltips.notesToolbar.aiError", {
					error: caught instanceof Error ? caught.message : String(caught),
				}),
			);
		} finally {
			setGenerating(false);
		}
	};

	return (
		<div
			data-testid="notes-ai-panel"
			className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[rgb(var(--noir-black-rgb)/0.65)] p-3 backdrop-blur-sm"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !generating) {
					onClose();
				}
			}}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={t("tooltips.notesToolbar.aiTitle")}
				className="flex w-full max-w-[22rem] flex-col gap-3 rounded-[4px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[var(--noir-black)] p-4 text-[var(--noir-smoke)] shadow-[0_24px_70px_rgba(0,0,0,0.65)]"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Sparkles size={16} className="text-[var(--noir-brass)]" />
						<h2 className="text-sm font-semibold">{t("tooltips.notesToolbar.aiTitle")}</h2>
					</div>
					<button
						type="button"
						aria-label={tCommon("actions.close")}
						disabled={generating}
						onClick={onClose}
						className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border-0 bg-transparent text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] disabled:opacity-40"
					>
						<X size={15} />
					</button>
				</div>

				{status === null ? (
					<div className="flex items-center gap-2 text-xs text-[var(--noir-mute)]">
						<Loader2 size={14} className="animate-spin" />
						<span>{t("tooltips.notesToolbar.aiChecking")}</span>
					</div>
				) : configured ? (
					<div className="text-xs text-[var(--noir-dim)]">
						{t("tooltips.notesToolbar.aiModel", {
							model:
								status.providerLabel && status.model
									? `${status.providerLabel} · ${status.model}`
									: (status.model ?? ""),
						})}
					</div>
				) : (
					<div className="rounded-[2px] border border-[rgb(var(--noir-brass-rgb)/0.3)] bg-[rgb(var(--noir-brass-rgb)/0.1)] px-2.5 py-2 text-xs leading-relaxed text-[var(--noir-brass-pale)]">
						{t("tooltips.notesToolbar.aiNotConfigured")}
					</div>
				)}

				<div className="flex flex-col gap-1.5">
					<label className="text-xs text-[var(--noir-silver)]" htmlFor="notes-ai-prompt">
						{t("tooltips.notesToolbar.aiPromptLabel")}
					</label>
					<textarea
						id="notes-ai-prompt"
						value={prompt}
						onChange={(event) => setPrompt(event.target.value)}
						placeholder={t("tooltips.notesToolbar.aiPromptPlaceholder")}
						disabled={generating}
						rows={3}
						className="w-full resize-none rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.5)] px-2.5 py-2 text-sm text-[var(--noir-smoke)] placeholder:text-[var(--noir-faint)] focus:border-[var(--noir-brass)] focus:outline-none"
					/>
				</div>

				{hasContent && (
					<div
						role="group"
						aria-label={t("tooltips.notesToolbar.aiInsertMode")}
						className="flex items-center gap-1 rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.1)] bg-[rgb(var(--noir-smoke-rgb)/0.05)] p-0.5"
					>
						<button
							type="button"
							aria-pressed={!append}
							onClick={() => setAppend(false)}
							disabled={generating}
							className={cn(
								"flex-1 rounded-[2px] border-0 bg-transparent px-2 py-1 text-xs font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)]",
								!append &&
									"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
							)}
						>
							{t("tooltips.notesToolbar.aiReplace")}
						</button>
						<button
							type="button"
							aria-pressed={append}
							onClick={() => setAppend(true)}
							disabled={generating}
							className={cn(
								"flex-1 rounded-[2px] border-0 bg-transparent px-2 py-1 text-xs font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)]",
								append &&
									"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
							)}
						>
							{t("tooltips.notesToolbar.aiAppend")}
						</button>
					</div>
				)}

				{error && (
					<div
						role="alert"
						className="rounded-[2px] border border-[rgb(var(--noir-crimson-rgb)/0.35)] bg-[rgb(var(--noir-crimson-rgb)/0.12)] px-2.5 py-2 text-xs leading-relaxed text-[var(--noir-crimson-pale)]"
					>
						{error}
					</div>
				)}

				<div className="flex items-center justify-end gap-1.5">
					<button
						type="button"
						disabled={generating}
						onClick={onClose}
						className="rounded-[2px] border-0 border border-[rgb(var(--noir-smoke-rgb)/0.2)] bg-[rgb(var(--noir-smoke-rgb)/0.08)] px-3 py-1.5 text-xs font-medium text-[var(--noir-smoke)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.16)] disabled:opacity-40"
					>
						{tCommon("actions.cancel")}
					</button>
					<button
						type="button"
						disabled={!canGenerate}
						onClick={() => {
							void handleGenerate();
						}}
						className="inline-flex items-center gap-1.5 rounded-[2px] border-0 bg-[var(--noir-smoke)] px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--noir-black)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)] disabled:cursor-not-allowed disabled:opacity-40"
					>
						{generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
						<span>
							{generating
								? t("tooltips.notesToolbar.aiGenerating")
								: t("tooltips.notesToolbar.aiGenerateAction")}
						</span>
					</button>
				</div>
			</div>
		</div>
	);
}
