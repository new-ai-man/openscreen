// One-shot teleprompter script generation through the configured chat LLM.
//
// Same shape as caption translation: the teleprompter only needs text, so this
// stays out of the agent tool loop and asks the model for a plain spoken script.
// The renderer owns the note body and writes the reply into it.

import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type {
	NotesAiStatus,
	NotesGenerateScriptRequest,
	NotesGenerateScriptResult,
} from "../../src/lib/notesAi";
import { createOpenScreenChatModel, messageContentToText } from "./deep-agent/chat-model";
import type { LlmConfigStore } from "./llm-config-store";
import { PROVIDER_DEFINITIONS } from "./provider-registry";

const SYSTEM_PROMPT = [
	"You write scripts for a teleprompter.",
	"The user tells you what a video or talk should cover. Write a script that can be read aloud naturally on camera.",
	"",
	"Rules:",
	"- Write in short, spoken sentences and clear paragraphs.",
	"- Reply with the script text only: no title, no markdown, no bullet points, no scene directions, no explanation.",
	"- Aim for roughly 250 to 400 words (about one minute of speech) unless the user asks for another length.",
	"- Write in the same language as the user's request. If that is unclear, use the language of the interface locale provided.",
].join("\n");

export function getNotesAiStatus(store: LlmConfigStore): NotesAiStatus {
	const config = store.getConfig();
	if (!config || !config.provider || !config.model) {
		return { configured: false };
	}

	const definition = PROVIDER_DEFINITIONS.find((entry) => entry.id === config.provider);
	if (!definition) {
		return { configured: false };
	}

	const credential = store.getCredential(definition.id, definition.envKeys);
	if (!credential?.value) {
		return { configured: false, model: config.model, providerLabel: definition.label };
	}

	return {
		configured: true,
		model: config.model,
		providerLabel: definition.label,
	};
}

function stripCodeFence(text: string): string {
	return text
		.replace(/^```[a-z]*\s*/i, "")
		.replace(/\s*```$/, "")
		.trim();
}

export async function generateTeleprompterScript(
	store: LlmConfigStore,
	request: NotesGenerateScriptRequest,
): Promise<NotesGenerateScriptResult> {
	const prompt = typeof request?.prompt === "string" ? request.prompt.trim() : "";
	if (!prompt) {
		return { success: false, error: "Describe what the script should be about." };
	}

	const config = store.getConfig();
	if (!config || !config.provider || !config.model) {
		return {
			success: false,
			error: "No LLM provider configured. Open Settings → AI to configure.",
		};
	}

	const definition = PROVIDER_DEFINITIONS.find((entry) => entry.id === config.provider);
	if (!definition) {
		return { success: false, error: `Unknown provider: ${config.provider}` };
	}

	const credential = store.getCredential(definition.id, definition.envKeys);
	if (!credential?.value) {
		return {
			success: false,
			error: `No API key for ${definition.label}. Add one in Settings → AI.`,
		};
	}

	try {
		const model = await createOpenScreenChatModel({
			provider: config.provider,
			model: config.model,
			apiKey: credential.value,
			baseUrl: config.baseUrl,
			reasoningEffort: config.reasoningEffort,
		});

		const localeHint = request.locale ? `\n\nInterface locale: ${request.locale}.` : "";
		const result = await model.invoke([
			new SystemMessage(SYSTEM_PROMPT),
			new HumanMessage(`What the script should be about:\n${prompt}${localeHint}`),
		]);

		const script = stripCodeFence(messageContentToText(result.content));
		if (!script) {
			return { success: false, error: "The model returned an empty script." };
		}

		return { success: true, script };
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}
