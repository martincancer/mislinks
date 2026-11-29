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

// Evita que la función se use para llegar a direcciones internas.
async function validar(u: URL) {
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const esIp = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (
    !["http:", "https:"].includes(u.protocol) || u.port || u.username || u.password ||
    esIp || !host.includes(".") || /\.(local|localhost|internal|lan|home\.arpa)$/.test(host)
  ) throw new Error("dirección no permitida");

  let ips: string[] = [];
  try {
    ips = await Deno.resolveDns(host, "A");
  } catch { /* si no se puede resolver acá, decide fetch */ }
  if (ips.some((ip) => /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip))) {
    throw new Error("dirección no permitida");
  }
}

// Sigue redirecciones validando cada una.
async function pedir(inicio: URL, accept: string): Promise<{ r: Response; base: URL }> {
  let u = inicio;
  const signal = AbortSignal.timeout(8000);
  for (let salto = 0; salto < 6; salto++) {
    await validar(u);
    const r = await fetch(u, {
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MisLinks/1.0)",
        "Accept": accept,
        "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
      },
    });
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
  const { r, base } = await pedir(u, "text/html,application/xhtml+xml");
  const tipo = r.headers.get("content-type") ?? "";
  if (!tipo.includes("html")) {
    await r.body?.cancel();
    throw new Error("no es una página web");
  }
  return { html: await leer(await bytesDe(r, MAXIMO), tipo), base };
}

// La app no puede bajar imágenes de otros sitios (CORS): se las pasa la función.
async function entregarImagen(u: URL): Promise<Response> {
  const { r } = await pedir(u, "image/jpeg,image/png,image/webp,image/gif");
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
