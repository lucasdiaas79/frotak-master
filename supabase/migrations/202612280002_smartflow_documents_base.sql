-- SmartFlow documental · Onda 1: base documental (demandas 01, 02, 03 e 04; base das 43 e 44).
--
-- Tudo aqui so age em cliente com o modulo smartflow_docs ligado (decisao D2): sem ele, os
-- gatilhos saem na primeira linha e as tabelas novas ficam vazias.
--
--   freight_smartflow         estado do SmartFlow de cada frete (1:1): tipo de frota, microstatus
--                             e exigencias. Fica fora de public.freights para nao disparar, a cada
--                             mudanca de documento, os gatilhos de financeiro, notificacao e ICMS.
--   freight_fiscal_documents  NF-e, CT-e, CIOT e MDF-e do frete: estado, chave, protocolo, arquivos
--                             e o que foi enviado (D6).
--   freight_fiscal_attempts   cada chamada a uma integracao: o que foi e o que voltou (D6, 44).
--   freight_document_events   timeline documental, somente inclusao (D6, 43).
--
-- O microstatus sai de private.smartflow_compute_doc_state (D5): rejeicao antes de processamento,
-- que vem antes de pendencia, na ordem NF-e, CT-e, CIOT, MDF-e. A NF-e que o TMS ja recebe por
-- arquivo (freight_documents, kind nota_fiscal) entra como documento de origem "upload".
--
-- O frete nasce classificado (frota.classificada) e so ganha microstatus quando entra na coluna
-- Documentacao (D27): a etapa do veiculo chega a "carregado, aguardando nota" ou alem, ou o
-- primeiro documento fiscal chega. Isso grava doc_started_at e o evento documentacao.iniciada.

begin;

-- 1. Tabelas ---------------------------------------------------------------------------------

create table if not exists public.freight_smartflow (
  freight_id uuid primary key references public.freights(id) on delete restrict,
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  fleet_type text not null,
  fleet_type_source text not null default 'auto',
  fleet_type_locked boolean not null default false,
  fleet_type_reason text,
  fleet_type_changed_at timestamptz,
  doc_status text,
  doc_summary jsonb not null default '{}'::jsonb,
  doc_requirements jsonb not null
    default '{"nfe": true, "cte": true, "ciot": true, "mdfe": true, "motorista": true}'::jsonb,
  doc_status_updated_at timestamptz,
  -- Entrada na coluna Documentacao (D27). Antes dela o frete nao tem microstatus.
  doc_started_at timestamptz,
  driver_package_sent_at timestamptz,
  driver_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint freight_smartflow_fleet_type_chk check (fleet_type in ('propria', 'terceiro')),
  constraint freight_smartflow_fleet_type_source_chk check (fleet_type_source in ('auto', 'manual')),
  constraint freight_smartflow_doc_status_chk check (
    doc_status is null or doc_status in (
      'NFE_PENDENTE', 'NFE_RECEBIDA', 'NFE_EM_CONFERENCIA', 'NFE_REPROVADA',
      'CTE_PENDENTE', 'CTE_PROCESSANDO', 'CTE_REJEITADO',
      'CIOT_PENDENTE', 'CIOT_PROCESSANDO', 'CIOT_REJEITADO',
      'MDFE_PENDENTE', 'MDFE_PROCESSANDO', 'MDFE_REJEITADO',
      'AGUARDANDO_MOTORISTA', 'DOCUMENTACAO_CONCLUIDA'
    )
  ),
  constraint freight_smartflow_requirements_chk check (jsonb_typeof(doc_requirements) = 'object')
);

create index if not exists freight_smartflow_tenant_status_idx
  on public.freight_smartflow (tenant_id, doc_status);

create table if not exists public.freight_fiscal_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  doc_type text not null,
  status text not null,
  provider text not null,
  environment text,
  reference text not null,
  access_key text,
  number text,
  series text,
  protocol text,
  ciot_code text,
  issuer_cnpj text,
  issued_at timestamptz,
  authorized_at timestamptz,
  cancelled_at timestamptz,
  closed_at timestamptz,
  xml_storage_path text,
  xml_sha256 text,
  pdf_storage_path text,
  pdf_sha256 text,
  source_document_id uuid references public.freight_documents(id) on delete set null,
  replaces_document_id uuid references public.freight_fiscal_documents(id) on delete restrict,
  last_error_code text,
  last_error_message text,
  last_error_kind text,
  sent_payload jsonb,
  provider_response jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint freight_fiscal_documents_type_chk check (doc_type in ('nfe', 'cte', 'ciot', 'mdfe')),
  constraint freight_fiscal_documents_status_chk check (
    (doc_type = 'nfe' and status in ('recebida', 'em_conferencia', 'aprovada', 'reprovada', 'cancelada'))
    or (doc_type = 'cte' and status in ('pendente', 'processando', 'autorizado', 'rejeitado', 'denegado', 'cancelado'))
    or (doc_type = 'ciot' and status in ('pendente', 'processando', 'contingencia', 'gerado', 'rejeitado', 'cancelado', 'encerrado'))
    or (doc_type = 'mdfe' and status in ('pendente', 'processando', 'autorizado', 'rejeitado', 'cancelado', 'encerrado'))
  ),
  constraint freight_fiscal_documents_provider_chk check (provider in ('upload', 'focus_nfe', 'antt', 'ipef')),
  constraint freight_fiscal_documents_environment_chk check (
    environment is null or environment in ('homologacao', 'producao')
  ),
  constraint freight_fiscal_documents_reference_chk check (reference ~ '^[A-Za-z0-9]{1,50}$'),
  constraint freight_fiscal_documents_access_key_chk check (access_key is null or access_key ~ '^[0-9]{44}$'),
  constraint freight_fiscal_documents_error_kind_chk check (
    last_error_kind is null or last_error_kind in ('negocio', 'tecnico')
  ),
  constraint freight_fiscal_documents_not_self_chk check (replaces_document_id is distinct from id)
);

create unique index if not exists freight_fiscal_documents_reference_uidx
  on public.freight_fiscal_documents (tenant_id, doc_type, reference);
create unique index if not exists freight_fiscal_documents_source_uidx
  on public.freight_fiscal_documents (source_document_id) where source_document_id is not null;
create unique index if not exists freight_fiscal_documents_replaces_uidx
  on public.freight_fiscal_documents (replaces_document_id) where replaces_document_id is not null;
create index if not exists freight_fiscal_documents_freight_idx
  on public.freight_fiscal_documents (freight_id, doc_type, created_at);
create index if not exists freight_fiscal_documents_open_idx
  on public.freight_fiscal_documents (tenant_id, status) where status in ('processando', 'contingencia');

create table if not exists public.freight_fiscal_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid references public.freights(id) on delete restrict,
  document_id uuid references public.freight_fiscal_documents(id) on delete restrict,
  provider text not null,
  operation text not null,
  environment text,
  correlation_id uuid not null,
  http_method text,
  endpoint text,
  request_body jsonb,
  response_status integer,
  response_body jsonb,
  outcome text not null,
  error_code text,
  error_message text,
  latency_ms integer,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_by uuid,
  constraint freight_fiscal_attempts_provider_chk check (provider in ('focus_nfe', 'antt')),
  constraint freight_fiscal_attempts_outcome_chk check (
    outcome in ('sucesso', 'pendente', 'erro_negocio', 'erro_tecnico')
  ),
  constraint freight_fiscal_attempts_environment_chk check (
    environment is null or environment in ('homologacao', 'producao')
  ),
  constraint freight_fiscal_attempts_latency_chk check (latency_ms is null or latency_ms >= 0)
);

create index if not exists freight_fiscal_attempts_document_idx
  on public.freight_fiscal_attempts (document_id, started_at);
create index if not exists freight_fiscal_attempts_tenant_idx
  on public.freight_fiscal_attempts (tenant_id, started_at desc);
create index if not exists freight_fiscal_attempts_correlation_idx
  on public.freight_fiscal_attempts (correlation_id);

create table if not exists public.freight_document_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  document_id uuid references public.freight_fiscal_documents(id) on delete restrict,
  doc_type text,
  event_type text not null,
  actor_kind text not null,
  actor_user_id uuid,
  actor_label text,
  from_status text,
  to_status text,
  message text,
  integration text,
  correlation_id uuid,
  details jsonb not null default '{}'::jsonb,
  idempotency_key text,
  -- clock_timestamp: eventos da mesma transacao (nota aprovada e microstatus novo) ficam em ordem.
  occurred_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  constraint freight_document_events_actor_chk check (
    actor_kind in ('usuario', 'sistema', 'integracao', 'motorista')
  ),
  constraint freight_document_events_type_chk check (event_type ~ '^[a-z_]+\.[a-z_]+$'),
  constraint freight_document_events_doc_type_chk check (
    doc_type is null or doc_type in ('nfe', 'cte', 'ciot', 'mdfe')
  )
);

create index if not exists freight_document_events_freight_idx
  on public.freight_document_events (freight_id, occurred_at, created_at);
create index if not exists freight_document_events_tenant_idx
  on public.freight_document_events (tenant_id, occurred_at desc);
create unique index if not exists freight_document_events_idempotency_uidx
  on public.freight_document_events (tenant_id, idempotency_key) where idempotency_key is not null;
create index if not exists freight_document_events_correlation_idx
  on public.freight_document_events (correlation_id) where correlation_id is not null;

-- A classificacao vai junto para o historico do frete.
alter table public.freight_history add column if not exists fleet_type text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'freight_history_fleet_type_chk') then
    alter table public.freight_history
      add constraint freight_history_fleet_type_chk
      check (fleet_type is null or fleet_type in ('propria', 'terceiro'));
  end if;
end;
$$;

-- 2. Regras puras ----------------------------------------------------------------------------

-- Frota propria so com cavalo, motorista e todos os implementos proprios (D3). Item sem cadastro
-- nao torna o frete terceiro; qualquer item de terceiro torna.
create or replace function private.smartflow_fleet_type_of(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_trailer_ids uuid[]
)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select case
    when exists (select 1 from public.vehicles v where v.id = p_vehicle_id and v.ownership = 'terceiro')
      or exists (select 1 from public.drivers d where d.id = p_driver_id and d.ownership = 'terceiro')
      or exists (
        select 1 from public.trailers t
        where t.id = any (coalesce(p_trailer_ids, '{}'::uuid[])) and t.ownership = 'terceiro'
      )
    then 'terceiro'
    else 'propria'
  end;
$$;

create or replace function private.smartflow_freight_trailers(p_freight public.freights)
returns uuid[]
language sql
immutable
set search_path = pg_catalog, public, private
as $$
  select array_remove(coalesce(p_freight.trailer_ids, '{}'::uuid[]) || p_freight.primary_trailer_id, null);
$$;

-- Referencia interna de documento (D8): so letras e numeros, unica por tipo.
create or replace function private.smartflow_reference(p_doc_type text, p_seed uuid)
returns text
language sql
immutable
set search_path = pg_catalog, public, private
as $$
  select upper(p_doc_type) || replace(p_seed::text, '-', '');
$$;

-- Situacao de uma frente documental. Documento cancelado ou substituido nao conta.
create or replace function private.smartflow_stream_status(p_freight_id uuid, p_doc_type text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  with docs as (
    select d.status
    from public.freight_fiscal_documents d
    where d.freight_id = p_freight_id
      and d.doc_type = p_doc_type
      and d.status not in ('cancelada', 'cancelado')
      and not exists (
        select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
      )
  )
  select case
    when not exists (select 1 from docs) then 'pendente'
    when p_doc_type = 'nfe' then
      case
        when exists (select 1 from docs where status = 'reprovada') then 'reprovada'
        when exists (select 1 from docs where status = 'recebida') then 'recebida'
        when exists (select 1 from docs where status = 'em_conferencia') then 'em_conferencia'
        else 'aprovada'
      end
    when exists (select 1 from docs where status in ('rejeitado', 'denegado')) then 'rejeitado'
    when exists (select 1 from docs where status in ('processando', 'contingencia')) then 'processando'
    when exists (select 1 from docs where status = 'pendente') then 'pendente'
    when not exists (select 1 from docs where status <> 'encerrado') then 'encerrado'
    when p_doc_type = 'ciot' then 'gerado'
    else 'autorizado'
  end;
$$;

-- Etapas da coluna Documentacao em diante, no quadro com o SmartFlow (D22, D27). Antes delas o
-- caminhao ainda vai carregar. Mesma regra do TMS (macroStageFromFreightStage no perfil
-- "documentation" com macroStageReachedDocumentation), conferida no teste do modulo.
create or replace function private.smartflow_doc_stage_started(p_stage text)
returns boolean
language sql
immutable
set search_path = pg_catalog, public, private
as $$
  select coalesce(p_stage, '') in (
    'AGUARDANDO_NOTA', 'NOTA_EM_CONFERENCIA', 'NOTA_APROVADA_AG_CTE',
    'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA', 'EM_ROTA_ENTREGA', 'ENTREGUE_AG_FINALIZACAO',
    'ENTREGA_FINALIZADA'
  );
$$;

-- Microstatus do frete (D5): rejeicao, depois processamento, depois a primeira pendencia na ordem
-- NF-e, CT-e, CIOT e MDF-e; com tudo pronto, a confirmacao do motorista. Antes da coluna
-- Documentacao nao ha microstatus (D27), so o resumo das frentes.
create or replace function private.smartflow_compute_doc_state(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_state public.freight_smartflow;
  v_req jsonb;
  v_nfe text;
  v_cte text;
  v_ciot text;
  v_mdfe text;
  v_driver text;
  v_docs_done boolean;
  v_status text;
begin
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  v_req := coalesce(v_state.doc_requirements, '{}'::jsonb);

  v_nfe := case when coalesce((v_req ->> 'nfe')::boolean, true)
    then private.smartflow_stream_status(p_freight_id, 'nfe') else 'dispensada' end;
  v_cte := case when coalesce((v_req ->> 'cte')::boolean, true)
    then private.smartflow_stream_status(p_freight_id, 'cte') else 'dispensado' end;
  v_ciot := case when coalesce((v_req ->> 'ciot')::boolean, true)
    then private.smartflow_stream_status(p_freight_id, 'ciot') else 'dispensado' end;
  v_mdfe := case when coalesce((v_req ->> 'mdfe')::boolean, true)
    then private.smartflow_stream_status(p_freight_id, 'mdfe') else 'dispensado' end;

  v_docs_done := v_nfe in ('aprovada', 'dispensada')
    and v_cte in ('autorizado', 'encerrado', 'dispensado')
    and v_ciot in ('gerado', 'encerrado', 'dispensado')
    and v_mdfe in ('autorizado', 'encerrado', 'dispensado');

  v_driver := case
    when not coalesce((v_req ->> 'motorista')::boolean, true) then 'dispensado'
    when v_state.driver_confirmed_at is not null then 'confirmado'
    when v_docs_done then 'aguardando_confirmacao'
    else 'aguardando_documentos'
  end;

  v_status := case
    when v_state.doc_started_at is null then null
    when v_nfe = 'reprovada' then 'NFE_REPROVADA'
    when v_cte = 'rejeitado' then 'CTE_REJEITADO'
    when v_ciot = 'rejeitado' then 'CIOT_REJEITADO'
    when v_mdfe = 'rejeitado' then 'MDFE_REJEITADO'
    when v_cte = 'processando' then 'CTE_PROCESSANDO'
    when v_ciot = 'processando' then 'CIOT_PROCESSANDO'
    when v_mdfe = 'processando' then 'MDFE_PROCESSANDO'
    when v_nfe = 'pendente' then 'NFE_PENDENTE'
    when v_nfe = 'recebida' then 'NFE_RECEBIDA'
    when v_nfe = 'em_conferencia' then 'NFE_EM_CONFERENCIA'
    when v_cte = 'pendente' then 'CTE_PENDENTE'
    when v_ciot = 'pendente' then 'CIOT_PENDENTE'
    when v_mdfe = 'pendente' then 'MDFE_PENDENTE'
    when v_driver = 'aguardando_confirmacao' then 'AGUARDANDO_MOTORISTA'
    else 'DOCUMENTACAO_CONCLUIDA'
  end;

  return jsonb_build_object(
    'status', v_status,
    'summary', jsonb_build_object(
      'nfe', v_nfe, 'cte', v_cte, 'ciot', v_ciot, 'mdfe', v_mdfe, 'motorista', v_driver
    )
  );
end;
$$;

-- 3. Timeline --------------------------------------------------------------------------------

-- Quem fez: usuario logado (ou motorista, pelo vinculo do cadastro), senao o sistema. Rotas de
-- integracao informam pelo contexto da transacao (smartflow.actor_kind, smartflow.actor_label,
-- smartflow.integration, smartflow.correlation_id, smartflow.message).
create or replace function private.smartflow_log_event(
  p_tenant_id uuid,
  p_freight_id uuid,
  p_document_id uuid,
  p_doc_type text,
  p_event_type text,
  p_from_status text default null,
  p_to_status text default null,
  p_message text default null,
  p_details jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_user uuid := auth.uid();
  v_kind text := nullif(current_setting('smartflow.actor_kind', true), '');
  v_label text := nullif(current_setting('smartflow.actor_label', true), '');
  v_driver_name text;
  v_id uuid;
begin
  if v_kind is null and v_user is not null then
    select d.name into v_driver_name
    from public.drivers d
    where d.auth_user_id = v_user and d.tenant_id = p_tenant_id
    limit 1;
    v_kind := case when v_driver_name is not null then 'motorista' else 'usuario' end;
  end if;
  v_kind := coalesce(v_kind, 'sistema');
  if v_label is null then
    if v_driver_name is not null then
      v_label := v_driver_name;
    elsif v_user is not null then
      select coalesce(nullif(trim(p.full_name), ''), p.email) into v_label
      from public.profiles p where p.id = v_user;
    end if;
  end if;

  insert into public.freight_document_events (
    tenant_id, freight_id, document_id, doc_type, event_type, actor_kind, actor_user_id,
    actor_label, from_status, to_status, message, integration, correlation_id, details,
    idempotency_key
  ) values (
    p_tenant_id, p_freight_id, p_document_id, p_doc_type, p_event_type, v_kind, v_user,
    coalesce(v_label, 'FrotaK'), p_from_status, p_to_status,
    coalesce(p_message, nullif(current_setting('smartflow.message', true), '')),
    nullif(current_setting('smartflow.integration', true), ''),
    nullif(current_setting('smartflow.correlation_id', true), '')::uuid,
    coalesce(p_details, '{}'::jsonb),
    p_idempotency_key
  )
  on conflict (tenant_id, idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- Historico nao se altera nem se apaga (43). Manutencao da plataforma desliga o gatilho como
-- superusuario, com registro proprio.
create or replace function private.smartflow_block_history_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public, private
as $$
begin
  raise exception 'SMARTFLOW_HISTORY_IMMUTABLE:%', tg_table_name using errcode = '42501';
end;
$$;

drop trigger if exists freight_document_events_immutable on public.freight_document_events;
create trigger freight_document_events_immutable
  before update or delete on public.freight_document_events
  for each row execute function private.smartflow_block_history_change();
drop trigger if exists freight_document_events_no_truncate on public.freight_document_events;
create trigger freight_document_events_no_truncate
  before truncate on public.freight_document_events
  for each statement execute function private.smartflow_block_history_change();

drop trigger if exists freight_fiscal_attempts_immutable on public.freight_fiscal_attempts;
create trigger freight_fiscal_attempts_immutable
  before update or delete on public.freight_fiscal_attempts
  for each row execute function private.smartflow_block_history_change();
drop trigger if exists freight_fiscal_attempts_no_truncate on public.freight_fiscal_attempts;
create trigger freight_fiscal_attempts_no_truncate
  before truncate on public.freight_fiscal_attempts
  for each statement execute function private.smartflow_block_history_change();

-- 4. Estado do frete -------------------------------------------------------------------------

create or replace function private.smartflow_refresh_doc_state(p_freight_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_state public.freight_smartflow;
  v_new jsonb;
  v_status text;
  v_lock boolean;
begin
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  if not found then
    return null;
  end if;

  v_new := private.smartflow_compute_doc_state(p_freight_id);
  v_status := v_new ->> 'status';
  -- O primeiro envio de CT-e, CIOT ou MDF-e (fora do rascunho) trava o tipo de frota (D3): dai em
  -- diante o cadastro nao recalcula o frete, e so a reclassificacao com motivo troca.
  v_lock := v_state.fleet_type_locked or exists (
    select 1 from public.freight_fiscal_documents d
    where d.freight_id = p_freight_id
      and d.doc_type in ('cte', 'ciot', 'mdfe')
      and d.status <> 'pendente'
  );

  if v_state.doc_status is not distinct from v_status
    and v_state.doc_summary = (v_new -> 'summary')
    and v_state.fleet_type_locked = v_lock
  then
    return v_status;
  end if;

  update public.freight_smartflow
  set doc_status = v_status,
      doc_summary = v_new -> 'summary',
      doc_status_updated_at = case
        when v_state.doc_status is distinct from v_status then now()
        else doc_status_updated_at
      end,
      fleet_type_locked = v_lock
  where freight_id = p_freight_id;

  if v_state.doc_status is distinct from v_status then
    perform private.smartflow_log_event(
      v_state.tenant_id, p_freight_id, null, null, 'microstatus.alterado',
      v_state.doc_status, v_status, null, jsonb_build_object('resumo', v_new -> 'summary')
    );
  end if;
  return v_status;
end;
$$;

-- O frete entrou em Documentacao (D27): dali em diante o banco calcula o microstatus. Quem chama
-- recalcula depois, para o evento do documento vir antes do microstatus que ele causou (D24).
create or replace function private.smartflow_mark_documentation_started(p_freight_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_tenant_id uuid;
begin
  update public.freight_smartflow
  set doc_started_at = clock_timestamp()
  where freight_id = p_freight_id and doc_started_at is null
  returning tenant_id into v_tenant_id;
  if not found then
    return false;
  end if;
  perform private.smartflow_log_event(
    v_tenant_id, p_freight_id, null, null, 'documentacao.iniciada', null, null, null, '{}'::jsonb
  );
  return true;
end;
$$;

-- O veiculo do frete ja passou do carregamento: o frete ja esta em Documentacao.
create or replace function private.smartflow_start_if_loaded(p_freight_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if exists (
    select 1 from public.vehicles v
    where v.current_freight_id = p_freight_id
      and private.smartflow_doc_stage_started(v.freight_stage)
  ) then
    return private.smartflow_mark_documentation_started(p_freight_id);
  end if;
  return false;
end;
$$;

-- Cria o estado do frete ativo na primeira vez que o SmartFlow o ve: a classificacao (D3) e, se o
-- caminhao ja carregou, o inicio da Documentacao. Quem chama recalcula o microstatus.
create or replace function private.smartflow_ensure_freight(p_freight_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_fleet text;
begin
  if exists (select 1 from public.freight_smartflow s where s.freight_id = p_freight_id) then
    return false;
  end if;
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found or v_freight.lifecycle_status <> 'active' then
    return false;
  end if;

  v_fleet := private.smartflow_fleet_type_of(
    v_freight.vehicle_id, v_freight.driver_id, private.smartflow_freight_trailers(v_freight)
  );
  insert into public.freight_smartflow (freight_id, tenant_id, fleet_type, fleet_type_source)
  values (p_freight_id, v_freight.tenant_id, v_fleet, 'auto')
  on conflict (freight_id) do nothing;
  if not found then
    return false;
  end if;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, null, 'frota.classificada', null, v_fleet, null,
    jsonb_build_object('tipo_frota', v_fleet)
  );
  perform private.smartflow_start_if_loaded(p_freight_id);
  return true;
end;
$$;

-- Recalcula o tipo de frota enquanto ele nao esta travado nem foi definido a mao.
create or replace function private.smartflow_recompute_fleet_type(p_freight_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_state public.freight_smartflow;
  v_freight public.freights;
  v_fleet text;
begin
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  if not found or v_state.fleet_type_locked or v_state.fleet_type_source = 'manual' then
    return v_state.fleet_type;
  end if;
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found or v_freight.lifecycle_status <> 'active' then
    return v_state.fleet_type;
  end if;

  v_fleet := private.smartflow_fleet_type_of(
    v_freight.vehicle_id, v_freight.driver_id, private.smartflow_freight_trailers(v_freight)
  );
  if v_fleet is distinct from v_state.fleet_type then
    update public.freight_smartflow
    set fleet_type = v_fleet, fleet_type_changed_at = now()
    where freight_id = p_freight_id;
    perform private.smartflow_log_event(
      v_state.tenant_id, p_freight_id, null, null, 'frota.recalculada',
      v_state.fleet_type, v_fleet, p_reason, '{}'::jsonb
    );
  end if;
  return v_fleet;
end;
$$;

-- 5. Espelho da NF-e enviada por arquivo -----------------------------------------------------

create or replace function private.smartflow_nfe_status_from_upload(p_status text)
returns text
language sql
immutable
set search_path = pg_catalog, public, private
as $$
  select case
    when lower(coalesce(p_status, '')) in ('em-conferencia', 'em_conferencia') then 'em_conferencia'
    when lower(coalesce(p_status, '')) in ('aprovado', 'aprovada') then 'aprovada'
    when lower(coalesce(p_status, '')) in ('rejeitado', 'reprovado', 'reprovada', 'rejected') then 'reprovada'
    when lower(coalesce(p_status, '')) in ('excluido', 'deleted', 'cancelado', 'cancelada') then 'cancelada'
    else 'recebida'
  end;
$$;

create or replace function private.smartflow_mirror_nfe(p_document public.freight_documents, p_removed boolean)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_status text := case
    when p_removed then 'cancelada'
    else private.smartflow_nfe_status_from_upload(p_document.status)
  end;
  v_doc public.freight_fiscal_documents;
  v_replaces uuid;
  v_id uuid;
  v_created boolean;
begin
  if p_document.kind <> 'nota_fiscal' or p_document.freight_id is null then
    return null;
  end if;
  v_created := private.smartflow_ensure_freight(p_document.freight_id);
  if not exists (select 1 from public.freight_smartflow s where s.freight_id = p_document.freight_id) then
    return null;
  end if;

  select * into v_doc
  from public.freight_fiscal_documents d
  where d.source_document_id = p_document.id and d.doc_type = 'nfe';
  if found then
    if v_doc.status is distinct from v_status then
      update public.freight_fiscal_documents
      set status = v_status,
          cancelled_at = case when v_status = 'cancelada' then now() else cancelled_at end
      where id = v_doc.id;
    end if;
    return v_doc.id;
  end if;
  if p_removed then
    if v_created then
      perform private.smartflow_refresh_doc_state(p_document.freight_id);
    end if;
    return null;
  end if;

  -- Nota nova depois de uma reprovada substitui a ultima reprovada ainda sem substituta.
  select d.id into v_replaces
  from public.freight_fiscal_documents d
  where d.freight_id = p_document.freight_id
    and d.doc_type = 'nfe'
    and d.status = 'reprovada'
    and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
  order by d.created_at desc
  limit 1;

  insert into public.freight_fiscal_documents (
    tenant_id, freight_id, doc_type, status, provider, reference, source_document_id,
    replaces_document_id, metadata, created_by
  ) values (
    p_document.tenant_id, p_document.freight_id, 'nfe', v_status, 'upload',
    private.smartflow_reference('nfe', p_document.id), p_document.id, v_replaces,
    jsonb_strip_nulls(jsonb_build_object('arquivo', p_document.file_name, 'origem', p_document.source)),
    auth.uid()
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. Gatilhos --------------------------------------------------------------------------------

create or replace function private.smartflow_on_freight_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if not private.smartflow_enabled(new.tenant_id) then
    return null;
  end if;
  if tg_op = 'INSERT' then
    if private.smartflow_ensure_freight(new.id) then
      perform private.smartflow_refresh_doc_state(new.id);
    end if;
    return null;
  end if;

  if new.lifecycle_status <> 'active' then
    if old.lifecycle_status = 'active' then
      update public.freight_smartflow
      set fleet_type_locked = true
      where freight_id = new.id and not fleet_type_locked;
    end if;
    return null;
  end if;

  if not exists (select 1 from public.freight_smartflow s where s.freight_id = new.id) then
    if private.smartflow_ensure_freight(new.id) then
      perform private.smartflow_refresh_doc_state(new.id);
    end if;
    return null;
  end if;
  if new.vehicle_id is distinct from old.vehicle_id
    or new.driver_id is distinct from old.driver_id
    or new.primary_trailer_id is distinct from old.primary_trailer_id
    or new.trailer_ids is distinct from old.trailer_ids
  then
    perform private.smartflow_recompute_fleet_type(
      new.id, 'Composição do frete mudou antes da emissão dos documentos.'
    );
  end if;
  return null;
end;
$$;

drop trigger if exists freights_smartflow_sync on public.freights;
create trigger freights_smartflow_sync
  after insert or update of vehicle_id, driver_id, primary_trailer_id, trailer_ids, lifecycle_status
  on public.freights
  for each row execute function private.smartflow_on_freight_change();

-- Mudou o cadastro (proprio ou terceiro) de cavalo, motorista ou implemento em frete ativo.
create or replace function private.smartflow_on_ownership_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight_id uuid;
  v_what text := case tg_table_name
    when 'vehicles' then 'do cavalo'
    when 'drivers' then 'do motorista'
    else 'do implemento'
  end;
begin
  if new.ownership is not distinct from old.ownership or not private.smartflow_enabled(new.tenant_id) then
    return null;
  end if;
  for v_freight_id in
    select f.id
    from public.freights f
    join public.freight_smartflow s on s.freight_id = f.id
    where f.tenant_id = new.tenant_id
      and f.lifecycle_status = 'active'
      and not s.fleet_type_locked
      and s.fleet_type_source = 'auto'
      and case tg_table_name
        when 'vehicles' then f.vehicle_id = new.id
        when 'drivers' then f.driver_id = new.id
        else new.id = any (private.smartflow_freight_trailers(f))
      end
  loop
    perform private.smartflow_recompute_fleet_type(
      v_freight_id,
      format('Cadastro %s passou a %s.', v_what,
        case new.ownership when 'terceiro' then 'terceiro' else 'frota própria' end)
    );
  end loop;
  return null;
end;
$$;

drop trigger if exists vehicles_smartflow_ownership on public.vehicles;
create trigger vehicles_smartflow_ownership
  after update of ownership on public.vehicles
  for each row execute function private.smartflow_on_ownership_change();
drop trigger if exists drivers_smartflow_ownership on public.drivers;
create trigger drivers_smartflow_ownership
  after update of ownership on public.drivers
  for each row execute function private.smartflow_on_ownership_change();
drop trigger if exists trailers_smartflow_ownership on public.trailers;
create trigger trailers_smartflow_ownership
  after update of ownership on public.trailers
  for each row execute function private.smartflow_on_ownership_change();

-- A etapa do veiculo chegou a coluna Documentacao (D27): o frete ganha o primeiro microstatus.
-- Etapa igual, veiculo sem frete ou cliente sem o modulo: sai sem tocar no SmartFlow.
create or replace function private.smartflow_on_vehicle_stage_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_started boolean;
begin
  if new.current_freight_id is null
    or (new.freight_stage is not distinct from old.freight_stage
      and new.current_freight_id is not distinct from old.current_freight_id)
    or not private.smartflow_doc_stage_started(new.freight_stage)
  then
    return null;
  end if;
  if not private.smartflow_enabled(new.tenant_id) then
    return null;
  end if;
  v_started := private.smartflow_ensure_freight(new.current_freight_id);
  if not v_started then
    v_started := private.smartflow_mark_documentation_started(new.current_freight_id);
  end if;
  if v_started then
    perform private.smartflow_refresh_doc_state(new.current_freight_id);
  end if;
  return null;
end;
$$;

drop trigger if exists vehicles_smartflow_stage on public.vehicles;
create trigger vehicles_smartflow_stage
  after update of freight_stage, current_freight_id on public.vehicles
  for each row execute function private.smartflow_on_vehicle_stage_change();

-- Nota fiscal enviada, aprovada, reprovada ou removida no TMS de hoje.
create or replace function private.smartflow_on_freight_document_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row public.freight_documents := case when tg_op = 'DELETE' then old else new end;
begin
  if v_row.kind <> 'nota_fiscal' or v_row.freight_id is null then
    return case when tg_op = 'DELETE' then old else null end;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;
  if private.smartflow_enabled(v_row.tenant_id) then
    perform private.smartflow_mirror_nfe(v_row, tg_op = 'DELETE');
  end if;
  return case when tg_op = 'DELETE' then old else null end;
end;
$$;

drop trigger if exists freight_documents_smartflow_nfe on public.freight_documents;
create trigger freight_documents_smartflow_nfe
  after insert or update of status on public.freight_documents
  for each row execute function private.smartflow_on_freight_document_change();
-- Remocao antes da chave estrangeira limpar o vinculo com o arquivo.
drop trigger if exists freight_documents_smartflow_nfe_removed on public.freight_documents;
create trigger freight_documents_smartflow_nfe_removed
  before delete on public.freight_documents
  for each row execute function private.smartflow_on_freight_document_change();

-- Documento fiscal: campos fixos, frete do mesmo cliente e data de atualizacao.
create or replace function private.smartflow_fiscal_document_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.freights f where f.id = new.freight_id and f.tenant_id = new.tenant_id
    ) then
      raise exception 'SMARTFLOW_DOCUMENT_TENANT_MISMATCH' using errcode = '23514';
    end if;
    if new.replaces_document_id is not null and not exists (
      select 1 from public.freight_fiscal_documents d
      where d.id = new.replaces_document_id
        and d.freight_id = new.freight_id
        and d.doc_type = new.doc_type
    ) then
      raise exception 'SMARTFLOW_DOCUMENT_REPLACES_INVALID' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.tenant_id is distinct from old.tenant_id
    or new.freight_id is distinct from old.freight_id
    or new.doc_type is distinct from old.doc_type
    or new.reference is distinct from old.reference
    or new.replaces_document_id is distinct from old.replaces_document_id
    or new.created_at is distinct from old.created_at
  then
    raise exception 'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists freight_fiscal_documents_guard on public.freight_fiscal_documents;
create trigger freight_fiscal_documents_guard
  before insert or update on public.freight_fiscal_documents
  for each row execute function private.smartflow_fiscal_document_guard();

-- Cada mudanca de documento vira evento e atualiza o microstatus (03, 43).
create or replace function private.smartflow_on_fiscal_document_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_details jsonb := jsonb_strip_nulls(jsonb_build_object(
    'referencia', new.reference,
    'chave', new.access_key,
    'numero', new.number,
    'protocolo', new.protocol,
    'ciot', new.ciot_code,
    'arquivo', new.metadata ->> 'arquivo',
    'origem', new.metadata ->> 'origem',
    'substitui', new.replaces_document_id,
    'erro', new.last_error_code,
    'tipo_erro', new.last_error_kind
  ));
begin
  if tg_op = 'INSERT' then
    -- Documento chegou antes de a etapa mudar: a Documentacao comeca com ele (D27).
    perform private.smartflow_mark_documentation_started(new.freight_id);
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      null, new.status, new.last_error_message, v_details
    );
  elsif new.status is distinct from old.status then
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      old.status, new.status, new.last_error_message, v_details
    );
  else
    return null;
  end if;
  perform private.smartflow_refresh_doc_state(new.freight_id);
  return null;
end;
$$;

drop trigger if exists freight_fiscal_documents_events on public.freight_fiscal_documents;
create trigger freight_fiscal_documents_events
  after insert or update on public.freight_fiscal_documents
  for each row execute function private.smartflow_on_fiscal_document_change();

-- Exigencias e confirmacao do motorista tambem mudam o microstatus.
create or replace function private.smartflow_on_state_inputs_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.doc_requirements is distinct from old.doc_requirements
    or new.driver_confirmed_at is distinct from old.driver_confirmed_at
  then
    perform private.smartflow_refresh_doc_state(new.freight_id);
  end if;
  return null;
end;
$$;

drop trigger if exists freight_smartflow_inputs on public.freight_smartflow;
create trigger freight_smartflow_inputs
  after update of doc_requirements, driver_confirmed_at on public.freight_smartflow
  for each row execute function private.smartflow_on_state_inputs_change();

drop trigger if exists freight_smartflow_set_updated_at on public.freight_smartflow;
create trigger freight_smartflow_set_updated_at
  before update on public.freight_smartflow
  for each row execute function public.set_updated_at();

-- Historico do frete leva a classificacao (01: "permanece vinculada ao historico").
create or replace function private.smartflow_history_snapshot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.fleet_type is null and new.freight_id is not null then
    select s.fleet_type into new.fleet_type
    from public.freight_smartflow s
    where s.freight_id = new.freight_id;
  end if;
  return new;
end;
$$;

drop trigger if exists freight_history_smartflow_snapshot on public.freight_history;
create trigger freight_history_smartflow_snapshot
  before insert on public.freight_history
  for each row execute function private.smartflow_history_snapshot();

-- 7. Ativacao do modulo: permissoes padrao e fretes ativos -----------------------------------

-- Fretes ativos (os que um veiculo carrega agora) ganham estado; os que ja passaram do
-- carregamento entram em Documentacao (tambem ao religar, se a etapa mudou com o modulo
-- desligado); notas ja recebidas entram como NF-e. Os eventos dessa carga saem em nome do
-- sistema, nao de quem ligou o modulo.
create or replace function private.smartflow_backfill_tenant(p_tenant_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight_id uuid;
  v_document public.freight_documents;
  v_count integer := 0;
  v_kind text := current_setting('smartflow.actor_kind', true);
  v_label text := current_setting('smartflow.actor_label', true);
begin
  perform set_config('smartflow.actor_kind', 'sistema', true);
  perform set_config('smartflow.actor_label', 'Ativação do SmartFlow', true);
  for v_freight_id in
    select f.id
    from public.freights f
    where f.tenant_id = p_tenant_id
      and f.lifecycle_status = 'active'
      and exists (select 1 from public.vehicles v where v.current_freight_id = f.id)
    order by f.created_at
  loop
    perform private.smartflow_ensure_freight(v_freight_id);
    perform private.smartflow_start_if_loaded(v_freight_id);
    for v_document in
      select fd.*
      from public.freight_documents fd
      where fd.freight_id = v_freight_id
        and fd.kind = 'nota_fiscal'
        and not exists (
          select 1 from public.freight_fiscal_documents d where d.source_document_id = fd.id
        )
      order by fd.created_at
    loop
      perform private.smartflow_mirror_nfe(v_document, false);
    end loop;
    perform private.smartflow_refresh_doc_state(v_freight_id);
    v_count := v_count + 1;
  end loop;
  perform set_config('smartflow.actor_kind', coalesce(v_kind, ''), true);
  perform set_config('smartflow.actor_label', coalesce(v_label, ''), true);
  return v_count;
end;
$$;

create or replace function private.smartflow_module_enabled_defaults()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_tenant_id uuid;
begin
  if new.enabled
    and (tg_op = 'INSERT' or old.enabled is distinct from new.enabled)
    and exists (select 1 from public.modules m where m.id = new.module_id and m.code = 'smartflow_docs')
  then
    perform private.smartflow_grant_default_permissions(new.workspace_id);
    select w.tenant_id into v_tenant_id from public.workspaces w where w.id = new.workspace_id;
    if private.smartflow_enabled(v_tenant_id) then
      perform private.smartflow_backfill_tenant(v_tenant_id);
    end if;
  end if;
  return new;
end;
$$;

-- 8. Reclassificacao auditada (01, D3) -------------------------------------------------------

create or replace function public.smartflow_reclassify_freight(
  p_freight_id uuid,
  p_fleet_type text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.freights.reclassify');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_FREIGHT_NOT_ACTIVE' using errcode = '22023';
  end if;
  if p_fleet_type is null or p_fleet_type not in ('propria', 'terceiro') then
    raise exception 'SMARTFLOW_FLEET_TYPE_INVALID' using errcode = '22023';
  end if;
  if char_length(v_reason) < 8 then
    raise exception 'SMARTFLOW_REASON_REQUIRED' using errcode = '22023';
  end if;

  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_state.fleet_type = p_fleet_type then
    raise exception 'SMARTFLOW_FLEET_TYPE_UNCHANGED' using errcode = '22023';
  end if;

  update public.freight_smartflow
  set fleet_type = p_fleet_type,
      fleet_type_source = 'manual',
      fleet_type_reason = v_reason,
      fleet_type_changed_at = now()
  where freight_id = p_freight_id;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, null, 'frota.reclassificada',
    v_state.fleet_type, p_fleet_type, v_reason,
    jsonb_build_object('travado_antes', v_state.fleet_type_locked)
  );

  return jsonb_build_object(
    'freightId', p_freight_id,
    'fleetType', p_fleet_type,
    'previousFleetType', v_state.fleet_type
  );
end;
$$;

-- 9. Acesso ----------------------------------------------------------------------------------

-- O que o usuario pode fazer no SmartFlow do workspace aberto no TMS: a tela mostra so as
-- acoes permitidas. Quem garante e o banco, em cada funcao e policy.
create or replace function public.get_smartflow_access(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_tenant_id uuid;
begin
  select w.tenant_id into v_tenant_id from public.workspaces w where w.id = p_workspace_id;
  if v_tenant_id is null or not private.can_access_tenant(v_tenant_id) then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'workspaceId', p_workspace_id,
    'tenantId', v_tenant_id,
    'moduleEnabled', private.smartflow_enabled(v_tenant_id),
    'permissions', coalesce((
      select jsonb_agg(p.code order by p.code)
      from public.permissions p
      join public.modules m on m.id = p.module_id
      where m.code = 'smartflow_docs'
        and p.active
        and private.smartflow_can(v_tenant_id, p.code)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_smartflow_access(uuid) from public, anon;
grant execute on function public.get_smartflow_access(uuid) to authenticated;

-- Clientes com o modulo ligado em que o usuario tem a permissao (null: basta acessar a frota).
-- Avaliada uma vez por consulta nas policies, pelo (select ...).
create or replace function private.smartflow_tenants_with(p_permission_code text)
returns uuid[]
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select coalesce(array_agg(distinct w.tenant_id), '{}'::uuid[])
  from public.workspaces w
  where private.tenant_has_module(w.tenant_id, 'smartflow_docs')
    and (
      private.is_platform_user()
      or (p_permission_code is null and w.tenant_id = any (private.fleet_enabled_tenants()))
      or (p_permission_code is not null and private.has_permission(w.id, p_permission_code))
    );
$$;

revoke all on function private.smartflow_fleet_type_of(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function private.smartflow_freight_trailers(public.freights) from public, anon, authenticated;
revoke all on function private.smartflow_reference(text, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_stream_status(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_doc_stage_started(text) from public, anon, authenticated;
revoke all on function private.smartflow_compute_doc_state(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_log_event(uuid, uuid, uuid, text, text, text, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function private.smartflow_refresh_doc_state(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_mark_documentation_started(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_start_if_loaded(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_ensure_freight(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_recompute_fleet_type(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_status_from_upload(text) from public, anon, authenticated;
revoke all on function private.smartflow_mirror_nfe(public.freight_documents, boolean) from public, anon, authenticated;
revoke all on function private.smartflow_backfill_tenant(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_tenants_with(text) from public, anon;
grant execute on function private.smartflow_tenants_with(text) to authenticated;

revoke all on function public.smartflow_reclassify_freight(uuid, text, text) from public, anon;
grant execute on function public.smartflow_reclassify_freight(uuid, text, text) to authenticated;

alter table public.freight_smartflow enable row level security;
alter table public.freight_fiscal_documents enable row level security;
alter table public.freight_fiscal_attempts enable row level security;
alter table public.freight_document_events enable row level security;

revoke all on table public.freight_smartflow, public.freight_fiscal_documents,
  public.freight_fiscal_attempts, public.freight_document_events
  from public, anon, authenticated;
grant select on table public.freight_smartflow, public.freight_fiscal_documents,
  public.freight_fiscal_attempts, public.freight_document_events
  to authenticated;
grant select, insert, update, delete on table public.freight_smartflow,
  public.freight_fiscal_documents, public.freight_fiscal_attempts, public.freight_document_events
  to service_role;

drop policy if exists freight_smartflow_read on public.freight_smartflow;
create policy freight_smartflow_read on public.freight_smartflow
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with(null))::uuid[]));

drop policy if exists freight_fiscal_documents_read on public.freight_fiscal_documents;
create policy freight_fiscal_documents_read on public.freight_fiscal_documents
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

drop policy if exists freight_document_events_read on public.freight_document_events;
create policy freight_document_events_read on public.freight_document_events
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

drop policy if exists freight_fiscal_attempts_read on public.freight_fiscal_attempts;
create policy freight_fiscal_attempts_read on public.freight_fiscal_attempts
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.audit.read'))::uuid[]));

-- Tempo real: o Kanban e o detalhe acompanham sem recarregar.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['freight_smartflow', 'freight_fiscal_documents', 'freight_document_events'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;

-- Cliente que ja estiver com o modulo ligado quando esta migration chegar.
do $$
declare
  v_tenant_id uuid;
begin
  for v_tenant_id in select t.id from public.tenants t loop
    if private.smartflow_enabled(v_tenant_id) then
      perform private.smartflow_backfill_tenant(v_tenant_id);
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';

commit;
