-- SmartFlow documental, base (docs/smartflow, Onda 0).
--
-- 1. Modulo smartflow_docs: opcional e DESLIGADO em todos os clientes. Esta migration nao cria
--    nenhuma linha em workspace_modules; o liga/desliga e feito pelo Central, cliente a cliente
--    (master_set_tenant_module). Nao reaproveita cte_issuance, que ja esta ligado em clientes reais.
-- 2. Permissoes do SmartFlow e o padrao por cargo. Os cargos existentes recebem o padrao agora;
--    workspaces que ligarem o modulo depois recebem o mesmo padrao no momento da ativacao.
-- 3. Funcoes de acesso usadas pelas demais migrations do SmartFlow:
--    private.smartflow_enabled, private.assert_smartflow_enabled e private.smartflow_can.
--
-- Nada muda para quem nao ligar o modulo.

begin;

-- 1. Modulo ---------------------------------------------------------------------------------

insert into public.modules (code, name, description, active)
values (
  'smartflow_docs',
  'SmartFlow documental',
  'NF-e, CT-e e MDF-e pela Focus NF, CIOT na ANTT, pacote do motorista e liberação da viagem na Central de Fretes.',
  true
)
on conflict (code) do update
set name = excluded.name, description = excluded.description, active = true, updated_at = now();

-- Esquema novo de modulos (produto da plataforma e ordem), quando existir.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'modules' and column_name = 'platform_product_id'
  ) and to_regclass('public.platform_products') is not null then
    execute $q$
      update public.modules m
      set platform_product_id = p.id, is_core = false, sort_order = 120
      from public.platform_products p
      where p.code = 'tms' and m.code = 'smartflow_docs'
    $q$;
  end if;
end;
$$;

-- 2. Permissoes -----------------------------------------------------------------------------

with permission_seed (code, name, description, risk_level) as (
  values
    ('smartflow.documents.read', 'Ver documentação da viagem',
      'Ver NF-e, CT-e, CIOT, MDF-e, pacote do motorista e pendências do frete.', 'low'),
    ('smartflow.documents.prepare', 'Conferir documentação',
      'Anexar e conferir NF-e e ajustar dados do documento antes da emissão.', 'high'),
    ('smartflow.documents.issue', 'Emitir documentos',
      'Emitir CT-e e MDF-e, gerar ou registrar CIOT e enviar o pacote ao motorista.', 'high'),
    ('smartflow.documents.correct', 'Corrigir documentos',
      'Carta de correção de CT-e e retificação de CIOT.', 'high'),
    ('smartflow.documents.cancel', 'Cancelar documentos',
      'Cancelar CT-e, MDF-e e CIOT.', 'critical'),
    ('smartflow.documents.close', 'Encerrar documentos',
      'Encerrar MDF-e e CIOT ao fim da viagem.', 'high'),
    ('smartflow.freights.reclassify', 'Reclassificar frota do frete',
      'Trocar a classificação do frete entre frota própria e terceiro, com motivo.', 'high'),
    ('smartflow.reconcile', 'Conciliar SmartFlow',
      'Corrigir a microetapa do processo com fonte, data e motivo, sem criar documento oficial.',
      'critical'),
    ('smartflow.release.override', 'Liberar viagem com exceção',
      'Liberar a viagem com pendência documental, com motivo registrado.', 'critical'),
    ('smartflow.audit.read', 'Ver timeline documental',
      'Ver a timeline completa de eventos e integrações do frete.', 'low')
)
insert into public.permissions (module_id, code, name, description, risk_level, active)
select m.id, s.code, s.name, s.description, s.risk_level, true
from permission_seed s
join public.modules m on m.code = 'smartflow_docs'
on conflict (code) do update set
  module_id = excluded.module_id,
  name = excluded.name,
  description = excluded.description,
  risk_level = excluded.risk_level,
  active = true,
  updated_at = now();

-- Padrao por cargo. Dono e administrador: tudo. Gestor: tudo, menos liberar com exceção.
-- Operador: o dia a dia (ver, conferir, emitir, encerrar). Financeiro e visualizador: leitura.
create or replace function private.smartflow_default_role_permissions(p_role_code text)
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_role_code
    when 'OWNER' then array[
      'smartflow.documents.read', 'smartflow.documents.prepare', 'smartflow.documents.issue',
      'smartflow.documents.correct', 'smartflow.documents.cancel', 'smartflow.documents.close',
      'smartflow.freights.reclassify', 'smartflow.reconcile', 'smartflow.release.override',
      'smartflow.audit.read']
    when 'ADMIN' then array[
      'smartflow.documents.read', 'smartflow.documents.prepare', 'smartflow.documents.issue',
      'smartflow.documents.correct', 'smartflow.documents.cancel', 'smartflow.documents.close',
      'smartflow.freights.reclassify', 'smartflow.reconcile', 'smartflow.release.override',
      'smartflow.audit.read']
    when 'MANAGER' then array[
      'smartflow.documents.read', 'smartflow.documents.prepare', 'smartflow.documents.issue',
      'smartflow.documents.correct', 'smartflow.documents.cancel', 'smartflow.documents.close',
      'smartflow.freights.reclassify', 'smartflow.reconcile', 'smartflow.audit.read']
    when 'DISPATCHER' then array[
      'smartflow.documents.read', 'smartflow.documents.prepare', 'smartflow.documents.issue',
      'smartflow.documents.close', 'smartflow.audit.read']
    when 'FINANCIAL' then array['smartflow.documents.read']
    when 'VIEWER' then array['smartflow.documents.read', 'smartflow.audit.read']
    else array[]::text[]
  end;
$$;

revoke all on function private.smartflow_default_role_permissions(text)
  from public, anon, authenticated;

create or replace function private.smartflow_grant_default_permissions(p_workspace_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_count integer;
begin
  insert into public.role_permissions (role_id, permission_id)
  select wr.id, p.id
  from public.workspace_roles wr
  join public.permissions p
    on p.active = true
   and p.code = any (private.smartflow_default_role_permissions(wr.code))
  where wr.workspace_id = p_workspace_id
    and wr.active = true
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.smartflow_grant_default_permissions(uuid)
  from public, anon, authenticated;

-- Cargos que ja existem recebem o padrao agora (sem efeito enquanto o modulo estiver desligado:
-- private.has_permission exige o modulo ligado no workspace).
do $$
declare
  v_workspace record;
begin
  for v_workspace in select id from public.workspaces loop
    perform private.smartflow_grant_default_permissions(v_workspace.id);
  end loop;
end;
$$;

-- Ligar o modulo num workspace aplica o padrao de permissoes naquele workspace. Nunca remove
-- permissao: desligar o modulo ja basta para bloquear (has_permission exige o modulo).
create or replace function private.smartflow_module_enabled_defaults()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.enabled
    and (tg_op = 'INSERT' or old.enabled is distinct from new.enabled)
    and exists (select 1 from public.modules m where m.id = new.module_id and m.code = 'smartflow_docs')
  then
    perform private.smartflow_grant_default_permissions(new.workspace_id);
  end if;
  return new;
end;
$$;

drop trigger if exists workspace_modules_smartflow_defaults on public.workspace_modules;
create trigger workspace_modules_smartflow_defaults
  after insert or update of enabled on public.workspace_modules
  for each row execute function private.smartflow_module_enabled_defaults();

-- 3. Funcoes de acesso ----------------------------------------------------------------------

create or replace function private.smartflow_enabled(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select p_tenant_id is not null
    and coalesce(private.tenant_has_module(p_tenant_id, 'smartflow_docs'), false);
$$;

create or replace function private.assert_smartflow_enabled(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if not private.smartflow_enabled(p_tenant_id) then
    raise exception 'MODULE_DISABLED:smartflow_docs' using errcode = '42501';
  end if;
end;
$$;

-- Usuario logado com a permissao no cliente. A equipe FrotaK (sessao aal2) passa sempre.
create or replace function private.smartflow_can(p_tenant_id uuid, p_permission_code text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select private.smartflow_enabled(p_tenant_id)
    and (
      private.is_platform_user()
      or exists (
        select 1
        from public.workspaces w
        where w.tenant_id = p_tenant_id
          and private.has_permission(w.id, p_permission_code)
      )
    );
$$;

create or replace function private.assert_smartflow_can(p_tenant_id uuid, p_permission_code text)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
begin
  perform private.assert_smartflow_enabled(p_tenant_id);
  if not private.smartflow_can(p_tenant_id, p_permission_code) then
    raise exception 'SMARTFLOW_PERMISSION_DENIED:%', p_permission_code using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.smartflow_enabled(uuid) from public, anon, authenticated;
revoke all on function private.assert_smartflow_enabled(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_can(uuid, text) from public, anon, authenticated;
revoke all on function private.assert_smartflow_can(uuid, text) from public, anon, authenticated;

commit;
