-- Upload registration and delivery commit together. Only this entry point accepts
-- authenticated requests. The remaining functions run exclusively for the worker.
create function public.enqueue_document_indexing(
  p_id uuid, p_upload_id uuid, p_replace boolean, p_title text,
  p_file_name text, p_mime_type text, p_size_bytes bigint
) returns public.documents
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  path text := owner_id::text || '/' || p_id::text || '/' || p_upload_id::text;
  doc public.documents;
  message_id bigint;
begin
  if p_replace then
    if exists (select from public.documents where user_id = owner_id and file_name = p_file_name and id <> p_id) then
      raise exception 'Filename already in use' using errcode = '23505';
    end if;
    update public.documents
    set status = 'pending', chunk_count = 0, indexing_total_chunks = 0, error_message = null
    where id = p_id and user_id = owner_id and file_path <> path
    returning * into doc;
    if not found then raise no_data_found; end if;
  else
    insert into public.documents (id, user_id, title, file_name, file_path, mime_type, size_bytes, indexing_total_chunks)
    values (p_id, owner_id, p_title, p_file_name, path, p_mime_type, p_size_bytes, 0)
    returning * into doc;
  end if;

  select * into message_id from pgmq.send('ask_my_docs_document_indexing',
    jsonb_build_object('document_id', p_id));
  insert into public.document_indexing_jobs
    (document_id, queue_message_id, title, file_name, file_path, mime_type, size_bytes)
  values (p_id, message_id, p_title, p_file_name, path, p_mime_type, p_size_bytes);
  return doc;
end;
$$;

create function public.claim_document_indexing(p_lease_token uuid)
returns table (
  document_id uuid, user_id uuid, file_path text, file_name text, mime_type text,
  chunk_count integer, snapshot_hash text, discard_requested boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  delivery record;
  job public.document_indexing_jobs;
begin
  select m.msg_id, m.vt into delivery from pgmq.read('ask_my_docs_document_indexing', 300, 1) m;
  if not found then return; end if;

  select * into job from public.document_indexing_jobs j
    where j.queue_message_id = delivery.msg_id for update skip locked;
  if not found then
    -- A deleted document cascades to its job. A locked job is still checkpointing.
    if exists (select from public.document_indexing_jobs j where j.queue_message_id = delivery.msg_id) then
      perform pgmq.set_vt('ask_my_docs_document_indexing', delivery.msg_id, 1);
    else
      perform pgmq.delete('ask_my_docs_document_indexing', delivery.msg_id);
    end if;
    return;
  end if;

  update public.document_indexing_jobs j set lease_token = p_lease_token, lease_until = delivery.vt
    where j.document_id = job.document_id;
  return query
    update public.documents d set status = 'processing' where d.id = job.document_id
    returning d.id, d.user_id, job.file_path, job.file_name, job.mime_type,
      d.chunk_count, job.snapshot_hash, job.discard_requested;
end;
$$;

-- NULL means lost lease, empty string means success without an old file.
-- Only the final batch publishes the next version and returns the obsolete path.
create function public.checkpoint_document_indexing(
  p_id uuid, p_token uuid, p_total integer, p_hash text, p_start integer, p_chunks jsonb
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  job public.document_indexing_jobs;
  doc public.documents;
  progress integer := p_start + jsonb_array_length(p_chunks);
begin
  select * into job from public.document_indexing_jobs
    where document_id = p_id and lease_token = p_token and lease_until > now()
      and not discard_requested for update;
  if not found then return null; end if;

  select * into strict doc from public.documents where id = p_id for update;
  if doc.chunk_count <> p_start or p_total <= 0 or progress > p_total
     or (job.snapshot_hash is not null and job.snapshot_hash <> p_hash) then
    raise exception 'Indexing progress does not match the saved document';
  end if;

  insert into public.document_chunks (document_id, version_number, chunk_index, content, metadata, embedding)
  select p_id, doc.version_number + 1, p_start + item.ordinality - 1,
    item.value->>'content', item.value->'metadata', (item.value->>'embedding')::extensions.vector(1536)
  from jsonb_array_elements(p_chunks) with ordinality as item(value, ordinality);

  if progress < p_total then
    update public.documents set chunk_count = progress, indexing_total_chunks = p_total where id = p_id;
    update public.document_indexing_jobs set snapshot_hash = p_hash, lease_until = now() + interval '5 minutes'
      where document_id = p_id;
    perform pgmq.set_vt('ask_my_docs_document_indexing', job.queue_message_id, 300);
    return '';
  end if;

  delete from public.document_chunks where document_id = p_id and version_number = doc.version_number;
  update public.documents set status = 'ready', version_number = doc.version_number + 1,
    file_path = job.file_path, file_name = job.file_name, title = job.title,
    mime_type = job.mime_type, size_bytes = job.size_bytes, chunk_count = progress,
    indexing_total_chunks = null, error_message = null where id = p_id;
  delete from public.document_indexing_jobs where document_id = p_id;
  perform pgmq.delete('ask_my_docs_document_indexing', job.queue_message_id);
  return case when doc.file_path <> job.file_path then doc.file_path else '' end;
end;
$$;

-- Retry transient errors, or roll back only the unpublished upload. Daily quota
-- rejections use the same job to retry Storage removal until acknowledged.
create function public.update_indexing_job(
  p_id uuid, p_token uuid, p_action text, p_message text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  job public.document_indexing_jobs;
  doc public.documents;
begin
  select * into job from public.document_indexing_jobs
    where document_id = p_id and lease_token = p_token and lease_until > now() for update;
  if not found then return false; end if;

  if p_action = 'discard' or (p_action = 'retry' and job.failures < 5) then
    update public.document_indexing_jobs set lease_token = null, lease_until = null,
      failures = failures + 1, discard_requested = p_action = 'discard' where document_id = p_id;
    update public.documents set status = 'pending' where id = p_id;
    perform pgmq.set_vt('ask_my_docs_document_indexing', job.queue_message_id,
      case when p_action = 'discard' and not job.discard_requested then 0 else 60 end);
    return false;
  end if;
  if p_action = 'removed' and not job.discard_requested then return false; end if;

  select * into strict doc from public.documents where id = p_id for update;
  delete from public.document_indexing_jobs where document_id = p_id;
  perform pgmq.delete('ask_my_docs_document_indexing', job.queue_message_id);
  if p_action = 'removed' and doc.version_number = 0 then
    delete from public.documents where id = p_id;
    return false;
  end if;

  delete from public.document_chunks where document_id = p_id and version_number > doc.version_number;
  update public.documents set status = case when doc.version_number > 0 then 'ready' else 'failed' end,
    chunk_count = (select count(*) from public.document_chunks where document_id = p_id),
    indexing_total_chunks = null, error_message = p_message where id = p_id;
  -- The worker can now remove a failed replacement's file.
  return doc.file_path <> job.file_path and p_action <> 'removed';
end;
$$;

revoke execute on function public.enqueue_document_indexing(uuid, uuid, boolean, text, text, text, bigint)
  from public, anon;
grant execute on function public.enqueue_document_indexing(uuid, uuid, boolean, text, text, text, bigint)
  to authenticated;
revoke execute on function public.claim_document_indexing(uuid),
  public.checkpoint_document_indexing(uuid, uuid, integer, text, integer, jsonb),
  public.update_indexing_job(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_document_indexing(uuid),
  public.checkpoint_document_indexing(uuid, uuid, integer, text, integer, jsonb),
  public.update_indexing_job(uuid, uuid, text, text) to service_role;
