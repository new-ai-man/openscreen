import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmConfigStore } from "./llm-config-store";
import { generateTeleprompterScript, getNotesAiStatus } from "./teleprompter-script";

const chatModelMock = vi.hoisted(() => ({
	createOpenScreenChatModel: vi.fn(),
}));

vi.mock("./deep-agent/chat-model", () => ({
	createOpenScreenChatModel: chatModelMock.createOpenScreenChatModel,
	messageContentToText: (content: unknown) =>
		typeof content === "string" ? content : JSON.stringify(content),
}));

function storeWith(overrides: {
	config?: { provider: string; model: string; baseUrl?: string; reasoningEffort?: string } | null;
	credential?: string | null;
}): LlmConfigStore {
	return {
		getConfig: () => overrides.config ?? null,
		getCredential: () =>
			overrides.credential === undefined || overrides.credential === null
				? null
				: { value: overrides.credential, entry: { kind: "api-key", apiKey: overrides.credential } },
	} as unknown as LlmConfigStore;
}

describe("getNotesAiStatus", () => {
	it("reports configured only when a provider, model and credential are present", () => {
		expect(getNotesAiStatus(storeWith({}))).toEqual({ configured: false });
		expect(getNotesAiStatus(storeWith({ config: { provider: "", model: "" } }))).toEqual({
			configured: false,
		});
		expect(getNotesAiStatus(storeWith({ config: { provider: "missing", model: "x" } }))).toEqual({
			configured: false,
		});
		expect(
			getNotesAiStatus(storeWith({ config: { provider: "openai", model: "gpt-4o" } })),
		).toEqual({
			configured: false,
			model: "gpt-4o",
			providerLabel: "OpenAI API",
		});
		expect(
			getNotesAiStatus(
				storeWith({ config: { provider: "openai", model: "gpt-4o" }, credential: "sk-test" }),
			),
		).toEqual({
			configured: true,
			model: "gpt-4o",
			providerLabel: "OpenAI API",
		});
	});
});

describe("generateTeleprompterScript", () => {
	beforeEach(() => {
		chatModelMock.createOpenScreenChatModel.mockReset();
	});

	it("rejects an empty prompt without touching the model", async () => {
		const result = await generateTeleprompterScript(storeWith({}), { prompt: "   " });
		expect(result.success).toBe(false);
		expect(chatModelMock.createOpenScreenChatModel).not.toHaveBeenCalled();
	});

	it("reports missing configuration and credentials", async () => {
		const missingConfig = await generateTeleprompterScript(storeWith({}), { prompt: "intro" });
		expect(missingConfig).toMatchObject({ success: false });
		expect(missingConfig.error).toContain("No LLM provider");

		const missingKey = await generateTeleprompterScript(
			storeWith({ config: { provider: "openai", model: "gpt-4o" } }),
			{ prompt: "intro" },
		);
		expect(missingKey).toMatchObject({ success: false });
		expect(missingKey.error).toContain("No API key");
	});

	it("generates and strips code fences from the reply", async () => {
		const invoke = vi.fn().mockResolvedValue({ content: "```\nHello there\nSecond line\n```" });
		chatModelMock.createOpenScreenChatModel.mockResolvedValue({ invoke });

		const result = await generateTeleprompterScript(
			storeWith({ config: { provider: "openai", model: "gpt-4o" }, credential: "sk-test" }),
			{ prompt: "intro", locale: "zh-CN" },
		);

		expect(result).toEqual({ success: true, script: "Hello there\nSecond line" });
		expect(chatModelMock.createOpenScreenChatModel).toHaveBeenCalledWith({
			provider: "openai",
			model: "gpt-4o",
			apiKey: "sk-test",
			baseUrl: undefined,
			reasoningEffort: undefined,
		});
		expect(invoke).toHaveBeenCalledOnce();
	});

	it("reports an empty reply and provider errors", async () => {
		chatModelMock.createOpenScreenChatModel.mockResolvedValue({
			invoke: vi.fn().mockResolvedValue({ content: "   " }),
		});
		const empty = await generateTeleprompterScript(
			storeWith({ config: { provider: "openai", model: "gpt-4o" }, credential: "sk-test" }),
			{ prompt: "intro" },
		);
		expect(empty).toEqual({ success: false, error: "The model returned an empty script." });

		chatModelMock.createOpenScreenChatModel.mockRejectedValue(new Error("network down"));
		const failed = await generateTeleprompterScript(
			storeWith({ config: { provider: "openai", model: "gpt-4o" }, credential: "sk-test" }),
			{ prompt: "intro" },
		);
		expect(failed).toEqual({ success: false, error: "network down" });
	});
});
