-- Ejecutar completo en Supabase: SQL Editor > New query > Run.
-- En una instalación nueva, ejecutá después miniaturas.sql, papelera.sql y notas.sql.

create table if not exists public.links (
  id        bigint generated always as identity primary key,
  user_id   uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  url       text        not null check (url ~* '^https?://' and length(url) <= 4000),
  titulo    text        not null check (length(titulo) between 1 and 300),
  etiquetas text[]      not null default '{}',
  creado    timestamptz not null default now()
);

alter table public.links
  add column if not exists descripcion text not null default ''
  check (length(descripcion) <= 1000);

-- Para miniaturas ejecutá además supabase/miniaturas.sql
alter table public.links add column if not exists miniatura text not null default '';
alter table public.links add column if not exists revisado boolean not null default false;
-- Categoría elegida a mano; vacía = automática
alter table public.links add column if not exists categoria text not null default ''
  check (categoria in ('', 'articulos', 'imagenes', 'musica', 'podcasts', 'sociales', 'videos', 'otros'));

create index if not exists links_usuario_creado on public.links (user_id, creado desc);

-- Row Level Security: cada usuario ve y modifica solo sus filas.
alter table public.links enable row level security;

drop policy if exists "links propios" on public.links;
create policy "links propios" on public.links
  for all to authenticated
  using      ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.links from anon, authenticated;
grant select, insert, update, delete on public.links to authenticated;

-- Clave para el Atajo del iPhone. Se guarda solo su hash, en un esquema que la API no expone.
create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.claves_atajo (
  user_id uuid  primary key references auth.users (id) on delete cascade,
  hash    bytea not null unique
);

-- Única operación que permite la clave del Atajo: agregar un link.
create or replace function public.guardar_link(p_clave text, p_url text, p_titulo text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid;
  v_titulo  text;
begin
  select c.user_id into v_usuario
    from privado.claves_atajo c
   where c.hash = sha256(convert_to(p_clave, 'UTF8'));

  if v_usuario is null then
    raise exception 'Clave incorrecta' using errcode = '28000';
  end if;

  v_titulo := left(coalesce(nullif(btrim(p_titulo), ''),
                            substring(p_url from '^[a-zA-Z]+://(?:www\.)?([^/?#]+)'),
                            'Sin título'), 300);

  insert into public.links (user_id, url, titulo)
  values (v_usuario, btrim(p_url), v_titulo);

  return 'Link guardado';
end;
$$;

revoke all on function public.guardar_link(text, text, text) from public, anon, authenticated;
grant execute on function public.guardar_link(text, text, text) to anon;
