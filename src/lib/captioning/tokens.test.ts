import { describe, expect, it } from "vitest";
import { joinCaptionTokens, tokenizeCaptionText } from "./tokens";

describe("tokenizeCaptionText", () => {
	it("splits CJK into one token per character and keeps punctuation attached", () => {
		expect(tokenizeCaptionText("你好，世界。")).toEqual(["你", "好，", "世", "界。"]);
		expect(tokenizeCaptionText("“你好”")).toEqual(["“你", "好”"]);
	});

	it("keeps Latin words whole", () => {
		expect(tokenizeCaptionText("Hello, world!")).toEqual(["Hello,", "world!"]);
	});

	it("separates mixed Chinese and Latin at script boundaries", () => {
		expect(tokenizeCaptionText("关于AI的")).toEqual(["关", "于", "AI", "的"]);
	});
});

describe("joinCaptionTokens", () => {
	it("joins CJK without spaces and Latin words with spaces", () => {
		expect(joinCaptionTokens(["你", "好，", "世", "界。"])).toBe("你好，世界。");
		expect(joinCaptionTokens(["Hello,", "world!"])).toBe("Hello, world!");
		expect(joinCaptionTokens(["关", "于", "AI", "的"])).toBe("关于AI的");
	});
});
