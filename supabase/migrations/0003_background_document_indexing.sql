alter table public.documents
  add column indexing_total_chunks integer check (indexing_total_chunks >= 0);

create table public.document_indexing_jobs (
  document_id uuid primary key references public.documents (id) on delete cascade,
  user_id uuid not null,
  version_group_id uuid not null,
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  snapshot_hash text,
  failures integer not null default 0,
  unique (user_id, version_group_id)
);

create index document_indexing_jobs_available_idx
  on public.document_indexing_jobs (available_at, document_id);

alter table public.document_indexing_jobs enable row level security;
revoke all on public.document_indexing_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.document_indexing_jobs to service_role;
grant select, update on public.documents, public.conversations to service_role;
grant insert on public.document_chunks to service_role;

create function public.enqueue_document_indexing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then
    if pg_catalog.split_part(new.file_path, '/', 1) <> new.user_id::text
       or pg_catalog.split_part(new.file_path, '/', 2) <> new.id::text
       or pg_catalog.split_part(new.file_path, '/', 3) !~ '^[a-zA-Z0-9._-]+$'
       or pg_catalog.split_part(new.file_path, '/', 3) in ('.', '..')
       or pg_catalog.array_length(pg_catalog.string_to_array(new.file_path, '/'), 1) <> 3
       or new.chunk_count <> 0 then
      raise exception 'Invalid indexing document';
    end if;

    insert into public.document_indexing_jobs (document_id, user_id, version_group_id)
    values (new.id, new.user_id, new.version_group_id);
  end if;
  return new;
end;
$$;

create trigger enqueue_document_indexing
after insert on public.documents
for each row execute function public.enqueue_document_indexing();

create function public.claim_document_indexing(p_lease_token uuid)
returns setof public.document_indexing_jobs
language plpgsql security invoker set search_path = '' as $$
declare
  job public.document_indexing_jobs;
begin
  update public.document_indexing_jobs as j
  set lease_token = p_lease_token, lease_until = now() + interval '5 minutes'
  where j.document_id = (
    select q.document_id
    from public.document_indexing_jobs q
    where q.available_at <= now() and (q.lease_until is null or q.lease_until <= now())
    order by q.available_at, q.document_id
    limit 1 for update skip locked
  )
  returning j.* into job;

  if found then
    update public.documents set status = 'processing' where id = job.document_id;
    return next job;
  end if;
end;
$$;

create function public.checkpoint_document_indexing(
  p_id uuid, p_token uuid, p_total integer, p_hash text, p_start integer, p_chunks jsonb
)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  job public.document_indexing_jobs;
  current_doc public.documents;
  previous_id uuid;
  next_count integer := p_start + pg_catalog.jsonb_array_length(p_chunks);
begin
  select * into job from public.document_indexing_jobs
  where document_id = p_id and lease_token = p_token and lease_until > now()
  for update;
  if not found then return false; end if;

  select * into current_doc from public.documents where id = p_id for update;
  if not found then return false; end if;
  if current_doc.chunk_count <> p_start or next_count > p_total
     or (job.snapshot_hash is not null and job.snapshot_hash <> p_hash) then
    raise exception 'Indexing progress does not match the saved document';
  end if;

  insert into public.document_chunks (document_id, user_id, chunk_index, content, metadata, embedding)
  select p_id, job.user_id, p_start + item.ordinality::integer - 1,
    item.value->>'content', item.value->'metadata',
    (item.value->>'embedding')::extensions.vector(1536)
  from pg_catalog.jsonb_array_elements(p_chunks) with ordinality as item(value, ordinality);

  update public.documents
  set chunk_count = next_count, indexing_total_chunks = p_total
  where id = p_id;

  if next_count < p_total then
    update public.document_indexing_jobs
    set snapshot_hash = p_hash, lease_until = now() + interval '5 minutes'
    where document_id = p_id;
    return true;
  end if;

  select id into previous_id from public.documents
  where user_id = job.user_id and version_group_id = job.version_group_id
    and is_latest and id <> p_id;
  if previous_id is not null then
    update public.documents
    set is_latest = false, superseded_at = now(), superseded_by = p_id
    where id = previous_id;

    update public.conversations as c
    set document_ids = array(
      select replacement.id
      from unnest(pg_catalog.array_replace(c.document_ids, previous_id, p_id))
        with ordinality as replacement(id, position)
      group by replacement.id
      order by min(replacement.position)
    )
    where c.user_id = job.user_id and previous_id = any(c.document_ids);
  end if;

  update public.documents
  set status = 'ready', is_latest = true, error_message = null
  where id = p_id;
  delete from public.document_indexing_jobs where document_id = p_id;
  return true;
end;
$$;

create function public.defer_document_indexing(
  p_id uuid, p_token uuid, p_retry boolean, p_message text
)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  job public.document_indexing_jobs;
begin
  select * into job from public.document_indexing_jobs
  where document_id = p_id and lease_token = p_token and lease_until > now()
  for update;
  if not found then return; end if;

  if p_retry and job.failures < 5 then
    update public.document_indexing_jobs
    set lease_token = null, lease_until = null, failures = failures + 1,
      available_at = now() + interval '1 minute'
    where document_id = p_id;
    update public.documents set status = 'pending' where id = p_id;
  else
    update public.documents set status = 'failed', error_message = p_message where id = p_id;
    delete from public.document_indexing_jobs where document_id = p_id;
  end if;
end;
$$;

revoke execute on function public.enqueue_document_indexing() from public, anon, authenticated;
revoke execute on function public.claim_document_indexing(uuid) from public, anon, authenticated;
revoke execute on function public.checkpoint_document_indexing(uuid, uuid, integer, text, integer, jsonb) from public, anon, authenticated;
revoke execute on function public.defer_document_indexing(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_document_indexing(uuid) to service_role;
grant execute on function public.checkpoint_document_indexing(uuid, uuid, integer, text, integer, jsonb) to service_role;
grant execute on function public.defer_document_indexing(uuid, uuid, boolean, text) to service_role;
