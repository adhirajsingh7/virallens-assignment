# Repository Guidelines

## Project Structure

- `apps/api/src/` contains the Express API. HTTP endpoints live in `routes/`, and document extraction, ingestion, chunking, and retrieval-augmented chat live in `services/`.
- `apps/web/src/` contains the Next.js App Router UI. Put routes and global styles in `app/`, reusable UI in `components/`, and API, streaming, and Supabase helpers in `lib/`.
- `packages/shared/src/` holds shared Zod schemas and database types. Supabase schema changes live in `supabase/migrations/`.

## Build, Test, and Development

- `pnpm install` installs workspace dependencies. Use pnpm 10 as pinned in the root manifest.
- `pnpm --filter @ask-my-docs/shared build` generates the shared package output for a fresh checkout. Rebuild it after changing shared schemas or types.
- `pnpm dev` runs both apps. Use `pnpm dev:api` for Express on port 4000 or `pnpm dev:web` for Next.js on port 3000.
- `pnpm build` builds the workspace. `pnpm typecheck` checks TypeScript, and `pnpm test` runs the workspace test suites.

For local setup, copy `apps/api/.env.example` to `apps/api/.env` and `apps/web/.env.example` to `apps/web/.env.local`. Configure Supabase, apply the migrations in order, and keep AI provider credentials in the API environment.

## Coding Style

Use strict TypeScript, two-space indentation, double quotes, and semicolons. Use PascalCase for React component files and camelCase for functions and service modules. Follow the existing `.js` suffix convention for relative ESM imports in the API and shared package. Follow the nested `apps/web/AGENTS.md` when editing the web app.

## Testing

Place Vitest tests in each app's `src/__tests__/` directory as `*.test.ts`. Use Supertest for Express endpoint tests and mock Supabase and AI providers. Run one app's suite with `pnpm --filter @ask-my-docs/api test` or `pnpm --filter @ask-my-docs/web test`.

## Commits and Pull Requests

Follow the Conventional Commit style used in history, such as `feat(web): render assistant Markdown responses` or `test(api): cover PDF table extraction`. In pull requests, summarize behavior changes, report validation, link related issues when available, and include screenshots for visible UI changes.
