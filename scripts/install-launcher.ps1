param([string]$ServerUrl = 'http://127.0.0.1:4310', [switch]$Remove,[string]$ProtocolName='agentsync')
$studioChinese = if ($env:AGENTSYNC_LANG) { $env:AGENTSYNC_LANG -like 'zh*' } else { (Get-UICulture).TwoLetterISOLanguageName -eq 'zh' }
$ErrorActionPreference = 'Stop'
if($ProtocolName -ne 'agentsync' -and $ProtocolName -notmatch '^agentsync-test-[a-f0-9-]{36}$'){throw 'Invalid protocol name'}
$protocolKey = 'HKCU:\Software\Classes\'+$ProtocolName
if ($Remove) {
    if (Test-Path -LiteralPath $protocolKey) { Remove-Item -LiteralPath $protocolKey -Recurse }
    Write-Host $(if ($studioChinese) { '已移除当前 Windows 账号的 AgentSync 启动协议；本机配置与项目文件保留。' } else { "AgentSync protocol removed for this user. Projects and local settings are preserved." })
    exit 0
}
$serverUri = [Uri]$ServerUrl
if (-not $serverUri.IsAbsoluteUri -or $serverUri.Scheme -notin @('http','https')) { throw $(if ($studioChinese) { 'ServerUrl 必须是 HTTP(S) 地址' } else { "ServerUrl must be an HTTP(S) URL" }) }
$projectRoot = Split-Path -Parent $PSScriptRoot
$bridgeFile = Join-Path $projectRoot 'bridge.mjs'
$nodePath = Join-Path $projectRoot 'node.exe'
if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) {
    if (Test-Path -LiteralPath (Join-Path $projectRoot 'server.json')) { throw 'Component runtime missing. Extract the complete download and run install.cmd again; Node is installed automatically.' }
    # Source checkouts may use an existing Node; installed packages must use their own runtime.
    $nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
}
$studioNodeVersion = & $nodePath -p "Number(process.versions.node.split('.')[0])"
if ($LASTEXITCODE -ne 0 -or [int]$studioNodeVersion -lt 24) { throw 'Node 24 or newer is required. Download the current component and run install.cmd.' }
$scriptHost = (Get-Command wscript.exe -ErrorAction Stop).Source
$launcherDirectory = Join-Path $env:USERPROFILE '.agentsync'
New-Item -ItemType Directory -Path $launcherDirectory -Force | Out-Null
$configurationFile = Join-Path $launcherDirectory 'launcher.json'
$configuration = @{ allowedOrigins = @(); adapters = @{} }
if (Test-Path -LiteralPath $configurationFile) {
    $studioSaved = Get-Content -LiteralPath $configurationFile -Raw | ConvertFrom-Json
    $configuration.allowedOrigins = @($studioSaved.allowedOrigins)
    foreach ($studioProperty in $studioSaved.adapters.PSObject.Properties) {
        $studioAdapter = @{}
        foreach ($studioSetting in $studioProperty.Value.PSObject.Properties) { $studioAdapter[$studioSetting.Name] = $studioSetting.Value }
        $configuration.adapters[$studioProperty.Name] = $studioAdapter
    }
}
$configuration.allowedOrigins = @(@($configuration.allowedOrigins) + @($serverUri.GetLeftPart([UriPartial]::Authority), 'http://127.0.0.1:4310', 'http://localhost:4310') | Select-Object -Unique)
if (-not $configuration.adapters) { $configuration.adapters = @{} }
$codexCommand = Get-Command codex.exe -ErrorAction SilentlyContinue
$studioCodexAdapter = $configuration.adapters['Codex']
$studioLegacyCodex = $studioCodexAdapter -and -not $studioCodexAdapter.kind -and $studioCodexAdapter.executable -like '*\codex.exe' -and (@($studioCodexAdapter.args) -join '|') -eq 'app|{taskDirectory}'
if (-not $studioCodexAdapter -or $studioLegacyCodex) { $configuration.adapters.Codex = @{ kind = 'codex-desktop' } }
[IO.File]::WriteAllText($configurationFile,($configuration | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
$wrapperFile = Join-Path $launcherDirectory 'launch.vbs'
$template = @'
If WScript.Arguments.Count <> 1 Then WScript.Quit 1
launchUrl = WScript.Arguments(0)
If InStr(launchUrl, Chr(34)) > 0 Or InStr(launchUrl, vbCr) > 0 Or InStr(launchUrl, vbLf) > 0 Then WScript.Quit 1
Set launcherShell = CreateObject("WScript.Shell")
Set processEnvironment = launcherShell.Environment("PROCESS")
processEnvironment("PATH") = "__NODEDIR__;" & processEnvironment("PATH")
On Error Resume Next
result = launcherShell.Run(Chr(34) & "__NODE__" & Chr(34) & " " & Chr(34) & "__BRIDGE__" & Chr(34) & " launch --launch-url " & Chr(34) & launchUrl & Chr(34), 0, True)
If Err.Number <> 0 Then
    MsgBox "AgentSync could not start its runtime. Download the current component, extract all files and run install.cmd again. Node is installed automatically." & vbCrLf & Err.Description, 48, "AgentSync Studio"
    WScript.Quit 1
End If
On Error GoTo 0
If result <> 0 Then
    message = "AgentSync could not open the selected tool. Check the current result on the website."
    Set files = CreateObject("Scripting.FileSystemObject")
    If files.FileExists("__ERROR__") Then
        Set diagnostic = files.OpenTextFile("__ERROR__", 1, False, -1)
        message = diagnostic.ReadAll
        diagnostic.Close
    End If
    MsgBox message, 48, "AgentSync Studio"
End If
'@
$template.Replace('__NODE__',$nodePath.Replace('"','""')).Replace('__NODEDIR__',(Split-Path -Parent $nodePath).Replace('"','""')).Replace('__BRIDGE__',$bridgeFile.Replace('"','""')).Replace('__ERROR__',(Join-Path $launcherDirectory 'launcher-error.txt').Replace('"','""')) | Set-Content -LiteralPath $wrapperFile -Encoding Unicode
New-Item -Path "$protocolKey\shell\open\command" -Force | Out-Null
Set-Item -LiteralPath $protocolKey -Value 'URL:AgentSync Local Launcher'
New-ItemProperty -LiteralPath $protocolKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
Set-Item -LiteralPath "$protocolKey\shell\open\command" -Value ('"' + $scriptHost + '" "' + $wrapperFile + '" "%1"')
$studioUninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AgentSyncClient'+$(if($ProtocolName -eq 'agentsync'){''}else{'-'+$ProtocolName})
New-Item -Path $studioUninstallKey -Force | Out-Null
New-ItemProperty -LiteralPath $studioUninstallKey -Name 'DisplayName' -Value $(if ($studioChinese) { 'AgentSync 本机拉取工具' } else { "AgentSync local checkout tool" }) -PropertyType String -Force | Out-Null
New-ItemProperty -LiteralPath $studioUninstallKey -Name 'InstallLocation' -Value $projectRoot -PropertyType String -Force | Out-Null
New-ItemProperty -LiteralPath $studioUninstallKey -Name 'UninstallString' -Value ('"' + (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') + '" -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $PSScriptRoot 'uninstall-client.ps1') + '"') -PropertyType String -Force | Out-Null
Write-Host $(if ($studioChinese) { "已为当前 Windows 账号安装网页启动器，已配对来源：$($configuration.allowedOrigins -join ', ')" } else { "Launcher installed for the current Windows user. Allowed origins: $($configuration.allowedOrigins -join ', ')" })
Write-Host $(if ($studioChinese) { '在网页指定项目路径后点击“启动 AI 项目”。其他电脑需在各自本机运行此脚本。' } else { "Choose the project folder and launch the agent. Run this script once on each computer." })
