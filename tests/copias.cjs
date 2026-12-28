// Ejecutar con Node 22 o posterior mediante node tests/copias.cjs
const assert = require('node:assert/strict');
const { crearZip, leerCopia, crearCopia, restaurarCopia } = require('../wwwroot/js/copias.js');

const cred = { baseUrl: 'https://local.test', clave: 'test', token: 'test', usuario: 'usuario' };
const archivos = new Map([
  ['miniaturas/usuario/mini.jpg', new Blob(['foto'], { type: 'image/jpeg' })],
  ['adjuntos/usuario/documento.txt', new Blob(['documento'], { type: 'text/plain' })],
  ['adjuntos/usuario/mini.jpg', new Blob(['vista'], { type: 'image/jpeg' })],
]);
const filas = [], borrados = [];
let fallo = '';
global.fetch = async (url, o = {}) => {
  const ruta = decodeURIComponent(new URL(url).pathname);
  if (ruta === '/rest/v1/links') {
    if (fallo === 'rechazo') return new Response('', { status: 400 });
    if (fallo === 'red') throw Error('Sin conexión');
    filas.push(JSON.parse(o.body)); return new Response('', { status: 201 });
  }
  const clave = ruta.replace('/storage/v1/object/', '');
  if (o.method === 'POST') { archivos.set(clave, o.body); return new Response('{}'); }
  if (o.method === 'DELETE') { borrados.push(JSON.parse(o.body)); return new Response('{}'); }
  return archivos.has(clave) ? new Response(archivos.get(clave)) : new Response('', { status: 404 });
};
const registro = { tipo: 'nota', url: '', titulo: 'Nota', descripcion: 'Descripción', etiquetas: ['uno'],
  miniatura: 'usuario/mini.jpg', revisado: true, creado: '2025-01-01T00:00:00Z', categoria: '',
  borrado: '2025-02-01T00:00:00Z', contenido: 'Texto',
  adjuntos: [{ ruta: 'usuario/documento.txt', nombre: 'documento.txt', tipo: 'text/plain', tamano: 9, mini: 'usuario/mini.jpg' }] };

(async () => {
  const zip = await crearCopia([registro], cred);
  const copia = await leerCopia(zip);
  assert.equal(copia.manifiesto.registros[0].titulo, 'Nota');
  assert.equal(copia.entradas.size, 4);
  const resultado = await restaurarCopia(copia, cred);
  assert.equal(resultado.guardados, 1); assert.equal(filas[0].borrado, registro.borrado);
  assert.equal(filas[0].adjuntos[0].nombre, 'documento.txt');
  assert.equal(await archivos.get('adjuntos/' + filas[0].adjuntos[0].ruta).text(), 'documento');
  assert.notEqual(filas[0].adjuntos[0].ruta, registro.adjuntos[0].ruta);

  const bytes = new Uint8Array(await zip.arrayBuffer()); bytes[45] ^= 1;
  await assert.rejects(() => leerCopia(new Blob([bytes])), /dañada|inválida|inconsistente/);
  const invalida = await crearZip([['manifest.json', new Blob(['{"version":1,"registros":[{}]}'])]]);
  await assert.rejects(() => leerCopia(invalida), /inválido/);

  fallo = 'rechazo'; const rechazado = await restaurarCopia(copia, cred);
  assert.equal(rechazado.guardados, 0); assert.ok(rechazado.error); assert.ok(borrados.length > 0);
  const antes = borrados.length; fallo = 'red';
  const incierto = await restaurarCopia(copia, cred);
  assert.match(incierto.error, /podría haberse guardado/); assert.equal(borrados.length, antes);
  console.log('Copias ZIP, integridad, adjuntos y fallos de restauración: OK');
})().catch(e => { console.error(e); process.exitCode = 1; });
