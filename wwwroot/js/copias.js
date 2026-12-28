// Copias ZIP sin compresión. Los archivos se leen como Blob para evitar duplicar adjuntos en memoria.
(() => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const tabla = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const MAX_ZIP = 0xffffffff - 1;
  const MAX_ARCHIVO = 50 * 1024 * 1024;
  const MAX_MANIFIESTO = 32 * 1024 * 1024;
  const exigir = (condicion, mensaje) => { if (!condicion) throw new Error(mensaje); };

  async function crc32(blob) {
    let crc = 0xffffffff;
    const lector = blob.stream().getReader();
    try {
      while (true) {
        const { done, value } = await lector.read();
        if (done) break;
        for (const b of value) crc = tabla[(crc ^ b) & 255] ^ (crc >>> 8);
      }
    } finally { lector.releaseLock(); }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function cabecera(tamano) {
    const bytes = new Uint8Array(tamano), vista = new DataView(bytes.buffer);
    return { bytes, u16: (p, v) => vista.setUint16(p, v, true), u32: (p, v) => vista.setUint32(p, v, true) };
  }

  async function crearZip(entradas) {
    exigir(entradas.length < 65535, 'Hay demasiados archivos para una copia ZIP.');
    const partes = [], directorio = [], nombres = new Set();
    let posicion = 0, longitudDirectorio = 0;
    for (const [nombre, blob] of entradas) {
      exigir(!nombres.has(nombre), 'Nombre repetido en la copia.');
      nombres.add(nombre);
      const n = encoder.encode(nombre), crc = await crc32(blob);
      exigir(n.length < 65536 && posicion + 30 + n.length + blob.size <= MAX_ZIP, 'La copia supera el límite de 4 GB del formato ZIP.');
      const local = cabecera(30);
      local.u32(0, 0x04034b50); local.u16(4, 20); local.u16(6, 0x800);
      local.u32(14, crc); local.u32(18, blob.size); local.u32(22, blob.size); local.u16(26, n.length);
      const central = cabecera(46);
      central.u32(0, 0x02014b50); central.u16(4, 20); central.u16(6, 20); central.u16(8, 0x800);
      central.u32(16, crc); central.u32(20, blob.size); central.u32(24, blob.size);
      central.u16(28, n.length); central.u32(42, posicion);
      partes.push(local.bytes, n, blob); directorio.push(central.bytes, n);
      posicion += 30 + n.length + blob.size; longitudDirectorio += 46 + n.length;
    }
    exigir(posicion + longitudDirectorio + 22 <= MAX_ZIP, 'La copia supera el límite de 4 GB del formato ZIP.');
    const fin = cabecera(22);
    fin.u32(0, 0x06054b50); fin.u16(8, entradas.length); fin.u16(10, entradas.length);
    fin.u32(12, longitudDirectorio); fin.u32(16, posicion);
    return new Blob([...partes, ...directorio, fin.bytes], { type: 'application/zip' });
  }

  // Solo se aceptan ZIP sin compresión creados por MisLinks. Nunca se escriben rutas del ZIP en el servidor.
  async function leerZip(blob) {
    exigir(blob.size >= 22 && blob.size <= MAX_ZIP, 'Archivo ZIP inválido o demasiado grande.');
    const leer = async (a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
    const fin = await leer(blob.size - 22, blob.size);
    exigir(fin.getUint32(0, true) === 0x06054b50 && fin.getUint16(20, true) === 0 &&
      fin.getUint32(4, true) === 0, 'Usá un ZIP de copia generado por MisLinks.');
    const cantidad = fin.getUint16(10, true), largo = fin.getUint32(12, true), inicio = fin.getUint32(16, true);
    exigir(cantidad === fin.getUint16(8, true) && inicio + largo === blob.size - 22, 'Directorio ZIP inválido.');
    const entradas = new Map();
    let p = inicio;
    for (let i = 0; i < cantidad; i++) {
      exigir(p + 46 <= inicio + largo, 'Directorio ZIP incompleto.');
      const c = await leer(p, p + 46);
      const flags = c.getUint16(8, true), metodo = c.getUint16(10, true), crc = c.getUint32(16, true);
      const tam = c.getUint32(24, true), n = c.getUint16(28, true), extra = c.getUint16(30, true);
      const comentario = c.getUint16(32, true), offset = c.getUint32(42, true);
      exigir(c.getUint32(0, true) === 0x02014b50 && (flags & ~0x800) === 0 && metodo === 0 &&
        c.getUint32(20, true) === tam && p + 46 + n + extra + comentario <= inicio + largo && offset + 30 <= inicio,
      'Entrada ZIP inválida.');
      const nombre = decoder.decode(await blob.slice(p + 46, p + 46 + n).arrayBuffer());
      exigir(nombre === 'manifest.json' || /^(archivos|miniaturas)\/\d+$/.test(nombre), 'Ruta de copia inválida.');
      exigir(!entradas.has(nombre) && tam <= (nombre === 'manifest.json' ? MAX_MANIFIESTO : MAX_ARCHIVO), 'Entrada repetida o demasiado grande.');
      const l = await leer(offset, offset + 30);
      const ln = l.getUint16(26, true), le = l.getUint16(28, true), desde = offset + 30 + ln + le;
      exigir(l.getUint32(0, true) === 0x04034b50 && l.getUint16(6, true) === flags && l.getUint16(8, true) === 0 &&
        l.getUint32(14, true) === crc && l.getUint32(18, true) === tam && l.getUint32(22, true) === tam && desde + tam <= inicio,
      'Cabecera de archivo inválida.');
      const nombreLocal = decoder.decode(await blob.slice(offset + 30, offset + 30 + ln).arrayBuffer());
      exigir(nombreLocal === nombre, 'Nombre de archivo inconsistente.');
      const contenido = blob.slice(desde, desde + tam);
      exigir(await crc32(contenido) === crc, 'La copia está dañada.');
      entradas.set(nombre, contenido);
      p += 46 + n + extra + comentario;
    }
    exigir(p === inicio + largo && entradas.has('manifest.json'), 'Falta el manifiesto de la copia.');
    return entradas;
  }

  function validarManifiesto(m, entradas) {
    exigir(m && m.version === 1 && Array.isArray(m.registros), 'Versión de copia desconocida.');
    const texto = (v, max) => typeof v === 'string' && v.length <= max;
    const fecha = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
    const referencia = (v, prefijo) => v === '' || (typeof v === 'string' && v.startsWith(prefijo + '/') && entradas.has(v));
    for (const r of m.registros) {
      exigir(r && ['link', 'nota'].includes(r.tipo) && texto(r.titulo, 300) && r.titulo.length > 0 &&
        texto(r.url, 4000) && (r.tipo === 'nota' ? r.url === '' : /^https?:\/\//i.test(r.url)) &&
        texto(r.descripcion, 1000) && texto(r.contenido, 100000) && fecha(r.creado) &&
        (r.borrado === null || fecha(r.borrado)) && typeof r.revisado === 'boolean' &&
        ['', 'articulos', 'imagenes', 'musica', 'podcasts', 'sociales', 'videos', 'otros'].includes(r.categoria) &&
        Array.isArray(r.etiquetas) && r.etiquetas.every(e => typeof e === 'string') &&
        referencia(r.miniatura, 'miniaturas') && Array.isArray(r.adjuntos) && r.adjuntos.length <= 20,
      'Hay un registro inválido en la copia.');
      if (r.tipo === 'link') {
        let url; try { url = new URL(r.url); } catch { throw new Error('La copia contiene una URL inválida.'); }
        exigir(['http:', 'https:'].includes(url.protocol), 'La copia contiene una URL inválida.');
      }
      for (const a of r.adjuntos) exigir(a && referencia(a.ruta, 'archivos') && a.ruta !== '' &&
        referencia(a.mini, 'archivos') && texto(a.nombre, 200) && texto(a.tipo, 200) &&
        Number.isSafeInteger(a.tamano) && a.tamano >= 0 && a.tamano === entradas.get(a.ruta).size,
      'Hay un adjunto inválido en la copia.');
    }
  }

  async function leerCopia(blob) {
    const entradas = await leerZip(blob);
    let manifiesto;
    try { manifiesto = JSON.parse(await entradas.get('manifest.json').text()); }
    catch { throw new Error('El manifiesto de la copia no es válido.'); }
    validarManifiesto(manifiesto, entradas);
    return { entradas, manifiesto };
  }

  const rutaHttp = ruta => ruta.split('/').map(encodeURIComponent).join('/');
  const cabeceras = c => ({ apikey: c.clave, Authorization: `Bearer ${c.token}` });
  async function pedir(c, ruta, opciones = {}) {
    const r = await fetch(c.baseUrl + ruta, { ...opciones, headers: { ...cabeceras(c), ...opciones.headers } });
    if (!r.ok) { await r.body?.cancel(); const e = new Error(`Supabase respondió ${r.status}.`); e.estado = r.status; throw e; }
    return r;
  }

  async function crearCopia(registros, c) {
    const entradas = [], referencias = new Map();
    let total = 0;
    async function incluir(bucket, ruta, prefijo) {
      if (!ruta) return '';
      const clave = bucket + '/' + ruta;
      if (referencias.has(clave)) return referencias.get(clave);
      const r = await pedir(c, `/storage/v1/object/${bucket}/${rutaHttp(ruta)}`);
      const blob = await r.blob();
      exigir(blob.size <= MAX_ARCHIVO, 'Un archivo supera los 50 MB.');
      total += blob.size;
      exigir(total <= MAX_ZIP, 'La copia supera el límite de 4 GB del formato ZIP.');
      const nombre = `${prefijo}/${entradas.length}`;
      entradas.push([nombre, blob]); referencias.set(clave, nombre);
      return nombre;
    }
    const copia = [];
    for (const r of registros) {
      const miniatura = await incluir('miniaturas', r.miniatura, 'miniaturas');
      const adjuntos = [];
      for (const a of r.adjuntos) adjuntos.push({ ...a, ruta: await incluir('adjuntos', a.ruta, 'archivos'),
        mini: await incluir('adjuntos', a.mini, 'archivos') });
      copia.push({ ...r, miniatura, adjuntos });
    }
    const manifiesto = { version: 1, creado_en: new Date().toISOString(), registros: copia };
    validarManifiesto(manifiesto, new Map(entradas));
    const json = new Blob([JSON.stringify(manifiesto)], { type: 'application/json' });
    exigir(json.size <= MAX_MANIFIESTO, 'El manifiesto supera el límite de 32 MB.');
    entradas.unshift(['manifest.json', json]);
    return crearZip(entradas);
  }

  function resumen(copia) {
    const r = copia.manifiesto.registros;
    return { registros: r.length, adjuntos: r.reduce((n, x) => n + x.adjuntos.length, 0),
      papelera: r.filter(x => x.borrado !== null).length,
      vencidos: r.filter(x => x.borrado !== null && Date.parse(x.borrado) < Date.now() - 30 * 86400000).length };
  }

  async function restaurarCopia(copia, c) {
    let guardados = 0;
    for (const r of copia.manifiesto.registros) {
      const subidos = [];
      let insertando = false;
      async function subir(bucket, archivo, extension, tipo) {
        if (!archivo) return '';
        const ruta = `${c.usuario}/${crypto.randomUUID()}.${extension}`;
        await pedir(c, `/storage/v1/object/${bucket}/${rutaHttp(ruta)}`, { method: 'POST',
          headers: { 'Content-Type': tipo || 'application/octet-stream' }, body: copia.entradas.get(archivo) });
        subidos.push([bucket, ruta]);
        return ruta;
      }
      try {
        const miniatura = await subir('miniaturas', r.miniatura, 'jpg', 'image/jpeg');
        const adjuntos = [];
        for (const a of r.adjuntos) {
          const ext = /\.([a-z0-9]{1,8})$/i.exec(a.nombre)?.[1].toLowerCase() ?? 'bin';
          const tipo = /^[\w.+-]+\/[\w.+-]+$/.test(a.tipo) ? a.tipo : 'application/octet-stream';
          adjuntos.push({ ...a, ruta: await subir('adjuntos', a.ruta, ext, tipo),
            mini: await subir('adjuntos', a.mini, 'jpg', 'image/jpeg') });
        }
        const fila = { tipo: r.tipo, url: r.url, titulo: r.titulo, descripcion: r.descripcion,
          etiquetas: r.etiquetas, miniatura, revisado: r.revisado, creado: r.creado,
          categoria: r.categoria, borrado: r.borrado, contenido: r.contenido,
          adjuntos: adjuntos.map(a => ({ ruta: a.ruta, nombre: a.nombre, tipo: a.tipo, tamano: a.tamano, mini: a.mini })) };
        insertando = true;
        await pedir(c, '/rest/v1/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fila) });
        guardados++;
      } catch (e) {
        // Ante un corte durante el INSERT, el servidor pudo haber guardado la fila.
        if (!insertando || (e.estado >= 400 && e.estado < 500)) {
          for (const [bucket, ruta] of subidos) {
            try { await pedir(c, `/storage/v1/object/${bucket}`, { method: 'DELETE',
              headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [ruta] }) }); } catch { }
          }
        }
        const incierto = insertando && !(e.estado >= 400 && e.estado < 500);
        return { guardados, error: `Restauración interrumpida. ${guardados} registros confirmados. ${incierto ? 'El último registro podría haberse guardado. ' : ''}Revisá la colección antes de reintentar. ${e.message}` };
      }
    }
    return { guardados };
  }

  let preparada = null;
  const seguro = f => async (...args) => { try { return await f(...args); } catch (e) { return { error: e.message || 'No se pudo completar la operación.' }; } };
  const api = {
    exportar: seguro(async (registros, c) => {
      const blob = await crearCopia(registros, c), url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `mislinks-copia-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      return { registros: registros.length };
    }),
    preparar: seguro(async () => {
      preparada = null;
      const file = document.getElementById('archivo-copia')?.files?.[0];
      exigir(file, 'Elegí un archivo ZIP de copia.');
      preparada = await leerCopia(file);
      return resumen(preparada);
    }),
    restaurar: seguro(async c => {
      exigir(preparada, 'Primero elegí y revisá una copia.');
      const resultado = await restaurarCopia(preparada, c);
      preparada = null;
      const input = document.getElementById('archivo-copia'); if (input) input.value = '';
      return resultado;
    }),
    descartar() { preparada = null; },
    cancelar() { preparada = null; const input = document.getElementById('archivo-copia'); if (input) input.value = ''; }
  };
  if (typeof window !== 'undefined') window.mislinks.copias = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = { crearZip, leerZip, leerCopia, crearCopia, resumen, restaurarCopia };
})();
