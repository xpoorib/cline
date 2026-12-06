import { describe, expect, it } from "vitest";
import {
	generateConversationHTML,
	generateConversationMarkdown,
} from "./export";

describe("generateConversationHTML", () => {
	it("renders provider model activity with the ordinary tool HTML", () => {
		const html = generateConversationHTML(
			{
				version: 1,
				updated_at: "2026-08-13T00:00:00.000Z",
				messages: [
					{
						id: "assistant-search",
						role: "assistant",
						content: "Bun 1.3.14 is current.",
						metadata: {
							modelToolActivities: [
								{
									toolCallId: "search-1",
									toolName: "web_search",
									execution: "provider",
									input: { query: "latest Bun release" },
									output: "Bun 1.3.14",
								},
							],
						},
					},
				],
			},
			"session",
		);

		expect(html).toContain("web_search");
		expect(html).toContain("latest Bun release");
		expect(html).toContain('<span class="success">Success</span>');
		expect(html).toContain("Bun 1.3.14 is current.");
	});
});

describe("generateConversationMarkdown", () => {
	it("renders user and assistant turns, diffs, commands, and token/cost metadata", () => {
		const md = generateConversationMarkdown(
			{
				version: 1,
				sessionId: "sess_md_1",
				updated_at: "2026-09-01T12:00:00.000Z",
				messages: [
					{
						id: "u1",
						role: "user",
						content: "Fix the greeting in src/hello.ts",
					},
					{
						id: "a1",
						role: "assistant",
						modelInfo: { id: "claude-sonnet-4-6", provider: "anthropic" },
						metrics: {
							inputTokens: 1200,
							outputTokens: 350,
							cost: 0.0125,
						},
						content: [
							{
								type: "text",
								text: "Updating `src/hello.ts` and running tests.",
							},
							{
								type: "tool_use",
								id: "tool_edit",
								name: "edit_file",
								input: {
									file_path: "src/hello.ts",
									old_string: "const msg = 'hi';",
									new_string: "const msg = 'hello';",
								},
							},
							{
								type: "tool_use",
								id: "tool_cmd",
								name: "run_commands",
								input: {
									commands: ["bun test"],
								},
							},
						],
					},
					{
						id: "u_tool_res",
						role: "user",
						content: [
							{
								type: "tool_result",
								tool_use_id: "tool_edit",
								name: "edit_file",
								content: "Edited src/hello.ts",
							},
							{
								type: "tool_result",
								tool_use_id: "tool_cmd",
								name: "run_commands",
								content: "Output with ```triple backticks``` inside",
							},
						],
					},
				],
			},
			"sess_md_1",
		);

		expect(md).toContain("# Conversation Export — sess_md_1");
		expect(md).toContain("- **Session:** `sess_md_1`");
		expect(md).toContain("- **Tokens:** 1,200 input / 350 output");
		expect(md).toContain("- **Cost:** $0.0125");
		expect(md).toContain("## User\n\nFix the greeting in src/hello.ts");
		expect(md).toContain("## Assistant (`claude-sonnet-4-6`)");
		expect(md).toContain("```diff\n--- a/src/hello.ts\n+++ b/src/hello.ts");
		expect(md).toContain("-const msg = 'hi';\n+const msg = 'hello';");
		expect(md).toContain("```sh\nbun test\n```");
		// Dynamic code-fence escaping uses 4+ backticks when output contains ```
		expect(md).toContain(
			"````\nOutput with ```triple backticks``` inside\n````",
		);
	});
});
