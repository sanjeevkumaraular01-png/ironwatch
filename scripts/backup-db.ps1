<#
.SYNOPSIS
  Backs up the Webyne IronWatch PostgreSQL database when running without Docker (Windows).

.DESCRIPTION
  Reads DATABASE_URL from apps\backend\.env, writes a pg_restore-compatible dump to
  .\backups\nexusbmc-<timestamp>.dump and deletes dumps older than -KeepDays.
  Needs pg_dump.exe (installed with PostgreSQL; found automatically under Program Files).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1

.EXAMPLE
  # Restore into an empty database:
  pg_restore --no-owner -d "postgresql://user:pass@localhost:5433/nexusbmc" backups\nexusbmc-20260924-020000.dump
#>
param(
  [string]$BackupDir = (Join-Path $PSScriptRoot '..\backups'),
  [int]$KeepDays = 14
)

$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..')
$envFile = Join-Path $repo 'apps\backend\.env'
if (-not (Test-Path $envFile)) { throw "Missing $envFile" }

$line = Get-Content $envFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if (-not $line) { throw 'DATABASE_URL not found in apps\backend\.env' }
$url = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")

$m = [regex]::Match($url, '^postgres(?:ql)?://(?<user>[^:]+):(?<pass>[^@]*)@(?<host>[^:/]+)(?::(?<port>\d+))?/(?<db>[^?]+)')
if (-not $m.Success) { throw 'DATABASE_URL is not a postgresql:// URL' }

$pgDump = (Get-Command pg_dump.exe -ErrorAction SilentlyContinue).Source
if (-not $pgDump) {
  $pgDump = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $pgDump) { throw 'pg_dump.exe not found. Install PostgreSQL client tools.' }

New-Item -ItemType Directory -Force $BackupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = Join-Path $BackupDir "nexusbmc-$stamp.dump"
$tmp = "$out.partial"

$env:PGPASSWORD = [uri]::UnescapeDataString($m.Groups['pass'].Value)
try {
  $port = if ($m.Groups['port'].Success) { $m.Groups['port'].Value } else { '5432' }
  & $pgDump -h $m.Groups['host'].Value -p $port -U ([uri]::UnescapeDataString($m.Groups['user'].Value)) `
    -d $m.Groups['db'].Value -Fc -Z 6 -f $tmp
  if ($LASTEXITCODE -ne 0) { throw "pg_dump exited with $LASTEXITCODE" }
  Move-Item $tmp $out -Force
  '{0} wrote {1} ({2:N0} KB)' -f (Get-Date -Format s), $out, ((Get-Item $out).Length / 1KB)
}
catch {
  Remove-Item $tmp -ErrorAction SilentlyContinue
  throw
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Get-ChildItem $BackupDir -Filter 'nexusbmc-*.dump' |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } |
  ForEach-Object { Remove-Item $_.FullName; "pruned $($_.Name)" }
