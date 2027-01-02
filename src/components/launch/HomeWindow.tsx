import {
	ArrowLeft,
	ArrowUpRight,
	Check,
	ChevronRight,
	Circle,
	Clapperboard,
	Copy,
	Film,
	FolderOpen,
	Moon,
	MoreHorizontal,
	Pencil,
	PenLine,
	Plus,
	Search,
	Settings,
	Settings2,
	Sparkles,
	Sun,
	SunMoon,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AiSettingsPanel } from "@/components/ai-edition/AiSettingsPanel";
import { importProjectFile } from "@/components/ai-edition/importProjectFile";
import { RecStage } from "@/components/ai-edition/v4/RecStage";
import { useScopedT } from "@/contexts/I18nContext";
import { useTheme } from "@/hooks/useTheme";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { nativeBridgeClient } from "@/native";
import type {
	AiEditionProjectRecordingsResult,
	AiEditionProjectSummary,
	AiEditionRecordingsDisposal,
} from "@/native/contracts";
import { formatBytes } from "@/utils/formatBytes";
import { getPlatform } from "@/utils/platformUtils";
import styles from "./HomeWindow.module.css";

// Covers survive view switches and the home/projects toggle within a session;
// the main process also caches them on disk, so a remount is only one IPC away.
const thumbnailCache = new Map<string, string | null>();

function HomePageHeader({
	title,
	subtitle,
	backLabel,
	onBack,
	right,
}: {
	title: string;
	subtitle?: string;
	backLabel: string;
	onBack: () => void;
	right?: React.ReactNode;
}) {
	return (
		<header className={styles.pageHeader}>
			<div className={styles.pageHeaderLeft}>
				<button
					type="button"
					className={styles.backButton}
					data-testid="view-back"
					onClick={onBack}
				>
					<ArrowLeft size={15} />
					<span>{backLabel}</span>
				</button>
			</div>
			<div className={styles.pageHeaderCenter}>
				<h2 className={styles.pageTitle}>{title}</h2>
				{subtitle ? <p className={styles.pageSubtitle}>{subtitle}</p> : null}
			</div>
			<div className={styles.pageHeaderRight}>{right}</div>
		</header>
	);
}

function ProjectThumb({ projectId }: { projectId: string }) {
	const [src, setSrc] = useState<string | null | undefined>(() => thumbnailCache.get(projectId));

	useEffect(() => {
		if (src !== undefined) return;
		let cancelled = false;
		const getProjectThumbnail = window.electronAPI?.getProjectThumbnail;
		if (!getProjectThumbnail) {
			thumbnailCache.set(projectId, null);
			setSrc(null);
			return;
		}
		void getProjectThumbnail(projectId)
			.then((url) => {
				const value = url ?? null;
				thumbnailCache.set(projectId, value);
				if (!cancelled) setSrc(value);
			})
			.catch(() => {
				thumbnailCache.set(projectId, null);
				if (!cancelled) setSrc(null);
			});
		return () => {
			cancelled = true;
		};
	}, [projectId, src]);

	return (
		<span className={styles.projectThumb} aria-hidden="true">
			{src ? (
				<img src={src} alt="" className={styles.projectThumbImg} />
			) : (
				<Clapperboard size={22} />
			)}
		</span>
	);
}

function ProjectCard({
	project,
	meta,
	openLabel,
	moreLabel,
	renamingDraft,
	onChangeDraft,
	onCommitRename,
	onCancelRename,
	onOpen,
	onMenu,
	selectionMode = false,
	selected = false,
	onToggleSelect,
	selectLabel,
}: {
	project: AiEditionProjectSummary;
	meta: string;
	openLabel: string;
	moreLabel: string;
	renamingDraft: string | null;
	onChangeDraft: (value: string) => void;
	onCommitRename: () => void;
	onCancelRename: () => void;
	onOpen: () => void;
	onMenu: (x: number, y: number) => void;
	selectionMode?: boolean;
	selected?: boolean;
	onToggleSelect?: () => void;
	selectLabel?: string;
}) {
	const renaming = renamingDraft !== null;
	return (
		<div
			className={`${styles.projectCardWrap} ${selected ? styles.projectCardSelected : ""}`}
			data-testid={`project-card-${project.id}`}
			data-selected={selectionMode ? selected : undefined}
		>
			{renaming ? (
				<div className={styles.projectCard}>
					<ProjectThumb projectId={project.id} />
					<input
						className={styles.renameInput}
						value={renamingDraft}
						aria-label={openLabel}
						autoFocus
						onFocus={(event) => event.currentTarget.select()}
						onChange={(event) => onChangeDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								onCommitRename();
							} else if (event.key === "Escape") {
								event.preventDefault();
								onCancelRename();
							}
						}}
						onBlur={onCommitRename}
					/>
					<span className={styles.projectMeta}>{meta}</span>
				</div>
			) : (
				<button
					type="button"
					className={styles.projectCard}
					aria-label={openLabel}
					aria-pressed={selectionMode ? selected : undefined}
					onClick={onOpen}
					onContextMenu={(event) => {
						event.preventDefault();
						if (!selectionMode) onMenu(event.clientX, event.clientY);
					}}
				>
					<ProjectThumb projectId={project.id} />
					<span className={styles.projectTitle}>{project.title}</span>
					<span className={styles.projectMeta}>{meta}</span>
				</button>
			)}
			{selectionMode && !renaming ? (
				<label
					className={styles.projectSelect}
					onClick={(event) => event.stopPropagation()}
					aria-label={selectLabel}
				>
					<input
						type="checkbox"
						checked={selected}
						aria-label={selectLabel}
						onChange={() => onToggleSelect?.()}
						onClick={(event) => event.stopPropagation()}
					/>
					{selected ? <Check size={11} aria-hidden="true" /> : null}
				</label>
			) : null}
			{!renaming && !selectionMode ? (
				<button
					type="button"
					className={styles.projectMore}
					aria-label={moreLabel}
					onClick={(event) => {
						event.stopPropagation();
						const rect = event.currentTarget.getBoundingClientRect();
						onMenu(rect.right - 4, rect.bottom + 4);
					}}
				>
					<MoreHorizontal size={15} />
				</button>
			) : null}
		</div>
	);
}

interface DeleteTarget {
	project: AiEditionProjectSummary;
	recordings: AiEditionProjectRecordingsResult | null;
	loading: boolean;
	trashRecordings: boolean;
	trashFailed: boolean;
	deleting: boolean;
}

interface BatchDeleteTarget {
	projects: AiEditionProjectSummary[];
	recordings: AiEditionProjectRecordingsResult | null;
	loading: boolean;
	trashRecordings: boolean;
	trashFailed: boolean;
	deleting: boolean;
}

/**
 * The launch panel shown when the app opens: a quiet landing page — start a
 * recording, create or open a project, open the prompter or the AI editor,
 * and pick up a recent project — instead of the floating recording bar. The
 * pre-flight settings live one step in, on the same `RecStage` the editor's
 * Record mode uses, and the project library (with rename/delete/reveal on
 * each project) lives in this window too rather than in editor dialogs.
 */
export function HomeWindow() {
	const t = useScopedT("home");
	// Existing editor/common strings are reused for library controls and menus.
	const te = useScopedT("editor");
	const tc = useScopedT("common");
	const { preference, toggle } = useTheme();
	const recycleBin = getPlatform() === "win32";
	const [view, setView] = useState<"home" | "setup" | "projects" | "ai">("home");
	const [projects, setProjects] = useState<AiEditionProjectSummary[]>([]);
	const [aiTab, setAiTab] = useState<"builtin" | "external">("builtin");
	const [aiHelpOpen, setAiHelpOpen] = useState(false);
	const [projectQuery, setProjectQuery] = useState("");
	const [creatingProject, setCreatingProject] = useState(false);
	const [importingVideo, setImportingVideo] = useState(false);
	const [openingFile, setOpeningFile] = useState(false);
	const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
	const [menu, setMenu] = useState<{
		project: AiEditionProjectSummary;
		x: number;
		y: number;
	} | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
	const [selectionMode, setSelectionMode] = useState(false);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [batchBusy, setBatchBusy] = useState(false);
	const [batchDeleteTarget, setBatchDeleteTarget] = useState<BatchDeleteTarget | null>(null);
	const selectAllRef = useRef<HTMLInputElement>(null);
	const renameSubmittingRef = useRef(false);
	const renameCancelledRef = useRef(false);

	const refreshProjects = useCallback(() => {
		void nativeBridgeClient.aiEdition
			.listProjects()
			.then((next) => {
				setProjects(next);
				setSelectedIds((prev) => {
					if (prev.size === 0) return prev;
					const valid = new Set(next.map((project) => project.id));
					const kept = new Set([...prev].filter((id) => valid.has(id)));
					return kept.size === prev.size ? prev : kept;
				});
			})
			.catch(() => {
				// A missing project index should leave the launch page usable.
			});
	}, []);

	useEffect(() => {
		refreshProjects();
		const onFocus = () => refreshProjects();
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [refreshProjects]);

	useEffect(() => {
		if (!menu && !deleteTarget && !batchDeleteTarget && !aiHelpOpen && !selectionMode) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (menu) setMenu(null);
			else if (deleteTarget && !deleteTarget.deleting) setDeleteTarget(null);
			else if (batchDeleteTarget && !batchDeleteTarget.deleting) setBatchDeleteTarget(null);
			else if (aiHelpOpen) setAiHelpOpen(false);
			else if (selectionMode) {
				setSelectionMode(false);
				setSelectedIds(new Set());
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [menu, deleteTarget, batchDeleteTarget, aiHelpOpen, selectionMode]);

	const openEditor = (options?: { projectId?: string; chat?: boolean; prompt?: string }) => {
		void window.electronAPI?.switchToEditor?.(options).catch((err) => {
			console.warn("[home] failed to open the editor:", err);
		});
	};

	/** Creates the blank project here, then enters its console directly — no editor dialog. */
	const createBlankProject = async (ai: { chat?: boolean; prompt?: string } = {}) => {
		if (creatingProject) return;
		setCreatingProject(true);
		try {
			const result = await nativeBridgeClient.aiEdition.create(te("newProjectDialog.defaultTitle"));
			const document = result.document as { project?: { id?: string } } | undefined;
			const projectId = document?.project?.id;
			if (!result.success || !projectId) {
				throw new Error(result.error ?? te("newProjectDialog.create"));
			}
			openEditor(
				ai.chat || ai.prompt ? { projectId, chat: true, prompt: ai.prompt } : { projectId },
			);
		} catch (err) {
			console.warn("[home] failed to create a blank project:", err);
			toast.error(t("projects.createFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
		} finally {
			setCreatingProject(false);
		}
	};

	const startAiEditing = async (prompt?: string) => {
		const recent = projects[0];
		if (recent) {
			openEditor({ projectId: recent.id, chat: true, ...(prompt ? { prompt } : {}) });
			return;
		}
		await createBlankProject({ chat: true, prompt });
	};

	const copyPrompt = async (text: string) => {
		try {
			const bridge = window.electronAPI?.copyToClipboard;
			if (bridge) await bridge(text);
			else await navigator.clipboard.writeText(text);
			toast.success(te("mcpServer.copied"));
		} catch {
			toast.error(te("mcpServer.copyFailed"));
		}
	};

	const showAi = () => {
		refreshProjects();
		setAiHelpOpen(false);
		setView("ai");
	};

	/** Imports a plain video as a new project and lands in its console. */
	const importVideoFile = async () => {
		if (importingVideo) return;
		setImportingVideo(true);
		let projectId: string | null = null;
		try {
			const result = await window.electronAPI?.openVideoFilePicker?.();
			if (!result || result.canceled) return;
			if (!result.success || !result.path) {
				throw new Error(result.message ?? t("projects.importVideoFailed"));
			}
			const label = result.name || result.path.split(/[\\/]/).pop() || "Recording";
			const title = label.replace(/\.[^.]+$/, "").trim() || te("newProjectDialog.defaultTitle");
			const created = await nativeBridgeClient.aiEdition.create(title);
			const document = created.document as { project?: { id?: string } } | undefined;
			const createdId = document?.project?.id;
			if (!created.success || !createdId) {
				throw new Error(created.error ?? te("newProjectDialog.create"));
			}
			projectId = createdId;
			await nativeBridgeClient.aiEdition.addAsset(projectId, result.path, label);
			openEditor({ projectId });
		} catch (err) {
			if (projectId) {
				void nativeBridgeClient.aiEdition.delete(projectId).catch(() => {
					// Best-effort cleanup; the import error is the one worth surfacing.
				});
			}
			console.warn("[home] failed to import a video:", err);
			toast.error(t("projects.importVideoFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
		} finally {
			setImportingVideo(false);
		}
	};

	/** Opens a project file from disk and lands in that project's console. */
	const openProjectFile = async () => {
		if (openingFile) return;
		setOpeningFile(true);
		try {
			const result = await window.electronAPI?.loadProjectFile?.();
			if (!result || result.canceled) return;
			if (result.reason === "not-project") {
				toast.error(t("projects.notProjectFile"));
				return;
			}
			if (!result.success || !result.project) {
				throw new Error(result.message ?? t("projects.openFileFailed"));
			}
			const { projectId } = await importProjectFile(result.project, result.storedProjectId);
			openEditor({ projectId });
		} catch (err) {
			console.warn("[home] failed to open a project file:", err);
			toast.error(t("projects.openFileFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
		} finally {
			setOpeningFile(false);
		}
	};

	const openNotes = () => {
		void window.electronAPI?.openNotes?.().catch((err) => {
			console.warn("[home] failed to open the prompter:", err);
		});
	};

	const startRecording = () => {
		void window.electronAPI?.startNewRecording?.().catch((err) => {
			console.warn("[home] failed to start a new recording:", err);
		});
	};

	const openSystemSettings = () => {
		void window.electronAPI?.openSystemSettings?.().catch((err) => {
			console.warn("[home] failed to open system settings:", err);
		});
	};

	const showProjects = () => {
		refreshProjects();
		setProjectQuery("");
		setView("projects");
	};

	const leaveProjects = () => {
		setProjectQuery("");
		setSelectionMode(false);
		setSelectedIds(new Set());
		setView("home");
	};

	const toggleSelectionMode = () => {
		setMenu(null);
		setSelectionMode((prev) => {
			if (prev) setSelectedIds(new Set());
			return !prev;
		});
	};

	const toggleSelected = (projectId: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(projectId)) next.delete(projectId);
			else next.add(projectId);
			return next;
		});
	};

	const openProjectMenu = (project: AiEditionProjectSummary, x: number, y: number) => {
		const width = 200;
		const height = 176;
		setMenu({
			project,
			x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
			y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
		});
	};

	const startRename = (project: AiEditionProjectSummary) => {
		setMenu(null);
		renameCancelledRef.current = false;
		setRenaming({ id: project.id, draft: project.title });
	};

	const cancelRename = () => {
		renameCancelledRef.current = true;
		setRenaming(null);
	};

	const commitRename = async () => {
		if (renameCancelledRef.current) {
			renameCancelledRef.current = false;
			return;
		}
		if (!renaming || renameSubmittingRef.current) return;
		const title = renaming.draft.trim();
		const project = projects.find((item) => item.id === renaming.id);
		if (!title || !project || title === project.title) {
			setRenaming(null);
			return;
		}
		renameSubmittingRef.current = true;
		try {
			const loaded = await nativeBridgeClient.aiEdition.get(project.id);
			if (!loaded.success || !loaded.document) {
				throw new Error(loaded.error ?? "Failed to load project");
			}
			const document = loaded.document as AxcutDocument;
			const saved = await nativeBridgeClient.aiEdition.save({
				...document,
				project: { ...document.project, title },
			});
			if (!saved.success) throw new Error(saved.error ?? "Failed to save project");
			const savedDocument = saved.document as { project?: { updatedAt?: string } } | undefined;
			setProjects((prev) =>
				prev.map((item) =>
					item.id === project.id
						? {
								...item,
								title,
								updatedAt: savedDocument?.project?.updatedAt ?? item.updatedAt,
							}
						: item,
				),
			);
			setRenaming(null);
		} catch (err) {
			console.warn("[home] failed to rename the project:", err);
			toast.error(t("projects.renameFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
			setRenaming(null);
		} finally {
			renameSubmittingRef.current = false;
		}
	};

	const revealProjectFile = async (projectId: string) => {
		setMenu(null);
		try {
			const result = await window.electronAPI?.revealProjectFile?.(projectId);
			if (result && !result.success) {
				console.warn("[home] could not reveal the project file:", result.error);
			}
		} catch (err) {
			console.warn("[home] failed to reveal the project file:", err);
		}
	};

	const openDeleteDialog = (project: AiEditionProjectSummary) => {
		setMenu(null);
		setDeleteTarget({
			project,
			recordings: null,
			loading: true,
			trashRecordings: false,
			trashFailed: false,
			deleting: false,
		});
		void nativeBridgeClient.aiEdition
			.recordings(project.id)
			.then((recordings) => {
				setDeleteTarget((prev) =>
					prev && prev.project.id === project.id ? { ...prev, recordings, loading: false } : prev,
				);
			})
			.catch(() => {
				setDeleteTarget((prev) =>
					prev && prev.project.id === project.id ? { ...prev, loading: false } : prev,
				);
			});
	};

	const confirmDelete = async () => {
		if (!deleteTarget || deleteTarget.deleting) return;
		const { project, recordings, trashRecordings, trashFailed } = deleteTarget;
		const disposal: AiEditionRecordingsDisposal = trashFailed
			? "permanent"
			: trashRecordings && recordings && recordings.count > 0
				? "trash"
				: "keep";
		setDeleteTarget((prev) => (prev ? { ...prev, deleting: true } : prev));
		try {
			const result = await nativeBridgeClient.aiEdition.delete(project.id, disposal);
			if (!result.success && result.trashFailed) {
				setDeleteTarget((prev) => (prev ? { ...prev, deleting: false, trashFailed: true } : prev));
				return;
			}
			if (!result.success) throw new Error(result.error ?? "Failed to delete project");
			setProjects((prev) => prev.filter((item) => item.id !== project.id));
			setDeleteTarget(null);
		} catch (err) {
			console.warn("[home] failed to delete the project:", err);
			toast.error(t("projects.deleteFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
			setDeleteTarget((prev) => (prev ? { ...prev, deleting: false } : prev));
		}
	};

	const copySelected = async () => {
		const targets = projects.filter((project) => selectedIds.has(project.id));
		if (targets.length === 0 || batchBusy) return;
		setBatchBusy(true);
		const copiedIds: string[] = [];
		const failedIds: string[] = [];
		const errors: string[] = [];
		for (const project of targets) {
			try {
				const result = await nativeBridgeClient.aiEdition.copy(
					project.id,
					t("projects.copyTitle", { title: project.title }),
				);
				if (result.success) copiedIds.push(project.id);
				else {
					failedIds.push(project.id);
					errors.push(result.error ?? project.title);
				}
			} catch (err) {
				failedIds.push(project.id);
				errors.push(err instanceof Error ? err.message : String(err));
			}
		}
		setBatchBusy(false);
		if (copiedIds.length > 0) {
			refreshProjects();
			toast.success(t("projects.copied", { count: copiedIds.length }));
		}
		if (failedIds.length > 0) {
			toast.error(t("projects.copyFailed"), { description: errors.join("; ") });
			setSelectedIds(new Set(failedIds));
			setSelectionMode(true);
		} else {
			setSelectedIds(new Set());
			setSelectionMode(false);
		}
	};

	const moveSelected = async () => {
		const ids = [...selectedIds];
		if (ids.length === 0 || batchBusy) return;
		const moveProjectFiles = window.electronAPI?.moveProjectFiles;
		if (!moveProjectFiles) {
			toast.error(t("projects.moveFailed"));
			return;
		}
		setBatchBusy(true);
		try {
			const result = await moveProjectFiles(ids);
			if (result.canceled) return;
			if (result.moved.length > 0) {
				refreshProjects();
				toast.success(t("projects.moved", { count: result.moved.length }));
			}
			if (result.failed.length > 0) {
				toast.error(t("projects.moveFailed"), {
					description: result.failed.map((item) => item.error).join("; "),
				});
				setSelectedIds(new Set(result.failed.map((item) => item.projectId)));
				setSelectionMode(true);
			} else {
				setSelectedIds(new Set());
				setSelectionMode(false);
			}
		} catch (err) {
			console.warn("[home] failed to move project files:", err);
			toast.error(t("projects.moveFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
		} finally {
			setBatchBusy(false);
		}
	};

	const openBatchDeleteDialog = () => {
		const targets = projects.filter((project) => selectedIds.has(project.id));
		if (targets.length === 0) return;
		setBatchDeleteTarget({
			projects: targets,
			recordings: null,
			loading: true,
			trashRecordings: false,
			trashFailed: false,
			deleting: false,
		});
		void Promise.all(
			targets.map((project) =>
				nativeBridgeClient.aiEdition.recordings(project.id).catch(() => null),
			),
		).then((results) => {
			const available = results.filter((result): result is AiEditionProjectRecordingsResult =>
				Boolean(result?.success),
			);
			if (available.length === 0) {
				setBatchDeleteTarget((prev) => (prev ? { ...prev, loading: false } : prev));
				return;
			}
			const recordings: AiEditionProjectRecordingsResult = {
				success: true,
				count: available.reduce((sum, item) => sum + item.count, 0),
				sizeBytes: available.reduce((sum, item) => sum + item.sizeBytes, 0),
				keptFor: Array.from(new Set(available.flatMap((item) => item.keptFor))),
				unreadable: Math.max(...available.map((item) => item.unreadable)),
			};
			setBatchDeleteTarget((prev) => (prev ? { ...prev, recordings, loading: false } : prev));
		});
	};

	const confirmBatchDelete = async () => {
		if (!batchDeleteTarget || batchDeleteTarget.deleting) return;
		const { projects: targets, recordings, trashRecordings, trashFailed } = batchDeleteTarget;
		const disposal: AiEditionRecordingsDisposal = trashFailed
			? "permanent"
			: trashRecordings && recordings && recordings.count > 0
				? "trash"
				: "keep";
		setBatchDeleteTarget((prev) => (prev ? { ...prev, deleting: true } : prev));
		const deletedIds: string[] = [];
		const errors: string[] = [];
		let nextTrashFailed = false;
		for (const project of targets) {
			try {
				const result = await nativeBridgeClient.aiEdition.delete(project.id, disposal);
				if (result.success) deletedIds.push(project.id);
				else if (result.trashFailed) nextTrashFailed = true;
				else errors.push(result.error ?? project.title);
			} catch (err) {
				errors.push(err instanceof Error ? err.message : String(err));
			}
		}
		const remaining = targets.filter((project) => !deletedIds.includes(project.id));
		if (deletedIds.length > 0) {
			const gone = new Set(deletedIds);
			setProjects((prev) => prev.filter((project) => !gone.has(project.id)));
			setSelectedIds((prev) => {
				const next = new Set(prev);
				for (const id of deletedIds) next.delete(id);
				return next;
			});
			toast.success(t("projects.deleted", { count: deletedIds.length }));
		}
		if (errors.length > 0) {
			toast.error(t("projects.deleteFailed"), { description: errors.join("; ") });
		}
		if (remaining.length === 0) {
			setBatchDeleteTarget(null);
			setSelectedIds(new Set());
			setSelectionMode(false);
		} else if (nextTrashFailed || errors.length > 0) {
			setBatchDeleteTarget((prev) =>
				prev
					? { ...prev, projects: remaining, deleting: false, trashFailed: nextTrashFailed }
					: prev,
			);
		} else {
			setBatchDeleteTarget(null);
		}
	};

	const themeText =
		preference === "light"
			? t("theme.light")
			: preference === "dark"
				? t("theme.dark")
				: t("theme.system");
	const aiExamples = [
		"chat.welcome.feature1",
		"chat.welcome.feature2",
		"chat.welcome.feature3",
	] as const;
	const renderAiExamples = (mode: "builtin" | "external") => (
		<ol className={styles.aiHelpList}>
			{aiExamples.map((key, index) => {
				const text = te(key);
				return (
					<li key={key}>
						<button
							type="button"
							className={styles.aiHelpItem}
							onClick={() =>
								mode === "builtin" ? void startAiEditing(text) : void copyPrompt(text)
							}
						>
							<span className={styles.aiHelpIndex}>{index + 1}</span>
							<span className={styles.aiHelpText}>{text}</span>
						</button>
					</li>
				);
			})}
		</ol>
	);
	const recentProjects = projects.slice(0, 4);
	const normalizedQuery = projectQuery.trim().toLowerCase();
	const filteredProjects = normalizedQuery
		? projects.filter((project) => project.title.toLowerCase().includes(normalizedQuery))
		: projects;
	const allFilteredSelected =
		filteredProjects.length > 0 && filteredProjects.every((project) => selectedIds.has(project.id));
	const someFilteredSelected = filteredProjects.some((project) => selectedIds.has(project.id));
	useEffect(() => {
		if (selectAllRef.current) {
			selectAllRef.current.indeterminate = someFilteredSelected && !allFilteredSelected;
		}
	}, [someFilteredSelected, allFilteredSelected]);
	const toggleSelectAll = () => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			for (const project of filteredProjects) {
				if (allFilteredSelected) next.delete(project.id);
				else next.add(project.id);
			}
			return next;
		});
	};
	const recentMeta = (project: AiEditionProjectSummary) =>
		new Date(project.updatedAt).toLocaleDateString();
	const libraryMeta = (project: AiEditionProjectSummary) =>
		`${recentMeta(project)} · ${t("projects.assets", { count: project.assetCount })}`;
	const projectSelecting = view === "projects" && selectionMode;
	const hasProjects = projects.length > 0;

	const renderProjectCard = (project: AiEditionProjectSummary, meta: string): React.ReactNode => (
		<ProjectCard
			key={project.id}
			project={project}
			meta={meta}
			openLabel={t("recent.openProject", { title: project.title })}
			moreLabel={t("projects.more", { title: project.title })}
			renamingDraft={renaming?.id === project.id ? renaming.draft : null}
			onChangeDraft={(draft) => setRenaming((prev) => (prev ? { ...prev, draft } : prev))}
			onCommitRename={() => void commitRename()}
			onCancelRename={cancelRename}
			onOpen={() =>
				projectSelecting ? toggleSelected(project.id) : openEditor({ projectId: project.id })
			}
			onMenu={(x, y) => openProjectMenu(project, x, y)}
			selectionMode={projectSelecting}
			selected={selectedIds.has(project.id)}
			onToggleSelect={() => toggleSelected(project.id)}
			selectLabel={t("projects.selectProject", { title: project.title })}
		/>
	);

	return (
		<div className={styles.home}>
			<header className={styles.topbar}>
				{view === "home" ? (
					<>
						<button
							type="button"
							className={styles.topbarButton}
							data-testid="home-system-settings"
							onClick={openSystemSettings}
						>
							<Settings size={14} />
							<span>{tc("actions.systemSettings")}</span>
						</button>
						<button
							type="button"
							className={styles.topbarButton}
							data-testid="home-recording-setup"
							onClick={() => setView("setup")}
						>
							<Settings2 size={14} />
							<span>{t("actions.recordingSetup")}</span>
						</button>
						<button
							type="button"
							className={styles.topbarButton}
							aria-label={themeText}
							title={themeText}
							onClick={toggle}
						>
							{preference === "light" ? (
								<Sun size={14} />
							) : preference === "dark" ? (
								<Moon size={14} />
							) : (
								<SunMoon size={14} />
							)}
							<span>{themeText}</span>
						</button>
					</>
				) : null}
			</header>

			{view === "setup" ? (
				<main className={`${styles.content} ${styles.contentSetup}`}>
					<HomePageHeader
						title={t("setup.title")}
						subtitle={t("setup.subtitle")}
						backLabel={t("setup.back")}
						onBack={() => setView("home")}
					/>
					<div className={styles.setupStage}>
						<RecStage onStartRecording={startRecording} />
					</div>
				</main>
			) : view === "ai" ? (
				<main className={styles.content}>
					<div className={styles.aiView}>
						<HomePageHeader
							title={t("ai.title")}
							backLabel={t("projects.back")}
							onBack={() => setView("home")}
						/>
						<AiSettingsPanel tab={aiTab} onTabChange={setAiTab} />
					</div>
					{aiHelpOpen ? (
						<div className={styles.aiHelpBackdrop} onClick={() => setAiHelpOpen(false)} />
					) : null}
					<div className={styles.aiHelpDock}>
						{aiHelpOpen ? (
							<div className={styles.aiHelpPanel} role="dialog" aria-label={t("ai.howToTitle")}>
								<h3 className={styles.aiHelpTitle}>{t("ai.howToTitle")}</h3>
								<p className={styles.aiHelpHint}>
									{aiTab === "builtin" ? t("ai.builtinHint") : t("ai.externalHint")}
								</p>
								{renderAiExamples(aiTab)}
							</div>
						) : null}
						<button
							type="button"
							className={styles.aiHelpButton}
							aria-label={t("ai.howToTitle")}
							aria-expanded={aiHelpOpen}
							onClick={() => setAiHelpOpen((open) => !open)}
						>
							<span aria-hidden="true">?</span>
						</button>
					</div>
				</main>
			) : view === "projects" ? (
				<main className={styles.content}>
					<div className={styles.projectsView}>
						<div className={styles.projectsSticky}>
							<HomePageHeader
								title={t("projects.title")}
								backLabel={t("projects.back")}
								onBack={leaveProjects}
								right={
									selectionMode ? (
										<button
											type="button"
											className={`${styles.actionButton} ${styles.projectsNewButton}`}
											data-testid="projects-batch-toggle"
											aria-pressed={selectionMode}
											onClick={toggleSelectionMode}
										>
											<X size={15} />
											<span>{tc("actions.done")}</span>
										</button>
									) : hasProjects ? (
										<div className={styles.projectsHeaderActions}>
											<button
												type="button"
												className={styles.batchEntryButton}
												data-testid="projects-batch-toggle"
												aria-pressed={selectionMode}
												onClick={toggleSelectionMode}
											>
												<Check size={15} />
												<span>{t("projects.batchSelect")}</span>
											</button>
											<button
												type="button"
												className={`${styles.actionButton} ${styles.primaryAction} ${styles.projectsNewButton}`}
												disabled={creatingProject}
												onClick={() => void createBlankProject()}
											>
												<Plus size={15} />
												<span>{t("actions.newProject")}</span>
											</button>
										</div>
									) : undefined
								}
							/>
							{hasProjects && !selectionMode ? (
								<div className={styles.projectsToolbar}>
									<label className={styles.searchBox}>
										<Search size={15} aria-hidden="true" />
										<input
											type="search"
											value={projectQuery}
											onChange={(event) => setProjectQuery(event.target.value)}
											placeholder={te("openProjectDialog.searchPlaceholder")}
											aria-label={te("openProjectDialog.searchPlaceholder")}
										/>
									</label>
									<button
										type="button"
										className={`${styles.actionButton} ${styles.projectsToolbarButton}`}
										data-testid="projects-import-video"
										disabled={importingVideo}
										onClick={() => void importVideoFile()}
									>
										<Film size={15} />
										<span>{t("actions.importVideo")}</span>
									</button>
									<button
										type="button"
										className={`${styles.actionButton} ${styles.projectsToolbarButton}`}
										disabled={openingFile}
										onClick={() => void openProjectFile()}
									>
										<FolderOpen size={15} />
										<span>{t("actions.openProject")}</span>
									</button>
								</div>
							) : null}
							{selectionMode ? (
								<div className={styles.batchBar} data-testid="projects-batch-bar">
									<div className={styles.batchLeft}>
										<label className={styles.batchSelectAll}>
											<input
												ref={selectAllRef}
												type="checkbox"
												checked={allFilteredSelected}
												onChange={toggleSelectAll}
											/>
											<span>{t("projects.selectAll")}</span>
										</label>
										<span className={styles.batchCount}>
											{t("projects.selectedCount", { count: selectedIds.size })}
										</span>
									</div>
									{selectedIds.size > 0 ? (
										<div className={styles.batchActions}>
											<button
												type="button"
												className={`${styles.actionButton} ${styles.batchButton}`}
												disabled={batchBusy}
												onClick={() => setSelectedIds(new Set())}
											>
												{t("projects.clearSelection")}
											</button>
											<button
												type="button"
												className={`${styles.actionButton} ${styles.batchButton}`}
												disabled={batchBusy}
												onClick={() => void copySelected()}
											>
												<Copy size={14} />
												<span>{t("projects.copy")}</span>
											</button>
											<button
												type="button"
												className={`${styles.actionButton} ${styles.batchButton}`}
												disabled={batchBusy}
												onClick={() => void moveSelected()}
											>
												<FolderOpen size={14} />
												<span>{t("projects.move")}</span>
											</button>
											<button
												type="button"
												className={`${styles.actionButton} ${styles.batchButton} ${styles.batchDanger}`}
												disabled={batchBusy}
												onClick={openBatchDeleteDialog}
											>
												<Trash2 size={14} />
												<span>{tc("actions.delete")}</span>
											</button>
										</div>
									) : null}
								</div>
							) : null}
						</div>
						{projects.length === 0 ? (
							<div className={styles.projectsEmpty}>
								<div className={styles.projectsEmptyIcon} aria-hidden="true">
									<Clapperboard size={28} />
								</div>
								<h2 className={styles.projectsEmptyTitle}>{t("projects.emptyTitle")}</h2>
								<p className={styles.projectsEmptyText}>{t("projects.empty")}</p>
								<div className={styles.projectsEmptyActions}>
									<button
										type="button"
										className={`${styles.actionButton} ${styles.projectsNewButton}`}
										data-testid="projects-empty-import-video"
										disabled={importingVideo}
										onClick={() => void importVideoFile()}
									>
										<Film size={15} />
										<span>{t("actions.importVideo")}</span>
									</button>
									<button
										type="button"
										className={`${styles.actionButton} ${styles.projectsNewButton}`}
										disabled={openingFile}
										onClick={() => void openProjectFile()}
									>
										<FolderOpen size={15} />
										<span>{t("actions.openProject")}</span>
									</button>
									<button
										type="button"
										className={`${styles.actionButton} ${styles.projectsNewButton}`}
										disabled={creatingProject}
										onClick={() => void createBlankProject()}
									>
										<Plus size={15} />
										<span>{t("actions.newProject")}</span>
									</button>
								</div>
							</div>
						) : filteredProjects.length === 0 ? (
							<p className={styles.recentEmpty}>
								{te("openProjectDialog.noMatches", { query: projectQuery.trim() })}
							</p>
						) : (
							<div className={styles.projectsGrid}>
								{filteredProjects.map((project) =>
									renderProjectCard(project, libraryMeta(project)),
								)}
							</div>
						)}
					</div>
				</main>
			) : (
				<main className={styles.content}>
					<div className={styles.hero}>
						<div className={styles.logoWrap}>
							<img src="./openscreen.png" alt="" aria-hidden="true" className={styles.logo} />
						</div>
						<h1 className={styles.title}>Bluer Screen</h1>
						<p className={styles.subtitle}>{t("brand.subtitle")}</p>

						<div className={styles.actions}>
							<button
								type="button"
								className={`${styles.actionButton} ${styles.primaryAction}`}
								data-testid="home-start-recording"
								onClick={startRecording}
							>
								<Circle size={14} className={styles.recordDot} fill="currentColor" />
								<span>{t("actions.startRecording")}</span>
							</button>
							<button
								type="button"
								className={styles.actionButton}
								data-testid="home-import-video"
								disabled={importingVideo}
								onClick={() => void importVideoFile()}
							>
								<Film size={15} />
								<span>{t("actions.importVideo")}</span>
							</button>
							<button
								type="button"
								className={styles.actionButton}
								disabled={openingFile}
								onClick={() => void openProjectFile()}
							>
								<FolderOpen size={15} />
								<span>{t("actions.openProject")}</span>
							</button>
							<button
								type="button"
								className={styles.actionButton}
								disabled={creatingProject}
								onClick={() => void createBlankProject()}
							>
								<Plus size={15} />
								<span>{t("actions.newProject")}</span>
							</button>
						</div>

						<div className={styles.cards}>
							<button type="button" className={styles.card} onClick={openNotes}>
								<span className={styles.cardIcon} aria-hidden="true">
									<PenLine size={16} />
								</span>
								<span className={styles.cardText}>
									<span className={styles.cardTitle}>{t("cards.prompter.title")}</span>
									<span className={styles.cardBody}>{t("cards.prompter.body")}</span>
								</span>
								<ChevronRight size={15} className={styles.cardChevron} aria-hidden="true" />
							</button>
							<button
								type="button"
								className={styles.card}
								data-testid="home-ai-card"
								onClick={showAi}
							>
								<span className={styles.cardIcon} aria-hidden="true">
									<Sparkles size={16} />
								</span>
								<span className={styles.cardText}>
									<span className={styles.cardTitle}>{t("cards.ai.title")}</span>
									<span className={styles.cardBody}>{t("cards.ai.body")}</span>
								</span>
								<ChevronRight size={15} className={styles.cardChevron} aria-hidden="true" />
							</button>
						</div>
					</div>

					<section className={styles.recent} aria-labelledby="home-recent-title">
						<div className={styles.recentHead}>
							<h2 id="home-recent-title" className={styles.recentTitle}>
								{t("recent.title")}
							</h2>
							<button type="button" className={styles.recentAll} onClick={showProjects}>
								{t("recent.all")}
							</button>
						</div>
						{recentProjects.length === 0 ? (
							<p className={styles.recentEmpty}>{t("recent.empty")}</p>
						) : (
							<div className={styles.recentGrid}>
								{recentProjects.map((project) => renderProjectCard(project, recentMeta(project)))}
							</div>
						)}
					</section>
				</main>
			)}

			{menu ? (
				<div
					className={styles.menuBackdrop}
					onClick={() => setMenu(null)}
					onContextMenu={(event) => {
						event.preventDefault();
						setMenu(null);
					}}
				>
					<div
						className={styles.contextMenu}
						style={{ left: menu.x, top: menu.y }}
						role="menu"
						onClick={(event) => event.stopPropagation()}
					>
						<button
							type="button"
							role="menuitem"
							className={styles.contextMenuItem}
							onClick={() => {
								setMenu(null);
								openEditor({ projectId: menu.project.id });
							}}
						>
							<ArrowUpRight size={15} />
							{tc("actions.open")}
						</button>
						<button
							type="button"
							role="menuitem"
							className={styles.contextMenuItem}
							onClick={() => startRename(menu.project)}
						>
							<Pencil size={15} />
							{te("topbar.renameProject")}
						</button>
						<button
							type="button"
							role="menuitem"
							className={styles.contextMenuItem}
							onClick={() => void revealProjectFile(menu.project.id)}
						>
							<FolderOpen size={15} />
							{tc("actions.showInFolder")}
						</button>
						<div className={styles.contextMenuRule} />
						<button
							type="button"
							role="menuitem"
							className={`${styles.contextMenuItem} ${styles.contextMenuDanger}`}
							onClick={() => openDeleteDialog(menu.project)}
						>
							<Trash2 size={15} />
							{te("openProjectDialog.deleteProject")}
						</button>
					</div>
				</div>
			) : null}

			{deleteTarget ? (
				<div
					className={styles.dialogBackdrop}
					onClick={() => {
						if (!deleteTarget.deleting) setDeleteTarget(null);
					}}
				>
					<div
						className={styles.dialogCard}
						role="dialog"
						aria-modal="true"
						aria-labelledby="home-delete-title"
						onClick={(event) => event.stopPropagation()}
					>
						<h2 id="home-delete-title" className={styles.dialogTitle}>
							{te("openProjectDialog.deleteProject")}
						</h2>
						<p className={styles.dialogMessage}>
							<strong>{deleteTarget.project.title}</strong>
						</p>
						{deleteTarget.recordings && deleteTarget.recordings.count > 0 ? (
							deleteTarget.trashFailed ? (
								<p className={`${styles.dialogHint} ${styles.dialogWarn}`}>
									{te(
										recycleBin
											? "openProjectDialog.recycleFailed"
											: "openProjectDialog.trashFailed",
									)}
								</p>
							) : (
								<label className={styles.dialogCheck}>
									<input
										type="checkbox"
										checked={deleteTarget.trashRecordings}
										onChange={(event) =>
											setDeleteTarget((prev) =>
												prev ? { ...prev, trashRecordings: event.target.checked } : prev,
											)
										}
									/>
									<span>
										{te(
											recycleBin ? "openProjectDialog.alsoRecycle" : "openProjectDialog.alsoTrash",
											{ size: formatBytes(deleteTarget.recordings.sizeBytes) },
										)}
									</span>
								</label>
							)
						) : null}
						{deleteTarget.recordings && deleteTarget.recordings.keptFor.length > 0 ? (
							<p className={styles.dialogHint}>
								{te("openProjectDialog.recordingsKeptFor", {
									projects: deleteTarget.recordings.keptFor.join(", "),
								})}
							</p>
						) : null}
						{deleteTarget.recordings && deleteTarget.recordings.unreadable > 0 ? (
							<p className={styles.dialogHint}>
								{te("openProjectDialog.recordingsKeptUnreadable")}
							</p>
						) : null}
						<div className={styles.dialogActions}>
							<button
								type="button"
								className={styles.dialogCancel}
								disabled={deleteTarget.deleting}
								onClick={() => setDeleteTarget(null)}
							>
								{tc("actions.cancel")}
							</button>
							<button
								type="button"
								className={styles.dialogDelete}
								disabled={deleteTarget.deleting || deleteTarget.loading}
								onClick={() => void confirmDelete()}
							>
								{deleteTarget.trashFailed
									? te("openProjectDialog.deletePermanently")
									: tc("actions.delete")}
							</button>
						</div>
					</div>
				</div>
			) : null}

			{batchDeleteTarget ? (
				<div
					className={styles.dialogBackdrop}
					onClick={() => {
						if (!batchDeleteTarget.deleting) setBatchDeleteTarget(null);
					}}
				>
					<div
						className={styles.dialogCard}
						role="dialog"
						aria-modal="true"
						aria-labelledby="home-batch-delete-title"
						onClick={(event) => event.stopPropagation()}
					>
						<h2 id="home-batch-delete-title" className={styles.dialogTitle}>
							{t("projects.batchDeleteTitle")}
						</h2>
						<p className={styles.dialogMessage}>
							{t("projects.batchDeleteMessage", { count: batchDeleteTarget.projects.length })}
						</p>
						<p className={styles.dialogHint}>{t("projects.batchDeleteKeep")}</p>
						{batchDeleteTarget.recordings && batchDeleteTarget.recordings.count > 0 ? (
							batchDeleteTarget.trashFailed ? (
								<p className={`${styles.dialogHint} ${styles.dialogWarn}`}>
									{te(
										recycleBin
											? "openProjectDialog.recycleFailed"
											: "openProjectDialog.trashFailed",
									)}
								</p>
							) : (
								<label className={styles.dialogCheck}>
									<input
										type="checkbox"
										checked={batchDeleteTarget.trashRecordings}
										onChange={(event) =>
											setBatchDeleteTarget((prev) =>
												prev ? { ...prev, trashRecordings: event.target.checked } : prev,
											)
										}
									/>
									<span>
										{te(
											recycleBin ? "openProjectDialog.alsoRecycle" : "openProjectDialog.alsoTrash",
											{ size: formatBytes(batchDeleteTarget.recordings.sizeBytes) },
										)}
									</span>
								</label>
							)
						) : null}
						{batchDeleteTarget.recordings && batchDeleteTarget.recordings.keptFor.length > 0 ? (
							<p className={styles.dialogHint}>
								{te("openProjectDialog.recordingsKeptFor", {
									projects: batchDeleteTarget.recordings.keptFor.join(", "),
								})}
							</p>
						) : null}
						{batchDeleteTarget.recordings && batchDeleteTarget.recordings.unreadable > 0 ? (
							<p className={styles.dialogHint}>
								{te("openProjectDialog.recordingsKeptUnreadable")}
							</p>
						) : null}
						<div className={styles.dialogActions}>
							<button
								type="button"
								className={styles.dialogCancel}
								disabled={batchDeleteTarget.deleting}
								onClick={() => setBatchDeleteTarget(null)}
							>
								{tc("actions.cancel")}
							</button>
							<button
								type="button"
								className={styles.dialogDelete}
								data-testid="batch-delete-confirm"
								disabled={batchDeleteTarget.deleting || batchDeleteTarget.loading}
								onClick={() => void confirmBatchDelete()}
							>
								{batchDeleteTarget.trashFailed
									? te("openProjectDialog.deletePermanently")
									: tc("actions.delete")}
							</button>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
