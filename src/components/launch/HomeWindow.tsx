import {
	ArrowLeft,
	ChevronRight,
	Circle,
	Clapperboard,
	FolderOpen,
	Moon,
	PenLine,
	Plus,
	Sparkles,
	Sun,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { RecStage } from "@/components/ai-edition/v4/RecStage";
import { useScopedT } from "@/contexts/I18nContext";
import { useTheme } from "@/hooks/useTheme";
import { nativeBridgeClient } from "@/native";
import type { AiEditionProjectSummary } from "@/native/contracts";
import styles from "./HomeWindow.module.css";

/**
 * The launch panel shown when the app opens: a quiet landing page — start a
 * recording, create or open a project, open the prompter or the AI editor,
 * and pick up a recent project — instead of the floating recording bar.
 * The pre-flight settings live one step in, on the same `RecStage` the
 * editor's Record mode uses.
 */
export function HomeWindow() {
	const t = useScopedT("home");
	const { theme, toggle } = useTheme();
	const [view, setView] = useState<"home" | "setup">("home");
	const [projects, setProjects] = useState<AiEditionProjectSummary[]>([]);

	const refreshProjects = useCallback(() => {
		void nativeBridgeClient.aiEdition
			.listProjects()
			.then((next) => setProjects(next.slice(0, 4)))
			.catch(() => {
				// A missing project index should leave the landing page usable.
			});
	}, []);

	useEffect(() => {
		refreshProjects();
		const onFocus = () => refreshProjects();
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [refreshProjects]);

	const openEditor = (options?: { projectId?: string; intent?: "new" | "open" }) => {
		void window.electronAPI?.switchToEditor?.(options).catch((err) => {
			console.warn("[home] failed to open the editor:", err);
		});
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

	const themeLabel = theme === "dark" ? t("theme.toLight") : t("theme.toDark");

	return (
		<div className={styles.home}>
			<header className={styles.topbar}>
				<button
					type="button"
					className={styles.iconButton}
					aria-label={themeLabel}
					title={themeLabel}
					onClick={toggle}
				>
					{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
				</button>
			</header>

			{view === "setup" ? (
				<main className={`${styles.content} ${styles.contentSetup}`}>
					<div className={styles.setupHeader}>
						<button type="button" className={styles.backButton} onClick={() => setView("home")}>
							<ArrowLeft size={15} />
							<span>{t("setup.back")}</span>
						</button>
						<div>
							<h2 className={styles.setupTitle}>{t("setup.title")}</h2>
							<p className={styles.setupSubtitle}>{t("setup.subtitle")}</p>
						</div>
					</div>
					<div className={styles.setupStage}>
						<RecStage onStartRecording={startRecording} />
					</div>
				</main>
			) : (
				<main className={styles.content}>
					<div className={styles.hero}>
						<div className={styles.logoWrap}>
							<img src="./openscreen.png" alt="" aria-hidden="true" className={styles.logo} />
						</div>
						<h1 className={styles.title}>OpenScreen</h1>
						<p className={styles.subtitle}>{t("brand.subtitle")}</p>

						<div className={styles.actions}>
							<button
								type="button"
								className={`${styles.actionButton} ${styles.primaryAction}`}
								onClick={() => setView("setup")}
							>
								<Circle size={14} className={styles.recordDot} fill="currentColor" />
								<span>{t("actions.startRecording")}</span>
							</button>
							<button
								type="button"
								className={styles.actionButton}
								onClick={() => openEditor({ intent: "new" })}
							>
								<Plus size={15} />
								<span>{t("actions.newProject")}</span>
							</button>
							<button
								type="button"
								className={styles.actionButton}
								onClick={() => openEditor({ intent: "open" })}
							>
								<FolderOpen size={15} />
								<span>{t("actions.openProject")}</span>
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
							<button type="button" className={styles.card} onClick={() => openEditor()}>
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
							<button
								type="button"
								className={styles.recentAll}
								onClick={() => openEditor({ intent: "open" })}
							>
								{t("recent.all")}
							</button>
						</div>
						{projects.length === 0 ? (
							<p className={styles.recentEmpty}>{t("recent.empty")}</p>
						) : (
							<div className={styles.recentGrid}>
								{projects.map((project) => (
									<button
										key={project.id}
										type="button"
										className={styles.projectCard}
										aria-label={t("recent.openProject", { title: project.title })}
										onClick={() => openEditor({ projectId: project.id })}
									>
										<span className={styles.projectThumb} aria-hidden="true">
											<Clapperboard size={22} />
										</span>
										<span className={styles.projectTitle}>{project.title}</span>
										<span className={styles.projectMeta}>
											{new Date(project.updatedAt).toLocaleDateString()}
										</span>
									</button>
								))}
							</div>
						)}
					</section>
				</main>
			)}
		</div>
	);
}
