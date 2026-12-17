import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmConfig, LlmConfigStore } from "./llm-config-store";
import { ensureUsableLlmConfig, resetLlmModelValidationCache } from "./llm-model-resolver";

function storeStub(
	config: LlmConfig | null,
	credential = "sk-test",
): LlmConfigStore & {
	setConfig: ReturnType<typeof vi.fn>;
} {
	return {
		getConfig: () => config,
		getCredential: () =>
			credential ? { value: credential, entry: { kind: "api-key", apiKey: credential } } : null,
		setConfig: vi.fn(async (next: LlmConfig) => {
			config = next;
		}),
	} as unknown as LlmConfigStore & { setConfig: ReturnType<typeof vi.fn> };
}

function fetchModels(ids: string[]) {
	return vi.spyOn(globalThis, "fetch").mockResolvedValue(
		new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		}),
	);
}

describe("ensureUsableLlmConfig", () => {
	beforeEach(() => {
		resetLlmModelValidationCache();
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("auto-picks the first live model when the saved OpenAI-compatible model is invalid", async () => {
		const store = storeStub({
			provider: "openai-compatible",
			model: "magpie",
			baseUrl: "http://127.0.0.1:3425/v1",
		});
		const fetchMock = fetchModels(["auto/deepseek-v4.1-flash", "apikeyfan/gpt-6.1-sol"]);

		const resolved = await ensureUsableLlmConfig(store);

		expect(resolved?.model).toBe("auto/deepseek-v4.1-flash");
		expect(store.setConfig).toHaveBeenCalledWith({
			provider: "openai-compatible",
			model: "auto/deepseek-v4.1-flash",
			baseUrl: "http://127.0.0.1:3425/v1",
		});
		expect(fetchMock).toHaveBeenCalledOnce();

		// The repaired model is cached, so a second call does not refetch.
		await ensureUsableLlmConfig(store);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("leaves a valid model alone", async () => {
		const store = storeStub({
			provider: "openai-compatible",
			model: "auto/deepseek-v4.1-flash",
			baseUrl: "http://127.0.0.1:3425/v1",
		});
		fetchModels(["auto/deepseek-v4.1-flash"]);

		const resolved = await ensureUsableLlmConfig(store);

		expect(resolved?.model).toBe("auto/deepseek-v4.1-flash");
		expect(store.setConfig).not.toHaveBeenCalled();
	});

	it("does nothing for other providers or when the server is unreachable", async () => {
		const anthropicStore = storeStub({
			provider: "anthropic",
			model: "claude-haiku-4-5",
		});
		const fetchMock = fetchModels(["unused"]);
		expect((await ensureUsableLlmConfig(anthropicStore))?.model).toBe("claude-haiku-4-5");
		expect(fetchMock).not.toHaveBeenCalled();

		const brokenStore = storeStub({
			provider: "openai-compatible",
			model: "magpie",
			baseUrl: "http://127.0.0.1:1/v1",
		});
		fetchMock.mockRejectedValueOnce(new Error("connection refused"));
		expect((await ensureUsableLlmConfig(brokenStore))?.model).toBe("magpie");
		expect(brokenStore.setConfig).not.toHaveBeenCalled();
	});
});
