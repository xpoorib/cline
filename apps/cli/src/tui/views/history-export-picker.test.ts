import type { SessionHistoryRecord } from "@cline/core";
import { describe, expect, it } from "vitest";
import {
	buildHistoryFooterText,
	filterHistoryRows,
	HISTORY_EXPORT_OPTIONS,
	resolveHistoryExportPickerAction,
} from "./history-export-picker";

describe("history export picker", () => {
	it("offers HTML, Markdown, and JSON exports", () => {
		expect(HISTORY_EXPORT_OPTIONS.map((option) => option.format)).toEqual([
			"html",
			"md",
			"json",
		]);
	});

	it("selects Markdown and JSON with the down arrow and Enter", () => {
		const initialState = { sessionId: "sess_1", selectedIndex: 0 };
		const toMd = resolveHistoryExportPickerAction(initialState, {
			name: "down",
		});
		expect(toMd).toEqual({
			kind: "update",
			state: { sessionId: "sess_1", selectedIndex: 1 },
		});
		if (toMd.kind !== "update") {
			throw new Error("Expected export picker navigation");
		}
		expect(
			resolveHistoryExportPickerAction(toMd.state, { name: "enter" }),
		).toEqual({
			kind: "export",
			sessionId: "sess_1",
			format: "md",
		});

		const toJson = resolveHistoryExportPickerAction(toMd.state, {
			name: "down",
		});
		if (toJson.kind !== "update") {
			throw new Error("Expected export picker navigation");
		}
		expect(
			resolveHistoryExportPickerAction(toJson.state, { name: "enter" }),
		).toEqual({
			kind: "export",
			sessionId: "sess_1",
			format: "json",
		});
	});

	it("wraps selection and supports cancelling", () => {
		const initialState = { sessionId: "sess_1", selectedIndex: 0 };

		expect(
			resolveHistoryExportPickerAction(initialState, { name: "up" }),
		).toEqual({
			kind: "update",
			state: { sessionId: "sess_1", selectedIndex: 2 },
		});
		expect(
			resolveHistoryExportPickerAction(initialState, { name: "escape" }),
		).toEqual({ kind: "cancel" });
	});

	it("includes available history actions and filter hints in the footer", () => {
		expect(
			buildHistoryFooterText({ canDelete: true, canExport: true }),
		).toContain("\u2190 delete, \u2192 export");
		expect(
			buildHistoryFooterText({
				canDelete: true,
				canExport: true,
				canSearch: true,
				isFiltering: true,
			}),
		).toContain("/ filter");
		expect(
			buildHistoryFooterText({
				canDelete: true,
				canExport: true,
				canSearch: true,
				isFiltering: true,
			}),
		).toContain("Esc clear filter");
	});
});

describe("filterHistoryRows", () => {
	const sampleRows: SessionHistoryRecord[] = [
		{
			sessionId: "sess_alpha",
			source: "cli",
			pid: 1,
			startedAt: "2026-12-01T00:00:00.000Z",
			status: "completed",
			interactive: true,
			provider: "anthropic",
			model: "claude-sonnet-4-6",
			cwd: "/repo/api",
			workspaceRoot: "/repo/api",
			enableTools: true,
			enableSpawn: false,
			enableTeams: false,
			isSubagent: false,
			prompt: "Fix authentication middleware",
			updatedAt: "2026-12-01T00:00:00.000Z",
			metadata: { title: "Auth middleware fix" },
		},
		{
			sessionId: "sess_beta",
			source: "cli",
			pid: 2,
			startedAt: "2026-12-02T00:00:00.000Z",
			status: "failed",
			interactive: true,
			provider: "openrouter",
			model: "gpt-5",
			cwd: "/repo/web",
			workspaceRoot: "/repo/web",
			enableTools: true,
			enableSpawn: false,
			enableTeams: false,
			isSubagent: false,
			prompt: "Build dashboard chart",
			updatedAt: "2026-12-02T00:00:00.000Z",
			metadata: { title: "Dashboard chart" },
		},
	];

	it("returns all rows when query is blank and matches multi-token queries across fields", () => {
		expect(filterHistoryRows(sampleRows, "   ")).toHaveLength(2);
		expect(
			filterHistoryRows(sampleRows, "anthropic middleware").map(
				(r) => r.sessionId,
			),
		).toEqual(["sess_alpha"]);
		expect(
			filterHistoryRows(sampleRows, "failed /repo/web").map((r) => r.sessionId),
		).toEqual(["sess_beta"]);
	});
});
