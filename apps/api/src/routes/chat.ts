import { Router, type Response } from "express";
import type OpenAI from "openai";
import { chatRequestSchema, type ChatStreamEvent } from "@ask-my-docs/shared";
import {
  buildRagMessages,
  ensureConversation,
  loadConversationHistory,
  persistMessage,
  retrieveRelevantChunks,
} from "../services/rag.js";

export interface ChatRouterDeps {
  getOpenAI: () => OpenAI;
  embeddingModel: string;
  chatModel: string;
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
      const openai = deps.getOpenAI();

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
        openai,
        query: input.message,
        topK: input.topK,
        documentIds: conversation.documentIds,
        embeddingModel: deps.embeddingModel,
      });

      const messages = buildRagMessages(history, chunks, input.message);

      if (!input.stream) {
        const completion = await openai.chat.completions.create({
          model: deps.chatModel,
          temperature: 0.2,
          messages,
        });

        const answer =
          completion.choices[0]?.message?.content?.trim() ||
          "I could not generate a response from the available context.";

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
        const completionStream = await openai.chat.completions.create({
          model: deps.chatModel,
          temperature: 0.2,
          stream: true,
          messages,
        });

        for await (const part of completionStream) {
          const delta = part.choices[0]?.delta?.content;
          if (delta) {
            fullAnswer += delta;
            writeSseEvent(res, { type: "delta", text: delta });
          }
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
