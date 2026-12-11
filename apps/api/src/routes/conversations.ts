import { Router } from "express";
import { z } from "zod";
import {
  createConversationSchema,
  updateConversationSchema,
} from "@ask-my-docs/shared";
import { NotFoundError } from "../lib/errors.js";

const uuidSchema = z.string().uuid("Invalid conversation ID");

export function createConversationsRouter(): Router {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const { supabase } = req.auth!;
      const { data, error } = await supabase
        .from("conversations")
        .select("*")
        .order("updated_at", { ascending: false });

      if (error) {
        throw new Error(`Failed to list conversations: ${error.message}`);
      }

      res.json({ conversations: data ?? [] });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const input = createConversationSchema.parse(req.body ?? {});
      const { supabase, user } = req.auth!;

      const { data, error } = await supabase
        .from("conversations")
        .insert({
          user_id: user.id,
          title: input.title ?? "New Chat",
          document_ids: input.documentIds ?? null,
        })
        .select()
        .single();

      if (error || !data) {
        throw new Error(
          `Failed to create conversation: ${error?.message ?? "Unknown error"}`,
        );
      }

      res.status(201).json({ conversation: data });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/messages", async (req, res, next) => {
    try {
      const conversationId = uuidSchema.parse(req.params.id);
      const { supabase } = req.auth!;

      const { data: conversation, error: convError } = await supabase
        .from("conversations")
        .select("*")
        .eq("id", conversationId)
        .maybeSingle();

      if (convError) {
        throw new Error(`Failed to fetch conversation: ${convError.message}`);
      }

      if (!conversation) {
        throw new NotFoundError("Conversation not found");
      }

      const { data: messages, error: msgError } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });

      if (msgError) {
        throw new Error(`Failed to fetch messages: ${msgError.message}`);
      }

      res.json({
        conversation,
        messages: messages ?? [],
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const conversationId = uuidSchema.parse(req.params.id);
      const input = updateConversationSchema.parse(req.body ?? {});
      const { supabase } = req.auth!;

      const updates: { title?: string; document_ids?: string[] | null } = {};
      if (input.title !== undefined) {
        updates.title = input.title;
      }
      if (input.documentIds !== undefined) {
        updates.document_ids = input.documentIds;
      }

      const { data, error } = await supabase
        .from("conversations")
        .update(updates)
        .eq("id", conversationId)
        .select()
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to update conversation: ${error.message}`);
      }

      if (!data) {
        throw new NotFoundError("Conversation not found");
      }

      res.json({ conversation: data });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const conversationId = uuidSchema.parse(req.params.id);
      const { supabase } = req.auth!;

      const { data, error } = await supabase
        .from("conversations")
        .delete()
        .eq("id", conversationId)
        .select("id")
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to delete conversation: ${error.message}`);
      }

      if (!data) {
        throw new NotFoundError("Conversation not found");
      }

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
