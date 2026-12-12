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
  with scoped_chunks as not materialized (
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
    where dc.version_number = d.version_number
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
) from public, anon;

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
