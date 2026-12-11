import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import helmet from "helmet";
import type OpenAI from "openai";
import { parseCorsOrigins, type Env } from "./config/env.js";
import { createOpenAIClient } from "./lib/openai.js";
import { createRequireAuth } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createChatRouter } from "./routes/chat.js";
import { createConversationsRouter } from "./routes/conversations.js";
import { createDocumentsRouter } from "./routes/documents.js";
import { createHealthRouter } from "./routes/health.js";

export interface AppDependencies {
  env: Env;
  authMiddleware?: RequestHandler;
  getOpenAI?: () => OpenAI;
}

export function createApp(deps: AppDependencies): Express {
  const { env } = deps;
  const app = express();

  const allowedOrigins = parseCorsOrigins(env.CORS_ORIGIN);
  const requireAuth = deps.authMiddleware ?? createRequireAuth(env);

  let cachedOpenAI: OpenAI | null = null;
  const getOpenAI =
    deps.getOpenAI ??
    (() => {
      if (!cachedOpenAI) {
        cachedOpenAI = createOpenAIClient(env.OPENAI_API_KEY);
      }
      return cachedOpenAI;
    });

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : false,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(createHealthRouter());

  app.use(
    "/api/documents",
    requireAuth,
    createDocumentsRouter({
      getOpenAI,
      embeddingModel: env.OPENAI_EMBEDDING_MODEL,
      maxFileSizeMb: env.MAX_FILE_SIZE_MB,
    }),
  );

  app.use("/api/conversations", requireAuth, createConversationsRouter());

  app.use(
    "/api/chat",
    requireAuth,
    createChatRouter({
      getOpenAI,
      embeddingModel: env.OPENAI_EMBEDDING_MODEL,
      chatModel: env.OPENAI_CHAT_MODEL,
    }),
  );

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    });
  });

  app.use(errorHandler);

  return app;
}
