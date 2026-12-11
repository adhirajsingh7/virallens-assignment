import { setTimeout as delay } from "node:timers/promises";
import { ApiError, GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { Env } from "../config/env.js";
import { AppError, ServiceUnavailableError } from "./errors.js";

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";
type EmbeddingObserver = (event: "request" | "rate_limit") => void;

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
  readonly documentEmbeddingBatchSize?: number;
  embedTexts(
    texts: string[],
    taskType: EmbeddingTaskType,
    observe?: EmbeddingObserver,
  ): Promise<number[][]>;
  generateChatAnswer(input: ChatCompletionInput): Promise<string>;
  streamChatAnswer(input: ChatCompletionInput): AsyncIterable<string>;
}

const EMBEDDING_BATCH_SIZE = 64;
const VECTOR_DIMENSIONS = 1536;
const MAX_EMBEDDING_RETRY_DELAY_MS = 61_000;
const EMBEDDING_WINDOW_MS = 60_000;
const GEMINI_DOCUMENT_BATCH_SIZE = 10;
const GEMINI_CHAT_MAX_RETRIES = 2;

async function waitToRetryGeminiChat(error: unknown, attempt: number, started = false) {
  if (!(error instanceof ApiError) || error.status !== 503) {
    throw error;
  }
  if (started) {
    throw new ServiceUnavailableError(
      "Gemini stopped responding before the answer was complete. Please try again.",
    );
  }
  if (attempt >= GEMINI_CHAT_MAX_RETRIES) {
    throw new ServiceUnavailableError(
      "Gemini is busy right now. Please try again in a moment.",
    );
  }
  await delay(1000 * 2 ** attempt + Math.floor(Math.random() * 250));
}

function getGeminiRetryDelay(error: ApiError): number | undefined {
  try {
    // The SDK exposes the upstream error body as a JSON-encoded message.
    const body = JSON.parse(error.message) as {
      error?: { details?: Array<{ "@type": string; retryDelay?: string }> };
    };
    const retryInfo = body.error?.details?.find(
      (detail) => detail["@type"] === "type.googleapis.com/google.rpc.RetryInfo",
    );
    const seconds = /^(\d+(?:\.\d+)?)s$/.exec(retryInfo?.retryDelay ?? "");
    if (seconds) {
      // RetryInfo can round down to whole seconds. Give the quota window time to reset.
      return Math.ceil(Number(seconds[1]) * 1000) + 1000;
    }
  } catch {
    // A quota error can arrive without structured retry information.
  }
  return undefined;
}

function getGeminiQuotaIds(error: ApiError): string[] {
  try {
    const body = JSON.parse(error.message) as {
      error?: { details?: Array<{ violations?: Array<{ quotaId?: string }> }> };
    };
    return (body.error?.details ?? []).flatMap((detail) =>
      (detail.violations ?? []).flatMap(({ quotaId }) =>
        typeof quotaId === "string" ? [quotaId] : [],
      ),
    );
  } catch {
    return [];
  }
}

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
  embeddingInputsPerMinute?: number;
}): AiProvider {
  if (!options.apiKey.trim()) {
    throw new ServiceUnavailableError(
      "GEMINI_API_KEY is not configured on the server",
    );
  }

  const ai = new GoogleGenAI({ apiKey: options.apiKey });
  const inputBudget = options.embeddingInputsPerMinute ?? 90;
  const documentBudget = inputBudget - Math.ceil(inputBudget * 0.1);
  const documentBatchSize = Math.min(GEMINI_DOCUMENT_BATCH_SIZE, documentBudget);
  const recentBatches: Array<{ startedAt: number; size: number }> = [];
  let cooldownUntil = 0;

  async function reserveEmbeddingInputs(size: number, taskType: EmbeddingTaskType) {
    const budget = taskType === "RETRIEVAL_DOCUMENT" ? documentBudget : inputBudget;

    while (true) {
      const now = Date.now();
      while (recentBatches.length &&
          recentBatches[0]!.startedAt <= now - EMBEDDING_WINDOW_MS) {
        recentBatches.shift();
      }

      const used = recentBatches.reduce((total, batch) => total + batch.size, 0);
      if (now >= cooldownUntil && used + size <= budget) {
        recentBatches.push({ startedAt: now, size });
        return;
      }

      const quotaAvailableAt = used + size > budget
        ? recentBatches[0]!.startedAt + EMBEDDING_WINDOW_MS
        : now;
      await delay(Math.max(cooldownUntil, quotaAvailableAt) - now);
    }
  }

  async function embedBatch(
    batch: string[],
    taskType: EmbeddingTaskType,
    observe?: EmbeddingObserver,
  ) {
    const request = {
      model: options.embeddingModel,
      contents: batch,
      config: {
        httpOptions: { retryOptions: { attempts: 1 } },
        outputDimensionality: VECTOR_DIMENSIONS,
        taskType,
      },
    };

    for (let attempt = 0; ; attempt++) {
      await reserveEmbeddingInputs(batch.length, taskType);
      observe?.("request");
      try {
        return await ai.models.embedContent(request);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 429) {
          throw error;
        }

        observe?.("rate_limit");
        const retryDelay = getGeminiRetryDelay(error);
        if (retryDelay !== undefined && retryDelay <= MAX_EMBEDDING_RETRY_DELAY_MS) {
          cooldownUntil = Math.max(cooldownUntil, Date.now() + retryDelay);
          if (attempt === 0) {
            continue;
          }
        }

        throw new AppError(
          429,
          "EMBEDDING_RATE_LIMITED",
          "Gemini's embedding quota was reached. Check your project quota in Google AI Studio or try again later.",
          { quotaIds: getGeminiQuotaIds(error) },
        );
      }
    }
  }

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
    documentEmbeddingBatchSize: documentBatchSize,

    async embedTexts(texts, taskType, observe) {
      if (texts.length === 0) {
        return [];
      }

      const embeddings: number[][] = [];

      const batchSize = taskType === "RETRIEVAL_DOCUMENT"
        ? documentBatchSize
        : Math.min(EMBEDDING_BATCH_SIZE, inputBudget);
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize);
        const response = await embedBatch(batch, taskType, observe);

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
      const request = {
        model: options.chatModel,
        contents: buildContents(input),
        config: {
          httpOptions: { retryOptions: { attempts: 1 } },
          systemInstruction: input.systemPrompt,
          temperature: input.temperature ?? 0.2,
        },
      };
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await ai.models.generateContent(request);
          return response.text?.trim() ||
            "I could not generate a response from the available context.";
        } catch (error) {
          await waitToRetryGeminiChat(error, attempt);
        }
      }
    },

    async *streamChatAnswer(input) {
      const request = {
        model: options.chatModel,
        contents: buildContents(input),
        config: {
          httpOptions: { retryOptions: { attempts: 1 } },
          systemInstruction: input.systemPrompt,
          temperature: input.temperature ?? 0.2,
        },
      };

      let started = false;
      for (let attempt = 0; ; attempt++) {
        try {
          const stream = await ai.models.generateContentStream(request);
          for await (const chunk of stream) {
            const text = chunk.text;
            if (text) {
              started = true;
              yield text;
            }
          }
          return;
        } catch (error) {
          await waitToRetryGeminiChat(error, attempt, started);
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
    documentEmbeddingBatchSize: EMBEDDING_BATCH_SIZE,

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
    embeddingInputsPerMinute: env.GEMINI_EMBEDDING_INPUTS_PER_MINUTE,
  });
}
