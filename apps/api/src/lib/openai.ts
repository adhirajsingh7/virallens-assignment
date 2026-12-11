import OpenAI from "openai";
import { ServiceUnavailableError } from "./errors.js";

const EMBEDDING_BATCH_SIZE = 64;

export function createOpenAIClient(apiKey: string): OpenAI {
  if (!apiKey.trim()) {
    throw new ServiceUnavailableError(
      "OPENAI_API_KEY is not configured on the server",
    );
  }

  return new OpenAI({ apiKey });
}

export async function embedTexts(
  openai: OpenAI,
  texts: string[],
  model = "text-embedding-3-small",
): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const embeddings: number[][] = [];

  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
    const response = await openai.embeddings.create({
      model,
      input: batch,
    });

    const sorted = [...response.data].sort((a, b) => a.index - b.index);
    for (const item of sorted) {
      embeddings.push(item.embedding);
    }
  }

  return embeddings;
}

export function formatVectorForPg(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}
