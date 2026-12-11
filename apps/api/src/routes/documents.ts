import { Router } from "express";
import multer from "multer";
import type OpenAI from "openai";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "../lib/errors.js";
import {
  deleteDocumentAndAssets,
  ingestDocument,
} from "../services/ingestion.js";

const uuidSchema = z.string().uuid("Invalid document ID");

export interface DocumentsRouterDeps {
  getOpenAI: () => OpenAI;
  embeddingModel: string;
  maxFileSizeMb: number;
}

export function createDocumentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: deps.maxFileSizeMb * 1024 * 1024,
      files: 1,
    },
  });

  router.get("/", async (req, res, next) => {
    try {
      const { supabase } = req.auth!;
      const { data, error } = await supabase
        .from("documents")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) {
        throw new Error(`Failed to fetch documents: ${error.message}`);
      }

      res.json({ documents: data ?? [] });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const documentId = uuidSchema.parse(req.params.id);
      const { supabase } = req.auth!;

      const { data, error } = await supabase
        .from("documents")
        .select("*")
        .eq("id", documentId)
        .maybeSingle();

      if (error) {
        throw new Error(`Failed to fetch document: ${error.message}`);
      }

      if (!data) {
        throw new NotFoundError("Document not found");
      }

      res.json({ document: data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/upload",
    upload.single("file"),
    async (req, res, next) => {
      try {
        if (!req.file) {
          throw new BadRequestError(
            "No file uploaded. Attach a .pdf, .txt, or .docx file in the 'file' field.",
          );
        }

        const customTitle =
          typeof req.body?.title === "string" ? req.body.title : undefined;

        const { supabase, user } = req.auth!;
        const openai = deps.getOpenAI();

        const document = await ingestDocument({
          supabase,
          openai,
          userId: user.id,
          file: req.file,
          title: customTitle,
          embeddingModel: deps.embeddingModel,
        });

        res.status(201).json({ document });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete("/:id", async (req, res, next) => {
    try {
      const documentId = uuidSchema.parse(req.params.id);
      const { supabase } = req.auth!;

      await deleteDocumentAndAssets(supabase, documentId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
