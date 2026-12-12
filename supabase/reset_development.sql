-- DESTRUCTIVE. Stop workers and empty the documents bucket via Storage first.
-- Removes only Ask My Docs app data and policies. Auth accounts remain intact.
begin;

drop policy if exists "Users can read their own document files" on storage.objects;
drop policy if exists "Users can upload their own document files" on storage.objects;
drop policy if exists "Users can update their own document files" on storage.objects;
drop policy if exists "Users can delete their own document files" on storage.objects;

drop function if exists public.claim_document_indexing(uuid);
drop function if exists public.checkpoint_document_indexing(uuid, uuid, integer, text, integer, jsonb);
drop function if exists public.defer_document_indexing(uuid, uuid, boolean, text);
drop function if exists public.discard_document_indexing(uuid, uuid, boolean);
drop function if exists public.wait_for_document_embedding_quota(uuid, uuid, integer);
drop function if exists public.update_indexing_job(uuid, uuid, text, text);
drop function if exists public.enqueue_document_indexing(uuid, uuid, boolean, text, text, text, bigint);
drop function if exists public.match_document_chunks(text, extensions.vector, integer,
  double precision, uuid[], double precision, double precision, integer);

drop table if exists public.messages, public.conversations, public.document_indexing_jobs,
  public.document_chunks, public.documents;

drop function if exists public.enqueue_document_indexing();
drop function if exists public.sync_document_indexing_message();
drop function if exists public.clear_document_indexing_wait();
drop function if exists public.set_updated_at();

do $$
begin
  if to_regclass('pgmq.q_ask_my_docs_document_indexing') is not null then
    perform pgmq.drop_queue('ask_my_docs_document_indexing');
  end if;
end;
$$;

commit;
