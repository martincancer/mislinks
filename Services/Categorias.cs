namespace MisLinks.Services;

public sealed record CategoriaInfo(string Clave, string Nombre);

/// <summary>Categorías fijas y reglas para asignarlas según la dirección.</summary>
public static class Categorias
{
    // Las claves se guardan en la base: si se agrega una, actualizar supabase/categorias.sql.
    public static readonly CategoriaInfo[] Todas =
    [
        new("articulos", "Artículos"),
        new("imagenes", "Imágenes"),
        new("musica", "Música"),
        new("podcasts", "Podcasts"),
        new("sociales", "Redes sociales"),
        new("videos", "Videos"),
        new("otros", "Otros")
    ];

    public static string Nombre(string clave) =>
        Todas.FirstOrDefault(c => c.Clave == clave)?.Nombre ?? "Otros";

    // Cada sitio incluye sus subdominios.
    private static readonly string[] Podcasts =
        ["podcasts.apple.com", "podcasts.google.com", "ivoox.com", "pca.st", "pocketcasts.com", "overcast.fm", "castbox.fm"];

    private static readonly string[] Musica =
    [
        "music.youtube.com", "music.apple.com", "music.amazon.com", "spotify.com", "spotify.link",
        "soundcloud.com", "bandcamp.com", "deezer.com", "deezer.page.link", "tidal.com"
    ];

    private static readonly string[] Videos =
        ["youtube.com", "youtu.be", "vimeo.com", "tiktok.com", "twitch.tv", "dailymotion.com", "fb.watch"];

    private static readonly string[] Imagenes =
        ["pinterest.com", "pinterest.com.ar", "pin.it", "flickr.com", "flic.kr", "imgur.com", "unsplash.com", "pexels.com"];

    private static readonly string[] Sociales =
    [
        "instagram.com", "x.com", "twitter.com", "facebook.com", "threads.net", "threads.com", "linkedin.com",
        "lnkd.in", "reddit.com", "redd.it", "bsky.app", "mastodon.social", "t.me", "wa.me", "snapchat.com"
    ];

    private static readonly string[] Articulos =
    [
        "medium.com", "substack.com", "dev.to", "wikipedia.org", "learn.microsoft.com", "infobae.com",
        "clarin.com", "lanacion.com.ar", "pagina12.com.ar", "ambito.com", "xataka.com", "genbeta.com"
    ];

    // Sus direcciones parecen de artículo (palabras con guiones) pero no lo son.
    private static readonly string[] NoSonArticulos =
        ["github.com", "gitlab.com", "google.com", "mercadolibre.com", "mercadolibre.com.ar", "amazon.com"];

    public static string Detectar(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return "otros";

        var host = u.Host.ToLowerInvariant();
        var ruta = u.AbsolutePath.ToLowerInvariant();
        bool De(string[] sitios) => sitios.Any(s => host == s || host.EndsWith("." + s));
        bool Termina(params string[] finales) => finales.Any(f => ruta.EndsWith(f));

        // Podcasts y música van primero: music.youtube.com también es youtube.com.
        if (De(Podcasts) || (De(["spotify.com"]) && (ruta.Contains("/episode/") || ruta.Contains("/show/"))))
            return "podcasts";
        if (De(Musica) || Termina(".mp3", ".m4a", ".flac", ".ogg")) return "musica";
        if (De(Videos) || Termina(".mp4", ".webm", ".mov")) return "videos";
        if (De(Imagenes) || Termina(".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".heic")) return "imagenes";
        if (De(Sociales)) return "sociales";
        if (De(Articulos)) return "articulos";
        if (De(NoSonArticulos)) return "otros";

        // Sitios desconocidos: es un artículo si la dirección lo parece.
        var partes = ruta.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (partes.Length == 0) return "otros";

        var enSeccion = partes[..^1].Any(p => p is "blog" or "news" or "noticias" or "articulo" or "articulos"
            or "article" or "articles" or "nota" or "post" or "posts");
        var tituloEnLaDireccion = partes[^1].Count(c => c == '-') >= 3;

        return host.StartsWith("blog.") || enSeccion || tituloEnLaDireccion ? "articulos" : "otros";
    }
}
