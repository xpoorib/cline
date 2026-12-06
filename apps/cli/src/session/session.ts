import type {
	AgentConfig,
	BasicLogger,
	RuntimeCapabilities,
	RuntimeHostMode,
	SessionHistoryRecord,
	SessionRecord,
	SessionSearchHit,
} from "@cline/core";
import {
	ClineCore,
	listSessionHistoryFromBackend,
	resolveSessionBackend,
	SessionHistorySearchService,
} from "@cline/core";
import {
	formatSessionSearchPreview,
	formatSessionSearchTitle,
} from "@cline/shared";
import {
	createCliMessagesArtifactUploader,
	prepareCliEnterpriseIntegration,
} from "../utils/enterprise";
import { getCliFeatureFlagsService } from "../utils/feature-flags";
import { resolveWorkspaceRoot } from "../utils/helpers";
import { getCliTelemetryService } from "../utils/telemetry";
import type { ConversationHistory } from "./export";

function toSessionRecordLike(
	row: SessionRecord | undefined,
): unknown | undefined {
	return row;
}

export async function createCliCore(options?: {
	capabilities?: RuntimeCapabilities;
	toolPolicies?: AgentConfig["toolPolicies"];
	logger?: BasicLogger;
	backendMode?: RuntimeHostMode;
	forceLocalBackend?: boolean;
	cwd?: string;
	workspaceRoot?: string;
}): Promise<ClineCore> {
	const explicitBackendMode = options?.forceLocalBackend
		? "local"
		: options?.backendMode;
	const cwd = options?.cwd?.trim() || process.cwd();
	const workspaceRoot =
		options?.workspaceRoot?.trim() || resolveWorkspaceRoot(cwd);
	const telemetry = getCliTelemetryService(options?.logger);
	const featureFlags = getCliFeatureFlagsService({
		logger: options?.logger,
		telemetry,
	});
	const core = await ClineCore.create({
		...(explicitBackendMode ? { backendMode: explicitBackendMode } : {}),
		...(options?.forceLocalBackend !== true
			? {
					hub: {
						cwd,
						workspaceRoot,
						clientType: "cli",
						displayName: "Cline CLI",
					},
				}
			: {}),
		capabilities: options?.capabilities,
		telemetry,
		featureFlags,
		logger: options?.logger,
		toolPolicies: options?.toolPolicies,
		messagesArtifactUploader: createCliMessagesArtifactUploader(),
		prepare: prepareCliEnterpriseIntegration,
	});
	// Refresh cached flags without putting PostHog on the CLI startup path.
	void core.featureFlags.poll().catch((error) => {
		options?.logger?.error?.("Error polling CLI feature flags", { error });
	});
	options?.logger?.log("CLI core runtime routing selected", {
		backendMode: explicitBackendMode ?? "env-managed",
		rpcAddress: core.runtimeAddress,
		forceLocalBackend: options?.forceLocalBackend === true,
	});
	return core;
}

async function withCliCore<T>(
	run: (core: ClineCore) => Promise<T>,
	options?: {
		forceLocalBackend?: boolean;
		logger?: BasicLogger;
		cwd?: string;
		workspaceRoot?: string;
	},
): Promise<T> {
	const core = await createCliCore({
		forceLocalBackend: options?.forceLocalBackend,
		logger: options?.logger,
		cwd: options?.cwd,
		workspaceRoot: options?.workspaceRoot,
	});
	try {
		return await run(core);
	} finally {
		await core.dispose("cli_session_helper_dispose");
	}
}

export async function listSessions(
	limit = 50,
	options?: { workspaceRoot?: string; hydrate?: boolean },
): Promise<SessionHistoryRecord[]> {
	const backend = await resolveSessionBackend({
		telemetry: getCliTelemetryService(),
	});
	return await listSessionHistoryFromBackend(backend, {
		limit,
		includeManifestFallback: true,
		hydrate: options?.hydrate ?? false,
		includeSubagents: false,
	});
}

export async function deleteSession(
	sessionId: string,
): Promise<{ deleted: boolean }> {
	return await withCliCore(
		async (core) => ({
			deleted: await core.delete(sessionId),
		}),
		{ forceLocalBackend: true },
	);
}

export async function updateSession(
	sessionId: string,
	updates: {
		prompt?: string | null;
		metadata?: Record<string, unknown> | null;
		title?: string | null;
	},
): Promise<{ updated: boolean }> {
	return await withCliCore(
		async (core) => await core.update(sessionId, updates),
		{ forceLocalBackend: true },
	);
}

export async function getSessionRow(
	sessionId: string,
): Promise<SessionRecord | undefined> {
	const target = sessionId.trim();
	if (!target) {
		return undefined;
	}
	return await withCliCore(
		async (core) => (await core.get(target)) ?? undefined,
		{ forceLocalBackend: true },
	);
}

export async function getLatestSessionRow(): Promise<unknown | undefined> {
	return await withCliCore(
		async (core) => {
			const rows = await core.list(1, { hydrate: false });
			return toSessionRecordLike(rows[0]);
		},
		{ forceLocalBackend: true },
	);
}

export async function handleSessionHookEvent(
	payload: Parameters<ClineCore["ingestHookEvent"]>[0],
): Promise<void> {
	await withCliCore(
		async (core) => {
			await core.ingestHookEvent(payload);
		},
		{ forceLocalBackend: true },
	);
}

export async function readSessionMessagesArtifact(
	sessionId: string,
): Promise<ConversationHistory | undefined> {
	const target = sessionId.trim();
	if (!target) {
		return undefined;
	}
	return await withCliCore(
		async (core) => {
			const [row, messages] = await Promise.all([
				core.get(target),
				core.readMessages(target),
			]);
			if (!row || messages.length === 0) {
				return undefined;
			}
			return {
				version: 1,
				updated_at: row.updatedAt,
				messages: messages as ConversationHistory["messages"],
				sessionId: row.sessionId,
				systemPrompt:
					typeof row.metadata?.systemPrompt === "string"
						? row.metadata.systemPrompt
						: undefined,
			};
		},
		{ forceLocalBackend: true },
	);
}

function extractSearchableMessageText(message: unknown): string {
	if (typeof message === "string") {
		return message;
	}
	if (!message || typeof message !== "object") {
		return "";
	}
	const record = message as Record<string, unknown>;
	const content = record.content;
	if (typeof content === "string") {
		return content;
	}
	if (Array.isArray(content)) {
		return content
			.map((block) => {
				if (typeof block === "string") return block;
				if (block && typeof block === "object" && "text" in block) {
					return typeof block.text === "string" ? block.text : "";
				}
				return "";
			})
			.filter(Boolean)
			.join("\n");
	}
	return "";
}

export async function searchSessions(
	query: string,
	options?: { limit?: number; workspaceRoot?: string },
): Promise<SessionSearchHit[]> {
	const trimmedQuery = query.trim();
	if (!trimmedQuery) {
		return [];
	}
	const limit = Math.min(Math.max(Math.trunc(options?.limit ?? 20), 1), 200);
	const workspaceRoot = options?.workspaceRoot?.trim() || undefined;

	return await withCliCore(
		async (core) => {
			const listCombinedSessions = async (max?: number) => {
				const limitToUse = max ?? 100_000;
				const [coreRows, backendRows] = await Promise.all([
					core.list(limitToUse, { hydrate: false }),
					listSessions(limitToUse, { hydrate: false }).catch(() => []),
				]);
				if (!Array.isArray(backendRows) || backendRows.length === 0) {
					return coreRows;
				}
				const seen = new Set(coreRows.map((row) => row.sessionId));
				const merged = [...coreRows];
				for (const row of backendRows) {
					if (row?.sessionId && !seen.has(row.sessionId)) {
						seen.add(row.sessionId);
						merged.push(row);
						if (merged.length >= limitToUse) {
							break;
						}
					}
				}
				return merged;
			};
			const host = {
				listSessions: listCombinedSessions,
				readSessionMessages: (sessionId: string) =>
					core.readMessages(sessionId),
			};
			let searchService = new SessionHistorySearchService(host);
			if (!searchService.isAvailable()) {
				await searchService.dispose();
				searchService = new SessionHistorySearchService(host, {
					dbPath: ":memory:",
				});
			}
			try {
				if (searchService.isAvailable()) {
					await searchService.refreshNow();
					return searchService.search({
						query: trimmedQuery,
						limit,
						workspaceRoot,
					});
				}
			} finally {
				await searchService.dispose();
			}

			// Fallback token scan if SQLite FTS5 is unavailable in the current runtime.
			const tokens = trimmedQuery.toLowerCase().split(/\s+/u).filter(Boolean);
			if (tokens.length === 0) {
				return [];
			}
			const sessions = await core.list(Math.min(limit * 20, 500), {
				hydrate: true,
			});
			const hits: SessionSearchHit[] = [];
			for (const session of sessions) {
				if (workspaceRoot && session.workspaceRoot !== workspaceRoot) {
					continue;
				}
				const rawTitle =
					(typeof session.metadata?.title === "string" &&
						session.metadata.title.trim()) ||
					session.prompt ||
					session.sessionId;
				const title = formatSessionSearchTitle(rawTitle) || session.sessionId;
				const messages = await core
					.readMessages(session.sessionId)
					.catch(() => []);
				let matchedRole = "session";
				let matchedText = `${title}\n${session.prompt ?? ""}`;
				let matchedOrdinal = -1;
				let found = tokens.every((token) =>
					matchedText.toLowerCase().includes(token),
				);
				if (!found) {
					for (let i = 0; i < messages.length; i++) {
						const msg = messages[i];
						const text = extractSearchableMessageText(msg);
						if (
							text &&
							tokens.every((token) => text.toLowerCase().includes(token))
						) {
							found = true;
							matchedRole =
								typeof msg?.role === "string" ? msg.role : "unknown";
							matchedText = text;
							matchedOrdinal = i;
							break;
						}
					}
				}
				if (found) {
					hits.push({
						sessionId: session.sessionId,
						documentId: `${session.sessionId}:${matchedOrdinal < 0 ? "metadata" : matchedOrdinal}`,
						ordinal: matchedOrdinal,
						role: matchedRole,
						startedAt: session.startedAt,
						workspaceRoot: session.workspaceRoot,
						title,
						snippet: formatSessionSearchPreview(matchedRole, matchedText),
						score: 0,
					});
					if (hits.length >= limit) {
						break;
					}
				}
			}
			return hits;
		},
		{ forceLocalBackend: true },
	);
}
