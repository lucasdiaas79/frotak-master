# Funcoes compartilhadas do ambiente local de teste.
# Tudo aqui roda contra o Supabase LOCAL (Docker). Nada fala com a producao.

$ErrorActionPreference = "Stop"

$script:FrotakRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:FrotakClient = Join-Path $script:FrotakRoot "central-dias-main"
$script:ProductionRef = "ujssyufhyvxfpfkwxdux"

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "==> $Text" -ForegroundColor Cyan
}

function Assert-Docker {
  $docker = Get-Command docker -ErrorAction SilentlyContinue
  if (-not $docker) {
    throw "Docker nao encontrado. Instale o Docker Desktop (winget install -e --id Docker.DockerDesktop), reinicie o PC e abra o Docker Desktop uma vez."
  }
  docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "O Docker esta instalado mas nao esta rodando. Abra o Docker Desktop e espere ficar 'Engine running'."
  }
}

function Assert-LocalUrl([string]$Url, [string]$Name) {
  if (-not $Url) { throw "$Name vazio." }
  if ($Url -match $script:ProductionRef -or $Url -match "supabase\.co") {
    throw "BLOQUEADO: $Name aponta para um Supabase hospedado ($Url). O ambiente de teste so roda no Supabase local."
  }
  $uri = [Uri]$Url
  if ($uri.Host -notin @("127.0.0.1", "localhost") -and $uri.Host -notlike "*.trycloudflare.com") {
    throw "BLOQUEADO: $Name ($Url) nao e local nem um tunel de teste."
  }
}

function Assert-NotLinkedToProduction {
  $refFile = Join-Path $script:FrotakRoot "supabase\.temp\project-ref"
  if (Test-Path $refFile) {
    $ref = (Get-Content $refFile -Raw).Trim()
    Write-Host "Aviso: esta pasta esta 'linkada' ao projeto $ref. Os scripts locais nunca usam --linked nem db push, entao nada vai para la." -ForegroundColor Yellow
  }
}

function Invoke-Supabase {
  # CLI do Supabase via npx: nao precisa instalar nada globalmente.
  Push-Location $script:FrotakRoot
  try {
    & npx --yes supabase @args
    if ($LASTEXITCODE -ne 0) { throw "supabase $($args -join ' ') falhou (codigo $LASTEXITCODE)." }
  } finally {
    Pop-Location
  }
}

function Get-LocalSupabase {
  Push-Location $script:FrotakRoot
  try {
    $raw = & npx --yes supabase status -o env 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $raw) {
      throw "Supabase local nao esta rodando. Rode primeiro: npm run local:db"
    }
  } finally {
    Pop-Location
  }

  $values = @{}
  foreach ($line in $raw) {
    if ($line -match '^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$') { $values[$Matches[1]] = $Matches[2] }
  }

  $info = [pscustomobject]@{
    ApiUrl         = $values["API_URL"]
    AnonKey        = if ($values["ANON_KEY"]) { $values["ANON_KEY"] } else { $values["PUBLISHABLE_KEY"] }
    ServiceRoleKey = if ($values["SERVICE_ROLE_KEY"]) { $values["SERVICE_ROLE_KEY"] } else { $values["SECRET_KEY"] }
    StudioUrl      = $values["STUDIO_URL"]
    DbUrl          = $values["DB_URL"]
  }

  Assert-LocalUrl $info.ApiUrl "API_URL do Supabase local"
  if (-not $info.AnonKey -or -not $info.ServiceRoleKey) {
    throw "Nao consegui ler as chaves do Supabase local (supabase status -o env)."
  }
  return $info
}

function Set-LocalEnvironment {
  param(
    [Parameter(Mandatory)] $Supabase,
    [string]$PublicSupabaseUrl,
    [string]$ClientAppUrl = "http://localhost:5174",
    [string]$MasterAppUrl = "http://localhost:5173"
  )

  if (-not $PublicSupabaseUrl) { $PublicSupabaseUrl = $Supabase.ApiUrl }
  Assert-LocalUrl $PublicSupabaseUrl "URL publica do Supabase"

  # Variaveis do processo tem prioridade sobre os arquivos .env no Vite,
  # entao estas sobrescrevem qualquer chave de producao que esteja em .env.
  $envs = [ordered]@{
    # Navegador: precisa de uma URL que o celular alcance (tunel) ou localhost.
    VITE_SUPABASE_URL              = $PublicSupabaseUrl
    VITE_SUPABASE_ANON_KEY         = $Supabase.AnonKey
    VITE_SUPABASE_PUBLISHABLE_KEY  = $Supabase.AnonKey
    # Servidor (SSR): fala direto com o Supabase local.
    SUPABASE_URL                   = $Supabase.ApiUrl
    SUPABASE_ANON_KEY              = $Supabase.AnonKey
    SUPABASE_SERVICE_ROLE_KEY      = $Supabase.ServiceRoleKey
    VITE_FROTAK_AUTH_PROVIDER      = "local"
    VITE_FROTAK_CLIENT_APP_URL     = $ClientAppUrl
    VITE_FROTAK_MASTER_LOGIN_URL   = $MasterAppUrl
    VITE_FROTAK_USE_CLIENT_DOMAIN  = "false"
    VITE_FROTAK_MULTI_DB           = "false"
    # Integracoes externas desligadas: nada de Sascar real, IA paga ou push real.
    FROTAK_MASTER_PROVISION_TOKEN  = "local-test-only"
    SASCAR_USER                    = "local-disabled"
    SASCAR_PASSWORD                = "local-disabled"
    SASCAR_SYNC_TOKEN              = "local-disabled"
    SASCAR_JO_USER                 = "local-disabled"
    SASCAR_JO_PASSWORD             = "local-disabled"
    GEMINI_API_KEY                 = "local-disabled"
    GOOGLE_API_KEY                 = "local-disabled"
    # Libera os enderecos do tunel no servidor de desenvolvimento do Vite.
    __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = ".trycloudflare.com"
  }

  foreach ($key in $envs.Keys) { Set-Item -Path "Env:$key" -Value $envs[$key] }

  # Estas, se existirem, ligariam o modo "banco por cliente" ou o sentinel de producao.
  foreach ($key in @("FROTAK_AGENT_URL", "FROTAK_AGENT_TOKEN", "FROTAK_SENTINEL_DB_URL", "FROTAK_SENTINEL_SERVICE_URL", "FROTAK_SENTINEL_TOKEN")) {
    Remove-Item -Path "Env:$key" -ErrorAction SilentlyContinue
  }

  Assert-NoProductionInEnvFiles
}

function Assert-NoProductionInEnvFiles {
  # Variaveis que nao sobrescrevemos e que, vindas de um .env, ligariam integracoes reais.
  $dangerous = @("FROTAK_AGENT_URL", "FROTAK_SENTINEL_DB_URL", "FROTAK_SENTINEL_SERVICE_URL")
  $files = @()
  foreach ($dir in @($script:FrotakRoot, $script:FrotakClient)) {
    $files += Get-ChildItem -Path $dir -Filter ".env*" -File -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -ne ".env.example" }
  }
  foreach ($file in $files) {
    foreach ($line in Get-Content $file.FullName) {
      $trimmed = $line.Trim()
      if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
      $key = ($trimmed -split "=", 2)[0].Trim()
      $value = (($trimmed -split "=", 2)[1] + "").Trim()
      if ($dangerous -contains $key -and $value) {
        throw "BLOQUEADO: $($file.FullName) define $key. Comente essa linha para rodar o ambiente local."
      }
    }
  }
}

function Start-QuickTunnel {
  param([Parameter(Mandatory)][int]$Port, [Parameter(Mandatory)][string]$Name)

  $cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
  if (-not $cloudflared) {
    throw "cloudflared nao encontrado. Instale com: winget install -e --id Cloudflare.cloudflared (e abra um terminal novo)."
  }

  $logDir = Join-Path $env:TEMP "frotak-local-tunnels"
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $log = Join-Path $logDir "$Name.log"
  Remove-Item $log -ErrorAction SilentlyContinue

  $process = Start-Process -FilePath $cloudflared.Source `
    -ArgumentList @("tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:$Port", "--logfile", $log) `
    -WindowStyle Hidden -PassThru

  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 700
    if (Test-Path $log) {
      $match = Select-String -Path $log -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($match) {
        return [pscustomobject]@{ Name = $Name; Port = $Port; Url = $match.Matches[0].Value; Process = $process }
      }
    }
    if ($process.HasExited) { break }
  }
  Stop-Process -Id $process.Id -ErrorAction SilentlyContinue
  throw "O tunel '$Name' nao subiu. Veja o log em $log"
}
