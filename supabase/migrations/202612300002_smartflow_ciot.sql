-- SmartFlow documental · Onda 5: CIOT pela ANTT (demandas 20 a 29).
--
-- 20: freight_antt_validations guarda cada consulta do transportador e da frota na ANTT (somente
--     inclusao). A declaracao so sai com validacao liberada de ate 12 horas no mesmo ambiente (D56).
-- 21: piso minimo versionado (smartflow_piso_versions e smartflow_piso_coefficients). O calculo fica
--     no TMS (domain/piso.ts) e vai gravado no documento com a versao usada (D57). Esta migration
--     nao grava coeficiente nenhum: a tabela oficial entra por migration propria, gerada do texto
--     publicado (scripts/smartflow-piso).
-- 22 e 23: o mapeador e a conferencia ficam no TMS (domain/ciotMapping.ts). O banco abre a
--     declaracao com trava por frete e um CIOT aberto por frete (D58).
-- 24: smartflow_ciot_apply grava CIOT, codigo verificador, protocolo e AvisoTransportador (D59).
-- 25: smartflow_ciot_due entrega ao agendador as consultas, as transmissoes de contingencia e os
--     encerramentos vencidos. Consulta nunca declara (D60).
-- 26: retificacao so de carga fracionada, com o antes e o depois (freight_ciot_rectifications, D61).
-- 27: cancelamento ate 24 horas depois do inicio da viagem, com motivo (D62).
-- 28: encerramento agendado quando a viagem chega em Rota finalizada ou o frete e concluido (D63).
-- 29: contingencia so depois de falha tecnica recente da ANTT, com justificativa (D64).
-- U2: CIOT de terceiro (IPEF) ou gerado fora do FrotaK registrado a mao, com comprovante (D65).
--
-- Mudanca da Onda 1: CIOT em contingencia deixa de contar como "processando". A frente fica
-- "contingencia", que vale como pronta para o MDF-e e o motorista, com aviso.

begin;

-- 1. Colunas e indices ---------------------------------------------------------------------------

alter table public.freight_fiscal_documents
  add column if not exists ciot_verifier text,
  add column if not exists antt_notice text,
  add column if not exists antt_operation_id text,
  add column if not exists antt_operation_year integer;

alter table public.freight_fiscal_documents
  drop constraint if exists freight_fiscal_documents_ciot_chk;
alter table public.freight_fiscal_documents
  add constraint freight_fiscal_documents_ciot_chk check (
    (ciot_verifier is null or ciot_verifier ~ '^[0-9]{4}$')
    and (antt_notice is null or char_length(antt_notice) <= 1000)
    and (antt_operation_id is null or antt_operation_id ~ '^[0-9A-Za-z]{12}$')
    and (antt_operation_year is null or antt_operation_year between 2020 and 2100)
    and (doc_type <> 'ciot' or ciot_code is null or ciot_code ~ '^[0-9A-Za-z]{12}$')
  );

-- Um CIOT valendo por frete. Nova tentativa reaproveita o documento (e a referencia); so depois de
-- cancelado nasce outro, que aponta o anterior.
create unique index if not exists freight_fiscal_documents_open_ciot_uidx
  on public.freight_fiscal_documents (freight_id)
  where doc_type = 'ciot'
    and status in ('pendente', 'processando', 'contingencia', 'gerado', 'rejeitado', 'encerrado');

-- O identificador da operacao e unico no ano da declaracao (DCS, regra B17).
create unique index if not exists freight_fiscal_documents_antt_operation_uidx
  on public.freight_fiscal_documents (tenant_id, antt_operation_year, antt_operation_id)
  where antt_operation_id is not null;

create index if not exists freight_fiscal_documents_ciot_code_idx
  on public.freight_fiscal_documents (tenant_id, ciot_code)
  where ciot_code is not null;

-- 2. Tabelas -------------------------------------------------------------------------------------

-- Numero reservado para o gerador do identificador da operacao (D55), por cliente e ano.
create table if not exists public.smartflow_ciot_sequences (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  year integer not null,
  last_value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, year),
  constraint smartflow_ciot_sequences_year_chk check (year between 2020 and 2100),
  constraint smartflow_ciot_sequences_value_chk check (last_value between 0 and 99999999)
);

alter table public.smartflow_ciot_sequences enable row level security;
revoke all on table public.smartflow_ciot_sequences from public, anon, authenticated;
grant select, insert, update on table public.smartflow_ciot_sequences to service_role;

-- Validacao do transportador e da frota na ANTT (20). O cadastro local nunca muda por aqui.
create table if not exists public.freight_antt_validations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  environment text not null,
  outcome text not null,
  plates text[] not null default '{}',
  transporter jsonb,
  fleet jsonb,
  reasons jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  protocol text,
  message text,
  correlation_id uuid,
  checked_by uuid,
  checked_by_label text,
  checked_at timestamptz not null default clock_timestamp(),
  constraint freight_antt_validations_environment_chk check (environment in ('homologacao', 'producao')),
  constraint freight_antt_validations_outcome_chk check (outcome in ('liberado', 'bloqueado', 'indisponivel')),
  constraint freight_antt_validations_lists_chk check (
    jsonb_typeof(reasons) = 'array' and jsonb_typeof(warnings) = 'array'
  ),
  constraint freight_antt_validations_plates_chk check (cardinality(plates) <= 10),
  constraint freight_antt_validations_message_chk check (message is null or char_length(message) <= 1000),
  constraint freight_antt_validations_protocol_chk check (protocol is null or char_length(protocol) <= 60)
);

create index if not exists freight_antt_validations_freight_idx
  on public.freight_antt_validations (freight_id, checked_at desc);

drop trigger if exists freight_antt_validations_immutable on public.freight_antt_validations;
create trigger freight_antt_validations_immutable
  before update or delete on public.freight_antt_validations
  for each row execute function private.smartflow_block_history_change();
drop trigger if exists freight_antt_validations_no_truncate on public.freight_antt_validations;
create trigger freight_antt_validations_no_truncate
  before truncate on public.freight_antt_validations
  for each statement execute function private.smartflow_block_history_change();

alter table public.freight_antt_validations enable row level security;
revoke all on table public.freight_antt_validations from public, anon, authenticated;
grant select on table public.freight_antt_validations to authenticated;
grant select, insert on table public.freight_antt_validations to service_role;

drop policy if exists freight_antt_validations_read on public.freight_antt_validations;
create policy freight_antt_validations_read on public.freight_antt_validations
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

-- Retificacoes do CIOT (26): o pedido nasce "processando" e fecha retificada, recusada ou erro.
create table if not exists public.freight_ciot_rectifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  document_id uuid not null references public.freight_fiscal_documents(id) on delete restrict,
  status text not null default 'processando',
  reason text not null,
  before_values jsonb not null,
  after_values jsonb not null,
  codes jsonb not null default '[]'::jsonb,
  message text,
  protocol text,
  correlation_id uuid,
  requested_by uuid,
  requested_by_label text,
  requested_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  constraint freight_ciot_rectifications_status_chk check (
    status in ('processando', 'retificada', 'recusada', 'erro')
  ),
  constraint freight_ciot_rectifications_reason_chk check (char_length(reason) between 8 and 500),
  constraint freight_ciot_rectifications_values_chk check (
    jsonb_typeof(before_values) = 'object' and jsonb_typeof(after_values) = 'object'
    and jsonb_typeof(codes) = 'array'
  ),
  constraint freight_ciot_rectifications_message_chk check (message is null or char_length(message) <= 1000)
);

create index if not exists freight_ciot_rectifications_document_idx
  on public.freight_ciot_rectifications (document_id, requested_at);
create unique index if not exists freight_ciot_rectifications_open_uidx
  on public.freight_ciot_rectifications (document_id) where status = 'processando';

create or replace function private.smartflow_ciot_rectification_guard()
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
    or new.reason is distinct from old.reason
    or new.before_values is distinct from old.before_values
    or new.after_values is distinct from old.after_values
    or new.requested_by is distinct from old.requested_by
    or new.requested_at is distinct from old.requested_at
    or (old.status <> 'processando' and new.status is distinct from old.status)
  then
    raise exception 'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists freight_ciot_rectifications_guard on public.freight_ciot_rectifications;
create trigger freight_ciot_rectifications_guard
  before update or delete on public.freight_ciot_rectifications
  for each row execute function private.smartflow_ciot_rectification_guard();
drop trigger if exists freight_ciot_rectifications_no_truncate on public.freight_ciot_rectifications;
create trigger freight_ciot_rectifications_no_truncate
  before truncate on public.freight_ciot_rectifications
  for each statement execute function private.smartflow_block_history_change();

alter table public.freight_ciot_rectifications enable row level security;
revoke all on table public.freight_ciot_rectifications from public, anon, authenticated;
grant select on table public.freight_ciot_rectifications to authenticated;
grant select, insert, update on table public.freight_ciot_rectifications to service_role;

drop policy if exists freight_ciot_rectifications_read on public.freight_ciot_rectifications;
create policy freight_ciot_rectifications_read on public.freight_ciot_rectifications
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

-- Piso minimo (21). Cada versao diz a norma, a vigencia, a fonte e se e oficial ou de teste; os
-- coeficientes sao por tabela (A lotacao, B so o veiculo automotor, C e D alto desempenho), tipo de
-- carga (1 a 12, mesma tabela da ANTT) e eixos. piso = distancia x CCD + CC. So migration grava.
create table if not exists public.smartflow_piso_versions (
  id text primary key,
  norma text not null,
  situacao text not null,
  vigencia_inicio date not null,
  vigencia_fim date,
  fonte text not null,
  publicado_em date,
  parametros jsonb not null default '{}'::jsonb,
  observacao text,
  created_at timestamptz not null default now(),
  constraint smartflow_piso_versions_id_chk check (id ~ '^[A-Za-z0-9._-]{3,60}$'),
  constraint smartflow_piso_versions_situacao_chk check (situacao in ('oficial', 'teste')),
  constraint smartflow_piso_versions_norma_chk check (char_length(norma) between 3 and 200),
  constraint smartflow_piso_versions_fonte_chk check (char_length(fonte) between 3 and 500),
  constraint smartflow_piso_versions_vigencia_chk check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  constraint smartflow_piso_versions_parametros_chk check (jsonb_typeof(parametros) = 'object'),
  constraint smartflow_piso_versions_observacao_chk check (observacao is null or char_length(observacao) <= 1000)
);

create table if not exists public.smartflow_piso_coefficients (
  version_id text not null references public.smartflow_piso_versions(id) on delete cascade,
  tabela text not null,
  tipo_carga smallint not null,
  eixos smallint not null,
  ccd numeric(12, 4) not null,
  cc numeric(12, 2) not null,
  primary key (version_id, tabela, tipo_carga, eixos),
  constraint smartflow_piso_coefficients_tabela_chk check (tabela in ('A', 'B', 'C', 'D')),
  constraint smartflow_piso_coefficients_tipo_chk check (tipo_carga between 1 and 12),
  constraint smartflow_piso_coefficients_eixos_chk check (eixos in (2, 3, 4, 5, 6, 7, 9)),
  constraint smartflow_piso_coefficients_valores_chk check (ccd >= 0 and cc >= 0)
);

alter table public.smartflow_piso_versions enable row level security;
alter table public.smartflow_piso_coefficients enable row level security;
revoke all on table public.smartflow_piso_versions from public, anon, authenticated;
revoke all on table public.smartflow_piso_coefficients from public, anon, authenticated;
grant select on table public.smartflow_piso_versions to authenticated, service_role;
grant select on table public.smartflow_piso_coefficients to authenticated, service_role;

drop policy if exists smartflow_piso_versions_read on public.smartflow_piso_versions;
create policy smartflow_piso_versions_read on public.smartflow_piso_versions
  for select to authenticated using (true);
drop policy if exists smartflow_piso_coefficients_read on public.smartflow_piso_coefficients;
create policy smartflow_piso_coefficients_read on public.smartflow_piso_coefficients
  for select to authenticated using (true);

-- 3. Regras auxiliares ---------------------------------------------------------------------------

-- Quem age na transacao: o usuario que o servidor conferiu, ou a propria ANTT (consulta agendada,
-- transmissao da contingencia e encerramento automatico).
create or replace function private.smartflow_antt_actor(p_actor uuid, p_correlation uuid default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  perform set_config('smartflow.actor_user_id', coalesce(p_actor::text, ''), true);
  perform set_config('smartflow.actor_kind', case when p_actor is null then 'integracao' else 'usuario' end, true);
  perform set_config('smartflow.actor_label',
    case when p_actor is null then 'ANTT' else coalesce(private.smartflow_user_label(p_actor), 'Usuário') end,
    true);
  perform set_config('smartflow.integration', 'antt', true);
  perform set_config('smartflow.correlation_id', coalesce(p_correlation::text, ''), true);
  perform set_config('smartflow.message', '', true);
end;
$$;

-- Funcoes chamadas com a sessao do usuario: o autor vem de auth.uid(), sem sobra de outra chamada
-- da mesma transacao.
create or replace function private.smartflow_session_actor()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  perform set_config('smartflow.actor_user_id', '', true);
  perform set_config('smartflow.actor_kind', '', true);
  perform set_config('smartflow.actor_label', '', true);
  perform set_config('smartflow.integration', '', true);
  perform set_config('smartflow.correlation_id', '', true);
  perform set_config('smartflow.message', '', true);
end;
$$;

-- CIOT que vale no frete: o mais recente nao substituido.
create or replace function private.smartflow_current_ciot(p_freight_id uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select d.id
  from public.freight_fiscal_documents d
  where d.freight_id = p_freight_id
    and d.doc_type = 'ciot'
    and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
  order by d.created_at desc, d.id desc
  limit 1;
$$;

-- A viagem terminou: frete concluido ou caminhao em Rota finalizada (28: nunca antes disso).
create or replace function private.smartflow_ciot_trip_finished(p_freight_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select exists (
      select 1 from public.freights f where f.id = p_freight_id and f.lifecycle_status = 'completed'
    )
    or exists (
      select 1 from public.vehicles v
      where v.current_freight_id = p_freight_id and v.freight_stage = 'ENTREGA_FINALIZADA'
    );
$$;

-- Contingencia so vale quando a ultima chamada a ANTT deste frete (validacao, declaracao ou
-- consulta) foi falha tecnica nos ultimos 30 minutos (29, D64). Rejeicao de negocio nunca abre
-- contingencia. Devolve quando a falha aconteceu.
create or replace function private.smartflow_ciot_contingency_since(p_freight_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select last_call.started_at
  from (
    select a.outcome, a.started_at
    from public.freight_fiscal_attempts a
    where a.freight_id = p_freight_id
      and a.provider = 'antt'
      and a.operation in ('validacao_transportador', 'validacao_frota', 'declaracao', 'consulta')
    order by a.started_at desc
    limit 1
  ) last_call
  where last_call.outcome = 'erro_tecnico'
    and last_call.started_at > now() - interval '30 minutes';
$$;

-- Inicio da viagem declarado (data de Brasilia) e o prazo do cancelamento: 24 horas a partir do
-- inicio do dia da viagem (DCS, regra B35).
create or replace function private.smartflow_ciot_trip_start(p_doc public.freight_fiscal_documents)
returns date
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when coalesce(p_doc.sent_payload ->> 'DataInicioViagem', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
      then left(p_doc.sent_payload ->> 'DataInicioViagem', 10)::date
  end;
$$;

create or replace function private.smartflow_ciot_cancel_deadline(p_doc public.freight_fiscal_documents)
returns timestamptz
language sql
stable
set search_path = pg_catalog, private
as $$
  select (private.smartflow_ciot_trip_start(p_doc)::timestamp at time zone 'America/Sao_Paulo')
    + interval '24 hours';
$$;

-- Dados que a retificacao pode mudar, como estao valendo agora (o declarado ou a ultima retificacao).
create or replace function private.smartflow_ciot_current_values(p_doc public.freight_fiscal_documents)
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(p_doc.metadata -> 'vigente', jsonb_strip_nulls(jsonb_build_object(
    'valorFrete', p_doc.sent_payload ->> 'ValorFrete',
    'naturezaCarga', p_doc.sent_payload -> 'DadosCarga' ->> 'CodigoNaturezaCarga',
    'pesoCarga', p_doc.sent_payload -> 'DadosCarga' ->> 'PesoCarga',
    'tipoCarga', p_doc.sent_payload -> 'DadosCarga' ->> 'CodigoTipoCarga'
  )));
$$;

-- Agenda o encerramento na ANTT (28). Espera 5 minutos para dar tempo de desfazer um cartao movido
-- por engano; o agendador confere de novo se a viagem terminou antes de enviar. CIOT registrado a
-- mao (IPEF) fica com o lembrete de encerrar na instituicao.
create or replace function private.smartflow_ciot_schedule_close(p_freight_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
begin
  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_ciot(p_freight_id)
  for update;
  if not found or v_doc.status <> 'gerado' then
    return false;
  end if;
  if v_doc.provider <> 'antt' then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.encerramento_pendente', v_doc.status, null,
      'Viagem concluída: encerre o CIOT na instituição de pagamento e marque aqui como encerrado.',
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code, 'motivo', p_reason)),
      'ciot:' || v_doc.id || ':encerramento_pendente'
    );
    return false;
  end if;
  if coalesce(v_doc.metadata -> 'encerramento' ->> 'situacao', '') in ('agendado', 'enviando', 'encerrado', 'recusado') then
    return false;
  end if;
  update public.freight_fiscal_documents d
  set metadata = d.metadata || jsonb_build_object('encerramento', jsonb_build_object(
        'situacao', 'agendado', 'motivo', p_reason, 'agendadoEm', now(),
        'previstoPara', now() + interval '5 minutes')),
      sync_due_at = now() + interval '5 minutes',
      sync_attempts = 0
  where d.id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.encerramento_agendado', v_doc.status, null,
    p_reason || ' O encerramento na ANTT sai em 5 minutos.',
    jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code))
  );
  return true;
end;
$$;

-- 4. Frente documental com contingencia (D64) ----------------------------------------------------

-- Mesma regra da Onda 1; CIOT em contingencia ganha situacao propria em vez de "processando".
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
    when exists (select 1 from docs where status = 'processando') then 'processando'
    when exists (select 1 from docs where status = 'contingencia') then 'contingencia'
    when exists (select 1 from docs where status = 'pendente') then 'pendente'
    when not exists (select 1 from docs where status <> 'encerrado') then 'encerrado'
    when p_doc_type = 'ciot' then 'gerado'
    else 'autorizado'
  end;
$$;

-- Mesma regra da Onda 1; CIOT em contingencia conta como pronto.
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
    and v_ciot in ('gerado', 'contingencia', 'encerrado', 'dispensado')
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

-- Mesma regra da Onda 1. O evento do microstatus nao herda a mensagem da acao que o causou
-- (justificativa da contingencia, motivo do cancelamento): ela ja fica no evento do documento.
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
  v_message text;
begin
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  if not found then
    return null;
  end if;

  v_new := private.smartflow_compute_doc_state(p_freight_id);
  v_status := v_new ->> 'status';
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
    v_message := current_setting('smartflow.message', true);
    perform set_config('smartflow.message', '', true);
    perform private.smartflow_log_event(
      v_state.tenant_id, p_freight_id, null, null, 'microstatus.alterado',
      v_state.doc_status, v_status, null, jsonb_build_object('resumo', v_new -> 'summary')
    );
    perform set_config('smartflow.message', coalesce(v_message, ''), true);
  end if;
  return v_status;
end;
$$;

-- Mesmo evento da Onda 3, agora com o codigo verificador, o aviso da ANTT, o identificador da
-- operacao e a instituicao do CIOT registrado a mao.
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
    'serie', case when new.doc_type = 'nfe' then new.series end,
    'protocolo', new.protocol,
    'ciot', new.ciot_code,
    'verificador', case when new.doc_type = 'ciot' then new.ciot_verifier end,
    'aviso', case when new.doc_type = 'ciot' then new.antt_notice end,
    'operacao', case when new.doc_type = 'ciot' then new.antt_operation_id end,
    'instituicao', case when new.doc_type = 'ciot' then new.metadata ->> 'instituicao' end,
    'arquivo', new.metadata ->> 'arquivo',
    'origem', new.metadata ->> 'origem',
    'formato', new.metadata ->> 'formato',
    'substitui', new.replaces_document_id,
    'erro', new.last_error_code,
    'tipo_erro', new.last_error_kind,
    'avisos', case when new.status = 'aprovada'
      and jsonb_array_length(coalesce(new.metadata -> 'avisos_confirmados', '[]'::jsonb)) > 0
      then new.metadata -> 'avisos_confirmados' end
  ));
  -- Motivo da reprovacao, da remocao ou a observacao da aprovacao vai como mensagem do evento.
  v_message text := coalesce(new.last_error_message, case
    when new.doc_type = 'nfe' and new.status in ('aprovada', 'reprovada', 'cancelada') then new.review_reason
  end);
begin
  if tg_op = 'INSERT' then
    -- Documento chegou antes de a etapa mudar: a Documentacao comeca com ele (D27).
    perform private.smartflow_mark_documentation_started(new.freight_id);
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      null, new.status, v_message, v_details
    );
  elsif new.status is distinct from old.status then
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      old.status, new.status, v_message, v_details
    );
  else
    return null;
  end if;
  perform private.smartflow_refresh_doc_state(new.freight_id);
  return null;
end;
$$;

-- 5. ANTT do cliente (servidor) ------------------------------------------------------------------

-- Mesma funcao da Onda 4, agora tambem com a permissao de encerrar (CIOT e, na Onda 6, MDF-e).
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
    'smartflow.documents.cancel', 'smartflow.documents.close'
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

-- Configuracao e envelope do certificado A1 (cifrado pelo Central, D29). O servidor abre o envelope
-- com a chave do servidor; nada disso vai para a tela.
create or replace function public.smartflow_antt_access(p_tenant_id uuid)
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
  v_env text;
begin
  select * into v_integration
  from public.workspace_integrations i
  where i.workspace_id = v_workspace and i.provider = 'antt_ciot';
  select c.credentials into v_credentials
  from public.workspace_integration_credentials c
  where c.integration_id = v_integration.id;
  v_env := v_integration.config ->> 'environment';
  return jsonb_build_object(
    'tenantId', p_tenant_id,
    'workspaceId', v_workspace,
    'moduleEnabled', private.smartflow_enabled(p_tenant_id),
    'configured', v_integration.id is not null,
    'status', v_integration.status,
    'environment', v_env,
    'ready', v_integration.id is not null and private.smartflow_integration_ready(
      'antt_ciot', v_integration.config, coalesce(v_credentials, '{}'::jsonb)),
    'eligible', coalesce((v_integration.config -> 'tests' -> v_env ->> 'eligible')::boolean, false),
    'baseUrl', nullif(v_integration.config -> 'baseUrls' ->> v_env, ''),
    'certificate', v_credentials -> 'certificate',
    'certificateMeta', v_integration.config -> 'certificate',
    'emitter', (
      select jsonb_build_object('cnpj', s.cnpj, 'rntrc', s.rntrc, 'legalName', s.legal_name)
      from public.smartflow_fiscal_settings s where s.workspace_id = v_workspace
    )
  );
end;
$$;

-- Tentativa de chamada a ANTT (44): o que foi e o que voltou, somente inclusao. A validacao (20)
-- ainda nao tem documento.
create or replace function public.smartflow_ciot_attempt(
  p_freight_id uuid,
  p_document_id uuid,
  p_actor uuid,
  p_attempt jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_doc public.freight_fiscal_documents;
  v_id uuid;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_document_id is not null then
    select * into v_doc from public.freight_fiscal_documents d where d.id = p_document_id;
    if not found or v_doc.freight_id <> p_freight_id or v_doc.doc_type <> 'ciot' then
      raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  insert into public.freight_fiscal_attempts (
    tenant_id, freight_id, document_id, provider, operation, environment, correlation_id,
    http_method, endpoint, request_body, response_status, response_body, outcome, error_code,
    error_message, latency_ms, started_at, finished_at, created_by
  ) values (
    v_freight.tenant_id, p_freight_id, p_document_id, 'antt',
    left(coalesce(nullif(p_attempt ->> 'operation', ''), 'consulta'), 40),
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
    coalesce(nullif(p_attempt ->> 'startedAt', '')::timestamptz, clock_timestamp()),
    coalesce(nullif(p_attempt ->> 'finishedAt', '')::timestamptz, clock_timestamp()),
    p_actor
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. Validacao na ANTT (20) ----------------------------------------------------------------------

-- p_result: environment, outcome (liberado, bloqueado, indisponivel), plates, transporter, fleet,
-- reasons, warnings, protocol, message.
create or replace function public.smartflow_ciot_save_validation(
  p_freight_id uuid,
  p_actor uuid,
  p_correlation uuid,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_outcome text := p_result ->> 'outcome';
  v_env text := p_result ->> 'environment';
  v_reasons jsonb := coalesce(p_result -> 'reasons', '[]'::jsonb);
  v_warnings jsonb := coalesce(p_result -> 'warnings', '[]'::jsonb);
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'message', '')), ''), 1000);
  v_plates text[];
  v_id uuid;
  v_at timestamptz;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if v_outcome is null or v_outcome not in ('liberado', 'bloqueado', 'indisponivel')
    or v_env is null or v_env not in ('homologacao', 'producao')
    or jsonb_typeof(v_reasons) <> 'array' or jsonb_typeof(v_warnings) <> 'array'
    or (p_result ? 'plates' and jsonb_typeof(p_result -> 'plates') <> 'array')
  then
    raise exception 'SMARTFLOW_CIOT_RESULT_INVALID' using errcode = '22023';
  end if;
  select coalesce(array_agg(upper(t.plate) order by t.ord), '{}') into v_plates
  from jsonb_array_elements_text(coalesce(p_result -> 'plates', '[]'::jsonb)) with ordinality as t(plate, ord)
  where t.plate ~ '^[A-Za-z0-9]{7}$';

  perform private.smartflow_antt_actor(p_actor, p_correlation);
  insert into public.freight_antt_validations (
    tenant_id, freight_id, environment, outcome, plates, transporter, fleet, reasons, warnings,
    protocol, message, correlation_id, checked_by, checked_by_label
  ) values (
    v_freight.tenant_id, p_freight_id, v_env, v_outcome, v_plates[1:10], p_result -> 'transporter',
    p_result -> 'fleet', v_reasons, v_warnings, left(p_result ->> 'protocol', 60), v_message,
    p_correlation, p_actor,
    case when p_actor is not null then private.smartflow_user_label(p_actor) end
  )
  returning id, checked_at into v_id, v_at;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, 'ciot',
    case v_outcome
      when 'liberado' then 'ciot.validado'
      when 'bloqueado' then 'ciot.validacao_bloqueada'
      else 'ciot.validacao_indisponivel'
    end,
    null, v_outcome, v_message,
    jsonb_strip_nulls(jsonb_build_object(
      'validacao', v_id,
      'ambiente', v_env,
      'placas', to_jsonb(v_plates),
      'motivos', case when jsonb_array_length(v_reasons) > 0 then v_reasons end,
      'avisos', case when jsonb_array_length(v_warnings) > 0 then v_warnings end,
      'protocolo', p_result ->> 'protocol'
    ))
  );
  return jsonb_build_object('validationId', v_id, 'outcome', v_outcome, 'checkedAt', v_at);
end;
$$;

-- 7. Declaracao (22, 23 e 29) --------------------------------------------------------------------

-- Reserva o numero seguinte para o gerador do identificador da operacao (D55).
create or replace function public.smartflow_ciot_reserve(p_tenant_id uuid, p_year integer)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_value bigint;
begin
  if p_year is null or p_year not between 2020 and 2100 then
    raise exception 'SMARTFLOW_CIOT_PAYLOAD_INVALID' using errcode = '22023';
  end if;
  insert into public.smartflow_ciot_sequences as s (tenant_id, year, last_value)
  values (p_tenant_id, p_year, 1)
  on conflict (tenant_id, year) do update set last_value = s.last_value + 1, updated_at = now()
  returning s.last_value into v_value;
  return v_value;
end;
$$;

-- Abre a declaracao: confere a integracao, a validacao, o piso e o CIOT aberto do frete, e grava o
-- que vai sair. Nova tentativa do mesmo documento (pendente, rejeitado ou, so para contingencia,
-- processando) usa a mesma referencia. p_extras: operationId, operationYear, validationId, piso,
-- contingency {justificativa}.
create or replace function public.smartflow_ciot_begin(
  p_freight_id uuid,
  p_actor uuid,
  p_payload jsonb,
  p_origins jsonb,
  p_fingerprint text,
  p_environment text,
  p_correlation uuid,
  p_extras jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_antt jsonb;
  v_doc public.freight_fiscal_documents;
  v_validation public.freight_antt_validations;
  v_operation text := p_extras ->> 'operationId';
  v_year integer;
  v_contingency jsonb := p_extras -> 'contingency';
  v_justification text;
  v_type text := p_payload ->> 'TipoOperacao';
  v_piso jsonb := p_extras -> 'piso';
  v_validation_id text := p_extras ->> 'validationId';
  v_status text;
  v_history jsonb;
  v_id uuid;
  v_previous text;
  v_reused boolean := false;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_CIOT_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  if coalesce(p_extras ->> 'operationYear', '') ~ '^[0-9]{4}$' then
    v_year := (p_extras ->> 'operationYear')::integer;
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or v_type is null or v_type not in ('1', '2')
    or coalesce(v_operation, '') !~ '^[0-9A-Za-z]{12}$'
    or p_payload ->> 'IdOperacaoTransporte' is distinct from v_operation
    or v_year is null or v_year not between 2020 and 2100
    or jsonb_typeof(p_payload -> 'Veiculos') is distinct from 'array'
    or jsonb_array_length(p_payload -> 'Veiculos') not between 1 and 5
    or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{8,64}$'
    or p_environment is null or p_environment not in ('homologacao', 'producao')
    or (p_origins is not null and jsonb_typeof(p_origins) <> 'object')
    or (v_contingency is not null and jsonb_typeof(v_contingency) <> 'object')
    or (v_piso is not null and jsonb_typeof(v_piso) <> 'object')
  then
    raise exception 'SMARTFLOW_CIOT_PAYLOAD_INVALID' using errcode = '22023';
  end if;

  -- Trava por frete: dois cliques ou duas pessoas nao abrem duas declaracoes (23).
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || p_freight_id::text, 0));

  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  if coalesce((v_state.doc_requirements ->> 'ciot')::boolean, true) = false then
    raise exception 'SMARTFLOW_CIOT_NOT_REQUIRED' using errcode = '22023';
  end if;
  if v_state.fleet_type = 'terceiro' then
    raise exception 'SMARTFLOW_CIOT_MANUAL_ONLY' using errcode = '22023';
  end if;

  v_antt := public.smartflow_antt_access(v_freight.tenant_id);
  if not coalesce((v_antt ->> 'ready')::boolean, false) or v_antt ->> 'status' is distinct from 'active'
    or v_antt ->> 'environment' is distinct from p_environment
    or not coalesce((v_antt ->> 'eligible')::boolean, false)
  then
    raise exception 'SMARTFLOW_CIOT_ANTT_NOT_READY' using errcode = '22023';
  end if;

  -- Piso minimo (21, D57): so na carga lotacao (DCS, regra B80).
  if v_type = '1' then
    if v_piso is null or coalesce(v_piso ->> 'situacao', '') not in ('conforme', 'abaixo', 'sem_tabela', 'sem_regra') then
      raise exception 'SMARTFLOW_CIOT_PISO_CONFIRMATION' using errcode = '22023';
    end if;
    if v_piso ->> 'situacao' = 'abaixo' then
      raise exception 'SMARTFLOW_CIOT_BELOW_PISO' using errcode = '22023';
    end if;
    if v_piso ->> 'situacao' in ('sem_tabela', 'sem_regra')
      and coalesce(v_piso -> 'confirmacao' ->> 'confirmado', 'false') <> 'true'
    then
      raise exception 'SMARTFLOW_CIOT_PISO_CONFIRMATION' using errcode = '22023';
    end if;
    if v_piso ->> 'situacao' = 'conforme' and not exists (
      select 1 from public.smartflow_piso_versions pv where pv.id = v_piso ->> 'versao'
    ) then
      raise exception 'SMARTFLOW_CIOT_PISO_CONFIRMATION' using errcode = '22023';
    end if;
  end if;

  if v_contingency is not null then
    v_justification := btrim(regexp_replace(coalesce(v_contingency ->> 'justificativa', ''), '\s+', ' ', 'g'));
    if char_length(v_justification) < 15 or char_length(v_justification) > 255 then
      raise exception 'SMARTFLOW_CIOT_CONTINGENCY_REASON' using errcode = '22023';
    end if;
    if private.smartflow_ciot_contingency_since(p_freight_id) is null then
      raise exception 'SMARTFLOW_CIOT_CONTINGENCY_NOT_ALLOWED' using errcode = '22023';
    end if;
    if p_payload ->> 'IndContingencia' is distinct from 'true'
      or p_payload ->> 'JustificativaContingencia' is distinct from v_justification
    then
      raise exception 'SMARTFLOW_CIOT_PAYLOAD_INVALID' using errcode = '22023';
    end if;
  else
    -- Validacao liberada de ate 12 horas, no mesmo ambiente (20, D56).
    if coalesce(v_validation_id, '') ~ '^[0-9a-f-]{36}$' then
      select * into v_validation
      from public.freight_antt_validations va
      where va.id = v_validation_id::uuid and va.freight_id = p_freight_id;
    end if;
    if v_validation.id is null or v_validation.outcome <> 'liberado'
      or v_validation.environment <> p_environment
      or v_validation.checked_at < now() - interval '12 hours'
    then
      raise exception 'SMARTFLOW_CIOT_VALIDATION_REQUIRED' using errcode = '22023';
    end if;
  end if;

  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_ciot(p_freight_id)
  for update;
  if v_doc.id is not null then
    if v_doc.status = 'contingencia' or (v_doc.status = 'processando' and v_contingency is null) then
      raise exception 'SMARTFLOW_CIOT_IN_PROGRESS' using errcode = '22023';
    end if;
    if v_doc.status in ('gerado', 'encerrado') then
      raise exception 'SMARTFLOW_CIOT_ALREADY_GENERATED' using errcode = '22023';
    end if;
    -- Contingencia depois de uma declaracao sem resposta usa o mesmo identificador: se a primeira
    -- chegou, a ANTT responde "ja cadastrado" e a consulta recupera, sem CIOT duplicado (29).
    if v_doc.status = 'processando' and v_operation is distinct from v_doc.antt_operation_id then
      raise exception 'SMARTFLOW_CIOT_OPERATION_ID_MISMATCH' using errcode = '22023';
    end if;
  end if;

  perform private.smartflow_antt_actor(p_actor, p_correlation);
  v_status := case when v_contingency is not null then 'contingencia' else 'processando' end;
  if v_contingency is not null then
    perform set_config('smartflow.message', 'Justificativa: ' || v_justification, true);
  end if;

  if v_doc.id is not null and v_doc.status in ('pendente', 'rejeitado', 'processando') then
    v_reused := true;
    v_previous := v_doc.status;
    v_id := v_doc.id;
    v_history := coalesce(v_doc.metadata -> 'operacoesAnteriores', '[]'::jsonb);
    if v_doc.antt_operation_id is not null and v_doc.antt_operation_id is distinct from v_operation then
      v_history := v_history || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'id', v_doc.antt_operation_id, 'ano', v_doc.antt_operation_year, 'situacao', v_doc.status,
        'erro', v_doc.last_error_code, 'ate', now())));
    end if;
    update public.freight_fiscal_documents d
    set status = v_status,
        provider = 'antt',
        environment = p_environment,
        issuer_cnpj = p_payload ->> 'CpfCnpjContratado',
        issued_at = now(),
        sent_payload = p_payload,
        antt_operation_id = v_operation,
        antt_operation_year = v_year,
        ciot_code = case when v_contingency is not null then v_operation end,
        ciot_verifier = null,
        protocol = null,
        antt_notice = null,
        last_error_code = null,
        last_error_message = null,
        last_error_kind = null,
        sync_due_at = now() + case when v_contingency is not null then interval '1 minute' else interval '2 minutes' end,
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object(
          'origens', coalesce(p_origins, '{}'::jsonb),
          'impressao', p_fingerprint,
          'envio', jsonb_build_object('por', p_actor, 'em', now(), 'correlacao', p_correlation),
          'piso', v_piso,
          'validacao', v_validation.id,
          'operacoesAnteriores', v_history,
          'contingencia', case when v_contingency is not null then jsonb_build_object(
            'situacao', 'aguardando', 'justificativa', v_justification,
            'declaradaEm', p_payload ->> 'DataDeclaracao', 'registradaEm', now(),
            'por', p_actor, 'porNome', private.smartflow_user_label(p_actor)) end,
          'antt', null,
          'erros', '[]'::jsonb,
          'ultimaFalha', null,
          'avisoNaoRecuperado', null
        )
    where d.id = v_id;
  else
    v_id := gen_random_uuid();
    insert into public.freight_fiscal_documents (
      id, tenant_id, freight_id, doc_type, status, provider, environment, reference, issuer_cnpj,
      issued_at, sent_payload, antt_operation_id, antt_operation_year, ciot_code,
      replaces_document_id, sync_due_at, metadata, created_by
    ) values (
      v_id, v_freight.tenant_id, p_freight_id, 'ciot', v_status, 'antt', p_environment,
      private.smartflow_reference('ciot', v_id), p_payload ->> 'CpfCnpjContratado', now(), p_payload,
      v_operation, v_year, case when v_contingency is not null then v_operation end,
      case when v_doc.id is not null then v_doc.id end,
      now() + case when v_contingency is not null then interval '1 minute' else interval '2 minutes' end,
      jsonb_strip_nulls(jsonb_build_object(
        'origens', coalesce(p_origins, '{}'::jsonb),
        'impressao', p_fingerprint,
        'envio', jsonb_build_object('por', p_actor, 'em', now(), 'correlacao', p_correlation),
        'piso', v_piso,
        'validacao', v_validation.id,
        'contingencia', case when v_contingency is not null then jsonb_build_object(
          'situacao', 'aguardando', 'justificativa', v_justification,
          'declaradaEm', p_payload ->> 'DataDeclaracao', 'registradaEm', now(),
          'por', p_actor, 'porNome', private.smartflow_user_label(p_actor)) end
      )),
      p_actor
    );
  end if;
  perform set_config('smartflow.message', '', true);

  select * into v_doc from public.freight_fiscal_documents where id = v_id;
  return jsonb_build_object(
    'documentId', v_doc.id,
    'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id,
    'reference', v_doc.reference,
    'environment', v_doc.environment,
    'status', v_doc.status,
    'operationId', v_doc.antt_operation_id,
    'operationYear', v_doc.antt_operation_year,
    'reused', v_reused,
    'previousStatus', v_previous
  );
end;
$$;

-- 8. Resultado da ANTT (23 a 25 e 29) -------------------------------------------------------------

-- Aplica o que a ANTT respondeu (declaracao, consulta ou transmissao da contingencia). Nunca volta
-- atras: CIOT gerado so completa dados que faltavam; cancelado e encerrado nao mudam por aqui.
-- p_result: status (processando, contingencia, gerado, rejeitado, pendente), code, verifier,
-- protocol, notice, codes, messages, errors, errorCode, errorMessage, errorKind, observedAt,
-- operation (declaracao, consulta, transmissao), raw.
create or replace function public.smartflow_ciot_apply(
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
  v_previous text;
  v_observed timestamptz := nullif(p_result ->> 'observedAt', '')::timestamptz;
  v_code text := nullif(regexp_replace(coalesce(p_result ->> 'code', ''), '[^0-9A-Za-z]', '', 'g'), '');
  v_verifier text := nullif(regexp_replace(coalesce(p_result ->> 'verifier', ''), '[^0-9]', '', 'g'), '');
  v_notice text := left(nullif(btrim(coalesce(p_result ->> 'notice', '')), ''), 1000);
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'errorMessage', '')), ''), 1000);
  v_antt jsonb := jsonb_strip_nulls(jsonb_build_object(
    'codigos', p_result -> 'codes', 'mensagens', p_result -> 'messages',
    'protocolo', p_result ->> 'protocol', 'operacao', p_result ->> 'operation', 'em', now()));
  v_expired boolean := false;
  v_failure jsonb;
begin
  if p_source is null or p_source not in ('emissao', 'agendada', 'operador') then
    raise exception 'SMARTFLOW_CIOT_SOURCE_INVALID' using errcode = '22023';
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_doc.provider <> 'antt' then
    raise exception 'SMARTFLOW_CIOT_NOT_DIRECT' using errcode = '22023';
  end if;
  if v_next is null or v_next not in ('processando', 'contingencia', 'gerado', 'rejeitado', 'pendente') then
    raise exception 'SMARTFLOW_CIOT_RESULT_INVALID' using errcode = '22023';
  end if;
  if v_code is not null and v_code !~ '^[0-9A-Za-z]{12}$' then
    v_code := null;
  end if;
  if v_verifier is not null and v_verifier !~ '^[0-9]{4}$' then
    v_verifier := null;
  end if;

  v_previous := v_doc.status;
  v_apply := case v_doc.status
    when 'processando' then v_next in ('processando', 'gerado', 'rejeitado', 'pendente')
    when 'contingencia' then v_next in ('contingencia', 'gerado', 'rejeitado')
    when 'pendente' then v_next = 'gerado'
    when 'gerado' then v_next = 'gerado'
    else false
  end;
  -- Resposta observada antes do envio atual e de uma tentativa anterior.
  if v_apply and v_observed is not null and v_doc.issued_at is not null and v_observed < v_doc.issued_at
    and v_next <> 'gerado'
  then
    v_apply := false;
  end if;

  perform private.smartflow_antt_actor(p_actor, p_correlation);
  v_failure := case when v_message is not null
    then jsonb_build_object('em', now(), 'mensagem', v_message, 'codigo', left(p_result ->> 'errorCode', 40)) end;

  if not v_apply then
    update public.freight_fiscal_documents d
    set last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end
    where d.id = p_document_id;
  elsif v_next = 'gerado' then
    update public.freight_fiscal_documents d
    set status = 'gerado',
        ciot_code = coalesce(v_code, d.ciot_code, d.antt_operation_id),
        ciot_verifier = coalesce(v_verifier, d.ciot_verifier),
        protocol = coalesce(nullif(p_result ->> 'protocol', ''), d.protocol),
        antt_notice = coalesce(v_notice, d.antt_notice),
        authorized_at = coalesce(d.authorized_at, now()),
        last_error_code = null,
        last_error_message = null,
        last_error_kind = null,
        provider_response = coalesce(p_result -> 'raw', d.provider_response),
        sync_due_at = case when d.status = 'gerado' then d.sync_due_at else null end,
        sync_attempts = case when d.status = 'gerado' then d.sync_attempts else 0 end,
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        metadata = (d.metadata || jsonb_strip_nulls(jsonb_build_object(
          'antt', case when d.status <> 'gerado' then v_antt end,
          'avisoNaoRecuperado', case when d.status <> 'gerado' and v_notice is null
            and coalesce(p_result ->> 'operation', '') = 'consulta' then true end,
          'contingencia', case when d.status = 'contingencia'
            then coalesce(d.metadata -> 'contingencia', '{}'::jsonb)
              || jsonb_build_object('situacao', 'transmitida', 'transmitidaEm', now()) end
        ))) - case when d.status <> 'gerado' then 'ultimaFalha' else '' end
    where d.id = p_document_id;
  elsif v_next = 'rejeitado' then
    update public.freight_fiscal_documents d
    set status = 'rejeitado',
        ciot_code = case when d.status = 'contingencia' then null else d.ciot_code end,
        last_error_code = left(coalesce(nullif(p_result ->> 'errorCode', ''), p_result -> 'codes' ->> 0), 40),
        last_error_message = coalesce(v_message, 'A ANTT recusou a declaração.'),
        last_error_kind = coalesce(nullif(p_result ->> 'errorKind', ''), 'negocio'),
        provider_response = coalesce(p_result -> 'raw', d.provider_response),
        sync_due_at = null,
        sync_attempts = 0,
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        metadata = (d.metadata || jsonb_strip_nulls(jsonb_build_object(
          'antt', v_antt,
          'erros', coalesce(p_result -> 'errors', '[]'::jsonb),
          'contingencia', case when d.status = 'contingencia'
            then coalesce(d.metadata -> 'contingencia', '{}'::jsonb)
              || jsonb_build_object('situacao', 'recusada', 'recusadaEm', now()) end
        ))) - 'ultimaFalha'
    where d.id = p_document_id;
  elsif v_next = 'pendente' then
    -- A ANTT nao registrou a declaracao (consulta sem resultado): falha tecnica, nao rejeicao.
    update public.freight_fiscal_documents d
    set status = 'pendente',
        last_error_code = left(nullif(p_result ->> 'errorCode', ''), 40),
        last_error_message = coalesce(v_message, 'A ANTT não registrou a declaração.'),
        last_error_kind = 'tecnico',
        sync_due_at = null,
        sync_attempts = 0,
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        metadata = (d.metadata || jsonb_strip_nulls(jsonb_build_object('antt', v_antt))) - 'ultimaFalha'
    where d.id = p_document_id;
  elsif v_next = 'contingencia' then
    -- A ANTT continua fora: transmite de novo mais tarde, ate o prazo de 168 horas (D64).
    v_expired := coalesce((v_doc.metadata -> 'contingencia' ->> 'registradaEm')::timestamptz, v_doc.issued_at)
      < now() - interval '168 hours';
    update public.freight_fiscal_documents d
    set sync_attempts = d.sync_attempts + 1,
        sync_due_at = case when v_expired then null
          else now() + private.smartflow_cte_backoff(d.sync_attempts + 1) end,
        last_synced_at = now(),
        last_sync_source = case when p_source = 'emissao' then 'agendada' else p_source end,
        metadata = d.metadata || jsonb_strip_nulls(jsonb_build_object(
          'ultimaFalha', v_failure,
          'contingencia', case when v_expired
            then coalesce(d.metadata -> 'contingencia', '{}'::jsonb)
              || jsonb_build_object('situacao', 'prazo_vencido', 'vencidaEm', now()) end
        ))
    where d.id = p_document_id;
    if v_expired and coalesce(v_doc.metadata -> 'contingencia' ->> 'situacao', '') <> 'prazo_vencido' then
      perform private.smartflow_log_event(
        v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.contingencia_vencida', v_doc.status, null,
        'A ANTT não recebeu a declaração em contingência dentro de 168 horas. Regularize na ANTT.',
        jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code),
        'ciot:' || v_doc.id || ':contingencia_vencida'
      );
    end if;
  else
    -- Continua sem resposta conclusiva: consulta de novo com espera crescente (D10, D60).
    update public.freight_fiscal_documents d
    set sync_attempts = case when p_source = 'emissao' then d.sync_attempts else d.sync_attempts + 1 end,
        sync_due_at = now() + private.smartflow_cte_backoff(
          case when p_source = 'emissao' then 0 else d.sync_attempts + 1 end),
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        -- O envio sem resposta fica no cartao como falha tecnica ("a ANTT nao respondeu"); a
        -- consulta que tambem falha nao apaga o motivo do envio.
        last_error_code = case when p_source = 'emissao' and v_message is not null
          then left(nullif(p_result ->> 'errorCode', ''), 40) else d.last_error_code end,
        last_error_message = case when p_source = 'emissao' and v_message is not null
          then v_message else d.last_error_message end,
        last_error_kind = case when p_source = 'emissao' and v_message is not null
          then 'tecnico' else d.last_error_kind end,
        metadata = d.metadata || jsonb_strip_nulls(jsonb_build_object('ultimaFalha', v_failure))
    where d.id = p_document_id;
    -- Falha tecnica no envio: a tela mostra "ANTT indisponivel", nao uma rejeicao (29).
    if p_source = 'emissao' and v_message is not null then
      perform private.smartflow_log_event(
        v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.antt_indisponivel', v_doc.status, null,
        v_message,
        jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'operacao', v_doc.antt_operation_id,
          'erro', p_result ->> 'errorCode')),
        'ciot:' || v_doc.id || ':indisponivel:' || floor(extract(epoch from v_doc.issued_at))::bigint
      );
    end if;
  end if;

  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;

  -- AvisoTransportador: apresentacao obrigatoria (24). Vai para a timeline em destaque.
  if v_doc.status = 'gerado' and v_notice is not null then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.aviso_transportador', null, null, v_notice,
      jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code),
      'ciot:' || v_doc.id || ':aviso:' || md5(v_notice)
    );
  end if;
  -- Gerado depois do fim da viagem: o encerramento ja fica agendado.
  if v_apply and v_doc.status = 'gerado' and v_previous <> 'gerado'
    and private.smartflow_ciot_trip_finished(v_doc.freight_id)
  then
    perform private.smartflow_ciot_schedule_close(v_doc.freight_id, 'A viagem já estava concluída quando o CIOT foi gerado.');
  end if;
  if p_source = 'operador' then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.consultado', null, v_doc.status, null,
      jsonb_build_object('referencia', v_doc.reference, 'situacao', v_doc.status,
        'mudou', v_doc.status is distinct from v_previous)
    );
  end if;

  return jsonb_build_object(
    'documentId', v_doc.id,
    'status', v_doc.status,
    'previousStatus', v_previous,
    'applied', v_apply,
    'reference', v_doc.reference,
    'environment', v_doc.environment,
    'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id,
    'code', v_doc.ciot_code,
    'verifier', v_doc.ciot_verifier,
    'syncDueAt', v_doc.sync_due_at
  );
end;
$$;

-- Trabalhos vencidos para o agendador (D10): consultar declaracao sem resposta, transmitir
-- contingencia e encerrar viagem concluida. Quem pega ganha 2 minutos de folga.
create or replace function public.smartflow_ciot_due(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_ids uuid[];
begin
  -- Encerramento agendado de viagem que voltou para tras: espera a viagem terminar de novo.
  update public.freight_fiscal_documents d
  set sync_due_at = null,
      metadata = d.metadata || jsonb_build_object('encerramento',
        coalesce(d.metadata -> 'encerramento', '{}'::jsonb)
          || jsonb_build_object('situacao', 'aguardando', 'desagendadoEm', now()))
  where d.doc_type = 'ciot' and d.provider = 'antt' and d.status = 'gerado'
    and d.sync_due_at is not null and d.sync_due_at <= now()
    and coalesce(d.metadata -> 'encerramento' ->> 'situacao', '') in ('agendado', 'erro')
    and not private.smartflow_ciot_trip_finished(d.freight_id);

  -- Documento sem trabalho pendente sai da fila.
  update public.freight_fiscal_documents d
  set sync_due_at = null
  where d.doc_type = 'ciot' and d.provider = 'antt'
    and d.sync_due_at is not null and d.sync_due_at <= now()
    and not (
      d.status in ('processando', 'contingencia')
      or (d.status = 'gerado' and coalesce(d.metadata -> 'encerramento' ->> 'situacao', '') in ('agendado', 'erro', 'enviando'))
    );

  select coalesce(array_agg(id), '{}') into v_ids
  from (
    select d.id
    from public.freight_fiscal_documents d
    where d.doc_type = 'ciot'
      and d.provider = 'antt'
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
      'job', case
        when d.status = 'processando' then 'consultar'
        when d.status = 'contingencia' then 'transmitir'
        else 'encerrar'
      end,
      'operationId', d.antt_operation_id, 'operationYear', d.antt_operation_year,
      'attempts', d.sync_attempts,
      'payload', case when d.status = 'contingencia' then d.sent_payload end
    ) order by d.sync_due_at)
    from public.freight_fiscal_documents d where d.id = any (v_ids)
  ), '[]'::jsonb);
end;
$$;

-- Consulta que nao conseguiu falar com a ANTT: tenta de novo com espera crescente, sem mudar a
-- situacao do CIOT.
create or replace function public.smartflow_ciot_reschedule(p_document_id uuid, p_message text default null)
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
      sync_due_at = now() + private.smartflow_cte_backoff(d.sync_attempts + 1),
      metadata = case when nullif(btrim(coalesce(p_message, '')), '') is null then d.metadata
        else d.metadata || jsonb_build_object('ultimaFalha',
          jsonb_build_object('em', now(), 'mensagem', left(btrim(p_message), 500))) end
  where d.id = p_document_id and d.doc_type = 'ciot' and d.sync_due_at is not null
  returning d.sync_due_at into v_due;
  return v_due;
end;
$$;

-- 9. Encerramento (28) ---------------------------------------------------------------------------

create or replace function public.smartflow_ciot_begin_close(
  p_document_id uuid,
  p_actor uuid,
  p_correlation uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.provider <> 'antt' then
    raise exception 'SMARTFLOW_CIOT_NOT_DIRECT' using errcode = '22023';
  end if;
  if v_doc.status <> 'gerado' then
    raise exception 'SMARTFLOW_CIOT_NOT_GENERATED' using errcode = '22023';
  end if;
  if not private.smartflow_ciot_trip_finished(v_doc.freight_id) then
    raise exception 'SMARTFLOW_CIOT_CLOSE_TOO_EARLY' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'encerramento' ->> 'situacao' = 'enviando'
    and coalesce((v_doc.metadata -> 'encerramento' ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes'
  then
    raise exception 'SMARTFLOW_CIOT_CLOSE_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'cancelamento' ->> 'situacao' = 'enviando'
    and coalesce((v_doc.metadata -> 'cancelamento' ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes'
  then
    raise exception 'SMARTFLOW_CIOT_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_ciot_rectifications r where r.document_id = v_doc.id and r.status = 'processando') then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS' using errcode = '22023';
  end if;

  perform private.smartflow_antt_actor(p_actor, p_correlation);
  update public.freight_fiscal_documents d
  set metadata = d.metadata || jsonb_build_object('encerramento',
        coalesce(d.metadata -> 'encerramento', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
          'situacao', 'enviando', 'em', now(), 'por', p_actor,
          'porNome', case when p_actor is not null then private.smartflow_user_label(p_actor) end)))
  where d.id = v_doc.id;
  if p_actor is not null then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.encerramento_solicitado', v_doc.status, null,
      null, jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code)
    );
  end if;
  return jsonb_build_object(
    'documentId', v_doc.id, 'tenantId', v_doc.tenant_id, 'freightId', v_doc.freight_id,
    'reference', v_doc.reference, 'environment', v_doc.environment,
    'code', v_doc.ciot_code, 'verifier', v_doc.ciot_verifier,
    'operationId', v_doc.antt_operation_id, 'operationYear', v_doc.antt_operation_year,
    'operationType', v_doc.sent_payload ->> 'TipoOperacao',
    'weight', private.smartflow_ciot_current_values(v_doc) ->> 'pesoCarga',
    'tripStart', private.smartflow_ciot_trip_start(v_doc),
    'attempts', v_doc.sync_attempts
  );
end;
$$;

-- p_result: outcome (encerrado, recusado, erro), codes, messages, message, protocol, closedAt.
create or replace function public.smartflow_ciot_finish_close(p_document_id uuid, p_actor uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_outcome text := p_result ->> 'outcome';
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'message', '')), ''), 500);
  v_attempts integer;
  v_info jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('encerrado', 'recusado', 'erro') then
    raise exception 'SMARTFLOW_CIOT_RESULT_INVALID' using errcode = '22023';
  end if;
  perform private.smartflow_antt_actor(p_actor, null);
  v_info := jsonb_strip_nulls(jsonb_build_object(
    'codigos', p_result -> 'codes', 'mensagem', v_message, 'protocolo', p_result ->> 'protocol',
    'concluidoEm', now()));

  if v_outcome = 'encerrado' then
    if v_doc.status <> 'gerado' then
      return jsonb_build_object('status', v_doc.status);
    end if;
    update public.freight_fiscal_documents d
    set status = 'encerrado',
        closed_at = coalesce(nullif(p_result ->> 'closedAt', '')::timestamptz, now()),
        sync_due_at = null,
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object('encerramento',
          coalesce(d.metadata -> 'encerramento', '{}'::jsonb) || v_info || jsonb_build_object('situacao', 'encerrado'))
    where d.id = p_document_id;
  elsif v_outcome = 'recusado' then
    update public.freight_fiscal_documents d
    set sync_due_at = null,
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object('encerramento',
          coalesce(d.metadata -> 'encerramento', '{}'::jsonb) || v_info || jsonb_build_object('situacao', 'recusado'))
    where d.id = p_document_id;
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.encerramento_recusado', v_doc.status, v_doc.status,
      coalesce(v_message, 'A ANTT recusou o encerramento.'),
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code,
        'codigos', p_result -> 'codes'))
    );
  else
    -- Falha tecnica: tenta de novo com espera crescente; depois de 12 tentativas para e fica
    -- visivel ate alguem regularizar (28: falha nao encerra nada em silencio).
    v_attempts := v_doc.sync_attempts + 1;
    update public.freight_fiscal_documents d
    set sync_attempts = v_attempts,
        sync_due_at = case when v_attempts < 12 then now() + private.smartflow_cte_backoff(v_attempts) end,
        metadata = d.metadata || jsonb_build_object('encerramento',
          coalesce(d.metadata -> 'encerramento', '{}'::jsonb) || v_info
            || jsonb_build_object('situacao', 'erro', 'tentativas', v_attempts, 'parado', v_attempts >= 12))
    where d.id = p_document_id;
    if v_attempts = 1 or v_attempts = 12 then
      perform private.smartflow_log_event(
        v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.encerramento_falhou', v_doc.status, v_doc.status,
        case when v_attempts >= 12
          then 'A ANTT não respondeu ao encerramento depois de 12 tentativas. Tente de novo pela tela.'
          else coalesce(v_message, 'A ANTT não respondeu ao encerramento. O FrotaK tenta de novo sozinho.') end,
        jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code, 'tentativas', v_attempts)
      );
    end if;
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  return jsonb_build_object('status', v_doc.status, 'reference', v_doc.reference,
    'situacao', v_doc.metadata -> 'encerramento' ->> 'situacao', 'syncDueAt', v_doc.sync_due_at);
end;
$$;

-- 10. Cancelamento (27) --------------------------------------------------------------------------

create or replace function public.smartflow_ciot_begin_cancel(p_document_id uuid, p_actor uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_deadline timestamptz;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.provider <> 'antt' then
    raise exception 'SMARTFLOW_CIOT_NOT_DIRECT' using errcode = '22023';
  end if;
  if v_doc.status <> 'gerado' then
    raise exception 'SMARTFLOW_CIOT_NOT_GENERATED' using errcode = '22023';
  end if;
  if char_length(v_reason) < 15 or char_length(v_reason) > 255 then
    raise exception 'SMARTFLOW_CIOT_CANCEL_REASON' using errcode = '22023';
  end if;
  v_deadline := private.smartflow_ciot_cancel_deadline(v_doc);
  if v_deadline is not null and now() > v_deadline then
    raise exception 'SMARTFLOW_CIOT_CANCEL_DEADLINE' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'cancelamento' ->> 'situacao' = 'enviando'
    and coalesce((v_doc.metadata -> 'cancelamento' ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes'
  then
    raise exception 'SMARTFLOW_CIOT_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'encerramento' ->> 'situacao' = 'enviando'
    and coalesce((v_doc.metadata -> 'encerramento' ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes'
  then
    raise exception 'SMARTFLOW_CIOT_CLOSE_IN_PROGRESS' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_ciot_rectifications r where r.document_id = v_doc.id and r.status = 'processando') then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS' using errcode = '22023';
  end if;
  -- O MDF-e leva o CIOT: cancela ou encerra o MDF-e antes.
  if exists (
    select 1 from public.freight_fiscal_documents m
    where m.freight_id = v_doc.freight_id and m.doc_type = 'mdfe' and m.status in ('processando', 'autorizado')
  ) then
    raise exception 'SMARTFLOW_CIOT_CANCEL_MDFE' using errcode = '22023';
  end if;

  perform private.smartflow_antt_actor(p_actor, null);
  update public.freight_fiscal_documents
  set metadata = metadata || jsonb_build_object('cancelamento', jsonb_build_object(
    'situacao', 'enviando', 'motivo', v_reason, 'por', p_actor,
    'porNome', private.smartflow_user_label(p_actor), 'em', now()))
  where id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.cancelamento_solicitado', v_doc.status, null,
    v_reason, jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code)
  );
  return jsonb_build_object(
    'documentId', v_doc.id, 'tenantId', v_doc.tenant_id, 'freightId', v_doc.freight_id,
    'reference', v_doc.reference, 'environment', v_doc.environment, 'reason', v_reason,
    'code', v_doc.ciot_code, 'verifier', v_doc.ciot_verifier,
    'operationId', v_doc.antt_operation_id, 'operationYear', v_doc.antt_operation_year
  );
end;
$$;

-- p_result: outcome (cancelado, recusado, erro), codes, message, protocol, cancelledAt.
create or replace function public.smartflow_ciot_finish_cancel(p_document_id uuid, p_actor uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_outcome text := p_result ->> 'outcome';
  v_reason text;
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'message', '')), ''), 500);
  v_info jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('cancelado', 'recusado', 'erro') then
    raise exception 'SMARTFLOW_CIOT_RESULT_INVALID' using errcode = '22023';
  end if;
  v_reason := v_doc.metadata -> 'cancelamento' ->> 'motivo';
  perform private.smartflow_antt_actor(p_actor, null);
  v_info := jsonb_strip_nulls(jsonb_build_object(
    'codigos', p_result -> 'codes', 'mensagem', v_message, 'protocolo', p_result ->> 'protocol',
    'concluidoEm', now()));

  if v_outcome = 'cancelado' then
    if v_doc.status <> 'gerado' then
      return jsonb_build_object('status', v_doc.status);
    end if;
    perform set_config('smartflow.message', 'Motivo: ' || coalesce(v_reason, ''), true);
    update public.freight_fiscal_documents d
    set status = 'cancelado',
        cancelled_at = coalesce(nullif(p_result ->> 'cancelledAt', '')::timestamptz, now()),
        cancel_reason = case when char_length(coalesce(v_reason, '')) between 15 and 255 then v_reason end,
        sync_due_at = null,
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object('cancelamento',
          coalesce(d.metadata -> 'cancelamento', '{}'::jsonb) || v_info || jsonb_build_object('situacao', 'cancelado'))
    where d.id = p_document_id;
    perform set_config('smartflow.message', '', true);
  else
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object('cancelamento',
          coalesce(d.metadata -> 'cancelamento', '{}'::jsonb) || v_info
            || jsonb_build_object('situacao', case when v_outcome = 'recusado' then 'recusado' else 'erro' end))
    where d.id = p_document_id;
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot',
      case when v_outcome = 'recusado' then 'ciot.cancelamento_recusado' else 'ciot.cancelamento_falhou' end,
      v_doc.status, v_doc.status,
      coalesce(v_message, case when v_outcome = 'recusado' then 'A ANTT recusou o cancelamento.'
        else 'A ANTT não respondeu ao cancelamento. Tente de novo.' end),
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code,
        'codigos', p_result -> 'codes', 'motivo', v_reason))
    );
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  return jsonb_build_object('status', v_doc.status, 'reference', v_doc.reference,
    'situacao', v_doc.metadata -> 'cancelamento' ->> 'situacao');
end;
$$;

-- 11. Retificacao (26) ---------------------------------------------------------------------------

-- So carga fracionada (DCS, regra B121: lotacao nao retifica; cancela e declara de novo). Campos:
-- valorFrete, naturezaCarga, pesoCarga e tipoCarga.
create or replace function public.smartflow_ciot_begin_rectification(
  p_document_id uuid,
  p_actor uuid,
  p_changes jsonb,
  p_reason text,
  p_correlation uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_before jsonb;
  v_after jsonb;
  v_number numeric;
  v_key text;
  v_id uuid;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.provider <> 'antt' then
    raise exception 'SMARTFLOW_CIOT_NOT_DIRECT' using errcode = '22023';
  end if;
  if v_doc.status <> 'gerado' then
    raise exception 'SMARTFLOW_CIOT_NOT_GENERATED' using errcode = '22023';
  end if;
  if coalesce(v_doc.sent_payload ->> 'TipoOperacao', '') <> '2' then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_LOTACAO' using errcode = '22023';
  end if;
  if char_length(v_reason) < 8 or char_length(v_reason) > 500 then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_REASON' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_ciot_rectifications r where r.document_id = v_doc.id and r.status = 'processando') then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.metadata -> 'cancelamento' ->> 'situacao' = 'enviando'
    or v_doc.metadata -> 'encerramento' ->> 'situacao' = 'enviando'
  then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS' using errcode = '22023';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
  end if;

  v_before := private.smartflow_ciot_current_values(v_doc);
  v_after := v_before;
  for v_key in select jsonb_object_keys(p_changes) loop
    if v_key not in ('valorFrete', 'naturezaCarga', 'pesoCarga', 'tipoCarga') then
      raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
    end if;
  end loop;
  if p_changes ? 'valorFrete' then
    v_number := private.smartflow_try_numeric(p_changes ->> 'valorFrete');
    if v_number is null or v_number <= 0 or v_number >= 10000000000 then
      raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
    end if;
    v_after := v_after || jsonb_build_object('valorFrete', to_char(round(v_number, 2), 'FM9999999990.00'));
  end if;
  if p_changes ? 'pesoCarga' then
    v_number := private.smartflow_try_numeric(p_changes ->> 'pesoCarga');
    if v_number is null or v_number <= 0 or v_number >= 9999999.99 then
      raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
    end if;
    v_after := v_after || jsonb_build_object('pesoCarga', to_char(round(v_number, 2), 'FM9999990.00'));
  end if;
  if p_changes ? 'naturezaCarga' then
    if coalesce(p_changes ->> 'naturezaCarga', '') !~ '^[0-9]{4}$' then
      raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
    end if;
    v_after := v_after || jsonb_build_object('naturezaCarga', p_changes ->> 'naturezaCarga');
  end if;
  if p_changes ? 'tipoCarga' then
    if coalesce(p_changes ->> 'tipoCarga', '') !~ '^[0-9]{1,2}$'
      or (p_changes ->> 'tipoCarga')::integer not between 1 and 12
    then
      raise exception 'SMARTFLOW_CIOT_RECTIFY_INVALID' using errcode = '22023';
    end if;
    v_after := v_after || jsonb_build_object('tipoCarga', ((p_changes ->> 'tipoCarga')::integer)::text);
  end if;
  if v_after = v_before then
    raise exception 'SMARTFLOW_CIOT_RECTIFY_UNCHANGED' using errcode = '22023';
  end if;

  perform private.smartflow_antt_actor(p_actor, p_correlation);
  insert into public.freight_ciot_rectifications (
    tenant_id, freight_id, document_id, reason, before_values, after_values, correlation_id,
    requested_by, requested_by_label
  ) values (
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, v_reason, v_before, v_after, p_correlation,
    p_actor, private.smartflow_user_label(p_actor)
  )
  returning id into v_id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'ciot', 'ciot.retificacao_solicitada', null, null, v_reason,
    jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code, 'antes', v_before, 'depois', v_after)
  );
  return jsonb_build_object(
    'rectificationId', v_id, 'documentId', v_doc.id, 'tenantId', v_doc.tenant_id,
    'freightId', v_doc.freight_id, 'reference', v_doc.reference, 'environment', v_doc.environment,
    'code', v_doc.ciot_code, 'verifier', v_doc.ciot_verifier,
    'operationId', v_doc.antt_operation_id, 'operationYear', v_doc.antt_operation_year,
    'before', v_before, 'after', v_after
  );
end;
$$;

-- p_result: outcome (retificada, recusada, erro), codes, message, protocol.
create or replace function public.smartflow_ciot_finish_rectification(
  p_rectification_id uuid,
  p_actor uuid,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row public.freight_ciot_rectifications;
  v_outcome text := p_result ->> 'outcome';
  v_message text := left(nullif(btrim(coalesce(p_result ->> 'message', '')), ''), 1000);
  v_codes jsonb := case when jsonb_typeof(p_result -> 'codes') = 'array' then p_result -> 'codes' else '[]'::jsonb end;
begin
  select * into v_row from public.freight_ciot_rectifications where id = p_rectification_id for update;
  if not found then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('retificada', 'recusada', 'erro') then
    raise exception 'SMARTFLOW_CIOT_RESULT_INVALID' using errcode = '22023';
  end if;
  if v_row.status <> 'processando' then
    return jsonb_build_object('status', v_row.status);
  end if;
  perform private.smartflow_antt_actor(p_actor, v_row.correlation_id);
  update public.freight_ciot_rectifications
  set status = v_outcome,
      codes = v_codes,
      message = v_message,
      protocol = left(p_result ->> 'protocol', 60),
      finished_at = now()
  where id = p_rectification_id;
  if v_outcome = 'retificada' then
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object('vigente', v_row.after_values,
      'retificadoEm', now())
    where d.id = v_row.document_id;
  end if;
  perform private.smartflow_log_event(
    v_row.tenant_id, v_row.freight_id, v_row.document_id, 'ciot',
    case v_outcome
      when 'retificada' then 'ciot.retificado'
      when 'recusada' then 'ciot.retificacao_recusada'
      else 'ciot.retificacao_falhou'
    end,
    null, null,
    coalesce(v_message, case v_outcome
      when 'retificada' then null
      when 'recusada' then 'A ANTT recusou a retificação.'
      else 'A ANTT não respondeu à retificação. Tente de novo.' end),
    jsonb_strip_nulls(jsonb_build_object(
      'antes', v_row.before_values, 'depois', v_row.after_values, 'motivo', v_row.reason,
      'protocolo', p_result ->> 'protocol', 'codigos', case when jsonb_array_length(v_codes) > 0 then v_codes end
    )),
    case when v_outcome = 'retificada' then 'ciot:retificacao:' || v_row.id end
  );
  return jsonb_build_object('status', v_outcome);
end;
$$;

-- 12. Registro manual (U2, D65) ------------------------------------------------------------------

-- CIOT de terceiro (gerado pela instituicao de pagamento, IPEF) ou gerado fora do FrotaK, com o
-- comprovante enviado ao bucket na pasta "ciot" do frete. Sessao do usuario, permissao de emitir;
-- trocar um CIOT manual ja registrado exige tambem a de cancelar. p_input: code, verifier,
-- institution, responsibleTaxId, note, file {path, name, mime, size}, replace {documentId, reason}.
create or replace function public.smartflow_ciot_register_manual(p_freight_id uuid, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, storage
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_code text := regexp_replace(coalesce(p_input ->> 'code', ''), '[^0-9]', '', 'g');
  v_verifier text := nullif(regexp_replace(coalesce(p_input ->> 'verifier', ''), '[^0-9]', '', 'g'), '');
  v_institution text := nullif(btrim(regexp_replace(coalesce(p_input ->> 'institution', ''), '\s+', ' ', 'g')), '');
  v_responsible text := nullif(regexp_replace(upper(coalesce(p_input ->> 'responsibleTaxId', '')), '[^0-9A-Z]', '', 'g'), '');
  v_note text := nullif(btrim(coalesce(p_input ->> 'note', '')), '');
  v_path text := btrim(coalesce(p_input -> 'file' ->> 'path', ''));
  v_name text := btrim(coalesce(p_input -> 'file' ->> 'name', ''));
  v_replace_id text := nullif(btrim(coalesce(p_input -> 'replace' ->> 'documentId', '')), '');
  v_replace_reason text := btrim(regexp_replace(coalesce(p_input -> 'replace' ->> 'reason', ''), '\s+', ' ', 'g'));
  v_object record;
  v_mime text;
  v_size bigint;
  v_provider text;
  v_doc public.freight_fiscal_documents;
  v_id uuid;
  v_user uuid := auth.uid();
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.issue');
  perform private.smartflow_session_actor();
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_CIOT_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' then
    raise exception 'SMARTFLOW_CIOT_CODE_INVALID' using errcode = '22023';
  end if;
  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  if coalesce((v_state.doc_requirements ->> 'ciot')::boolean, true) = false then
    raise exception 'SMARTFLOW_CIOT_NOT_REQUIRED' using errcode = '22023';
  end if;

  -- CIOT de 12 digitos, com ou sem os 4 do codigo verificador.
  if char_length(v_code) = 16 and v_verifier is null then
    v_verifier := right(v_code, 4);
    v_code := left(v_code, 12);
  end if;
  if v_code !~ '^[0-9]{12}$' or (v_verifier is not null and v_verifier !~ '^[0-9]{4}$') then
    raise exception 'SMARTFLOW_CIOT_CODE_INVALID' using errcode = '22023';
  end if;
  v_provider := case when v_state.fleet_type = 'terceiro' then 'ipef' else 'upload' end;
  if (v_provider = 'ipef' and v_institution is null)
    or (v_institution is not null and char_length(v_institution) not between 2 and 120)
  then
    raise exception 'SMARTFLOW_CIOT_INSTITUTION_REQUIRED' using errcode = '22023';
  end if;
  if (v_provider = 'ipef' and v_responsible is null)
    or (v_responsible is not null and not (
      private.smartflow_valid_cnpj(v_responsible) or private.smartflow_valid_cpf(v_responsible)))
  then
    raise exception 'SMARTFLOW_CIOT_RESPONSIBLE_INVALID' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'SMARTFLOW_CIOT_NOTE_TOO_LONG' using errcode = '22023';
  end if;

  -- Comprovante no bucket, na pasta do frete, ainda sem uso.
  if v_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/ciot/[A-Za-z0-9._-]{1,200}$'
    or split_part(v_path, '/', 1) <> v_freight.tenant_id::text
    or split_part(v_path, '/', 2) <> p_freight_id::text
    or char_length(v_name) not between 1 and 255
  then
    raise exception 'SMARTFLOW_CIOT_FILE_INVALID' using errcode = '22023';
  end if;
  select o.metadata into v_object
  from storage.objects o
  where o.bucket_id = 'freight-documents' and o.name = v_path;
  if not found then
    raise exception 'SMARTFLOW_CIOT_FILE_MISSING' using errcode = 'P0002';
  end if;
  v_mime := lower(coalesce(nullif(v_object.metadata ->> 'mimetype', ''), p_input -> 'file' ->> 'mime', ''));
  v_size := coalesce(private.smartflow_try_numeric(v_object.metadata ->> 'size'),
    private.smartflow_try_numeric(p_input -> 'file' ->> 'size'))::bigint;
  if v_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
    or v_size is null or v_size <= 0 or v_size > 20 * 1024 * 1024
  then
    raise exception 'SMARTFLOW_CIOT_FILE_INVALID' using errcode = '22023';
  end if;
  if exists (select 1 from public.freight_fiscal_documents d where d.pdf_storage_path = v_path) then
    raise exception 'SMARTFLOW_CIOT_FILE_IN_USE' using errcode = '23505';
  end if;

  -- O mesmo CIOT nao vale para dois fretes.
  if exists (
    select 1 from public.freight_fiscal_documents d
    where d.tenant_id = v_freight.tenant_id and d.doc_type = 'ciot' and d.ciot_code = v_code
      and d.freight_id <> p_freight_id and d.status in ('contingencia', 'gerado', 'encerrado')
  ) then
    raise exception 'SMARTFLOW_CIOT_CODE_IN_USE' using errcode = '23505';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || p_freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_ciot(p_freight_id)
  for update;

  if v_doc.status in ('processando', 'contingencia') then
    raise exception 'SMARTFLOW_CIOT_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.status = 'encerrado' or (v_doc.status = 'gerado' and v_doc.provider = 'antt') then
    raise exception 'SMARTFLOW_CIOT_ALREADY_GENERATED' using errcode = '22023';
  end if;
  if v_doc.status = 'gerado' then
    -- Troca de um CIOT manual: confirma qual e o motivo, e exige a permissao de cancelar.
    if v_replace_id is distinct from v_doc.id::text
      or char_length(v_replace_reason) < 15 or char_length(v_replace_reason) > 255
    then
      raise exception 'SMARTFLOW_CIOT_REPLACE_REQUIRED' using errcode = '22023';
    end if;
    perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.cancel');
    perform set_config('smartflow.message', 'Substituído: ' || v_replace_reason, true);
    update public.freight_fiscal_documents d
    set status = 'cancelado',
        cancelled_at = now(),
        cancel_reason = v_replace_reason,
        metadata = d.metadata || jsonb_build_object('cancelamento', jsonb_build_object(
          'situacao', 'cancelado', 'motivo', v_replace_reason, 'por', v_user,
          'porNome', private.smartflow_user_label(v_user), 'em', now(), 'substituicao', true))
    where d.id = v_doc.id;
  elsif v_doc.status in ('pendente', 'rejeitado') then
    -- Declaracao direta que a ANTT nao registrou: sai do caminho do registro manual.
    perform set_config('smartflow.message', 'Substituído pelo registro manual do CIOT.', true);
    update public.freight_fiscal_documents d
    set status = 'cancelado',
        cancelled_at = now(),
        cancel_reason = 'Substituído pelo registro manual do CIOT.',
        sync_due_at = null,
        metadata = d.metadata || jsonb_build_object('cancelamento', jsonb_build_object(
          'situacao', 'cancelado', 'motivo', 'Substituído pelo registro manual do CIOT.', 'por', v_user,
          'porNome', private.smartflow_user_label(v_user), 'em', now(), 'substituicao', true))
    where d.id = v_doc.id;
  end if;

  perform set_config('smartflow.message', coalesce(v_note, ''), true);
  perform set_config('smartflow.integration', case when v_provider = 'ipef' then 'ipef' else '' end, true);
  v_id := gen_random_uuid();
  insert into public.freight_fiscal_documents (
    id, tenant_id, freight_id, doc_type, status, provider, reference, ciot_code, ciot_verifier,
    issued_at, authorized_at, pdf_storage_path, replaces_document_id, metadata, created_by
  ) values (
    v_id, v_freight.tenant_id, p_freight_id, 'ciot', 'gerado', v_provider,
    private.smartflow_reference('ciot', v_id), v_code, v_verifier, now(), now(), v_path,
    case when v_doc.id is not null then v_doc.id end,
    jsonb_strip_nulls(jsonb_build_object(
      'origem', 'manual',
      'arquivo', v_name,
      'mime', v_mime,
      'tamanho', v_size,
      'instituicao', v_institution,
      'responsavel', v_responsible,
      'observacao', v_note,
      'registro', jsonb_build_object('por', v_user, 'porNome', private.smartflow_user_label(v_user), 'em', now())
    )),
    v_user
  );
  perform set_config('smartflow.message', '', true);
  perform set_config('smartflow.integration', '', true);

  if private.smartflow_ciot_trip_finished(p_freight_id) then
    perform private.smartflow_ciot_schedule_close(p_freight_id, 'A viagem já estava concluída no registro.');
  end if;
  return jsonb_build_object('documentId', v_id, 'status', 'gerado', 'provider', v_provider,
    'code', v_code, 'verifier', v_verifier);
end;
$$;

-- Cancela um CIOT registrado a mao (o cancelamento na instituicao e feito la).
create or replace function public.smartflow_ciot_cancel_manual(p_document_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_user uuid := auth.uid();
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_doc.tenant_id, 'smartflow.documents.cancel');
  perform private.smartflow_session_actor();
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.provider not in ('upload', 'ipef') then
    raise exception 'SMARTFLOW_CIOT_NOT_MANUAL' using errcode = '22023';
  end if;
  if v_doc.status <> 'gerado' then
    raise exception 'SMARTFLOW_CIOT_NOT_GENERATED' using errcode = '22023';
  end if;
  if char_length(v_reason) < 15 or char_length(v_reason) > 255 then
    raise exception 'SMARTFLOW_CIOT_CANCEL_REASON' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.freight_fiscal_documents m
    where m.freight_id = v_doc.freight_id and m.doc_type = 'mdfe' and m.status in ('processando', 'autorizado')
  ) then
    raise exception 'SMARTFLOW_CIOT_CANCEL_MDFE' using errcode = '22023';
  end if;
  perform set_config('smartflow.message', 'Motivo: ' || v_reason, true);
  update public.freight_fiscal_documents d
  set status = 'cancelado',
      cancelled_at = now(),
      cancel_reason = v_reason,
      metadata = d.metadata || jsonb_build_object('cancelamento', jsonb_build_object(
        'situacao', 'cancelado', 'motivo', v_reason, 'por', v_user,
        'porNome', private.smartflow_user_label(v_user), 'em', now(), 'manual', true))
  where d.id = v_doc.id;
  perform set_config('smartflow.message', '', true);
  return jsonb_build_object('documentId', v_doc.id, 'status', 'cancelado');
end;
$$;

-- Marca como encerrado o CIOT registrado a mao, depois de encerrado na instituicao (28).
create or replace function public.smartflow_ciot_close_manual(p_document_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_user uuid := auth.uid();
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'ciot' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_doc.tenant_id, 'smartflow.documents.close');
  perform private.smartflow_session_actor();
  perform pg_advisory_xact_lock(hashtextextended('smartflow:ciot:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.provider not in ('upload', 'ipef') then
    raise exception 'SMARTFLOW_CIOT_NOT_MANUAL' using errcode = '22023';
  end if;
  if v_doc.status <> 'gerado' then
    raise exception 'SMARTFLOW_CIOT_NOT_GENERATED' using errcode = '22023';
  end if;
  if not private.smartflow_ciot_trip_finished(v_doc.freight_id) then
    raise exception 'SMARTFLOW_CIOT_CLOSE_TOO_EARLY' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'SMARTFLOW_CIOT_NOTE_TOO_LONG' using errcode = '22023';
  end if;
  perform set_config('smartflow.message', coalesce(v_note, ''), true);
  update public.freight_fiscal_documents d
  set status = 'encerrado',
      closed_at = now(),
      metadata = d.metadata || jsonb_build_object('encerramento', jsonb_strip_nulls(jsonb_build_object(
        'situacao', 'encerrado', 'manual', true, 'por', v_user,
        'porNome', private.smartflow_user_label(v_user), 'concluidoEm', now(), 'observacao', v_note)))
  where d.id = v_doc.id;
  perform set_config('smartflow.message', '', true);
  return jsonb_build_object('documentId', v_doc.id, 'status', 'encerrado');
end;
$$;

-- 13. Gatilhos do encerramento (28) --------------------------------------------------------------

create or replace function private.smartflow_on_vehicle_stage_ciot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.current_freight_id is null
    or new.freight_stage is distinct from 'ENTREGA_FINALIZADA'
    or (new.freight_stage is not distinct from old.freight_stage
      and new.current_freight_id is not distinct from old.current_freight_id)
  then
    return null;
  end if;
  if not private.smartflow_enabled(new.tenant_id) then
    return null;
  end if;
  perform private.smartflow_ciot_schedule_close(new.current_freight_id, 'Viagem em Rota finalizada.');
  return null;
end;
$$;

drop trigger if exists vehicles_smartflow_ciot_close on public.vehicles;
create trigger vehicles_smartflow_ciot_close
  after update of freight_stage, current_freight_id on public.vehicles
  for each row execute function private.smartflow_on_vehicle_stage_ciot();

-- Frete concluido agenda o encerramento; frete cancelado com CIOT valendo deixa o lembrete.
create or replace function private.smartflow_on_freight_ciot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
begin
  if new.lifecycle_status is not distinct from old.lifecycle_status or old.lifecycle_status <> 'active' then
    return null;
  end if;
  if not private.smartflow_enabled(new.tenant_id) then
    return null;
  end if;
  if new.lifecycle_status = 'completed' then
    perform private.smartflow_ciot_schedule_close(new.id, 'Frete concluído.');
  elsif new.lifecycle_status = 'cancelled' then
    select * into v_doc from public.freight_fiscal_documents d where d.id = private.smartflow_current_ciot(new.id);
    if v_doc.status in ('gerado', 'contingencia') then
      perform private.smartflow_log_event(
        v_doc.tenant_id, new.id, v_doc.id, 'ciot', 'ciot.frete_cancelado', v_doc.status, null,
        case when v_doc.provider = 'antt'
          then 'Frete cancelado com CIOT válido: cancele o CIOT (até 24 horas depois do início da viagem) ou encerre-o.'
          else 'Frete cancelado com CIOT válido: cancele ou encerre o CIOT na instituição de pagamento.' end,
        jsonb_build_object('referencia', v_doc.reference, 'ciot', v_doc.ciot_code),
        'ciot:' || v_doc.id || ':frete_cancelado'
      );
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists freights_smartflow_ciot on public.freights;
create trigger freights_smartflow_ciot
  after update of lifecycle_status on public.freights
  for each row execute function private.smartflow_on_freight_ciot();

-- 14. Leitura da tela (20 a 29) ------------------------------------------------------------------

-- CIOT do frete com as versoes anteriores, as chamadas a ANTT, as validacoes e as retificacoes. O
-- conteudo de cada chamada e o que foi declarado (dados bancarios do pagamento) so vao para quem le
-- a auditoria.
create or replace function public.get_smartflow_ciot(p_freight_id uuid)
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
  v_workspace uuid;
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
  v_workspace := private.smartflow_default_workspace(v_freight.tenant_id);

  return jsonb_build_object(
    'freightId', p_freight_id,
    'currentId', private.smartflow_current_ciot(p_freight_id),
    'canAudit', v_audit,
    'active', v_freight.lifecycle_status = 'active',
    'lifecycleStatus', v_freight.lifecycle_status,
    'required', coalesce((v_state.doc_requirements ->> 'ciot')::boolean, true),
    'fleetType', v_state.fleet_type,
    'tripFinished', private.smartflow_ciot_trip_finished(p_freight_id),
    'stage', (select v.freight_stage from public.vehicles v where v.current_freight_id = p_freight_id limit 1),
    'mdfeOpen', exists (
      select 1 from public.freight_fiscal_documents m
      where m.freight_id = p_freight_id and m.doc_type = 'mdfe' and m.status in ('processando', 'autorizado')
    ),
    'contingencySince', private.smartflow_ciot_contingency_since(p_freight_id),
    'antt', (
      select jsonb_build_object(
        'status', i.status,
        'environment', i.config ->> 'environment',
        'ready', private.smartflow_integration_ready(i.provider, i.config, coalesce(c.credentials, '{}'::jsonb)),
        'eligible', coalesce((i.config -> 'tests' -> (i.config ->> 'environment') ->> 'eligible')::boolean, false)
      )
      from public.workspace_integrations i
      left join public.workspace_integration_credentials c on c.integration_id = i.id
      where i.workspace_id = v_workspace and i.provider = 'antt_ciot'
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'status', d.status, 'provider', d.provider, 'environment', d.environment,
        'reference', d.reference, 'code', d.ciot_code, 'verifier', d.ciot_verifier,
        'protocol', d.protocol, 'notice', d.antt_notice,
        'operationId', d.antt_operation_id, 'operationYear', d.antt_operation_year,
        'operationType', d.sent_payload ->> 'TipoOperacao',
        'tripStart', private.smartflow_ciot_trip_start(d),
        'tripEnd', left(d.sent_payload ->> 'DataFimViagem', 10),
        'cancelDeadline', case when d.provider = 'antt' then private.smartflow_ciot_cancel_deadline(d) end,
        'currentValues', case when d.provider = 'antt' then private.smartflow_ciot_current_values(d) end,
        'issuedAt', d.issued_at, 'generatedAt', d.authorized_at, 'cancelledAt', d.cancelled_at,
        'closedAt', d.closed_at, 'cancelReason', d.cancel_reason, 'filePath', d.pdf_storage_path,
        'lastErrorCode', d.last_error_code, 'lastErrorMessage', d.last_error_message,
        'lastErrorKind', d.last_error_kind,
        'lastSyncedAt', d.last_synced_at, 'lastSyncSource', d.last_sync_source,
        'syncDueAt', d.sync_due_at, 'syncAttempts', d.sync_attempts,
        'replacesDocumentId', d.replaces_document_id,
        'sentPayload', case when v_audit then d.sent_payload end,
        'providerResponse', case when v_audit then d.provider_response end,
        'metadata', d.metadata,
        'createdAt', d.created_at, 'updatedAt', d.updated_at
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and d.doc_type = 'ciot'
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
        where a.freight_id = p_freight_id and a.provider = 'antt'
        order by a.started_at desc
        limit 100
      ) recent
    ), '[]'::jsonb),
    'validations', coalesce((
      select jsonb_agg(row_data order by checked desc)
      from (
        select va.checked_at as checked, jsonb_strip_nulls(jsonb_build_object(
          'id', va.id, 'environment', va.environment, 'outcome', va.outcome,
          'plates', to_jsonb(va.plates), 'transporter', va.transporter, 'fleet', va.fleet,
          'reasons', va.reasons, 'warnings', va.warnings, 'protocol', va.protocol,
          'message', va.message, 'checkedBy', va.checked_by_label, 'checkedAt', va.checked_at
        )) as row_data
        from public.freight_antt_validations va
        where va.freight_id = p_freight_id
        order by va.checked_at desc
        limit 20
      ) recent
    ), '[]'::jsonb),
    'rectifications', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id, 'documentId', r.document_id, 'status', r.status, 'reason', r.reason,
        'before', r.before_values, 'after', r.after_values, 'codes', r.codes,
        'message', r.message, 'protocol', r.protocol, 'requestedBy', r.requested_by_label,
        'requestedAt', r.requested_at, 'finishedAt', r.finished_at
      )) order by r.requested_at, r.id)
      from public.freight_ciot_rectifications r where r.freight_id = p_freight_id
    ), '[]'::jsonb)
  );
end;
$$;

-- Contexto do rascunho (Onda 3) com o codigo verificador e o aviso do CIOT (o MDF-e e o motorista
-- usam, 24) e as versoes vigentes do piso minimo, tabelas A e C (21).
create or replace function public.get_smartflow_document_context(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_base jsonb;
  v_freight public.freights;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  v_base := public.get_smartflow_readiness(p_freight_id);
  select * into v_freight from public.freights f where f.id = p_freight_id;
  return v_base || jsonb_build_object(
    'operation', jsonb_build_object(
      'originUf', v_freight.origin_uf,
      'destinationUf', v_freight.destination_uf,
      'taxRate', v_freight.freight_tax_rate,
      'taxRuleSource', v_freight.freight_tax_rule_source,
      'paymentTermDays', v_freight.payment_term_days,
      'startedAt', v_freight.started_at,
      'loadedAt', v_freight.loaded_at,
      'active', v_freight.lifecycle_status = 'active'
    ),
    'nfes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'status', d.status, 'accessKey', d.access_key, 'number', d.number,
        'series', d.series, 'nfe', d.metadata -> 'nfe'
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and private.smartflow_nfe_live(d)
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', d.id, 'docType', d.doc_type, 'status', d.status, 'accessKey', d.access_key,
        'number', d.number, 'series', d.series, 'ciotCode', d.ciot_code, 'protocol', d.protocol,
        'ciotVerifier', d.ciot_verifier, 'anttNotice', d.antt_notice, 'provider', d.provider
      )) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id
        and d.doc_type in ('cte', 'ciot', 'mdfe')
        and d.status not in ('cancelado', 'pendente')
        and not exists (
          select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
        )
    ), '[]'::jsonb),
    'drafts', coalesce((
      select jsonb_object_agg(d.doc_type, d.fields)
      from public.freight_document_drafts d where d.freight_id = p_freight_id
    ), '{}'::jsonb),
    'editable', jsonb_build_object(
      'cte', private.smartflow_draft_editable(p_freight_id, 'cte'),
      'ciot', private.smartflow_draft_editable(p_freight_id, 'ciot'),
      'mdfe', private.smartflow_draft_editable(p_freight_id, 'mdfe')
    ),
    'piso', jsonb_build_object(
      'today', v_today,
      'versions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', pv.id, 'norma', pv.norma, 'situacao', pv.situacao,
          'vigenciaInicio', pv.vigencia_inicio, 'vigenciaFim', pv.vigencia_fim,
          'fonte', pv.fonte, 'publicadoEm', pv.publicado_em, 'parametros', pv.parametros,
          'observacao', pv.observacao,
          'coeficientes', coalesce((
            select jsonb_agg(jsonb_build_object(
              'tabela', pc.tabela, 'tipoCarga', pc.tipo_carga, 'eixos', pc.eixos,
              'ccd', pc.ccd, 'cc', pc.cc
            ) order by pc.tabela, pc.tipo_carga, pc.eixos)
            from public.smartflow_piso_coefficients pc
            where pc.version_id = pv.id and pc.tabela in ('A', 'C')
          ), '[]'::jsonb)
        ) order by pv.vigencia_inicio desc, pv.id)
        from public.smartflow_piso_versions pv
        where pv.vigencia_inicio <= v_today and (pv.vigencia_fim is null or pv.vigencia_fim >= v_today)
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- 15. Permissoes e tempo real --------------------------------------------------------------------

revoke all on function private.smartflow_ciot_rectification_guard() from public, anon, authenticated;
revoke all on function private.smartflow_antt_actor(uuid, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_session_actor() from public, anon, authenticated;
revoke all on function private.smartflow_current_ciot(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_trip_finished(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_contingency_since(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_trip_start(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_cancel_deadline(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_current_values(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_ciot_schedule_close(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_on_vehicle_stage_ciot() from public, anon, authenticated;
revoke all on function private.smartflow_on_freight_ciot() from public, anon, authenticated;
revoke all on function private.smartflow_stream_status(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_compute_doc_state(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_on_fiscal_document_change() from public, anon, authenticated;

revoke all on function public.smartflow_action_actor(uuid, text) from public, anon;
grant execute on function public.smartflow_action_actor(uuid, text) to authenticated;
revoke all on function public.smartflow_antt_access(uuid) from public, anon, authenticated;
grant execute on function public.smartflow_antt_access(uuid) to service_role;
revoke all on function public.smartflow_ciot_attempt(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_attempt(uuid, uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_ciot_save_validation(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_save_validation(uuid, uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_ciot_reserve(uuid, integer) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_reserve(uuid, integer) to service_role;
revoke all on function public.smartflow_ciot_begin(uuid, uuid, jsonb, jsonb, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_begin(uuid, uuid, jsonb, jsonb, text, text, uuid, jsonb) to service_role;
revoke all on function public.smartflow_ciot_apply(uuid, jsonb, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_apply(uuid, jsonb, text, uuid, uuid) to service_role;
revoke all on function public.smartflow_ciot_due(integer) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_due(integer) to service_role;
revoke all on function public.smartflow_ciot_reschedule(uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_reschedule(uuid, text) to service_role;
revoke all on function public.smartflow_ciot_begin_close(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_begin_close(uuid, uuid, uuid) to service_role;
revoke all on function public.smartflow_ciot_finish_close(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_finish_close(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_ciot_begin_cancel(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_begin_cancel(uuid, uuid, text) to service_role;
revoke all on function public.smartflow_ciot_finish_cancel(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_finish_cancel(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_ciot_begin_rectification(uuid, uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_begin_rectification(uuid, uuid, jsonb, text, uuid) to service_role;
revoke all on function public.smartflow_ciot_finish_rectification(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_ciot_finish_rectification(uuid, uuid, jsonb) to service_role;

revoke all on function public.smartflow_ciot_register_manual(uuid, jsonb) from public, anon;
grant execute on function public.smartflow_ciot_register_manual(uuid, jsonb) to authenticated;
revoke all on function public.smartflow_ciot_cancel_manual(uuid, text) from public, anon;
grant execute on function public.smartflow_ciot_cancel_manual(uuid, text) to authenticated;
revoke all on function public.smartflow_ciot_close_manual(uuid, text) from public, anon;
grant execute on function public.smartflow_ciot_close_manual(uuid, text) to authenticated;
revoke all on function public.get_smartflow_ciot(uuid) from public, anon;
grant execute on function public.get_smartflow_ciot(uuid) to authenticated, service_role;
revoke all on function public.get_smartflow_document_context(uuid) from public, anon;
grant execute on function public.get_smartflow_document_context(uuid) to authenticated, service_role;

do $$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  foreach v_table in array array['freight_antt_validations', 'freight_ciot_rectifications'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';

commit;
