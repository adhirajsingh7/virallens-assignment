alter table public.documents add column indexing_retry_at timestamptz;

create function public.wait_for_document_embedding_quota(
  p_id uuid, p_token uuid, p_delay_seconds integer
)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  retry_at timestamptz := clock_timestamp() +
    make_interval(secs => greatest(60, least(p_delay_seconds, 172800)));
begin
  update public.document_indexing_jobs
  set lease_token = null, lease_until = null, available_at = retry_at
  where document_id = p_id and lease_token = p_token and lease_until > now();
  if not found then return false; end if;

  update public.documents
  set status = 'pending', indexing_retry_at = retry_at
  where id = p_id;
  return true;
end;
$$;

revoke execute on function public.wait_for_document_embedding_quota(uuid, uuid, integer)
from public, anon, authenticated;
grant execute on function public.wait_for_document_embedding_quota(uuid, uuid, integer)
to service_role;

create function public.clear_document_indexing_wait()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status <> 'pending' then new.indexing_retry_at := null; end if;
  return new;
end;
$$;

create trigger clear_document_indexing_wait before update of status on public.documents
for each row execute function public.clear_document_indexing_wait();
