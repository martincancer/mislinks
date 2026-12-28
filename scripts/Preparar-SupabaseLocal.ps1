param(
    [switch]$InstalarAplicaciones
)

$ErrorActionPreference = 'Stop'
$identidad = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identidad)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Abrí PowerShell como administrador y volvé a ejecutar el script.'
}

if (-not $InstalarAplicaciones) {
    if ([Environment]::OSVersion.Version.Build -lt 19041) {
        throw 'Se requiere Windows 10 compilación 19041 o posterior, o Windows 11.'
    }
    foreach ($componente in @('Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform')) {
        Write-Host "Habilitando $componente..."
        & dism.exe /online /enable-feature "/featurename:$componente" /all /norestart
        if ($LASTEXITCODE -notin @(0, 3010)) { throw "DISM falló con código $LASTEXITCODE." }
    }
    Write-Host 'Reiniciá Windows manualmente. Después ejecutá el script con -InstalarAplicaciones.'
    return
}

foreach ($componente in @('Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform')) {
    if ((Get-WindowsOptionalFeature -Online -FeatureName $componente).State -ne 'Enabled') {
        throw "Primero habilitá $componente y reiniciá Windows."
    }
}
if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
    throw 'Se requiere winget (Instalador de aplicaciones de Microsoft).'
}
foreach ($paquete in @('Microsoft.WSL', 'Docker.DockerDesktop')) {
    if ($paquete -eq 'Docker.DockerDesktop') {
        & wsl.exe --set-default-version 2
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo configurar WSL 2. Revisá si Windows requiere reinicio.' }
    }
    $instalados = & winget.exe list --id $paquete --exact --source winget --accept-source-agreements 2>&1
    if (($instalados -join "`n").Contains($paquete)) {
        Write-Host "$paquete ya está instalado."
        continue
    }
    Write-Host "Instalando o comprobando $paquete..."
    & winget.exe install --id $paquete --exact --source winget --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) {
        throw "winget terminó con código $LASTEXITCODE. Revisá el mensaje de $paquete antes de continuar."
    }
}
Write-Host 'Abrí Docker Desktop y completá su configuración con el motor WSL 2.'
Write-Host 'Cuando Docker esté iniciado, ejecutá docker version para comprobarlo.'
