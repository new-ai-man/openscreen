import { describe, expect, it } from "vitest";
import {
	acceptFollowTarget,
	alignFollowTranscript,
	alignFollowWords,
	buildFollowPrompt,
	createFollowStabilityGate,
	detectScriptLanguage,
	estimateFollowRate,
	FOLLOW_BACKWARD_COOLDOWN_MS,
	FOLLOW_CONFIRM_JUMP_TOKENS,
	FOLLOW_CONFIRM_WINDOW_MS,
	getFollowPhoneticKeys,
	tokenizeFollowSpeech,
} from "./notesFollowAlign";

describe("follow-mode speech alignment", () => {
	it("tokenizes Chinese characters individually and Latin words as words", () => {
		expect(tokenizeFollowSpeech("Good Morning 早安!")).toEqual(["good", "morning", "早", "安"]);
	});

	it("advances the cursor to the token after the last matched script token", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天气", 0);
		expect(alignment.nextIndex).toBe(4);
		expect(alignment.matched).toBe(4);
	});

	it("never moves backwards when the transcript repeats earlier text", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天气", 6);
		expect(alignment.nextIndex).toBe(6);
	});

	it("keeps following through a misrecognised word", () => {
		const script = [..."宜早起宜喝一杯温水"];
		// One character is misrecognised; the surrounding matches still carry the alignment.
		const alignment = alignFollowTranscript(script, "宜早骑宜喝一杯", 0);
		expect(alignment.nextIndex).toBeGreaterThanOrEqual(5);
	});

	it("chains matches across several misrecognised characters instead of discarding the chunk", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天汽很坏我们", 0);
		expect(alignment.nextIndex).toBe(8);
	});

	it("catches up when the cursor fell far behind the reader", () => {
		const script = Array.from({ length: 160 }, (_, index) => `w${index}`);
		const alignment = alignFollowTranscript(script, "w80 w81 w82", 0);
		expect(alignment.nextIndex).toBe(83);
	});

	it("ignores unrelated noise instead of jumping", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "嗯嗯啊啊", 0);
		expect(alignment.nextIndex).toBe(0);
	});

	it("matches English words in order", () => {
		const script = ["welcome", "to", "the", "show", "today"];
		const alignment = alignFollowTranscript(script, "welcome to the", 0);
		expect(alignment.nextIndex).toBe(3);
	});

	it("returns the end of the script once the last token is spoken", () => {
		const script = [..."开始吧"];
		const alignment = alignFollowTranscript(script, "开始吧", 0);
		expect(alignment.nextIndex).toBe(3);
	});

	it("matches homophones through pinyin instead of stalling", () => {
		const script = [..."今天天气很好"];
		const alignment = alignFollowTranscript(script, "今天天汽很好", 0);
		expect(alignment.nextIndex).toBe(6);
	});

	it("uses phrase context for polyphonic characters", () => {
		expect(getFollowPhoneticKeys([..."我们开始了"])).toEqual(["wo", "men", "kai", "shi", "le"]);
		expect(getFollowPhoneticKeys(["their", "house"])).toEqual(["t600", "h200"]);
	});

	it("matches similar-sounding Latin words at a lower score than exact ones", () => {
		const script = ["their", "house", "today"];
		const alignment = alignFollowTranscript(script, "there house", 0);
		expect(alignment.nextIndex).toBe(2);
	});

	it("prefers the match near the cursor over a repeated phrase far ahead", () => {
		const filler = Array.from({ length: 40 }, (_, index) => `x${index}`);
		const script = ["前", "言", "开", "始", "吧", ...filler, "开", "始", "吧"];
		const alignment = alignFollowTranscript(script, "开始吧", 0);
		expect(alignment.nextIndex).toBe(5);
	});

	it("does not jump on a single accidental character far ahead", () => {
		const filler = Array.from({ length: 40 }, (_, index) => `x${index}`);
		const script = [..."今天天气很好", ...filler, "嗯"];
		const alignment = alignFollowTranscript(script, "嗯", 0);
		expect(alignment.nextIndex).toBe(0);
	});

	it("recovers when the reader skips ahead and reads a clear phrase", () => {
		const filler = Array.from({ length: 30 }, (_, index) => `x${index}`);
		const script = [..."今天我们开始", ...filler, ..."接下来我们讲第二个部分"];
		const alignment = alignFollowTranscript(script, "接下来我们讲第二个部分", 0);
		expect(alignment.nextIndex).toBe(script.length);
	});

	it("does not advance past a trailing unrecognisable token", () => {
		const script = [..."今天天气很好"];
		const alignment = alignFollowTranscript(script, "今天天气嗯", 0);
		expect(alignment.nextIndex).toBe(4);
	});

	it("maps matched tokens back to their word timings", () => {
		const script = [..."甲乙丙丁"];
		const alignment = alignFollowWords(
			script,
			[
				{ text: "甲", startSec: 0.1, endSec: 0.2 },
				{ text: "乙", startSec: 0.25, endSec: 0.4 },
				{ text: "丙", startSec: 0.45, endSec: 0.6 },
			],
			0,
		);
		expect(alignment.nextIndex).toBe(3);
		expect(alignment.matches.map((match) => match.scriptIndex)).toEqual([0, 1, 2]);
		expect(alignment.matches[1].startSec).toBe(0.25);
		expect(alignment.matches[1].endSec).toBe(0.4);
		expect(alignment.matches.every((match) => match.exact)).toBe(true);
	});

	it("estimates the speaking rate from the newly matched word timings", () => {
		const script = [..."甲乙丙丁"];
		const alignment = alignFollowWords(
			script,
			[
				{ text: "甲", startSec: 0, endSec: 0.25 },
				{ text: "乙", startSec: 0.25, endSec: 0.5 },
				{ text: "丙", startSec: 0.5, endSec: 0.75 },
			],
			0,
		);
		expect(estimateFollowRate(alignment.matches, 0)).toBe(4);
		expect(estimateFollowRate(alignment.matches, 3)).toBeNull();
	});

	it("derives a language hint from scripts with an unambiguous writing system", () => {
		expect(detectScriptLanguage([..."今天天气很好"])).toBe("zh");
		expect(detectScriptLanguage(["こんにちは"])).toBe("ja");
		expect(detectScriptLanguage([..."한국어"])).toBe("ko");
		expect(detectScriptLanguage(["hello", "world"])).toBeUndefined();
		expect(detectScriptLanguage(["hello", ..."今天天气"])).toBe("zh");
	});

	it("recovers far beyond the primary window after the cursor fell behind", () => {
		const filler = Array.from({ length: 320 }, (_, index) => `w${index}`);
		const phrase = [..."今天我们来聊一聊人工智能"];
		const script = [..."前言", ...filler, ...phrase];
		const alignment = alignFollowTranscript(script, "今天我们来聊一聊人工智能", 0);
		expect(alignment.nextIndex).toBe(script.length);
	});

	it("corrects a cursor that ran ahead of the reader when the speech is clearly behind", () => {
		const script = Array.from({ length: 60 }, (_, index) => `w${index}`);
		const alignment = alignFollowTranscript(script, "w20 w21 w22 w23 w24", 30);
		expect(alignment.nextIndex).toBe(25);
	});

	it("does not move backwards on a short repeated phrase", () => {
		const script = [..."今天天气很好我们开始吧"];
		const alignment = alignFollowTranscript(script, "今天天气", 6);
		expect(alignment.nextIndex).toBe(6);
	});

	it("builds an upcoming-script prompt with natural spacing", () => {
		const tokens = ["大", "家", "好", "good", "morning", "早", "安"];
		expect(buildFollowPrompt(tokens, 0)).toBe("大家好 good morning 早安");
		expect(buildFollowPrompt(tokens, 3)).toBe("good morning 早安");
		expect(buildFollowPrompt(tokens, tokens.length)).toBe("");
	});

	it("limits the prompt to a short upcoming window", () => {
		const tokens = Array.from({ length: 60 }, (_, index) => `字${index}`);
		const prompt = buildFollowPrompt(tokens, 10);
		expect(prompt).toContain("字10");
		expect(prompt).not.toContain("字34");
	});

	it("stays on the current copy of a repeated passage when a nearby word is misread", () => {
		const phrase = [..."今天天气很好我们开始"];
		const filler = Array.from({ length: 20 }, (_, index) => `w${index}`);
		const script = [...phrase, ...filler, ...phrase, ..."继续"];
		// Cursor is at 很 (index 4); 号 is a homophone misread of 好.
		const alignment = alignFollowTranscript(script, "很号我们开始", 4);
		expect(alignment.nextIndex).toBe(10);
	});

	it("requires two matching results before accepting a far forward jump", () => {
		const gate = createFollowStabilityGate();
		const target = FOLLOW_CONFIRM_JUMP_TOKENS + 8;
		expect(acceptFollowTarget(gate, 0, target, 0)).toBe(false);
		expect(acceptFollowTarget(gate, 0, target + 1, 300)).toBe(true);

		const gateAfterNormal = createFollowStabilityGate();
		expect(acceptFollowTarget(gateAfterNormal, 0, target, 0)).toBe(false);
		expect(acceptFollowTarget(gateAfterNormal, 0, 2, 100)).toBe(true);
		expect(acceptFollowTarget(gateAfterNormal, 2, target, 200)).toBe(false);

		const gateAfterExpiry = createFollowStabilityGate();
		expect(acceptFollowTarget(gateAfterExpiry, 0, target, 0)).toBe(false);
		expect(acceptFollowTarget(gateAfterExpiry, 0, target, FOLLOW_CONFIRM_WINDOW_MS + 1)).toBe(
			false,
		);
	});

	it("requires confirmation and a cooldown for backward corrections", () => {
		const gate = createFollowStabilityGate();
		expect(acceptFollowTarget(gate, 30, 24, 0)).toBe(false);
		expect(acceptFollowTarget(gate, 30, 25, 500)).toBe(true);
		expect(acceptFollowTarget(gate, 25, 20, 1_000)).toBe(false);
		const afterCooldown = 1_000 + FOLLOW_BACKWARD_COOLDOWN_MS;
		expect(acceptFollowTarget(gate, 25, 20, afterCooldown)).toBe(false);
		expect(acceptFollowTarget(gate, 25, 20, afterCooldown + 300)).toBe(true);
	});
});
