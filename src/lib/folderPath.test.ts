import { describe, expect, it } from "vitest";
import { splitFolderPath } from "./folderPath";

describe("splitFolderPath", () => {
	it("keeps the final folder name separate from the truncatable head", () => {
		expect(splitFolderPath("/Users/me/Movies/recordings")).toEqual({
			head: "/Users/me/Movies",
			separator: "/",
			tail: "recordings",
		});
		expect(splitFolderPath("D:\\Takes")).toEqual({
			head: "D:",
			separator: "\\",
			tail: "Takes",
		});
	});

	it("ignores trailing separators and handles root or bare names", () => {
		expect(splitFolderPath("/Users/me/recordings/")).toEqual({
			head: "/Users/me",
			separator: "/",
			tail: "recordings",
		});
		expect(splitFolderPath("/")).toEqual({ head: "", separator: "/", tail: "" });
		expect(splitFolderPath("recordings")).toEqual({ head: "", separator: "", tail: "recordings" });
	});
});
