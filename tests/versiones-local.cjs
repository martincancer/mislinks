// Prueba de integración. Solo acepta Supabase local y un usuario de prueba existente.
// Variables SUPABASE_URL, SUPABASE_ANON_KEY, PRUEBA_EMAIL y PRUEBA_PASSWORD.
const assert = require('node:assert/strict');
const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, PRUEBA_EMAIL: email, PRUEBA_PASSWORD: password } = process.env;
assert.ok(url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname), 'Se requiere Supabase local');
assert.ok(key && email && password, 'Faltan credenciales del usuario de prueba');
const headers = { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function pedir(ruta, method, body) {
  const r = await fetch(url + ruta, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.ok(r.ok, `${method} ${r.status}: ${await r.clone().text()}`);
  return r.json();
}
(async () => {
  const sesion = await pedir('/auth/v1/token?grant_type=password', 'POST', { email, password });
  headers.Authorization = 'Bearer ' + sesion.access_token;
  const [original] = await pedir('/rest/v1/links', 'POST', { url: 'https://example.com/', titulo: 'Prueba de versión' });
  try {
    assert.equal(original.version, 1);
    const ruta = `/rest/v1/links?id=eq.${original.id}&version=eq.${original.version}`;
    const resultados = await Promise.all([
      pedir(ruta, 'PATCH', { titulo: 'Equipo A' }),
      pedir(ruta, 'PATCH', { titulo: 'Equipo B' }),
    ]);
    assert.deepEqual(resultados.map(x => x.length).sort(), [0, 1]);
    const [ganador] = resultados.flat();
    assert.equal(ganador.version, 2);
    const [actual] = await pedir(`/rest/v1/links?id=eq.${original.id}`, 'GET');
    assert.equal(actual.titulo, ganador.titulo);
    assert.equal(actual.version, 2);
    const [papelera] = await pedir(`/rest/v1/links?id=eq.${original.id}&version=eq.2`, 'PATCH', { borrado: 'now' });
    assert.equal(papelera.version, 3);
    assert.deepEqual(await pedir(ruta, 'PATCH', { revisado: true }), []);
    const [restaurado] = await pedir(`/rest/v1/links?id=eq.${original.id}&version=eq.3`, 'PATCH', { borrado: null });
    assert.equal(restaurado.version, 4);
    console.log('Concurrencia, autocompletado y papelera: OK');
  } finally {
    await pedir(`/rest/v1/links?id=eq.${original.id}`, 'DELETE');
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
