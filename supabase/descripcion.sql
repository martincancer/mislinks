-- Agrega la descripción a una instalación existente. Ejecutar una vez en SQL Editor.
alter table public.links
  add column if not exists descripcion text not null default ''
  check (length(descripcion) <= 1000);
