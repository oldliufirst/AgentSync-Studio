param([string]$SpecPath)
$ErrorActionPreference = 'Stop'
$studioSpec = Get-Content -LiteralPath $SpecPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not (Test-Path -LiteralPath $studioSpec.directory -PathType Container)) { throw 'Project directory does not exist' }
if ($studioSpec.kind -eq 'windows-app') {
    if ($studioSpec.appId -notmatch '^[A-Za-z0-9_.!\-]+$') { throw 'Invalid installed application ID' }
    Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('shell:AppsFolder\'+$studioSpec.appId) -WindowStyle Normal
    [IO.File]::Delete($SpecPath)
} elseif ($studioSpec.kind -eq 'terminal') {
    if (-not (Test-Path -LiteralPath $studioSpec.executable -PathType Leaf)) { throw 'Agent program does not exist' }
    $studioRunner = Join-Path $PSScriptRoot 'run-agent.ps1'
    $studioHost = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    # Interactive agents require a visible terminal. No prompt or task is submitted.
    Start-Process -FilePath $studioHost -ArgumentList @('-NoProfile','-NoExit','-ExecutionPolicy','Bypass','-File',('"'+$studioRunner+'"'),'-SpecPath',('"'+$SpecPath+'"')) -WorkingDirectory $studioSpec.directory -WindowStyle Normal
} else { throw 'Unknown native launcher kind' }
