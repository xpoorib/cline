import { resolve } from "node:path";
import type { SessionHistoryRecord, SessionSearchHit } from "@cline/core";
import {
	exportHistorySession,
	type HistoryExportFormat,
	inferHistoryExportFormatFromPath,
	parseHistoryExportFormat,
} from "../session/history-export";
import {
	deleteSession,
	listSessions,
	searchSessions,
	updateSession,
} from "../session/session";
import { resolveWorkspaceRoot } from "../utils/helpers";
import { formatHistoryListLine } from "../utils/history-format";
import { c, formatUsd, writeln } from "../utils/output";
import type { CliOutputMode } from "../utils/types";
import { shouldShowCliUsageCost } from "../utils/usage-cost-display";

export {
	formatCheckpointDetail,
	formatHistoryListLine,
	mergeHistoryStatusRows,
} from "../utils/history-format";

type HistoryIo = {
	writeln: (text?: string) => void;
	writeErr: (text: string) => void;
};

export interface HistoryModelBreakdownEntry {
	provider: string;
	model: string;
	key: string;
	sessions: number;
	totalCost: number;
	sharePercent: number;
}

export interface HistoryWorkspaceBreakdownEntry {
	workspaceRoot: string;
	sessions: number;
	totalCost: number;
}

export interface HistoryStatsSummary {
	totalSessions: number;
	windowDays?: number;
	workspaceFilter?: string;
	byStatus: {
		completed: number;
		failed: number;
		idle: number;
		running: number;
		other: number;
	};
	totalCost: number;
	sessionsWithCheckpoints: number;
	forkedSessions: number;
	oldestStartedAt?: string;
	newestStartedAt?: string;
	byModel: HistoryModelBreakdownEntry[];
	byWorkspace: HistoryWorkspaceBreakdownEntry[];
}

async function runHistoryDelete(
	sessionId: string | undefined,
	outputMode: CliOutputMode,
	io: HistoryIo,
): Promise<number> {
	if (!sessionId) {
		io.writeErr("history delete requires --session-id <id>");
		return 1;
	}

	try {
		const result = await deleteSession(sessionId);
		if (outputMode === "json") {
			process.stdout.write(JSON.stringify(result));
			return result.deleted ? 0 : 1;
		}
		if (result.deleted) {
			io.writeln(`Deleted session ${sessionId}`);
			return 0;
		}
		io.writeErr(`Session ${sessionId} not found`);
		return 1;
	} catch (error) {
		io.writeErr(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

async function runHistoryUpdate(
	sessionId: string | undefined,
	prompt: string | undefined,
	title: string | undefined,
	metadataStr: string | undefined,
	outputMode: CliOutputMode,
	io: HistoryIo,
): Promise<number> {
	if (!sessionId) {
		io.writeErr("history update requires --session-id <id>");
		return 1;
	}

	let metadata: Record<string, unknown> | undefined;
	if (metadataStr) {
		try {
			metadata = JSON.parse(metadataStr);
		} catch (error) {
			io.writeErr(
				`Invalid metadata JSON: ${error instanceof Error ? error.message : String(error)}`,
			);
			return 1;
		}
	}
	if (title !== undefined) {
		if (metadata) {
			delete metadata.title;
		}
	}
	if (metadata && Object.keys(metadata).length === 0) {
		metadata = undefined;
	}

	if (prompt === undefined && metadata === undefined && title === undefined) {
		io.writeErr(
			"history update requires --prompt <text>, --title <text>, or --metadata <json>",
		);
		return 1;
	}

	try {
		const result = await updateSession(sessionId, { prompt, metadata, title });
		if (outputMode === "json") {
			process.stdout.write(JSON.stringify(result));
			return result.updated ? 0 : 1;
		}
		if (result.updated) {
			io.writeln(`Updated session ${sessionId}`);
			return 0;
		}
		io.writeErr(`Session ${sessionId} not found`);
		return 1;
	} catch (error) {
		io.writeErr(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

async function runHistoryExport(
	sessionId: string | undefined,
	outputPath: string | undefined,
	outputMode: CliOutputMode,
	io: HistoryIo,
	rawFormat?: string,
): Promise<number> {
	if (!sessionId) {
		io.writeErr("history export requires <session-id>");
		return 1;
	}

	let format: HistoryExportFormat = "html";
	if (rawFormat !== undefined) {
		const parsed = parseHistoryExportFormat(rawFormat);
		if (!parsed) {
			io.writeErr(
				`Invalid export format "${rawFormat}" (expected "html", "md", or "json")`,
			);
			return 1;
		}
		format = parsed;
	} else {
		format = inferHistoryExportFormatFromPath(outputPath) ?? "html";
	}

	try {
		const targetPath = await exportHistorySession({
			sessionId,
			format,
			outputPath,
		});

		if (outputMode === "json") {
			process.stdout.write(
				JSON.stringify({
					sessionId,
					...(rawFormat !== undefined ? { format } : {}),
					outputPath: targetPath,
				}),
			);
			return 0;
		}

		io.writeln(`Exported to ${targetPath}`);
		return 0;
	} catch (error) {
		io.writeErr(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

export async function runHistoryList(input: {
	limit: number;
	outputMode: CliOutputMode;
	workspaceRoot?: string;
	io?: HistoryIo;
}): Promise<number> {
	const io = input.io ?? {
		writeln,
		writeErr: (text: string) => process.stderr.write(`${text}\n`),
	};
	const limit = Number.isFinite(input.limit) ? input.limit : 50;

	let rows = await listSessions(limit, {
		...(input.workspaceRoot !== undefined
			? { workspaceRoot: input.workspaceRoot }
			: {}),
		hydrate: input.outputMode !== "json",
	});
	if (input.workspaceRoot?.trim()) {
		const normalizedRoot = resolve(input.workspaceRoot.trim());
		rows = rows.filter(
			(row) =>
				row.workspaceRoot && resolve(row.workspaceRoot) === normalizedRoot,
		);
	}
	if (rows.length === 0) {
		if (input.outputMode === "json") {
			process.stdout.write(JSON.stringify([]));
		} else {
			io.writeln("No history found.");
		}
		return 0;
	}

	if (input.outputMode === "json") {
		process.stdout.write(JSON.stringify(rows));
		return 0;
	}

	for (const row of rows) {
		io.writeln(formatHistoryListLine(row));
	}
	return 0;
}

function formatSearchTimestamp(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return iso;
	}
	return date.toISOString().slice(0, 16).replace("T", " ");
}

function highlightSearchSnippet(snippet: string): string {
	return snippet.replace(
		/\[([^\]]+)\]/g,
		(_, match: string) => `${c.bold}${c.yellow}${match}${c.reset}`,
	);
}

export function formatHistorySearchHit(hit: SessionSearchHit): string {
	const ts = formatSearchTimestamp(hit.startedAt);
	const header = `${c.dim}${ts}${c.reset}  ${c.cyan}${hit.sessionId}${c.reset}  ${c.dim}[${hit.role}]${c.reset}  ${c.bold}${hit.title}${c.reset}`;
	const snippet = hit.snippet.trim();
	if (!snippet) {
		return header;
	}
	return `${header}\n  ${highlightSearchSnippet(snippet)}`;
}

export async function runHistorySearch(input: {
	query: string;
	limit?: number;
	workspaceRoot?: string;
	here?: boolean;
	outputMode: CliOutputMode;
	io?: HistoryIo;
}): Promise<number> {
	const io = input.io ?? {
		writeln,
		writeErr: (text: string) => process.stderr.write(`${text}\n`),
	};
	const query = input.query.trim();
	if (!query) {
		io.writeErr("history search requires a non-empty <query>");
		return 1;
	}
	const limit =
		input.limit !== undefined && Number.isFinite(input.limit) && input.limit > 0
			? Math.trunc(input.limit)
			: 20;
	const workspaceRoot = input.workspaceRoot?.trim()
		? resolve(input.workspaceRoot.trim())
		: input.here
			? resolveWorkspaceRoot(process.cwd())
			: undefined;

	try {
		const hits = await searchSessions(query, { limit, workspaceRoot });
		if (input.outputMode === "json") {
			process.stdout.write(JSON.stringify(hits));
			return 0;
		}
		if (hits.length === 0) {
			io.writeln(`No matching sessions found for "${query}".`);
			return 0;
		}
		io.writeln(
			`${c.bold}Found ${hits.length} matching session${hits.length === 1 ? "" : "s"} for "${query}":${c.reset}`,
		);
		for (const hit of hits) {
			io.writeln(formatHistorySearchHit(hit));
		}
		io.writeln(
			`${c.dim}Tip: Resume a session with "cline --id <session-id>" or export with "cline history export <session-id> -f md"${c.reset}`,
		);
		return 0;
	} catch (error) {
		io.writeErr(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

export function computeHistoryStats(
	rows: SessionHistoryRecord[],
	options?: {
		windowDays?: number;
		workspaceRoot?: string;
		nowMs?: number;
	},
): HistoryStatsSummary {
	const nowMs = options?.nowMs ?? Date.now();
	const windowDays =
		options?.windowDays !== undefined &&
		Number.isFinite(options.windowDays) &&
		options.windowDays > 0
			? options.windowDays
			: undefined;
	const cutoffMs =
		windowDays !== undefined ? nowMs - windowDays * 86_400_000 : undefined;
	const workspaceFilter = options?.workspaceRoot?.trim()
		? resolve(options.workspaceRoot.trim())
		: undefined;

	const filtered = rows.filter((row) => {
		if (workspaceFilter) {
			if (
				!row.workspaceRoot ||
				resolve(row.workspaceRoot) !== workspaceFilter
			) {
				return false;
			}
		}
		if (cutoffMs !== undefined) {
			const startedMs = Date.parse(row.startedAt);
			if (Number.isFinite(startedMs) && startedMs < cutoffMs) {
				return false;
			}
		}
		return true;
	});

	const byStatus = {
		completed: 0,
		failed: 0,
		idle: 0,
		running: 0,
		other: 0,
	};
	let totalCost = 0;
	let sessionsWithCheckpoints = 0;
	let forkedSessions = 0;
	let oldestStartedAt: string | undefined;
	let newestStartedAt: string | undefined;

	const modelMap = new Map<
		string,
		{ provider: string; model: string; sessions: number; totalCost: number }
	>();
	const workspaceMap = new Map<
		string,
		{ workspaceRoot: string; sessions: number; totalCost: number }
	>();

	for (const row of filtered) {
		const status = row.status?.trim().toLowerCase() ?? "";
		if (status === "completed") byStatus.completed++;
		else if (status === "failed" || status === "error") byStatus.failed++;
		else if (status === "idle") byStatus.idle++;
		else if (status === "running") byStatus.running++;
		else byStatus.other++;

		const rawCost = row.metadata?.totalCost;
		const rowCost =
			shouldShowCliUsageCost(row.provider) &&
			typeof rawCost === "number" &&
			Number.isFinite(rawCost) &&
			rawCost > 0
				? rawCost
				: 0;
		totalCost += rowCost;

		const checkpointCount = row.metadata?.checkpoint?.history?.length ?? 0;
		if (checkpointCount > 0) {
			sessionsWithCheckpoints++;
		}
		const fork = row.metadata?.fork;
		if (typeof fork === "object" && fork !== null && !Array.isArray(fork)) {
			forkedSessions++;
		}

		if (row.startedAt) {
			if (!oldestStartedAt || row.startedAt < oldestStartedAt) {
				oldestStartedAt = row.startedAt;
			}
			if (!newestStartedAt || row.startedAt > newestStartedAt) {
				newestStartedAt = row.startedAt;
			}
		}

		const provider = row.provider?.trim() || "unknown";
		const model = row.model?.trim() || "unknown";
		const modelKey = `${provider}:${model}`;
		const existingModel = modelMap.get(modelKey) ?? {
			provider,
			model,
			sessions: 0,
			totalCost: 0,
		};
		existingModel.sessions++;
		existingModel.totalCost += rowCost;
		modelMap.set(modelKey, existingModel);

		const ws = row.workspaceRoot?.trim() || "(unknown)";
		const existingWs = workspaceMap.get(ws) ?? {
			workspaceRoot: ws,
			sessions: 0,
			totalCost: 0,
		};
		existingWs.sessions++;
		existingWs.totalCost += rowCost;
		workspaceMap.set(ws, existingWs);
	}

	const totalSessions = filtered.length;
	const byModel: HistoryModelBreakdownEntry[] = [...modelMap.entries()]
		.map(([key, entry]) => ({
			key,
			provider: entry.provider,
			model: entry.model,
			sessions: entry.sessions,
			totalCost: Number(entry.totalCost.toFixed(6)),
			sharePercent:
				totalSessions > 0
					? Number(((entry.sessions / totalSessions) * 100).toFixed(1))
					: 0,
		}))
		.sort(
			(a, b) =>
				b.sessions - a.sessions ||
				b.totalCost - a.totalCost ||
				a.key.localeCompare(b.key),
		);

	const byWorkspace: HistoryWorkspaceBreakdownEntry[] = [
		...workspaceMap.values(),
	]
		.map((entry) => ({
			workspaceRoot: entry.workspaceRoot,
			sessions: entry.sessions,
			totalCost: Number(entry.totalCost.toFixed(6)),
		}))
		.sort(
			(a, b) =>
				b.sessions - a.sessions ||
				b.totalCost - a.totalCost ||
				a.workspaceRoot.localeCompare(b.workspaceRoot),
		);

	return {
		totalSessions,
		...(windowDays !== undefined ? { windowDays } : {}),
		...(workspaceFilter !== undefined ? { workspaceFilter } : {}),
		byStatus,
		totalCost: Number(totalCost.toFixed(6)),
		sessionsWithCheckpoints,
		forkedSessions,
		...(oldestStartedAt ? { oldestStartedAt } : {}),
		...(newestStartedAt ? { newestStartedAt } : {}),
		byModel,
		byWorkspace,
	};
}

export async function runHistoryStats(input: {
	limit?: number;
	days?: number;
	workspaceRoot?: string;
	here?: boolean;
	outputMode: CliOutputMode;
	io?: HistoryIo;
}): Promise<number> {
	const io = input.io ?? {
		writeln,
		writeErr: (text: string) => process.stderr.write(`${text}\n`),
	};
	if (
		input.days !== undefined &&
		(!Number.isFinite(input.days) || input.days <= 0)
	) {
		io.writeErr("history stats --days must be a positive number");
		return 1;
	}
	const limit =
		input.limit !== undefined && Number.isFinite(input.limit) && input.limit > 0
			? Math.trunc(input.limit)
			: 500;
	const workspaceRoot = input.workspaceRoot?.trim()
		? resolve(input.workspaceRoot.trim())
		: input.here
			? resolveWorkspaceRoot(process.cwd())
			: undefined;

	try {
		const rows = await listSessions(limit, { hydrate: true });
		const summary = computeHistoryStats(rows, {
			windowDays: input.days,
			workspaceRoot,
		});

		if (input.outputMode === "json") {
			process.stdout.write(JSON.stringify(summary));
			return 0;
		}

		if (summary.totalSessions === 0) {
			io.writeln("No session history found for the selected filter.");
			return 0;
		}

		const scopeParts: string[] = [];
		if (summary.windowDays !== undefined) {
			scopeParts.push(`last ${summary.windowDays}d`);
		}
		if (summary.workspaceFilter) {
			scopeParts.push(summary.workspaceFilter);
		}
		const scopeLabel =
			scopeParts.length > 0 ? ` (${scopeParts.join(", ")})` : "";

		io.writeln(`${c.bold}Session History Analytics${scopeLabel}${c.reset}`);
		io.writeln(
			`  Sessions:    ${summary.totalSessions} total (${c.green}${summary.byStatus.completed} completed${c.reset}, ${summary.byStatus.idle} idle, ${summary.byStatus.failed > 0 ? `${c.red}${summary.byStatus.failed} failed${c.reset}` : "0 failed"}${summary.byStatus.running > 0 ? `, ${c.cyan}${summary.byStatus.running} running${c.reset}` : ""})`,
		);
		io.writeln(`  Total Cost:  ${formatUsd(summary.totalCost, 4)}`);
		io.writeln(
			`  Checkpoints: ${summary.sessionsWithCheckpoints} session${summary.sessionsWithCheckpoints === 1 ? "" : "s"} | Forks: ${summary.forkedSessions}`,
		);

		if (summary.byModel.length > 0) {
			io.writeln("");
			io.writeln(`${c.bold}By Model:${c.reset}`);
			for (const entry of summary.byModel.slice(0, 10)) {
				const costPart =
					entry.totalCost > 0 ? `  ${formatUsd(entry.totalCost, 4)}` : "";
				io.writeln(
					`  ${entry.key.padEnd(36)} ${String(entry.sessions).padStart(4)} (${entry.sharePercent.toFixed(1)}%)${costPart}`,
				);
			}
		}

		if (summary.byWorkspace.length > 0) {
			io.writeln("");
			io.writeln(`${c.bold}Top Workspaces:${c.reset}`);
			for (const entry of summary.byWorkspace.slice(0, 5)) {
				const costPart =
					entry.totalCost > 0 ? `  ${formatUsd(entry.totalCost, 4)}` : "";
				io.writeln(
					`  ${entry.workspaceRoot} — ${entry.sessions} session${entry.sessions === 1 ? "" : "s"}${costPart}`,
				);
			}
		}

		return 0;
	} catch (error) {
		io.writeErr(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

export { runHistoryDelete, runHistoryExport, runHistoryUpdate };
