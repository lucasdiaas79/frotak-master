-- Credenciais das integracoes (Sascar e as proximas) configuradas pelo Central, por cliente.
-- Antes, usuario e senha da Sascar ficavam em variaveis de ambiente do servidor (SASCAR_<REF>_USER),
-- o que exigia mexer no servidor a cada cliente novo. Agora o operador cola as credenciais no
-- Central e elas ficam aqui, no banco do proprio cliente.
--
-- Ninguem do navegador le esta tabela: RLS ligado e sem politica, e sem grant para anon e
-- authenticated. So o service_role (servidor do TMS e agente) le e grava. A configuracao sem
-- segredo (endereco do servico, situacao, ultimo erro) continua em workspace_integrations.

begin;

create table if not exists public.workspace_integration_credentials (
  integration_id uuid primary key references public.workspace_integrations(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  credentials jsonb not null default '{}'::jsonb,
  updated_by text null,
  updated_at timestamptz not null default now(),
  constraint workspace_integration_credentials_object_chk
    check (jsonb_typeof(credentials) = 'object')
);

alter table public.workspace_integration_credentials enable row level security;

revoke all on table public.workspace_integration_credentials from public, anon, authenticated;
grant select, insert, update, delete on table public.workspace_integration_credentials to service_role;

drop trigger if exists workspace_integration_credentials_touch_updated_at
  on public.workspace_integration_credentials;
create trigger workspace_integration_credentials_touch_updated_at
  before update on public.workspace_integration_credentials
  for each row execute function public.touch_updated_at();

comment on table public.workspace_integration_credentials is
  'Segredos das integracoes por workspace (ex.: usuario e senha da Sascar). Somente service_role.';

comment on column public.workspace_integration_credentials.credentials is
  'Objeto com os segredos do fornecedor. Sascar: {"user": "...", "password": "..."}.';

comment on column public.workspace_integrations.secret_ref is
  'Legado: nome das variaveis de ambiente com as credenciais (SASCAR_<REF>_USER). Vale so quando '
  'nao ha linha em workspace_integration_credentials.';

commit;
