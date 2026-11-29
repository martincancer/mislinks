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
