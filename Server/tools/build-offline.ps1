# 공식 node-v24.24.0-win-x64.zip을 풀고 해당 폴더 경로를 지정한다.
param([Parameter(Mandatory)][string]$NodeDir)
$ErrorActionPreference = 'Stop'
$runtime = (Resolve-Path $NodeDir).Path
$server = Split-Path $PSScriptRoot
$output = Join-Path (Split-Path $server) 'Builds'
$stage = Join-Path $output ("offline-" + [guid]::NewGuid())
$game = Join-Path $stage 'Game'
New-Item -ItemType Directory $game, "$stage/Runtime" | Out-Null
Copy-Item "$runtime/node.exe", "$runtime/LICENSE" "$stage/Runtime"
Copy-Item "$server/src", "$server/public", "$server/package.json", "$server/package-lock.json" $game -Recurse
Copy-Item "$server/offline.js" $game
Push-Location $game
try {
    & "$runtime/npm.cmd" ci --omit=dev --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE) { throw '실행 패키지 설치 실패' }
} finally { Pop-Location }

$launcher = @'
@echo off
setlocal
pushd "%~dp0Game" || exit /b 1
"..\Runtime\node.exe" offline.js
if errorlevel 1 pause
popd
'@
$guide = @'
현자는 말했다 | Windows x64 오프라인 시연

압축을 모두 푼 뒤 게임실행.bat을 더블클릭하세요.
인터넷과 추가 설치가 필요 없습니다. Edge 또는 Chrome을 권장합니다.
검은 서버 창은 열어 두세요. 브라우저가 열리지 않으면 검은 창 첫 줄의 주소를 입력하세요.
주소는 실행할 때마다 달라집니다.

직접 참가하기
1. 공용 화면 QR 아래의 링크를 같은 PC에서 클릭하세요. 휴대폰 접속은 지원하지 않습니다.
2. 새 탭에서 닉네임을 입력하고 문파를 선택하세요.
3. 공용 화면에서 봇으로 150명 채우기 → 게임 시작을 누르세요.
4. 참가 탭에서 카드와 출발 구역을 고르고 전투 중 공격, 수비, 회피와 필살기를 사용하세요.

관전하기
참가 없이 공용 화면에서 봇으로 150명 채우기 → 게임 시작을 누르세요.

다시 하기와 종료
결과 화면에서 참가 탭과 공용 화면 각각 로비로 돌아가기를 누르세요.
종료할 때는 브라우저 탭과 검은 서버 창을 닫으세요.



자료 출처
Node.js 및 포함 라이브러리 고지는 Runtime/LICENSE와 Game/node_modules 각 폴더에 있습니다.
글꼴 고지는 Game/public/HyeanGungseo-OFL.txt에 있습니다.
배경음악은 BiteMe Games의 Lotus Pond, Rafael Krux의 Epic Boss Battle을 편집했습니다.
효과음은 Warsong RPG Foley, VSCO 2 CE, Q.K.의 징 녹음을 사용했습니다. (음원 CC0 1.0)
'@
[IO.File]::WriteAllText("$stage/게임실행.bat", ($launcher -replace '\r?\n', "`r`n") + "`r`n", [Text.Encoding]::ASCII)
[IO.File]::WriteAllText("$stage/실행방법.txt", ($guide -replace '\r?\n', "`r`n"), [Text.Encoding]::UTF8)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $output 'Hyunja_Offline_Windows_x64.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, 'Optimal', $false, [Text.Encoding]::UTF8)
Get-FileHash $zip
