using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Configuration;
using Microsoft.JSInterop;

namespace MisLinks.Services;

/// <summary>Error con un mensaje que se puede mostrar en pantalla.</summary>
public class AppException(string mensaje) : Exception(mensaje);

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
            var ruta = $"/rest/v1/links?select=id,url,titulo,descripcion,etiquetas,creado&order=creado.desc,id.desc&limit={Pagina}&offset={todos.Count}";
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

    public async Task<Link> AgregarAsync(NuevoLink link)
    {
        using var r = await AutenticadoAsync(() =>
        {
            var p = Pedido(HttpMethod.Post, "/rest/v1/links", new
            {
                url = link.Url, titulo = link.Titulo, descripcion = link.Descripcion, etiquetas = link.Etiquetas
            });
            p.Headers.Add("Prefer", "return=representation");
            return p;
        });
        var filas = await r.Content.ReadFromJsonAsync<List<Link>>();
        return filas is [var nuevo, ..] ? nuevo : throw new AppException("El link no se guardó. Probá de nuevo.");
    }

    public async Task BorrarAsync(long id)
    {
        using var r = await AutenticadoAsync(() => Pedido(HttpMethod.Delete, $"/rest/v1/links?id=eq.{id}"));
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
        throw new AppException($"El servidor respondió {(int)r.StatusCode}. {detalle}");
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

    private sealed record Token(
        [property: JsonPropertyName("access_token")] string AccessToken,
        [property: JsonPropertyName("refresh_token")] string RefreshToken,
        [property: JsonPropertyName("expires_in")] int ExpiresIn);
}
