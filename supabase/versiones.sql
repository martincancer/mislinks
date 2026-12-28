-- Ejecutar en SQL Editor antes de publicar la app que usa versiones.
-- También sirve para instalaciones nuevas y se puede ejecutar más de una vez.
alter table public.links add column if not exists version bigint not null default 1
  check (version > 0);

create or replace function public.incrementar_version_link()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  return new;
end;
$$;

drop trigger if exists links_incrementar_version on public.links;
create trigger links_incrementar_version
  before update on public.links
  for each row execute function public.incrementar_version_link();
