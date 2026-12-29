$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$studioApps = @()
try { $studioApps = @(Get-StartApps | Where-Object { $_.Name -match 'ChatGPT|Codex' }) } catch {}
if (-not $studioApps.Count) {
    try {
        $studioShell = New-Object -ComObject Shell.Application
        foreach ($studioEntry in $studioShell.Namespace('shell:AppsFolder').Items()) {
            if ($studioEntry.Name -match 'ChatGPT|Codex') { $studioApps += [pscustomobject]@{ Name=$studioEntry.Name; AppID=$studioEntry.Path } }
        }
    } catch {}
}
$studioIntegrated = $studioApps | Where-Object { $_.AppID -match '^OpenAI\.Codex_' } | Select-Object -First 1
if (-not $studioIntegrated) {
    try {
        $studioRunning = Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.ExecutablePath -match '\\OpenAI\.Codex_[^\\]+\\app\\ChatGPT.exe$' } | Select-Object -First 1
        if ($studioRunning) { $studioIntegrated = $true }
    } catch {}
}
$studioResult = @()
if ($studioIntegrated) {
    $studioResult += @{tool='ChatGPT';kind='codex-desktop';supportsProject=$true}
    $studioResult += @{tool='Codex';kind='codex-desktop';supportsProject=$true}
} else {
    $studioChat = $studioApps | Where-Object { $_.Name -match 'ChatGPT' -and $_.AppID } | Select-Object -First 1
    if ($studioChat) { $studioResult += @{tool='ChatGPT';kind='windows-app';appId=$studioChat.AppID;supportsProject=$false} }
}
foreach ($studioTool in @(@{name='Claude Code';command='claude'},@{name='Codex';command='codex'})) {
    if ($studioTool.name -eq 'Codex' -and $studioIntegrated) { continue }
    $studioCommand = Get-Command ($studioTool.command+'.exe'),($studioTool.command+'.cmd') -CommandType Application | Select-Object -First 1
    $studioExecutable = $studioCommand.Source
    if (-not $studioExecutable -and $studioTool.name -eq 'Claude Code') {
        foreach ($studioCandidate in @((Join-Path $env:USERPROFILE '.local\bin\claude.exe'),(Join-Path $env:APPDATA 'npm\claude.cmd'))) { if (Test-Path -LiteralPath $studioCandidate) { $studioExecutable=$studioCandidate;break } }
    }
    if ($studioExecutable) { $studioResult += @{tool=$studioTool.name;kind='terminal';executable=$studioExecutable;args=@();openArgs=@();supportsProject=$true} }
}
# The Harness desktop installer allows custom locations and does not require dsh on PATH.
function Get-StudioHarnessCandidates {
    $uninstall = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
    foreach ($key in Get-ChildItem -LiteralPath "HKCU:\$uninstall","HKLM:\$uninstall",'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') {
        if ($key.GetValue('DisplayName') -ne 'DeepSeek Harness') { continue }
        $folder = $key.GetValue('InstallLocation')
        if ($folder) { [IO.Path]::Combine($folder, 'DeepSeek Harness.exe') }
        $icon = $key.GetValue('DisplayIcon')
        if ($icon) { ($icon -replace ',\s*-?\d+$','').Trim('"') }
    }
    foreach ($process in Get-Process -Name 'DeepSeek Harness') { $process.Path }
    foreach ($menu in 'Programs','CommonPrograms') {
        $shortcut = Join-Path ([Environment]::GetFolderPath($menu)) 'DeepSeek Harness.lnk'
        if (Test-Path -LiteralPath $shortcut -PathType Leaf) {
            (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath
        }
    }
    foreach ($programs in @((Join-Path $env:LOCALAPPDATA 'Programs'),$env:ProgramFiles,${env:ProgramFiles(x86)})) {
        if ($programs) {
            Join-Path $programs 'DeepSeekHarness\DeepSeek Harness.exe'
            Join-Path $programs 'DeepSeek Harness\DeepSeek Harness.exe'
        }
    }
}
foreach ($candidate in Get-StudioHarnessCandidates) {
    if ($candidate -notmatch '^[a-z]:\\(?:.*\\)?DeepSeek Harness\.exe$') { continue }
    $desktop = Get-Item -LiteralPath $candidate
    if ($desktop -and !$desktop.PSIsContainer -and $desktop.VersionInfo.ProductName -eq 'DeepSeek Harness') {
        $studioResult += @{tool='DeepSeek Harness';kind='deepseek-desktop';executable=$desktop.FullName;args=@();openArgs=@();supportsProject=$true}
        break
    }
}
ConvertTo-Json -InputObject @($studioResult) -Depth 6 -Compress
