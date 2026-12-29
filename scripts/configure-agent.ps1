param([string]$Tool,[string]$ConfigPath,[ValidateSet('terminal','gui')][string]$Mode='gui')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$studioPicker = New-Object Windows.Forms.OpenFileDialog
$studioPicker.Title = 'AgentSync - '+$Tool
$studioPicker.Filter = 'Agent program|*.exe;*.cmd;*.bat;*.ps1'
if ($studioPicker.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { Write-Output 'cancelled';exit 0 }
$studioExecutable = $studioPicker.FileName
if (-not (Test-Path -LiteralPath $studioExecutable -PathType Leaf)) { throw 'Selected program does not exist' }
if ([IO.Path]::GetExtension($studioExecutable) -ne '.exe') { $Mode='terminal' }
$studioConfig = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $studioConfig.adapters) { $studioConfig | Add-Member -NotePropertyName adapters -NotePropertyValue ([pscustomobject]@{}) }
$studioAdapter = [pscustomobject]@{kind=$Mode;executable=$studioExecutable;args=@();openArgs=@();supportsProject=($Mode -eq 'terminal')}
if ($Tool -eq 'DeepSeek Harness' -and $Mode -eq 'gui' -and [IO.Path]::GetFileName($studioExecutable) -eq 'DeepSeek Harness.exe') {
    $studioAdapter.kind = 'deepseek-desktop'
    $studioAdapter.supportsProject = $true
}
$studioConfig.adapters | Add-Member -NotePropertyName $Tool -NotePropertyValue $studioAdapter -Force
[IO.File]::WriteAllText($ConfigPath,($studioConfig | ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
Write-Output 'configured'
