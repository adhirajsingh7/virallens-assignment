import { Router, type Response } from "express";
import { chatRequestSchema, type ChatStreamEvent } from "@ask-my-docs/shared";
import type { AiProvider } from "../lib/ai.js";
import {
  buildRagSystemPrompt,
  ensureConversation,
  loadConversationHistory,
  persistMessage,
  retrieveRelevantChunks,
} from "../services/rag.js";

export interface ChatRouterDeps {
  getAiProvider: () => AiProvider;
}

function writeSseEvent(res: Response, event: ChatStreamEvent): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();

  router.post("/", async (req, res, next) => {
    try {
      const input = chatRequestSchema.parse(req.body);
      const { supabase, user } = req.auth!;
      const ai = deps.getAiProvider();

      const conversation = await ensureConversation({
        supabase,
        userId: user.id,
        conversationId: input.conversationId,
        documentIds: input.documentIds,
        firstMessage: input.message,
      });

      const history = input.conversationId
        ? await loadConversationHistory(supabase, conversation.id)
        : [];

      await persistMessage({
        supabase,
        conversationId: conversation.id,
        userId: user.id,
        role: "user",
        content: input.message,
      });

      const { chunks, citations } = await retrieveRelevantChunks({
        supabase,
        ai,
        query: input.message,
        topK: input.topK,
        documentIds: conversation.documentIds,
      });

      const systemPrompt = buildRagSystemPrompt(chunks);

      if (!input.stream) {
        const answer = await ai.generateChatAnswer({
          systemPrompt,
          history,
          userMessage: input.message,
          temperature: 0.2,
        });

        const messageId = await persistMessage({
          supabase,
          conversationId: conversation.id,
          userId: user.id,
          role: "assistant",
          content: answer,
          citations,
        });

        res.json({
          conversationId: conversation.id,
          messageId,
          answer,
          citations,
        });
        return;
      }

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      writeSseEvent(res, {
        type: "meta",
        conversationId: conversation.id,
        citations,
      });

      let fullAnswer = "";

      try {
        for await (const delta of ai.streamChatAnswer({
          systemPrompt,
          history,
          userMessage: input.message,
          temperature: 0.2,
        })) {
          fullAnswer += delta;
          writeSseEvent(res, { type: "delta", text: delta });
        }

        const finalAnswer =
          fullAnswer.trim() ||
          "I could not generate a response from the available context.";

        const messageId = await persistMessage({
          supabase,
          conversationId: conversation.id,
          userId: user.id,
          role: "assistant",
          content: finalAnswer,
          citations,
        });

        writeSseEvent(res, {
          type: "done",
          conversationId: conversation.id,
          messageId,
          citations,
        });
      } catch (streamErr) {
        const errMessage =
          streamErr instanceof Error
            ? streamErr.message
            : "Streaming response failed";
        writeSseEvent(res, { type: "error", message: errMessage });
      } finally {
        res.end();
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
