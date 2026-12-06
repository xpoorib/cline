import { Command } from "commander";
import { beforeEach, describe, expect, it, vi } from "vitest";

const historyMocks = vi.hoisted(() => ({
	runHistoryDelete: vi.fn(async () => 0),
	runHistoryExport: vi.fn(async () => 0),
	runHistoryList: vi.fn(async () => 0),
	runHistorySearch: vi.fn(async () => 0),
	runHistoryStats: vi.fn(async () => 0),
	runHistoryUpdate: vi.fn(async () => 0),
}));

vi.mock("./history", () => historyMocks);

import { registerHistoryCommand } from "./history-command";

function createHarness(isInteractiveTTY: boolean) {
	const program = new Command()
		.exitOverride()
		.option("--json", "Output as JSON");
	program.configureOutput({
		writeOut: vi.fn(),
		writeErr: vi.fn(),
	});
	const io = {
		writeln: vi.fn(),
		writeErr: vi.fn(),
	};
	const setExitCode = vi.fn();
	const setStartupTarget = vi.fn();
	registerHistoryCommand({
		program,
		io,
		setExitCode,
		setStartupTarget,
		isInteractiveTTY: () => isInteractiveTTY,
	});
	return { program, io, setExitCode, setStartupTarget };
}

describe("registerHistoryCommand", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("opens the in-app history picker for an interactive text terminal", async () => {
		const { program, setExitCode, setStartupTarget } = createHarness(true);

		await program.parseAsync(["history"], { from: "user" });

		expect(setStartupTarget).toHaveBeenCalledOnce();
		expect(setStartupTarget).toHaveBeenCalledWith("history");
		expect(historyMocks.runHistoryList).not.toHaveBeenCalled();
		expect(setExitCode).not.toHaveBeenCalled();
	});

	it("keeps explicit JSON output non-interactive even when a TTY is attached", async () => {
		const { program, io, setExitCode, setStartupTarget } = createHarness(true);

		await program.parseAsync(["history", "--json"], { from: "user" });

		expect(setStartupTarget).not.toHaveBeenCalled();
		expect(historyMocks.runHistoryList).toHaveBeenCalledWith({
			limit: 50,
			outputMode: "json",
			io,
		});
		expect(setExitCode).toHaveBeenCalledWith(0);
	});

	it("prints text history when no interactive terminal is attached", async () => {
		const { program, io, setExitCode, setStartupTarget } = createHarness(false);

		await program.parseAsync(["history", "--limit", "12"], { from: "user" });

		expect(setStartupTarget).not.toHaveBeenCalled();
		expect(historyMocks.runHistoryList).toHaveBeenCalledWith({
			limit: 12,
			outputMode: "text",
			io,
		});
		expect(setExitCode).toHaveBeenCalledWith(0);
	});

	it("rejects --page instead of listing history", async () => {
		const { program } = createHarness(false);

		await expect(
			program.parseAsync(["history", "--page", "2"], { from: "user" }),
		).rejects.toThrow("unknown option '--page'");
		expect(historyMocks.runHistoryList).not.toHaveBeenCalled();
	});

	it("returns an error when delete is missing --session-id", async () => {
		const { program, io, setExitCode } = createHarness(false);

		await program.parseAsync(["history", "delete"], { from: "user" });

		expect(io.writeErr).toHaveBeenCalledWith(
			"history delete requires --session-id <id>",
		);
		expect(historyMocks.runHistoryDelete).not.toHaveBeenCalled();
		expect(setExitCode).toHaveBeenCalledWith(1);
	});

	it("dispatches history search with multi-word queries and options", async () => {
		const { program, io, setExitCode } = createHarness(false);

		await program.parseAsync(
			["history", "search", "websocket", "envelope", "--limit", "5", "--json"],
			{ from: "user" },
		);

		expect(historyMocks.runHistorySearch).toHaveBeenCalledWith({
			query: "websocket envelope",
			limit: 5,
			workspaceRoot: undefined,
			here: false,
			outputMode: "json",
			io,
		});
		expect(setExitCode).toHaveBeenCalledWith(0);
	});

	it("dispatches history stats with --days and --workspace", async () => {
		const { program, io, setExitCode } = createHarness(false);

		await program.parseAsync(
			["history", "stats", "--days", "14", "--workspace", "/tmp/proj"],
			{ from: "user" },
		);

		expect(historyMocks.runHistoryStats).toHaveBeenCalledWith({
			days: 14,
			limit: 500,
			workspaceRoot: "/tmp/proj",
			here: false,
			outputMode: "text",
			io,
		});
		expect(setExitCode).toHaveBeenCalledWith(0);
	});

	it("passes --format to runHistoryExport when explicitly provided", async () => {
		const { program, io, setExitCode } = createHarness(false);

		await program.parseAsync(["history", "export", "sess_42", "-f", "md"], {
			from: "user",
		});

		expect(historyMocks.runHistoryExport).toHaveBeenCalledWith(
			"sess_42",
			undefined,
			"text",
			io,
			"md",
		);
		expect(setExitCode).toHaveBeenCalledWith(0);
	});
});
