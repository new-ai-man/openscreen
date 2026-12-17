export interface NotesAiStatus {
	configured: boolean;
	model?: string;
	providerLabel?: string;
}

export interface NotesGenerateScriptRequest {
	prompt: string;
	locale?: string;
}

export interface NotesGenerateScriptResult {
	success: boolean;
	script?: string;
	error?: string;
}
