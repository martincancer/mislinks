using Flare.Abstractions;
using Flare.Abstractions.Tokens;

namespace MisLinks.Services;

/// <summary>Conecta las preferencias de MisLinks con los controles de Flare.</summary>
public sealed class AparienciaFlare(IThemeService temas)
{
    // Colores de acento de las paletas definidas en app.css.
    private static readonly Dictionary<string, string> Acentos = new()
    {
        ["resaltador"] = "#1f4fd1",
        ["bosque"] = "#1d6b45",
        ["atardecer"] = "#b03e1e",
        ["uva"] = "#6a38c2",
        ["mar"] = "#006a78",
        ["grafito"] = "#2f2f33"
    };

    private string? _ultimaPaleta;
    private readonly SemaphoreSlim _turno = new(1, 1);

    public async Task AplicarAsync(string tema, string paleta)
    {
        await _turno.WaitAsync();
        try
        {
            var modo = tema switch
            {
                "claro" => ThemeMode.Light,
                "oscuro" => ThemeMode.Dark,
                _ => ThemeMode.Auto
            };
            if (temas.Mode != modo) await temas.SetModeAsync(modo);

            if (!Acentos.ContainsKey(paleta)) paleta = "resaltador";
            if (_ultimaPaleta == paleta) return;
            var id = "mislinks-" + paleta;
            var generada = temas.GeneratePalette(id, paleta, new PaletteSeed(Acentos[paleta], null, null), null);
            temas.RegisterPalette(generada);
            await temas.SetPaletteAsync(id);
            _ultimaPaleta = paleta;
        }
        finally { _turno.Release(); }
    }
}
