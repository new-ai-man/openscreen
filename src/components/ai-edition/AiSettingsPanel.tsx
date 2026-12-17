import { useRef, useState } from "react";
import { toast } from "sonner";
import { useEditorDialogActions, useEditorDialogSection } from "@/contexts/EditorDialogsContext";
import { useScopedT } from "@/contexts/I18nContext";
import { nativeBridgeClient } from "@/native";
import type { AiEditionLlmSnapshot } from "@/native/contracts";
import styles from "./AiSettingsPanel.module.css";
import { McpServerSettings } from "./McpServerSettings";
import { ModalShell } from "./Modals";
import { ProviderSettingsPanel } from "./ProviderSettings";

export type AiSettingsTab = "builtin" | "external";

/**
 * The shared AI settings surface: built-in model configuration (provider, transcription,
 * agent-edit behaviour) and external AI access (MCP server). Used by the launch page's AI
 * view and by the editor's AI settings dialog, so the two never drift apart.
 */
export function AiSettingsPanel({
	tab: controlledTab,
	onTabChange,
}: {
	tab?: AiSettingsTab;
	onTabChange?: (tab: AiSettingsTab) => void;
}) {
	const t = useScopedT("home");
	const te = useScopedT("editor");
	const [internalTab, setInternalTab] = useState<AiSettingsTab>("builtin");
	const tab = controlledTab ?? internalTab;
	const setTab = (next: AiSettingsTab) => {
		if (controlledTab === undefined) setInternalTab(next);
		onTabChange?.(next);
	};

	const [snapshot, setSnapshot] = useState<AiEditionLlmSnapshot | null>(null);
	const agentEditsAllowed = snapshot?.config ? snapshot.config.allowAgentEdits !== false : false;
	const busyRef = useRef(false);
	const toggleAgentEdits = async () => {
		if (!snapshot?.config || busyRef.current) return;
		busyRef.current = true;
		try {
			await nativeBridgeClient.aiEdition.llmSetConfig({
				...snapshot.config,
				allowAgentEdits: !agentEditsAllowed,
			});
			const next = await nativeBridgeClient.aiEdition.llmGetSnapshot();
			setSnapshot(next);
		} catch (err) {
			console.warn("[ai-settings] failed to update agent edit behaviour:", err);
			toast.error(te("providerSettings.loadFailed"), {
				description: err instanceof Error ? err.message : String(err),
			});
		} finally {
			busyRef.current = false;
		}
	};

	return (
		<div className={styles.root}>
			<div className={styles.tabs} role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "builtin"}
					className={`${styles.tab}${tab === "builtin" ? ` ${styles.tabActive}` : ""}`}
					onClick={() => setTab("builtin")}
				>
					{t("ai.tabs.builtin")}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "external"}
					className={`${styles.tab}${tab === "external" ? ` ${styles.tabActive}` : ""}`}
					onClick={() => setTab("external")}
				>
					{t("ai.tabs.external")}
				</button>
			</div>

			{tab === "builtin" ? (
				<section className={styles.panel}>
					<div className={styles.behaviorRow}>
						<div className={styles.behaviorText}>
							<h3 className={styles.cardTitle}>{te("providerSettings.projectEditsLabel")}</h3>
							<p className={styles.cardHint}>{te("providerSettings.projectEditsHint")}</p>
						</div>
						<label className={styles.behaviorToggle}>
							<span>{te("providerSettings.allowAgentEdits")}</span>
							<button
								type="button"
								role="switch"
								aria-checked={agentEditsAllowed}
								aria-label={te("providerSettings.allowAgentEdits")}
								disabled={!snapshot?.config}
								className={`${styles.switch}${agentEditsAllowed ? ` ${styles.switchOn}` : ""}`}
								onClick={() => void toggleAgentEdits()}
							>
								<span className={styles.switchThumb} />
							</button>
						</label>
					</div>
					<div className={styles.divider} />
					<ProviderSettingsPanel showMcp={false} onSnapshot={setSnapshot} />
				</section>
			) : (
				<section className={styles.panel}>
					<McpServerSettings open />
				</section>
			)}
		</div>
	);
}

/** The editor's AI settings dialog, opened from the app menu and the chat panel. */
export function ProviderSettingsDialog() {
	const te = useScopedT("editor");
	const section = useEditorDialogSection();
	const { closeDialog } = useEditorDialogActions();
	return (
		<ModalShell
			open={section === "providers"}
			onClose={closeDialog}
			title={te("providerSettings.title")}
			subtitle={te("providerSettings.subtitle")}
			wide
		>
			<AiSettingsPanel />
		</ModalShell>
	);
}
