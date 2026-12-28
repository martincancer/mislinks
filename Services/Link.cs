using System.Text.Json.Serialization;

namespace MisLinks.Services;

/// <summary>Datos que la función de Supabase obtiene de una página.</summary>
public sealed record DatosPagina(
    [property: JsonPropertyName("titulo")] string? Titulo,
    [property: JsonPropertyName("descripcion")] string? Descripcion,
    [property: JsonPropertyName("etiquetas")] string[]? Etiquetas,
    [property: JsonPropertyName("imagen")] string? Imagen = null);

/// <summary>Lo que entrega el formulario. Imagen es la dirección original, si se encontró una.</summary>
public sealed record NuevoLink(
    string Url, string Titulo, string Descripcion, string[] Etiquetas,
    string? Imagen = null, bool Revisado = false, string Categoria = "");

/// <summary>Un archivo guardado en una nota. Las rutas son del almacenamiento privado.</summary>
public sealed record Adjunto(
    [property: JsonPropertyName("ruta")] string Ruta,
    [property: JsonPropertyName("nombre")] string Nombre,
    [property: JsonPropertyName("tipo")] string Tipo,
    [property: JsonPropertyName("tamano")] long Tamano,
    [property: JsonPropertyName("mini")] string Mini = "")
{
    /// <summary>Imagen que el navegador puede mostrar.</summary>
    [JsonIgnore]
    public bool EsImagen => Tipo is "image/jpeg" or "image/png" or "image/gif" or "image/webp" or "image/avif";

    [JsonIgnore]
    public string Peso => Legible(Tamano);

    public static string Legible(long bytes) =>
        bytes >= 1024 * 1024 ? $"{bytes / (1024.0 * 1024):0.#} MB" : $"{Math.Max(1, bytes / 1024)} KB";
}

/// <summary>Un archivo elegido en el formulario que todavía no se subió.</summary>
public sealed class ArchivoElegido
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("nombre")] public string Nombre { get; set; } = "";
    [JsonPropertyName("tamano")] public long Tamano { get; set; }
    /// <summary>Es una foto que se puede achicar antes de subirla.</summary>
    [JsonPropertyName("reducible")] public bool Reducible { get; set; }
    public bool Original { get; set; }
}

/// <summary>Lo que entrega el formulario para una nota.</summary>
public sealed record NuevaNota(
    string Titulo, string Descripcion, string[] Etiquetas, string Contenido,
    IReadOnlyList<Adjunto> Conservados, IReadOnlyList<ArchivoElegido> Nuevos);

/// <summary>Un link o una nota.</summary>
public sealed class Link
{
    [JsonPropertyName("id")] public long Id { get; set; }
    [JsonPropertyName("version")] public long Version { get; set; }
    [JsonPropertyName("url")] public string Url { get; set; } = "";
    [JsonPropertyName("titulo")] public string Titulo { get; set; } = "";
    [JsonPropertyName("descripcion")] public string Descripcion { get; set; } = "";
    [JsonPropertyName("etiquetas")] public string[] Etiquetas { get; set; } = [];
    [JsonPropertyName("miniatura")] public string Miniatura { get; set; } = "";
    [JsonPropertyName("revisado")] public bool Revisado { get; set; }
    [JsonPropertyName("creado")] public DateTimeOffset Creado { get; set; }
    [JsonPropertyName("tipo")] public string Tipo { get; set; } = "link";
    /// <summary>El texto de una nota.</summary>
    [JsonPropertyName("contenido")] public string Contenido { get; set; } = "";
    [JsonPropertyName("adjuntos")] public Adjunto[] Adjuntos { get; set; } = [];

    [JsonIgnore]
    public bool EsNota => Tipo == "nota";

    /// <summary>Cuándo se mandó a la papelera; null si no está ahí.</summary>
    [JsonPropertyName("borrado")] public DateTimeOffset? Borrado { get; set; }
    /// <summary>Elegida a mano; vacía si es automática.</summary>
    [JsonPropertyName("categoria")] public string Categoria { get; set; } = "";

    [JsonIgnore]
    public string CategoriaEfectiva =>
        EsNota ? "" : Categoria.Length > 0 ? Categoria : Categorias.Detectar(Url);

    [JsonIgnore]
    public string Dominio =>
        Uri.TryCreate(Url, UriKind.Absolute, out var u)
            ? (u.Host.StartsWith("www.") ? u.Host[4..] : u.Host)
            : Url;

    /// <summary>Nombre del sitio para mostrar.</summary>
    [JsonIgnore]
    public string Sitio => Dominio switch
    {
        "instagram.com" => "Instagram",
        "x.com" or "twitter.com" => "X",
        "youtube.com" or "m.youtube.com" or "youtu.be" => "YouTube",
        "facebook.com" or "m.facebook.com" or "fb.watch" => "Facebook",
        "tiktok.com" or "vm.tiktok.com" => "TikTok",
        "github.com" => "GitHub",
        _ => Dominio
    };

    [JsonIgnore]
    public bool EsVideo =>
        Sitio is "YouTube" or "TikTok" || Dominio is "vimeo.com" or "fb.watch" ||
        (Sitio == "Instagram" && (Url.Contains("/reel/") || Url.Contains("/reels/") || Url.Contains("/tv/")));

    /// <summary>El título todavía es el que se pone por defecto.</summary>
    [JsonIgnore]
    public bool SinTitulo =>
        Titulo.Equals(Dominio, StringComparison.OrdinalIgnoreCase) || Titulo == "Sin título";

    /// <summary>Color estable por sitio: el mismo dominio siempre se ve igual.</summary>
    [JsonIgnore]
    public int Tono
    {
        get
        {
            var h = 0;
            foreach (var c in Dominio) h = (h * 31 + c) % 360;
            return h;
        }
    }
}
