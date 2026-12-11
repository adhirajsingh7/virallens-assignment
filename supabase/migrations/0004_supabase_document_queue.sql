create extension if not exists pgmq;
select pgmq.create('ask_my_docs_document_indexing');

-- Start with an empty queue. Keep any saved chunks from the retired jobs.
lock table public.document_indexing_jobs in access exclusive mode;
update public.documents as d
set status = 'failed',
    error_message = 'Indexing stopped when the queue was replaced. Upload this file again to index it.'
from public.document_indexing_jobs as j
where d.id = j.document_id and d.status in ('pending', 'processing');
delete from public.document_indexing_jobs;

alter table public.document_indexing_jobs
  add column queue_message_id bigint not null unique;
drop index if exists public.document_indexing_jobs_available_idx;

-- Keep the delivery message and its checkpoint state in the same transaction.
create function public.sync_document_indexing_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  queue_name constant text := 'ask_my_docs_document_indexing';
  delay_seconds integer;
begin
  if tg_op = 'INSERT' then
    select message_id into new.queue_message_id
    from pgmq.send(queue_name, pg_catalog.jsonb_build_object('document_id', new.document_id))
      as sent(message_id);
  elsif tg_op = 'DELETE' then
    perform pgmq.delete(queue_name, old.queue_message_id);
    return old;
  elsif new.lease_token is not null and new.lease_token is distinct from old.lease_token then
    -- pgmq.read already set this message's visibility timeout.
    return new;
  elsif new.lease_until is distinct from old.lease_until
     or new.available_at is distinct from old.available_at then
    delay_seconds := greatest(0, ceil(extract(epoch from
      (coalesce(new.lease_until, new.available_at) - clock_timestamp())))::integer);
    perform pgmq.set_vt(queue_name, new.queue_message_id, delay_seconds);
  end if;
  return new;
end;
$$;

revoke execute on function public.sync_document_indexing_message() from public, anon, authenticated;
create trigger sync_document_indexing_message
before insert or update or delete on public.document_indexing_jobs
for each row execute function public.sync_document_indexing_message();

create or replace function public.claim_document_indexing(p_lease_token uuid)
returns setof public.document_indexing_jobs
language plpgsql security definer set search_path = '' as $$
declare
  queue_name constant text := 'ask_my_docs_document_indexing';
  delivery record;
  job public.document_indexing_jobs;
begin
  select m.msg_id, m.vt into delivery from pgmq.read(queue_name, 300, 1) as m;
  if not found then return; end if;

  -- A checkpoint or deletion can hold the job lock while updating its message.
  select * into job from public.document_indexing_jobs
  where queue_message_id = delivery.msg_id
  for update skip locked;
  if not found then
    if exists (select 1 from public.document_indexing_jobs where queue_message_id = delivery.msg_id) then
      perform pgmq.set_vt(queue_name, delivery.msg_id, 1);
    else
      perform pgmq.delete(queue_name, delivery.msg_id);
    end if;
    return;
  end if;

  update public.document_indexing_jobs
  set lease_token = p_lease_token, lease_until = delivery.vt
  where document_id = job.document_id
  returning * into job;

  update public.documents set status = 'processing' where id = job.document_id;
  return next job;
end;
$$;

revoke execute on function public.claim_document_indexing(uuid) from public, anon, authenticated;
grant execute on function public.claim_document_indexing(uuid) to service_role;
