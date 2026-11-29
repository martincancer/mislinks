-- Tanda 1: miniaturas y completado automático. Ejecutar una vez en SQL Editor.
alter table public.links add column if not exists miniatura text not null default '';
alter table public.links add column if not exists revisado boolean not null default false;

-- Bucket para las miniaturas. Se ven por su dirección (nombre al azar);
-- subir, listar y borrar solo puede el dueño de cada carpeta.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('miniaturas', 'miniaturas', true, 524288, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "miniaturas propias: subir" on storage.objects;
create policy "miniaturas propias: subir" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'miniaturas' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "miniaturas propias: ver" on storage.objects;
create policy "miniaturas propias: ver" on storage.objects
  for select to authenticated
  using (bucket_id = 'miniaturas' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "miniaturas propias: borrar" on storage.objects;
create policy "miniaturas propias: borrar" on storage.objects
  for delete to authenticated
  using (bucket_id = 'miniaturas' and (storage.foldername(name))[1] = (select auth.uid())::text);
