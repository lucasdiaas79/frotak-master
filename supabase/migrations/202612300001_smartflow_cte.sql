-- SmartFlow documental · Onda 4: CT-e pela Focus NF (demandas 11 a 19).
--
-- 11 e 12: a conferencia e o mapeador ficam no TMS (domain/cteMapping.ts); o banco guarda o que foi
--          enviado, a origem de cada campo e a impressao do que o operador conferiu.
-- 13: smartflow_cte_begin abre a emissao com trava por frete (D8): um CT-e aberto por frete, a
--     mesma referencia em toda nova tentativa do mesmo documento. So o servidor do TMS chama.
-- 14 e 15: smartflow_cte_apply aplica o que a Focus respondeu (consulta, aviso ou emissao), sem
--     voltar atras; smartflow_cte_due entrega ao agendador os documentos vencidos, com espera
--     crescente (D10); smartflow_cte_webhook registra cada aviso uma vez so.
-- 16: rejeicao guarda codigo e mensagem; nova tentativa usa os dados corrigidos e mantem as
--     tentativas anteriores (freight_fiscal_attempts, somente inclusao).
-- 17: XML e DACTE copiados para o armazenamento do cliente, com hash (D11).
-- 18: cancelamento com justificativa de 15 a 255 caracteres, so de CT-e autorizado.
-- 19: carta de correcao so nos campos permitidos, com a sequencia da SEFAZ (ate 20).
--
-- As funcoes de escrita sao so da service_role: o servidor do TMS confere a sessao e a permissao
-- do usuario (smartflow_action_actor) e passa quem agiu; o banco grava o autor na timeline.

begin;

-- 1. Colunas, indices e tabelas -----------------------------------------------------------------

alter table public.freight_fiscal_documents
  add column if not exists sync_due_at timestamptz,
  add column if not exists sync_attempts integer not null default 0,
  add column if not exists last_synced_at timestamptz,
  add column if not exists last_sync_source text,
  add column if not exists cancel_reason text,
  add column if not exists cancel_xml_storage_path text,
  add column if not exists cancel_xml_sha256 text;

alter table public.freight_fiscal_documents
  drop constraint if exists freight_fiscal_documents_sync_chk;
alter table public.freight_fiscal_documents
  add constraint freight_fiscal_documents_sync_chk check (
    sync_attempts >= 0
    and (last_sync_source is null
      or last_sync_source in ('emissao', 'aviso', 'agendada', 'operador', 'cancelamento'))
    and (cancel_reason is null or char_length(cancel_reason) between 15 and 255)
  );

create index if not exists freight_fiscal_documents_sync_due_idx
  on public.freight_fiscal_documents (sync_due_at)
  where sync_due_at is not null;

-- Um CT-e aberto por frete: a nova tentativa reaproveita o documento (e a referencia); so depois de
-- cancelado ou denegado nasce outro, que aponta o anterior (D8).
create unique index if not exists freight_fiscal_documents_open_cte_uidx
  on public.freight_fiscal_documents (freight_id)
  where doc_type = 'cte' and status in ('pendente', 'processando', 'autorizado', 'rejeitado');

create index if not exists freight_fiscal_documents_reference_idx
  on public.freight_fiscal_documents (reference);

-- Avisos cadastrados na Focus (gatilho "cte"), um por espaco de trabalho, ambiente e evento.
create table if not exists public.smartflow_focus_hooks (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  environment text not null,
  event text not null,
  hook_id text not null,
  url text not null,
  cnpj text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, environment, event),
  constraint smartflow_focus_hooks_environment_chk check (environment in ('homologacao', 'producao')),
  constraint smartflow_focus_hooks_event_chk check (event in ('cte', 'mdfe')),
  constraint smartflow_focus_hooks_id_chk check (hook_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint smartflow_focus_hooks_url_chk check (url ~ '^https?://' and char_length(url) <= 300),
  constraint smartflow_focus_hooks_cnpj_chk check (cnpj ~ '^[0-9A-Z]{14}$'),
  constraint smartflow_focus_hooks_tenant_workspace_fk
    foreign key (tenant_id, workspace_id) references public.workspaces (tenant_id, id)
);

alter table public.smartflow_focus_hooks enable row level security;
revoke all on table public.smartflow_focus_hooks from public, anon, authenticated;
grant select, insert, update, delete on table public.smartflow_focus_hooks to service_role;

-- Cartas de correcao do CT-e (19). O pedido nasce "processando" e fecha autorizada ou rejeitada.
create table if not exists public.freight_fiscal_corrections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  document_id uuid not null references public.freight_fiscal_documents(id) on delete restrict,
  field text not null,
  field_label text not null,
  new_value text not null,
  status text not null default 'processando',
  sequence integer,
  sefaz_status text,
  message text,
  xml_storage_path text,
  xml_sha256 text,
  correlation_id uuid,
  requested_by uuid,
  requested_by_label text,
  -- clock_timestamp: cartas pedidas na mesma transacao ficam em ordem.
  requested_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  constraint freight_fiscal_corrections_status_chk check (status in ('processando', 'autorizada', 'rejeitada')),
  constraint freight_fiscal_corrections_field_chk check (field ~ '^[a-z_]{3,60}$'),
  constraint freight_fiscal_corrections_value_chk check (char_length(new_value) between 1 and 1000),
  constraint freight_fiscal_corrections_sequence_chk check (sequence is null or sequence between 1 and 99),
  constraint freight_fiscal_corrections_message_chk check (message is null or char_length(message) <= 1000)
);

create index if not exists freight_fiscal_corrections_document_idx
  on public.freight_fiscal_corrections (document_id, requested_at);
create unique index if not exists freight_fiscal_corrections_sequence_uidx
  on public.freight_fiscal_corrections (document_id, sequence) where sequence is not null;
-- Uma carta por vez em cada CT-e: a sequencia e da SEFAZ.
create unique index if not exists freight_fiscal_corrections_open_uidx
  on public.freight_fiscal_corrections (document_id) where status = 'processando';

-- Pedido e valor nao mudam depois de criados; carta nao se apaga.
create or replace function private.smartflow_correction_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public, private
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'SMARTFLOW_HISTORY_IMMUTABLE:%', tg_table_name using errcode = '42501';
  end if;
  if new.tenant_id is distinct from old.tenant_id
    or new.freight_id is distinct from old.freight_id
    or new.document_id is distinct from old.document_id
    or new.field is distinct from old.field
    or new.new_value is distinct from old.new_value
    or new.requested_by is distinct from old.requested_by
    or new.requested_at is distinct from old.requested_at
    or (old.status <> 'processando' and new.status is distinct from old.status)
  then
    raise exception 'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists freight_fiscal_corrections_guard on public.freight_fiscal_corrections;
create trigger freight_fiscal_corrections_guard
  before update or delete on public.freight_fiscal_corrections
  for each row execute function private.smartflow_correction_guard();
drop trigger if exists freight_fiscal_corrections_no_truncate on public.freight_fiscal_corrections;
create trigger freight_fiscal_corrections_no_truncate
  before truncate on public.freight_fiscal_corrections
  for each statement execute function private.smartflow_block_history_change();

alter table public.freight_fiscal_corrections enable row level security;
revoke all on table public.freight_fiscal_corrections from public, anon, authenticated;
grant select on table public.freight_fiscal_corrections to authenticated;
grant select, insert, update on table public.freight_fiscal_corrections to service_role;

drop policy if exists freight_fiscal_corrections_read on public.freight_fiscal_corrections;
create policy freight_fiscal_corrections_read on public.freight_fiscal_corrections
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

-- 2. Autor das acoes do servidor ----------------------------------------------------------------

-- Mesma funcao da Onda 1, agora tambem com o usuario informado pelo servidor do TMS
-- (smartflow.actor_user_id): a chamada vem com a service_role, sem auth.uid().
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
  v_user uuid := coalesce(
    auth.uid(),
    nullif(current_setting('smartflow.actor_user_id', true), '')::uuid
  );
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

-- Quem age na transacao: o usuario que o servidor conferiu, ou a propria Focus NF (aviso e
-- consulta agendada).
create or replace function private.smartflow_server_actor(p_actor uuid, p_correlation uuid default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  perform set_config('smartflow.actor_user_id', coalesce(p_actor::text, ''), true);
  perform set_config('smartflow.actor_kind', case when p_actor is null then 'integracao' else 'usuario' end, true);
  perform set_config('smartflow.actor_label',
    case when p_actor is null then 'Focus NF' else coalesce(private.smartflow_user_label(p_actor), 'Usuário') end,
    true);
  perform set_config('smartflow.integration', 'focus_nfe', true);
  perform set_config('smartflow.correlation_id', coalesce(p_correlation::text, ''), true);
  perform set_config('smartflow.message', '', true);
end;
$$;

-- Espera da consulta seguinte de um CT-e em processamento (D10): 15 s na primeira, depois 1, 2, 4,
-- 8, 16 e 30 minutos.
create or replace function private.smartflow_cte_backoff(p_attempts integer)
returns interval
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when coalesce(p_attempts, 0) <= 0 then interval '15 seconds'
    when p_attempts = 1 then interval '1 minute'
    when p_attempts = 2 then interval '2 minutes'
    when p_attempts = 3 then interval '4 minutes'
    when p_attempts = 4 then interval '8 minutes'
    when p_attempts = 5 then interval '16 minutes'
    else interval '30 minutes'
  end;
$$;

-- Campos que a carta de correcao pode mudar (19), com o tamanho maximo. Mesma lista do TMS
-- (domain/cteCorrection.ts). Fora dela: valores, impostos, quantidades, partes (documento, nome e
-- inscricao), datas, CFOP, municipios do percurso e emitente.
create or replace function private.smartflow_cte_correction_field(p_field text)
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_field
    when 'observacao' then '{"label": "Observações", "max": 1000}'::jsonb
    when 'produto_predominante' then '{"label": "Produto predominante", "max": 60}'::jsonb
    when 'outras_caracteristicas_carga' then '{"label": "Outras características da carga", "max": 30}'::jsonb
    when 'natureza_operacao' then '{"label": "Natureza da operação", "max": 60}'::jsonb
    when 'logradouro_remetente' then '{"label": "Logradouro do remetente", "max": 60}'::jsonb
    when 'numero_remetente' then '{"label": "Número do remetente", "max": 60}'::jsonb
    when 'complemento_remetente' then '{"label": "Complemento do remetente", "max": 60}'::jsonb
    when 'bairro_remetente' then '{"label": "Bairro do remetente", "max": 60}'::jsonb
    when 'cep_remetente' then '{"label": "CEP do remetente", "max": 8}'::jsonb
    when 'telefone_remetente' then '{"label": "Telefone do remetente", "max": 14}'::jsonb
    when 'logradouro_destinatario' then '{"label": "Logradouro do destinatário", "max": 60}'::jsonb
    when 'numero_destinatario' then '{"label": "Número do destinatário", "max": 60}'::jsonb
    when 'complemento_destinatario' then '{"label": "Complemento do destinatário", "max": 60}'::jsonb
    when 'bairro_destinatario' then '{"label": "Bairro do destinatário", "max": 60}'::jsonb
    when 'cep_destinatario' then '{"label": "CEP do destinatário", "max": 8}'::jsonb
    when 'telefone_destinatario' then '{"label": "Telefone do destinatário", "max": 14}'::jsonb
    else null
  end;
$$;

-- CT-e que vale no frete: o mais recente nao substituido.
create or replace function private.smartflow_current_cte(p_freight_id uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select d.id
  from public.freight_fiscal_documents d
  where d.freight_id = p_freight_id
    and d.doc_type = 'cte'
    and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
  order by d.created_at desc, d.id desc
  limit 1;
$$;

-- 3. Sessao e permissao (usuario) ---------------------------------------------------------------

-- O servidor do TMS chama com a sessao do usuario antes de agir: confere o modulo e a permissao no
-- cliente do frete e devolve quem e o usuario, para o servidor gravar o autor.
create or replace function public.smartflow_action_actor(p_freight_id uuid, p_permission text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
begin
  if auth.uid() is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_permission is null or p_permission not in (
    'smartflow.documents.read', 'smartflow.documents.issue', 'smartflow.documents.correct',
    'smartflow.documents.cancel'
  ) then
    raise exception 'SMARTFLOW_PERMISSION_DENIED:%', coalesce(p_permission, '') using errcode = '42501';
  end if;
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, p_permission);
  return jsonb_build_object(
    'userId', auth.uid(),
    'label', coalesce(private.smartflow_user_label(auth.uid()), 'Usuário'),
    'tenantId', v_freight.tenant_id,
    'freightId', v_freight.id
  );
end;
$$;

-- 4. Focus NF do cliente (servidor) --------------------------------------------------------------

-- Configuracao, envelopes dos tokens (cifrados pelo Central, D29) e avisos cadastrados. O servidor
-- abre o envelope com a chave do servidor; nada disso vai para a tela.
create or replace function public.smartflow_focus_access(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
  v_integration public.workspace_integrations;
  v_credentials jsonb;
begin
  select * into v_integration
  from public.workspace_integrations i
  where i.workspace_id = v_workspace and i.provider = 'focus_nfe';
  select c.credentials into v_credentials
  from public.workspace_integration_credentials c
  where c.integration_id = v_integration.id;
  return jsonb_build_object(
    'tenantId', p_tenant_id,
    'workspaceId', v_workspace,
    'moduleEnabled', private.smartflow_enabled(p_tenant_id),
    'configured', v_integration.id is not null,
    'status', v_integration.status,
    'environment', v_integration.config ->> 'environment',
    'ready', v_integration.id is not null and private.smartflow_integration_ready(
      'focus_nfe', v_integration.config, coalesce(v_credentials, '{}'::jsonb)),
    'tokens', jsonb_strip_nulls(jsonb_build_object(
      'homologacao', v_credentials -> 'token_homologacao',
      'producao', v_credentials -> 'token_producao'
    )),
    'emitterCnpj', (select s.cnpj from public.smartflow_fiscal_settings s where s.workspace_id = v_workspace),
    'hooks', coalesce((
      select jsonb_object_agg(h.environment || ':' || h.event, jsonb_build_object(
        'id', h.hook_id, 'url', h.url, 'cnpj', h.cnpj))
      from public.smartflow_focus_hooks h where h.workspace_id = v_workspace
    ), '{}'::jsonb)
  );
end;
$$;

create or replace function public.smartflow_focus_save_hook(
  p_tenant_id uuid,
  p_environment text,
  p_event text,
  p_hook_id text,
  p_url text,
  p_cnpj text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
begin
  insert into public.smartflow_focus_hooks (workspace_id, tenant_id, environment, event, hook_id, url, cnpj)
  values (v_workspace, p_tenant_id, p_environment, p_event, p_hook_id, p_url, p_cnpj)
  on conflict (workspace_id, environment, event) do update
    set hook_id = excluded.hook_id, url = excluded.url, cnpj = excluded.cnpj, created_at = now();
end;
$$;

-- 5. Emissao (13) --------------------------------------------------------------------------------

-- Abre o envio: confere a ordem dos documentos, a integracao e o CT-e aberto do frete, e grava o
-- que vai sair. Novo envio do mesmo documento (pendente ou rejeitado) usa a mesma referencia: se a
-- tentativa anterior chegou a autorizar, a Focus responde 409 e o servidor consulta (D8).
create or replace function public.smartflow_cte_begin(
  p_freight_id uuid,
  p_actor uuid,
  p_payload jsonb,
  p_origins jsonb,
  p_fingerprint text,
  p_environment text,
  p_correlation uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_focus jsonb;
  v_doc public.freight_fiscal_documents;
  v_id uuid;
  v_previous text;
  v_reused boolean := false;
  v_nfe text;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_CTE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or p_payload ->> 'modal' is distinct from '01'
    or jsonb_typeof(p_payload -> 'nfes') is distinct from 'array'
    or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{8,64}$'
    or p_environment is null or p_environment not in ('homologacao', 'producao')
    or (p_origins is not null and jsonb_typeof(p_origins) <> 'object')
  then
    raise exception 'SMARTFLOW_CTE_PAYLOAD_INVALID' using errcode = '22023';
  end if;

  -- Trava por frete: dois cliques ou duas pessoas nao abrem dois envios (D8).
  perform pg_advisory_xact_lock(hashtextextended('smartflow:cte:' || p_freight_id::text, 0));

  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  if coalesce((v_state.doc_requirements ->> 'cte')::boolean, true) = false then
    raise exception 'SMARTFLOW_CTE_NOT_REQUIRED' using errcode = '22023';
  end if;
  if coalesce((v_state.doc_requirements ->> 'nfe')::boolean, true) then
    v_nfe := private.smartflow_stream_status(p_freight_id, 'nfe');
    if v_nfe <> 'aprovada' then
      raise exception 'SMARTFLOW_CTE_NFE_PENDING' using errcode = '22023';
    end if;
  end if;

  v_focus := public.smartflow_focus_access(v_freight.tenant_id);
  if not coalesce((v_focus ->> 'ready')::boolean, false) or v_focus ->> 'status' <> 'active'
    or v_focus ->> 'environment' is distinct from p_environment
  then
    raise exception 'SMARTFLOW_CTE_FOCUS_NOT_READY' using errcode = '22023';
  end if;

  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_cte(p_freight_id)
  for update;
  if v_doc.status = 'processando' then
    raise exception 'SMARTFLOW_CTE_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.status = 'autorizado' then
    raise exception 'SMARTFLOW_CTE_ALREADY_AUTHORIZED' using errcode = '22023';
  end if;

  perform private.smartflow_server_actor(p_actor, p_correlation);
  if v_doc.id is not null and v_doc.status in ('pendente', 'rejeitado') then
    v_reused := true;
    v_previous := v_doc.status;
    v_id := v_doc.id;
    update public.freight_fiscal_documents
    set status = 'processando',
        provider = 'focus_nfe',
        environment = p_environment,
        issuer_cnpj = p_payload ->> 'cnpj_emitente',
        issued_at = now(),
        sent_payload = p_payload,
        last_error_code = null,
        last_error_message = null,
        last_error_kind = null,
        sync_due_at = now() + interval '2 minutes',
        sync_attempts = 0,
        metadata = metadata || jsonb_build_object(
          'origens', coalesce(p_origins, '{}'::jsonb),
          'impressao', p_fingerprint,
          'envio', jsonb_build_object('por', p_actor, 'em', now(), 'correlacao', p_correlation),
          'focus', null,
          'erros', '[]'::jsonb
        )
    where id = v_id;
  else
    v_id := gen_random_uuid();
    insert into public.freight_fiscal_documents (
      id, tenant_id, freight_id, doc_type, status, provider, environment, reference, issuer_cnpj,
      issued_at, sent_payload, replaces_document_id, sync_due_at, metadata, created_by
    ) values (
      v_id, v_freight.tenant_id, p_freight_id, 'cte', 'processando', 'focus_nfe', p_environment,
      private.smartflow_reference('cte', v_id), p_payload ->> 'cnpj_emitente', now(), p_payload,
      case when v_doc.id is not null then v_doc.id end,
      now() + interval '2 minutes',
      jsonb_build_object(
        'origens', coalesce(p_origins, '{}'::jsonb),
        'impressao', p_fingerprint,
        'envio', jsonb_build_object('por', p_actor, 'em', now(), 'correlacao', p_correlation)
      ),
      p_actor
    );
  end if;

  select * into v_doc from public.freight_fiscal_documents where id = v_id;
  return jsonb_build_object(
    'documentId', v_doc.id,
    'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id,
    'reference', v_doc.reference,
    'environment', v_doc.environment,
    'reused', v_reused,
    'previousStatus', v_previous
  );
end;
$$;

-- Tentativa de chamada a Focus NF (44): o que foi e o que voltou, somente inclusao.
create or replace function public.smartflow_cte_attempt(p_document_id uuid, p_actor uuid, p_attempt jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_id uuid;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into public.freight_fiscal_attempts (
    tenant_id, freight_id, document_id, provider, operation, environment, correlation_id,
    http_method, endpoint, request_body, response_status, response_body, outcome, error_code,
    error_message, latency_ms, started_at, finished_at, created_by
  ) values (
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'focus_nfe',
    coalesce(nullif(p_attempt ->> 'operation', ''), 'consulta'),
    coalesce(nullif(p_attempt ->> 'environment', ''), v_doc.environment),
    coalesce(nullif(p_attempt ->> 'correlationId', '')::uuid, gen_random_uuid()),
    left(p_attempt ->> 'method', 10),
    left(p_attempt ->> 'endpoint', 300),
    p_attempt -> 'request',
    nullif(p_attempt ->> 'status', '')::integer,
    p_attempt -> 'response',
    coalesce(nullif(p_attempt ->> 'outcome', ''), 'erro_tecnico'),
    left(p_attempt ->> 'errorCode', 80),
    left(p_attempt ->> 'errorMessage', 1000),
    greatest(0, coalesce(nullif(p_attempt ->> 'latencyMs', '')::integer, 0)),
    coalesce(nullif(p_attempt ->> 'startedAt', '')::timestamptz, now()),
    coalesce(nullif(p_attempt ->> 'finishedAt', '')::timestamptz, now()),
    p_actor
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. Resultado da Focus (13 a 17) ---------------------------------------------------------------

-- Aplica a situacao oficial (consulta, aviso ou resposta da emissao). Nunca volta atras: consulta
-- velha de "processando" nao desfaz um CT-e autorizado; CT-e cancelado ou denegado nao muda mais.
-- p_result: status (processando, autorizado, rejeitado, denegado, cancelado, pendente),
-- accessKey, number, series, protocol, issuedAt, authorizedAt, cancelledAt, sefazStatus,
-- sefazMessage, errors, errorCode, errorMessage, errorKind, files {xml, dacte, cancelXml},
-- cancelRefused {sefazStatus, sefazMessage}.
create or replace function public.smartflow_cte_apply(
  p_document_id uuid,
  p_result jsonb,
  p_source text,
  p_actor uuid default null,
  p_correlation uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_next text := p_result ->> 'status';
  v_apply boolean;
  v_files jsonb;
  v_need_files boolean;
  v_key text := nullif(regexp_replace(coalesce(p_result ->> 'accessKey', ''), '[^0-9]', '', 'g'), '');
  v_message text;
  v_previous text;
  v_observed timestamptz := nullif(p_result ->> 'observedAt', '')::timestamptz;
begin
  if p_source is null or p_source not in ('emissao', 'aviso', 'agendada', 'operador', 'cancelamento') then
    raise exception 'SMARTFLOW_CTE_SOURCE_INVALID' using errcode = '22023';
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_next is null or v_next not in ('processando', 'autorizado', 'rejeitado', 'denegado', 'cancelado', 'pendente') then
    raise exception 'SMARTFLOW_CTE_RESULT_INVALID' using errcode = '22023';
  end if;
  if v_key is not null and v_key !~ '^[0-9]{44}$' then
    v_key := null;
  end if;

  v_previous := v_doc.status;
  -- Reenvio passa por smartflow_cte_begin (que poe "processando"); daqui o rejeitado so sai para
  -- uma situacao final. Resposta observada antes do envio atual e de uma tentativa anterior.
  v_apply := case v_doc.status
    when 'processando' then true
    when 'pendente' then v_next <> 'pendente'
    when 'rejeitado' then v_next in ('autorizado', 'denegado', 'rejeitado')
    when 'autorizado' then v_next in ('autorizado', 'cancelado')
    else false
  end;
  if v_apply and v_observed is not null and v_doc.issued_at is not null and v_observed < v_doc.issued_at
    and v_next in ('processando', 'rejeitado', 'pendente')
  then
    v_apply := false;
  end if;

  perform private.smartflow_server_actor(p_actor, p_correlation);
  if v_apply then
    v_message := nullif(btrim(coalesce(p_result ->> 'errorMessage', p_result ->> 'sefazMessage', '')), '');
    if v_next = 'cancelado' and coalesce(v_doc.cancel_reason, v_doc.metadata -> 'cancelamento' ->> 'motivo') is not null then
      perform set_config('smartflow.message',
        'Motivo: ' || coalesce(v_doc.cancel_reason, v_doc.metadata -> 'cancelamento' ->> 'motivo'), true);
    end if;
    update public.freight_fiscal_documents d
    set status = v_next,
        cancel_reason = case when v_next = 'cancelado' and d.cancel_reason is null
            and char_length(coalesce(d.metadata -> 'cancelamento' ->> 'motivo', '')) between 15 and 255
          then d.metadata -> 'cancelamento' ->> 'motivo' else d.cancel_reason end,
        access_key = case when v_next in ('autorizado', 'cancelado', 'denegado') then coalesce(v_key, d.access_key) else d.access_key end,
        number = coalesce(nullif(p_result ->> 'number', ''), d.number),
        series = coalesce(nullif(p_result ->> 'series', ''), d.series),
        protocol = case when v_next in ('autorizado', 'cancelado', 'denegado')
          then coalesce(nullif(p_result ->> 'protocol', ''), d.protocol) else d.protocol end,
        issued_at = coalesce(nullif(p_result ->> 'issuedAt', '')::timestamptz, d.issued_at),
        authorized_at = case when v_next in ('autorizado', 'cancelado')
          then coalesce(d.authorized_at, nullif(p_result ->> 'authorizedAt', '')::timestamptz, now())
          else d.authorized_at end,
        cancelled_at = case when v_next = 'cancelado'
          then coalesce(d.cancelled_at, nullif(p_result ->> 'cancelledAt', '')::timestamptz, now())
          else d.cancelled_at end,
        last_error_code = case when v_next in ('rejeitado', 'denegado', 'pendente')
          then left(coalesce(nullif(p_result ->> 'errorCode', ''), nullif(p_result ->> 'sefazStatus', '')), 40)
          else null end,
        last_error_message = case when v_next in ('rejeitado', 'denegado', 'pendente') then left(v_message, 1000) else null end,
        last_error_kind = case when v_next in ('rejeitado', 'denegado') then coalesce(nullif(p_result ->> 'errorKind', ''), 'negocio')
          when v_next = 'pendente' then 'tecnico' else null end,
        metadata = d.metadata || jsonb_strip_nulls(jsonb_build_object(
          'focus', jsonb_strip_nulls(jsonb_build_object(
            'statusSefaz', p_result ->> 'sefazStatus',
            'mensagemSefaz', p_result ->> 'sefazMessage'
          )),
          'erros', case when v_next in ('rejeitado', 'denegado') then coalesce(p_result -> 'errors', '[]'::jsonb) end,
          'arquivosFocus', case when p_result ? 'files' then coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || jsonb_strip_nulls(p_result -> 'files') end
        )),
        sync_attempts = case when v_next = 'processando' and p_source <> 'emissao' then d.sync_attempts + 1
          when v_next = 'processando' then d.sync_attempts else 0 end,
        sync_due_at = case when v_next = 'processando'
          then now() + private.smartflow_cte_backoff(case when p_source = 'emissao' then 0 else d.sync_attempts + 1 end)
          else null end,
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end
    where d.id = p_document_id;
  else
    update public.freight_fiscal_documents d
    set last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        metadata = case when p_result ? 'files' and v_doc.status in ('autorizado', 'cancelado')
          then d.metadata || jsonb_build_object('arquivosFocus',
            coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || jsonb_strip_nulls(p_result -> 'files'))
          else d.metadata end
    where d.id = p_document_id;
  end if;

  -- Cancelamento recusado na Focus (situacao erro_cancelamento): o CT-e continua autorizado.
  if p_result ? 'cancelRefused' and v_doc.status = 'autorizado' then
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object('cancelamento', coalesce(d.metadata -> 'cancelamento', '{}'::jsonb)
      || jsonb_build_object('situacao', 'recusado', 'statusSefaz', p_result -> 'cancelRefused' ->> 'sefazStatus',
        'mensagem', p_result -> 'cancelRefused' ->> 'sefazMessage'))
    where d.id = p_document_id;
  end if;

  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  v_files := coalesce(v_doc.metadata -> 'arquivosFocus', '{}'::jsonb);
  v_need_files := (v_doc.status in ('autorizado', 'cancelado')
      and ((v_doc.xml_storage_path is null and v_files ? 'xml') or (v_doc.pdf_storage_path is null and v_files ? 'dacte')))
    or (v_doc.status = 'cancelado' and v_doc.cancel_xml_storage_path is null and v_files ? 'cancelXml');
  if v_need_files and v_doc.sync_due_at is null then
    update public.freight_fiscal_documents set sync_due_at = now() + interval '1 minute' where id = p_document_id;
  end if;

  if p_source = 'operador' then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte', 'cte.consultado', null, v_doc.status, null,
      jsonb_build_object('referencia', v_doc.reference, 'situacao', v_doc.status, 'mudou', v_doc.status is distinct from v_previous)
    );
  end if;

  return jsonb_build_object(
    'documentId', v_doc.id,
    'status', v_doc.status,
    'applied', v_apply,
    'needFiles', v_need_files,
    'files', v_files,
    'reference', v_doc.reference,
    'environment', v_doc.environment,
    'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id
  );
end;
$$;

-- Arquivos copiados para o armazenamento do cliente (17, D11). p_files: xml, pdf e cancelXml, cada um
-- com path e sha256; failed: a copia falhou e o agendador tenta de novo.
create or replace function public.smartflow_cte_set_files(p_document_id uuid, p_files jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_saved text[] := '{}';
  v_failed boolean;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.smartflow_server_actor(null, null);
  v_failed := coalesce((p_files ->> 'failed')::boolean, false);

  if v_doc.xml_storage_path is null and p_files -> 'xml' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'XML');
  end if;
  if v_doc.pdf_storage_path is null and p_files -> 'pdf' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'DACTE');
  end if;
  if v_doc.cancel_xml_storage_path is null and p_files -> 'cancelXml' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'XML do cancelamento');
  end if;

  update public.freight_fiscal_documents d
  set xml_storage_path = coalesce(d.xml_storage_path, p_files -> 'xml' ->> 'path'),
      xml_sha256 = coalesce(d.xml_sha256, p_files -> 'xml' ->> 'sha256'),
      pdf_storage_path = coalesce(d.pdf_storage_path, p_files -> 'pdf' ->> 'path'),
      pdf_sha256 = coalesce(d.pdf_sha256, p_files -> 'pdf' ->> 'sha256'),
      cancel_xml_storage_path = coalesce(d.cancel_xml_storage_path, p_files -> 'cancelXml' ->> 'path'),
      cancel_xml_sha256 = coalesce(d.cancel_xml_sha256, p_files -> 'cancelXml' ->> 'sha256'),
      -- Copia que falhou volta para a fila com espera crescente; depois de 12 tentativas (umas
      -- quatro horas) para, e "Consultar agora" tenta de novo.
      sync_due_at = case
        when d.status = 'processando' then d.sync_due_at
        when v_failed and d.sync_attempts + 1 < 12 then now() + private.smartflow_cte_backoff(d.sync_attempts + 1)
        else null end,
      sync_attempts = case
        when d.status = 'processando' then d.sync_attempts
        when v_failed then d.sync_attempts + 1
        else 0 end,
      metadata = case when v_failed
        then d.metadata || jsonb_build_object('arquivosErro', jsonb_build_object(
          'em', now(), 'mensagem', left(coalesce(p_files ->> 'message', 'Falha ao copiar os arquivos da Focus NF.'), 300)))
        else d.metadata - 'arquivosErro' end
  where d.id = p_document_id;

  if cardinality(v_saved) > 0 then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte', 'cte.arquivos_guardados', null, null,
      array_to_string(v_saved, ', ') || ' guardado' || case when cardinality(v_saved) > 1 then 's' else '' end
        || ' no armazenamento do cliente.',
      jsonb_build_object('arquivos', to_jsonb(v_saved), 'referencia', v_doc.reference),
      'cte:' || v_doc.id || ':arquivos:' || array_to_string(v_saved, '+')
    );
  end if;
  return jsonb_build_object('saved', to_jsonb(v_saved), 'retry', v_failed);
end;
$$;

-- Documentos vencidos para o agendador (D10): CT-e em processamento e arquivos ainda nao copiados.
-- Quem pega ganha 2 minutos de folga, para duas chamadas ao mesmo tempo nao consultarem duas vezes.
create or replace function public.smartflow_cte_due(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids
  from (
    select d.id
    from public.freight_fiscal_documents d
    where d.doc_type = 'cte'
      and d.provider = 'focus_nfe'
      and d.sync_due_at is not null
      and d.sync_due_at <= now()
    order by d.sync_due_at
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  ) due;

  update public.freight_fiscal_documents
  set sync_due_at = now() + interval '2 minutes'
  where id = any (v_ids);

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'documentId', d.id, 'tenantId', d.tenant_id, 'freightId', d.freight_id,
      'reference', d.reference, 'environment', d.environment, 'status', d.status,
      'files', coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb),
      'hasXml', d.xml_storage_path is not null, 'hasPdf', d.pdf_storage_path is not null,
      'hasCancelXml', d.cancel_xml_storage_path is not null
    ) order by d.sync_due_at)
    from public.freight_fiscal_documents d where d.id = any (v_ids)
  ), '[]'::jsonb);
end;
$$;

-- Consulta que nao conseguiu falar com a Focus (fora do ar, limite): tenta de novo com espera
-- crescente, sem mudar a situacao do CT-e.
create or replace function public.smartflow_cte_reschedule(p_document_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_due timestamptz;
begin
  update public.freight_fiscal_documents d
  set sync_attempts = d.sync_attempts + 1,
      sync_due_at = now() + private.smartflow_cte_backoff(d.sync_attempts + 1)
  where d.id = p_document_id and d.doc_type = 'cte' and d.sync_due_at is not null
  returning d.sync_due_at into v_due;
  return v_due;
end;
$$;

create or replace function public.smartflow_cte_by_reference(p_tenant_id uuid, p_reference text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'documentId', d.id, 'tenantId', d.tenant_id, 'freightId', d.freight_id,
    'reference', d.reference, 'environment', d.environment, 'status', d.status
  )
  from public.freight_fiscal_documents d
  where d.tenant_id = p_tenant_id
    and d.doc_type = 'cte'
    and (d.reference = p_reference or (p_reference ~ '^[0-9]{44}$' and d.access_key = p_reference))
  order by (d.reference = p_reference) desc, d.created_at desc
  limit 1;
$$;

-- Aviso da Focus (14): grava uma vez so por conteudo (o mesmo aviso repetido nao repete nada).
create or replace function public.smartflow_cte_webhook(p_document_id uuid, p_digest text, p_summary jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_event uuid;
  v_status text := left(coalesce(p_summary ->> 'status', ''), 40);
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(p_digest, '') !~ '^[0-9a-f]{16,64}$' then
    raise exception 'SMARTFLOW_CTE_WEBHOOK_INVALID' using errcode = '22023';
  end if;
  perform private.smartflow_server_actor(null, null);
  v_event := private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte', 'cte.aviso_recebido', null, null,
    'Aviso da Focus NF' || case when v_status <> '' then ': ' || v_status else '' end || '.',
    jsonb_strip_nulls(jsonb_build_object(
      'referencia', v_doc.reference, 'situacao', nullif(v_status, ''),
      'statusSefaz', left(p_summary ->> 'status_sefaz', 10), 'impressao', p_digest
    )),
    'focus:cte:' || v_doc.reference || ':' || p_digest
  );
  return jsonb_build_object('duplicate', v_event is null, 'status', v_doc.status);
end;
$$;

-- 7. Cancelamento (18) ---------------------------------------------------------------------------

create or replace function public.smartflow_cte_begin_cancel(p_document_id uuid, p_actor uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_cancel jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smartflow:cte:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.status <> 'autorizado' then
    raise exception 'SMARTFLOW_CTE_NOT_AUTHORIZED' using errcode = '22023';
  end if;
  if char_length(v_reason) < 15 or char_length(v_reason) > 255 then
    raise exception 'SMARTFLOW_CTE_CANCEL_REASON' using errcode = '22023';
  end if;
  v_cancel := v_doc.metadata -> 'cancelamento';
  if v_cancel ->> 'situacao' = 'enviando'
    and coalesce((v_cancel ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes' then
    raise exception 'SMARTFLOW_CTE_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_fiscal_corrections c where c.document_id = v_doc.id and c.status = 'processando') then
    raise exception 'SMARTFLOW_CCE_IN_PROGRESS' using errcode = '22023';
  end if;
  -- O MDF-e leva a chave do CT-e: cancela ou encerra o MDF-e antes.
  if exists (
    select 1 from public.freight_fiscal_documents m
    where m.freight_id = v_doc.freight_id and m.doc_type = 'mdfe' and m.status in ('processando', 'autorizado')
  ) then
    raise exception 'SMARTFLOW_CTE_CANCEL_MDFE' using errcode = '22023';
  end if;

  perform private.smartflow_server_actor(p_actor, null);
  update public.freight_fiscal_documents
  set metadata = metadata || jsonb_build_object('cancelamento', jsonb_build_object(
    'situacao', 'enviando', 'motivo', v_reason, 'por', p_actor,
    'porNome', private.smartflow_user_label(p_actor), 'em', now()))
  where id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte', 'cte.cancelamento_solicitado', v_doc.status, null,
    v_reason, jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key)
  );
  return jsonb_build_object(
    'documentId', v_doc.id, 'tenantId', v_doc.tenant_id, 'freightId', v_doc.freight_id,
    'reference', v_doc.reference, 'environment', v_doc.environment, 'reason', v_reason
  );
end;
$$;

-- p_result: outcome (cancelado, recusado, erro), sefazStatus, sefazMessage, message, files.
create or replace function public.smartflow_cte_finish_cancel(p_document_id uuid, p_actor uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_outcome text := p_result ->> 'outcome';
  v_reason text;
  v_message text := left(coalesce(nullif(p_result ->> 'sefazMessage', ''), nullif(p_result ->> 'message', ''), ''), 500);
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('cancelado', 'recusado', 'erro') then
    raise exception 'SMARTFLOW_CTE_RESULT_INVALID' using errcode = '22023';
  end if;
  v_reason := v_doc.metadata -> 'cancelamento' ->> 'motivo';
  perform private.smartflow_server_actor(p_actor, null);

  if v_outcome = 'cancelado' then
    if v_doc.status <> 'autorizado' then
      return jsonb_build_object('status', v_doc.status);
    end if;
    perform set_config('smartflow.message', 'Motivo: ' || coalesce(v_reason, ''), true);
    update public.freight_fiscal_documents d
    set status = 'cancelado',
        cancelled_at = now(),
        cancel_reason = case when char_length(coalesce(v_reason, '')) between 15 and 255 then v_reason end,
        sync_due_at = now(),
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object(
          'cancelamento', coalesce(d.metadata -> 'cancelamento', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
            'situacao', 'cancelado', 'statusSefaz', p_result ->> 'sefazStatus', 'mensagem', nullif(v_message, ''),
            'concluidoEm', now())),
          'arquivosFocus', coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || coalesce(jsonb_strip_nulls(p_result -> 'files'), '{}'::jsonb)
        )
    where d.id = p_document_id;
  else
    -- Falha tecnica: o pedido pode ter chegado. A consulta agendada descobre se cancelou.
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object(
          'cancelamento', coalesce(d.metadata -> 'cancelamento', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
            'situacao', case when v_outcome = 'recusado' then 'recusado' else 'erro' end,
            'statusSefaz', p_result ->> 'sefazStatus', 'mensagem', nullif(v_message, ''), 'concluidoEm', now()))),
        sync_due_at = case when v_outcome = 'erro' and d.status = 'autorizado'
          then now() + interval '1 minute' else d.sync_due_at end,
        sync_attempts = case when v_outcome = 'erro' and d.status = 'autorizado' then 0 else d.sync_attempts end
    where d.id = p_document_id;
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte',
      case when v_outcome = 'recusado' then 'cte.cancelamento_recusado' else 'cte.cancelamento_falhou' end,
      v_doc.status, v_doc.status, nullif(v_message, ''),
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'statusSefaz', p_result ->> 'sefazStatus',
        'motivo', v_reason))
    );
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  return jsonb_build_object('status', v_doc.status, 'reference', v_doc.reference);
end;
$$;

-- 8. Carta de correcao (19) ----------------------------------------------------------------------

create or replace function public.smartflow_cte_begin_correction(
  p_document_id uuid,
  p_actor uuid,
  p_field text,
  p_value text,
  p_correlation uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_spec jsonb := private.smartflow_cte_correction_field(p_field);
  v_value text := btrim(coalesce(p_value, ''));
  v_id uuid;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'cte' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  if v_spec is null then
    raise exception 'SMARTFLOW_CCE_FIELD_BLOCKED' using errcode = '22023';
  end if;
  if char_length(v_value) < 1 or char_length(v_value) > (v_spec ->> 'max')::integer then
    raise exception 'SMARTFLOW_CCE_VALUE_INVALID' using errcode = '22023';
  end if;
  if p_field like 'cep_%' and v_value !~ '^[0-9]{8}$' then
    raise exception 'SMARTFLOW_CCE_VALUE_INVALID' using errcode = '22023';
  end if;
  if p_field like 'telefone_%' and v_value !~ '^[0-9]{6,14}$' then
    raise exception 'SMARTFLOW_CCE_VALUE_INVALID' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smartflow:cte:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.status <> 'autorizado' then
    raise exception 'SMARTFLOW_CTE_NOT_AUTHORIZED' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'cancelamento' ->> 'situacao' = 'enviando' then
    raise exception 'SMARTFLOW_CTE_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_fiscal_corrections c where c.document_id = v_doc.id and c.status = 'processando') then
    raise exception 'SMARTFLOW_CCE_IN_PROGRESS' using errcode = '22023';
  end if;
  if (select count(*) from public.freight_fiscal_corrections c where c.document_id = v_doc.id and c.status = 'autorizada') >= 20 then
    raise exception 'SMARTFLOW_CCE_LIMIT' using errcode = '22023';
  end if;

  perform private.smartflow_server_actor(p_actor, p_correlation);
  insert into public.freight_fiscal_corrections (
    tenant_id, freight_id, document_id, field, field_label, new_value, correlation_id,
    requested_by, requested_by_label
  ) values (
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, p_field, v_spec ->> 'label', v_value, p_correlation,
    p_actor, private.smartflow_user_label(p_actor)
  )
  returning id into v_id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'cte', 'cte.carta_correcao_solicitada', null, null, null,
    jsonb_build_object('referencia', v_doc.reference, 'campo', p_field, 'rotulo', v_spec ->> 'label', 'valor', v_value)
  );
  return jsonb_build_object(
    'correctionId', v_id, 'documentId', v_doc.id, 'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id, 'reference', v_doc.reference, 'environment', v_doc.environment,
    'field', p_field, 'value', v_value
  );
end;
$$;

-- p_result: outcome (autorizada, rejeitada), sequence, sefazStatus, message, xml {path, sha256}.
create or replace function public.smartflow_cte_finish_correction(p_correction_id uuid, p_actor uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row public.freight_fiscal_corrections;
  v_outcome text := p_result ->> 'outcome';
  v_sequence integer := nullif(p_result ->> 'sequence', '')::integer;
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'message', '')), ''), 1000);
begin
  select * into v_row from public.freight_fiscal_corrections where id = p_correction_id for update;
  if not found then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('autorizada', 'rejeitada') then
    raise exception 'SMARTFLOW_CTE_RESULT_INVALID' using errcode = '22023';
  end if;
  if v_row.status <> 'processando' then
    return jsonb_build_object('status', v_row.status, 'sequence', v_row.sequence);
  end if;
  if v_outcome = 'autorizada' and (v_sequence is null or v_sequence < 1) then
    -- Sem o numero da SEFAZ, a sequencia segue a ultima carta autorizada.
    select coalesce(max(c.sequence), 0) + 1 into v_sequence
    from public.freight_fiscal_corrections c where c.document_id = v_row.document_id;
  end if;

  perform private.smartflow_server_actor(p_actor, v_row.correlation_id);
  update public.freight_fiscal_corrections
  set status = v_outcome,
      sequence = case when v_outcome = 'autorizada' then v_sequence end,
      sefaz_status = left(p_result ->> 'sefazStatus', 10),
      message = v_message,
      xml_storage_path = p_result -> 'xml' ->> 'path',
      xml_sha256 = p_result -> 'xml' ->> 'sha256',
      finished_at = now()
  where id = p_correction_id;

  perform private.smartflow_log_event(
    v_row.tenant_id, v_row.freight_id, v_row.document_id, 'cte',
    case when v_outcome = 'autorizada' then 'cte.carta_correcao' else 'cte.carta_correcao_recusada' end,
    null, null, v_message,
    jsonb_strip_nulls(jsonb_build_object(
      'campo', v_row.field, 'rotulo', v_row.field_label, 'valor', v_row.new_value,
      'numero', case when v_outcome = 'autorizada' then v_sequence end,
      'statusSefaz', p_result ->> 'sefazStatus'
    )),
    case when v_outcome = 'autorizada' then 'cte:' || v_row.document_id || ':cce:' || v_sequence end
  );
  return jsonb_build_object('status', v_outcome, 'sequence', case when v_outcome = 'autorizada' then v_sequence end);
end;
$$;

-- 9. Leitura da tela (17) ------------------------------------------------------------------------

-- CT-e do frete com as versoes anteriores, as tentativas e as cartas de correcao. O conteudo de
-- cada chamada (o que foi e o que voltou) so vai para quem le a auditoria.
create or replace function public.get_smartflow_cte(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_audit boolean;
  v_service boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if not v_service and not private.smartflow_can(v_freight.tenant_id, 'smartflow.documents.read') then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  v_audit := v_service or private.smartflow_can(v_freight.tenant_id, 'smartflow.audit.read');
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;

  return jsonb_build_object(
    'freightId', p_freight_id,
    'currentId', private.smartflow_current_cte(p_freight_id),
    'canAudit', v_audit,
    -- Mesmas regras de smartflow_cte_begin, para a tela mostrar so o que o banco aceita.
    'active', v_freight.lifecycle_status = 'active',
    'required', coalesce((v_state.doc_requirements ->> 'cte')::boolean, true),
    'nfeReady', not coalesce((v_state.doc_requirements ->> 'nfe')::boolean, true)
      or private.smartflow_stream_status(p_freight_id, 'nfe') = 'aprovada',
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'status', d.status, 'environment', d.environment, 'reference', d.reference,
        'accessKey', d.access_key, 'number', d.number, 'series', d.series, 'protocol', d.protocol,
        'issuerCnpj', d.issuer_cnpj, 'issuedAt', d.issued_at, 'authorizedAt', d.authorized_at,
        'cancelledAt', d.cancelled_at, 'cancelReason', d.cancel_reason,
        'xmlPath', d.xml_storage_path, 'pdfPath', d.pdf_storage_path,
        'cancelXmlPath', d.cancel_xml_storage_path,
        'lastErrorCode', d.last_error_code, 'lastErrorMessage', d.last_error_message,
        'lastErrorKind', d.last_error_kind,
        'lastSyncedAt', d.last_synced_at, 'lastSyncSource', d.last_sync_source,
        'syncDueAt', d.sync_due_at, 'syncAttempts', d.sync_attempts,
        'replacesDocumentId', d.replaces_document_id,
        'sentPayload', d.sent_payload, 'metadata', d.metadata,
        'createdAt', d.created_at, 'updatedAt', d.updated_at
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and d.doc_type = 'cte'
    ), '[]'::jsonb),
    'attempts', coalesce((
      select jsonb_agg(row_data order by started desc)
      from (
        select a.started_at as started, jsonb_strip_nulls(jsonb_build_object(
          'id', a.id, 'documentId', a.document_id, 'operation', a.operation,
          'environment', a.environment, 'outcome', a.outcome, 'status', a.response_status,
          'errorCode', a.error_code, 'errorMessage', a.error_message, 'latencyMs', a.latency_ms,
          'startedAt', a.started_at, 'finishedAt', a.finished_at,
          'actorLabel', case when a.created_by is null then null else private.smartflow_user_label(a.created_by) end,
          'endpoint', case when v_audit then a.endpoint end,
          'request', case when v_audit then a.request_body end,
          'response', case when v_audit then a.response_body end
        )) as row_data
        from public.freight_fiscal_attempts a
        join public.freight_fiscal_documents d on d.id = a.document_id
        where d.freight_id = p_freight_id and d.doc_type = 'cte'
        order by a.started_at desc
        limit 100
      ) recent
    ), '[]'::jsonb),
    'corrections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'documentId', c.document_id, 'field', c.field, 'label', c.field_label,
        'value', c.new_value, 'status', c.status, 'sequence', c.sequence,
        'sefazStatus', c.sefaz_status, 'message', c.message, 'xmlPath', c.xml_storage_path,
        'requestedBy', c.requested_by_label, 'requestedAt', c.requested_at, 'finishedAt', c.finished_at
      ) order by c.requested_at, c.id)
      from public.freight_fiscal_corrections c where c.freight_id = p_freight_id
    ), '[]'::jsonb)
  );
end;
$$;

-- 10. Permissoes e tempo real ---------------------------------------------------------------------

revoke all on function private.smartflow_correction_guard() from public, anon, authenticated;
revoke all on function private.smartflow_server_actor(uuid, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_cte_backoff(integer) from public, anon, authenticated;
revoke all on function private.smartflow_cte_correction_field(text) from public, anon, authenticated;
revoke all on function private.smartflow_current_cte(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_log_event(uuid, uuid, uuid, text, text, text, text, text, jsonb, text) from public, anon, authenticated;

revoke all on function public.smartflow_action_actor(uuid, text) from public, anon;
grant execute on function public.smartflow_action_actor(uuid, text) to authenticated;
revoke all on function public.get_smartflow_cte(uuid) from public, anon;
grant execute on function public.get_smartflow_cte(uuid) to authenticated, service_role;

revoke all on function public.smartflow_focus_access(uuid) from public, anon, authenticated;
grant execute on function public.smartflow_focus_access(uuid) to service_role;
revoke all on function public.smartflow_focus_save_hook(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.smartflow_focus_save_hook(uuid, text, text, text, text, text) to service_role;
revoke all on function public.smartflow_cte_begin(uuid, uuid, jsonb, jsonb, text, text, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_cte_begin(uuid, uuid, jsonb, jsonb, text, text, uuid) to service_role;
revoke all on function public.smartflow_cte_attempt(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_cte_attempt(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_cte_apply(uuid, jsonb, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_cte_apply(uuid, jsonb, text, uuid, uuid) to service_role;
revoke all on function public.smartflow_cte_set_files(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_cte_set_files(uuid, jsonb) to service_role;
revoke all on function public.smartflow_cte_due(integer) from public, anon, authenticated;
grant execute on function public.smartflow_cte_due(integer) to service_role;
revoke all on function public.smartflow_cte_reschedule(uuid) from public, anon, authenticated;
grant execute on function public.smartflow_cte_reschedule(uuid) to service_role;
revoke all on function public.smartflow_cte_by_reference(uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_cte_by_reference(uuid, text) to service_role;
revoke all on function public.smartflow_cte_webhook(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_cte_webhook(uuid, text, jsonb) to service_role;
revoke all on function public.smartflow_cte_begin_cancel(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_cte_begin_cancel(uuid, uuid, text) to service_role;
revoke all on function public.smartflow_cte_finish_cancel(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_cte_finish_cancel(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_cte_begin_correction(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_cte_begin_correction(uuid, uuid, text, text, uuid) to service_role;
revoke all on function public.smartflow_cte_finish_correction(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_cte_finish_correction(uuid, uuid, jsonb) to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = 'freight_fiscal_corrections'
    )
  then
    alter publication supabase_realtime add table public.freight_fiscal_corrections;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
