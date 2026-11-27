# 試験を動かして結果を表示する。全部通ったときだけ終了コード 0。
# 使い方（PowerShell）： powershell -ExecutionPolicy Bypass -File tests\run.ps1
# 一部だけ： powershell -ExecutionPolicy Bypass -File tests\run.ps1 -Only "JPEG"
param(
  [string]$Only = '',
  [int]$Port = 8765,
  [int]$TimeoutSec = 900
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # Python の表示を化けさせない
$repo = Split-Path -Parent $PSScriptRoot
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$outDir = Join-Path $PSScriptRoot 'out'
$profileDir = Join-Path $env:TEMP 'fcphoto-test-profile'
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
# 前回の成果物が残っていると古いもので確かめてしまうので、先に消す
Get-ChildItem $outDir -File | Remove-Item -Force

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

  # 4. Edge を画面なしで開く（本当の時計で動かす）。試験の進み具合は Edge の調べる窓口（DevTools）から読む
  Stop-TestEdge
  if (Test-Path $profileDir) { Remove-Item -Recurse -Force $profileDir }
  $url = "http://localhost:$Port/tests/test.html"
  if ($Only) { $url += '?only=' + [uri]::EscapeDataString($Only) }
  $edgeArgs = @(
    '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    "--user-data-dir=`"$profileDir`"",
    '--remote-debugging-port=0', '--remote-allow-origins=*',
    $url
  )
  $t0 = Get-Date
  $p = Start-Process -FilePath $edge -ArgumentList $edgeArgs -PassThru -NoNewWindow `
    -RedirectStandardOutput (Join-Path $outDir 'edge-stdout.txt') -RedirectStandardError $errFile

  # 窓口の番号は設定フォルダの DevToolsActivePort に書かれる
  $portFile = Join-Path $profileDir 'DevToolsActivePort'
  $devPort = $null
  for ($i = 0; $i -lt 100 -and -not $devPort; $i++) {
    if (Test-Path $portFile) {
      try { $devPort = ([IO.File]::ReadAllLines($portFile))[0] } catch { }
    }
    if (-not $devPort) { Start-Sleep -Milliseconds 200 }
  }
  if (-not $devPort) { Write-Host 'Edge が起動しませんでした'; exit 1 }
  $wsUrl = $null
  for ($i = 0; $i -lt 50 -and -not $wsUrl; $i++) {
    try {
      $list = Invoke-RestMethod -Uri "http://127.0.0.1:$devPort/json/list" -TimeoutSec 2
      $pg = @($list | Where-Object { $_.type -eq 'page' -and $_.url -like '*tests/test.html*' })
      if ($pg.Count -gt 0) { $wsUrl = $pg[0].webSocketDebuggerUrl }
    } catch { }
    if (-not $wsUrl) { Start-Sleep -Milliseconds 200 }
  }
  if (-not $wsUrl) { Write-Host '試験のページが見つかりません'; exit 1 }

  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(10)
  $ws.ConnectAsync([uri]$wsUrl, [Threading.CancellationToken]::None).Wait()
  $script:cdpId = 0
  function Invoke-PageEval([string]$expr) {
    $script:cdpId++
    $msg = @{ id = $script:cdpId; method = 'Runtime.evaluate'; params = @{ expression = $expr; returnByValue = $true } } |
      ConvertTo-Json -Depth 5 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($msg)
    $ws.SendAsync((New-Object 'System.ArraySegment[byte]' -ArgumentList @(, $bytes)), 'Text', $true,
      [Threading.CancellationToken]::None).Wait()
    $buf = New-Object byte[] 65536
    while ($true) {
      $ms = New-Object IO.MemoryStream
      do {
        $seg = New-Object 'System.ArraySegment[byte]' -ArgumentList @(, $buf)
        $r = $ws.ReceiveAsync($seg, [Threading.CancellationToken]::None).Result
        $ms.Write($buf, 0, $r.Count)
      } while (-not $r.EndOfMessage)
      $obj = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
      if ($obj.id -eq $script:cdpId) { return $obj.result.result.value }
    }
  }

  # 試験が終わるまで1秒ごとに見る
  $done = $false
  $lastCount = -1
  while (-not $done) {
    if (((Get-Date) - $t0).TotalSeconds -gt $TimeoutSec) { break }
    if ($p.HasExited) { break }
    Start-Sleep -Seconds 1
    $st = Invoke-PageEval "(() => { const e = document.getElementById('result'); return e ? (e.dataset.done === '1' ? 'done' : String((e.textContent.match(/^(ok|NG) /gm) || []).length)) : '0'; })()"
    if ($st -eq 'done') { $done = $true }
    elseif ($st -ne $lastCount) { Write-Host "  …$st 個 終わった（$([math]::Round(((Get-Date) - $t0).TotalSeconds)) 秒）"; $lastCount = $st }
  }
  $sec = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)

  # 5. 結果を取り出して表示
  $text = ''
  $artifactsText = ''
  if (-not $p.HasExited) {
    $text = Invoke-PageEval "document.getElementById('result').textContent"
    $alen = [int](Invoke-PageEval "document.getElementById('artifacts').textContent.length")
    $sb = New-Object System.Text.StringBuilder
    for ($o = 0; $o -lt $alen; $o += 500000) {
      [void]$sb.Append((Invoke-PageEval "document.getElementById('artifacts').textContent.substr($o, 500000)"))
    }
    $artifactsText = $sb.ToString()
  }
  try { $ws.Dispose() } catch { }
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
  Stop-TestEdge
  Write-Host $text
  Write-Host "（試験の実行時間 $sec 秒）"
  if (-not $done) { Write-Host "試験が最後まで終わりませんでした（待ち時間 $TimeoutSec 秒）"; exit 1 }

  $sm = [regex]::Match($text, 'PASS (\d+) / FAIL (\d+)')
  if (-not $sm.Success) { Write-Host '集計の行が見つかりません'; exit 1 }
  $failCount = [int]$sm.Groups[2].Value
  $passCount = [int]$sm.Groups[1].Value

  # 6. ページが作ったファイル（保存した JPEG など）を取り出し、Python でも確かめる
  $pyFail = 0
  if ($artifactsText.Trim()) {
    foreach ($line in ($artifactsText.Trim() -split "`n")) {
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
  Stop-TestEdge
  if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force }
}
exit $exitCode