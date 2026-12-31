-- SmartFlow documental · Onda 6: MDF-e pela Focus NF (demandas 30 a 36).
--
-- 30 e 31: a conferencia e o mapeador ficam no TMS (domain/mdfeMapping.ts); o banco guarda o que
--          foi enviado, a origem de cada campo e a impressao do que o operador conferiu. O contexto
--          do rascunho ganha o responsavel pelo CIOT, o valor do CT-e, o ultimo seguro e o ultimo
--          pagamento usados pelo cliente e os MDF-e abertos de outros fretes (rejeicao 611).
-- 32: smartflow_mdfe_begin abre a emissao com trava por frete: um MDF-e aberto por frete, a mesma
--     referencia em toda nova tentativa do mesmo documento, e so depois do CT-e autorizado e do
--     CIOT valendo (quando o frete exige).
-- 33: smartflow_mdfe_apply aplica o que a Focus respondeu (consulta, aviso ou emissao), sem voltar
--     atras; smartflow_mdfe_due entrega ao agendador os documentos vencidos; smartflow_mdfe_webhook
--     registra cada aviso uma vez so. Rejeicao guarda codigo e mensagem; nova tentativa usa os dados
--     corrigidos e mantem as tentativas anteriores.
-- 34: XML, DAMDFE e os XML do cancelamento e do encerramento copiados para o armazenamento do
--     cliente, com hash.
-- 35: cancelamento com justificativa de 15 a 255 caracteres, so de MDF-e autorizado, nao encerrado e
--     dentro de 24 horas da autorizacao.
-- 36: encerramento depois da viagem concluida (ou do frete cancelado), com data, UF e municipio do
--     IBGE confirmados; recusa e falha ficam pendentes no frete. Frete concluido com o MDF-e aberto
--     agenda o encerramento no municipio de descarregamento.
--
-- As funcoes de escrita sao so da service_role: o servidor do TMS confere a sessao e a permissao
-- do usuario (smartflow_action_actor) e passa quem agiu; o banco grava o autor na timeline.

begin;

-- 1. Colunas e indices -------------------------------------------------------------------------

alter table public.freight_fiscal_documents
  add column if not exists close_xml_storage_path text,
  add column if not exists close_xml_sha256 text;

-- Mesma regra da Onda 4, agora com a origem "encerramento".
alter table public.freight_fiscal_documents
  drop constraint if exists freight_fiscal_documents_sync_chk;
alter table public.freight_fiscal_documents
  add constraint freight_fiscal_documents_sync_chk check (
    sync_attempts >= 0
    and (last_sync_source is null
      or last_sync_source in ('emissao', 'aviso', 'agendada', 'operador', 'cancelamento', 'encerramento'))
    and (cancel_reason is null or char_length(cancel_reason) between 15 and 255)
  );

-- Um MDF-e aberto por frete: a nova tentativa reaproveita o documento (e a referencia); so depois de
-- cancelado nasce outro, que aponta o anterior.
create unique index if not exists freight_fiscal_documents_open_mdfe_uidx
  on public.freight_fiscal_documents (freight_id)
  where doc_type = 'mdfe' and status in ('pendente', 'processando', 'autorizado', 'rejeitado');

-- 2. Ajudantes ---------------------------------------------------------------------------------

-- MDF-e que vale no frete: o mais recente nao substituido.
create or replace function private.smartflow_current_mdfe(p_freight_id uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select d.id
  from public.freight_fiscal_documents d
  where d.freight_id = p_freight_id
    and d.doc_type = 'mdfe'
    and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
  order by d.created_at desc, d.id desc
  limit 1;
$$;

-- O MDF-e se encerra depois da viagem concluida (36): frete concluido, caminhao em Rota finalizada
-- ou frete cancelado (a viagem nao segue e o prazo de cancelamento pode ter passado).
create or replace function private.smartflow_mdfe_can_close(p_freight_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select private.smartflow_ciot_trip_finished(p_freight_id)
    or exists (
      select 1 from public.freights f where f.id = p_freight_id and f.lifecycle_status = 'cancelled'
    );
$$;

-- Prazo do cancelamento na SEFAZ: 24 horas depois da autorizacao (regra K04, rejeicao 220).
create or replace function private.smartflow_mdfe_cancel_deadline(p_doc public.freight_fiscal_documents)
returns timestamptz
language sql
immutable
set search_path = pg_catalog
as $$
  select p_doc.authorized_at + interval '24 hours';
$$;

-- Municipio de descarregamento declarado: o padrao do encerramento.
create or replace function private.smartflow_mdfe_unload_place(p_doc public.freight_fiscal_documents)
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when coalesce(p_doc.sent_payload -> 'municipios_descarregamento' -> 0 ->> 'codigo', '') ~ '^[0-9]{7}$'
      then jsonb_build_object(
        'codigo', p_doc.sent_payload -> 'municipios_descarregamento' -> 0 ->> 'codigo',
        'nome', p_doc.sent_payload -> 'municipios_descarregamento' -> 0 ->> 'nome',
        'uf', p_doc.sent_payload ->> 'uf_fim')
  end;
$$;

-- 3. Emissao (32) ------------------------------------------------------------------------------

-- Abre o envio: confere a ordem dos documentos, a integracao e o MDF-e aberto do frete, e grava o
-- que vai sair. Novo envio do mesmo documento (pendente ou rejeitado) usa a mesma referencia: se a
-- tentativa anterior chegou a autorizar, a Focus responde 409 e o servidor consulta.
create or replace function public.smartflow_mdfe_begin(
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
  v_plate text := upper(coalesce(p_payload -> 'modal_rodoviario' ->> 'placa_veiculo', ''));
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_MDFE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or coalesce(p_payload ->> 'emitente', '') not in ('1', '2')
    or jsonb_typeof(p_payload -> 'municipios_carregamento') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'municipios_descarregamento') is distinct from 'array'
    or jsonb_typeof(p_payload -> 'modal_rodoviario') is distinct from 'object'
    or v_plate !~ '^[A-Z0-9]{7}$'
    or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{8,64}$'
    or p_environment is null or p_environment not in ('homologacao', 'producao')
    or (p_origins is not null and jsonb_typeof(p_origins) <> 'object')
  then
    raise exception 'SMARTFLOW_MDFE_PAYLOAD_INVALID' using errcode = '22023';
  end if;

  -- Trava por frete: dois cliques ou duas pessoas nao abrem dois envios.
  perform pg_advisory_xact_lock(hashtextextended('smartflow:mdfe:' || p_freight_id::text, 0));

  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  if coalesce((v_state.doc_requirements ->> 'mdfe')::boolean, true) = false then
    raise exception 'SMARTFLOW_MDFE_NOT_REQUIRED' using errcode = '22023';
  end if;
  if coalesce((v_state.doc_requirements ->> 'nfe')::boolean, true)
    and private.smartflow_stream_status(p_freight_id, 'nfe') <> 'aprovada'
  then
    raise exception 'SMARTFLOW_MDFE_NFE_PENDING' using errcode = '22023';
  end if;
  -- O MDF-e da transportadora leva as chaves dos CT-e autorizados (regra F14, emitente 1).
  if coalesce((v_state.doc_requirements ->> 'cte')::boolean, true)
    and private.smartflow_stream_status(p_freight_id, 'cte') <> 'autorizado'
  then
    raise exception 'SMARTFLOW_MDFE_CTE_PENDING' using errcode = '22023';
  end if;
  if coalesce((v_state.doc_requirements ->> 'ciot')::boolean, true)
    and private.smartflow_stream_status(p_freight_id, 'ciot') not in ('gerado', 'contingencia', 'encerrado')
  then
    raise exception 'SMARTFLOW_MDFE_CIOT_PENDING' using errcode = '22023';
  end if;

  v_focus := public.smartflow_focus_access(v_freight.tenant_id);
  if not coalesce((v_focus ->> 'ready')::boolean, false) or v_focus ->> 'status' <> 'active'
    or v_focus ->> 'environment' is distinct from p_environment
  then
    raise exception 'SMARTFLOW_MDFE_FOCUS_NOT_READY' using errcode = '22023';
  end if;

  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_mdfe(p_freight_id)
  for update;
  if v_doc.status = 'processando' then
    raise exception 'SMARTFLOW_MDFE_IN_PROGRESS' using errcode = '22023';
  end if;
  if v_doc.status = 'autorizado' then
    raise exception 'SMARTFLOW_MDFE_ALREADY_AUTHORIZED' using errcode = '22023';
  end if;
  if v_doc.status = 'encerrado' then
    raise exception 'SMARTFLOW_MDFE_ALREADY_CLOSED' using errcode = '22023';
  end if;

  -- A SEFAZ recusa um MDF-e com outro aberto para a mesma placa e UF de descarregamento (611).
  if exists (
    select 1 from public.freight_fiscal_documents m
    where m.tenant_id = v_freight.tenant_id
      and m.doc_type = 'mdfe'
      and m.freight_id <> p_freight_id
      and m.status in ('processando', 'autorizado')
      and upper(coalesce(m.sent_payload -> 'modal_rodoviario' ->> 'placa_veiculo', '')) = v_plate
      and m.sent_payload ->> 'uf_fim' is not distinct from p_payload ->> 'uf_fim'
  ) then
    raise exception 'SMARTFLOW_MDFE_PLATE_OPEN' using errcode = '22023';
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
      v_id, v_freight.tenant_id, p_freight_id, 'mdfe', 'processando', 'focus_nfe', p_environment,
      private.smartflow_reference('mdfe', v_id), p_payload ->> 'cnpj_emitente', now(), p_payload,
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
create or replace function public.smartflow_mdfe_attempt(p_document_id uuid, p_actor uuid, p_attempt jsonb)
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
  if not found or v_doc.doc_type <> 'mdfe' then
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

-- 4. Pedido de encerramento quando a viagem termina (36) ---------------------------------------

-- Viagem em Rota finalizada: o MDF-e fica aguardando o operador confirmar municipio e UF. Frete
-- concluido (arquivado) com o MDF-e ainda aberto: o encerramento sai sozinho em 5 minutos, no
-- municipio de descarregamento declarado, para o MDF-e aberto nao segurar a proxima viagem da placa.
create or replace function private.smartflow_mdfe_request_close(p_freight_id uuid, p_reason text, p_auto boolean)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_place jsonb;
  v_close jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents d
  where d.id = private.smartflow_current_mdfe(p_freight_id)
  for update;
  if not found or v_doc.status <> 'autorizado' then
    return false;
  end if;
  v_close := v_doc.metadata -> 'encerramento';
  if coalesce(v_close ->> 'situacao', '') in ('enviando', 'encerrado', 'agendado') then
    return false;
  end if;
  if not p_auto then
    if coalesce(v_close ->> 'situacao', '') in ('aguardando', 'recusado', 'erro') then
      return false;
    end if;
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object('encerramento', jsonb_strip_nulls(jsonb_build_object(
          'situacao', 'aguardando', 'motivo', p_reason, 'pedidoEm', now(),
          'local', private.smartflow_mdfe_unload_place(d))))
    where d.id = v_doc.id;
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.encerramento_pendente', v_doc.status, null,
      p_reason || ' Confirme o município e a UF do encerramento e encerre o MDF-e.',
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key)),
      'mdfe:' || v_doc.id || ':encerramento_pendente'
    );
    return true;
  end if;

  -- Sempre o municipio declarado: um local digitado e recusado pela SEFAZ nao se repete sozinho.
  v_place := private.smartflow_mdfe_unload_place(v_doc);
  if v_place is null then
    return false;
  end if;
  update public.freight_fiscal_documents d
  set metadata = d.metadata || jsonb_build_object('encerramento', jsonb_strip_nulls(jsonb_build_object(
        'situacao', 'agendado', 'motivo', p_reason, 'agendadoEm', now(),
        'previstoPara', now() + interval '5 minutes', 'local', v_place, 'origem', 'agendada',
        'tentativas', 0))),
      sync_due_at = now() + interval '5 minutes',
      sync_attempts = 0
  where d.id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.encerramento_agendado', v_doc.status, null,
    p_reason || ' O FrotaK encerra o MDF-e em ' || coalesce(v_place ->> 'nome', '') || '/'
      || coalesce(v_place ->> 'uf', '') || ' em 5 minutos.',
    jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key,
      'municipio', v_place ->> 'nome', 'uf', v_place ->> 'uf'))
  );
  return true;
end;
$$;

-- 5. Resultado da Focus (33 e 34) --------------------------------------------------------------

-- Aplica a situacao oficial (consulta, aviso ou resposta da emissao). Nunca volta atras: consulta
-- velha de "processando" nao desfaz um MDF-e autorizado; MDF-e cancelado ou encerrado nao muda mais.
-- p_result: status (processando, autorizado, rejeitado, cancelado, encerrado, pendente), accessKey,
-- number, series, protocol, sefazStatus, sefazMessage, errors, errorCode, errorMessage, errorKind,
-- files {xml, damdfe, cancelXml, closeXml}, observedAt.
create or replace function public.smartflow_mdfe_apply(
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
  v_closing boolean;
  v_observed timestamptz := nullif(p_result ->> 'observedAt', '')::timestamptz;
begin
  if p_source is null or p_source not in ('emissao', 'aviso', 'agendada', 'operador', 'cancelamento', 'encerramento') then
    raise exception 'SMARTFLOW_MDFE_SOURCE_INVALID' using errcode = '22023';
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_next is null or v_next not in ('processando', 'autorizado', 'rejeitado', 'cancelado', 'encerrado', 'pendente') then
    raise exception 'SMARTFLOW_MDFE_RESULT_INVALID' using errcode = '22023';
  end if;
  if v_key is not null and v_key !~ '^[0-9]{44}$' then
    v_key := null;
  end if;

  v_previous := v_doc.status;
  v_closing := v_doc.status = 'autorizado'
    and coalesce(v_doc.metadata -> 'encerramento' ->> 'situacao', '') in ('agendado', 'erro');
  -- Reenvio passa por smartflow_mdfe_begin (que poe "processando"); daqui o rejeitado so sai para
  -- uma situacao final. Resposta observada antes do envio atual e de uma tentativa anterior.
  v_apply := case v_doc.status
    when 'processando' then true
    when 'pendente' then v_next <> 'pendente'
    when 'rejeitado' then v_next in ('autorizado', 'rejeitado', 'cancelado', 'encerrado')
    when 'autorizado' then v_next in ('autorizado', 'cancelado', 'encerrado')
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
    elsif v_next = 'encerrado' and v_doc.metadata -> 'encerramento' -> 'local' ->> 'nome' is not null then
      perform set_config('smartflow.message',
        'Encerrado em ' || (v_doc.metadata -> 'encerramento' -> 'local' ->> 'nome') || '/'
          || coalesce(v_doc.metadata -> 'encerramento' -> 'local' ->> 'uf', '') || '.', true);
    end if;
    update public.freight_fiscal_documents d
    set status = v_next,
        cancel_reason = case when v_next = 'cancelado' and d.cancel_reason is null
            and char_length(coalesce(d.metadata -> 'cancelamento' ->> 'motivo', '')) between 15 and 255
          then d.metadata -> 'cancelamento' ->> 'motivo' else d.cancel_reason end,
        access_key = case when v_next in ('autorizado', 'cancelado', 'encerrado') then coalesce(v_key, d.access_key) else d.access_key end,
        number = coalesce(nullif(p_result ->> 'number', ''), d.number),
        series = coalesce(nullif(p_result ->> 'series', ''), d.series),
        protocol = case when v_next in ('autorizado', 'cancelado', 'encerrado')
          then coalesce(nullif(p_result ->> 'protocol', ''), d.protocol) else d.protocol end,
        authorized_at = case when v_next in ('autorizado', 'cancelado', 'encerrado')
          then coalesce(d.authorized_at, nullif(p_result ->> 'authorizedAt', '')::timestamptz, now())
          else d.authorized_at end,
        cancelled_at = case when v_next = 'cancelado'
          then coalesce(d.cancelled_at, nullif(p_result ->> 'cancelledAt', '')::timestamptz, now())
          else d.cancelled_at end,
        closed_at = case when v_next = 'encerrado'
          then coalesce(d.closed_at, nullif(p_result ->> 'closedAt', '')::timestamptz, now())
          else d.closed_at end,
        last_error_code = case when v_next in ('rejeitado', 'pendente')
          then left(coalesce(nullif(p_result ->> 'errorCode', ''), nullif(p_result ->> 'sefazStatus', '')), 40)
          else null end,
        last_error_message = case when v_next in ('rejeitado', 'pendente') then left(v_message, 1000) else null end,
        last_error_kind = case when v_next = 'rejeitado' then coalesce(nullif(p_result ->> 'errorKind', ''), 'negocio')
          when v_next = 'pendente' then 'tecnico' else null end,
        metadata = d.metadata || jsonb_strip_nulls(jsonb_build_object(
          'focus', jsonb_strip_nulls(jsonb_build_object(
            'statusSefaz', p_result ->> 'sefazStatus',
            'mensagemSefaz', p_result ->> 'sefazMessage'
          )),
          'erros', case when v_next = 'rejeitado' then coalesce(p_result -> 'errors', '[]'::jsonb) end,
          'arquivosFocus', case when p_result ? 'files' then coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || jsonb_strip_nulls(p_result -> 'files') end,
          -- Encerrado na SEFAZ (pelo FrotaK ou por fora): o pedido de encerramento termina aqui.
          'encerramento', case when v_next = 'encerrado'
            then coalesce(d.metadata -> 'encerramento', '{}'::jsonb) || jsonb_build_object('situacao', 'encerrado',
              'concluidoEm', coalesce(d.metadata -> 'encerramento' ->> 'concluidoEm', now()::text)) end
        )),
        sync_attempts = case when v_next = 'processando' and p_source <> 'emissao' then d.sync_attempts + 1
          when v_next = 'processando' then d.sync_attempts
          when v_next = 'autorizado' and v_closing then d.sync_attempts else 0 end,
        -- Encerramento agendado ou em nova tentativa: a fila continua dele (um aviso no meio nao apaga).
        sync_due_at = case when v_next = 'processando'
          then now() + private.smartflow_cte_backoff(case when p_source = 'emissao' then 0 else d.sync_attempts + 1 end)
          when v_next = 'autorizado' and v_closing then d.sync_due_at
          else null end,
        last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end
    where d.id = p_document_id;
  else
    update public.freight_fiscal_documents d
    set last_synced_at = case when p_source = 'emissao' then d.last_synced_at else now() end,
        last_sync_source = case when p_source = 'emissao' then d.last_sync_source else p_source end,
        metadata = case when p_result ? 'files' and v_doc.status in ('autorizado', 'cancelado', 'encerrado')
          then d.metadata || jsonb_build_object('arquivosFocus',
            coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || jsonb_strip_nulls(p_result -> 'files'))
          else d.metadata end
    where d.id = p_document_id;
  end if;

  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  v_files := coalesce(v_doc.metadata -> 'arquivosFocus', '{}'::jsonb);
  v_need_files := (v_doc.status in ('autorizado', 'cancelado', 'encerrado')
      and ((v_doc.xml_storage_path is null and v_files ? 'xml') or (v_doc.pdf_storage_path is null and v_files ? 'damdfe')))
    or (v_doc.status = 'cancelado' and v_doc.cancel_xml_storage_path is null and v_files ? 'cancelXml')
    or (v_doc.status = 'encerrado' and v_doc.close_xml_storage_path is null and v_files ? 'closeXml');
  if v_need_files and v_doc.sync_due_at is null then
    update public.freight_fiscal_documents set sync_due_at = now() + interval '1 minute' where id = p_document_id;
  elsif not v_need_files and v_doc.status in ('cancelado', 'encerrado') and v_doc.sync_due_at is not null then
    -- Final e sem arquivo para copiar: sai da fila (a Focus pode nao ter o XML do evento).
    update public.freight_fiscal_documents set sync_due_at = null, sync_attempts = 0 where id = p_document_id;
  end if;

  -- Autorizado depois que a viagem ja terminou: pede o encerramento logo.
  if v_apply and v_doc.status = 'autorizado' and v_previous <> 'autorizado'
    and private.smartflow_ciot_trip_finished(v_doc.freight_id)
  then
    perform private.smartflow_mdfe_request_close(v_doc.freight_id,
      'A viagem já estava concluída quando o MDF-e foi autorizado.', false);
  end if;

  if p_source = 'operador' then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.consultado', null, v_doc.status, null,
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

-- Arquivos copiados para o armazenamento do cliente (34). p_files: xml, pdf (DAMDFE), cancelXml e
-- closeXml, cada um com path e sha256; failed: a copia falhou e o agendador tenta de novo.
create or replace function public.smartflow_mdfe_set_files(p_document_id uuid, p_files jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_saved text[] := '{}';
  v_failed boolean;
  v_closing boolean;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.smartflow_server_actor(null, null);
  v_failed := coalesce((p_files ->> 'failed')::boolean, false);
  -- Encerramento agendado ou em nova tentativa: a fila e dele, nao da copia de arquivos.
  v_closing := v_doc.status = 'autorizado'
    and coalesce(v_doc.metadata -> 'encerramento' ->> 'situacao', '') in ('agendado', 'erro');

  if v_doc.xml_storage_path is null and p_files -> 'xml' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'XML');
  end if;
  if v_doc.pdf_storage_path is null and p_files -> 'pdf' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'DAMDFE');
  end if;
  if v_doc.cancel_xml_storage_path is null and p_files -> 'cancelXml' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'XML do cancelamento');
  end if;
  if v_doc.close_xml_storage_path is null and p_files -> 'closeXml' ->> 'path' is not null then
    v_saved := array_append(v_saved, 'XML do encerramento');
  end if;

  update public.freight_fiscal_documents d
  set xml_storage_path = coalesce(d.xml_storage_path, p_files -> 'xml' ->> 'path'),
      xml_sha256 = coalesce(d.xml_sha256, p_files -> 'xml' ->> 'sha256'),
      pdf_storage_path = coalesce(d.pdf_storage_path, p_files -> 'pdf' ->> 'path'),
      pdf_sha256 = coalesce(d.pdf_sha256, p_files -> 'pdf' ->> 'sha256'),
      cancel_xml_storage_path = coalesce(d.cancel_xml_storage_path, p_files -> 'cancelXml' ->> 'path'),
      cancel_xml_sha256 = coalesce(d.cancel_xml_sha256, p_files -> 'cancelXml' ->> 'sha256'),
      close_xml_storage_path = coalesce(d.close_xml_storage_path, p_files -> 'closeXml' ->> 'path'),
      close_xml_sha256 = coalesce(d.close_xml_sha256, p_files -> 'closeXml' ->> 'sha256'),
      -- Copia que falhou volta para a fila com espera crescente; depois de 12 tentativas (umas
      -- quatro horas) para, e "Consultar agora" tenta de novo.
      sync_due_at = case
        when d.status = 'processando' or v_closing then d.sync_due_at
        when v_failed and d.sync_attempts + 1 < 12 then now() + private.smartflow_cte_backoff(d.sync_attempts + 1)
        else null end,
      sync_attempts = case
        when d.status = 'processando' or v_closing then d.sync_attempts
        when v_failed then d.sync_attempts + 1
        else 0 end,
      metadata = case when v_failed
        then d.metadata || jsonb_build_object('arquivosErro', jsonb_build_object(
          'em', now(), 'mensagem', left(coalesce(p_files ->> 'message', 'Falha ao copiar os arquivos da Focus NF.'), 300)))
        else d.metadata - 'arquivosErro' end
  where d.id = p_document_id;

  if cardinality(v_saved) > 0 then
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.arquivos_guardados', null, null,
      array_to_string(v_saved, ', ') || ' guardado' || case when cardinality(v_saved) > 1 then 's' else '' end
        || ' no armazenamento do cliente.',
      jsonb_build_object('arquivos', to_jsonb(v_saved), 'referencia', v_doc.reference),
      'mdfe:' || v_doc.id || ':arquivos:' || array_to_string(v_saved, '+')
    );
  end if;
  return jsonb_build_object('saved', to_jsonb(v_saved), 'retry', v_failed);
end;
$$;

-- Documentos vencidos para o agendador: MDF-e em processamento, arquivos ainda nao copiados e
-- encerramento agendado ou em nova tentativa. Quem pega ganha 2 minutos de folga, para duas
-- chamadas ao mesmo tempo nao agirem duas vezes.
create or replace function public.smartflow_mdfe_due(p_limit integer default 20)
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
    where d.doc_type = 'mdfe'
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
      'hasCancelXml', d.cancel_xml_storage_path is not null,
      'hasCloseXml', d.close_xml_storage_path is not null,
      'close', d.metadata -> 'encerramento',
      'cancel', d.metadata -> 'cancelamento'
    ) order by d.sync_due_at)
    from public.freight_fiscal_documents d where d.id = any (v_ids)
  ), '[]'::jsonb);
end;
$$;

-- Consulta que nao conseguiu falar com a Focus (fora do ar, limite): tenta de novo com espera
-- crescente, sem mudar a situacao do MDF-e.
create or replace function public.smartflow_mdfe_reschedule(p_document_id uuid)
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
  where d.id = p_document_id and d.doc_type = 'mdfe' and d.sync_due_at is not null
  returning d.sync_due_at into v_due;
  return v_due;
end;
$$;

create or replace function public.smartflow_mdfe_by_reference(p_tenant_id uuid, p_reference text)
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
    and d.doc_type = 'mdfe'
    and (d.reference = p_reference or (p_reference ~ '^[0-9]{44}$' and d.access_key = p_reference))
  order by (d.reference = p_reference) desc, d.created_at desc
  limit 1;
$$;

-- Aviso da Focus (33): grava uma vez so por conteudo (o mesmo aviso repetido nao repete nada).
create or replace function public.smartflow_mdfe_webhook(p_document_id uuid, p_digest text, p_summary jsonb)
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
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if coalesce(p_digest, '') !~ '^[0-9a-f]{16,64}$' then
    raise exception 'SMARTFLOW_MDFE_WEBHOOK_INVALID' using errcode = '22023';
  end if;
  perform private.smartflow_server_actor(null, null);
  v_event := private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.aviso_recebido', null, null,
    'Aviso da Focus NF' || case when v_status <> '' then ': ' || v_status else '' end || '.',
    jsonb_strip_nulls(jsonb_build_object(
      'referencia', v_doc.reference, 'situacao', nullif(v_status, ''),
      'statusSefaz', left(p_summary ->> 'status_sefaz', 10), 'impressao', p_digest
    )),
    'focus:mdfe:' || v_doc.reference || ':' || p_digest
  );
  return jsonb_build_object('duplicate', v_event is null, 'status', v_doc.status);
end;
$$;

-- 6. Cancelamento (35) -------------------------------------------------------------------------

create or replace function public.smartflow_mdfe_begin_cancel(p_document_id uuid, p_actor uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g'));
  v_cancel jsonb;
  v_close jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smartflow:mdfe:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.status = 'encerrado' then
    raise exception 'SMARTFLOW_MDFE_ALREADY_CLOSED' using errcode = '22023';
  end if;
  if v_doc.status <> 'autorizado' then
    raise exception 'SMARTFLOW_MDFE_NOT_AUTHORIZED' using errcode = '22023';
  end if;
  if char_length(v_reason) < 15 or char_length(v_reason) > 255 then
    raise exception 'SMARTFLOW_MDFE_CANCEL_REASON' using errcode = '22023';
  end if;
  if v_doc.authorized_at is not null and now() > private.smartflow_mdfe_cancel_deadline(v_doc) then
    raise exception 'SMARTFLOW_MDFE_CANCEL_DEADLINE' using errcode = '22023';
  end if;
  v_cancel := v_doc.metadata -> 'cancelamento';
  if v_cancel ->> 'situacao' = 'enviando'
    and coalesce((v_cancel ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes' then
    raise exception 'SMARTFLOW_MDFE_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  v_close := v_doc.metadata -> 'encerramento';
  if v_close ->> 'situacao' = 'enviando'
    and coalesce((v_close ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes' then
    raise exception 'SMARTFLOW_MDFE_CLOSE_IN_PROGRESS' using errcode = '22023';
  end if;

  perform private.smartflow_server_actor(p_actor, null);
  update public.freight_fiscal_documents
  set metadata = metadata || jsonb_build_object('cancelamento', jsonb_build_object(
    'situacao', 'enviando', 'motivo', v_reason, 'por', p_actor,
    'porNome', private.smartflow_user_label(p_actor), 'em', now()))
  where id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.cancelamento_solicitado', v_doc.status, null,
    v_reason, jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key)
  );
  return jsonb_build_object(
    'documentId', v_doc.id, 'tenantId', v_doc.tenant_id, 'freightId', v_doc.freight_id,
    'reference', v_doc.reference, 'environment', v_doc.environment, 'reason', v_reason
  );
end;
$$;

-- p_result: outcome (cancelado, recusado, erro), sefazStatus, sefazMessage, message, files.
create or replace function public.smartflow_mdfe_finish_cancel(p_document_id uuid, p_actor uuid, p_result jsonb)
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
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('cancelado', 'recusado', 'erro') then
    raise exception 'SMARTFLOW_MDFE_RESULT_INVALID' using errcode = '22023';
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
        metadata = (d.metadata - 'encerramento') || jsonb_build_object(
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
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe',
      case when v_outcome = 'recusado' then 'mdfe.cancelamento_recusado' else 'mdfe.cancelamento_falhou' end,
      v_doc.status, v_doc.status, nullif(v_message, ''),
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'statusSefaz', p_result ->> 'sefazStatus',
        'motivo', v_reason))
    );
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  return jsonb_build_object('status', v_doc.status, 'reference', v_doc.reference);
end;
$$;

-- 7. Encerramento (36) -------------------------------------------------------------------------

-- Abre o encerramento: MDF-e autorizado, viagem concluida, municipio do IBGE na UF informada e data
-- entre a autorizacao e hoje (regras K02, K03 e K07). p_place: codigo, nome, uf e data (AAAA-MM-DD,
-- padrao hoje em Brasilia). p_source: operador (o usuario confirmou) ou agendada (frete concluido).
create or replace function public.smartflow_mdfe_begin_close(
  p_document_id uuid,
  p_actor uuid,
  p_place jsonb,
  p_source text default 'operador'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_date date;
  v_code text := btrim(coalesce(p_place ->> 'codigo', ''));
  v_uf text := upper(btrim(coalesce(p_place ->> 'uf', '')));
  v_city public.ibge_municipalities;
  v_close jsonb;
  v_cancel jsonb;
  v_place jsonb;
begin
  if p_source is null or p_source not in ('operador', 'agendada') then
    raise exception 'SMARTFLOW_MDFE_SOURCE_INVALID' using errcode = '22023';
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_doc.tenant_id);
  if p_source = 'operador' and p_actor is null then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  begin
    v_date := coalesce(nullif(p_place ->> 'data', '')::date, v_today);
  exception when others then
    raise exception 'SMARTFLOW_MDFE_CLOSE_DATE' using errcode = '22023';
  end;
  select * into v_city from public.ibge_municipalities m where m.code = v_code;
  if not found or v_city.uf <> v_uf then
    raise exception 'SMARTFLOW_MDFE_CLOSE_PLACE' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('smartflow:mdfe:' || v_doc.freight_id::text, 0));
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if v_doc.status = 'encerrado' then
    raise exception 'SMARTFLOW_MDFE_ALREADY_CLOSED' using errcode = '22023';
  end if;
  if v_doc.status <> 'autorizado' then
    raise exception 'SMARTFLOW_MDFE_NOT_AUTHORIZED' using errcode = '22023';
  end if;
  if not private.smartflow_mdfe_can_close(v_doc.freight_id) then
    raise exception 'SMARTFLOW_MDFE_TRIP_NOT_FINISHED' using errcode = '22023';
  end if;
  if v_date > v_today
    or (v_doc.authorized_at is not null and v_date < (v_doc.authorized_at at time zone 'America/Sao_Paulo')::date)
  then
    raise exception 'SMARTFLOW_MDFE_CLOSE_DATE' using errcode = '22023';
  end if;
  v_cancel := v_doc.metadata -> 'cancelamento';
  if v_cancel ->> 'situacao' = 'enviando'
    and coalesce((v_cancel ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes' then
    raise exception 'SMARTFLOW_MDFE_CANCEL_IN_PROGRESS' using errcode = '22023';
  end if;
  v_close := coalesce(v_doc.metadata -> 'encerramento', '{}'::jsonb);
  if v_close ->> 'situacao' = 'enviando'
    and coalesce((v_close ->> 'em')::timestamptz, now() - interval '1 hour') > now() - interval '2 minutes' then
    raise exception 'SMARTFLOW_MDFE_CLOSE_IN_PROGRESS' using errcode = '22023';
  end if;

  v_place := jsonb_build_object('codigo', v_city.code, 'nome', v_city.name, 'uf', v_city.uf);
  perform private.smartflow_server_actor(p_actor, null);
  update public.freight_fiscal_documents d
  set metadata = d.metadata || jsonb_build_object('encerramento', jsonb_strip_nulls(jsonb_build_object(
        'situacao', 'enviando', 'local', v_place, 'data', v_date, 'origem', p_source,
        'por', p_actor, 'porNome', case when p_actor is not null then private.smartflow_user_label(p_actor) end,
        'em', now(), 'motivo', v_close ->> 'motivo',
        'tentativas', coalesce((v_close ->> 'tentativas')::integer, 0) + 1))),
      sync_due_at = case when coalesce(v_close ->> 'situacao', '') in ('agendado', 'erro') then null else d.sync_due_at end
  where d.id = v_doc.id;
  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe', 'mdfe.encerramento_solicitado', v_doc.status, null,
    'Encerramento em ' || v_city.name || '/' || v_city.uf || ', ' || to_char(v_date, 'DD/MM/YYYY') || '.',
    jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key, 'municipio', v_city.name,
      'codigoMunicipio', v_city.code, 'uf', v_city.uf, 'data', v_date, 'origem', p_source)
  );
  return jsonb_build_object(
    'documentId', v_doc.id, 'tenantId', v_doc.tenant_id, 'freightId', v_doc.freight_id,
    'reference', v_doc.reference, 'environment', v_doc.environment,
    'place', v_place, 'date', v_date
  );
end;
$$;

-- p_result: outcome (encerrado, recusado, erro), sefazStatus, sefazMessage, message, files
-- {closeXml}. Recusa fica pendente no frete com o motivo; falha tecnica tenta de novo sozinha (o
-- pedido pode ter chegado: a Focus responde "ja encerrado" e o FrotaK marca encerrado).
create or replace function public.smartflow_mdfe_finish_close(p_document_id uuid, p_actor uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_outcome text := p_result ->> 'outcome';
  v_close jsonb;
  v_tries integer;
  v_message text := left(coalesce(nullif(p_result ->> 'sefazMessage', ''), nullif(p_result ->> 'message', ''), ''), 500);
begin
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id for update;
  if not found or v_doc.doc_type <> 'mdfe' then
    raise exception 'SMARTFLOW_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_outcome is null or v_outcome not in ('encerrado', 'recusado', 'erro') then
    raise exception 'SMARTFLOW_MDFE_RESULT_INVALID' using errcode = '22023';
  end if;
  v_close := coalesce(v_doc.metadata -> 'encerramento', '{}'::jsonb);
  v_tries := coalesce((v_close ->> 'tentativas')::integer, 1);
  perform private.smartflow_server_actor(p_actor, null);

  if v_outcome = 'encerrado' then
    if v_doc.status <> 'autorizado' then
      return jsonb_build_object('status', v_doc.status);
    end if;
    perform set_config('smartflow.message',
      'Encerrado em ' || coalesce(v_close -> 'local' ->> 'nome', '') || '/' || coalesce(v_close -> 'local' ->> 'uf', '') || '.', true);
    update public.freight_fiscal_documents d
    set status = 'encerrado',
        closed_at = now(),
        sync_due_at = now(),
        sync_attempts = 0,
        metadata = d.metadata || jsonb_build_object(
          'encerramento', v_close || jsonb_strip_nulls(jsonb_build_object(
            'situacao', 'encerrado', 'statusSefaz', p_result ->> 'sefazStatus', 'mensagem', nullif(v_message, ''),
            'concluidoEm', now())),
          'arquivosFocus', coalesce(d.metadata -> 'arquivosFocus', '{}'::jsonb) || coalesce(jsonb_strip_nulls(p_result -> 'files'), '{}'::jsonb)
        )
    where d.id = p_document_id;
  else
    update public.freight_fiscal_documents d
    set metadata = d.metadata || jsonb_build_object(
          'encerramento', v_close || jsonb_strip_nulls(jsonb_build_object(
            'situacao', case when v_outcome = 'recusado' then 'recusado' else 'erro' end,
            'statusSefaz', p_result ->> 'sefazStatus', 'mensagem', nullif(v_message, ''), 'concluidoEm', now(),
            'proximaEm', case when v_outcome = 'erro' and v_tries < 12
              then now() + private.smartflow_cte_backoff(v_tries) end))),
        sync_due_at = case when v_outcome = 'erro' and d.status = 'autorizado' and v_tries < 12
          then now() + private.smartflow_cte_backoff(v_tries)
          when v_outcome = 'recusado' then null else d.sync_due_at end,
        sync_attempts = case when v_outcome = 'erro' then 0 else d.sync_attempts end
    where d.id = p_document_id;
    perform private.smartflow_log_event(
      v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'mdfe',
      case when v_outcome = 'recusado' then 'mdfe.encerramento_recusado' else 'mdfe.encerramento_falhou' end,
      v_doc.status, v_doc.status, nullif(v_message, ''),
      jsonb_strip_nulls(jsonb_build_object('referencia', v_doc.reference, 'statusSefaz', p_result ->> 'sefazStatus',
        'municipio', v_close -> 'local' ->> 'nome', 'uf', v_close -> 'local' ->> 'uf', 'tentativa', v_tries))
    );
  end if;
  select * into v_doc from public.freight_fiscal_documents where id = p_document_id;
  return jsonb_build_object('status', v_doc.status, 'reference', v_doc.reference);
end;
$$;

-- 8. Gatilhos da viagem (36) -------------------------------------------------------------------

create or replace function private.smartflow_on_vehicle_stage_mdfe()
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
  perform private.smartflow_mdfe_request_close(new.current_freight_id, 'Viagem em Rota finalizada.', false);
  return null;
end;
$$;

drop trigger if exists vehicles_smartflow_mdfe_close on public.vehicles;
create trigger vehicles_smartflow_mdfe_close
  after update of freight_stage, current_freight_id on public.vehicles
  for each row execute function private.smartflow_on_vehicle_stage_mdfe();

-- Frete concluido agenda o encerramento; frete cancelado com MDF-e autorizado deixa o lembrete.
create or replace function private.smartflow_on_freight_mdfe()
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
    perform private.smartflow_mdfe_request_close(new.id, 'Frete concluído com o MDF-e aberto.', true);
  elsif new.lifecycle_status = 'cancelled' then
    select * into v_doc from public.freight_fiscal_documents d where d.id = private.smartflow_current_mdfe(new.id);
    if v_doc.status = 'autorizado' then
      perform private.smartflow_log_event(
        v_doc.tenant_id, new.id, v_doc.id, 'mdfe', 'mdfe.frete_cancelado', v_doc.status, null,
        'Frete cancelado com MDF-e autorizado: cancele o MDF-e (até 24 horas depois da autorização) ou encerre-o.',
        jsonb_build_object('referencia', v_doc.reference, 'chave', v_doc.access_key),
        'mdfe:' || v_doc.id || ':frete_cancelado'
      );
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists freights_smartflow_mdfe on public.freights;
create trigger freights_smartflow_mdfe
  after update of lifecycle_status on public.freights
  for each row execute function private.smartflow_on_freight_mdfe();

-- 9. Leitura da tela (30 a 36) -----------------------------------------------------------------

-- MDF-e do frete com as versoes anteriores e as tentativas. O conteudo de cada chamada (o que foi e
-- o que voltou) so vai para quem le a auditoria.
create or replace function public.get_smartflow_mdfe(p_freight_id uuid)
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
    'currentId', private.smartflow_current_mdfe(p_freight_id),
    'canAudit', v_audit,
    -- Mesmas regras de smartflow_mdfe_begin e smartflow_mdfe_begin_close, para a tela mostrar so o
    -- que o banco aceita.
    'active', v_freight.lifecycle_status = 'active',
    'required', coalesce((v_state.doc_requirements ->> 'mdfe')::boolean, true),
    'nfeReady', not coalesce((v_state.doc_requirements ->> 'nfe')::boolean, true)
      or private.smartflow_stream_status(p_freight_id, 'nfe') = 'aprovada',
    'cteReady', not coalesce((v_state.doc_requirements ->> 'cte')::boolean, true)
      or private.smartflow_stream_status(p_freight_id, 'cte') = 'autorizado',
    'ciotReady', not coalesce((v_state.doc_requirements ->> 'ciot')::boolean, true)
      or private.smartflow_stream_status(p_freight_id, 'ciot') in ('gerado', 'contingencia', 'encerrado'),
    'canClose', private.smartflow_mdfe_can_close(p_freight_id),
    'today', (now() at time zone 'America/Sao_Paulo')::date,
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'status', d.status, 'environment', d.environment, 'reference', d.reference,
        'accessKey', d.access_key, 'number', d.number, 'series', d.series, 'protocol', d.protocol,
        'issuerCnpj', d.issuer_cnpj, 'issuedAt', d.issued_at, 'authorizedAt', d.authorized_at,
        'cancelledAt', d.cancelled_at, 'cancelReason', d.cancel_reason, 'closedAt', d.closed_at,
        'cancelDeadline', private.smartflow_mdfe_cancel_deadline(d),
        'unloadPlace', private.smartflow_mdfe_unload_place(d),
        'xmlPath', d.xml_storage_path, 'pdfPath', d.pdf_storage_path,
        'cancelXmlPath', d.cancel_xml_storage_path, 'closeXmlPath', d.close_xml_storage_path,
        'lastErrorCode', d.last_error_code, 'lastErrorMessage', d.last_error_message,
        'lastErrorKind', d.last_error_kind,
        'lastSyncedAt', d.last_synced_at, 'lastSyncSource', d.last_sync_source,
        'syncDueAt', d.sync_due_at, 'syncAttempts', d.sync_attempts,
        'replacesDocumentId', d.replaces_document_id,
        'sentPayload', d.sent_payload, 'metadata', d.metadata,
        'createdAt', d.created_at, 'updatedAt', d.updated_at
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and d.doc_type = 'mdfe'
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
        where d.freight_id = p_freight_id and d.doc_type = 'mdfe'
        order by a.started_at desc
        limit 100
      ) recent
    ), '[]'::jsonb)
  );
end;
$$;

-- Contexto do rascunho (Onda 5) com o que o MDF-e reaproveita (30): o responsavel pela geracao do
-- CIOT registrado a mao, o valor da prestacao do CT-e (pagamento do frete), o ultimo seguro e o
-- ultimo pagamento informados pelo cliente num MDF-e autorizado e os MDF-e abertos de outros fretes
-- (a SEFAZ recusa outro para a mesma placa e UF de descarregamento, rejeicao 611).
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
        'ciotVerifier', d.ciot_verifier, 'anttNotice', d.antt_notice, 'provider', d.provider,
        'ciotResponsible', case when d.doc_type = 'ciot' then d.metadata ->> 'responsavel' end,
        'value', case when d.doc_type = 'cte' then private.smartflow_try_numeric(d.sent_payload ->> 'valor_total') end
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
    ),
    -- Seguro e banco se repetem (D67): cada um vem do ultimo MDF-e autorizado que o tem. A carga
    -- propria sai sem pagamento, e nao apaga o banco que o proximo frete com CT-e reaproveita.
    'mdfeHistory', jsonb_build_object(
      'last', (
        select jsonb_strip_nulls(jsonb_build_object(
          'documentId', d.id,
          'number', d.number,
          'authorizedAt', d.authorized_at,
          'seguro', d.sent_payload -> 'seguros_carga' -> 0,
          'pagamento', d.sent_payload -> 'modal_rodoviario' -> 'pagamentos' -> 0
        ))
        from public.freight_fiscal_documents d
        where d.tenant_id = v_freight.tenant_id
          and d.doc_type = 'mdfe'
          and d.status in ('autorizado', 'encerrado')
          and d.sent_payload is not null
        order by d.authorized_at desc nulls last, d.created_at desc
        limit 1
      ),
      'lastPayment', (
        select jsonb_strip_nulls(jsonb_build_object(
          'documentId', d.id,
          'number', d.number,
          'authorizedAt', d.authorized_at,
          'pagamento', d.sent_payload -> 'modal_rodoviario' -> 'pagamentos' -> 0
        ))
        from public.freight_fiscal_documents d
        where d.tenant_id = v_freight.tenant_id
          and d.doc_type = 'mdfe'
          and d.status in ('autorizado', 'encerrado')
          and jsonb_typeof(d.sent_payload -> 'modal_rodoviario' -> 'pagamentos' -> 0) = 'object'
        order by d.authorized_at desc nulls last, d.created_at desc
        limit 1
      ),
      'open', coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'freightId', d.freight_id, 'reference', d.reference, 'number', d.number, 'status', d.status,
          'plate', upper(d.sent_payload -> 'modal_rodoviario' ->> 'placa_veiculo'),
          'ufFim', d.sent_payload ->> 'uf_fim', 'authorizedAt', d.authorized_at
        )) order by d.authorized_at, d.created_at)
        from public.freight_fiscal_documents d
        where d.tenant_id = v_freight.tenant_id
          and d.doc_type = 'mdfe'
          and d.freight_id <> p_freight_id
          and d.status in ('processando', 'autorizado')
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- 10. Permissoes ------------------------------------------------------------------------------

revoke all on function private.smartflow_current_mdfe(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_mdfe_can_close(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_mdfe_cancel_deadline(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_mdfe_unload_place(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_mdfe_request_close(uuid, text, boolean) from public, anon, authenticated;
revoke all on function private.smartflow_on_vehicle_stage_mdfe() from public, anon, authenticated;
revoke all on function private.smartflow_on_freight_mdfe() from public, anon, authenticated;

revoke all on function public.get_smartflow_mdfe(uuid) from public, anon;
grant execute on function public.get_smartflow_mdfe(uuid) to authenticated, service_role;
revoke all on function public.get_smartflow_document_context(uuid) from public, anon;
grant execute on function public.get_smartflow_document_context(uuid) to authenticated, service_role;

revoke all on function public.smartflow_mdfe_begin(uuid, uuid, jsonb, jsonb, text, text, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_begin(uuid, uuid, jsonb, jsonb, text, text, uuid) to service_role;
revoke all on function public.smartflow_mdfe_attempt(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_attempt(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_mdfe_apply(uuid, jsonb, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_apply(uuid, jsonb, text, uuid, uuid) to service_role;
revoke all on function public.smartflow_mdfe_set_files(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_set_files(uuid, jsonb) to service_role;
revoke all on function public.smartflow_mdfe_due(integer) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_due(integer) to service_role;
revoke all on function public.smartflow_mdfe_reschedule(uuid) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_reschedule(uuid) to service_role;
revoke all on function public.smartflow_mdfe_by_reference(uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_by_reference(uuid, text) to service_role;
revoke all on function public.smartflow_mdfe_webhook(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_webhook(uuid, text, jsonb) to service_role;
revoke all on function public.smartflow_mdfe_begin_cancel(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_begin_cancel(uuid, uuid, text) to service_role;
revoke all on function public.smartflow_mdfe_finish_cancel(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_finish_cancel(uuid, uuid, jsonb) to service_role;
revoke all on function public.smartflow_mdfe_begin_close(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_begin_close(uuid, uuid, jsonb, text) to service_role;
revoke all on function public.smartflow_mdfe_finish_close(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.smartflow_mdfe_finish_close(uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
