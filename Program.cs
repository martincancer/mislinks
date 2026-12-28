using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using MisLinks;
using MisLinks.Services;
using Flare.Extensions;
using Flare.Theme.LiquidGlass;
using Flare.Abstractions.Tokens;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#app");
builder.RootComponents.Add<HeadOutlet>("head::after");

builder.Services.AddScoped(_ => new HttpClient());
builder.Services.AddScoped<SupabaseService>();
builder.Services.AddFlare(opciones =>
{
    opciones.DefaultTheme = new LiquidGlassTheme();
    opciones.DefaultMode = ThemeMode.Auto;
});
builder.Services.AddScoped<AparienciaFlare>();

await builder.Build().RunAsync();
