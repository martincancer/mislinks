-- Tanda 4: notas con adjuntos. Ejecutar una vez en SQL Editor (después de papelera.sql).
-- Las notas se guardan en la misma tabla que los links: así comparten etiquetas, búsqueda y papelera.

alter table public.links add column if not exists tipo      text  not null default 'link';
alter table public.links add column if not exists contenido text  not null default '';
alter table public.links add column if not exists adjuntos  jsonb not null default '[]';

-- Un link necesita dirección; una nota no la lleva.
alter table public.links drop constraint if exists links_url_check;
alter table public.links drop constraint if exists links_forma_check;
alter table public.links add constraint links_forma_check check (
  (tipo = 'link' and url ~* '^https?://' and length(url) <= 4000) or
  (tipo = 'nota' and url = '')
);
alter table public.links drop constraint if exists links_contenido_check;
alter table public.links add constraint links_contenido_check check (length(contenido) <= 100000);
alter table public.links drop constraint if exists links_adjuntos_check;
alter table public.links add constraint links_adjuntos_check check (jsonb_typeof(adjuntos) = 'array');

-- Bucket PRIVADO para los adjuntos: sin sesión no se pueden ver. Hasta 50 MB por archivo.
insert into storage.buckets (id, name, public, file_size_limit)
values ('adjuntos', 'adjuntos', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "adjuntos propios: subir" on storage.objects;
create policy "adjuntos propios: subir" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "adjuntos propios: ver" on storage.objects;
create policy "adjuntos propios: ver" on storage.objects
  for select to authenticated
  using (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "adjuntos propios: borrar" on storage.objects;
create policy "adjuntos propios: borrar" on storage.objects
  for delete to authenticated
  using (bucket_id = 'adjuntos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- La limpieza automática de la papelera ahora tiene que informar también los adjuntos.
-- Cambia de nombre para que una versión anterior de la app no reciba datos que no entiende.
drop function if exists public.vaciar_papelera_vencida();

create or replace function public.purgar_papelera()
returns table (miniatura text, adjuntos jsonb)
language sql
security invoker
set search_path = ''
as $$
  delete from public.links l
   where l.user_id = (select auth.uid())
     and l.borrado < now() - interval '30 days'
     and exists (select 1 from public.ajustes a
                  where a.user_id = (select auth.uid()) and a.vaciar_papelera)
  returning l.miniatura, l.adjuntos;
$$;

revoke all on function public.purgar_papelera() from public, anon;
grant execute on function public.purgar_papelera() to authenticated;
