// Agent tool layer (P1.1/P1.2): the zod argument schemas — the single source of
// truth, shared with the LangChain `tool()`s built in `deep-agent/service.ts` —
// plus the executor that validates arguments and applies each tool against an
// AxcutDocument snapshot. Pure — no IPC, no fs. The chat-service tool loop owns
// checkpoints and persistence; this module only knows how to turn
// (document, toolName, argsJson) into a new document.
//
// Read tools return JSON the model can reason over; write tools return the
// mutated document plus a human-readable summary line for the chat panel
// ("applied: added trim 0:02.1 – 0:02.4").
//
// The PROSE the model reads lives in `TOOL_DESCRIPTIONS` (deep-agent/service.ts)
// — not here. This header used to claim the file held "the JSON-schema tool
// definitions fed to the LLM as tools[]", which stopped being true when the
// deep-agent landed and stayed on the page for a whole release; the specs it
// described are gone (see `MUTATING_TOOL_NAMES`).

export type {
	AgentToolOptions,
	AutoZoomPlan,
	CursorTelemetryContext,
	CursorTelemetryLoad,
} from "./agent-tools-context";
export {
	AGENT_EDITS_SETTING,
	consentRequired,
	resolveCursorAssetId,
} from "./agent-tools-context";
export { executeAgentTool } from "./agent-tools-executor";
export type { AgentToolExecution } from "./agent-tools-helpers";
export {
	addAnnotationArgs,
	addAudioArgs,
	addAutoZoomsArgs,
	addCameraFullscreenArgs,
	addEffectArgs,
	addLayoutChangeArgs,
	addSpeedArgs,
	addTrimArgs,
	addTrimsArgs,
	addZoomArgs,
	addZoomsArgs,
	applyEditPlanArgs,
	cleanupCaptionsArgs,
	duplicateClipArgs,
	getCursorTrackArgs,
	getEffectArgs,
	getTranscriptArgs,
	getTranscriptWordsArgs,
	importSubtitlesArgs,
	insertClipArgs,
	isMutatingTool,
	MUTATING_TOOL_NAMES,
	moveClipArgs,
	moveLayoutBoundaryArgs,
	OPENSCREEN_TOOL_NAMES,
	PHANTOM_TOOL_NAMES,
	proposeChaptersArgs,
	proposeEditPlanArgs,
	removeClipArgs,
	removeModifierArgs,
	removeTrimArgs,
	removeWordsArgs,
	replaceTimelineArgs,
	setAnnotationArgs,
	setAspectRatioArgs,
	setAudioArgs,
	setCameraFullscreenArgs,
	setChaptersArgs,
	setClipRangeArgs,
	setEffectArgs,
	setEffectDefinitionArgs,
	setLayoutPresetArgs,
	setSpeedArgs,
	setTrimArgs,
	setWordTextArgs,
	setZoomArgs,
} from "./agent-tools-schemas";
export {
	documentSnapshotForModel,
	effectImageToStore,
	shaderEffectCheckLookup,
	shaderEffectToCheck,
} from "./agent-tools-snapshot";
