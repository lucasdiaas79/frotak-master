<#
.SYNOPSIS
  Deploy rapido e seguro do FrotaK para as VPS (Servico e Banco).
.DESCRIPTION
  1. Confere working tree limpo (ou exige -AllowDirty? Nao: git archive empacota HEAD).
  2. Roda verificacao local (testes + lint), a menos que -SkipVerify seja passado.
  3. Detecta o que mudou desde o ultimo commit publicado (/opt/frotak/current-commit na VPS):
     - deploy/: sincroniza para /opt/frotak/deploy nas duas VPS e reinicia agente/sentinela.
     - supabase/migrations/: sincroniza para /opt/frotak/supabase/migrations e roda migrate.
     - frotak-central/ ou frotak-tms/: gera tarball LF-only de HEAD e roda deploy-app.sh.
  4. Confirma saude de Master (:3001), TMS (:3002), Agente e Sentinela ao final.
#>
param(
  [switch]$SkipVerify,
  [switch]$AllowDirty,
  [switch]$Full,
  [switch]$WithDeploy,
  [switch]$WithMigrations,
  [switch]$WithApp,
  [string]$Rollback = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot ".env.deploy"

if (-not (Test-Path $EnvFile)) {
  Write-Error "Arquivo .env.deploy nao encontrado na raiz do repo. Copie .env.deploy.example para .env.deploy e preencha VPS_SERVICE_HOST e VPS_DB_HOST."
}

$cfg = @{}
foreach ($line in Get-Content $EnvFile) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
  $parts = $trimmed.Split("=", 2)
  if ($parts.Length -eq 2) {
    $cfg[$parts[0].Trim()] = $parts[1].Trim()
  }
}

$ServiceHost = $cfg["VPS_SERVICE_HOST"]
$DbHost = $cfg["VPS_DB_HOST"]
$SshUser = if ($cfg["VPS_SSH_USER"]) { $cfg["VPS_SSH_USER"] } else { "root" }
$SshPort = if ($cfg["VPS_SSH_PORT"]) { $cfg["VPS_SSH_PORT"] } else { "22" }
$SshKey = $cfg["VPS_SSH_KEY"]

if (-not $ServiceHost -or -not $DbHost) {
  Write-Error "Preencha VPS_SERVICE_HOST e VPS_DB_HOST em .env.deploy."
}

$SshOpts = @("-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-p", $SshPort)
$ScpOpts = @("-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-P", $SshPort)
if ($SshKey) {
  $SshOpts += @("-i", $SshKey)
  $ScpOpts += @("-i", $SshKey)
}

function Invoke-Ssh([string]$TargetHost, [string]$Command) {
  & ssh @SshOpts "$SshUser@$TargetHost" $Command
  if ($LASTEXITCODE -ne 0) { throw "SSH falhou em $TargetHost`: $Command" }
}

function Invoke-Scp([string]$LocalPath, [string]$TargetHost, [string]$RemotePath) {
  & scp @ScpOpts $LocalPath "$SshUser@${TargetHost}:$RemotePath"
  if ($LASTEXITCODE -ne 0) { throw "SCP falhou para $TargetHost`:$RemotePath" }
}

if ($Rollback) {
  Write-Host "==> Rollback na VPS de Servico para release $Rollback"
  Invoke-Ssh $ServiceHost "ln -sfn /opt/frotak/releases/$Rollback /opt/frotak/current && systemctl restart frotak-app@master frotak-app@tms && { systemctl restart frotak-app@motorista || true; } && curl -sf -o /dev/null http://127.0.0.1:3001/login && curl -sf -o /dev/null http://127.0.0.1:3002/__frotak/health && echo 'Rollback concluido.'"
  exit 0
}

Set-Location $RepoRoot

$dirty = & git status --porcelain
if ($dirty -and -not $AllowDirty) {
  Write-Error "Existem alteracoes nao commitadas:`n$($dirty -join "`n")`nFaca commit antes do deploy (ou use -AllowDirty se for arquivo local nao relacionado)."
}

if (-not $SkipVerify) {
  Write-Host "==> Rodando verificacao local (testes + lint)..."
  & node (Join-Path $RepoRoot "scripts\verify-all.mjs")
  if ($LASTEXITCODE -ne 0) { throw "Verificacao local falhou. Deploy abortado." }
}

$HeadSha = (& git rev-parse --short HEAD).Trim()
$HeadFull = (& git rev-parse HEAD).Trim()
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$ReleaseName = "$Stamp-$HeadSha"

$LastDeployedRaw = & ssh @SshOpts "$SshUser@$ServiceHost" "cat /opt/frotak/current-commit 2>/dev/null || true"
$LastDeployed = if ($LastDeployedRaw) { ([string]$LastDeployedRaw).Trim() } else { "" }

$SyncDeploy = $Full -or $WithDeploy
$RunMigrations = $Full -or $WithMigrations
$DeployApp = $Full -or $WithApp

if (-not $SyncDeploy -and -not $RunMigrations -and -not $DeployApp) {
  if (-not $LastDeployed) {
    $SyncDeploy = $true
    $RunMigrations = $true
    $DeployApp = $true
  } else {
    $changedFiles = & git diff --name-only "$LastDeployed..HEAD"
    if ($LASTEXITCODE -ne 0) {
      $SyncDeploy = $true
      $RunMigrations = $true
      $DeployApp = $true
    } else {
      if ($changedFiles | Where-Object { $_ -like "deploy/*" }) { $SyncDeploy = $true }
      if ($changedFiles | Where-Object { $_ -like "supabase/migrations/*" }) { $RunMigrations = $true }
      if ($changedFiles | Where-Object { $_ -like "frotak-central/*" -or $_ -like "frotak-tms/*" -or $_ -like "frotak-motorista/*" }) { $DeployApp = $true }
      if (-not $SyncDeploy -and -not $RunMigrations -and -not $DeployApp) {
        Write-Host "Nenhuma alteracao desde $LastDeployed. Use -Full para forcar redeploy."
        exit 0
      }
    }
  }
}

Write-Host "==> Deploy $ReleaseName | deploy/: $SyncDeploy | migrations: $RunMigrations | apps: $DeployApp"

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) "frotak-deploy-$ReleaseName"
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  if ($SyncDeploy) {
    $deployTgz = Join-Path $TempDir "deploy.tgz"
    & git -c core.autocrlf=false archive --format=tar.gz HEAD deploy -o $deployTgz
    if ($LASTEXITCODE -ne 0) { throw "Falha ao empacotar deploy/" }

    Write-Host "==> Sincronizando deploy/ nas duas VPS..."
    Invoke-Scp $deployTgz $DbHost "/tmp/frotak-deploy.tgz"
    Invoke-Ssh $DbHost "tar -xzf /tmp/frotak-deploy.tgz -C /opt/frotak && rm -f /tmp/frotak-deploy.tgz && find /opt/frotak/deploy -type f \( -name '*.sh' -o -name '*.py' \) -exec chmod 0755 {} + && systemctl restart frotak-agent frotak-sentinel"

    Invoke-Scp $deployTgz $ServiceHost "/tmp/frotak-deploy.tgz"
    Invoke-Ssh $ServiceHost "tar -xzf /tmp/frotak-deploy.tgz -C /opt/frotak && rm -f /tmp/frotak-deploy.tgz && find /opt/frotak/deploy -type f \( -name '*.sh' -o -name '*.py' \) -exec chmod 0755 {} + && systemctl restart frotak-sentinel"
  }

  if ($RunMigrations) {
    $migTgz = Join-Path $TempDir "migrations.tgz"
    & git -c core.autocrlf=false archive --format=tar.gz HEAD supabase/migrations -o $migTgz
    if ($LASTEXITCODE -ne 0) { throw "Falha ao empacotar supabase/migrations/" }

    Write-Host "==> Aplicando migrations na VPS DB (modelo, Central e clientes)..."
    Invoke-Scp $migTgz $DbHost "/tmp/frotak-migrations.tgz"
    Invoke-Ssh $DbHost "tar -xzf /tmp/frotak-migrations.tgz -C /opt/frotak && rm -f /tmp/frotak-migrations.tgz && python3 /opt/frotak/deploy/db/agent/frotak_agent.py migrate"
  }

  if ($DeployApp) {
    $appTgz = Join-Path $TempDir "app.tgz"
    & git -c core.autocrlf=false archive --format=tar.gz HEAD -o $appTgz
    if ($LASTEXITCODE -ne 0) { throw "Falha ao empacotar codigo da aplicacao." }

    Write-Host "==> Enviando e publicando Master + TMS + App Motorista na VPS de Servico..."
    Invoke-Scp $appTgz $ServiceHost "/tmp/frotak-$ReleaseName.tgz"
    Invoke-Ssh $ServiceHost "/opt/frotak/deploy/service/deploy-app.sh /tmp/frotak-$ReleaseName.tgz $ReleaseName && rm -f /tmp/frotak-$ReleaseName.tgz && printf '%s\n' '$HeadFull' > /opt/frotak/current-commit"
  } else {
    Invoke-Ssh $ServiceHost "printf '%s\n' '$HeadFull' > /opt/frotak/current-commit"
  }

  Write-Host "==> Checagem pos-deploy..."
  Invoke-Ssh $DbHost "systemctl is-active frotak-agent frotak-sentinel"
  Invoke-Ssh $ServiceHost "systemctl is-active frotak-app@master frotak-app@tms frotak-app@motorista frotak-sentinel && readlink -f /opt/frotak/current"
  Write-Host "`nDeploy $ReleaseName concluido com sucesso!"
} finally {
  Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
