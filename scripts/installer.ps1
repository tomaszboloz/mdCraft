# Sprawdza, czy instalator Windows działa bez pytań: cicho (winget) i pasywnie (aktualizacja z programu).
param([Parameter(Mandatory)][string]$Setup)
$exe = "$env:LOCALAPPDATA\mdCraft\mdcraft.exe"
$setupPath = (Resolve-Path $Setup).Path
foreach ($mode in '/P', '/S') {
  $p = Start-Process $setupPath $mode -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit(60000)) {
    $title = (Get-Process -Id $p.Id).MainWindowTitle
    $p.Kill()
    throw "Instalator $mode czeka na użytkownika: '$title'"
  }
  if ($p.ExitCode -ne 0 -or -not (Test-Path $exe)) { throw "Instalator ${mode}: kod $($p.ExitCode)" }
  "ok   instalator $mode"
  $u = Start-Process "$env:LOCALAPPDATA\mdCraft\uninstall.exe" '/S' -PassThru
  $null = $u.WaitForExit(60000)
  foreach ($i in 1..30) { if (-not (Test-Path $exe)) { break }; Start-Sleep 1 }
  if (Test-Path $exe) { throw 'Odinstalowanie nie usunęło programu' }
  Remove-Item 'HKCU:\Software\Tomasz Bołoz\mdCraft' -Recurse -ErrorAction Ignore
}
