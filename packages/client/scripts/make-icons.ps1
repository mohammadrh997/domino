# Redraws the app icons: node writes the SVGs, headless Edge turns them into PNGs.
# Run from anywhere:  powershell -File packages/client/scripts/make-icons.ps1
$ErrorActionPreference = 'Stop'
$client = Split-Path $PSScriptRoot -Parent
$dir = Join-Path $client 'public\icons'
node (Join-Path $PSScriptRoot 'icon.mjs')

$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$profileDir = Join-Path $env:TEMP 'domino-edge-icons'
$wrap = Join-Path $dir '_wrap.html'

$jobs = @(
  @{ src = 'icon.svg';          size = 192; out = 'icon-192.png' },
  @{ src = 'icon.svg';          size = 512; out = 'icon-512.png' },
  @{ src = 'icon-maskable.svg'; size = 512; out = 'icon-maskable-512.png' },
  @{ src = 'icon-full.svg';     size = 180; out = 'apple-touch-icon.png' }
)
foreach ($j in $jobs) {
  $html = "<html><body style=`"margin:0;background:transparent`"><img src=`"$($j.src)`" style=`"width:$($j.size)px;height:$($j.size)px;display:block`"></body></html>"
  Set-Content -Encoding utf8 $wrap $html
  $out = Join-Path $dir $j.out
  Start-Process $edge -Wait -ArgumentList '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--default-background-color=00000000', "--window-size=$($j.size),$($j.size)",
    "--user-data-dir=$profileDir", "--screenshot=$out", "file:///$($wrap -replace '\\','/')"
  Write-Output "$($j.out): $((Get-Item $out).Length) bytes"
}
Remove-Item $wrap
# Only icon.svg is served (as the favicon); the other two were just for the PNGs.
Remove-Item (Join-Path $dir 'icon-full.svg'), (Join-Path $dir 'icon-maskable.svg')
