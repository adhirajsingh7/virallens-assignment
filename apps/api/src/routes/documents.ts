import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { BadRequestError, NotFoundError, ServiceUnavailableError } from "../lib/errors.js";
import {
  deleteDocumentAndAssets,
  ingestDocument,
} from "../services/ingestion.js";

const uuidSchema = z.string().uuid("Invalid document ID");

export interface DocumentsRouterDeps {
  indexingEnabled: boolean;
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
      const { data, error } = await supabase.from("documents").select("*")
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

  router.post("/upload", upload.single("file"), async (req, res, next) => {
    try {
      if (!req.file) {
        throw new BadRequestError(
          "No file uploaded. Attach a .pdf, .txt, or .docx file in the 'file' field.",
        );
      }

      const customTitle =
        typeof req.body?.title === "string" ? req.body.title : undefined;
      const replaceDocumentId =
        typeof req.body?.replaceDocumentId === "string" &&
        req.body.replaceDocumentId.trim().length > 0
          ? uuidSchema.parse(req.body.replaceDocumentId.trim())
          : undefined;

      const { supabase, user } = req.auth!;
      if (!deps.indexingEnabled) {
        throw new ServiceUnavailableError("Document indexing is unavailable. Configure SUPABASE_SECRET_KEY on the API server.");
      }

      const { document } = await ingestDocument({
        supabase,
        userId: user.id,
        file: req.file,
        title: customTitle,
        replaceDocumentId,
      });

      res.status(202).json({ document });
    } catch (err) {
      next(err);
    }
  });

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
