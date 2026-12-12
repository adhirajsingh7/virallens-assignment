# Ask My Docs

Upload a PDF, plain text file, or Word document and ask questions in plain language. Ask My Docs streams answers with citations so you can check the supporting passages. Select specific documents to narrow the search, or leave the selection empty to search your entire ready library.

The app accepts `.pdf`, `.txt`, and `.docx` files up to **25 MB by default**. PDFs need a text layer because the app does not run OCR.

## Run locally

Start with Node.js 22 or newer, pnpm 10, a fresh Supabase project, and a Gemini or OpenAI API key. Run all commands from the repository root.

### 1. Install dependencies

```sh
pnpm install
pnpm --filter @ask-my-docs/shared build
```

Create the local configuration files. Skip any copy command whose destination already exists.

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

### 2. Configure the apps

Use the same Supabase project for both apps. The [API example](apps/api/.env.example) and [web example](apps/web/.env.example) include the local ports and model defaults.

| Setting | `apps/api/.env` | `apps/web/.env.local` |
| --- | --- | --- |
| Project URL | `SUPABASE_URL` | `NEXT_PUBLIC_SUPABASE_URL` |
| Publishable key | `SUPABASE_PUBLISHABLE_KEY` | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Worker credentials | `SUPABASE_SECRET_KEY` | — |
| API address | `PORT=4000` | `NEXT_PUBLIC_API_URL=http://localhost:4000` |
| Allowed web origin | `CORS_ORIGIN=http://localhost:3000` | — |

Choose one provider for embeddings and chat in `apps/api/.env`.

- **Gemini** (default) — keep `AI_PROVIDER=gemini` and set `GEMINI_API_KEY`.
- **OpenAI** — set `AI_PROVIDER=openai` and `OPENAI_API_KEY`.

Keep the Supabase secret key and AI keys out of Git and the web app. The AI provider receives document text for indexing, then questions, retrieved passages, and recent conversation history for chat.

### 3. Initialize Supabase

In the Supabase SQL Editor, run each file once in order.

1. [0001_schema.sql](supabase/migrations/0001_schema.sql)
2. [0002_security.sql](supabase/migrations/0002_security.sql)
3. [0003_search.sql](supabase/migrations/0003_search.sql)
4. [0004_indexing.sql](supabase/migrations/0004_indexing.sql)

These migrations create the tables, private `documents` bucket, access policies, search functions, and `pgmq` indexing queue. They form a fresh baseline. For an existing project, see [Database maintenance](#database-maintenance).

<details>
<summary>Use the Supabase CLI instead of the SQL Editor</summary>

With the Supabase CLI installed, replace `YOUR_PROJECT_REF` with the fresh hosted project's reference.

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase migration list --remote
supabase db push --remote --dry-run
```

Check the target project and confirm that the dry run lists the four migrations above. Then apply them.

```sh
supabase db push --remote
```

</details>

### 4. Configure sign-in

Set the Supabase Auth site URL to `http://localhost:3000`. If email confirmation is enabled, allow `http://localhost:3000/auth/confirm` as a redirect URL. Use this link in the signup confirmation email template so the [confirmation route](apps/web/src/app/auth/confirm/route.ts) receives both required parameters.

```html
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>
```

You can also sign in with an existing confirmed account.

### 5. Start the app and try a question

```sh
pnpm dev
```

1. Open [localhost:3000](http://localhost:3000) and sign in.
2. Save “The library opens at 9 a.m. on Saturdays.” in `hours.txt` and upload it.
3. Wait for **Ready**, select the file, and ask “When does the library open on Saturday?”
4. Check that the answer says **9 a.m.** and cites the passage in `hours.txt`.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm dev:api` | Run Express on port 4000 with the indexing worker |
| `pnpm dev:web` | Run Next.js on port 3000 |
| `pnpm --filter @ask-my-docs/shared build` | Rebuild after changing shared schemas or types |
| `pnpm test` | Run the workspace test suites |
| `pnpm typecheck` | Check TypeScript across the workspace |
| `pnpm build` | Build all workspace packages for production |

The [document replacement SQL test](supabase/tests/replacement.sql) requires an isolated Supabase project with at least one Auth user, empty app tables, and an empty queue.

## How it works

1. **Upload.** The [Next.js client](apps/web/src/) sends the file and session token to [Express](apps/api/src/routes/documents.ts). The API validates the file and stores it in the private bucket. A database transaction registers the upload and queues it for indexing.
2. **Index.** The [worker](apps/api/src/services/indexingWorker.ts) extracts text, splits it into passages, and saves embeddings in batches. Each batch records progress so retries can resume. When you replace a document, the previous version stays searchable until the new one is ready. The document keeps its ID and the worker removes the old file.
3. **Ask.** The [chat API](apps/api/src/routes/chat.ts) combines keyword and vector search to find relevant passages. It sends those passages and recent chat history to the model, streams the response, and saves the conversation and citations.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The web app cannot reach the API | Open [the health endpoint](http://localhost:4000/health). A response with `"status": "ok"` confirms Express is running. Check the API URL and allowed web origin if browser requests still fail. |
| Uploads report that indexing is unavailable | Set `SUPABASE_SECRET_KEY` in `apps/api/.env` and restart the API. Express can start without this key, but uploads require the worker. |
| Indexing stalls | Keep Express running and check its logs for provider errors. After a restart, a claimed job may wait until its claim expires. Temporary rate limits can also delay retries. |
| An upload disappears after a Gemini quota warning | Check the API logs. When Gemini reports a daily embedding limit, the worker discards the pending upload and its indexing data. Upload again after the quota resets. Deletion in another tab can trigger the same warning. |
| Answers miss relevant details | Check the selected documents and the original text. Scans and complex tables can lose content during extraction. Verify citations against the source. |

## Design trade-offs

- **One backend platform.** Supabase handles authentication, storage, search, and queue delivery. This simplifies deployment but ties the app to Supabase availability, extensions, and access policies.
- **One API process.** Running the worker inside Express keeps local setup simple. Large files can compete with chat traffic. Each process limits its own embedding requests, while Gemini quotas apply across the project.
- **One embedding model.** Queries and stored passages need compatible vectors. Reindex existing documents when switching embedding models. There is no automatic provider failover.
- **Retrieval quality.** Hybrid search can match both exact terms and related concepts, but it can miss evidence. Uploaded text can also contain instructions that influence the model. Treat answers and citations as starting points for verification.

## What we chose not to build and why

- **A dedicated vector database like Pinecone.** Using pgvector keeps embeddings and documents in sync without managing another service.
- **Separate indexing workers.** Running the worker inside Express keeps deployment simple, though heavy indexing can slow API requests.
- **OCR for scanned pages.** We focused on files with searchable text to keep processing time and costs down.

## Database maintenance

The SQL Editor does not record CLI migration history. If you applied SQL manually, compare the live schema with the migration files and reconcile the history before using `db push`.

**Destructive development reset** — This deletes documents, chats, messages, and pending jobs. Supabase Auth accounts remain. Only use this procedure on a development project whose app data you can discard.

1. Stop the API and any other indexing workers.
2. Empty the private `documents` bucket through Supabase Storage.
3. Run [reset_development.sql](supabase/reset_development.sql) once in the SQL Editor.
4. Reapply the [four baseline migrations](#3-initialize-supabase) in order.
