# Roda o Master (5173) e o Cliente (5174) apontando para o Supabase LOCAL.
#   npm run local:dev            so no seu PC (localhost)
#   npm run local:dev:tunnel     tambem abre tuneis publicos temporarios (celular, outro PC, webhooks)
param(
  [switch]$Tunnel
)

. (Join-Path $PSScriptRoot "local-common.ps1")

Assert-Docker
$info = Get-LocalSupabase

$tunnels = @()
$publicSupabaseUrl = $info.ApiUrl
$clientUrl = "http://localhost:5174"
$masterUrl = "http://localhost:5173"

try {
  if ($Tunnel) {
    Write-Step "Abrindo tuneis temporarios (cloudflared, sem conta)"
    $apiTunnel = Start-QuickTunnel -Port ([Uri]$info.ApiUrl).Port -Name "supabase"
    $clientTunnel = Start-QuickTunnel -Port 5174 -Name "cliente"
    $masterTunnel = Start-QuickTunnel -Port 5173 -Name "master"
    $tunnels = @($apiTunnel, $clientTunnel, $masterTunnel)
    $publicSupabaseUrl = $apiTunnel.Url
    $clientUrl = $clientTunnel.Url
    $masterUrl = $masterTunnel.Url
  }

  Set-LocalEnvironment -Supabase $info -PublicSupabaseUrl $publicSupabaseUrl -ClientAppUrl $clientUrl -MasterAppUrl $masterUrl

  # Copia as variaveis para os processos filhos.
  $childEnv = @{}
  Get-ChildItem Env: | Where-Object { $_.Name -like "VITE_*" -or $_.Name -like "SUPABASE_*" -or $_.Name -like "SASCAR_*" -or $_.Name -like "FROTAK_*" -or $_.Name -like "GEMINI_*" -or $_.Name -like "GOOGLE_*" -or $_.Name -like "__VITE_*" } |
    ForEach-Object { $childEnv[$_.Name] = $_.Value }

  Write-Host ""
  Write-Host "Ambiente LOCAL de teste (banco: $($info.ApiUrl))" -ForegroundColor Green
  Write-Host "  Master:  http://localhost:5173"
  Write-Host "  Cliente: http://localhost:5174"
  Write-Host "  Studio:  $($info.StudioUrl)"
  if ($Tunnel) {
    Write-Host ""
    Write-Host "Tuneis (mudam a cada execucao; feche com Ctrl+C):" -ForegroundColor Yellow
    Write-Host "  Master:   $masterUrl"
    Write-Host "  Cliente:  $clientUrl"
    Write-Host "  Supabase: $publicSupabaseUrl"
    Write-Host "  Para o Master abrir o cliente pelo tunel: npm run local:tenant -- -ClientUrl $clientUrl"
  }
  Write-Host ""

  $runApp = {
    param($Path, $Port, $Vars)
    foreach ($key in $Vars.Keys) { Set-Item -Path "Env:$key" -Value $Vars[$key] }
    Set-Location $Path
    npm run dev -- --host 127.0.0.1 --port $Port --strictPort
  }

  $masterJob = Start-Job -Name "frotak-local-master" -ScriptBlock $runApp -ArgumentList $script:FrotakRoot, 5173, $childEnv
  $clientJob = Start-Job -Name "frotak-local-client" -ScriptBlock $runApp -ArgumentList $script:FrotakClient, 5174, $childEnv

  try {
    Receive-Job -Job $masterJob, $clientJob -Wait
  } finally {
    Stop-Job -Job $masterJob, $clientJob -ErrorAction SilentlyContinue
    Remove-Job -Job $masterJob, $clientJob -Force -ErrorAction SilentlyContinue
  }
} finally {
  foreach ($t in $tunnels) { Stop-Process -Id $t.Process.Id -ErrorAction SilentlyContinue }
}
