import { OpenRouter } from "@openrouter/sdk";
import "dotenv/config";

const client = new OpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
});

export async function callModel(
  model: string,
  prompt: string
): Promise<string> {
  const stream = await client.chat.send({
    chatRequest: {
      model,
      maxTokens: 64,
      messages: [
        {
          role: "system",
          content:
            "Answer as briefly as possible. One word or number if you can. No punctuation.",
        },
        { role: "user", content: prompt },
      ],
      stream: true,
    },
  });

  let response = "";
  for await (const chunk of stream) {
    const content = chunk.choices?.[0]?.delta?.content;
    if (content) {
      response += content;
    }

    if (chunk.usage) {
      const reasoningTokens = chunk.usage.completionTokensDetails?.reasoningTokens;
      if (reasoningTokens !== undefined && reasoningTokens !== null) {
        console.log("\nReasoning tokens:", reasoningTokens);
      }
    }
  }

  return response.trim();
}

