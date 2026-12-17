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
			className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm"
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
				className="flex w-full max-w-[22rem] flex-col gap-3 rounded-2xl border border-white/10 bg-[#14171c] p-3.5 text-white shadow-2xl"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Sparkles size={16} className="text-amber-300" />
						<h2 className="text-sm font-semibold">{t("tooltips.notesToolbar.aiTitle")}</h2>
					</div>
					<button
						type="button"
						aria-label={tCommon("actions.close")}
						disabled={generating}
						onClick={onClose}
						className="inline-flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
					>
						<X size={15} />
					</button>
				</div>

				{status === null ? (
					<div className="flex items-center gap-2 text-xs text-white/60">
						<Loader2 size={14} className="animate-spin" />
						<span>{t("tooltips.notesToolbar.aiChecking")}</span>
					</div>
				) : configured ? (
					<div className="text-xs text-white/55">
						{t("tooltips.notesToolbar.aiModel", {
							model:
								status.providerLabel && status.model
									? `${status.providerLabel} · ${status.model}`
									: (status.model ?? ""),
						})}
					</div>
				) : (
					<div className="rounded-lg border border-amber-300/25 bg-amber-300/10 px-2.5 py-2 text-xs leading-relaxed text-amber-100/90">
						{t("tooltips.notesToolbar.aiNotConfigured")}
					</div>
				)}

				<div className="flex flex-col gap-1.5">
					<label className="text-xs text-white/75" htmlFor="notes-ai-prompt">
						{t("tooltips.notesToolbar.aiPromptLabel")}
					</label>
					<textarea
						id="notes-ai-prompt"
						value={prompt}
						onChange={(event) => setPrompt(event.target.value)}
						placeholder={t("tooltips.notesToolbar.aiPromptPlaceholder")}
						disabled={generating}
						rows={3}
						className="w-full resize-none rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none"
					/>
				</div>

				{hasContent && (
					<div
						role="group"
						aria-label={t("tooltips.notesToolbar.aiInsertMode")}
						className="flex items-center gap-1 rounded-lg bg-white/[0.06] p-0.5"
					>
						<button
							type="button"
							aria-pressed={!append}
							onClick={() => setAppend(false)}
							disabled={generating}
							className={cn(
								"flex-1 rounded-md border-0 bg-transparent px-2 py-1 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white",
								!append && "bg-white text-slate-900 hover:bg-white hover:text-slate-900",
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
								"flex-1 rounded-md border-0 bg-transparent px-2 py-1 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white",
								append && "bg-white text-slate-900 hover:bg-white hover:text-slate-900",
							)}
						>
							{t("tooltips.notesToolbar.aiAppend")}
						</button>
					</div>
				)}

				{error && (
					<div
						role="alert"
						className="rounded-lg border border-red-400/25 bg-red-400/10 px-2.5 py-2 text-xs leading-relaxed text-red-100/90"
					>
						{error}
					</div>
				)}

				<div className="flex items-center justify-end gap-1.5">
					<button
						type="button"
						disabled={generating}
						onClick={onClose}
						className="rounded-md border-0 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15 disabled:opacity-40"
					>
						{tCommon("actions.cancel")}
					</button>
					<button
						type="button"
						disabled={!canGenerate}
						onClick={() => {
							void handleGenerate();
						}}
						className="inline-flex items-center gap-1.5 rounded-md border-0 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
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
