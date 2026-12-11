import type { NextFunction, Request, Response } from "express";
import type { User } from "@supabase/supabase-js";
import type { Env } from "../config/env.js";
import { UnauthorizedError } from "../lib/errors.js";
import {
  createAnonSupabaseClient,
  createUserSupabaseClient,
  type AppSupabaseClient,
} from "../lib/supabase.js";

export interface AuthContext {
  user: User;
  accessToken: string;
  supabase: AppSupabaseClient;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function extractBearerToken(header?: string): string | null {
  if (!header) {
    return null;
  }

  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token?.trim()) {
    return null;
  }

  return token.trim();
}

export function createRequireAuth(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_PUBLISHABLE_KEY">,
) {
  const anonClient = createAnonSupabaseClient(env);

  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const accessToken = extractBearerToken(req.headers.authorization);
      if (!accessToken) {
        throw new UnauthorizedError("Missing Bearer token");
      }

      const { data, error } = await anonClient.auth.getUser(accessToken);
      if (error || !data.user) {
        throw new UnauthorizedError("Invalid or expired session token");
      }

      req.auth = {
        user: data.user,
        accessToken,
        supabase: createUserSupabaseClient(env, accessToken),
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}
