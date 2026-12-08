# Pack the mod into a ModLoader .mod.zip.
# Entry names use forward slashes (standard zip), because Android/JS unzippers
# do not all normalise Windows backslash entries.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'dist\AILN.mod.zip'
if (Test-Path $out) { Remove-Item -LiteralPath $out -Force }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$files = @(
  @{ path = 'boot.json';           entry = 'boot.json' },
  @{ path = 'README.md';           entry = 'README.md' },
  @{ path = 'dist\AILN.js';        entry = 'dist/AILN.js' },
  @{ path = 'dist\earlyload\earlyload.js'; entry = 'dist/earlyload/earlyload.js' },
  @{ path = 'dist\preload\preload.js';     entry = 'dist/preload/preload.js' },
  @{ path = 'twee\ailn-intimacy.twee';    entry = 'twee/ailn-intimacy.twee' }
)

$zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in $files) {
    $full = Join-Path $root $f.path
    if (-not (Test-Path -LiteralPath $full)) { throw "missing file: $full" }
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip, $full, $f.entry, [System.IO.Compression.CompressionLevel]::Optimal)
  }
} finally {
  $zip.Dispose()
}

$size = (Get-Item -LiteralPath $out).Length / 1KB
Write-Host ("packed -> {0} ({1:N1} KB)" -f $out, $size)
