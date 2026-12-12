param([string]$ProtocolName='agentsync')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Get-StudioSha256([string]$Path) {
    $studioStream = [IO.File]::OpenRead($Path)
    $studioHash = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($studioHash.ComputeHash($studioStream))).Replace('-','').ToLowerInvariant() }
    finally { $studioHash.Dispose(); $studioStream.Dispose() }
}
$studioPackage = Split-Path -Parent $PSScriptRoot
$studioManifest = Get-Content -LiteralPath (Join-Path $studioPackage 'server.json') -Raw | ConvertFrom-Json
$studioServer = [uri]$studioManifest.serverUrl
if (-not $studioServer.IsAbsoluteUri -or $studioServer.Scheme -notin @('http','https')) { throw 'Invalid server URL' }
if ($studioManifest.runtime.platform -ne 'win32') { throw 'The server does not provide a Windows runtime' }
if ($ProtocolName -ne 'agentsync' -and $ProtocolName -notmatch '^agentsync-test-[a-f0-9-]{36}$') { throw 'Invalid protocol name' }
$studioBase = [IO.Path]::GetFullPath($env:LOCALAPPDATA).TrimEnd('\')
$studioInstallRoot = Join-Path $studioBase 'AgentSyncClient'
$studioStage = Join-Path $studioBase ('AgentSyncClient.stage.'+[guid]::NewGuid().ToString())
$studioBackup = Join-Path $studioBase ('AgentSyncClient.backup.'+[guid]::NewGuid().ToString())
$studioItems = @('bridge.mjs','mcp-local.mjs','local-review.mjs','uninstall.cmd','client','lib','scripts','agent-plugin','server.json','NODE-LICENSE.txt')
function Assert-StudioInstallTree([string]$Target) {
    $studioAbsolute=[IO.Path]::GetFullPath($Target)
    if ((Split-Path -Parent $studioAbsolute) -ne $studioBase -or $studioAbsolute -notin @($studioInstallRoot,$studioStage,$studioBackup)) { throw 'Invalid installation target' }
    $studioCursor=$studioAbsolute
    while ($studioCursor) {
        if ((Test-Path -LiteralPath $studioCursor) -and ((Get-Item -LiteralPath $studioCursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked installation path; no files were replaced' }
        $studioParent=Split-Path -Parent $studioCursor;if ($studioParent -eq $studioCursor) { break };$studioCursor=$studioParent
    }
    if (Test-Path -LiteralPath $studioAbsolute) { foreach ($studioEntry in Get-ChildItem -LiteralPath $studioAbsolute -Force -Recurse) {
        if ($studioEntry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked installation file; no files were replaced' }
        if ($studioEntry.Name -eq 'project.json' -and $studioEntry.Directory.Name -eq '.agentsync') { throw 'A project copy is inside the component directory; move the project out before updating' }
    } }
}
function Remove-StudioInstallTree([string]$Target) { Assert-StudioInstallTree $Target;if(Test-Path -LiteralPath $Target){Remove-Item -LiteralPath $Target -Recurse -Force} }
$studioMovedOld=$false;$studioPlacedNew=$false;$studioFinished=$false
try {
    Assert-StudioInstallTree $studioInstallRoot
    $studioOldManifest=Join-Path $studioInstallRoot 'server.json'
    if(Test-Path -LiteralPath $studioOldManifest){$studioOldVersion=$null;try{$studioOldVersion=[version](Get-Content -LiteralPath $studioOldManifest -Raw | ConvertFrom-Json).version}catch{Write-Host 'Repairing an unreadable installation manifest.'};if($studioOldVersion -and $studioOldVersion -gt [version]$studioManifest.version){throw ('This package is older than installed version '+$studioOldVersion+'. Download the newest package.')}}
    New-Item -ItemType Directory -Path $studioStage | Out-Null
    foreach($studioItem in $studioItems){$studioSource=Join-Path $studioPackage $studioItem;if(-not(Test-Path -LiteralPath $studioSource)){throw ('Extract the complete package first. Missing: '+$studioItem)};Copy-Item -LiteralPath $studioSource -Destination $studioStage -Recurse -Force}
    $studioRuntime=Join-Path $studioStage 'node.exe';$studioExistingRuntime=Join-Path $studioInstallRoot 'node.exe'
    if((Test-Path -LiteralPath $studioExistingRuntime) -and (Get-StudioSha256 $studioExistingRuntime) -eq $studioManifest.runtime.sha256){Copy-Item -LiteralPath $studioExistingRuntime -Destination $studioRuntime}
    else{
        Write-Host 'Downloading and verifying the runtime from your LAN server...'
        try{Invoke-WebRequest -Uri ($studioServer.GetLeftPart([UriPartial]::Authority)+'/client-runtime/node.exe?sha256='+$studioManifest.runtime.sha256) -OutFile $studioRuntime -UseBasicParsing -TimeoutSec 120 -Headers @{'Cache-Control'='no-cache'}}
        catch{throw ('Runtime download failed. Check the LAN connection; if the server runtime changed, download and extract the newest component package. The installed component was not changed. '+$_.Exception.Message)}
    }
    $studioActualHash=Get-StudioSha256 $studioRuntime
    if($studioActualHash -ne $studioManifest.runtime.sha256){throw ('Runtime SHA256 mismatch; the installed component was not changed. Download and extract the newest component package. Expected: '+$studioManifest.runtime.sha256+'; downloaded: '+$studioActualHash)}
    Assert-StudioInstallTree $studioStage
    $studioValidation="const entry=process.argv[1];process.argv=[process.argv[0],'installation-validation'];import(require('node:url').pathToFileURL(entry).href).catch(error=>{console.error(error.message);process.exit(1);});"
    & $studioRuntime -e $studioValidation (Join-Path $studioStage 'bridge.mjs')
    if($LASTEXITCODE -ne 0){throw 'The new component could not load; the installed version was preserved'}
    $studioProcesses=@();foreach($studioProcess in Get-CimInstance Win32_Process){
        if($studioProcess.ExecutablePath -and [string]::Equals($studioProcess.ExecutablePath,$studioExistingRuntime,[StringComparison]::OrdinalIgnoreCase)){
            $studioCommand=$studioProcess.CommandLine.Replace('/','\');$studioOwned=$false
            foreach($studioEntry in @('bridge.mjs','mcp-local.mjs','local-review.mjs')){if($studioCommand -match ([regex]::Escape((Join-Path $studioInstallRoot $studioEntry))+'(?=["\s]|$)')){$studioOwned=$true}}
            if(-not $studioOwned){throw 'The component runtime is used by another program. Close that program before updating.'}
            $studioProcesses+=,$studioProcess
        }
    }
    foreach($studioProcess in $studioProcesses){Stop-Process -Id $studioProcess.ProcessId -Force;Wait-Process -Id $studioProcess.ProcessId -Timeout 10 -ErrorAction SilentlyContinue}
    if(Test-Path -LiteralPath $studioInstallRoot){Move-Item -LiteralPath $studioInstallRoot -Destination $studioBackup;$studioMovedOld=$true}
    Move-Item -LiteralPath $studioStage -Destination $studioInstallRoot;$studioPlacedNew=$true
    $studioRuntime=Join-Path $studioInstallRoot 'node.exe';$env:PATH=$studioInstallRoot+';'+$env:PATH
    & (Join-Path $studioInstallRoot 'scripts\install-launcher.ps1') -ServerUrl $studioServer.GetLeftPart([UriPartial]::Authority) -ProtocolName $ProtocolName
    & $studioRuntime (Join-Path $studioInstallRoot 'bridge.mjs') repair-scope --server $studioServer.GetLeftPart([UriPartial]::Authority)
    if($LASTEXITCODE -ne 0){throw 'Could not repair the project-scoped connection'}
    $studioFinished=$true
    if($studioMovedOld){Remove-StudioInstallTree $studioBackup}
    Write-Host ('Installed AgentSync '+$studioManifest.version+'. No uninstall was required. Return to the website and click the client check button.')
} catch {
    if(-not $studioFinished){if($studioPlacedNew){Remove-StudioInstallTree $studioInstallRoot};if($studioMovedOld -and (Test-Path -LiteralPath $studioBackup)){Move-Item -LiteralPath $studioBackup -Destination $studioInstallRoot}}
    throw
} finally {if(Test-Path -LiteralPath $studioStage){Remove-StudioInstallTree $studioStage}}
