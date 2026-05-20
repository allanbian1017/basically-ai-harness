import { OpenRouter } from "@openrouter/sdk";
import "dotenv/config";

// OpenRouter is OpenAI-compatible. We just swap the baseURL.
export const client = new OpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
});
