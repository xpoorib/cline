import type { Command } from "commander";
import type { TuiStartupTarget } from "../tui/types";
import { resolveWorkspaceRoot } from "../utils/helpers";
import type { CliOutputMode } from "../utils/types";
import {
	runHistoryDelete,
	runHistoryExport,
	runHistoryList,
	runHistorySearch,
	runHistoryStats,
	runHistoryUpdate,
} from "./history";

type HistoryCommandIo = {
	writeln: (text?: string) => void;
	writeErr: (text: string) => void;
};

type RegisterHistoryCommandOptions = {
	program: Command;
	io: HistoryCommandIo;
	setExitCode: (code: number) => void;
	setStartupTarget: (target: TuiStartupTarget) => void;
	isInteractiveTTY?: () => boolean;
};

function resolveHistoryOutputMode(
	program: Command,
	historyCmd: Command,
	subCmd?: Command,
): CliOutputMode {
	return program.opts().json || historyCmd.opts().json || subCmd?.opts().json
		? "json"
		: "text";
}

function resolveSharedHistoryOption<T>(
	historyCmd: Command,
	subCmd: Command,
	key: string,
	fallback: T,
): T {
	if (subCmd.getOptionValueSource(key) === "cli") {
		return (subCmd.opts() as Record<string, T>)[key] as T;
	}
	if (historyCmd.getOptionValueSource(key) === "cli") {
		return (historyCmd.opts() as Record<string, T>)[key] as T;
	}
	const subVal = (subCmd.opts() as Record<string, T | undefined>)[key];
	return subVal !== undefined ? subVal : fallback;
}

export function registerHistoryCommand({
	program,
	io,
	setExitCode,
	setStartupTarget,
	isInteractiveTTY = () =>
		process.stdin.isTTY === true && process.stdout.isTTY === true,
}: RegisterHistoryCommandOptions): void {
	const historyCmd = program
		.command("history")
		.alias("h")
		.description("List session history or manage saved sessions")
		.option("--json", "Output as JSON")
		.option("--limit <count>", "Maximum number of sessions to show", "50")
		.option("--workspace <path>", "Filter sessions by workspace root")
		.option("--here", "Filter sessions to the current workspace")
		.option("--config <dir>", "configuration directory")
		.action(async () => {
			const opts = historyCmd.opts<{
				limit: string;
				workspace?: string;
				here?: boolean;
			}>();
			const limit = Number.parseInt(opts.limit, 10);
			const outputMode = resolveHistoryOutputMode(program, historyCmd);
			const workspaceRoot = opts.workspace?.trim()
				? opts.workspace.trim()
				: opts.here
					? resolveWorkspaceRoot(process.cwd())
					: undefined;
			if (outputMode === "text" && !workspaceRoot && isInteractiveTTY()) {
				setStartupTarget("history");
				return;
			}
			setExitCode(
				await runHistoryList({
					limit,
					outputMode,
					...(workspaceRoot ? { workspaceRoot } : {}),
					io,
				}),
			);
		});

	const historySearchCmd = historyCmd
		.command("search <query...>")
		.description("Full-text search across saved session transcripts and titles")
		.option("--limit <count>", "Maximum number of matching sessions", "20")
		.option("--workspace <path>", "Restrict search to a workspace root")
		.option("--here", "Restrict search to the current workspace")
		.option("--json", "Output as JSON")
		.action(async (queryParts: string[]) => {
			const rawLimit = resolveSharedHistoryOption<string>(
				historyCmd,
				historySearchCmd,
				"limit",
				"20",
			);
			const workspace = resolveSharedHistoryOption<string | undefined>(
				historyCmd,
				historySearchCmd,
				"workspace",
				undefined,
			);
			const here = resolveSharedHistoryOption<boolean>(
				historyCmd,
				historySearchCmd,
				"here",
				false,
			);
			const limit = Number.parseInt(rawLimit, 10);
			const outputMode = resolveHistoryOutputMode(
				program,
				historyCmd,
				historySearchCmd,
			);
			setExitCode(
				await runHistorySearch({
					query: queryParts.join(" "),
					limit,
					workspaceRoot: workspace,
					here: here === true,
					outputMode,
					io,
				}),
			);
		});

	const historyStatsCmd = historyCmd
		.command("stats")
		.description("Show session usage, model breakdown, and cost analytics")
		.option("--days <count>", "Restrict analytics to the last N days")
		.option("--limit <count>", "Maximum number of sessions to analyze", "500")
		.option("--workspace <path>", "Restrict analytics to a workspace root")
		.option("--here", "Restrict analytics to the current workspace")
		.option("--json", "Output as JSON")
		.action(async () => {
			const opts = historyStatsCmd.opts<{
				days?: string;
			}>();
			const rawDays = opts.days?.trim();
			const days =
				rawDays !== undefined
					? /^\d+(\.\d+)?$/.test(rawDays)
						? Number.parseFloat(rawDays)
						: Number.NaN
					: undefined;
			const rawLimit = resolveSharedHistoryOption<string>(
				historyCmd,
				historyStatsCmd,
				"limit",
				"500",
			);
			const workspace = resolveSharedHistoryOption<string | undefined>(
				historyCmd,
				historyStatsCmd,
				"workspace",
				undefined,
			);
			const here = resolveSharedHistoryOption<boolean>(
				historyCmd,
				historyStatsCmd,
				"here",
				false,
			);
			const limit = Number.parseInt(rawLimit, 10);
			const outputMode = resolveHistoryOutputMode(
				program,
				historyCmd,
				historyStatsCmd,
			);
			setExitCode(
				await runHistoryStats({
					days,
					limit,
					workspaceRoot: workspace,
					here: here === true,
					outputMode,
					io,
				}),
			);
		});

	const historyDeleteCmd = historyCmd
		.command("delete")
		.description("Delete a session from history")
		.option("--session-id <id>", "Session ID to delete")
		.option("--json", "Output as JSON")
		.action(async () => {
			const opts = historyDeleteCmd.opts();
			if (!opts.sessionId) {
				io.writeErr("history delete requires --session-id <id>");
				setExitCode(1);
				return;
			}
			const outputMode = resolveHistoryOutputMode(
				program,
				historyCmd,
				historyDeleteCmd,
			);
			setExitCode(await runHistoryDelete(opts.sessionId, outputMode, io));
		});

	const historyUpdateCmd = historyCmd
		.command("update")
		.description("Update a session in history")
		.option("--metadata <json>", "Metadata as JSON string")
		.option("--prompt <text>", "New prompt text")
		.option("--session-id <id>", "Session ID to update")
		.option("--title <text>", "New title")
		.option("--json", "Output as JSON")
		.action(async () => {
			const opts = historyUpdateCmd.opts();
			if (!opts.sessionId) {
				io.writeErr("history update requires --session-id <id>");
				setExitCode(1);
				return;
			}
			const outputMode = resolveHistoryOutputMode(
				program,
				historyCmd,
				historyUpdateCmd,
			);
			setExitCode(
				await runHistoryUpdate(
					opts.sessionId,
					opts.prompt,
					opts.title,
					opts.metadata,
					outputMode,
					io,
				),
			);
		});

	const historyExportCmd = historyCmd
		.command("export <sessionId>")
		.description("Export a session as HTML, Markdown, or JSON")
		.option("-o, --output <path>", "Output file path")
		.option(
			"-f, --format <format>",
			"Export format: html, md, or json (auto-detected from --output when omitted)",
		)
		.option("--json", "Output command result as JSON")
		.action(async (sessionId: string) => {
			const opts = historyExportCmd.opts<{
				output?: string;
				format?: string;
				json?: boolean;
			}>();
			const outputMode = resolveHistoryOutputMode(
				program,
				historyCmd,
				historyExportCmd,
			);
			setExitCode(
				opts.format !== undefined
					? await runHistoryExport(
							sessionId,
							opts.output,
							outputMode,
							io,
							opts.format,
						)
					: await runHistoryExport(sessionId, opts.output, outputMode, io),
			);
		});
}
