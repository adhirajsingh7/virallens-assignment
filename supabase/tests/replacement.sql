-- Run in an isolated project with at least one auth user and empty app tables and queue.
begin;
select set_config('request.jwt.claim.sub', (select id::text from auth.users limit 1), true);
set local role authenticated;
select public.enqueue_document_indexing('11111111-1111-4111-8111-111111111111', gen_random_uuid(),
  false, 'Original', 'original.txt', 'text/plain', 10);

set local role service_role;
do $$
declare
  doc_id uuid := '11111111-1111-4111-8111-111111111111';
  token uuid := gen_random_uuid();
  batch jsonb := jsonb_build_array(jsonb_build_object('content', 'original', 'metadata', '{}'::jsonb,
    'embedding', array_fill(1, array[1536])));
begin
  perform public.claim_document_indexing(token);
  assert public.checkpoint_document_indexing(doc_id, token, 1, 'a', 0, batch) = '';
end;
$$;
set local role authenticated;
insert into public.conversations (user_id, document_ids)
  values (auth.uid(), array['11111111-1111-4111-8111-111111111111'::uuid]);
select public.enqueue_document_indexing('11111111-1111-4111-8111-111111111111', gen_random_uuid(),
  true, 'New', 'new.txt', 'text/plain', 20);
set local role service_role;
do $$
declare
  doc_id uuid := '11111111-1111-4111-8111-111111111111';
  token uuid := gen_random_uuid();
  batch jsonb := jsonb_build_array(jsonb_build_object('content', 'replacement', 'metadata', '{}'::jsonb,
    'embedding', array_fill(1, array[1536])));
begin
  perform public.claim_document_indexing(token);
  assert public.checkpoint_document_indexing(doc_id, gen_random_uuid(), 2, 'b', 0, batch) is null;
  assert public.checkpoint_document_indexing(doc_id, token, 2, 'b', 0, batch) = '';
  perform set_config('test.token', token::text, true);
end;
$$;
set local role authenticated;
do $$
begin
  assert (select count(*) = 1 and min(content) = 'original' from public.document_chunks);
  assert (select count(*) = 1 and min(content) = 'original' from public.match_document_chunks(
    'original', array_fill(1, array[1536])::extensions.vector));
end;
$$;
do $$
declare
  owner_id uuid := auth.uid();
begin
  assert not has_function_privilege('authenticated', 'public.claim_document_indexing(uuid)', 'EXECUTE');
  assert not has_table_privilege('authenticated', 'public.document_chunks', 'INSERT');
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  assert not exists (select from public.documents);
  assert not exists (select from public.document_chunks);
  begin
    perform public.enqueue_document_indexing('11111111-1111-4111-8111-111111111111', gen_random_uuid(),
      true, 'Wrong owner', 'new.txt', 'text/plain', 20);
    raise exception 'A different user replaced the document';
  exception when no_data_found then null;
  end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
end;
$$;
set local role service_role;
do $$
declare
  doc_id uuid := '11111111-1111-4111-8111-111111111111';
  batch jsonb := jsonb_build_array(jsonb_build_object('content', 'replacement', 'metadata', '{}'::jsonb,
    'embedding', array_fill(1, array[1536])));
begin
  assert public.checkpoint_document_indexing(doc_id, current_setting('test.token')::uuid,
    2, 'b', 1, batch) <> '';
end;
$$;
set local role authenticated;
select public.enqueue_document_indexing('11111111-1111-4111-8111-111111111111', gen_random_uuid(),
  true, 'Rejected', 'bad.txt', 'text/plain', 20);
set local role service_role;
do $$
declare
  token uuid := gen_random_uuid();
begin
  perform public.claim_document_indexing(token);
  assert public.update_indexing_job('11111111-1111-4111-8111-111111111111', token, 'fail', 'bad file');
end;
$$;
reset role;
do $$
begin
  assert (select count(*) = 2 and min(version_number) = 2 from public.document_chunks);
  assert (select version_number = 2 and title = 'New' and status = 'ready' from public.documents
    where id = '11111111-1111-4111-8111-111111111111');
  assert exists (select from public.conversations where '11111111-1111-4111-8111-111111111111' = any(document_ids));
  assert not exists (select from public.document_indexing_jobs);
end;
$$;
rollback;
