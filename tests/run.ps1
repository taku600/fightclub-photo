# 試験を動かして結果を表示する。全部通ったときだけ終了コード 0。
# 使い方（PowerShell）： powershell -ExecutionPolicy Bypass -File tests\run.ps1
# 一部だけ： powershell -ExecutionPolicy Bypass -File tests\run.ps1 -Only "JPEG"
param(
  [string]$Only = '',
  [int]$Port = 8765,
  [int]$TimeoutSec = 900
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$outDir = Join-Path $PSScriptRoot 'out'
$profileDir = Join-Path $env:TEMP 'fcphoto-test-profile'
$dumpFile = Join-Path $outDir 'dump.html'
$errFile = Join-Path $outDir 'edge-stderr.txt'

# 試験用に開いた Edge（専用の設定フォルダを使うもの）が残っていたら止める
function Stop-TestEdge {
  for ($i = 0; $i -lt 20; $i++) {
    $left = @(Get-CimInstance Win32_Process -Filter "name='msedge.exe'" |
      Where-Object { $_.CommandLine -like '*fcphoto-test-profile*' })
    if ($left.Count -eq 0) { return }
    foreach ($x in $left) { try { Stop-Process -Id $x.ProcessId -Force -ErrorAction Stop } catch { } }
    Start-Sleep -Milliseconds 300
  }
}

if (-not (Test-Path $edge)) { Write-Host "Edge が見つかりません: $edge"; exit 2 }
New-Item -ItemType Directory -Force $outDir | Out-Null

# 1. 試験用の画像を作る（無いものだけ）
$maker = Join-Path $PSScriptRoot 'make_fixtures.py'
if (Test-Path $maker) {
  & python -I $maker
  if ($LASTEXITCODE -ne 0) { Write-Host '試験用の画像を作れませんでした'; exit 2 }
}

# 2. ポートが空いているか
$busy = $false
try {
  $client = New-Object System.Net.Sockets.TcpClient
  $client.Connect('127.0.0.1', $Port)
  $busy = $true
  $client.Close()
} catch { }
if ($busy) { Write-Host "ポート $Port が使われています。ほかのサーバーを止めてください"; exit 2 }

$server = $null
$exitCode = 1
try {
  # 3. ページを配るサーバーを裏で起動
  $server = Start-Process -FilePath 'python' -ArgumentList @('-I', '-m', 'http.server', "$Port", '--bind', '127.0.0.1', '--directory', "`"$repo`"") -PassThru -WindowStyle Hidden
  $ready = $false
  for ($i = 0; $i -lt 50; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/tests/test.html" -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch { Start-Sleep -Milliseconds 200 }
  }
  if (-not $ready) { Write-Host 'サーバーが起動しませんでした'; exit 2 }

  # 4. Edge を画面なしで開き、試験が終わったあとのページの中身を受け取る
  Stop-TestEdge
  if (Test-Path $profileDir) { Remove-Item -Recurse -Force $profileDir }
  if (Test-Path $dumpFile) { Remove-Item -Force $dumpFile }
  $url = "http://localhost:$Port/tests/test.html"
  if ($Only) { $url += '?only=' + [uri]::EscapeDataString($Only) }
  $edgeArgs = @(
    '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    "--user-data-dir=`"$profileDir`"",
    '--virtual-time-budget=3600000',
    '--dump-dom', $url
  )
  $t0 = Get-Date
  $p = Start-Process -FilePath $edge -ArgumentList $edgeArgs -PassThru -NoNewWindow `
    -RedirectStandardOutput $dumpFile -RedirectStandardError $errFile
  if (-not $p.WaitForExit($TimeoutSec * 1000)) {
    Stop-Process -Id $p.Id -Force
    Write-Host "時間切れ（$TimeoutSec 秒）"
    exit 1
  }
  $p.WaitForExit()
  Stop-TestEdge
  $sec = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)

  # 5. 結果を取り出して表示（ファイルが閉じられるまで少し待つ）
  $html = $null
  for ($i = 0; $i -lt 50 -and $null -eq $html; $i++) {
    try { $html = [System.IO.File]::ReadAllText($dumpFile, [System.Text.Encoding]::UTF8) }
    catch { Start-Sleep -Milliseconds 200 }
  }
  if ($null -eq $html) { Write-Host '結果のファイルを読めませんでした'; exit 1 }
  $m = [regex]::Match($html, '<pre id="result"([^>]*)>([\s\S]*?)</pre>')
  if (-not $m.Success) { Write-Host '結果が見つかりません（ページが開けなかった可能性）'; exit 1 }
  $done = $m.Groups[1].Value -match 'data-done="1"'
  $text = [System.Net.WebUtility]::HtmlDecode($m.Groups[2].Value)
  Write-Host $text
  Write-Host "（Edge の実行時間 $sec 秒）"
  if (-not $done) { Write-Host '試験が最後まで終わりませんでした'; exit 1 }

  $sm = [regex]::Match($text, 'PASS (\d+) / FAIL (\d+)')
  if (-not $sm.Success) { Write-Host '集計の行が見つかりません'; exit 1 }
  $failCount = [int]$sm.Groups[2].Value
  $passCount = [int]$sm.Groups[1].Value

  # 6. ページが作ったファイル（保存した JPEG など）を取り出し、Python でも確かめる
  $am = [regex]::Match($html, '<pre id="artifacts"[^>]*>([\s\S]*?)</pre>')
  $pyFail = 0
  if ($am.Success -and $am.Groups[1].Value.Trim()) {
    foreach ($line in ($am.Groups[1].Value.Trim() -split "`n")) {
      $parts = $line.Trim() -split ' ', 2
      if ($parts.Count -ne 2) { continue }
      $name = [System.IO.Path]::GetFileName($parts[0])
      [System.IO.File]::WriteAllBytes((Join-Path $outDir $name), [Convert]::FromBase64String($parts[1]))
    }
    $checker = Join-Path $PSScriptRoot 'check_outputs.py'
    if (Test-Path $checker) {
      & python -I $checker $outDir
      if ($LASTEXITCODE -ne 0) { $pyFail = 1 }
    }
  }

  if ($failCount -eq 0 -and $passCount -gt 0 -and $pyFail -eq 0) {
    Write-Host '結果: 全部通りました'
    $exitCode = 0
  } else {
    Write-Host '結果: 通らない試験があります'
    $exitCode = 1
  }
} finally {
  if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force }
}
exit $exitCode
