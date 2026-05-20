import type { ChatMessages } from "@openrouter/sdk/models";
import { client } from "./2-model.js";
import type { ToolRegistry } from "./1-tools.js";

const MAX_CONTEXT_MESSAGES = 20;

// A single tool call + its result, captured for the trace
export type ToolEvent = {
  tool: string;
  args: Record<string, unknown>;
  result: string;
};

// One loop iteration: the model either called tools or gave a final answer
export type LoopIteration = {
  index: number;
  outcome: "tool_calls" | "answer";
  toolEvents: ToolEvent[];    // empty if outcome is "answer"
  contextSize: number;        // how many messages were in context for this call
};

export type LoopResult = {
  answer: string;
  iterations: number;
  trace: LoopIteration[];
  stoppedBy: "model" | "guardrail" | "success";
};


export async function runLoop(
  model: string,
  messages: ChatMessages[],
  tools: ToolRegistry,           // injected by the harness, not imported globally
): Promise<LoopResult> {
  const trace: LoopIteration[] = [];

  while (true) {
    const iterationIndex = trace.length + 1;

    // ── Model call ────────────────────────────
    process.stdout.write(`[iter ${iterationIndex}] calling model... `);

    const stream = await client.chat.send({
      chatRequest: {
        model,
        messages: messages,
        tools: tools.definitions,
        stream: true,
      },
    });

    let content = "";
    const toolCallsAcc: any[] = [];
    let finishReason: string | null = null;

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      if (choice) {
        if (choice.delta?.content) {
          content += choice.delta.content;
          process.stdout.write(choice.delta.content);
        }
        if (choice.finishReason) {
          finishReason = choice.finishReason;
        }
        if (choice.delta?.toolCalls) {
          for (const tc of choice.delta.toolCalls) {
            const index = tc.index;
            if (!toolCallsAcc[index]) {
              toolCallsAcc[index] = {
                id: "",
                type: "function",
                function: { name: "", arguments: "" },
              };
            }
            if (tc.id) toolCallsAcc[index].id = tc.id;
            if (tc.type) toolCallsAcc[index].type = tc.type;
            if (tc.function?.name) toolCallsAcc[index].function.name += tc.function.name;
            if (tc.function?.arguments) toolCallsAcc[index].function.arguments += tc.function.arguments;
          }
        }
      }
      if (chunk.usage) {
        const reasoningTokens = chunk.usage.completionTokensDetails?.reasoningTokens;
        if (reasoningTokens !== undefined && reasoningTokens !== null) {
          console.log("\nReasoning tokens:", reasoningTokens);
        }
      }
    }

    const toolCalls = toolCallsAcc.filter(Boolean);
    if (!finishReason) {
      if (toolCalls.length > 0) {
        finishReason = "tool_calls";
      } else {
        finishReason = "stop";
      }
    }

    const contextSize = messages.length;
    console.log(`${finishReason}`);

    const choiceMessage = {
      role: "assistant" as const,
      content: content || null,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    };
    messages.push(choiceMessage);

    // ── Final answer ──────────────────────────
    if (finishReason === "stop") {
      trace.push({ index: iterationIndex, outcome: "answer", toolEvents: [], contextSize });
      return {
        answer: choiceMessage.content ?? "(no response)",
        iterations: trace.length,
        trace,
        stoppedBy: "model",
      };
    }

    // ── Tool calls → execute → loop ───────────
    if (finishReason === "tool_calls") {
      const toolEvents: ToolEvent[] = [];

      for (const call of choiceMessage.toolCalls ?? []) {
        const name = call.function.name;
        const args = JSON.parse(call.function.arguments) as Record<string, unknown>;

        const tool = tools.byName.get(name);
        process.stdout.write(`           → ${name}(${JSON.stringify(args)}) ... `);
        let result: string;
        try {
          result = tool ? await tool.execute(args) : `Unknown tool: "${name}"`;
          console.log(`done`);
        } catch (err) {
          result = `Error: ${err instanceof Error ? err.message : String(err)}`;
          console.log(`error`);
        }

        toolEvents.push({ tool: name, args, result });
        messages.push({
          role: "tool",
          toolCallId: call.id,
          content: result,
        });
      }

      trace.push({ index: iterationIndex, outcome: "tool_calls", toolEvents, contextSize });
    }
  }
}
