using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Configuration;
using Microsoft.JSInterop;

namespace MisLinks.Services;

/// <summary>Error con un mensaje que se puede mostrar en pantalla.</summary>
public class AppException(string mensaje, HttpStatusCode? estado = null) : Exception(mensaje)
{
    public HttpStatusCode? Estado { get; } = estado;
}

/// <summary>La sesión venció o no existe: hay que volver a ingresar.</summary>
public sealed class SesionVencidaException() : AppException("La sesión venció. Ingresá de nuevo.");

/// <summary>Login y datos contra la API HTTP de Supabase.</summary>
public sealed class SupabaseService(HttpClient http, IConfiguration config, IJSRuntime js)
{
    private const string ClaveSesion = "mislinks.sesion";
    private const int Pagina = 1000;

    private readonly string _url = (config["SupabaseUrl"] ?? "").TrimEnd('/');
    private readonly string _clave = config["SupabaseKey"] ?? "";
    private Sesion? _sesion;

    public bool Configurado =>
        _url.StartsWith("http") && !_url.Contains("TU-PROYECTO") &&
        _clave.Length > 0 && !_clave.StartsWith("TU-");

    public async Task<bool> RestaurarSesionAsync()
    {
        var json = await js.InvokeAsync<string?>("mislinks.leer", ClaveSesion);
        if (!string.IsNullOrEmpty(json))
        {
            try { _sesion = JsonSerializer.Deserialize<Sesion>(json); }
            catch (JsonException) { _sesion = null; }
        }
        return _sesion is not null;
    }

    public async Task IngresarAsync(string email, string password)
    {
        using var r = await EnviarAsync(Pedido(HttpMethod.Post,
            "/auth/v1/token?grant_type=password", new { email, password }));

        if (r.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized)
            throw new AppException("No se pudo ingresar. Revisá el correo y la contraseña.");
        await ExigirOkAsync(r);
        await GuardarSesionAsync(r);
    }

    public async Task SalirAsync()
    {
        if (_sesion is not null)
        {
            try
            {
                var p = Pedido(HttpMethod.Post, "/auth/v1/logout?scope=local");
                p.Headers.Authorization = new("Bearer", _sesion.AccessToken);
                using var _ = await EnviarAsync(p);
            }
            catch (AppException) { /* sin conexión: igual se cierra en este equipo */ }
        }
        await BorrarSesionAsync();
    }

    public async Task<List<Link>> ListarAsync()
    {
        var todos = new List<Link>();
        while (true)
        {
            var ruta = $"/rest/v1/links?select=id,url,titulo,descripcion,etiquetas,miniatura,revisado,creado,categoria,borrado&order=creado.desc,id.desc&limit={Pagina}&offset={todos.Count}";
            using var r = await AutenticadoAsync(() => Pedido(HttpMethod.Get, ruta));
            var parte = await r.Content.ReadFromJsonAsync<List<Link>>() ?? [];
            todos.AddRange(parte);
            // Se sigue pidiendo hasta una página vacía: el servidor puede tener un tope menor.
            if (parte.Count == 0) return todos;
        }
    }

    public async Task<DatosPagina?> ObtenerDatosAsync(string url)
    {
        using var r = await AutenticadoAsync(() => Pedido(HttpMethod.Post, "/functions/v1/datos-link", new { url }));
        try { return await r.Content.ReadFromJsonAsync<DatosPagina>(); }
        catch (JsonException) { throw new AppException("La función devolvió una respuesta inesperada."); }
    }

    public async Task<Link> AgregarAsync(NuevoLink link, string miniatura = "")
    {
        using var r = await AutenticadoAsync(() =>
        {
            var p = Pedido(HttpMethod.Post, "/rest/v1/links", new
            {
                url = link.Url, titulo = link.Titulo, descripcion = link.Descripcion, etiquetas = link.Etiquetas,
                miniatura, revisado = link.Revisado, categoria = link.Categoria
            });
            p.Headers.Add("Prefer", "return=representation");
            return p;
        });
        var filas = await r.Content.ReadFromJsonAsync<List<Link>>();
        return filas is [var nuevo, ..] ? nuevo : throw new AppException("El link no se guardó. Probá de nuevo.");
    }

    /// <summary>Cambia solo los campos incluidos en <paramref name="cambios"/>.</summary>
    public async Task<Link> ActualizarAsync(long id, object cambios)
    {
        using var r = await AutenticadoAsync(() =>
        {
            var p = Pedido(HttpMethod.Patch, $"/rest/v1/links?id=eq.{id}", cambios);
            p.Headers.Add("Prefer", "return=representation");
            return p;
        });
        var filas = await r.Content.ReadFromJsonAsync<List<Link>>();
        return filas is [var fila, ..] ? fila : throw new AppException("Ese link ya no existe. Recargá la app.");
    }

    public string UrlMiniatura(string ruta) => $"{_url}/storage/v1/object/public/miniaturas/{ruta}";

    /// <summary>
    /// Baja la imagen, la achica y la guarda. Devuelve "" si no se pudo:
    /// un link sin miniatura es preferible a un link sin guardar.
    /// </summary>
    public async Task<string> CrearMiniaturaAsync(string imagen)
    {
        try
        {
            using var original = await AutenticadoAsync(() =>
                Pedido(HttpMethod.Post, "/functions/v1/datos-link", new { imagen }));
            var bytes = await original.Content.ReadAsByteArrayAsync();
            var tipo = original.Content.Headers.ContentType?.MediaType ?? "image/jpeg";
            var chica = await js.InvokeAsync<byte[]>("mislinks.reducir", bytes, tipo);

            // La carpeta es el id del usuario, que viene dentro del token.
            var ruta = $"{IdUsuario()}/{Guid.NewGuid():N}.jpg";
            using var _ = await AutenticadoAsync(() =>
            {
                var p = Pedido(HttpMethod.Post, $"/storage/v1/object/miniaturas/{ruta}");
                p.Content = new ByteArrayContent(chica);
                p.Content.Headers.ContentType = new("image/jpeg");
                return p;
            });
            return ruta;
        }
        catch (SesionVencidaException) { throw; }
        catch (Exception e) when (e is AppException or JSException) { return ""; }
    }

    public async Task BorrarMiniaturaAsync(string ruta)
    {
        if (ruta.Length == 0) return;
        try
        {
            using var _ = await AutenticadoAsync(() => Pedido(HttpMethod.Delete, $"/storage/v1/object/miniaturas/{ruta}"));
        }
        catch (AppException) { /* queda un archivo suelto; no afecta a la app */ }
    }

    private string IdUsuario()
    {
        try
        {
            var parte = _sesion!.AccessToken.Split('.')[1].Replace('-', '+').Replace('_', '/');
            parte = parte.PadRight(parte.Length + (4 - parte.Length % 4) % 4, '=');
            using var json = JsonDocument.Parse(Convert.FromBase64String(parte));
            return json.RootElement.GetProperty("sub").GetString()!;
        }
        catch (Exception e) when (e is FormatException or JsonException or IndexOutOfRangeException or KeyNotFoundException)
        {
            throw new AppException("No se pudo identificar al usuario.");
        }
    }

    // "now" lo interpreta la base: la fecha sale del reloj del servidor.
    public Task<Link> MoverAPapeleraAsync(long id) => ActualizarAsync(id, new { borrado = "now" });

    public Task<Link> RestaurarAsync(long id) => ActualizarAsync(id, new { borrado = (string?)null });

    /// <summary>
    /// Elimina para siempre, solo lo que siga en la papelera. Devuelve lo que se eliminó.
    /// </summary>
    public async Task<List<Link>> EliminarAsync(IEnumerable<long> ids)
    {
        var eliminados = new List<Link>();
        foreach (var grupo in ids.Chunk(100))
        {
            var ruta = $"/rest/v1/links?id=in.({string.Join(',', grupo)})&borrado=not.is.null&select=id,miniatura";
            using var r = await AutenticadoAsync(() =>
            {
                var p = Pedido(HttpMethod.Delete, ruta);
                p.Headers.Add("Prefer", "return=representation");
                return p;
            });
            eliminados.AddRange(await r.Content.ReadFromJsonAsync<List<Link>>() ?? []);
        }
        return eliminados;
    }

    /// <summary>Si está activado el borrado automático a los 30 días.</summary>
    public async Task<bool> LeerVaciadoAsync()
    {
        using var r = await AutenticadoAsync(() => Pedido(HttpMethod.Get, "/rest/v1/ajustes?select=vaciar_papelera"));
        var filas = await r.Content.ReadFromJsonAsync<List<Ajustes>>();
        return filas is [var a, ..] && a.VaciarPapelera;
    }

    public async Task GuardarVaciadoAsync(bool activado)
    {
        var usuario = IdUsuario();
        using var r = await AutenticadoAsync(() =>
        {
            var p = Pedido(HttpMethod.Post, "/rest/v1/ajustes", new { user_id = usuario, vaciar_papelera = activado });
            p.Headers.Add("Prefer", "resolution=merge-duplicates");
            return p;
        });
    }

    /// <summary>Pide a la base que elimine lo vencido y borra sus miniaturas.</summary>
    public async Task VaciarVencidosAsync()
    {
        using var r = await AutenticadoAsync(() => Pedido(HttpMethod.Post, "/rest/v1/rpc/vaciar_papelera_vencida", new { }));
        foreach (var miniatura in await r.Content.ReadFromJsonAsync<string[]>() ?? [])
            await BorrarMiniaturaAsync(miniatura);
    }

    private HttpRequestMessage Pedido(HttpMethod metodo, string ruta, object? cuerpo = null)
    {
        var p = new HttpRequestMessage(metodo, _url + ruta);
        p.Headers.Add("apikey", _clave);
        if (cuerpo is not null) p.Content = JsonContent.Create(cuerpo);
        return p;
    }

    private async Task<HttpResponseMessage> EnviarAsync(HttpRequestMessage p)
    {
        try { return await http.SendAsync(p); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new AppException("Sin conexión con el servidor. Revisá internet o si el proyecto de Supabase está pausado.");
        }
    }

    private async Task<HttpResponseMessage> AutenticadoAsync(Func<HttpRequestMessage> crear)
    {
        if (_sesion is null) throw new SesionVencidaException();
        if (DateTimeOffset.UtcNow >= _sesion.Vence.AddMinutes(-1)) await RenovarAsync();

        var p = crear();
        p.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _sesion!.AccessToken);
        var r = await EnviarAsync(p);

        if (r.StatusCode == HttpStatusCode.Unauthorized)
        {
            r.Dispose();
            await RenovarAsync();
            p = crear();
            p.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _sesion!.AccessToken);
            r = await EnviarAsync(p);
        }
        await ExigirOkAsync(r);
        return r;
    }

    private async Task RenovarAsync()
    {
        // Otra pestaña pudo haber renovado la sesión: se toma la guardada.
        if (!await RestaurarSesionAsync() || _sesion is null) throw new SesionVencidaException();

        using var r = await EnviarAsync(Pedido(HttpMethod.Post,
            "/auth/v1/token?grant_type=refresh_token", new { refresh_token = _sesion.RefreshToken }));

        if (r.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            await BorrarSesionAsync();
            throw new SesionVencidaException();
        }
        await ExigirOkAsync(r);
        await GuardarSesionAsync(r);
    }

    private static async Task ExigirOkAsync(HttpResponseMessage r)
    {
        if (r.IsSuccessStatusCode) return;
        var detalle = await r.Content.ReadAsStringAsync();
        throw new AppException($"El servidor respondió {(int)r.StatusCode}. {detalle}", r.StatusCode);
    }

    private async Task GuardarSesionAsync(HttpResponseMessage r)
    {
        var t = await r.Content.ReadFromJsonAsync<Token>()
                ?? throw new AppException("Respuesta de login vacía.");
        _sesion = new Sesion(t.AccessToken, t.RefreshToken, DateTimeOffset.UtcNow.AddSeconds(t.ExpiresIn));
        await js.InvokeVoidAsync("mislinks.guardar", ClaveSesion, JsonSerializer.Serialize(_sesion));
    }

    private async Task BorrarSesionAsync()
    {
        _sesion = null;
        await js.InvokeVoidAsync("mislinks.quitar", ClaveSesion);
    }

    private sealed record Sesion(string AccessToken, string RefreshToken, DateTimeOffset Vence);

    private sealed record Ajustes([property: JsonPropertyName("vaciar_papelera")] bool VaciarPapelera);

    private sealed record Token(
        [property: JsonPropertyName("access_token")] string AccessToken,
        [property: JsonPropertyName("refresh_token")] string RefreshToken,
        [property: JsonPropertyName("expires_in")] int ExpiresIn);
}
