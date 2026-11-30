-- Tanda 3: papelera. Ejecutar una vez en SQL Editor.

-- Fecha en que se mandó a la papelera; null = no está en la papelera.
alter table public.links add column if not exists borrado timestamptz;

-- Preferencias que tienen que ser iguales en todos tus equipos.
create table if not exists public.ajustes (
  user_id         uuid    primary key default auth.uid() references auth.users (id) on delete cascade,
  vaciar_papelera boolean not null default false
);

alter table public.ajustes enable row level security;

drop policy if exists "ajustes propios" on public.ajustes;
create policy "ajustes propios" on public.ajustes
  for all to authenticated
  using      ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.ajustes from anon, authenticated;
grant select, insert, update on public.ajustes to authenticated;

-- Elimina lo que lleva más de 30 días en la papelera, solo si el usuario lo activó.
-- La fecha y la preferencia se comprueban acá, con el reloj del servidor.
-- Devuelve las rutas de las miniaturas para que la app borre los archivos.
create or replace function public.vaciar_papelera_vencida()
returns setof text
language sql
security invoker
set search_path = ''
as $$
  delete from public.links l
   where l.user_id = (select auth.uid())
     and l.borrado < now() - interval '30 days'
     and exists (select 1 from public.ajustes a
                  where a.user_id = (select auth.uid()) and a.vaciar_papelera)
  returning l.miniatura;
$$;

revoke all on function public.vaciar_papelera_vencida() from public, anon;
grant execute on function public.vaciar_papelera_vencida() to authenticated;
