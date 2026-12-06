import type { SessionHistoryRecord } from "@cline/core";
import type { HistoryExportFormat } from "../../session/history-export";

export interface HistoryExportOption {
	format: HistoryExportFormat;
	label: string;
	description: string;
}

export interface HistoryExportPickerState {
	sessionId: string;
	selectedIndex: number;
}

export interface HistoryExportKeyInput {
	name?: string;
	ctrl?: boolean;
}

export type HistoryExportPickerAction =
	| { kind: "noop" }
	| { kind: "cancel" }
	| { kind: "update"; state: HistoryExportPickerState }
	| {
			kind: "export";
			sessionId: string;
			format: HistoryExportFormat;
	  };

export const HISTORY_EXPORT_OPTIONS: readonly HistoryExportOption[] = [
	{
		format: "html",
		label: "HTML",
		description: "Standalone readable transcript",
	},
	{
		format: "md",
		label: "Markdown",
		description: "Clean Markdown transcript with tool calls",
	},
	{
		format: "json",
		label: "JSON",
		description: "Raw messages.json artifact",
	},
];

export function resolveHistoryExportPickerAction(
	state: HistoryExportPickerState,
	key: HistoryExportKeyInput,
): HistoryExportPickerAction {
	if (key.name === "escape" || (key.ctrl && key.name === "c")) {
		return { kind: "cancel" };
	}

	if (key.name === "up" || (key.ctrl && key.name === "p")) {
		const optionCount = HISTORY_EXPORT_OPTIONS.length;
		return {
			kind: "update",
			state: {
				...state,
				selectedIndex: (state.selectedIndex - 1 + optionCount) % optionCount,
			},
		};
	}

	if (key.name === "down" || (key.ctrl && key.name === "n")) {
		const optionCount = HISTORY_EXPORT_OPTIONS.length;
		return {
			kind: "update",
			state: {
				...state,
				selectedIndex: (state.selectedIndex + 1) % optionCount,
			},
		};
	}

	if (key.name === "return" || key.name === "enter") {
		const option =
			HISTORY_EXPORT_OPTIONS[state.selectedIndex] ?? HISTORY_EXPORT_OPTIONS[0];
		if (!option) {
			return { kind: "cancel" };
		}
		return {
			kind: "export",
			sessionId: state.sessionId,
			format: option.format,
		};
	}

	return { kind: "noop" };
}

export function buildHistoryFooterText(input: {
	canDelete: boolean;
	canExport: boolean;
	canSearch?: boolean;
	isFiltering?: boolean;
}): string {
	const actions = ["\u2191\u2193 navigate", "Enter resume"];
	if (input.canSearch) {
		actions.push("/ filter");
	}
	if (input.canDelete) {
		actions.push("\u2190 delete");
	}
	if (input.canExport) {
		actions.push("\u2192 export");
	}
	actions.push(input.isFiltering ? "Esc clear filter" : "Esc cancel");
	return actions.join(", ");
}

export function filterHistoryRows(
	rows: SessionHistoryRecord[],
	query: string,
): SessionHistoryRecord[] {
	const tokens = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
	if (tokens.length === 0) {
		return rows;
	}
	return rows.filter((row) => {
		const title =
			typeof row.metadata?.title === "string" ? row.metadata.title : "";
		const haystack = [
			row.sessionId,
			title,
			row.prompt ?? "",
			row.provider ?? "",
			row.model ?? "",
			row.workspaceRoot ?? "",
			row.status ?? "",
		]
			.join(" ")
			.toLowerCase();
		return tokens.every((token) => haystack.includes(token));
	});
}
