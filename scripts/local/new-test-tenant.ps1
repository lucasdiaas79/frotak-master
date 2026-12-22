# Cria um cliente (tenant) de teste no Supabase LOCAL.
#   npm run local:tenant
#   npm run local:tenant -- -Name "Transportes Alfa" -Email alfa@teste.local -Password "Alfa@12345"
param(
  [string]$Name = "Transportes Teste",
  [string]$Slug,
  [string]$Email,
  [string]$Password = "Teste@12345",
  [string]$Modules = "fleet_core,financial,frotak_tracking",
  [string]$ClientUrl = "http://localhost:5174"
)

. (Join-Path $PSScriptRoot "local-common.ps1")

Assert-Docker
$info = Get-LocalSupabase

$env:SUPABASE_URL = $info.ApiUrl
$env:SUPABASE_SERVICE_ROLE_KEY = $info.ServiceRoleKey

$nodeArgs = @("scripts/local/seed-test-tenant.mjs", "--name", $Name, "--password", $Password, "--modules", $Modules, "--client-url", $ClientUrl)
if ($Slug) { $nodeArgs += @("--slug", $Slug) }
if ($Email) { $nodeArgs += @("--email", $Email) }

Push-Location $script:FrotakRoot
try {
  & node @nodeArgs
  if ($LASTEXITCODE -ne 0) { throw "Nao consegui criar o cliente de teste." }
} finally {
  Pop-Location
}
