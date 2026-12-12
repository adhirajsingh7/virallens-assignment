-- Document writes go through the upload and worker functions.
revoke all on public.documents, public.document_chunks, public.conversations,
  public.messages, public.document_indexing_jobs from public, anon, authenticated;
grant select, delete on public.documents to authenticated;
grant select on public.document_chunks to authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete on public.messages to authenticated;
grant select on public.documents to service_role;

create policy own_documents on public.documents to authenticated
  using (user_id = (select auth.uid()));

-- Staged chunks stay invisible even to direct queries from their owner.
create policy published_chunks on public.document_chunks for select to authenticated
  using (exists (
    select 1 from public.documents d
    where d.id = document_chunks.document_id
      and d.version_number = document_chunks.version_number
      and d.user_id = (select auth.uid())
  ));

create policy own_conversations on public.conversations to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The composite foreign key also enforces conversation ownership.
create policy own_messages on public.messages to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Private storage bucket for uploaded documents (25 MB limit)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  26214400,
  array[
    'application/pdf',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies: users can only access files under <user_id>/...
create policy "Users can read their own document files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can upload their own document files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can update their own document files"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create policy "Users can delete their own document files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
