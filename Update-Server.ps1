#requires -Version 7.0
[CmdletBinding()]
param(
    [switch]$Check,
    [ValidateRange(1,65535)][int]$Port = 4310,
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$repo = 'oldliufirst/AgentSync-Studio'
$artifacts = Join-Path $root 'artifacts'
$package = Join-Path $root 'package.json'
$current = (Get-Content -LiteralPath $package -Raw | ConvertFrom-Json).version
$route = if ($Version) { "tags/v$Version" } else { 'latest' }
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/$route" -TimeoutSec 30
if ($release.draft -or $release.prerelease -or $release.tag_name -cnotmatch '^v(\d+\.\d+\.\d+)$') {
    throw '需要正式发布的 AgentSync Studio 版本。 / Expected a stable AgentSync Studio release.'
}
$target = $Matches[1]
if ($Version -and $target -ne $Version) { throw '版本标签不匹配。 / Unexpected release tag.' }
$setup = "AgentSyncSetup-$target-win-x64.exe"
$desktop = Join-Path $artifacts "desktop-$target"
$installer = Join-Path $desktop $setup
$backend = "AgentSync-Backend-$target.zip"
$source = Test-Path -LiteralPath (Join-Path $root '.git')
$upgrade = [version]$target -gt [version]$current
Write-Host "本机 $current → 正式版 $target / AgentSync Studio: local $current -> release $target"
if ([version]$target -lt [version]$current) { throw '不支持降级。 / Downgrades are not supported.' }

function Get-ReleaseDigest([string]$Name) {
    $asset = @($release.assets | Where-Object { $_.name -ceq $Name })
    if ($asset.Count -ne 1 -or $asset[0].state -ne 'uploaded' -or $asset[0].digest -notmatch '^sha256:([a-f0-9]{64})$') {
        throw "缺少发布文件或 SHA256 校验值。 / Missing release file or SHA256: $Name"
    }
    return $Matches[1]
}
function Assert-LocalPath([string]$Path) {
    $dir = $Path
    while ($dir -ne $root) {
        if (!$dir -or !$dir.StartsWith($root + [IO.Path]::DirectorySeparatorChar)) { throw "路径超出服务端目录。 / Outside server directory: $Path" }
        if ((Test-Path -LiteralPath $dir) -and ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "不支持链接路径。 / Refusing linked path: $dir"
        }
        $dir = Split-Path -Parent $dir
    }
}
function Receive-ReleaseFile([string]$Name, [string]$Hash) {
    $file = Join-Path $stage $Name
    Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$repo/releases/download/v$target/$Name" -OutFile $file -TimeoutSec 300
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Hash) { throw "SHA256 校验失败。 / SHA256 mismatch: $Name" }
    return $file
}

$setupHash = Get-ReleaseDigest $setup
$zipHash = Get-ReleaseDigest $backend
Assert-LocalPath $installer
$needSetup = !(Test-Path -LiteralPath $installer) -or (Get-FileHash -LiteralPath $installer).Hash -ne $setupHash
if (!$upgrade -and !$needSetup) {
    Write-Host '已是最新版。如服务仍显示旧版本，请重启后端。 / Already up to date. Restart the backend if it is still serving an earlier version.'
    return
}
if ($Check) { Write-Host "需要更新后端 $upgrade，下载客户端 $needSetup。未修改文件。 / Backend upgrade: $upgrade. Installer download: $needSetup. No changes made."; return }

# Do not replace code while the standard local or LAN server is listening.
$listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
if ($listeners.Port -contains $Port) {
    throw '请先停止后端。运行时可使用 -Check 检查更新。 / Stop the backend before updating. Use -Check while it is running.'
}
if ($source -and $upgrade) {
    $dirty = git -C $root status --porcelain
    if ($LASTEXITCODE -ne 0 -or $dirty) { throw '请先处理 Git 工作区内的未提交改动。 / A clean Git working tree is required.' }
    git -C $root fetch --no-tags "https://github.com/$repo.git" "refs/tags/v$target"
    if ($LASTEXITCODE -ne 0) { throw '无法获取版本标签。 / Cannot fetch the release tag.' }
    $commit = git -C $root rev-parse --verify 'FETCH_HEAD^{commit}'
    if ($LASTEXITCODE -ne 0) { throw '版本提交无效。 / Invalid release commit.' }
    git -C $root merge-base --is-ancestor HEAD $commit
    if ($LASTEXITCODE -ne 0) { throw '无法快进更新，已保留本地提交。 / Not a fast-forward. Local commits have been preserved.' }
    $pkg = git -C $root show "${commit}:package.json" | Out-String | ConvertFrom-Json
    $paths = git -C $root ls-tree -r --name-only $commit
    if ($LASTEXITCODE -ne 0 -or $pkg.version -ne $target -or ($paths -match '^(data|artifacts)/|\.sqlite|\.db$')) {
        throw '发布文件清单或版本无效。 / Invalid release tree.'
    }
}
$stage = Join-Path $artifacts ('server-update-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($stage) | Out-Null
if ($needSetup) { $download = Receive-ReleaseFile $setup $setupHash }
if (!$source -and $upgrade) {
    $archive = Receive-ReleaseFile $backend $zipHash
    $expanded = Join-Path $stage 'backend'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        $names = @($zip.Entries.FullName)
        foreach ($name in $names) {
            if ($name -match '[:\\]|(^|/)\.{1,2}(/|$)|\.sqlite|\.db$' -or
                $name -notmatch '^((lib|scripts|docs|client|agent-plugin)/.+|[\w .-]+\.(mjs|md|cmd|ps1)|LICENSE|package\.json)$') {
                throw "后端包内有非预期文件。 / Unexpected backend file: $name"
            }
            Assert-LocalPath (Join-Path $root $name)
        }
    } finally { $zip.Dispose() }
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $expanded)
    $pkg = Get-Content -LiteralPath (Join-Path $expanded 'package.json') -Raw | ConvertFrom-Json
    if ($pkg.version -ne $target -or $names -notcontains 'server.mjs' -or $names -notcontains 'lib/client-version.mjs') {
        throw '后端版本不匹配或包不完整。 / Invalid backend version or incomplete package.'
    }
    node --check (Join-Path $expanded 'server.mjs')
    if ($LASTEXITCODE -ne 0) { throw '后端语法检查失败。 / Backend syntax check failed.' }
}

# A different version's installer is never advertised by the running server.
if ($needSetup) {
    [IO.Directory]::CreateDirectory($desktop) | Out-Null
    if (Test-Path -LiteralPath $installer) {
        Copy-Item -LiteralPath $installer -Destination (Join-Path $stage 'previous-installer.exe')
    }
    Copy-Item -LiteralPath $download -Destination $installer
}
if ($upgrade -and $source) {
    git -C $root merge --ff-only $commit
    if ($LASTEXITCODE -ne 0) { throw 'Git 更新失败。 / Git update failed.' }
} elseif ($upgrade) {
    $backup = Join-Path $stage 'previous'
    Write-Host "原后端文件备份位置 / Previous backend files: $backup"
    foreach ($name in $names) {
        $dest = Join-Path $root $name
        if (Test-Path -LiteralPath $dest) {
            $old = Join-Path $backup $name
            [IO.Directory]::CreateDirectory((Split-Path -Parent $old)) | Out-Null
            Copy-Item -LiteralPath $dest -Destination $old
        }
    }
    try {
        foreach ($name in $names) {
            $dest = Join-Path $root $name
            [IO.Directory]::CreateDirectory((Split-Path -Parent $dest)) | Out-Null
            Copy-Item -LiteralPath (Join-Path $expanded $name) -Destination $dest
        }
    } catch {
        foreach ($name in $names) {
            $old = Join-Path $backup $name
            if (Test-Path -LiteralPath $old) { Copy-Item -LiteralPath $old -Destination (Join-Path $root $name) }
        }
        throw
    }
}
Write-Host "已就绪。请按原方式启动本机或局域网服务，再重新打开客户端设置。 / Ready: $target. Start the backend with your usual local or LAN command, then reopen client settings."
