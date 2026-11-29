using System.Text.Json.Serialization;

namespace MisLinks.Services;

/// <summary>Datos que la función de Supabase obtiene de una página.</summary>
public sealed record DatosPagina(
    [property: JsonPropertyName("titulo")] string? Titulo,
    [property: JsonPropertyName("descripcion")] string? Descripcion,
    [property: JsonPropertyName("etiquetas")] string[]? Etiquetas);

public sealed record NuevoLink(string Url, string Titulo, string Descripcion, string[] Etiquetas);

public sealed class Link
{
    [JsonPropertyName("id")] public long Id { get; set; }
    [JsonPropertyName("url")] public string Url { get; set; } = "";
    [JsonPropertyName("titulo")] public string Titulo { get; set; } = "";
    [JsonPropertyName("descripcion")] public string Descripcion { get; set; } = "";
    [JsonPropertyName("etiquetas")] public string[] Etiquetas { get; set; } = [];
    [JsonPropertyName("creado")] public DateTimeOffset Creado { get; set; }

    [JsonIgnore]
    public string Dominio =>
        Uri.TryCreate(Url, UriKind.Absolute, out var u)
            ? (u.Host.StartsWith("www.") ? u.Host[4..] : u.Host)
            : Url;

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
