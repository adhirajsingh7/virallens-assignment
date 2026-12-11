import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { Env } from "../config/env.js";
import { ServiceUnavailableError } from "./errors.js";

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export interface ChatTurnMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatCompletionInput {
  systemPrompt: string;
  history: ChatTurnMessage[];
  userMessage: string;
  temperature?: number;
}

export interface AiProvider {
  readonly providerName: "gemini" | "openai";
  readonly chatModel: string;
  readonly embeddingModel: string;
  embedTexts(texts: string[], taskType: EmbeddingTaskType): Promise<number[][]>;
  generateChatAnswer(input: ChatCompletionInput): Promise<string>;
  streamChatAnswer(input: ChatCompletionInput): AsyncIterable<string>;
}

const EMBEDDING_BATCH_SIZE = 64;
const VECTOR_DIMENSIONS = 1536;

export function normalizeL2(vector: number[]): number[] {
  let sumSq = 0;
  for (const v of vector) {
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) {
    return vector;
  }
  return vector.map((v) => v / norm);
}

export function formatVectorForPg(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export function createGeminiAiProvider(options: {
  apiKey: string;
  embeddingModel: string;
  chatModel: string;
}): AiProvider {
  if (!options.apiKey.trim()) {
    throw new ServiceUnavailableError(
      "GEMINI_API_KEY is not configured on the server",
    );
  }

  const ai = new GoogleGenAI({ apiKey: options.apiKey });

  function buildContents(input: ChatCompletionInput) {
    return [
      ...input.history.map((msg) => ({
        role: msg.role === "assistant" ? ("model" as const) : ("user" as const),
        parts: [{ text: msg.content }],
      })),
      {
        role: "user" as const,
        parts: [{ text: input.userMessage }],
      },
    ];
  }

  return {
    providerName: "gemini",
    chatModel: options.chatModel,
    embeddingModel: options.embeddingModel,

    async embedTexts(texts, taskType) {
      if (texts.length === 0) {
        return [];
      }

      const embeddings: number[][] = [];

      for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
        const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
        const response = await ai.models.embedContent({
          model: options.embeddingModel,
          contents: batch,
          config: {
            outputDimensionality: VECTOR_DIMENSIONS,
            taskType,
          },
        });

        const returned = response.embeddings ?? [];
        if (returned.length !== batch.length) {
          throw new Error(
            `Gemini returned ${returned.length} embeddings for ${batch.length} inputs`,
          );
        }

        for (const item of returned) {
          if (!item.values || item.values.length !== VECTOR_DIMENSIONS) {
            throw new Error("Gemini returned an embedding with unexpected dimensions");
          }
          embeddings.push(normalizeL2(item.values));
        }
      }

      return embeddings;
    },

    async generateChatAnswer(input) {
      const response = await ai.models.generateContent({
        model: options.chatModel,
        contents: buildContents(input),
        config: {
          systemInstruction: input.systemPrompt,
          temperature: input.temperature ?? 0.2,
        },
      });

      return (
        response.text?.trim() ||
        "I could not generate a response from the available context."
      );
    },

    async *streamChatAnswer(input) {
      const stream = await ai.models.generateContentStream({
        model: options.chatModel,
        contents: buildContents(input),
        config: {
          systemInstruction: input.systemPrompt,
          temperature: input.temperature ?? 0.2,
        },
      });

      for await (const chunk of stream) {
        if (chunk.text) {
          yield chunk.text;
        }
      }
    },
  };
}

export function createOpenAIAiProvider(options: {
  apiKey: string;
  embeddingModel: string;
  chatModel: string;
}): AiProvider {
  if (!options.apiKey.trim()) {
    throw new ServiceUnavailableError(
      "OPENAI_API_KEY is not configured on the server",
    );
  }

  const openai = new OpenAI({ apiKey: options.apiKey });

  function buildMessages(input: ChatCompletionInput) {
    return [
      { role: "system" as const, content: input.systemPrompt },
      ...input.history.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
      { role: "user" as const, content: input.userMessage },
    ];
  }

  return {
    providerName: "openai",
    chatModel: options.chatModel,
    embeddingModel: options.embeddingModel,

    async embedTexts(texts) {
      if (texts.length === 0) {
        return [];
      }

      const embeddings: number[][] = [];
      for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
        const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE);
        const response = await openai.embeddings.create({
          model: options.embeddingModel,
          input: batch,
        });

        const sorted = [...response.data].sort((a, b) => a.index - b.index);
        for (const item of sorted) {
          embeddings.push(item.embedding);
        }
      }
      return embeddings;
    },

    async generateChatAnswer(input) {
      const completion = await openai.chat.completions.create({
        model: options.chatModel,
        temperature: input.temperature ?? 0.2,
        messages: buildMessages(input),
      });

      return (
        completion.choices[0]?.message?.content?.trim() ||
        "I could not generate a response from the available context."
      );
    },

    async *streamChatAnswer(input) {
      const completionStream = await openai.chat.completions.create({
        model: options.chatModel,
        temperature: input.temperature ?? 0.2,
        stream: true,
        messages: buildMessages(input),
      });

      for await (const part of completionStream) {
        const delta = part.choices[0]?.delta?.content;
        if (delta) {
          yield delta;
        }
      }
    },
  };
}

export function createAiProviderFromEnv(env: Env): AiProvider {
  if (env.AI_PROVIDER === "openai") {
    return createOpenAIAiProvider({
      apiKey: env.OPENAI_API_KEY,
      embeddingModel: env.OPENAI_EMBEDDING_MODEL,
      chatModel: env.OPENAI_CHAT_MODEL,
    });
  }

  return createGeminiAiProvider({
    apiKey: env.GEMINI_API_KEY,
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    chatModel: env.GEMINI_CHAT_MODEL,
  });
}
