using System.Text.Json;
using Microsoft.JSInterop;

namespace MisLinks.Services;

public sealed class ResultadoCopia
{
    public string? Error { get; set; }
    public int Registros { get; set; }
    public int Adjuntos { get; set; }
    public int Papelera { get; set; }
    public int Vencidos { get; set; }
    public int Guardados { get; set; }
}

public sealed partial class SupabaseService
{
    private async Task<object> CredencialesCopiaAsync()
    {
        if (_sesion is null) throw new SesionVencidaException();
        if (DateTimeOffset.UtcNow >= _sesion.Vence.AddMinutes(-1)) await RenovarAsync();
        return new { baseUrl = _url, clave = _clave, token = _sesion!.AccessToken, usuario = IdUsuario() };
    }

    private async Task<ResultadoCopia> CopiaJsAsync(string metodo, params object[] argumentos)
    {
        try
        {
            var resultado = await js.InvokeAsync<ResultadoCopia>("mislinks.copias." + metodo,
                TimeSpan.FromMinutes(30), argumentos);
            return resultado ?? throw new AppException("La copia no devolvió una respuesta.");
        }
        catch (JSException) { throw new AppException("No se pudo completar la operación de copia."); }
    }

    public async Task<ResultadoCopia> ExportarCopiaAsync()
    {
        var links = await ListarAsync(); // Incluye la papelera y vuelve a leer los datos actuales.
        var registros = links.Select(l => new
        {
            tipo = l.Tipo, url = l.Url, titulo = l.Titulo, descripcion = l.Descripcion,
            etiquetas = l.Etiquetas, miniatura = l.Miniatura, revisado = l.Revisado,
            creado = l.Creado, categoria = l.Categoria, borrado = l.Borrado,
            contenido = l.Contenido, adjuntos = l.Adjuntos
        }).ToArray();
        var credenciales = await CredencialesCopiaAsync();
        return await CopiaJsAsync("exportar", registros, credenciales);
    }

    public Task<ResultadoCopia> PrepararCopiaAsync() => CopiaJsAsync("preparar");

    public async Task<ResultadoCopia> RestaurarCopiaAsync(ResultadoCopia resumen)
    {
        // La purga podría eliminar inmediatamente elementos antiguos restaurados.
        if (resumen.Vencidos > 0 && await LeerVaciadoAsync())
            throw new AppException("Desactivá el borrado automático de la papelera antes de restaurar elementos vencidos.");
        return await CopiaJsAsync("restaurar", await CredencialesCopiaAsync());
    }

    public async Task CancelarCopiaAsync() => await js.InvokeVoidAsync("mislinks.copias.cancelar");
    public async Task DescartarCopiaAsync() => await js.InvokeVoidAsync("mislinks.copias.descartar");
}
