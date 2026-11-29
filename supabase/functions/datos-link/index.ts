// Lee una página y devuelve título, descripción y etiquetas sugeridas.
// Solo responde a usuarios con sesión iniciada.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAXIMO = 1_500_000; // bytes que se leen de cada página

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
    const { url } = await req.json();
    const destino = new URL(String(url));

    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(destino.hostname)) {
      const video = await youtube(destino);
      if (video) return responder(video);
    }
    return responder(extraer(await descargar(destino)));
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

async function descargar(inicio: URL): Promise<string> {
  let u = inicio;
  const signal = AbortSignal.timeout(8000);
  for (let salto = 0; salto < 6; salto++) {
    await validar(u);
    const r = await fetch(u, {
      redirect: "manual", // cada redirección se vuelve a validar
      signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MisLinks/1.0)",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
      },
    });
    const destino = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && destino) {
      await r.body?.cancel();
      u = new URL(destino, u);
      continue;
    }
    const tipo = r.headers.get("content-type") ?? "";
    if (!r.ok || !tipo.includes("html")) {
      await r.body?.cancel();
      throw new Error(r.ok ? "no es una página web" : `el sitio respondió ${r.status}`);
    }
    return await leer(r, tipo);
  }
  throw new Error("demasiadas redirecciones");
}

async function leer(r: Response, tipo: string): Promise<string> {
  const lector = r.body!.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  while (total < MAXIMO) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value);
    total += value.length;
  }
  await lector.cancel().catch(() => {});
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.length; }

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

function extraer(html: string) {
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
  };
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
  };
}
