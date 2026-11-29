-- Ejecutar DESPUÉS de crear tu usuario en Authentication > Users.
-- 1) Cambiá el correo y la clave (usá una larga y al azar, de 30 caracteres o más).
-- 2) Ejecutá. Volver a ejecutar con otra clave anula la anterior.
-- No guardes este archivo en GitHub con la clave real.

do $$
declare
  v_correo text := 'TU-CORREO@ejemplo.com';
  v_clave  text := 'CAMBIAR';
  v_usuario uuid;
begin
  if length(v_clave) < 30 then
    raise exception 'La clave tiene que tener 30 caracteres o más';
  end if;

  select id into v_usuario from auth.users where email = lower(v_correo);
  if v_usuario is null then
    raise exception 'No existe un usuario con el correo %', v_correo;
  end if;

  insert into privado.claves_atajo (user_id, hash)
  values (v_usuario, sha256(convert_to(v_clave, 'UTF8')))
  on conflict (user_id) do update set hash = excluded.hash;
end;
$$;
