# Sobe (ou zera / para) o Supabase LOCAL com todas as migrations da pasta supabase/migrations.
#   npm run local:db          sobe o banco local (na primeira vez aplica todas as migrations)
#   npm run local:db:reset    apaga o banco LOCAL e reaplica as migrations do zero
#   npm run local:db:stop     desliga os containers
# Nunca usa --linked, --db-url nem db push: a producao nao e tocada.
param(
  [switch]$Reset,
  [switch]$Stop
)

. (Join-Path $PSScriptRoot "local-common.ps1")

Assert-Docker
Assert-NotLinkedToProduction

if ($Stop) {
  Write-Step "Desligando o Supabase local"
  Invoke-Supabase stop
  return
}

Write-Step "Subindo o Supabase local (a primeira vez baixa as imagens e demora alguns minutos)"
Invoke-Supabase start

if ($Reset) {
  Write-Step "Zerando o banco LOCAL e reaplicando as migrations"
  # Sem --linked e sem --db-url, o reset vale so para o container local.
  Invoke-Supabase db reset --local
}

$info = Get-LocalSupabase
Write-Host ""
Write-Host "Supabase local pronto:" -ForegroundColor Green
Write-Host "  API:    $($info.ApiUrl)"
Write-Host "  Studio: $($info.StudioUrl)   (ver tabelas e dados)"
Write-Host ""
Write-Host "Proximo passo: npm run local:tenant   (cria o operador do Master e um cliente de teste)"
