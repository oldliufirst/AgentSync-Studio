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

$deployment = Join-Path $root 'data/deployment'
$origin = "http://127.0.0.1:$Port"
function Get-RunningBackend {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners.Port -notcontains $Port) { return }
    $refuse = "无法确认端口 $Port 属于当前目录的后端，请手动停服后重试。 / Cannot verify this server on port $Port. Stop it manually before updating."
    if (!$IsWindows) { throw $refuse }
    $tcp = @(Get-NetTCPConnection -LocalPort $Port -State Listen)
    $owners = @($tcp.OwningProcess | Sort-Object -Unique)
    if ($owners.Count -ne 1 -or $tcp.LocalAddress -notcontains '127.0.0.1') { throw $refuse }
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])"
    if ($info.Name -ne 'node.exe' -or !$info.ExecutablePath) { throw $refuse }
    $process = Get-Process -Id $info.ProcessId
    $recordPath = Join-Path $deployment "server-$Port.json"
    Assert-LocalPath $recordPath
    $record = $null
    if (Test-Path -LiteralPath $recordPath) {
        $saved = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
        if ($saved.pid -eq $process.Id -and $saved.token -match '^[0-9a-f]{32}$' -and
            (Get-Item -LiteralPath $recordPath).LastWriteTime -ge $process.StartTime) { $record = $saved }
    }
    # Accept only the two documented Node entry points. Relative paths need a matching startup record.
    if ($info.CommandLine -notmatch '^(?:"[^"]+"|\S+)\s+(?:"([^"]+)"|(\S+))(?:\s+"?([\d.]+)"?)?\s*$') { throw $refuse }
    $entry = $Matches[1] ?? $Matches[2]
    $ip = $Matches[3]
    if (!$record -and ![IO.Path]::IsPathFullyQualified($entry)) { throw $refuse }
    $entry = [IO.Path]::GetFullPath($entry,$root)
    $team = $entry -eq (Join-Path $root 'scripts\serve-team.mjs')
    if ($team) {
        $lan = @($tcp.LocalAddress | Where-Object { $_ -ne '127.0.0.1' })
        if ($Port -ne 4310 -or $lan.Count -ne 1 -or ($ip -and $ip -ne $lan[0])) { throw $refuse }
        $ip = $lan[0]
    } elseif ($entry -ne (Join-Path $root 'server.mjs') -or $ip -or $tcp.Count -ne 1) { throw $refuse }
    $health = Invoke-RestMethod -Uri "$origin/api/health" -NoProxy -DisableKeepAlive -MaximumRedirection 0 -TimeoutSec 5
    if (!$health.ok -or $health.service -ne 'AgentSync Studio' -or $health.version -notmatch '^\d+\.\d+\.\d+$') { throw $refuse }
    return [pscustomobject]@{ Process=$process; Node=$info.ExecutablePath; Entry=$entry; IP=$ip; Record=$record; Version=$health.version }
}

function Restart-Backend($Previous) {
    $live = Get-RunningBackend
    if (!$live -or $Previous.Process.HasExited -or $live.Process.Id -ne $Previous.Process.Id) {
        throw '服务进程已变化，请重新检查。 / Server changed during update. Check again.'
    }
    $pidFile = Join-Path $deployment 'backend.pid'
    $request = Join-Path $deployment "restart-$Port.txt"
    Assert-LocalPath $pidFile
    Assert-LocalPath $request
    [IO.Directory]::CreateDirectory($deployment) | Out-Null
    $log = Join-Path $deployment ("backend-$Port-" + [guid]::NewGuid().ToString('N'))
    $arguments = '"' + $live.Entry + '"'
    if ($live.IP) { $arguments += ' ' + $live.IP }
    Write-Host "正在重启服务端 / Restarting server on port $Port"
    if ($live.Record) {
        Set-Content -LiteralPath $request -Value $live.Record.token -Encoding ascii
    } else {
        # Legacy servers have no graceful restart signal. Do not interrupt an active connection.
        $busy = Get-NetTCPConnection -OwningProcess $live.Process.Id -LocalPort $Port -State Established -ErrorAction SilentlyContinue
        if ($busy) { throw '旧版服务仍有连接，请空闲时重试。 / Legacy server busy. Retry when idle.' }
        Stop-Process -InputObject $live.Process -ErrorAction Stop
    }
    if (!$live.Process.WaitForExit(30000)) { throw '服务未在 30 秒内退出。 / Timed out waiting for server shutdown.' }
    $oldEnv = @{}
    try {
        $settings = @{PORT="$Port";HOST='127.0.0.1'}
        if ($live.Record) {
            $settings.AGENTSYNC_LANG = $live.Record.language
            $settings.AGENTSYNC_NODE_AUTO_REPORT = $live.Record.autoReport
        }
        foreach ($key in $settings.Keys) {
            $oldEnv[$key] = [Environment]::GetEnvironmentVariable($key)
            [Environment]::SetEnvironmentVariable($key,$settings[$key])
        }
        $started = Start-Process -FilePath $live.Node -WorkingDirectory $root -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput "$log.stdout.log" -RedirectStandardError "$log.stderr.log"
    } finally {
        foreach ($key in $oldEnv.Keys) { [Environment]::SetEnvironmentVariable($key,$oldEnv[$key]) }
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        Start-Sleep -Milliseconds 300
        if ($started.HasExited) { break }
        try {
            $health = Invoke-RestMethod -Uri "$origin/api/health" -NoProxy -DisableKeepAlive -MaximumRedirection 0 -TimeoutSec 2
            $desktopInfo = Invoke-RestMethod -Uri "$origin/api/client/desktop-release" -NoProxy -DisableKeepAlive -MaximumRedirection 0 -TimeoutSec 3
        } catch { continue }
        if ($health.ok -and $health.version -eq $target -and $desktopInfo.version -eq $target -and $desktopInfo.sha256 -eq $setupHash) {
            $active = Get-RunningBackend
            if ($active.Process.Id -ne $started.Id -or $active.IP -ne $live.IP) { break }
            Set-Content -LiteralPath $pidFile -Value $started.Id -Encoding ascii
            Write-Host "服务和客户端更新已验证 / Backend and desktop release verified: $target (PID $($started.Id))"
            return
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "启动或更新验证失败，请查看日志。 / Startup or verification failed. See $log.stderr.log"
}

$setupHash = Get-ReleaseDigest $setup
$zipHash = Get-ReleaseDigest $backend
Assert-LocalPath $installer
$needSetup = !(Test-Path -LiteralPath $installer) -or (Get-FileHash -LiteralPath $installer).Hash -ne $setupHash
$running = Get-RunningBackend
if ($running) {
    Write-Host "运行版本 / Running: $($running.Version) (PID $($running.Process.Id))"
    if ([version]$running.Version -gt [version]$target) { throw '运行版本更高，拒绝降级。 / Refusing to downgrade the running server.' }
}
$restart = $running -and ($upgrade -or $running.Version -ne $target -or $needSetup)
if ($Check) {
    Write-Host "需更新后端 / Backend upgrade: $upgrade. 需下载安装包 / Download installer: $needSetup. 需重启 / Restart: $restart."
    return
}
if (!$upgrade -and !$needSetup) {
    if ($restart) { Restart-Backend $running }
    else { Write-Host '已是最新版。 / Already up to date.' }
    return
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
if ($restart) { Restart-Backend $running }
else { Write-Host "已更新，服务原先未运行，请按原方式启动。 / Updated to $target. Server was stopped. Start it in the usual mode." }
