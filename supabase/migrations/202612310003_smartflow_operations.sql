-- SmartFlow documental, Onda 8 (demandas 41 a 46).
--
--  1. Fluxo antigo na ativação (D83): o frete em andamento quando o SmartFlow foi ligado termina
--     no fluxo antigo. A regra de liberação (D76) e a conferência da NF-e (D42) não seguram esse
--     frete, o App Motorista mostra a tela antiga e o banco recusa abrir CT-e, CIOT ou MDF-e pelo
--     SmartFlow nele.
--  2. Sequência do tiro longo (42, D79): cada trecho com a sua situação e os seus documentos.
--  3. Alertas das integrações (44, D81): três erros técnicos seguidos, documento parado em
--     processamento, encerramento que desistiu e CIOT em contingência; avisam o dono e os
--     administradores na primeira vez.
--  4. Monitoramento para o Central (44, D81): sucesso, falha e latência por fornecedor e operação,
--     últimas falhas e busca pela correlação, referência, chave ou placa, sem segredo.
--  5. Ativação conferida (46, D82): o Central só liga o SmartFlow com a empresa emitente, a Focus
--     NF ativa, o certificado válido e quem receba os alertas; desligar não apaga nada.
--
-- O frete em grupo (41, D78) não precisa de estrutura nova: cada caminhão já tem o seu frete, e a
-- base de 202612280002 prende cada documento ao frete dele.

begin;

-- 1. Fluxo antigo na ativação (D83) ----------------------------------------------------------

alter table public.freight_smartflow
  add column if not exists legacy_flow boolean not null default false,
  add column if not exists legacy_flow_at timestamptz;

comment on column public.freight_smartflow.legacy_flow is
  'Frete em andamento quando o SmartFlow foi ligado (D83): termina no fluxo antigo.';

-- O SmartFlow segura este frete? Com o módulo desligado ou no fluxo antigo, não.
create or replace function private.smartflow_gates_freight(p_tenant_id uuid, p_freight_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select private.smartflow_enabled(p_tenant_id)
    and not coalesce((
      select s.legacy_flow from public.freight_smartflow s where s.freight_id = p_freight_id
    ), false);
$$;

-- No fluxo antigo o CT-e, o CIOT e o MDF-e já saíram por fora: o SmartFlow não abre outro.
create or replace function private.smartflow_block_legacy_documents()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if new.doc_type in ('cte', 'ciot', 'mdfe') and exists (
    select 1 from public.freight_smartflow s where s.freight_id = new.freight_id and s.legacy_flow
  ) then
    raise exception 'SMARTFLOW_LEGACY_FLOW' using errcode = '42501',
      hint = 'Frete em andamento quando o SmartFlow foi ligado: os documentos seguem o fluxo antigo.';
  end if;
  return new;
end;
$$;

drop trigger if exists freight_fiscal_documents_legacy_flow on public.freight_fiscal_documents;
create trigger freight_fiscal_documents_legacy_flow
  before insert on public.freight_fiscal_documents
  for each row execute function private.smartflow_block_legacy_documents();

-- As três funções abaixo são as de 202612290003 e 202612310002; muda só a pergunta "o SmartFlow
-- segura este frete?", que agora deixa de fora o fluxo antigo.

create or replace function private.smartflow_hold_note_stage()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_required boolean;
  v_status text;
begin
  if new.freight_stage is distinct from 'NOTA_APROVADA_AG_CTE'
    or old.freight_stage is not distinct from new.freight_stage
    or coalesce(old.freight_stage, '') not in ('AGUARDANDO_NOTA', 'NOTA_EM_CONFERENCIA')
    or new.current_freight_id is null
    or new.current_freight_id is distinct from old.current_freight_id
  then
    return new;
  end if;
  if not private.smartflow_gates_freight(new.tenant_id, new.current_freight_id) then
    return new;
  end if;
  select coalesce((s.doc_requirements ->> 'nfe')::boolean, true) into v_required
  from public.freight_smartflow s where s.freight_id = new.current_freight_id;
  if not found or v_required is false then
    return new;
  end if;
  v_status := private.smartflow_stream_status(new.current_freight_id, 'nfe');
  if v_status = 'aprovada' then
    return new;
  end if;
  new.freight_stage := case
    when v_status in ('recebida', 'em_conferencia') then 'NOTA_EM_CONFERENCIA'
    else 'AGUARDANDO_NOTA'
  end;
  new.status := 'parado-aguardando-carga';
  new.vehicle_situation := 'parado';
  return new;
end;
$$;

create or replace function private.smartflow_release_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight_id uuid := new.current_freight_id;
  v_state public.freight_smartflow;
  v_blockers jsonb;
  v_override jsonb;
  v_uncovered integer;
  v_text text;
begin
  if new.freight_stage is not distinct from old.freight_stage
    or v_freight_id is null
    or v_freight_id is distinct from old.current_freight_id
  then
    return new;
  end if;
  if not private.smartflow_gates_freight(new.tenant_id, v_freight_id) then
    return new;
  end if;

  -- Correção para trás (da Descarga de volta a uma etapa da viagem): a liberação deixa de valer.
  -- Disponível é o fim do frete, não correção: a liberação fica no histórico do frete.
  if private.smartflow_release_target(old.freight_stage) then
    if not private.smartflow_release_target(new.freight_stage)
      and coalesce(new.freight_stage, 'DISPONIVEL') <> 'DISPONIVEL'
    then
      update public.freight_smartflow
      set released_at = null, release_mode = null
      where freight_id = v_freight_id and released_at is not null;
    end if;
    return new;
  end if;
  if not private.smartflow_release_target(new.freight_stage) then
    return new;
  end if;

  perform private.smartflow_ensure_freight(v_freight_id);
  select * into v_state from public.freight_smartflow s where s.freight_id = v_freight_id for update;
  if not found then
    return new;
  end if;

  v_blockers := private.smartflow_release_blockers(v_freight_id);
  if jsonb_array_length(v_blockers) = 0 then
    update public.freight_smartflow
    set released_at = now(), release_mode = 'regular', release_override = null
    where freight_id = v_freight_id;
    perform private.smartflow_log_event(
      new.tenant_id, v_freight_id, null, null, 'liberacao.liberada',
      null, 'liberada', null,
      jsonb_build_object('etapa', new.freight_stage, 'origem', new.last_transition_source)
    );
    return new;
  end if;

  v_override := v_state.release_override;
  if private.smartflow_release_override_valid(v_override) then
    select count(*) into v_uncovered
    from jsonb_array_elements(v_blockers) b
    where not coalesce(v_override -> 'codes', '[]'::jsonb) ? (b ->> 'code');
    if v_uncovered = 0 then
      update public.freight_smartflow
      set released_at = now(), release_mode = 'excecao', release_override = null
      where freight_id = v_freight_id;
      perform private.smartflow_log_event(
        new.tenant_id, v_freight_id, null, null, 'liberacao.liberada_excecao',
        null, 'liberada', v_override ->> 'reason',
        jsonb_build_object(
          'etapa', new.freight_stage,
          'origem', new.last_transition_source,
          'pendencias', v_blockers,
          'autorizada_por', v_override ->> 'byLabel',
          'autorizada_em', v_override ->> 'at'
        )
      );
      return new;
    end if;
  end if;

  select string_agg(b ->> 'message', ' ' order by n) into v_text
  from jsonb_array_elements(v_blockers) with ordinality as x(b, n);
  raise exception 'SMARTFLOW_RELEASE_BLOCKED: %', v_text
    using errcode = 'P0001', detail = v_blockers::text,
      hint = 'Resolva as pendências do frete ou peça a liberação com exceção.';
end;
$$;

create or replace function public.get_driver_smartflow_package()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_driver public.drivers := private.current_driver();
  v_freight public.freights;
  v_package public.freight_driver_packages;
  v_required boolean;
begin
  if not private.smartflow_enabled(v_driver.tenant_id) then
    return jsonb_build_object('enabled', false);
  end if;
  v_freight := private.smartflow_driver_active_freight(v_driver);
  if v_freight.id is null then
    return jsonb_build_object('enabled', true, 'freightId', null, 'package', null);
  end if;
  -- Frete do fluxo antigo (D83): o app mostra a tela de antes.
  if not private.smartflow_gates_freight(v_driver.tenant_id, v_freight.id) then
    return jsonb_build_object('enabled', false, 'legacyFlow', true, 'freightId', v_freight.id);
  end if;
  select coalesce((s.doc_requirements ->> 'motorista')::boolean, true) into v_required
  from public.freight_smartflow s where s.freight_id = v_freight.id;

  select * into v_package
  from public.freight_driver_packages p
  where p.freight_id = v_freight.id and p.status = 'enviado';

  return jsonb_build_object(
    'enabled', true,
    'freightId', v_freight.id,
    'confirmationRequired', coalesce(v_required, true),
    'package', case when v_package.id is null then null else jsonb_build_object(
      'id', v_package.id,
      'version', v_package.version,
      'sentAt', v_package.sent_at,
      'note', v_package.note,
      'viewedAt', v_package.viewed_at,
      'views', v_package.views,
      'confirmedAt', v_package.confirmed_at,
      'confirmedSource', v_package.confirmed_source,
      'items', v_package.items,
      -- Os documentos mudaram depois do envio: o app espera a versão nova (D75).
      'outdated', v_package.fingerprint
        <> private.smartflow_package_fingerprint(private.smartflow_package_items(v_freight.id))
    ) end
  );
end;
$$;


-- 2. Sequência do tiro longo (42, D79) ---------------------------------------------------------

create or replace function private.smartflow_doc_label(p_doc_type text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_doc_type
    when 'nfe' then 'NF-e' when 'cte' then 'CT-e' when 'ciot' then 'CIOT' when 'mdfe' then 'MDF-e'
    else coalesce(p_doc_type, 'documento')
  end;
$$;

-- Documentos vigentes do frete: as NF-e em uso e o último CT-e, CIOT e MDF-e. Os anteriores
-- continuam no próprio frete.
create or replace function private.smartflow_segment_documents(p_freight_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'docType', d.doc_type, 'status', d.status, 'number', d.number,
      'accessKey', d.access_key, 'ciotCode', d.ciot_code, 'reference', d.reference
    ) order by case d.doc_type when 'nfe' then 1 when 'cte' then 2 when 'ciot' then 3 else 4 end,
      d.created_at), '[]'::jsonb)
  from (
    select n.id, n.doc_type, n.status, n.number, n.access_key, n.ciot_code, n.reference, n.created_at
    from public.freight_fiscal_documents n
    where n.freight_id = p_freight_id
      and n.doc_type = 'nfe'
      and n.status <> 'cancelada'
      and not exists (
        select 1 from public.freight_fiscal_documents r where r.replaces_document_id = n.id
      )
    union all
    select o.id, o.doc_type, o.status, o.number, o.access_key, o.ciot_code, o.reference, o.created_at
    from (
      select distinct on (x.doc_type) x.*
      from public.freight_fiscal_documents x
      where x.freight_id = p_freight_id and x.doc_type in ('cte', 'ciot', 'mdfe')
      order by x.doc_type, x.created_at desc
    ) o
  ) d;
$$;

create or replace function public.get_smartflow_trip_sequence(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.read');
  if v_freight.trip_cycle_id is null then
    return jsonb_build_object('freightId', p_freight_id, 'cycleId', null, 'total', 1,
      'segments', '[]'::jsonb);
  end if;

  return (
    select jsonb_build_object(
      'freightId', p_freight_id,
      'cycleId', v_freight.trip_cycle_id,
      'total', count(*),
      'segments', coalesce(jsonb_agg(jsonb_build_object(
          'freightId', seg.id,
          'position', seg.position,
          'current', seg.id = p_freight_id,
          'lifecycle', seg.lifecycle_status,
          'stage', seg.freight_stage,
          'sender', seg.sender_name,
          'senderPlace', seg.sender_place,
          'recipient', seg.recipient_name,
          'recipientPlace', seg.recipient_place,
          'product', seg.product_name,
          'startedAt', seg.started_at,
          'completedAt', seg.completed_at,
          'releasedAt', seg.released_at,
          'releaseMode', seg.release_mode,
          'legacyFlow', seg.legacy_flow,
          'documents', private.smartflow_segment_documents(seg.id)
        ) order by seg.position), '[]'::jsonb)
    )
    from (
      select f.id, f.lifecycle_status, f.freight_stage, f.started_at, f.completed_at,
        row_number() over (order by coalesce(f.trip_sequence, 2147483647), f.created_at) as position,
        s.name as sender_name, nullif(concat_ws('/', s.city, s.state), '') as sender_place,
        r.name as recipient_name, nullif(concat_ws('/', r.city, r.state), '') as recipient_place,
        p.name as product_name,
        st.released_at, st.release_mode, coalesce(st.legacy_flow, false) as legacy_flow
      from public.freights f
      left join public.senders s on s.id = f.sender_id
      left join public.recipients r on r.id = f.recipient_id
      left join public.products p on p.id = f.product_id
      left join public.freight_smartflow st on st.freight_id = f.id
      where f.tenant_id = v_freight.tenant_id
        and f.trip_cycle_id = v_freight.trip_cycle_id
        and f.lifecycle_status <> 'cancelled'
    ) seg
  );
end;
$$;

-- 3. Alertas das integrações (44, D81) ---------------------------------------------------------

create table if not exists public.smartflow_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  code text not null,
  severity text not null default 'critico',
  provider text,
  freight_id uuid references public.freights(id) on delete restrict,
  document_id uuid references public.freight_fiscal_documents(id) on delete restrict,
  dedupe_key text not null,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  occurrences integer not null default 1,
  notified integer not null default 0,
  opened_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  resolution text,
  constraint smartflow_alerts_code_chk check (
    code in ('integracao_falhando', 'documento_parado', 'encerramento_parado', 'ciot_contingencia')
  ),
  constraint smartflow_alerts_severity_chk check (severity in ('critico', 'aviso')),
  constraint smartflow_alerts_resolution_chk check (
    (resolved_at is null and resolution is null)
    or (resolved_at is not null and resolution in ('automatico', 'manual'))
  )
);

create unique index if not exists smartflow_alerts_open_uidx
  on public.smartflow_alerts (tenant_id, dedupe_key) where resolved_at is null;
create index if not exists smartflow_alerts_tenant_idx
  on public.smartflow_alerts (tenant_id, opened_at desc);

alter table public.smartflow_alerts enable row level security;
revoke all on table public.smartflow_alerts from public, anon, authenticated;
grant all on table public.smartflow_alerts to service_role;

comment on table public.smartflow_alerts is
  'Alertas do SmartFlow (D81): um aberto por motivo; avisam o dono e os administradores e o Central encerra.';

-- Abre ou renova o alerta. Só a abertura avisa o dono e os administradores (notificação com push).
create or replace function private.smartflow_raise_alert(
  p_tenant_id uuid,
  p_code text,
  p_severity text,
  p_provider text,
  p_freight_id uuid,
  p_document_id uuid,
  p_dedupe_key text,
  p_message text,
  p_details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_id uuid;
  v_new boolean;
  v_plate text;
  v_count integer := 0;
begin
  insert into public.smartflow_alerts as a (
    tenant_id, code, severity, provider, freight_id, document_id, dedupe_key, message, details
  ) values (
    p_tenant_id, p_code, p_severity, p_provider, p_freight_id, p_document_id, p_dedupe_key,
    left(p_message, 500), coalesce(p_details, '{}'::jsonb)
  )
  on conflict (tenant_id, dedupe_key) where resolved_at is null do update
    set occurrences = a.occurrences + 1,
        last_seen_at = now(),
        message = excluded.message,
        details = a.details || excluded.details
  returning a.id, (a.xmax::text = '0') into v_id, v_new;

  if v_new then
    select v.plate into v_plate
    from public.freights f join public.vehicles v on v.id = f.vehicle_id
    where f.id = p_freight_id;
    insert into public.notifications (
      tenant_id, user_id, title, body, link_path, source, source_id, dedupe_key, push_status
    )
    select p_tenant_id, r.user_id,
      case when p_severity = 'critico' then 'SmartFlow: falha nas integrações' else 'SmartFlow: atenção' end,
      left(concat_ws(' · ', v_plate, p_message), 500),
      '/gestao-frota', 'smartflow', v_id, p_dedupe_key, 'pending'
    from private.notification_recipients(p_tenant_id, array['OWNER', 'ADMIN']) r;
    get diagnostics v_count = row_count;
    update public.smartflow_alerts set notified = v_count where id = v_id;
  end if;
  return v_id;
end;
$$;

create or replace function private.smartflow_resolve_alert(
  p_tenant_id uuid,
  p_dedupe_key text,
  p_by text,
  p_resolution text
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_count integer;
begin
  update public.smartflow_alerts
  set resolved_at = now(), resolved_by = p_by, resolution = p_resolution
  where tenant_id = p_tenant_id and dedupe_key = p_dedupe_key and resolved_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Três erros técnicos seguidos do mesmo fornecedor em 15 minutos abrem o alerta; a próxima
-- resposta do fornecedor (sucesso, pendente ou erro de negócio) fecha. Depois de um encerramento à
-- mão, só os erros que vierem depois dele contam: os de antes o suporte já viu.
create or replace function private.smartflow_attempt_alerts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_recent text[];
  v_label text := case new.provider when 'focus_nfe' then 'Focus NF' else 'ANTT' end;
  v_ack timestamptz;
begin
  if new.outcome = 'erro_tecnico' then
    select max(a.resolved_at) into v_ack
    from public.smartflow_alerts a
    where a.tenant_id = new.tenant_id
      and a.dedupe_key = 'integracao:' || new.provider
      and a.resolution = 'manual';
    select array_agg(x.outcome order by x.started_at desc, x.id) into v_recent
    from (
      select a.outcome, a.started_at, a.id
      from public.freight_fiscal_attempts a
      where a.tenant_id = new.tenant_id
        and a.provider = new.provider
        and a.started_at > now() - interval '15 minutes'
        and (v_ack is null or a.started_at > v_ack)
      order by a.started_at desc
      limit 3
    ) x;
    if v_recent = array['erro_tecnico', 'erro_tecnico', 'erro_tecnico'] then
      perform private.smartflow_raise_alert(
        new.tenant_id, 'integracao_falhando', 'critico', new.provider, new.freight_id,
        new.document_id, 'integracao:' || new.provider,
        format('%s com 3 erros técnicos seguidos em 15 minutos. Último: %s', v_label,
          coalesce(nullif(btrim(new.error_message), ''), new.error_code, 'sem resposta')),
        jsonb_strip_nulls(jsonb_build_object('operacao', new.operation,
          'correlacao', new.correlation_id, 'http', new.response_status))
      );
    end if;
  elsif new.outcome in ('sucesso', 'pendente', 'erro_negocio') then
    perform private.smartflow_resolve_alert(new.tenant_id, 'integracao:' || new.provider,
      'FrotaK', 'automatico');
  end if;
  return null;
end;
$$;

drop trigger if exists freight_fiscal_attempts_alerts on public.freight_fiscal_attempts;
create trigger freight_fiscal_attempts_alerts
  after insert on public.freight_fiscal_attempts
  for each row execute function private.smartflow_attempt_alerts();

-- Encerramento que parou depois das 12 tentativas (MDF-e, D73; CIOT, 28).
create or replace function private.smartflow_close_stopped(p_doc public.freight_fiscal_documents)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(p_doc.metadata -> 'encerramento' ->> 'situacao', '') = 'erro'
    and (
      (p_doc.doc_type = 'mdfe' and p_doc.status = 'autorizado'
        and coalesce((p_doc.metadata -> 'encerramento' ->> 'tentativas')::integer, 0) >= 12)
      or (p_doc.doc_type = 'ciot' and p_doc.status = 'gerado'
        and coalesce((p_doc.metadata -> 'encerramento' ->> 'parado')::boolean, false))
    );
$$;

-- Encerrado à mão pelo suporte depois que o problema começou: a varredura não reabre o mesmo
-- trecho do problema (o documento que volta a parar depois abre um alerta novo).
create or replace function private.smartflow_alert_acknowledged(
  p_tenant_id uuid,
  p_dedupe_key text,
  p_since timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.smartflow_alerts a
    where a.tenant_id = p_tenant_id
      and a.dedupe_key = p_dedupe_key
      and a.resolution = 'manual'
      and a.resolved_at >= p_since
  );
$$;

-- Varredura do que não chega por tentativa: documento parado, encerramento parado e CIOT em
-- contingência. Roda no agendador do TMS e na leitura do monitoramento. Devolve os alertas abertos.
create or replace function private.smartflow_scan_alerts(p_tenant_id uuid)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  r record;
  v_open integer;
begin
  for r in
    select d.id, d.freight_id, d.doc_type, d.provider, d.reference, since.at as since_at
    from public.freight_fiscal_documents d
    cross join lateral (
      select coalesce(max(e.occurred_at), d.created_at) as at
      from public.freight_document_events e
      where e.document_id = d.id and e.to_status = 'processando'
    ) since
    where d.tenant_id = p_tenant_id
      and d.status = 'processando'
      and since.at < now() - interval '30 minutes'
      and not private.smartflow_alert_acknowledged(p_tenant_id, 'documento:' || d.id, since.at)
  loop
    perform private.smartflow_raise_alert(
      p_tenant_id, 'documento_parado', 'critico', r.provider, r.freight_id, r.id,
      'documento:' || r.id,
      format('%s %s em processamento desde %s, sem resposta da %s.',
        private.smartflow_doc_label(r.doc_type), r.reference,
        to_char(r.since_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'),
        case when r.provider = 'antt' then 'ANTT' else 'SEFAZ' end),
      jsonb_build_object('referencia', r.reference, 'desde', r.since_at)
    );
  end loop;
  update public.smartflow_alerts a
  set resolved_at = now(), resolved_by = 'FrotaK', resolution = 'automatico'
  where a.tenant_id = p_tenant_id
    and a.resolved_at is null
    and a.code = 'documento_parado'
    and not exists (
      select 1 from public.freight_fiscal_documents d
      where d.id = a.document_id and d.status = 'processando'
    );

  for r in
    select d.id, d.freight_id, d.doc_type, d.provider, d.reference
    from public.freight_fiscal_documents d
    where d.tenant_id = p_tenant_id
      and d.doc_type in ('mdfe', 'ciot')
      and private.smartflow_close_stopped(d)
      and not private.smartflow_alert_acknowledged(p_tenant_id, 'encerramento:' || d.id, d.updated_at)
  loop
    perform private.smartflow_raise_alert(
      p_tenant_id, 'encerramento_parado', 'critico', r.provider, r.freight_id, r.id,
      'encerramento:' || r.id,
      format('O encerramento do %s %s parou depois de 12 tentativas. Encerre pela tela do frete.',
        private.smartflow_doc_label(r.doc_type), r.reference),
      jsonb_build_object('referencia', r.reference)
    );
  end loop;
  update public.smartflow_alerts a
  set resolved_at = now(), resolved_by = 'FrotaK', resolution = 'automatico'
  where a.tenant_id = p_tenant_id
    and a.resolved_at is null
    and a.code = 'encerramento_parado'
    and not exists (
      select 1 from public.freight_fiscal_documents d
      where d.id = a.document_id and private.smartflow_close_stopped(d)
    );

  for r in
    select d.id, d.freight_id, d.provider, d.reference, since.at as since_at
    from public.freight_fiscal_documents d
    cross join lateral (
      select coalesce(max(e.occurred_at), d.created_at) as at
      from public.freight_document_events e
      where e.document_id = d.id and e.to_status = 'contingencia'
    ) since
    where d.tenant_id = p_tenant_id
      and d.doc_type = 'ciot'
      and d.status = 'contingencia'
      and since.at < now() - interval '2 hours'
      and not private.smartflow_alert_acknowledged(p_tenant_id, 'contingencia:' || d.id, since.at)
  loop
    perform private.smartflow_raise_alert(
      p_tenant_id, 'ciot_contingencia', 'aviso', 'antt', r.freight_id, r.id,
      'contingencia:' || r.id,
      format('CIOT %s em contingência desde %s: confira se a ANTT voltou.', r.reference,
        to_char(r.since_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI')),
      jsonb_build_object('referencia', r.reference, 'desde', r.since_at)
    );
  end loop;
  update public.smartflow_alerts a
  set resolved_at = now(), resolved_by = 'FrotaK', resolution = 'automatico'
  where a.tenant_id = p_tenant_id
    and a.resolved_at is null
    and a.code = 'ciot_contingencia'
    and not exists (
      select 1 from public.freight_fiscal_documents d
      where d.id = a.document_id and d.status = 'contingencia'
    );

  select count(*) into v_open
  from public.smartflow_alerts a
  where a.tenant_id = p_tenant_id and a.resolved_at is null;
  return v_open;
end;
$$;

-- Agendador do TMS (service role), a cada rodada do /api/smartflow/sync. Sem cliente, varre todos
-- os clientes do banco com o SmartFlow ligado. Devolve os alertas abertos.
create or replace function public.smartflow_scan_alerts(p_tenant_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  r record;
  v_open integer := 0;
begin
  for r in
    select t.id from public.tenants t
    where (p_tenant_id is null or t.id = p_tenant_id)
      and private.smartflow_enabled(t.id)
  loop
    v_open := v_open + private.smartflow_scan_alerts(r.id);
  end loop;
  return v_open;
end;
$$;

-- 4. Monitoramento para o Central (44, D81) ----------------------------------------------------
-- Só a service role chama (Central direto ou pelo agente). Nada de corpo de requisição ou
-- resposta: só metadados, para nenhum dado do frete ou segredo sair daqui.

create or replace function private.smartflow_attempt_json(p_attempt public.freight_fiscal_attempts)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'id', p_attempt.id,
    'startedAt', p_attempt.started_at,
    'provider', p_attempt.provider,
    'operation', p_attempt.operation,
    'environment', p_attempt.environment,
    'outcome', p_attempt.outcome,
    'httpStatus', p_attempt.response_status,
    'method', p_attempt.http_method,
    'endpoint', p_attempt.endpoint,
    'errorCode', p_attempt.error_code,
    'errorMessage', p_attempt.error_message,
    'latencyMs', p_attempt.latency_ms,
    'correlationId', p_attempt.correlation_id,
    'freightId', p_attempt.freight_id,
    'documentId', p_attempt.document_id,
    'plate', (
      select v.plate from public.freights f join public.vehicles v on v.id = f.vehicle_id
      where f.id = p_attempt.freight_id
    ),
    'docType', (select d.doc_type from public.freight_fiscal_documents d where d.id = p_attempt.document_id),
    'reference', (select d.reference from public.freight_fiscal_documents d where d.id = p_attempt.document_id)
  );
$$;

create or replace function private.smartflow_alert_json(p_alert public.smartflow_alerts)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'id', p_alert.id,
    'code', p_alert.code,
    'severity', p_alert.severity,
    'provider', p_alert.provider,
    'message', p_alert.message,
    'occurrences', p_alert.occurrences,
    'notified', p_alert.notified,
    'openedAt', p_alert.opened_at,
    'lastSeenAt', p_alert.last_seen_at,
    'resolvedAt', p_alert.resolved_at,
    'resolvedBy', p_alert.resolved_by,
    'resolution', p_alert.resolution,
    'freightId', p_alert.freight_id,
    'documentId', p_alert.document_id,
    'plate', (
      select v.plate from public.freights f join public.vehicles v on v.id = f.vehicle_id
      where f.id = p_alert.freight_id
    )
  );
$$;

create or replace function public.smartflow_admin_monitor(p_tenant_id uuid, p_hours integer default 24)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_hours integer := least(greatest(coalesce(p_hours, 24), 1), 24 * 31);
  v_since timestamptz := now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 24 * 31));
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.smartflow_scan_alerts(p_tenant_id);

  return jsonb_build_object(
    'hours', v_hours,
    'since', v_since,
    'generatedAt', now(),
    'moduleEnabled', private.smartflow_enabled(p_tenant_id),
    'providers', coalesce((
      select jsonb_agg(jsonb_build_object(
          'provider', m.provider, 'total', m.total, 'success', m.success, 'pending', m.pending,
          'business', m.business, 'technical', m.technical, 'p50', m.p50, 'p95', m.p95,
          'max', m.max_ms, 'lastAt', m.last_at
        ) order by m.provider)
      from (
        select a.provider, count(*) as total,
          count(*) filter (where a.outcome = 'sucesso') as success,
          count(*) filter (where a.outcome = 'pendente') as pending,
          count(*) filter (where a.outcome = 'erro_negocio') as business,
          count(*) filter (where a.outcome = 'erro_tecnico') as technical,
          round(percentile_cont(0.5) within group (order by a.latency_ms))::integer as p50,
          round(percentile_cont(0.95) within group (order by a.latency_ms))::integer as p95,
          max(a.latency_ms) as max_ms,
          max(a.started_at) as last_at
        from public.freight_fiscal_attempts a
        where a.tenant_id = p_tenant_id and a.started_at >= v_since
        group by a.provider
      ) m
    ), '[]'::jsonb),
    -- A mesma operação (emissao, consulta...) vale para CT-e e MDF-e: o documento separa.
    'operations', coalesce((
      select jsonb_agg(jsonb_build_object(
          'provider', m.provider, 'docType', m.doc_type, 'operation', m.operation, 'total', m.total,
          'success', m.success, 'pending', m.pending, 'business', m.business,
          'technical', m.technical, 'p50', m.p50, 'p95', m.p95, 'max', m.max_ms,
          'lastAt', m.last_at
        ) order by m.provider, m.doc_type nulls first, m.operation)
      from (
        select a.provider, d.doc_type, a.operation, count(*) as total,
          count(*) filter (where a.outcome = 'sucesso') as success,
          count(*) filter (where a.outcome = 'pendente') as pending,
          count(*) filter (where a.outcome = 'erro_negocio') as business,
          count(*) filter (where a.outcome = 'erro_tecnico') as technical,
          round(percentile_cont(0.5) within group (order by a.latency_ms))::integer as p50,
          round(percentile_cont(0.95) within group (order by a.latency_ms))::integer as p95,
          max(a.latency_ms) as max_ms,
          max(a.started_at) as last_at
        from public.freight_fiscal_attempts a
        left join public.freight_fiscal_documents d on d.id = a.document_id
        where a.tenant_id = p_tenant_id and a.started_at >= v_since
        group by a.provider, d.doc_type, a.operation
      ) m
    ), '[]'::jsonb),
    'alerts', coalesce((
      select jsonb_agg(private.smartflow_alert_json(x) order by x.resolved_at nulls first, x.opened_at desc)
      from (
        select * from public.smartflow_alerts a
        where a.tenant_id = p_tenant_id and (a.resolved_at is null or a.resolved_at >= v_since)
        order by a.resolved_at nulls first, a.opened_at desc
        limit 50
      ) x
    ), '[]'::jsonb),
    'failures', coalesce((
      select jsonb_agg(private.smartflow_attempt_json(x) order by x.started_at desc)
      from (
        select * from public.freight_fiscal_attempts a
        where a.tenant_id = p_tenant_id
          and a.started_at >= v_since
          and a.outcome in ('erro_negocio', 'erro_tecnico')
        order by a.started_at desc
        limit 20
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- Busca do suporte: correlação, tentativa, frete ou documento (uuid), chave de 44 dígitos,
-- código do CIOT, referência ou placa.
create or replace function public.smartflow_admin_trace(p_tenant_id uuid, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_query text := btrim(coalesce(p_query, ''));
  v_uuid uuid;
  v_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  v_plate text := upper(regexp_replace(coalesce(p_query, ''), '[^A-Za-z0-9]', '', 'g'));
  v_freights uuid[];
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if length(v_query) < 3 or length(v_query) > 120 then
    raise exception 'SMARTFLOW_TRACE_QUERY_INVALID' using errcode = '22023';
  end if;
  if v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_uuid := v_query::uuid;
  end if;

  select array_agg(distinct found.freight_id) into v_freights
  from (
    select a.freight_id
    from public.freight_fiscal_attempts a
    where a.tenant_id = p_tenant_id and v_uuid is not null
      and (a.correlation_id = v_uuid or a.id = v_uuid or a.document_id = v_uuid or a.freight_id = v_uuid)
    union
    select f.id from public.freights f where f.tenant_id = p_tenant_id and f.id = v_uuid
    union
    select d.freight_id
    from public.freight_fiscal_documents d
    where d.tenant_id = p_tenant_id
      and (
        d.id = v_uuid
        or (length(v_digits) = 44 and d.access_key = v_digits)
        or (length(v_digits) = 12 and d.ciot_code = v_digits)
        or upper(d.reference) = upper(v_query)
      )
    union
    select recent.id
    from (
      select f.id
      from public.freights f
      join public.vehicles v on v.id = f.vehicle_id
      where f.tenant_id = p_tenant_id
        and v_plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
        and upper(regexp_replace(v.plate, '[^A-Za-z0-9]', '', 'g')) = v_plate
      order by f.created_at desc
      limit 10
    ) recent
  ) found
  where found.freight_id is not null;

  return jsonb_build_object(
    'query', v_query,
    'freights', coalesce((
      select jsonb_agg(jsonb_build_object(
          'freightId', f.id,
          'plate', v.plate,
          'lifecycle', f.lifecycle_status,
          'createdAt', f.created_at,
          'documents', private.smartflow_segment_documents(f.id)
        ) order by f.created_at desc)
      from public.freights f
      left join public.vehicles v on v.id = f.vehicle_id
      where f.id = any (coalesce(v_freights, '{}'::uuid[]))
    ), '[]'::jsonb),
    'attempts', coalesce((
      select jsonb_agg(private.smartflow_attempt_json(x) order by x.started_at desc)
      from (
        select * from public.freight_fiscal_attempts a
        where a.tenant_id = p_tenant_id
          and (a.freight_id = any (coalesce(v_freights, '{}'::uuid[]))
            or (v_uuid is not null and a.correlation_id = v_uuid))
        order by a.started_at desc
        limit 50
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.smartflow_admin_resolve_alert(
  p_tenant_id uuid,
  p_alert_id uuid,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  update public.smartflow_alerts
  set resolved_at = now(),
      resolved_by = left(coalesce(nullif(btrim(p_actor), ''), 'Equipe FrotaK'), 120),
      resolution = 'manual'
  where id = p_alert_id and tenant_id = p_tenant_id and resolved_at is null;
  if not found then
    raise exception 'SMARTFLOW_ALERT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- 5. Ativação conferida (46, D82, D83) ---------------------------------------------------------

create or replace function private.smartflow_activation_report(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
  v_problems jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_focus_config jsonb;
  v_focus_credentials jsonb;
  v_focus_status text;
  v_antt_config jsonb;
  v_antt_credentials jsonb;
  v_antt_status text;
  v_antt_found boolean;
  v_not_after timestamptz;
  v_recipients integer;
begin
  if not exists (select 1 from public.smartflow_fiscal_settings s where s.workspace_id = v_workspace) then
    v_problems := v_problems || jsonb_build_object('code', 'EMITENTE',
      'message', 'Grave a empresa emitente do CT-e e do MDF-e.');
  end if;

  select i.config, coalesce(c.credentials, '{}'::jsonb), i.status
    into v_focus_config, v_focus_credentials, v_focus_status
  from public.workspace_integrations i
  left join public.workspace_integration_credentials c on c.integration_id = i.id
  where i.workspace_id = v_workspace and i.provider = 'focus_nfe';
  if not coalesce(private.smartflow_integration_ready('focus_nfe', v_focus_config, v_focus_credentials), false) then
    v_problems := v_problems || jsonb_build_object('code', 'FOCUS',
      'message', 'Teste a Focus NF no ambiente escolhido: sem o teste aprovado o CT-e e o MDF-e não saem.');
  elsif v_focus_status is distinct from 'active' then
    v_problems := v_problems || jsonb_build_object('code', 'FOCUS_INATIVA',
      'message', 'Ative a Focus NF: o teste passou, mas a integração está desativada.');
  elsif v_focus_config ->> 'environment' = 'homologacao' then
    v_warnings := v_warnings || jsonb_build_object('code', 'HOMOLOGACAO',
      'message', 'A Focus NF está em homologação: os documentos saem sem valor fiscal.');
  end if;

  select i.config, coalesce(c.credentials, '{}'::jsonb), i.status, true
    into v_antt_config, v_antt_credentials, v_antt_status, v_antt_found
  from public.workspace_integrations i
  left join public.workspace_integration_credentials c on c.integration_id = i.id
  where i.workspace_id = v_workspace and i.provider = 'antt_ciot';
  v_not_after := nullif(v_antt_config -> 'certificate' ->> 'notAfter', '')::timestamptz;
  if coalesce(v_antt_found, false) and v_antt_credentials ? 'certificate'
    and v_not_after is not null and v_not_after <= now()
  then
    v_problems := v_problems || jsonb_build_object('code', 'CERTIFICADO',
      'message', format('O certificado A1 venceu em %s. Envie o certificado novo na ANTT.',
        to_char(v_not_after at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')));
  else
    if v_not_after is not null and v_not_after <= now() + interval '30 days' then
      v_warnings := v_warnings || jsonb_build_object('code', 'CERTIFICADO_VENCENDO',
        'message', format('O certificado A1 vence em %s.',
          to_char(v_not_after at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')));
    end if;
    if not coalesce(private.smartflow_integration_ready('antt_ciot', v_antt_config, v_antt_credentials), false)
      or v_antt_status is distinct from 'active'
    then
      v_warnings := v_warnings || jsonb_build_object('code', 'ANTT',
        'message', 'A ANTT não está ativa: o CIOT vai pela IPEF, registrado à mão.');
    end if;
  end if;

  select count(*) into v_recipients
  from private.notification_recipients(p_tenant_id, array['OWNER', 'ADMIN']);
  if v_recipients = 0 then
    v_problems := v_problems || jsonb_build_object('code', 'ALERTAS',
      'message', 'Nenhum dono ou administrador ativo para receber os alertas do SmartFlow.');
  end if;

  return jsonb_build_object(
    'moduleEnabled', private.smartflow_enabled(p_tenant_id),
    'ready', jsonb_array_length(v_problems) = 0,
    'problems', v_problems,
    'warnings', v_warnings,
    'alertRecipients', v_recipients,
    'legacyFreights', (
      select count(*) from public.freight_smartflow s where s.tenant_id = p_tenant_id and s.legacy_flow
    ),
    -- Fretes que a ativação deixaria no fluxo antigo (D83). Com o módulo ligado não há ativação
    -- pendente: a lista fica vazia.
    'pendingLegacy', coalesce((
      select jsonb_agg(jsonb_build_object('freightId', x.id, 'plate', x.plate, 'stage', x.stage)
        order by x.plate)
      from (
        select f.id, v.plate, v.freight_stage as stage
        from public.freights f
        left join public.vehicles v on v.id = f.vehicle_id
        where f.tenant_id = p_tenant_id
          and not private.smartflow_enabled(p_tenant_id)
          and f.lifecycle_status = 'active'
          and not coalesce((select s.legacy_flow from public.freight_smartflow s where s.freight_id = f.id), false)
          and not exists (
            select 1 from public.freight_fiscal_documents d
            where d.freight_id = f.id and d.doc_type in ('cte', 'ciot', 'mdfe')
          )
        order by v.plate
        limit 200
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.smartflow_admin_activation(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return private.smartflow_activation_report(p_tenant_id);
end;
$$;

-- Liga o SmartFlow só com tudo conferido. Os fretes ativos que ainda não têm CT-e, CIOT ou MDF-e
-- do SmartFlow terminam no fluxo antigo (D83); quem já tinha (de uma ativação anterior) continua.
create or replace function public.smartflow_admin_activate(
  p_tenant_id uuid,
  p_actor text,
  p_actor_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_report jsonb;
  v_actor text := left(coalesce(nullif(btrim(p_actor), ''), 'Equipe FrotaK'), 120);
  v_marked integer := 0;
  v_prev_kind text := coalesce(current_setting('smartflow.actor_kind', true), '');
  v_prev_label text := coalesce(current_setting('smartflow.actor_label', true), '');
  r record;
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtext('smartflow_activation:' || p_tenant_id::text));
  if private.smartflow_enabled(p_tenant_id) then
    return private.smartflow_activation_report(p_tenant_id)
      || jsonb_build_object('activated', false, 'legacyMarked', 0);
  end if;
  v_report := private.smartflow_activation_report(p_tenant_id);
  if jsonb_array_length(v_report -> 'problems') > 0 then
    raise exception 'SMARTFLOW_ACTIVATION_BLOCKED:%', (
      select string_agg(p ->> 'code', ',' order by n)
      from jsonb_array_elements(v_report -> 'problems') with ordinality as x(p, n)
    ) using errcode = '22023', detail = (v_report -> 'problems')::text;
  end if;

  perform public.master_set_tenant_module(p_tenant_id, 'smartflow_docs', true, p_actor_user_id);
  perform set_config('smartflow.actor_kind', 'sistema', true);
  perform set_config('smartflow.actor_label', v_actor, true);
  for r in
    select x ->> 'freightId' as id from jsonb_array_elements(v_report -> 'pendingLegacy') x
  loop
    perform private.smartflow_ensure_freight(r.id::uuid);
    update public.freight_smartflow
    set legacy_flow = true, legacy_flow_at = now()
    where freight_id = r.id::uuid and not legacy_flow;
    if found then
      v_marked := v_marked + 1;
      perform private.smartflow_log_event(
        p_tenant_id, r.id::uuid, null, null, 'smartflow.fluxo_antigo', null, null,
        'Frete em andamento quando o SmartFlow foi ligado: termina no fluxo antigo.',
        jsonb_build_object('ativado_por', v_actor),
        'smartflow:fluxo_antigo:' || r.id
      );
    end if;
  end loop;
  perform set_config('smartflow.actor_kind', v_prev_kind, true);
  perform set_config('smartflow.actor_label', v_prev_label, true);
  return private.smartflow_activation_report(p_tenant_id)
    || jsonb_build_object('activated', true, 'legacyMarked', v_marked);
end;
$$;

-- Desligar é o caminho de volta (D2): nada é apagado e o que está na Focus e na ANTT continua
-- chegando.
create or replace function public.smartflow_admin_deactivate(
  p_tenant_id uuid,
  p_actor text,
  p_actor_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_actor text := left(coalesce(nullif(btrim(p_actor), ''), 'Equipe FrotaK'), 120);
  v_was_enabled boolean;
  v_marked integer := 0;
  v_prev_kind text := coalesce(current_setting('smartflow.actor_kind', true), '');
  v_prev_label text := coalesce(current_setting('smartflow.actor_label', true), '');
  r record;
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtext('smartflow_activation:' || p_tenant_id::text));
  v_was_enabled := private.smartflow_enabled(p_tenant_id);
  perform public.master_set_tenant_module(p_tenant_id, 'smartflow_docs', false, p_actor_user_id);
  -- Os fretes que o SmartFlow acompanhava ficam sabendo na timeline (D82).
  if v_was_enabled then
    perform set_config('smartflow.actor_kind', 'sistema', true);
    perform set_config('smartflow.actor_label', v_actor, true);
    for r in
      select s.freight_id as id
      from public.freight_smartflow s
      join public.freights f on f.id = s.freight_id
      where s.tenant_id = p_tenant_id and f.lifecycle_status = 'active' and not s.legacy_flow
    loop
      v_marked := v_marked + 1;
      perform private.smartflow_log_event(
        p_tenant_id, r.id, null, null, 'smartflow.desligado', null, null,
        'SmartFlow desligado: os documentos continuam no frete e a viagem deixa de depender deles.',
        jsonb_build_object('desligado_por', v_actor),
        'smartflow:desligado:' || r.id || ':' || floor(extract(epoch from now()))::bigint
      );
    end loop;
    perform set_config('smartflow.actor_kind', v_prev_kind, true);
    perform set_config('smartflow.actor_label', v_prev_label, true);
  end if;
  return private.smartflow_activation_report(p_tenant_id)
    || jsonb_build_object('deactivated', v_was_enabled, 'freightsNotified', v_marked);
end;
$$;

-- 6. Permissões ----------------------------------------------------------------------------------

revoke all on function private.smartflow_gates_freight(uuid, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_block_legacy_documents() from public, anon, authenticated;
revoke all on function private.smartflow_hold_note_stage() from public, anon, authenticated;
revoke all on function private.smartflow_release_guard() from public, anon, authenticated;
revoke all on function private.smartflow_doc_label(text) from public, anon, authenticated;
revoke all on function private.smartflow_segment_documents(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_raise_alert(uuid, text, text, text, uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function private.smartflow_resolve_alert(uuid, text, text, text) from public, anon, authenticated;
revoke all on function private.smartflow_attempt_alerts() from public, anon, authenticated;
revoke all on function private.smartflow_close_stopped(public.freight_fiscal_documents)
  from public, anon, authenticated;
revoke all on function private.smartflow_scan_alerts(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_alert_acknowledged(uuid, text, timestamptz)
  from public, anon, authenticated;
revoke all on function private.smartflow_attempt_json(public.freight_fiscal_attempts)
  from public, anon, authenticated;
revoke all on function private.smartflow_alert_json(public.smartflow_alerts) from public, anon, authenticated;
revoke all on function private.smartflow_activation_report(uuid) from public, anon, authenticated;

revoke all on function public.get_driver_smartflow_package() from public, anon;
grant execute on function public.get_driver_smartflow_package() to authenticated;
revoke all on function public.get_smartflow_trip_sequence(uuid) from public, anon;
grant execute on function public.get_smartflow_trip_sequence(uuid) to authenticated;

revoke all on function public.smartflow_scan_alerts(uuid) from public, anon, authenticated;
revoke all on function public.smartflow_admin_monitor(uuid, integer) from public, anon, authenticated;
revoke all on function public.smartflow_admin_trace(uuid, text) from public, anon, authenticated;
revoke all on function public.smartflow_admin_resolve_alert(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.smartflow_admin_activation(uuid) from public, anon, authenticated;
revoke all on function public.smartflow_admin_activate(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.smartflow_admin_deactivate(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_scan_alerts(uuid) to service_role;
grant execute on function public.smartflow_admin_monitor(uuid, integer) to service_role;
grant execute on function public.smartflow_admin_trace(uuid, text) to service_role;
grant execute on function public.smartflow_admin_resolve_alert(uuid, uuid, text) to service_role;
grant execute on function public.smartflow_admin_activation(uuid) to service_role;
grant execute on function public.smartflow_admin_activate(uuid, text, uuid) to service_role;
grant execute on function public.smartflow_admin_deactivate(uuid, text, uuid) to service_role;

commit;
