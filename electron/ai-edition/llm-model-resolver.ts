// Keeps the active provider config usable before a chat turn or snapshot is read.
//
// OpenAI-compatible servers (local routers like Magpie, Ollama, LM Studio) do not
// have a fixed default model in the registry: the user picks one from the live
// `/models` list. If the saved config still carries an empty model, or a stale /
// invalid one (e.g. "magpie" after switching base URLs), every request fails with
// the upstream's raw error. Resolve it against the live list and persist the first
// valid model instead.

import type { LlmConfig, LlmConfigStore } from "./llm-config-store";
import { listOpenAiCompatibleModels } from "./llm-provider-auth";
import { PROVIDER_DEFINITIONS } from "./provider-registry";

const VALIDATION_TTL_MS = 60_000;
const validatedAt = new Map<string, number>();

/** Test helper: drop cached model-list validations between tests. */
export function resetLlmModelValidationCache(): void {
	validatedAt.clear();
}

function cacheKey(baseUrl: string, model: string, credential: string): string {
	return `${baseUrl}\n${model}\n${credential.length}`;
}

export async function ensureUsableLlmConfig(store: LlmConfigStore): Promise<LlmConfig | null> {
	const config = store.getConfig();
	if (!config) return null;
	if (config.provider !== "openai-compatible") return config;
	const baseUrl = config.baseUrl?.trim();
	if (!baseUrl) return config;

	const def = PROVIDER_DEFINITIONS.find((entry) => entry.id === "openai-compatible");
	const credential = store.getCredential("openai-compatible", def?.envKeys ?? []);
	if (!credential) return config;

	const currentModel = config.model?.trim() ?? "";
	const key = cacheKey(baseUrl, currentModel, credential.value);
	const now = Date.now();
	if (now - (validatedAt.get(key) ?? 0) < VALIDATION_TTL_MS) {
		return config;
	}

	try {
		const models = await listOpenAiCompatibleModels(baseUrl, credential.value);
		if (models.length === 0) return config;
		if (currentModel && models.includes(currentModel)) {
			validatedAt.set(key, now);
			return config;
		}
		const fallback = models[0];
		const repaired: LlmConfig = { ...config, provider: "openai-compatible", model: fallback };
		await store.setConfig(repaired);
		validatedAt.set(cacheKey(baseUrl, fallback, credential.value), now);
		console.log(`[ai] model "${config.model}" is not offered by ${baseUrl}; using "${fallback}"`);
		return repaired;
	} catch (error) {
		// Server offline or no /models endpoint: leave the config untouched; the
		// request itself will surface a concise error if the model is wrong.
		console.warn(
			`[ai] could not verify model "${config.model}" at ${baseUrl}:`,
			error instanceof Error ? error.message : String(error),
		);
		return config;
	}
}
