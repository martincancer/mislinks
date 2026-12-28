// Ejecutar con Node 22.13+ mediante: node tests/datos-link.cjs
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes } = require('node:module');

const source = stripTypeScriptTypes(fs.readFileSync(
  path.join(__dirname, '../supabase/functions/datos-link/index.ts'), 'utf8'));
class NotFound extends Error {}
let handler, calls = [], consultasRebinding = 0;
const dns = {
  'example.org': { A: ['93.184.216.34'], AAAA: ['2606:4700:4700::1111'] },
  'x.com': { A: ['8.8.8.8'], AAAA: [] },
  'private.example': { A: ['127.0.0.1'], AAAA: [] },
  'ipv6private.example': { A: ['93.184.216.34'], AAAA: ['fd00::1'] },
  'empty.example': { A: [], AAAA: [] },
  'v4only.example': { A: ['8.8.8.8'], AAAA: null },
  'failure.example': { A: 'error', AAAA: [] },
  'mixed.example': { A: ['8.8.8.8', '169.254.169.254'], AAAA: [] },
  'rebinding.example': { A: ['8.8.8.8'], AAAA: [] },
};
const context = {
  URL, Request, Response, Headers, TextDecoder, TextEncoder, Uint8Array, AbortSignal,
  Deno: {
    errors: { NotFound }, env: { get: () => 'https://supabase.example' },
    serve: f => { handler = f; },
    connect: conectarSimulado,
    startTls: async (conexion, { hostname }) => {
      conexion.hostTls = hostname;
      return conexion;
    },
    resolveDns: async (host, type) => {
      if (host === 'rebinding.example' && type === 'A' && ++consultasRebinding > 1) return ['127.0.0.1'];
      const result = dns[host]?.[type];
      if (result === null) throw new NotFound();
      if (!result || result === 'error') throw new Error('DNS unavailable');
      return result;
    },
  },
  fetch: async url => {
    const u = String(url); calls.push(u);
    if (u.includes('/auth/v1/user')) return new Response('{}');
    if (u.startsWith('https://publish.x.com/oembed?')) {
      if (u.includes('999')) return new Response('', { status: 404 });
      return Response.json({ author_name: 'Jack', html: '<blockquote><p>Hola &amp; mundo <a href="https://t.co/a">enlace</a></p></blockquote>' });
    }
    if (u.includes('/redirect')) return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/' } });
    if (new URL(u).pathname === '/rebind') return new Response('', { status: 302, headers: { location: '/final' } });
    return new Response('<title>Prueba</title><meta name="keywords" content="Uno, Dos">',
      { headers: { 'content-type': 'text/html' } });
  },
};
async function conectarSimulado({ hostname: ip, port, transport }) {
  assert.equal(transport, 'tcp');
  assert.ok([80, 443].includes(port));
  let solicitud = '', respuesta, posicion = 0;
  return {
    hostTls: undefined,
    async write(bytes) { solicitud += Buffer.from(bytes).toString(); return bytes.length; },
    async read(destino) {
      if (!respuesta) {
        const host = /\r\nHost: ([^\r]+)\r\n/.exec(solicitud)[1];
        const ruta = /^GET (\S+) HTTP\/1\.1/.exec(solicitud)[1];
        const permitidas = [...(dns[host]?.A instanceof Array ? dns[host].A : []),
          ...(dns[host]?.AAAA instanceof Array ? dns[host].AAAA : [])];
        assert.ok(permitidas.includes(ip), 'La conexión debe usar una IP DNS validada');
        if (port === 443) assert.equal(this.hostTls, host);
        const r = await context.fetch(`${port === 443 ? 'https' : 'http'}://${host}${ruta}`);
        const cabeceras = [...r.headers].map(([k,v]) => `${k}: ${v}\r\n`).join('');
        const cuerpo = Buffer.from(await r.arrayBuffer());
        respuesta = Buffer.concat([Buffer.from(`HTTP/1.1 ${r.status} Test\r\n${cabeceras}\r\n`), cuerpo]);
      }
      if (posicion === respuesta.length) return null;
      const n = Math.min(destino.length, respuesta.length - posicion);
      destino.set(respuesta.subarray(posicion, posicion + n)); posicion += n; return n;
    },
    close() {},
  };
}
vm.runInNewContext(source, context);
const leerHttp = vm.runInNewContext('leerHttp', context);
function conexionDe(texto, fragmento = 7) {
  const bytes = Buffer.from(texto); let posicion = 0;
  return { async read(destino) {
    if (posicion === bytes.length) return null;
    const n = Math.min(fragmento, destino.length, bytes.length - posicion);
    destino.set(bytes.subarray(posicion, posicion + n)); posicion += n; return n;
  } };
}
async function request(url, auth = true) {
  return handler(new Request('https://function.example', {
    method: 'POST', headers: auth ? { authorization: 'Bearer test', apikey: 'test' } : {},
    body: JSON.stringify({ url }),
  }));
}
(async () => {
  const fragmentada = 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nHola\r\n6;ext=1\r\n mundo\r\n0\r\n\r\n';
  assert.equal(await (await leerHttp(conexionDe(fragmentada), 100)).text(), 'Hola mundo');
  assert.equal(await (await leerHttp(conexionDe(fragmentada), 6)).text(), 'Hola m');
  await assert.rejects(() => leerHttp(conexionDe('HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nabc'), 100));
  await assert.rejects(() => leerHttp(conexionDe('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nxyz\r\n'), 100));
  await assert.rejects(() => leerHttp(conexionDe('HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\n\r\nabc'), 100));
  assert.equal((await request('https://rebinding.example/')).status, 200);
  assert.equal(consultasRebinding, 1, 'No se debe resolver otra vez al conectar');
  consultasRebinding = 0;
  assert.equal((await request('https://rebinding.example/rebind')).status, 422);
  assert.equal(consultasRebinding, 2, 'Cada redirección debe volver a validar DNS');
  assert.equal((await request('https://example.org/', false)).status, 401);
  for (const url of ['https://example.org/', 'https://v4only.example/']) {
    const r = await request(url); assert.equal(r.status, 200, url);
    assert.equal((await r.json()).titulo, 'Prueba');
  }
  for (const url of ['https://x.com/jack/status/20?s=20', 'https://twitter.com/jack/status/20', 'https://x.com/i/web/status/20']) {
    calls = [];
    const r = await request(url); assert.equal(r.status, 200, url);
    const data = await r.json(); assert.equal(data.titulo, 'Publicación de Jack');
    assert.equal(data.descripcion, 'Hola & mundo enlace');
    assert.ok(calls.some(u => u.startsWith('https://publish.x.com/oembed?')));
  }
  calls = [];
  const fallback = await request('https://x.com/jack/status/999');
  assert.equal(fallback.status, 200);
  assert.equal((await fallback.json()).titulo, 'Prueba');
  assert.ok(calls.some(u => u.startsWith('https://x.com/jack/status/999')));
  for (const url of ['http://127.0.0.1/', 'https://private.example/', 'https://ipv6private.example/',
    'https://empty.example/', 'https://failure.example/', 'https://mixed.example/', 'https://example.org/redirect']) {
    calls = [];
    assert.equal((await request(url)).status, 422, url);
    assert.ok(!calls.some(u => u.startsWith('http://127.0.0.1/')), url);
    if (!url.includes('/redirect')) assert.equal(calls.length, 1, url);
  }
  console.log('Pruebas de datos-link correctas');
})().catch(e => { console.error(e); process.exitCode = 1; });
