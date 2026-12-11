import { z } from "zod";

export const SUPPORTED_MIME_TYPES = [
  "application/pdf",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export const SUPPORTED_EXTENSIONS = [".pdf", ".txt", ".docx"] as const;

export const documentStatusSchema = z.enum([
  "pending",
  "processing",
  "ready",
  "failed",
]);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const citationSchema = z.object({
  index: z.number().int().positive(),
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  pageNumber: z.number().int().positive().nullable().optional(),
  hasTable: z.boolean().optional(),
  similarity: z.number(),
  snippet: z.string(),
});
export type Citation = z.infer<typeof citationSchema>;

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  documentIds: z.array(z.string().uuid()).max(50).nullable().optional(),
});
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

export const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  documentIds: z.array(z.string().uuid()).max(50).nullable().optional(),
});
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

export const chatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1, "Message is required").max(4000),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
  stream: z.boolean().optional().default(true),
  topK: z.number().int().min(1).max(20).optional().default(8),
});
export type ChatRequestInput = z.infer<typeof chatRequestSchema>;

export type ChatStreamEvent =
  | {
      type: "meta";
      conversationId: string;
      citations: Citation[];
    }
  | {
      type: "delta";
      text: string;
    }
  | {
      type: "done";
      conversationId: string;
      messageId: string;
      citations: Citation[];
    }
  | {
      type: "error";
      message: string;
    };
