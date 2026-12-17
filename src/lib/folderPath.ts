export type FolderPathParts = {
	/** Everything before the final segment, truncated with an ellipsis when space runs out. */
	head: string;
	/** The separator before the final segment, kept outside the truncating head. */
	separator: string;
	/** The final folder name, always visible and never shrunk. */
	tail: string;
};

/**
 * Splits a folder path so the UI can middle-truncate it: the head may ellipsize,
 * while the separator and final folder name stay pinned in view.
 */
export function splitFolderPath(folderPath: string): FolderPathParts {
	const trimmed = folderPath.length > 1 ? folderPath.replace(/[\\/]+$/, "") : folderPath;
	const slashIndex = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	if (slashIndex < 0) {
		return { head: "", separator: "", tail: trimmed };
	}
	if (slashIndex === 0) {
		return { head: "", separator: trimmed[0] ?? "", tail: trimmed.slice(1) };
	}
	return {
		head: trimmed.slice(0, slashIndex),
		separator: trimmed[slashIndex] ?? "",
		tail: trimmed.slice(slashIndex + 1),
	};
}
