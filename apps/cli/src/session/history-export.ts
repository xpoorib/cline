import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import {
	generateConversationHTML,
	generateConversationMarkdown,
} from "./export";
import { readSessionMessagesArtifact } from "./session";

export type HistoryExportFormat = "html" | "md" | "json";

export function parseHistoryExportFormat(
	value: string | undefined,
): HistoryExportFormat | undefined {
	if (!value) {
		return undefined;
	}
	const normalized = value.trim().toLowerCase();
	if (normalized === "html" || normalized === "htm") {
		return "html";
	}
	if (normalized === "md" || normalized === "markdown") {
		return "md";
	}
	if (normalized === "json") {
		return "json";
	}
	return undefined;
}

export function inferHistoryExportFormatFromPath(
	outputPath: string | undefined,
): HistoryExportFormat | undefined {
	if (!outputPath?.trim()) {
		return undefined;
	}
	const ext = extname(outputPath.trim()).replace(/^\./, "");
	return parseHistoryExportFormat(ext);
}

export async function exportHistorySession(input: {
	sessionId: string;
	format: HistoryExportFormat;
	outputPath?: string;
	outputDirectory?: string;
}): Promise<string> {
	const { sessionId, format, outputPath, outputDirectory } = input;
	const data = await readSessionMessagesArtifact(sessionId);
	if (!data) {
		throw new Error(`Session ${sessionId} not found or has no messages.json`);
	}

	const targetPath = outputPath?.trim()
		? resolve(outputPath)
		: resolve(
				outputDirectory?.trim() || process.cwd(),
				`${sessionId}.${format}`,
			);
	const contents =
		format === "html"
			? generateConversationHTML(data, sessionId)
			: format === "md"
				? generateConversationMarkdown(data, sessionId)
				: `${JSON.stringify(data, null, 2)}\n`;

	await mkdir(dirname(targetPath), { recursive: true });
	await writeFile(targetPath, contents, "utf8");
	return targetPath;
}
