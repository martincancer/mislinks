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

public sealed class Link
{
    [JsonPropertyName("id")] public long Id { get; set; }
    [JsonPropertyName("url")] public string Url { get; set; } = "";
    [JsonPropertyName("titulo")] public string Titulo { get; set; } = "";
    [JsonPropertyName("descripcion")] public string Descripcion { get; set; } = "";
    [JsonPropertyName("etiquetas")] public string[] Etiquetas { get; set; } = [];
    [JsonPropertyName("miniatura")] public string Miniatura { get; set; } = "";
    [JsonPropertyName("revisado")] public bool Revisado { get; set; }
    [JsonPropertyName("creado")] public DateTimeOffset Creado { get; set; }
    /// <summary>Cuándo se mandó a la papelera; null si no está ahí.</summary>
    [JsonPropertyName("borrado")] public DateTimeOffset? Borrado { get; set; }
    /// <summary>Elegida a mano; vacía si es automática.</summary>
    [JsonPropertyName("categoria")] public string Categoria { get; set; } = "";

    [JsonIgnore]
    public string CategoriaEfectiva =>
        Categoria.Length > 0 ? Categoria : Categorias.Detectar(Url);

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
