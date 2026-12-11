import { loadEnv } from "./config/env.js";
import { createApp } from "./app.js";
import { createAiProviderFromEnv, type AiProvider } from "./lib/ai.js";
import { createIndexingSupabaseClient } from "./lib/supabase.js";
import { startIndexingWorker } from "./services/indexingWorker.js";

const env = loadEnv();
let aiProvider: AiProvider | undefined;
const getAiProvider = () => aiProvider ??= createAiProviderFromEnv(env);
const app = createApp({ env, getAiProvider });
const secretKey = env.SUPABASE_SECRET_KEY?.trim();
let stopIndexing: (() => void) | undefined;

const server = app.listen(env.PORT, () => {
  console.log(`Ask My Docs API listening on http://localhost:${env.PORT}`);
  if (secretKey) {
    stopIndexing = startIndexingWorker(
      createIndexingSupabaseClient(env.SUPABASE_URL, secretKey),
      getAiProvider,
    );
  }
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}, closing server...`);
  stopIndexing?.();
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
