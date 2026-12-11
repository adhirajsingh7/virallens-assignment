alter table public.document_indexing_jobs
  add column discard_requested boolean not null default false;

-- Wake uploads previously held for the daily quota reset so the worker can remove them.
update public.document_indexing_jobs as j
set discard_requested = true, lease_token = null, lease_until = null, available_at = clock_timestamp()
from public.documents as d
where j.document_id = d.id and d.status = 'pending' and d.indexing_retry_at is not null;

create function public.discard_document_indexing(
  p_id uuid, p_token uuid, p_file_removed boolean
)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  job public.document_indexing_jobs;
begin
  select * into job from public.document_indexing_jobs
  where document_id = p_id and lease_token = p_token and lease_until > now()
  for update;
  if not found then return false; end if;

  if p_file_removed then
    if not job.discard_requested then return false; end if;
    delete from public.documents where id = p_id and user_id = job.user_id;
  else
    update public.document_indexing_jobs
    set discard_requested = true, lease_token = null, lease_until = null,
      available_at = clock_timestamp() +
        case when job.discard_requested then interval '1 minute' else interval '0 seconds' end
    where document_id = p_id;
  end if;
  return true;
end;
$$;

grant delete on public.documents to service_role;
revoke execute on function public.discard_document_indexing(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.discard_document_indexing(uuid, uuid, boolean) to service_role;

drop function public.wait_for_document_embedding_quota(uuid, uuid, integer);
drop trigger clear_document_indexing_wait on public.documents;
drop function public.clear_document_indexing_wait();
alter table public.documents drop column indexing_retry_at;
