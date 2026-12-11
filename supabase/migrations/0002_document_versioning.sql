-- Add document versioning columns to public.documents
alter table public.documents
  add column version_group_id uuid not null default gen_random_uuid(),
  add column version_number integer not null default 1 check (version_number >= 1),
  add column is_latest boolean not null default true,
  add column superseded_at timestamptz,
  add column superseded_by uuid references public.documents (id) on delete set null;

-- Guarantee at most one active (latest) version per version group
create unique index documents_latest_per_group_idx
  on public.documents (version_group_id)
  where (is_latest = true);

-- Fast listing of latest documents per user
create index documents_user_id_is_latest_created_at_idx
  on public.documents (user_id, is_latest, created_at desc);

-- Fast version history lookup per group
create index documents_user_id_version_group_idx
  on public.documents (user_id, version_group_id, version_number desc);

-- Ensure hybrid search only retrieves chunks from active (latest) ready documents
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
      and d.is_latest = true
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
