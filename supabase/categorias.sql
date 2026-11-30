-- Tanda 2: categorías. Ejecutar una vez en SQL Editor.
-- Vacío = automática (la app la deduce de la dirección); con valor = elegida a mano.
alter table public.links add column if not exists categoria text not null default ''
  check (categoria in ('', 'articulos', 'imagenes', 'musica', 'podcasts', 'sociales', 'videos', 'otros'));
