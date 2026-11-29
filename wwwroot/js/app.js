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
    document.querySelector('meta[name="theme-color"]')
      .setAttribute('content', oscuro ? '#16212c' : '#edf1f5');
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
  descargar(nombre, tipo, contenido) {
    const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
};

mislinks.aplicarTema(mislinks.leer('mislinks.tema'));
matchMedia('(prefers-color-scheme: dark)')
  .addEventListener('change', () => mislinks.aplicarTema(mislinks.leer('mislinks.tema')));
