import { createRequire } from "node:module";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@ask-my-docs/shared";
import type { Env } from "../config/env.js";

export type AppSupabaseClient = SupabaseClient<Database>;

function resolveWebSocketTransport() {
  if (typeof globalThis.WebSocket !== "undefined") {
    return globalThis.WebSocket as never;
  }
  const require = createRequire(import.meta.url);
  return require("ws") as never;
}

export function createAnonSupabaseClient(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_PUBLISHABLE_KEY">,
): AppSupabaseClient {
  return createClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      transport: resolveWebSocketTransport(),
    },
  });
}

export function createIndexingSupabaseClient(url: string, secretKey: string): AppSupabaseClient {
  return createClient<Database>(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: { transport: resolveWebSocketTransport() },
  });
}

export function createUserSupabaseClient(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_PUBLISHABLE_KEY">,
  accessToken: string,
): AppSupabaseClient {
  return createClient<Database>(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      transport: resolveWebSocketTransport(),
    },
  });
}
