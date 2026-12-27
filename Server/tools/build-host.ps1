# PowerShell 7.4+, .NET Framework 4.8 compiler. Build on Windows x64.
param([string]$Modules = (Join-Path $PSScriptRoot '..\node_modules'))
$ErrorActionPreference='Stop'
$root = (Resolve-Path "$PSScriptRoot\..").Path
$out = Join-Path $root '..\Logs\host'
$stage = Join-Path $out ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
# Explicit allowlist. Never include host state, tools, private keys or logs.
$files = git -C $root ls-files -- public src package.json
if ($LASTEXITCODE -or !$files) { throw 'Cannot enumerate tracked server files.' }
foreach ($name in $files) {
    if ($name -in 'src/start.js','src/operators.js') { continue }
    if ($name -notmatch '^(src/[\w-]+\.js|public/(previews/)?[\w.-]+|package\.json)$') { throw $name }
    $target = Join-Path $stage $name
    [IO.Directory]::CreateDirectory((Split-Path $target)) | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $name) -Destination $target
}
$lock = Get-Content "$root/package-lock.json" -Raw | ConvertFrom-Json -AsHashtable
foreach ($path in $lock.packages.Keys) {
    $package = $lock.packages[$path]
    if (!$path -or $package.dev) { continue }
    # Nested production dependencies are copied with their parent.
    if ($path -match '^node_modules/[a-z0-9_-]+/node_modules/') { continue }
    if ($path -notmatch '^node_modules/[a-z0-9_-]+$') { throw $path }
    $dir = Join-Path $Modules (Split-Path $path -Leaf)
    if ((Get-Content "$dir/package.json" -Raw | ConvertFrom-Json).version -ne $package.version) { throw $path }
    [IO.Directory]::CreateDirectory("$stage/node_modules") | Out-Null
    Copy-Item -Recurse -LiteralPath $dir -Destination "$stage/$path"
}
$zip = "$stage.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$zip)
$version = (Get-FileHash $zip).Hash.Substring(0,16)
(Get-Content "$PSScriptRoot/Host.cs" -Raw).Replace('__VERSION__',$version) | Set-Content "$stage.cs" -Encoding utf8BOM
$exe = Join-Path $out 'HyunjaHost.exe'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 /target:exe /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/resource:$zip,game.zip" "/out:$exe" "$stage.cs"
if ($LASTEXITCODE) { throw 'Host compilation failed.' }
Get-FileHash $exe
