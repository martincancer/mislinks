# Mis links

Guardá links y miralos desde Windows y iPhone. Blazor WebAssembly (PWA) + Supabase.

## 1. Supabase (datos y login)

1. Creá un proyecto en <https://supabase.com> (plan Free).
2. En **SQL Editor**, ejecutá completos, en este orden: `supabase/esquema.sql`,
   `supabase/miniaturas.sql`, `supabase/papelera.sql`, `supabase/notas.sql` y
   `supabase/versiones.sql`.
3. En **Authentication > Users > Add user**, creá tu usuario (marcá *Auto Confirm User*).
4. En la configuración de **Authentication**, desactivá **Allow new users to sign up**.
5. Copiá la **Project URL** y la clave **publishable** (o la `anon`) a `wwwroot/appsettings.json`.

La clave publicable puede estar en el repositorio: lo que protege los datos es Row Level Security.
**Nunca** pongas ahí la clave `secret` ni la `service_role`.

## 2. Probar en la PC

Necesitás el SDK de .NET 10.

    dotnet run

Abrí la dirección que muestra la consola.

## 3. Publicar en GitHub Pages

1. Creá un repositorio público y subí el contenido de esta carpeta a la rama `main`
   (el `.csproj` tiene que quedar en la raíz; incluí la carpeta `.github`).
2. En el repositorio: **Settings > Pages > Source: GitHub Actions**.
3. En **Actions**, ejecutá *Publicar en GitHub Pages* (o hacé otro push).
4. La app queda en `https://TU-USUARIO.github.io/TU-REPO/`.

## Interfaz Liquid Glass

MisLinks usa `Flare.Blazor` y `Flare.Theme.LiquidGlass` para los botones
principales, el selector de vista y el buscador. Las preferencias de tema y
paleta siguen guardándose en el dispositivo. `Services/AparienciaFlare.cs`
sincroniza esas preferencias con Flare.

Si agregás una paleta, sumá su color de acento a `AparienciaFlare` y sus colores
claro y oscuro a `wwwroot/css/app.css`.

## 4. Instalar

- **iPhone:** abrí la dirección en Safari > Compartir > **Agregar a inicio**.
- **Windows:** en Edge o Chrome, usá el botón **Instalar** de la barra de direcciones.

Después de publicar cambios, cerrá la app por completo y volvé a abrirla (puede hacer falta dos veces).

## 5. Atajo del iPhone (guardar desde Compartir)

Primero ejecutá `supabase/clave-atajo.sql` con tu correo y una clave larga.
En PowerShell podés generar una así:

    [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')

En la app **Atajos**:

1. Creá un atajo llamado *Guardar link*.
2. En sus detalles, activá **Mostrar en la hoja de compartir** y aceptá solo **URL** y **páginas web de Safari**.
3. Agregá la acción **Obtener URL de la entrada**.
4. Agregá **Obtener contenido de URL** con:
   - URL: `https://TU-PROYECTO.supabase.co/rest/v1/rpc/guardar_link`
   - Método: `POST`
   - Encabezado: `apikey` = tu clave publicable
   - Cuerpo de la solicitud: JSON, con dos campos de texto:
     `p_clave` = tu clave del atajo, `p_url` = la variable *URL* del paso 3
5. Agregá **Mostrar notificación** con el resultado del paso 4.

Los nombres de las acciones pueden variar un poco según la versión de iOS.
Si la notificación dice `Link guardado`, funcionó. El título queda con el nombre del sitio;
para mandar el título de la página, sumá un campo `p_titulo`.

## Autocompletar datos del link

1. En instalaciones anteriores, ejecutá `supabase/descripcion.sql` (una vez).
2. En Supabase: **Edge Functions > Deploy a new function > Via Editor**, nombre `datos-link`,
   pegá `supabase/functions/datos-link/index.ts` y desplegá.

Al actualizar `datos-link`, volvé a desplegar la función para aplicar los cambios.
Para publicaciones públicas de X, la función intenta obtener autor y texto mediante
oEmbed. Si falla, intenta leer la página de la forma habitual. oEmbed no proporciona
una miniatura en esta integración.
La función comprueba los registros DNS IPv4 e IPv6 de cada destino y redirección.
Para leer páginas e imágenes, conecta directamente a una IP pública validada.
En HTTPS conserva el nombre original para SNI y la verificación del certificado.
Cada redirección vuelve a pasar por la validación DNS. Las consultas a los servicios
oEmbed de X y YouTube usan sus propios dominios fijos.

## Sincronización entre equipos

En una instalación existente, ejecutá `supabase/versiones.sql` completo en SQL Editor
antes de publicar la nueva app. El disparador incrementa la versión en cada cambio.
La app compara la versión al guardar y avisa si otro equipo modificó el elemento.
Si hay un conflicto de edición, el formulario conserva el texto para que puedas
copiarlo antes de cancelar y actualizar la lista. Actualizá también la app del iPhone
y Windows para que ambos usen esta comprobación.

## Pruebas locales

Con Node 22.13 o posterior, ejecutá `node tests/datos-link.cjs` para comprobar la
validación de destinos y redirecciones con DNS y HTTP simulados. Para verificar los tipos
de la función con Deno, ejecutá `deno check supabase/functions/datos-link/index.ts`.
La compilación del frontend se comprueba con `dotnet build -c Release`.

## Miniaturas y edición

1. Ejecutá `supabase/miniaturas.sql` en SQL Editor.
2. Volvé a desplegar la función `datos-link` con el contenido actual de `index.ts`.
3. Publicá la app. Al abrirla completa sola los links que no tengan datos.

## Categorías

1. Ejecutá `supabase/categorias.sql` en SQL Editor.
2. Publicá la app.

Cada link recibe una categoría según su dirección (reglas en `Services/Categorias.cs`). Al editarlo podés elegir otra.

## Papelera

1. Ejecutá `supabase/papelera.sql` en SQL Editor.
2. Publicá la app.

**Borrar** manda el link a la papelera, donde se puede restaurar o eliminar para siempre.
El borrado automático a los 30 días viene desactivado; se activa desde la papelera,
vale para todos tus equipos y se ejecuta al abrir o actualizar la app.

## Notas

1. Ejecutá `supabase/notas.sql` en SQL Editor.
2. Publicá la app.

En **Agregar**, si el cuadro tiene solo una dirección se guarda un link; con cualquier otra cosa, una nota.
Los adjuntos van a un almacenamiento privado (hasta 50 MB por archivo, 20 por nota). Las fotos se achican
a 2048 px antes de subirlas, salvo que marques **Guardar original**.
**Exportar** incluye el texto de las notas pero no los archivos.

## Copia de seguridad completa

En **Ajustes → Copia de seguridad**, descargá el ZIP. Incluye los links, notas,
etiquetas, miniaturas, adjuntos y elementos de la papelera. La copia contiene datos
privados y queda sin cifrar en el archivo descargado. Guardala en un lugar seguro.

Para restaurar, elegí el ZIP, pulsá **Revisar copia** y confirmá. La restauración
agrega registros nuevos y puede generar duplicados si ya existen. Conserva las fechas
y el estado de la papelera. Si hay elementos vencidos, desactivá primero el borrado
automático. Revisá el listado antes de repetir una restauración interrumpida.

El formato ZIP se guarda sin compresión, con un límite de 4 GB por copia y 50 MB por
archivo. Mantené abierta la app durante la operación. Las cuentas, contraseñas y
preferencias de Supabase quedan fuera de la copia. Las exportaciones CSV y JSON
siguen disponibles como listados.

Para ejecutar las pruebas locales de copias con Node 22 o posterior, usá
`node tests/copias.cjs`.

## Ajustes e ícono

En **Ajustes** (al final del menú) están el tema, las paletas de colores, la exportación y el cierre de sesión.

La app no puede cambiar su propio ícono. Para usar otro:

1. Copiá los tres archivos de una carpeta de `iconos/` sobre los de `wwwroot/`.
2. Subí el número de `?v=` en `wwwroot/index.html` y `wwwroot/manifest.webmanifest` (por ejemplo, de `2` a `3`).
   Sin ese cambio de dirección, los navegadores siguen mostrando el ícono guardado.
3. Publicá. En el iPhone, quitá la app de la pantalla de inicio y agregala de nuevo (pide iniciar sesión otra vez).
   En Windows, desinstalala e instalala otra vez.

## Actualizar

La app busca lo nuevo sola cuando volvés a ella o a su ventana, y también con el botón **Actualizar** (la flecha circular).
No cierra lo que estés escribiendo ni cambia la sección, la búsqueda o el filtro.
Mientras queda abierta y a la vista no consulta por su cuenta.

## Etiquetas

Arriba de la lista se ven las 8 etiquetas con más links de la sección. Si hay más, aparece **Etiquetas · N**:
abre un panel con todas (con su cantidad) y un buscador. La etiqueta elegida queda siempre a la vista.

## Para tener en cuenta

- El plan Free de Supabase pausa proyectos con poca actividad en una semana. Se reactivan desde el panel.
- No hay backups automáticos: usá **Exportar** cada tanto.
- La app abre sin conexión, pero para ver y guardar links necesita internet.
