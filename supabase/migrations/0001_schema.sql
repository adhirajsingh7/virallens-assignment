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
  unique (user_id, file_name),
  file_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
  chunk_count integer not null default 0 check (chunk_count >= 0),
  indexing_total_chunks integer check (indexing_total_chunks >= 0),
  -- Zero means the first upload has not been published yet.
  version_number integer not null default 0 check (version_number >= 0),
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
  version_number integer not null check (version_number > 0),
  chunk_index integer not null check (chunk_index >= 0),
  content text not null,
  fts tsvector generated always as (to_tsvector('english', content)) stored,
  metadata jsonb not null default '{}'::jsonb,
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now(),
  unique (document_id, version_number, chunk_index)
);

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
  unique (id, user_id),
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
  conversation_id uuid not null,
  foreign key (conversation_id, user_id) references public.conversations (id, user_id) on delete cascade,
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

-- One pending upload per document. pgmq controls delivery and retry timing.
create extension if not exists pgmq;
select pgmq.create('ask_my_docs_document_indexing');

create table public.document_indexing_jobs (
  document_id uuid primary key references public.documents (id) on delete cascade,
  queue_message_id bigint not null unique,
  file_path text not null unique,
  file_name text not null,
  title text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  lease_token uuid,
  lease_until timestamptz,
  snapshot_hash text,
  failures integer not null default 0,
  discard_requested boolean not null default false
);

alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.document_indexing_jobs enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
