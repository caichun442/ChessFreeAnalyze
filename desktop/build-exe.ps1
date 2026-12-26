# Builds a single self-contained ChessPulse.exe using built-in .NET Framework csc.exe
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $root 'dist'
$zipPath = Join-Path $PSScriptRoot 'app-payload.zip'
$exePath = Join-Path $distDir 'ChessPulse.exe'
$csPath = Join-Path $PSScriptRoot 'ChessPulse.cs'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $csc)) {
  throw "Could not find csc.exe at $csc"
}

New-Item -ItemType Directory -Force -Path $distDir | Out-Null

# Pack web app + Stockfish 19 JS/WASM into compressed embedded zip
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

$files = @(
  'index.html',
  'styles.css',
  'README.md',
  'assets\logo.png',
  'assets\chesspulse.ico',
  'js\analysis.js',
  'js\charts.js',
  'js\importer.js',
  'js\main.js',
  'js\stockfish-pool.js',
  'js\threats.js',
  'engine\stockfish-19-single.js',
  'engine\stockfish-19-single.wasm'
)

Write-Host 'Packing app payload...' -ForegroundColor Cyan
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
foreach ($rel in $files) {
  $full = Join-Path $root $rel
  if (-not (Test-Path $full)) { throw "Missing file: $full" }
  $entryName = $rel -replace '\\', '/'
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
    $zip,
    $full,
    $entryName,
    [System.IO.Compression.CompressionLevel]::Optimal
  ) | Out-Null
}
$zip.Dispose()

$zipMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Host "Payload packed: $zipMB MB" -ForegroundColor Green

$icoPath = Join-Path $root 'assets\chesspulse.ico'
$icoArg = if (Test-Path $icoPath) { "/win32icon:$icoPath" } else { '' }

Write-Host 'Compiling ChessPulse.exe...' -ForegroundColor Cyan
$cscArgs = @(
  '/nologo',
  '/target:winexe',
  '/optimize+',
  '/platform:anycpu',
  "/out:$exePath"
)
if ($icoArg) { $cscArgs += $icoArg }
$cscArgs += @(
  '/reference:System.dll',
  '/reference:System.Drawing.dll',
  '/reference:System.Windows.Forms.dll',
  '/reference:System.IO.Compression.dll',
  '/reference:System.IO.Compression.FileSystem.dll',
  "/resource:$zipPath,ChessPulse.payload.zip",
  $csPath
)
& $csc @cscArgs

if ($LASTEXITCODE -ne 0) {
  throw "Compilation failed with exit code $LASTEXITCODE"
}

Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
$exeInfo = Get-Item $exePath
$exeMB = [math]::Round($exeInfo.Length / 1MB, 2)
Write-Host "Built: $($exeInfo.FullName) ($exeMB MB)" -ForegroundColor Green
