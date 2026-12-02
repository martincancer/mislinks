// Preferencias, tema y descargas. localStorage puede fallar (modo privado), por eso los try.
window.mislinks = {
  leer(clave) {
    try { return localStorage.getItem(clave); } catch { return null; }
  },
  guardar(clave, valor) {
    try { localStorage.setItem(clave, valor); } catch { }
  },
  quitar(clave) {
    try { localStorage.removeItem(clave); } catch { }
  },
  tema(valor) {
    this.guardar('mislinks.tema', valor);
    this.aplicarTema(valor);
  },
  aplicarTema(valor) {
    const oscuro = valor === 'oscuro' ||
      (valor !== 'claro' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
    this.colorDeBarra();
  },
  paleta(valor) {
    this.guardar('mislinks.paleta', valor);
    this.aplicarPaleta(valor);
  },
  aplicarPaleta(valor) {
    document.documentElement.dataset.paleta = valor || 'resaltador';
    this.colorDeBarra();
  },
  // La barra del sistema toma el color de fondo de la paleta.
  colorDeBarra() {
    const fondo = getComputedStyle(document.documentElement).getPropertyValue('--fondo').trim();
    if (fondo) document.querySelector('meta[name="theme-color"]').setAttribute('content', fondo);
  },
  arriba() {
    window.scrollTo({ top: 0 });
  },
  // Achica una imagen a 480 px como máximo y la devuelve en JPEG.
  async reducir(bytes, tipo) {
    const imagen = await createImageBitmap(new Blob([bytes], { type: tipo }));
    const escala = Math.min(1, 480 / Math.max(imagen.width, imagen.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(imagen.width * escala));
    lienzo.height = Math.max(1, Math.round(imagen.height * escala));
    const g = lienzo.getContext('2d');
    g.fillStyle = '#fff'; // las transparencias quedan en blanco
    g.fillRect(0, 0, lienzo.width, lienzo.height);
    g.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    imagen.close();
    const blob = await new Promise((ok, mal) =>
      lienzo.toBlob(b => b ? ok(b) : mal(new Error('sin imagen')), 'image/jpeg', 0.78));
    return new Uint8Array(await blob.arrayBuffer());
  },
  // Pega el portapapeles donde está el cursor. Tiene que llamarse desde un toque o clic.
  async pegar(id) {
    const campo = document.getElementById(id);
    try {
      const texto = await navigator.clipboard.readText();
      campo.setRangeText(texto, campo.selectionStart, campo.selectionEnd, 'end');
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    } catch { }
    campo.focus(); // si no hubo permiso, queda listo para pegar a mano
  },
  async copiar(texto) {
    try { await navigator.clipboard.writeText(texto); return true; } catch { return false; }
  },
  descargar(nombre, tipo, contenido) {
    const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
};

// Archivos de las notas: quedan en el navegador hasta que se suben.
mislinks.adjuntos = (() => {
  const MAXIMO = 50 * 1024 * 1024;
  const FOTOS = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
  const archivos = new Map();
  let activo = null; // el formulario que está recibiendo archivos
  let turno = 0;

  const esFoto = f => FOTOS.includes(f.type) || /\.(heic|heif)$/i.test(f.name);

  function agregar(lista) {
    if (!activo) return;
    const elegidos = [], grandes = [];
    for (const f of lista) {
      const reducible = esFoto(f);
      // Una foto grande puede entrar una vez reducida.
      if (f.size > MAXIMO && !reducible) { grandes.push(f.name); continue; }
      const id = crypto.randomUUID();
      archivos.set(id, f);
      elegidos.push({ id, nombre: f.name || 'archivo', tamano: f.size, reducible });
    }
    if (elegidos.length) activo.destino.invokeMethodAsync('AlElegirArchivos', elegidos);
    if (grandes.length) activo.destino.invokeMethodAsync('AlRechazar', `Supera los 50 MB: ${grandes.join(', ')}`);
  }

  const conArchivos = e => e.dataTransfer?.types.includes('Files');
  document.addEventListener('change', e => {
    if (!e.target.matches?.('input[data-adjuntar]')) return;
    agregar([...e.target.files]);
    e.target.value = ''; // permite volver a elegir el mismo
  });
  // Soltar un archivo nunca debe sacar de la app.
  document.addEventListener('dragover', e => { if (conArchivos(e)) e.preventDefault(); });
  document.addEventListener('drop', e => {
    if (!conArchivos(e)) return;
    e.preventDefault();
    agregar([...e.dataTransfer.files]);
  });
  document.addEventListener('paste', e => {
    const pegados = [...(e.clipboardData?.files ?? [])];
    if (!activo || !pegados.length) return;
    e.preventDefault();
    agregar(pegados);
  });

  async function aJpeg(imagen, maximo, calidad) {
    const escala = Math.min(1, maximo / Math.max(imagen.width, imagen.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(imagen.width * escala));
    lienzo.height = Math.max(1, Math.round(imagen.height * escala));
    const g = lienzo.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, lienzo.width, lienzo.height);
    g.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    return await new Promise((ok, mal) =>
      lienzo.toBlob(b => b ? ok(b) : mal(new Error('sin imagen')), 'image/jpeg', calidad));
  }

  return {
    activar(destino) {
      activo = { destino, turno: ++turno };
      return turno;
    },
    desactivar(n, ids) {
      if (activo?.turno === n) activo = null;
      for (const id of ids) archivos.delete(id);
    },
    quitar(id) { archivos.delete(id); },

    // Sube un archivo (y una miniatura si es una imagen).
    async subir(id, o) {
      const f = archivos.get(id);
      if (!f) return { estado: 0, error: 'Volvé a elegir el archivo.' };

      let cuerpo = f, nombre = f.name || 'archivo', tipo = f.type || 'application/octet-stream', mini = null;
      if (esFoto(f) || tipo === 'image/gif' || tipo === 'image/avif') {
        try {
          const imagen = await createImageBitmap(f, { imageOrientation: 'from-image' });
          // Los GIF y AVIF van tal cual: achicarlos puede romper la animación.
          if (esFoto(f) && !o.original) {
            const chica = await aJpeg(imagen, 2048, 0.85);
            if (chica.size < f.size) {
              cuerpo = chica;
              tipo = 'image/jpeg';
              nombre = nombre.replace(/\.[^.]*$/, '') + '.jpg';
            }
          }
          mini = await aJpeg(imagen, 480, 0.78);
          imagen.close();
        } catch { /* el navegador no la puede leer: se sube como está */ }
      }
      if (cuerpo.size > MAXIMO) return { estado: 0, error: 'Supera los 50 MB.' };

      const extension = /\.([a-z0-9]{1,8})$/i.exec(nombre)?.[1].toLowerCase() ?? 'bin';
      const enviar = (ruta, datos, tipoDatos) => fetch(o.baseUrl + ruta, {
        method: 'POST',
        headers: { apikey: o.clave, Authorization: `Bearer ${o.token}`, 'Content-Type': tipoDatos },
        body: datos
      });

      try {
        const ruta = `${o.ruta}.${extension}`;
        const r = await enviar(ruta, cuerpo, tipo);
        if (!r.ok) {
          const detalle = await r.json().catch(() => ({}));
          // Storage a veces informa la sesión vencida dentro de una respuesta 400.
          const vencida = r.status === 401 || /jwt|exp" claim/i.test(detalle.message ?? '');
          return { estado: vencida ? 401 : r.status, error: detalle.message ?? `El servidor respondió ${r.status}.` };
        }
        let rutaMini = '';
        if (mini) {
          const m = await enviar(`${o.ruta}-mini.jpg`, mini, 'image/jpeg').catch(() => null);
          if (m?.ok) rutaMini = `${o.ruta}-mini.jpg`;
        }
        return { estado: 200, adjunto: { ruta, nombre: nombre.slice(0, 200), tipo, tamano: cuerpo.size, mini: rutaMini } };
      } catch {
        return { estado: 0, error: 'Sin conexión con el servidor.' };
      }
    }
  };
})();

// Avisa a la app cuando se vuelve a ella, para que busque lo nuevo.
mislinks.alVolver = (() => {
  let destino = null, ultimo = 0;
  const avisar = () => {
    // Al volver suelen dispararse varios eventos juntos: alcanza con un aviso.
    if (!destino || document.visibilityState !== 'visible' || Date.now() - ultimo < 3000) return;
    ultimo = Date.now();
    destino.invokeMethodAsync('AlVolver');
  };
  document.addEventListener('visibilitychange', avisar);
  window.addEventListener('focus', avisar);
  window.addEventListener('pageshow', e => { if (e.persisted) avisar(); });
  window.addEventListener('online', () => { ultimo = 0; avisar(); });
  return {
    activar(d) { destino = d; },
    desactivar() { destino = null; }
  };
})();

mislinks.aplicarPaleta(mislinks.leer('mislinks.paleta'));
mislinks.aplicarTema(mislinks.leer('mislinks.tema'));
matchMedia('(prefers-color-scheme: dark)')
  .addEventListener('change', () => mislinks.aplicarTema(mislinks.leer('mislinks.tema')));
