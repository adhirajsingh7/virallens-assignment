import { Router } from "express";

export function createHealthRouter(): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "ask-my-docs-api",
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
