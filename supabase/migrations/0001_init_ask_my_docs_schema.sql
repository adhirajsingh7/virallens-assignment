-- Enable pgvector extension in extensions schema
create extension if not exists vector with schema extensions;

-- Shared updated_at trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

-- Documents table
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  file_name text not null,
  file_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  status text not null default 'processing' check (status in ('pending', 'processing', 'ready', 'failed')),
  chunk_count integer not null default 0 check (chunk_count >= 0),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index documents_user_id_created_at_idx
  on public.documents (user_id, created_at desc);

create trigger set_documents_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- Document chunks table (1536 dims for OpenAI text-embedding-3-small)
create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null,
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  metadata jsonb not null default '{}'::jsonb,
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now(),
  unique (document_id, chunk_index)
);

create index document_chunks_user_id_idx
  on public.document_chunks (user_id);

create index document_chunks_document_id_idx
  on public.document_chunks (document_id);

create index document_chunks_fts_idx
  on public.document_chunks using gin (fts);

create index document_chunks_embedding_hnsw_idx
  on public.document_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- Conversations table
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Chat',
  document_ids uuid[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index conversations_user_id_updated_at_idx
  on public.conversations (user_id, updated_at desc);

create trigger set_conversations_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();

-- Messages table
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index messages_conversation_id_created_at_idx
  on public.messages (conversation_id, created_at asc);

create index messages_user_id_idx
  on public.messages (user_id);

-- Table privileges (defense in depth: no anon access to private user tables)
revoke all on table public.documents from anon;
revoke all on table public.document_chunks from anon;
revoke all on table public.conversations from anon;
revoke all on table public.messages from anon;

grant select, insert, update, delete on table public.documents to authenticated;
grant select, insert, delete on table public.document_chunks to authenticated;
grant select, insert, update, delete on table public.conversations to authenticated;
grant select, insert, delete on table public.messages to authenticated;

-- Enable Row Level Security
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Documents RLS policies
create policy "Users can view their own documents"
  on public.documents for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own documents"
  on public.documents for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own documents"
  on public.documents for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own documents"
  on public.documents for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Document chunks RLS policies
create policy "Users can view their own document chunks"
  on public.document_chunks for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own document chunks"
  on public.document_chunks for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.documents d
      where d.id = document_id
        and d.user_id = (select auth.uid())
    )
  );

create policy "Users can delete their own document chunks"
  on public.document_chunks for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Conversations RLS policies
create policy "Users can view their own conversations"
  on public.conversations for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own conversations"
  on public.conversations for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own conversations"
  on public.conversations for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own conversations"
  on public.conversations for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Messages RLS policies
create policy "Users can view their own messages"
  on public.messages for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert their own messages"
  on public.messages for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.conversations c
      where c.id = conversation_id
        and c.user_id = (select auth.uid())
    )
  );

create policy "Users can delete their own messages"
  on public.messages for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Hybrid semantic + keyword search RPC (SECURITY INVOKER so RLS is enforced)
create or replace function public.match_document_chunks(
  query_text text,
  query_embedding extensions.vector(1536),
  match_count int default 8,
  similarity_threshold float default 0.2,
  filter_document_ids uuid[] default null,
  full_text_weight float default 0.4,
  semantic_weight float default 1.0,
  rrf_k int default 50
)
returns table (
  id uuid,
  document_id uuid,
  document_title text,
  chunk_index integer,
  content text,
  metadata jsonb,
  similarity float,
  score float
)
language sql
stable
security invoker
set search_path = ''
as $$
  with scoped_chunks as (
    select
      dc.id,
      dc.document_id,
      d.title as document_title,
      dc.chunk_index,
      dc.content,
      dc.fts,
      dc.metadata,
      dc.embedding,
      (1.0 - (dc.embedding operator(extensions.<=>) query_embedding))::float as similarity
    from public.document_chunks dc
    inner join public.documents d
      on d.id = dc.document_id
    where d.status = 'ready'
      and (
        filter_document_ids is null
        or pg_catalog.cardinality(filter_document_ids) = 0
        or dc.document_id = any(filter_document_ids)
      )
  ),
  semantic as (
    select
      sc.id,
      row_number() over (order by sc.embedding operator(extensions.<=>) query_embedding asc) as rank_ix
    from scoped_chunks sc
    where sc.similarity >= similarity_threshold
    order by sc.embedding operator(extensions.<=>) query_embedding asc
    limit least(greatest(match_count, 1), 30) * 3
  ),
  full_text as (
    select
      sc.id,
      row_number() over (
        order by pg_catalog.ts_rank_cd(sc.fts, pg_catalog.websearch_to_tsquery('english', query_text)) desc
      ) as rank_ix
    from scoped_chunks sc
    where pg_catalog.length(pg_catalog.btrim(coalesce(query_text, ''))) > 0
      and sc.fts @@ pg_catalog.websearch_to_tsquery('english', query_text)
    order by rank_ix asc
    limit least(greatest(match_count, 1), 30) * 3
  )
  select
    sc.id,
    sc.document_id,
    sc.document_title,
    sc.chunk_index,
    sc.content,
    sc.metadata,
    sc.similarity,
    (
      coalesce(1.0 / (rrf_k + full_text.rank_ix), 0.0) * full_text_weight +
      coalesce(1.0 / (rrf_k + semantic.rank_ix), 0.0) * semantic_weight
    )::float as score
  from semantic
  full outer join full_text
    on semantic.id = full_text.id
  inner join scoped_chunks sc
    on sc.id = coalesce(semantic.id, full_text.id)
  order by score desc, sc.similarity desc
  limit least(greatest(match_count, 1), 30);
$$;

revoke execute on function public.match_document_chunks(
  text,
  extensions.vector(1536),
  int,
  float,
  uuid[],
  float,
  float,
  int
) from anon;

grant execute on function public.match_document_chunks(
  text,
  extensions.vector(1536),
  int,
  float,
  uuid[],
  float,
  float,
  int
) to authenticated;

-- Private storage bucket for uploaded documents (25 MB limit)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  26214400,
  array[
    'application/pdf',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies: users can only access files under <user_id>/...
create policy "Users can read their own document files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can upload their own document files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can update their own document files"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can delete their own document files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
