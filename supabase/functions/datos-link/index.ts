// Lee una página y devuelve título, descripción y etiquetas sugeridas.
// Solo responde a usuarios con sesión iniciada.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAXIMO = 1_500_000; // bytes que se leen de cada página
const MAXIMO_IMAGEN = 5_000_000;

const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  if (!(await esUsuario(req))) return responder({ error: "Sin sesión" }, 401);

  try {
    const { url, imagen } = await req.json();
    if (imagen) return await entregarImagen(new URL(String(imagen)));

    const destino = new URL(String(url));

    const post = await xPost(destino);
    if (post) return responder(post);

    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(destino.hostname)) {
      const video = await youtube(destino);
      if (video) return responder(video);
    }
    const pagina = await descargar(destino);
    return responder(extraer(pagina.html, pagina.base));
  } catch (e) {
    return responder({ error: `No se pudo leer la página: ${(e as Error).message}` }, 422);
  }
});

async function esUsuario(req: Request): Promise<boolean> {
  const authorization = req.headers.get("authorization");
  const apikey = req.headers.get("apikey");
  if (!authorization || !apikey) return false;
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { authorization, apikey },
  });
  await r.body?.cancel();
  return r.ok;
}

// Solo se aceptan direcciones públicas en las respuestas DNS.
function ipv4Publica(ip: string): boolean {
  const partes = ip.split(".");
  if (partes.length !== 4 || partes.some(p => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return false;
  const [a, b, c] = partes.map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
}

function ipv6Publica(ip: string): boolean {
  // URL normaliza la dirección y rechaza formatos IPv6 inválidos.
  try {
    const host = new URL(`http://[${ip}]/`).hostname;
    const partes = /^\[([0-9a-f]{1,4}):([0-9a-f]{1,4})(?=:|\])/.exec(host);
    if (!partes) return false;
    const primero = parseInt(partes[1], 16), segundo = parseInt(partes[2], 16);
    // Admitir unicast global 2000::/3 y excluir rangos especiales y de transición.
    return primero >= 0x2000 && primero <= 0x3fff &&
      !(primero === 0x2001 && (segundo <= 0x01ff || segundo === 0x0db8)) &&
      primero !== 0x2002 && !(primero === 0x3fff && segundo <= 0x0fff);
  } catch { return false; }
}

// Se comprueban A y AAAA en cada salto. Un fallo de DNS no habilita la petición.
async function validar(u: URL) {
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const esIp = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (
    !["http:", "https:"].includes(u.protocol) || u.port || u.username || u.password ||
    esIp || !host.includes(".") || /\.(local|localhost|internal|lan|home\.arpa)$/.test(host)
  ) throw new Error("dirección no permitida");

  const resolver = async (tipo: "A" | "AAAA") => {
    try { return await Deno.resolveDns(host, tipo); }
    catch (e) {
      // Un dominio puede carecer de registros de una de las dos familias.
      if (e instanceof Deno.errors.NotFound) return [];
      throw new Error("no se pudo verificar el DNS");
    }
  };
  const [v4, v6] = await Promise.all([resolver("A"), resolver("AAAA")]);
  if (v4.length + v6.length === 0 || !v4.every(ipv4Publica) || !v6.every(ipv6Publica))
    throw new Error("dirección no permitida");
  return [...v4, ...v6];
}

// La conexión usa una IP de la respuesta DNS validada. El nombre original se conserva
// para Host y para verificar el certificado TLS mediante SNI.
async function solicitarFijado(u: URL, ip: string, accept: string, maximo: number, signal: AbortSignal): Promise<Response> {
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  signal.throwIfAborted();
  let conexion: Deno.Conn | undefined;
  const cerrar = () => { try { conexion?.close(); } catch { /* ya cerrada */ } };
  let cancelar: () => void = () => {};
  const cancelacion = new Promise<never>((_, reject) => {
    cancelar = () => { cerrar(); reject(signal.reason); };
    signal.addEventListener("abort", cancelar, { once: true });
  });
  const conectar = async () => {
    const tcp = await Deno.connect({ hostname: ip, port: u.protocol === "https:" ? 443 : 80, transport: "tcp" });
    conexion = tcp;
    if (signal.aborted) { cerrar(); throw signal.reason; }
    if (u.protocol === "https:") {
      // startTls verifica el certificado contra hostname y lo usa para SNI.
      conexion = await Deno.startTls(tcp, { hostname: host });
      if (signal.aborted) { cerrar(); throw signal.reason; }
    }
    const cabecera = new TextEncoder().encode(
      `GET ${u.pathname + u.search} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: Mozilla/5.0 (compatible; MisLinks/1.0)\r\nAccept: ${accept}\r\nAccept-Language: es-AR,es;q=0.9,en;q=0.8\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`);
    let enviados = 0;
    while (enviados < cabecera.length) {
      const n = await conexion.write(cabecera.subarray(enviados));
      if (!n) throw new Error("conexión interrumpida");
      enviados += n;
    }
    return await leerHttp(conexion, maximo);
  };
  try { return await Promise.race([conectar(), cancelacion]); }
  finally { signal.removeEventListener("abort", cancelar); cerrar(); }
}

// Lee HTTP/1.1 con límites para cabeceras, líneas y cuerpo, incluido transfer-encoding chunked.
async function leerHttp(conexion: Deno.Conn, maximo: number): Promise<Response> {
  let buffer = new Uint8Array(0), pos = 0;
  const leer = async (): Promise<boolean> => {
    const bloque = new Uint8Array(8192);
    const n = await conexion.read(bloque);
    if (n === null) return false;
    const resto = buffer.subarray(pos);
    buffer = new Uint8Array(resto.length + n);
    buffer.set(resto); buffer.set(bloque.subarray(0, n), resto.length); pos = 0;
    return true;
  };
  const linea = async (): Promise<string> => {
    while (true) {
      for (let i = pos; i + 1 < buffer.length; i++) {
        if (buffer[i] === 13 && buffer[i + 1] === 10) {
          if (i - pos > 16384) throw new Error("línea HTTP demasiado larga");
          const resultado = new TextDecoder("latin1").decode(buffer.subarray(pos, i));
          pos = i + 2; return resultado;
        }
      }
      if (buffer.length - pos > 16384 || !await leer()) throw new Error("cabecera HTTP inválida");
    }
  };
  const estadoLinea = await linea();
  const estado = Number(/^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(estadoLinea)?.[1]);
  if (!(estado >= 200 && estado <= 599)) throw new Error("respuesta HTTP inválida");
  const headers = new Headers();
  let acumulado = estadoLinea.length;
  while (true) {
    const l = await linea(); acumulado += l.length + 2;
    if (acumulado > 65536) throw new Error("cabeceras demasiado grandes");
    if (!l) break;
    const separador = l.indexOf(":");
    if (separador <= 0) throw new Error("cabecera HTTP inválida");
    headers.append(l.slice(0, separador), l.slice(separador + 1).trim());
  }
  const salida = new Headers();
  for (const nombre of ["content-type", "location"]) {
    const valor = headers.get(nombre); if (valor !== null) salida.set(nombre, valor);
  }
  if (estado >= 300 || [204, 205].includes(estado)) return new Response(null, { status: estado, headers: salida });
  const codificacion = headers.get("content-encoding");
  if (codificacion && codificacion.toLowerCase() !== "identity") throw new Error("codificación de respuesta no admitida");
  const transferencia = headers.get("transfer-encoding")?.toLowerCase();
  if (transferencia && transferencia !== "chunked") throw new Error("transferencia HTTP no admitida");
  const longitud = headers.get("content-length");
  if (longitud !== null && !/^\d+$/.test(longitud)) throw new Error("longitud HTTP inválida");
  const partes: Uint8Array[] = [];
  let total = 0;
  const consumir = async (cantidad: number, hastaFin = false) => {
    let faltan = cantidad;
    while (faltan > 0 && total < maximo) {
      if (pos === buffer.length && !await leer()) {
        if (hastaFin) return;
        throw new Error("respuesta HTTP incompleta");
      }
      const n = Math.min(faltan, buffer.length - pos, maximo - total);
      partes.push(buffer.slice(pos, pos + n)); pos += n; total += n; faltan -= n;
    }
  };
  if (transferencia === "chunked") {
    while (total < maximo) {
      const tam = (await linea()).split(";")[0].trim();
      if (!/^[\da-f]+$/i.test(tam)) throw new Error("fragmento HTTP inválido");
      const n = parseInt(tam, 16);
      if (!Number.isSafeInteger(n)) throw new Error("fragmento HTTP inválido");
      if (n === 0) break;
      await consumir(n);
      if (total < maximo && await linea() !== "") throw new Error("fragmento HTTP inválido");
    }
  } else {
    await consumir(longitud === null ? Infinity : Number(longitud), longitud === null);
  }
  const cuerpo = new Uint8Array(total);
  let posicion = 0;
  for (const parte of partes) { cuerpo.set(parte, posicion); posicion += parte.length; }
  return new Response(cuerpo, { status: estado, headers: salida });
}

// Sigue redirecciones validando cada una.
async function pedir(inicio: URL, accept: string, maximo: number): Promise<{ r: Response; base: URL }> {
  let u = inicio;
  const signal = AbortSignal.timeout(8000);
  for (let salto = 0; salto < 6; salto++) {
    const ips = await validar(u);
    let r: Response | undefined;
    for (const ip of ips) {
      try { r = await solicitarFijado(u, ip, accept, maximo, signal); break; }
      catch (e) { if (signal.aborted) throw e; }
    }
    if (!r) throw new Error("no se pudo conectar al destino validado");
    const destino = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && destino) {
      await r.body?.cancel();
      u = new URL(destino, u);
      continue;
    }
    if (!r.ok) {
      await r.body?.cancel();
      throw new Error(`el sitio respondió ${r.status}`);
    }
    return { r, base: u };
  }
  throw new Error("demasiadas redirecciones");
}

async function descargar(u: URL): Promise<{ html: string; base: URL }> {
  const { r, base } = await pedir(u, "text/html,application/xhtml+xml", MAXIMO);
  const tipo = r.headers.get("content-type") ?? "";
  if (!tipo.includes("html")) {
    await r.body?.cancel();
    throw new Error("no es una página web");
  }
  return { html: await leer(await bytesDe(r, MAXIMO), tipo), base };
}

// La app no puede bajar imágenes de otros sitios (CORS): se las pasa la función.
async function entregarImagen(u: URL): Promise<Response> {
  const { r } = await pedir(u, "image/jpeg,image/png,image/webp,image/gif", MAXIMO_IMAGEN + 1);
  const tipo = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(tipo)) {
    await r.body?.cancel();
    throw new Error("no es una imagen");
  }
  const bytes = await bytesDe(r, MAXIMO_IMAGEN + 1);
  if (bytes.length > MAXIMO_IMAGEN) throw new Error("imagen demasiado grande");
  return new Response(bytes, { headers: { ...CORS, "Content-Type": tipo } });
}

// Lee la respuesta hasta un máximo de bytes.
async function bytesDe(r: Response, maximo: number): Promise<Uint8Array<ArrayBuffer>> {
  const lector = r.body!.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  while (total < maximo) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value);
    total += value.length;
  }
  await lector.cancel().catch(() => {});
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.length; }
  return bytes;
}

function leer(bytes: Uint8Array, tipo: string): string {
  const inicio = new TextDecoder().decode(bytes.subarray(0, 4096));
  const charset = (/charset=["']?([\w-]+)/i.exec(tipo) ?? /charset=["']?([\w-]+)/i.exec(inicio))?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

const ENTIDADES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ",
  iexcl: "¡", iquest: "¿", laquo: "«", raquo: "»", hellip: "…", middot: "·",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

function limpiar(texto: string, maximo: number): string {
  const t = texto
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (todo, e: string) => {
      if (e[0] !== "#") return ENTIDADES[e] ?? todo;
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : todo;
    })
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= maximo) return t;
  // El segundo replace evita cortar un emoji por la mitad.
  return t.slice(0, maximo - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function extraer(html: string, base: URL) {
  const sinScripts = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
  const metas = new Map<string, string[]>();
  for (const [etiqueta] of sinScripts.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const atributos: Record<string, string> = {};
    for (const a of etiqueta.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      atributos[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    const nombre = (atributos.property ?? atributos.name ?? "").toLowerCase();
    if (nombre && atributos.content) {
      metas.set(nombre, [...(metas.get(nombre) ?? []), atributos.content]);
    }
  }
  const meta = (...nombres: string[]) => nombres.map((n) => metas.get(n)?.[0]).find(Boolean) ?? "";

  const titulo = meta("og:title", "twitter:title") ||
    (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sinScripts)?.[1] ?? "");
  const claves = [
    ...(metas.get("article:tag") ?? []),
    ...(metas.get("keywords") ?? []).flatMap((k) => k.split(",")),
  ];
  const etiquetas = [...new Set(
    claves.map((c) => limpiar(c, 100).toLowerCase())
      .filter((c) => c.length > 1 && c.length <= 30 && !c.includes(",")),
  )].slice(0, 5);

  return {
    titulo: limpiar(titulo, 300),
    descripcion: limpiar(meta("og:description", "description", "twitter:description"), 500),
    etiquetas,
    imagen: absoluta(limpiar(meta("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"), 4000), base),
  };
}

function absoluta(direccion: string, base?: URL): string {
  if (!direccion) return "";
  try {
    const u = new URL(direccion, base);
    return ["http:", "https:"].includes(u.protocol) ? u.href : "";
  } catch {
    return "";
  }
}

// oEmbed devuelve el texto y el autor de publicaciones públicas de X.
async function xPost(u: URL) {
  if (!["https:", "http:"].includes(u.protocol) || u.port || u.username || u.password ||
      !["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "m.twitter.com"].includes(u.hostname)) return null;
  const id = /^\/(?:[^/]+\/status|i\/web\/status)\/(\d+)(?:\/|$)/.exec(u.pathname)?.[1];
  if (!id) return null;

  try {
    const post = `https://x.com${u.pathname.split("/").slice(0, u.pathname.startsWith("/i/web/status/") ? 5 : 4).join("/")}`;
    const r = await fetch(`https://publish.x.com/oembed?url=${encodeURIComponent(post)}&omit_script=true`,
      { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const datos = await r.json();
    const autor = typeof datos.author_name === "string" ? limpiar(datos.author_name, 100) : "";
    const parrafo = typeof datos.html === "string" ? /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(datos.html)?.[1] ?? "" : "";
    const texto = limpiar(parrafo.replace(/<br\s*\/?\s*>/gi, " ").replace(/<[^>]*>/g, " "), 500);
    if (!autor && !texto) return null;
    return { titulo: autor ? `Publicación de ${autor}` : "Publicación de X", descripcion: texto,
      etiquetas: ["x", "twitter"], imagen: "" };
  } catch { return null; }
}

// YouTube tiene un servicio propio (oEmbed), más confiable que leer la página.
async function youtube(u: URL) {
  const r = await fetch(
    `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u.href)}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!r.ok) { await r.body?.cancel(); return null; }
  const v = await r.json();
  return {
    titulo: limpiar(v.title ?? "", 300),
    descripcion: v.author_name ? limpiar(`Video de ${v.author_name}`, 500) : "",
    etiquetas: ["video", "youtube"],
    imagen: absoluta(v.thumbnail_url ?? ""),
  };
}
