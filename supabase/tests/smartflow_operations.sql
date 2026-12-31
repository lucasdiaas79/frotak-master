-- SmartFlow documental, Onda 8 (202612310003): ativação conferida pelo Central com o fluxo antigo
-- para os fretes em andamento (46, D82, D83), frete em grupo com cada caminhão isolado (41, D78),
-- sequência do tiro longo (42, D79), alertas das integrações (44, D81), monitoramento e busca do
-- suporte sem segredo (44) e desligar sem apagar nada. Roda numa transação e desfaz tudo.
begin;

create function pg_temp.sf_login(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims',
    case when p_user is null and p_role = 'authenticated' then '{}'
      else jsonb_strip_nulls(jsonb_build_object('sub', p_user, 'role', p_role))::text end,
    true);
end;
$$;

create function pg_temp.sf_raises(p_sql text, p_code text, p_step text, p_role text default null)
returns void
language plpgsql as $$
declare
  v_ran boolean := false;
begin
  begin
    if p_role is not null then
      execute format('set local role %I', p_role);
    end if;
    execute p_sql;
    v_ran := true;
    raise exception 'SF_SEM_ERRO';
  exception when others then
    if not v_ran and position(p_code in sqlerrm) <> 1 and sqlstate <> p_code then
      raise exception 'FALHA %: esperado %, veio % (%)', p_step, p_code, sqlerrm, sqlstate;
    end if;
  end;
  if v_ran then
    raise exception 'FALHA %: deveria recusar com %', p_step, p_code;
  end if;
end;
$$;

create function pg_temp.sf_key(p_tax text, p_number integer, p_model text default '55', p_uf text default '28')
returns text
language plpgsql as $$
declare
  v_base text := p_uf || '2612' || lpad(p_tax, 14, '0') || p_model || '001' || lpad(p_number::text, 9, '0')
    || '1' || '12345678';
  v_sum integer := 0;
  v_weight integer := 2;
  v_dv integer;
  i integer;
begin
  for i in reverse 43..1 loop
    v_sum := v_sum + (ascii(substr(v_base, i, 1)) - 48) * v_weight;
    v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
  end loop;
  v_dv := 11 - (v_sum % 11);
  return v_base || case when v_dv >= 10 then 0 else v_dv end;
end;
$$;

create function pg_temp.sf_xml(p_key text, p_emit text, p_dest text) returns text
language sql as $$
  select '<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">'
    || '<NFe><infNFe versao="4.00" Id="NFe' || p_key || '"><ide><cUF>' || substr(p_key, 1, 2) || '</cUF><cNF>'
    || substr(p_key, 36, 8) || '</cNF><natOp>VENDA</natOp><mod>55</mod><serie>'
    || substr(p_key, 23, 3)::int || '</serie><nNF>' || substr(p_key, 26, 9)::int
    || '</nNF><dhEmi>2026-12-29T08:30:00-03:00</dhEmi><tpNF>1</tpNF><tpEmis>1</tpEmis><tpAmb>1</tpAmb></ide>'
    || '<emit><CNPJ>' || p_emit || '</CNPJ><xNome>Pedreira Remetente</xNome><enderEmit><cMun>2800308</cMun>'
    || '<xMun>Aracaju</xMun><UF>SE</UF></enderEmit><IE>271234567</IE></emit>'
    || '<dest><CNPJ>' || p_dest || '</CNPJ><xNome>Destino Ltda</xNome><enderDest><cMun>4106902</cMun>'
    || '<xMun>Curitiba</xMun><UF>PR</UF></enderDest></dest>'
    || '<det nItem="1"><prod><xProd>CALCARIO</xProd><NCM>25210000</NCM><CFOP>6102</CFOP><vProd>18000.00</vProd></prod></det>'
    || '<total><ICMSTot><vProd>18000.00</vProd><vNF>18000.00</vNF></ICMSTot></total>'
    || '<transp><modFrete>0</modFrete><vol><qVol>1</qVol><pesoL>31800.000</pesoL><pesoB>32000.000</pesoB></vol></transp>'
    || '</infNFe></NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>' || p_key
    || '</chNFe><dhRecbto>2026-12-29T08:31:00-03:00</dhRecbto><nProt>128260000000001</nProt><cStat>100</cStat>'
    || '<xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>';
$$;

create function pg_temp.sf_object(p_path text, p_mime text) returns text
language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name, metadata)
  values ('freight-documents', p_path, jsonb_build_object('mimetype', p_mime, 'size', 2048));
  return p_path;
end;
$$;

-- NF-e aprovada na conferência (Onda 3), pelo caminho da tela.
create function pg_temp.sf_nfe(p_tenant uuid, p_freight uuid, p_number integer, p_sender text, p_recipient text)
returns uuid
language plpgsql as $$
declare
  v_name text := 'nota-' || p_number || '.xml';
  v_path text := p_tenant || '/' || p_freight || '/nota_fiscal/' || replace(gen_random_uuid()::text, '-', '')
    || '-' || v_name;
  v_doc uuid;
begin
  perform pg_temp.sf_object(v_path, 'application/xml');
  set local role authenticated;
  v_doc := (public.smartflow_link_nfe(p_freight,
    jsonb_build_object('path', v_path, 'name', v_name, 'mime', 'application/xml', 'size', 2048),
    pg_temp.sf_xml(pg_temp.sf_key(p_sender, p_number), p_sender, p_recipient)) ->> 'documentId')::uuid;
  perform public.smartflow_review_nfe(v_doc, 'aprovar', null, true);
  reset role;
  return v_doc;
end;
$$;

-- CT-e, CIOT e MDF-e como as integrações deixam (Ondas 4 a 6): autorizados, com o PDF guardado.
create function pg_temp.sf_fiscal(p_tenant uuid, p_freight uuid, p_tag text, p_cnpj text, p_number integer)
returns void
language plpgsql as $$
declare
  v_cte uuid := gen_random_uuid();
  v_mdfe uuid := gen_random_uuid();
begin
  insert into public.freight_fiscal_documents (id, tenant_id, freight_id, doc_type, status, provider, environment,
    reference, number, series, access_key, protocol, authorized_at, pdf_storage_path)
  values (v_cte, p_tenant, p_freight, 'cte', 'autorizado', 'focus_nfe', 'homologacao', 'CTE' || p_tag,
    p_number::text, '1', pg_temp.sf_key(p_cnpj, p_number, '57'), '1352600000' || lpad(p_number::text, 5, '0'),
    now(), pg_temp.sf_object(p_tenant || '/' || p_freight || '/cte/' || v_cte || '/dacte-CTE' || p_tag || '.pdf',
      'application/pdf'));
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment,
    reference, ciot_code, ciot_verifier, protocol, antt_notice, authorized_at)
  values (p_tenant, p_freight, 'ciot', 'gerado', 'antt', 'homologacao', 'CIOT' || p_tag,
    '2600000' || lpad(p_number::text, 5, '0'), '4321', 'ANTT' || p_number,
    'Pagamento do frete por meio de pagamento eletrônico (Resolução ANTT 5.862/2019).', now());
  insert into public.freight_fiscal_documents (id, tenant_id, freight_id, doc_type, status, provider, environment,
    reference, number, series, access_key, protocol, authorized_at, pdf_storage_path)
  values (v_mdfe, p_tenant, p_freight, 'mdfe', 'autorizado', 'focus_nfe', 'homologacao', 'MDFE' || p_tag,
    p_number::text, '1', pg_temp.sf_key(p_cnpj, p_number, '58'), '9352600000' || lpad(p_number::text, 5, '0'),
    now(), pg_temp.sf_object(p_tenant || '/' || p_freight || '/mdfe/' || v_mdfe || '/damdfe-MDFE' || p_tag || '.pdf',
      'application/pdf'));
end;
$$;

-- Tentativa como a integração grava (Ondas 4 a 6), com corpo de requisição e resposta que o
-- monitoramento não pode devolver.
create function pg_temp.sf_attempt(p_tenant uuid, p_freight uuid, p_document uuid, p_provider text,
  p_operation text, p_outcome text, p_latency integer, p_at timestamptz, p_correlation uuid default null,
  p_error text default null)
returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into public.freight_fiscal_attempts (tenant_id, freight_id, document_id, provider, operation,
    environment, correlation_id, http_method, endpoint, request_body, response_status, response_body,
    outcome, error_code, error_message, latency_ms, started_at, finished_at)
  values (p_tenant, p_freight, p_document, p_provider, p_operation, 'homologacao',
    coalesce(p_correlation, gen_random_uuid()), 'POST', '/v2/' || p_operation,
    jsonb_build_object('token', 'SEGREDO-NAO-SAI'),
    case p_outcome when 'sucesso' then 201 when 'pendente' then 202 when 'erro_negocio' then 422 else 503 end,
    jsonb_build_object('corpo', 'RESPOSTA-NAO-SAI'),
    p_outcome, case when p_outcome like 'erro%' then upper(p_outcome) end, p_error, p_latency, p_at,
    p_at + make_interval(secs => p_latency / 1000.0))
  returning id into v_id;
  return v_id;
end;
$$;

create function pg_temp.sf_envelope(p_data text) returns jsonb
language sql as $$
  select jsonb_build_object('v', 1, 'alg', 'A256GCM', 'kid', '0123456789abcdef',
    'iv', 'AAAAAAAAAAAAAAAA', 'tag', 'AAAAAAAAAAAAAAAAAAAAAA', 'data', p_data)
$$;

create function pg_temp.sf_codes(p_list jsonb) returns text
language sql as $$
  select coalesce(string_agg(e ->> 'code', ',' order by n), '')
  from jsonb_array_elements(coalesce(p_list, '[]'::jsonb)) with ordinality as x(e, n)
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_owner_b uuid := gen_random_uuid();
  v_driver_user uuid := gen_random_uuid();
  v_driver5_user uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_tenant_b uuid;
  v_workspace_b uuid;
  v_membership uuid;
  v_member record;
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_recipient2 uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_trailer uuid := gen_random_uuid();
  v_sender_b uuid := gen_random_uuid();
  v_recipient_b uuid := gen_random_uuid();
  v_product_b uuid := gen_random_uuid();
  v_vehicle1 uuid := gen_random_uuid();
  v_vehicle2 uuid := gen_random_uuid();
  v_vehicle3 uuid := gen_random_uuid();
  v_vehicle4 uuid := gen_random_uuid();
  v_vehicle5 uuid := gen_random_uuid();
  v_vehicle6 uuid := gen_random_uuid();
  v_vehicle7 uuid := gen_random_uuid();
  v_vehicle_b uuid := gen_random_uuid();
  v_driver1 uuid := gen_random_uuid();
  v_driver2 uuid := gen_random_uuid();
  v_driver3 uuid := gen_random_uuid();
  v_driver4 uuid := gen_random_uuid();
  v_driver5 uuid := gen_random_uuid();
  v_driver6 uuid := gen_random_uuid();
  v_driver7 uuid := gen_random_uuid();
  v_driver_b uuid := gen_random_uuid();
  v_freight1 uuid;
  v_freight2 uuid;
  v_freight3 uuid;
  v_freight4 uuid;
  v_freight5 uuid;
  v_freight5b uuid;
  v_freight5c uuid;
  v_freight6 uuid;
  v_freight7 uuid;
  v_freight_b uuid;
  v_emitter_cnpj constant text := '11222333000181';
  v_sender_cnpj constant text := '44555666000181';
  v_recipient_cnpj constant text := '32165498000139';
  v_cte3 uuid;
  v_ciot3 uuid;
  v_mdfe5 uuid;
  v_cte6 uuid := gen_random_uuid();
  v_cte7 uuid := gen_random_uuid();
  v_ciot6 uuid := gen_random_uuid();
  v_corr uuid := gen_random_uuid();
  v_alert uuid;
  v_alert2 uuid;
  v_alert_row public.smartflow_alerts;
  v_result jsonb;
  v_trip jsonb;
  v_seq jsonb;
  v_row record;
  v_count integer;
  v_docs integer;
  v_notified integer;
  v_text text;
  -- Avisos do SmartFlow que já estavam no banco (o E2E deixa os dele): o teste conta só os seus.
  v_notif0 integer := (select count(*) from public.notifications where source = 'smartflow');
begin
  -- Clientes de teste ------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-ops-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_admin, v_operator, v_manager, v_viewer, v_owner_b]) u;
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  values (v_driver_user, 'authenticated', 'authenticated', '5579990000011@driver.frotak.local', now(), now()),
         (v_driver5_user, 'authenticated', 'authenticated', '5579990000015@driver.frotak.local', now(), now());
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono Operação', 'SmartFlow Operação Ltda', null, v_emitter_cnpj, 'sf-ops-sql',
    'SmartFlow Operação', 'sf-ops-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  perform public.master_set_tenant_module(v_tenant, 'driver_app', true, v_platform);
  select p.tenant_id, p.workspace_id into v_tenant_b, v_workspace_b
  from private.provision_tenant(
    v_owner_b, 'Dono Vizinho', 'Transportes Vizinho Ltda', null, '55666777000181', 'sf-ops-vizinho',
    'Transportes Vizinho', 'sf-ops-vizinho', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant_b, 'tms', true, v_platform);
  for v_member in
    select * from (values (v_admin, 'ADMIN'), (v_operator, 'DISPATCHER'), (v_manager, 'MANAGER'), (v_viewer, 'VIEWER'))
      as m(user_id, role_code)
  loop
    insert into public.workspace_memberships (workspace_id, user_id, status, is_owner, joined_at)
    values (v_workspace, v_member.user_id, 'active', false, now())
    returning id into v_membership;
    insert into public.membership_roles (membership_id, role_id, workspace_id)
    select v_membership, wr.id, v_workspace from public.workspace_roles wr
    where wr.workspace_id = v_workspace and wr.code = v_member.role_code;
  end loop;
  update public.profiles set full_name = 'Operadora Operação' where id = v_operator;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', v_sender_cnpj, 'Aracaju', 'SE'),
           (v_sender_b, v_tenant_b, 'Remetente Vizinho', v_sender_cnpj, 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', v_recipient_cnpj, 'Curitiba', 'PR'),
           (v_recipient2, v_tenant, 'Porto Sul', '12345678000195', 'Paranaguá', 'PR'),
           (v_recipient_b, v_tenant_b, 'Destino Vizinho', v_recipient_cnpj, 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name)
    values (v_product, v_tenant, 'Calcario'), (v_product_b, v_tenant_b, 'Calcario');
  insert into public.trailers (id, tenant_id, identifier, type, ownership)
    values (v_trailer, v_tenant, 'CAR5E55', 'CARRETA', 'propria');
  -- Motorista Um e Cinco têm o App Motorista.
  insert into public.drivers (id, tenant_id, name, ownership, auth_user_id)
    values (v_driver1, v_tenant, 'Motorista Um', 'propria', v_driver_user),
           (v_driver2, v_tenant, 'Motorista Dois', 'propria', null),
           (v_driver3, v_tenant, 'Motorista Três', 'propria', null),
           (v_driver4, v_tenant, 'Motorista Quatro', 'propria', null),
           (v_driver5, v_tenant, 'Motorista Cinco', 'propria', v_driver5_user),
           (v_driver6, v_tenant, 'Motorista Seis', 'propria', null),
           (v_driver7, v_tenant, 'Motorista Sete', 'propria', null),
           (v_driver_b, v_tenant_b, 'Motorista Vizinho', 'propria', null);
  -- O vizinho tem um caminhão com a mesma placa do OPS1A11: a busca não pode misturar.
  insert into public.vehicles (id, tenant_id, plate, type, ownership)
    values (v_vehicle1, v_tenant, 'OPS1A11', 'CAVALO TRATOR', 'propria'),
           (v_vehicle2, v_tenant, 'OPS2B22', 'CAVALO TRATOR', 'propria'),
           (v_vehicle3, v_tenant, 'GRP3C33', 'CAVALO TRATOR', 'propria'),
           (v_vehicle4, v_tenant, 'GRP4D44', 'CAVALO TRATOR', 'propria'),
           (v_vehicle5, v_tenant, 'TIR5E55', 'CAVALO TRATOR', 'propria'),
           (v_vehicle6, v_tenant, 'MON6F66', 'CAVALO TRATOR', 'propria'),
           (v_vehicle7, v_tenant, 'NOV7G77', 'CAVALO TRATOR', 'propria'),
           (v_vehicle_b, v_tenant_b, 'OPS1A11', 'CAVALO TRATOR', 'propria');

  -- Dois fretes em andamento antes de ligar o SmartFlow.
  perform pg_temp.sf_login(v_owner);
  v_freight1 := (public.link_vehicle_operation(v_vehicle1, v_driver1, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_freight2 := (public.link_vehicle_operation(v_vehicle2, v_driver2, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle1, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform pg_temp.sf_login(v_owner_b);
  v_freight_b := (public.link_vehicle_operation(v_vehicle_b, v_driver_b, null, null,
    v_sender_b, v_recipient_b, v_product_b, 3000, 'CIF', 30, 'fixed', null)).current_freight_id;

  -- 1. Acesso: as funções do Central e os alertas ficam fora do alcance do usuário ------------------
  perform pg_temp.sf_login(v_owner);
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activation(%L)', v_tenant),
    '42501', '1 dono lê a ativação', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'eu', v_owner),
    '42501', '1 dono liga sozinho', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_deactivate(%L, %L, %L)', v_tenant, 'eu', v_owner),
    '42501', '1 dono desliga pelo banco', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_monitor(%L, 24)', v_tenant),
    '42501', '1 dono lê o monitoramento', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_trace(%L, %L)', v_tenant, 'OPS1A11'),
    '42501', '1 dono usa a busca do suporte', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_resolve_alert(%L, %L, %L)', v_tenant,
    gen_random_uuid(), 'eu'), '42501', '1 dono encerra alerta', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_scan_alerts(%L)', v_tenant),
    '42501', '1 dono roda a varredura', 'authenticated');
  perform pg_temp.sf_raises('select count(*) from public.smartflow_alerts', '42501', '1 dono lê a tabela de alertas',
    'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip_sequence(%L)', v_freight1),
    '42501', '1 anônimo lê a sequência', 'anon');
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip_sequence(%L)', v_freight1),
    'MODULE_DISABLED', '1 sequência com o módulo desligado', 'authenticated');
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activation(%L)', gen_random_uuid()),
    'SMARTFLOW_TENANT_NOT_FOUND', '1 cliente que não existe');
  if public.smartflow_scan_alerts(v_tenant) <> 0 then
    raise exception 'FALHA 1: varredura com o módulo desligado';
  end if;

  -- 2. Ativação conferida: pendência trava, aviso não (46, D82) --------------------------------------
  v_result := public.smartflow_admin_activation(v_tenant);
  if (v_result ->> 'moduleEnabled')::boolean or (v_result ->> 'ready')::boolean
    or pg_temp.sf_codes(v_result -> 'problems') <> 'EMITENTE,FOCUS'
    or pg_temp.sf_codes(v_result -> 'warnings') <> 'ANTT'
    or (v_result ->> 'alertRecipients')::int <> 2 or (v_result ->> 'legacyFreights')::int <> 0
    or jsonb_array_length(v_result -> 'pendingLegacy') <> 2
    or v_result -> 'pendingLegacy' -> 0 ->> 'plate' <> 'OPS1A11'
    or v_result -> 'pendingLegacy' -> 0 ->> 'freightId' <> v_freight1::text
    or v_result -> 'pendingLegacy' -> 0 ->> 'stage' <> 'AGUARDANDO_NOTA'
    or v_result -> 'pendingLegacy' -> 1 ->> 'plate' <> 'OPS2B22' then
    raise exception 'FALHA 2: checklist sem nada configurado %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'Equipe QA',
    v_platform), 'SMARTFLOW_ACTIVATION_BLOCKED:EMITENTE,FOCUS', '2 ligar sem emitente e sem Focus');
  if private.smartflow_enabled(v_tenant) then
    raise exception 'FALHA 2: ligou com pendência';
  end if;

  insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
    state_registration, tax_regime, rntrc, address_street, address_number, address_district,
    postal_code, ibge_city_code)
  values (v_workspace, v_tenant, v_emitter_cnpj, 'SmartFlow Operação Ltda', '271234567', '3', '12345678',
    'Rua do Porto', '200', 'Industrial', '49000000', '2800308');
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_homologacao', pg_temp.sf_envelope('aG9tb2xvZ2FjYW8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'ok')),
    'status', 'active'), 'qa');
  -- Certificado A1 vencido na ANTT trava.
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'certificate', jsonb_build_object('notAfter', now() - interval '1 day', 'sha256', repeat('b', 64),
      'cnpj', v_emitter_cnpj, 'subject', 'SMARTFLOW OPERACAO LTDA:' || v_emitter_cnpj),
    'secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('Y2VydGlmaWNhZG8'))), 'qa');
  v_result := public.smartflow_admin_activation(v_tenant);
  if pg_temp.sf_codes(v_result -> 'problems') <> 'CERTIFICADO'
    or v_result -> 'problems' -> 0 ->> 'message' not like 'O certificado A1 venceu em %'
    or pg_temp.sf_codes(v_result -> 'warnings') <> 'HOMOLOGACAO' or (v_result ->> 'ready')::boolean then
    raise exception 'FALHA 2: certificado vencido %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'Equipe QA',
    v_platform), 'SMARTFLOW_ACTIVATION_BLOCKED:CERTIFICADO', '2 ligar com certificado vencido');
  -- Certificado vencendo em 10 dias e ANTT sem teste: só avisos.
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'certificate', jsonb_build_object('notAfter', now() + interval '10 days', 'sha256', repeat('c', 64),
      'cnpj', v_emitter_cnpj, 'subject', 'SMARTFLOW OPERACAO LTDA:' || v_emitter_cnpj),
    'secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('bm92b2NlcnQ'))), 'qa');
  v_result := public.smartflow_admin_activation(v_tenant);
  if v_result -> 'problems' <> '[]'::jsonb or not (v_result ->> 'ready')::boolean
    or pg_temp.sf_codes(v_result -> 'warnings') <> 'HOMOLOGACAO,CERTIFICADO_VENCENDO,ANTT' then
    raise exception 'FALHA 2: avisos não travam %', v_result;
  end if;
  -- Focus testada, mas desativada: trava (D82 pede a Focus ativa).
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe',
    jsonb_build_object('status', 'inactive'), 'qa');
  v_result := public.smartflow_admin_activation(v_tenant);
  if pg_temp.sf_codes(v_result -> 'problems') <> 'FOCUS_INATIVA' or (v_result ->> 'ready')::boolean
    or v_result -> 'problems' -> 0 ->> 'message' <> 'Ative a Focus NF: o teste passou, mas a integração está desativada.' then
    raise exception 'FALHA 2: Focus desativada %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'Equipe QA',
    v_platform), 'SMARTFLOW_ACTIVATION_BLOCKED:FOCUS_INATIVA', '2 ligar com a Focus desativada');
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe',
    jsonb_build_object('status', 'active'), 'qa');
  -- Sem dono nem administrador ativo, ninguém recebe os alertas: trava.
  update public.workspace_memberships set status = 'suspended'
  where workspace_id = v_workspace and user_id in (v_owner, v_admin);
  v_result := public.smartflow_admin_activation(v_tenant);
  if pg_temp.sf_codes(v_result -> 'problems') <> 'ALERTAS' or (v_result ->> 'alertRecipients')::int <> 0 then
    raise exception 'FALHA 2: sem quem receba os alertas %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'Equipe QA',
    v_platform), 'SMARTFLOW_ACTIVATION_BLOCKED:ALERTAS', '2 ligar sem quem receba alerta');
  update public.workspace_memberships set status = 'active'
  where workspace_id = v_workspace and user_id in (v_owner, v_admin);
  -- Quem liga é o operador da plataforma.
  perform pg_temp.sf_raises(format('select public.smartflow_admin_activate(%L, %L, %L)', v_tenant, 'Dono',
    v_owner), 'ACTOR_FORBIDDEN', '2 ligar com usuário do cliente');
  if private.smartflow_enabled(v_tenant) then
    raise exception 'FALHA 2: ligou sem o operador da plataforma';
  end if;

  -- 3. Ligar: os fretes em andamento terminam no fluxo antigo (D83) --------------------------------
  v_result := public.smartflow_admin_activate(v_tenant, 'Equipe QA', v_platform);
  if not (v_result ->> 'activated')::boolean or (v_result ->> 'legacyMarked')::int <> 2
    or not (v_result ->> 'moduleEnabled')::boolean or (v_result ->> 'legacyFreights')::int <> 2
    or v_result -> 'pendingLegacy' <> '[]'::jsonb
    or pg_temp.sf_codes(v_result -> 'warnings') <> 'HOMOLOGACAO,CERTIFICADO_VENCENDO,ANTT' then
    raise exception 'FALHA 3: ativação %', v_result;
  end if;
  if not private.smartflow_enabled(v_tenant) or private.smartflow_enabled(v_tenant_b) then
    raise exception 'FALHA 3: módulo de um cliente mexeu no outro';
  end if;
  select count(*) into v_count from public.freight_smartflow
  where tenant_id = v_tenant and legacy_flow and legacy_flow_at is not null
    and freight_id in (v_freight1, v_freight2);
  if v_count <> 2 then
    raise exception 'FALHA 3: fretes em andamento sem a marca do fluxo antigo';
  end if;
  select * into v_row from public.freight_document_events
  where freight_id = v_freight1 and event_type = 'smartflow.fluxo_antigo';
  if not found or v_row.actor_kind <> 'sistema' or v_row.actor_label <> 'Equipe QA'
    or v_row.idempotency_key <> 'smartflow:fluxo_antigo:' || v_freight1
    or v_row.message <> 'Frete em andamento quando o SmartFlow foi ligado: termina no fluxo antigo.'
    or v_row.details ->> 'ativado_por' <> 'Equipe QA' then
    raise exception 'FALHA 3: evento do fluxo antigo %', to_jsonb(v_row);
  end if;
  -- A ativação devolve quem faz o quê para o resto da transação.
  if coalesce(current_setting('smartflow.actor_kind', true), '') <> ''
    or coalesce(current_setting('smartflow.actor_label', true), '') <> '' then
    raise exception 'FALHA 3: ativação deixou o autor gravado na sessão';
  end if;
  -- Ligar de novo não muda nada.
  v_result := public.smartflow_admin_activate(v_tenant, 'Equipe QA', v_platform);
  if (v_result ->> 'activated')::boolean or (v_result ->> 'legacyMarked')::int <> 0
    or (select count(*) from public.freight_document_events
        where tenant_id = v_tenant and event_type = 'smartflow.fluxo_antigo') <> 2 then
    raise exception 'FALHA 3: segunda ativação %', v_result;
  end if;

  -- 4. Fluxo antigo: a regra não segura, o app mostra a tela de antes, o banco recusa documento ------
  perform pg_temp.sf_login(v_owner);
  v_freight3 := (public.link_vehicle_operation(v_vehicle3, v_driver3, null, null,
    v_sender, v_recipient, v_product, 2900, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_freight4 := (public.link_vehicle_operation(v_vehicle4, v_driver4, null, null,
    v_sender, v_recipient, v_product, 2900, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle3, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle4, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');

  -- Frete novo: sem NF-e aprovada fica em Aguardando nota (D42).
  perform public.set_vehicle_status(v_vehicle3, 'aguardando-cte', 'Operador', 'Nota conferida.', 'NOTA_APROVADA_AG_CTE');
  if (select freight_stage from public.vehicles where id = v_vehicle3) <> 'AGUARDANDO_NOTA' then
    raise exception 'FALHA 4: frete novo passou sem a NF-e';
  end if;
  -- Frete do fluxo antigo: segue como antes.
  perform public.set_vehicle_status(v_vehicle1, 'aguardando-cte', 'Operador', 'Nota conferida por fora.',
    'NOTA_APROVADA_AG_CTE');
  if (select freight_stage from public.vehicles where id = v_vehicle1) <> 'NOTA_APROVADA_AG_CTE' then
    raise exception 'FALHA 4: fluxo antigo segurado na NF-e';
  end if;
  perform public.set_vehicle_status(v_vehicle1, 'rota-descarregar', 'Operador', 'Saiu no fluxo antigo.',
    'EM_ROTA_ENTREGA');
  if (select freight_stage from public.vehicles where id = v_vehicle1) <> 'EM_ROTA_ENTREGA'
    or (select released_at from public.freight_smartflow where freight_id = v_freight1) is not null
    or exists (select 1 from public.freight_document_events where freight_id = v_freight1
      and event_type like 'liberacao.%') then
    raise exception 'FALHA 4: fluxo antigo segurado na saída';
  end if;
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_raises(format($q$insert into public.freight_fiscal_documents (tenant_id, freight_id,
    doc_type, status, provider, environment, reference) values (%L, %L, 'cte', 'pendente', 'focus_nfe',
    'homologacao', 'CTEANTIGO')$q$, v_tenant, v_freight1), 'SMARTFLOW_LEGACY_FLOW', '4 CT-e no fluxo antigo');
  perform pg_temp.sf_raises(format($q$insert into public.freight_fiscal_documents (tenant_id, freight_id,
    doc_type, status, provider, environment, reference) values (%L, %L, 'mdfe', 'pendente', 'focus_nfe',
    'homologacao', 'MDFEANTIGO')$q$, v_tenant, v_freight2), 'SMARTFLOW_LEGACY_FLOW', '4 MDF-e no fluxo antigo');
  perform pg_temp.sf_raises(format($q$insert into public.freight_fiscal_documents (tenant_id, freight_id,
    doc_type, status, provider, environment, reference) values (%L, %L, 'ciot', 'pendente', 'antt',
    'homologacao', 'CIOTANTIGO')$q$, v_tenant, v_freight2), 'SMARTFLOW_LEGACY_FLOW', '4 CIOT no fluxo antigo');
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if v_result <> jsonb_build_object('enabled', false, 'legacyFlow', true, 'freightId', v_freight1) then
    raise exception 'FALHA 4: app no fluxo antigo %', v_result;
  end if;
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight1);
  reset role;
  if v_trip is null then
    raise exception 'FALHA 4: leitura do frete do fluxo antigo';
  end if;

  -- 5. Frete em grupo: cada caminhão com os seus documentos (41, D78) -------------------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_nfe(v_tenant, v_freight3, 3001, v_sender_cnpj, v_recipient_cnpj);
  -- A mesma NF-e não vai para o outro caminhão do grupo.
  perform pg_temp.sf_raises(format('select pg_temp.sf_nfe(%L, %L, %s, %L, %L)', v_tenant, v_freight4, 3001,
    v_sender_cnpj, v_recipient_cnpj), 'SMARTFLOW_NFE_IN_OTHER_FREIGHT:GRP3C33', '5 NF-e do GRP3C33 no GRP4D44');
  perform pg_temp.sf_nfe(v_tenant, v_freight4, 3002, v_sender_cnpj, v_recipient_cnpj);
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_fiscal(v_tenant, v_freight3, 'GRP3', v_emitter_cnpj, 503);
  select id into v_cte3 from public.freight_fiscal_documents where reference = 'CTEGRP3';
  select id into v_ciot3 from public.freight_fiscal_documents where reference = 'CIOTGRP3';
  perform pg_temp.sf_raises(format('update public.freight_fiscal_documents set freight_id = %L where id = %L',
    v_freight4, v_cte3), 'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE', '5 CT-e muda de caminhão');
  perform pg_temp.sf_raises(format($q$insert into public.freight_fiscal_documents (tenant_id, freight_id,
    doc_type, status, provider, environment, reference) values (%L, %L, 'cte', 'pendente', 'focus_nfe',
    'homologacao', 'CTEGRP3')$q$, v_tenant, v_freight4), '23505', '5 referência repetida no grupo');
  perform pg_temp.sf_login(v_operator);
  if (select freight_stage from public.vehicles where id = v_vehicle3) <> 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(v_vehicle3, 'aguardando-cte', 'Operador', 'Nota aprovada.', 'NOTA_APROVADA_AG_CTE');
  end if;
  if (select freight_stage from public.vehicles where id = v_vehicle4) <> 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(v_vehicle4, 'aguardando-cte', 'Operador', 'Nota aprovada.', 'NOTA_APROVADA_AG_CTE');
  end if;
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight3);
  v_result := public.get_smartflow_trip(v_freight4);
  reset role;
  if pg_temp.sf_codes(v_trip -> 'release' -> 'blockers') <> 'PACOTE_NAO_ENVIADO'
    or pg_temp.sf_codes(v_result -> 'release' -> 'blockers') <> 'CTE_PENDENTE,CIOT_PENDENTE,MDFE_PENDENTE,PACOTE_NAO_ENVIADO' then
    raise exception 'FALHA 5: pendências do grupo % / %', v_trip -> 'release', v_result -> 'release';
  end if;
  set local role authenticated;
  v_result := public.smartflow_send_driver_package(v_freight3);
  reset role;
  select items into v_seq from public.freight_driver_packages where freight_id = v_freight3 and status = 'enviado';
  if jsonb_array_length(v_seq) <> 4 or position(v_freight4::text in v_seq::text) > 0
    or exists (select 1 from public.freight_driver_packages where freight_id = v_freight4) then
    raise exception 'FALHA 5: pacote do grupo misturou caminhões %', v_seq;
  end if;
  set local role authenticated;
  perform public.smartflow_register_package_delivery(v_freight3, 'whatsapp',
    'PDFs enviados no grupo do motorista Três');
  reset role;
  perform public.set_vehicle_status(v_vehicle3, 'rota-descarregar', 'Operador', 'Saiu.', 'EM_ROTA_ENTREGA');
  if (select release_mode from public.freight_smartflow where freight_id = v_freight3) <> 'regular' then
    raise exception 'FALHA 5: GRP3C33 não liberou';
  end if;
  perform pg_temp.sf_raises(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle4,
    'rota-descarregar', 'Operador', 'Saiu junto.', 'EM_ROTA_ENTREGA'), 'SMARTFLOW_RELEASE_BLOCKED',
    '5 GRP4D44 sai com a liberação do GRP3C33');
  if (select released_at from public.freight_smartflow where freight_id = v_freight4) is not null
    or (select freight_stage from public.vehicles where id = v_vehicle4) <> 'NOTA_APROVADA_AG_CTE' then
    raise exception 'FALHA 5: liberação de um caminhão valeu para o outro';
  end if;

  -- 6. Tiro longo: a sequência com a situação e os documentos de cada trecho (42, D79) --------------
  update public.tenants set settings = coalesce(settings, '{}'::jsonb)
    || jsonb_build_object('driverApp', jsonb_build_object('mode', 'long_trip_multi_freight'))
  where id = v_tenant;
  perform pg_temp.sf_login(v_owner);
  v_result := public.create_long_trip_freights(v_vehicle5, v_driver5, jsonb_build_array(
    jsonb_build_object('senderId', v_sender, 'recipientId', v_recipient, 'productId', v_product,
      'trailerId', v_trailer, 'freightPaymentType', 'CIF', 'freightValue', 3000, 'paymentTermDays', 30),
    jsonb_build_object('senderId', v_sender, 'recipientId', v_recipient2, 'productId', v_product,
      'trailerId', v_trailer, 'freightPaymentType', 'CIF', 'freightValue', 2500, 'paymentTermDays', 30),
    jsonb_build_object('senderId', v_sender, 'recipientId', v_recipient, 'productId', v_product,
      'trailerId', v_trailer, 'freightPaymentType', 'FOB', 'freightValue', 2700, 'paymentTermDays', 30)
  ));
  v_freight5 := (v_result -> 'createdFreightIds' ->> 0)::uuid;
  v_freight5b := (v_result -> 'createdFreightIds' ->> 1)::uuid;
  v_freight5c := (v_result -> 'createdFreightIds' ->> 2)::uuid;
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_fiscal(v_tenant, v_freight5, 'TIR1', v_emitter_cnpj, 505);
  select id into v_mdfe5 from public.freight_fiscal_documents where reference = 'MDFETIR1';

  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_seq := public.get_smartflow_trip_sequence(v_freight5);
  reset role;
  if (v_seq ->> 'total')::int <> 3 or v_seq ->> 'freightId' <> v_freight5::text
    or v_seq ->> 'cycleId' is distinct from (select trip_cycle_id::text from public.freights where id = v_freight5)
    or v_seq ->> 'cycleId' is null
    or v_seq -> 'segments' -> 0 ->> 'freightId' <> v_freight5::text
    or (v_seq -> 'segments' -> 0 ->> 'position')::int <> 1
    or not (v_seq -> 'segments' -> 0 ->> 'current')::boolean
    or v_seq -> 'segments' -> 0 ->> 'lifecycle' <> 'active'
    or v_seq -> 'segments' -> 0 ->> 'sender' <> 'Pedreira Remetente'
    or v_seq -> 'segments' -> 0 ->> 'senderPlace' <> 'Aracaju/SE'
    or v_seq -> 'segments' -> 0 ->> 'recipient' <> 'Destino Ltda'
    or v_seq -> 'segments' -> 0 ->> 'recipientPlace' <> 'Curitiba/PR'
    or v_seq -> 'segments' -> 0 ->> 'product' <> 'Calcario'
    or (v_seq -> 'segments' -> 0 ->> 'legacyFlow')::boolean
    or (select string_agg(d ->> 'docType', ',' order by n) from jsonb_array_elements(v_seq -> 'segments' -> 0 -> 'documents')
        with ordinality as x(d, n)) <> 'cte,ciot,mdfe'
    or v_seq -> 'segments' -> 0 -> 'documents' -> 2 ->> 'reference' <> 'MDFETIR1'
    or v_seq -> 'segments' -> 1 ->> 'freightId' <> v_freight5b::text
    or (v_seq -> 'segments' -> 1 ->> 'current')::boolean
    or v_seq -> 'segments' -> 1 ->> 'lifecycle' <> 'planned'
    or v_seq -> 'segments' -> 1 ->> 'stage' <> 'DISPONIVEL'
    or v_seq -> 'segments' -> 1 ->> 'recipient' <> 'Porto Sul'
    or v_seq -> 'segments' -> 1 ->> 'recipientPlace' <> 'Paranaguá/PR'
    or v_seq -> 'segments' -> 1 -> 'documents' <> '[]'::jsonb
    or v_seq -> 'segments' -> 2 ->> 'freightId' <> v_freight5c::text
    or (v_seq -> 'segments' -> 2 ->> 'position')::int <> 3 then
    raise exception 'FALHA 6: sequência do tiro longo %', v_seq;
  end if;
  set local role authenticated;
  v_seq := public.get_smartflow_trip_sequence(v_freight5b);
  v_result := public.get_smartflow_trip_sequence(v_freight3);
  reset role;
  if (v_seq -> 'segments' -> 0 ->> 'current')::boolean or not (v_seq -> 'segments' -> 1 ->> 'current')::boolean
    or v_seq ->> 'freightId' <> v_freight5b::text then
    raise exception 'FALHA 6: trecho atual pelo segundo frete %', v_seq;
  end if;
  if v_result <> jsonb_build_object('freightId', v_freight3, 'cycleId', null, 'total', 1, 'segments', '[]'::jsonb) then
    raise exception 'FALHA 6: frete sem tiro longo %', v_result;
  end if;
  perform pg_temp.sf_login(v_owner_b);
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip_sequence(%L)', v_freight5),
    'SMARTFLOW_PERMISSION_DENIED', '6 vizinho lê o tiro longo', 'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip_sequence(%L)', gen_random_uuid()),
    'SMARTFLOW_FREIGHT_NOT_FOUND', '6 frete que não existe', 'authenticated');
  -- O motorista do tiro longo está no SmartFlow; o do fluxo antigo, não.
  perform pg_temp.sf_login(v_driver5_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if not (v_result ->> 'enabled')::boolean or v_result ->> 'freightId' <> v_freight5::text
    or v_result ? 'legacyFlow' then
    raise exception 'FALHA 6: app do tiro longo %', v_result;
  end if;

  -- 7. Alertas por tentativa: três erros técnicos seguidos em 15 minutos (44, D81) ------------------
  perform pg_temp.sf_login(v_owner);
  v_freight6 := (public.link_vehicle_operation(v_vehicle6, v_driver6, null, null,
    v_sender, v_recipient, v_product, 3100, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 30000,
    now() - interval '30 hours', null, 'Tempo esgotado');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 30000,
    now() - interval '20 minutes', null, 'Tempo esgotado');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 30000,
    now() - interval '19 minutes', null, 'Tempo esgotado');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'sucesso', 1200,
    now() - interval '10 minutes');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'sucesso', 1500,
    now() - interval '9 minutes');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 30000,
    now() - interval '6 minutes', null, 'Tempo esgotado');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 30000,
    now() - interval '5 minutes', null, 'Tempo esgotado');
  if exists (select 1 from public.smartflow_alerts where tenant_id = v_tenant) then
    raise exception 'FALHA 7: alerta antes de três erros seguidos';
  end if;
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 8000,
    now() - interval '4 minutes', v_corr, 'Focus NF fora do ar (503)');
  select * into v_alert_row from public.smartflow_alerts where tenant_id = v_tenant and resolved_at is null;
  if not found or v_alert_row.code <> 'integracao_falhando' or v_alert_row.severity <> 'critico'
    or v_alert_row.provider <> 'focus_nfe' or v_alert_row.freight_id <> v_freight3
    or v_alert_row.dedupe_key <> 'integracao:focus_nfe' or v_alert_row.occurrences <> 1
    or v_alert_row.notified <> 2
    or v_alert_row.message <> 'Focus NF com 3 erros técnicos seguidos em 15 minutos. Último: Focus NF fora do ar (503)'
    or v_alert_row.details ->> 'correlacao' <> v_corr::text or (v_alert_row.details ->> 'http')::int <> 503 then
    raise exception 'FALHA 7: alerta da Focus %', to_jsonb(v_alert_row);
  end if;
  v_alert := v_alert_row.id;
  -- O aviso vai para o dono e o administrador, com o link da Gestão de Frota.
  if (select array_agg(user_id order by user_id) from public.notifications where source = 'smartflow' and source_id = v_alert)
      <> (select array_agg(u order by u) from unnest(array[v_owner, v_admin]) u)
    or exists (select 1 from public.notifications where source = 'smartflow' and source_id = v_alert
      and (title <> 'SmartFlow: falha nas integrações' or link_path <> '/gestao-frota'
        or body <> 'GRP3C33 · Focus NF com 3 erros técnicos seguidos em 15 minutos. Último: Focus NF fora do ar (503)'
        or push_status <> 'pending' or tenant_id <> v_tenant)) then
    raise exception 'FALHA 7: aviso do alerta';
  end if;
  -- Mais um erro renova o alerta sem avisar de novo.
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'emissao', 'erro_tecnico', 8000,
    now() - interval '3 minutes', null, 'Focus NF fora do ar (502)');
  select * into v_alert_row from public.smartflow_alerts where id = v_alert;
  if v_alert_row.occurrences <> 2 or v_alert_row.resolved_at is not null
    or v_alert_row.message not like '%Último: Focus NF fora do ar (502)'
    or (select count(*) from public.notifications where source = 'smartflow') - v_notif0 <> 2 then
    raise exception 'FALHA 7: alerta renovado %', to_jsonb(v_alert_row);
  end if;
  -- A ANTT conta separado e a resposta dela não fecha o alerta da Focus.
  perform pg_temp.sf_attempt(v_tenant, v_freight6, null, 'antt', 'declaracao', 'erro_tecnico', 5000,
    now() - interval '2 minutes', null, 'ANTT sem resposta');
  perform pg_temp.sf_attempt(v_tenant, v_freight6, null, 'antt', 'declaracao', 'sucesso', 700,
    now() - interval '110 seconds');
  if (select count(*) from public.smartflow_alerts where tenant_id = v_tenant) <> 1
    or (select resolved_at from public.smartflow_alerts where id = v_alert) is not null then
    raise exception 'FALHA 7: ANTT mexeu no alerta da Focus';
  end if;
  -- A Focus respondeu (mesmo com recusa de negócio): o alerta fecha sozinho.
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_negocio', 900,
    now() - interval '1 minute', null, 'Rejeição 611: MDF-e não encerrado para a placa');
  select * into v_alert_row from public.smartflow_alerts where id = v_alert;
  if v_alert_row.resolved_at is null or v_alert_row.resolution <> 'automatico' or v_alert_row.resolved_by <> 'FrotaK' then
    raise exception 'FALHA 7: alerta não fechou com a resposta %', to_jsonb(v_alert_row);
  end if;
  -- Caiu de novo: alerta novo, aviso novo.
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() - interval '50 seconds', null, 'Focus NF fora do ar (503)');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() - interval '40 seconds', null, 'Focus NF fora do ar (503)');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() - interval '30 seconds', null, 'Focus NF fora do ar (503)');
  select id into v_alert2 from public.smartflow_alerts where tenant_id = v_tenant and resolved_at is null;
  if v_alert2 is null or v_alert2 = v_alert
    or (select count(*) from public.notifications where source = 'smartflow') - v_notif0 <> 4 then
    raise exception 'FALHA 7: segunda queda sem alerta novo';
  end if;

  -- 8. Alertas por varredura: documento parado, encerramento parado e contingência -------------------
  -- Documentos que entraram em processamento e contingência há tempo (o relógio do teste é fixo).
  set local session_replication_role = replica;
  insert into public.freight_fiscal_documents (id, tenant_id, freight_id, doc_type, status, provider, environment,
    reference, created_at)
  values (v_cte6, v_tenant, v_freight6, 'cte', 'processando', 'focus_nfe', 'homologacao', 'CTEMON6',
      now() - interval '40 minutes'),
    (v_ciot6, v_tenant, v_freight6, 'ciot', 'contingencia', 'antt', 'homologacao', 'CIOTMON6',
      now() - interval '3 hours');
  insert into public.freight_document_events (tenant_id, freight_id, document_id, doc_type, event_type, actor_kind,
    actor_label, from_status, to_status, occurred_at)
  values (v_tenant, v_freight6, v_cte6, 'cte', 'cte.enviado', 'sistema', 'FrotaK', 'pendente', 'processando',
      now() - interval '40 minutes'),
    (v_tenant, v_freight6, v_ciot6, 'ciot', 'ciot.contingencia', 'sistema', 'FrotaK', 'processando', 'contingencia',
      now() - interval '3 hours');
  set local session_replication_role = origin;
  -- Encerramento do MDF-e com 11 tentativas ainda tenta; com 12 parou. CIOT parado também.
  update public.freight_fiscal_documents
  set metadata = metadata || '{"encerramento": {"situacao": "erro", "tentativas": 11}}'::jsonb
  where id = v_mdfe5;
  if public.smartflow_scan_alerts(v_tenant) <> 3 then
    raise exception 'FALHA 8: varredura com 11 tentativas';
  end if;
  update public.freight_fiscal_documents
  set metadata = metadata || '{"encerramento": {"situacao": "erro", "tentativas": 12}}'::jsonb
  where id = v_mdfe5;
  update public.freight_fiscal_documents
  set metadata = metadata || '{"encerramento": {"situacao": "erro", "parado": true}}'::jsonb
  where id = v_ciot3;
  if public.smartflow_scan_alerts(v_tenant) <> 5 then
    raise exception 'FALHA 8: varredura %', (select jsonb_agg(code) from public.smartflow_alerts
      where tenant_id = v_tenant and resolved_at is null);
  end if;
  select * into v_alert_row from public.smartflow_alerts where tenant_id = v_tenant and dedupe_key = 'documento:' || v_cte6;
  if v_alert_row.code <> 'documento_parado' or v_alert_row.severity <> 'critico' or v_alert_row.notified <> 2
    or v_alert_row.message not like 'CT-e CTEMON6 em processamento desde %, sem resposta da SEFAZ.' then
    raise exception 'FALHA 8: documento parado %', to_jsonb(v_alert_row);
  end if;
  select * into v_alert_row from public.smartflow_alerts where tenant_id = v_tenant and dedupe_key = 'contingencia:' || v_ciot6;
  if v_alert_row.code <> 'ciot_contingencia' or v_alert_row.severity <> 'aviso' or v_alert_row.provider <> 'antt'
    or v_alert_row.message not like 'CIOT CIOTMON6 em contingência desde %: confira se a ANTT voltou.'
    or (select title from public.notifications where source_id = v_alert_row.id limit 1) <> 'SmartFlow: atenção' then
    raise exception 'FALHA 8: contingência %', to_jsonb(v_alert_row);
  end if;
  if (select message from public.smartflow_alerts where dedupe_key = 'encerramento:' || v_mdfe5 and resolved_at is null)
      <> 'O encerramento do MDF-e MDFETIR1 parou depois de 12 tentativas. Encerre pela tela do frete.'
    or (select message from public.smartflow_alerts where dedupe_key = 'encerramento:' || v_ciot3 and resolved_at is null)
      <> 'O encerramento do CIOT CIOTGRP3 parou depois de 12 tentativas. Encerre pela tela do frete.' then
    raise exception 'FALHA 8: encerramento parado';
  end if;
  -- Varrer de novo renova sem avisar de novo.
  perform public.smartflow_scan_alerts(v_tenant);
  if (select occurrences from public.smartflow_alerts where dedupe_key = 'documento:' || v_cte6) <> 3
    or (select count(*) from public.notifications where source = 'smartflow') - v_notif0 <> 12 then
    raise exception 'FALHA 8: varredura repetida avisou de novo (% avisos)',
      (select count(*) from public.notifications where source = 'smartflow') - v_notif0;
  end if;
  -- Resolvidos na origem, fecham sozinhos.
  update public.freight_fiscal_documents set status = 'rejeitado', last_error_code = '999',
    last_error_kind = 'negocio', last_error_message = 'Rejeição de teste' where id = v_cte6;
  update public.freight_fiscal_documents set status = 'rejeitado' where id = v_ciot6;
  update public.freight_fiscal_documents set status = 'encerrado', closed_at = now() where id = v_mdfe5;
  if public.smartflow_scan_alerts(v_tenant) <> 2 then
    raise exception 'FALHA 8: alertas não fecharam com a origem resolvida';
  end if;
  -- O agendador do TMS chama sem o cliente: varre todos os clientes ligados do banco.
  if public.smartflow_scan_alerts() < 2 then
    raise exception 'FALHA 8: varredura de todos os clientes';
  end if;
  if exists (select 1 from public.smartflow_alerts where tenant_id = v_tenant
      and dedupe_key in ('documento:' || v_cte6, 'contingencia:' || v_ciot6, 'encerramento:' || v_mdfe5)
      and (resolved_at is null or resolution <> 'automatico')) then
    raise exception 'FALHA 8: fechamento automático';
  end if;
  if public.smartflow_scan_alerts(v_tenant_b) <> 0
    or exists (select 1 from public.smartflow_alerts where tenant_id = v_tenant_b) then
    raise exception 'FALHA 8: varredura do vizinho';
  end if;

  -- 9. Monitoramento: sucesso, falha e latência por fornecedor e operação, sem segredo ---------------
  v_result := public.smartflow_admin_monitor(v_tenant, 24);
  v_text := v_result::text;
  if (v_result ->> 'hours')::int <> 24 or not (v_result ->> 'moduleEnabled')::boolean
    or jsonb_array_length(v_result -> 'providers') <> 2
    or v_result -> 'providers' -> 0 ->> 'provider' <> 'antt'
    or (v_result -> 'providers' -> 0 ->> 'total')::int <> 2
    or (v_result -> 'providers' -> 0 ->> 'success')::int <> 1
    or (v_result -> 'providers' -> 0 ->> 'technical')::int <> 1
    or (v_result -> 'providers' -> 0 ->> 'max')::int <> 5000
    or v_result -> 'providers' -> 1 ->> 'provider' <> 'focus_nfe'
    or (v_result -> 'providers' -> 1 ->> 'total')::int <> 12
    or (v_result -> 'providers' -> 1 ->> 'success')::int <> 2
    or (v_result -> 'providers' -> 1 ->> 'business')::int <> 1
    or (v_result -> 'providers' -> 1 ->> 'technical')::int <> 9
    or (v_result -> 'providers' -> 1 ->> 'pending')::int <> 0
    or (v_result -> 'providers' -> 1 ->> 'max')::int <> 30000
    or jsonb_array_length(v_result -> 'operations') <> 3
    or v_result -> 'operations' -> 2 ->> 'operation' <> 'emissao'
    or (v_result -> 'operations' -> 2 ->> 'total')::int <> 8
    or (v_result -> 'operations' -> 2 ->> 'p50')::int <> 19000
    or (v_result -> 'operations' -> 2 ->> 'p95')::int <> 30000
    or v_result -> 'operations' -> 1 ->> 'operation' <> 'consulta'
    or (v_result -> 'operations' -> 1 ->> 'total')::int <> 4
    or v_result -> 'operations' -> 1 ->> 'docType' <> 'cte' or v_result -> 'operations' -> 0 ->> 'docType' is not null
    or jsonb_array_length(v_result -> 'failures') <> 11
    or v_result -> 'failures' -> 0 ->> 'errorMessage' <> 'Focus NF fora do ar (503)'
    or v_result -> 'failures' -> 0 ->> 'plate' <> 'GRP3C33'
    or v_result -> 'failures' -> 0 ->> 'reference' <> 'CTEGRP3'
    or v_result -> 'failures' -> 0 ->> 'docType' <> 'cte'
    or (v_result -> 'failures' -> 0 ->> 'httpStatus')::int <> 503
    or jsonb_array_length(v_result -> 'alerts') <> 6
    or v_result -> 'alerts' -> 0 ->> 'resolvedAt' is not null
    or v_result -> 'alerts' -> 1 ->> 'resolvedAt' is not null
    or v_result -> 'alerts' -> 2 ->> 'resolvedAt' is null then
    raise exception 'FALHA 9: monitoramento %', v_result;
  end if;
  if position('SEGREDO-NAO-SAI' in v_text) > 0 or position('RESPOSTA-NAO-SAI' in v_text) > 0
    or position('aG9tb2xvZ2FjYW8' in v_text) > 0 then
    raise exception 'FALHA 9: corpo ou segredo no monitoramento';
  end if;
  v_result := public.smartflow_admin_monitor(v_tenant, 168);
  if (v_result -> 'providers' -> 1 ->> 'total')::int <> 13 or (v_result -> 'providers' -> 1 ->> 'technical')::int <> 10 then
    raise exception 'FALHA 9: janela de 7 dias %', v_result -> 'providers';
  end if;
  if (public.smartflow_admin_monitor(v_tenant, 0) ->> 'hours')::int <> 1
    or (public.smartflow_admin_monitor(v_tenant, 100000) ->> 'hours')::int <> 744 then
    raise exception 'FALHA 9: janela fora dos limites';
  end if;
  v_result := public.smartflow_admin_monitor(v_tenant_b, 24);
  if v_result -> 'providers' <> '[]'::jsonb or v_result -> 'alerts' <> '[]'::jsonb
    or v_result -> 'failures' <> '[]'::jsonb or (v_result ->> 'moduleEnabled')::boolean then
    raise exception 'FALHA 9: vizinho vê o monitoramento %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_monitor(%L, 24)', gen_random_uuid()),
    'SMARTFLOW_TENANT_NOT_FOUND', '9 cliente que não existe');

  -- 10. Busca do suporte: correlação, chave, código, referência ou placa -----------------------------
  v_result := public.smartflow_admin_trace(v_tenant, v_corr::text);
  if jsonb_array_length(v_result -> 'freights') <> 1 or v_result -> 'freights' -> 0 ->> 'freightId' <> v_freight3::text
    or v_result -> 'freights' -> 0 ->> 'plate' <> 'GRP3C33'
    or not exists (select 1 from jsonb_array_elements(v_result -> 'attempts') a where a ->> 'correlationId' = v_corr::text)
    or position('SEGREDO-NAO-SAI' in v_result::text) > 0 or position('RESPOSTA-NAO-SAI' in v_result::text) > 0 then
    raise exception 'FALHA 10: busca pela correlação %', v_result;
  end if;
  select access_key into v_text from public.freight_fiscal_documents where id = v_cte3;
  v_result := public.smartflow_admin_trace(v_tenant, substr(v_text, 1, 22) || ' ' || substr(v_text, 23));
  if jsonb_array_length(v_result -> 'freights') <> 1 or v_result -> 'freights' -> 0 ->> 'freightId' <> v_freight3::text then
    raise exception 'FALHA 10: busca pela chave %', v_result -> 'freights';
  end if;
  if public.smartflow_admin_trace(v_tenant, '260000000503') -> 'freights' -> 0 ->> 'freightId' <> v_freight3::text
    or public.smartflow_admin_trace(v_tenant, 'ctegrp3') -> 'freights' -> 0 ->> 'freightId' <> v_freight3::text
    or public.smartflow_admin_trace(v_tenant, 'grp-3c33') -> 'freights' -> 0 ->> 'freightId' <> v_freight3::text then
    raise exception 'FALHA 10: busca por CIOT, referência ou placa';
  end if;
  v_result := public.smartflow_admin_trace(v_tenant, 'MON6F66');
  if jsonb_array_length(v_result -> 'attempts') <> 2
    or (select string_agg(d ->> 'reference', ',' order by d ->> 'reference')
        from jsonb_array_elements(v_result -> 'freights' -> 0 -> 'documents') d) <> 'CIOTMON6,CTEMON6' then
    raise exception 'FALHA 10: busca pela placa com tentativas %', v_result;
  end if;
  -- Mesma placa no vizinho: cada um vê o seu.
  v_result := public.smartflow_admin_trace(v_tenant, 'OPS1A11');
  if jsonb_array_length(v_result -> 'freights') <> 1 or v_result -> 'freights' -> 0 ->> 'freightId' <> v_freight1::text then
    raise exception 'FALHA 10: placa repetida no vizinho %', v_result;
  end if;
  v_result := public.smartflow_admin_trace(v_tenant_b, v_corr::text);
  if v_result -> 'freights' <> '[]'::jsonb or v_result -> 'attempts' <> '[]'::jsonb then
    raise exception 'FALHA 10: vizinho achou a correlação %', v_result;
  end if;
  v_result := public.smartflow_admin_trace(v_tenant, 'nada-por-aqui');
  if v_result -> 'freights' <> '[]'::jsonb or v_result -> 'attempts' <> '[]'::jsonb then
    raise exception 'FALHA 10: busca sem resultado %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_trace(%L, %L)', v_tenant, ' ab '),
    'SMARTFLOW_TRACE_QUERY_INVALID', '10 busca curta');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_trace(%L, %L)', v_tenant, repeat('x', 121)),
    'SMARTFLOW_TRACE_QUERY_INVALID', '10 busca longa');

  -- 11. Encerrar alerta à mão -------------------------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_admin_resolve_alert(%L, %L, %L)', v_tenant_b, v_alert2,
    'Suporte'), 'SMARTFLOW_ALERT_NOT_FOUND', '11 vizinho encerra o alerta');
  v_result := public.smartflow_admin_resolve_alert(v_tenant, v_alert2, '  Suporte FrotaK  ');
  select * into v_alert_row from public.smartflow_alerts where id = v_alert2;
  if v_alert_row.resolution <> 'manual' or v_alert_row.resolved_by <> 'Suporte FrotaK' or v_alert_row.resolved_at is null then
    raise exception 'FALHA 11: encerrar à mão %', to_jsonb(v_alert_row);
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_resolve_alert(%L, %L, %L)', v_tenant, v_alert2,
    'Suporte'), 'SMARTFLOW_ALERT_NOT_FOUND', '11 encerrar duas vezes');
  -- Depois do encerramento à mão, os erros de antes não contam: só três novos reabrem.
  select count(*) into v_count from public.notifications where source = 'smartflow';
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() + interval '1 second', null, 'Focus NF fora do ar (503)');
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() + interval '2 seconds', null, 'Focus NF fora do ar (503)');
  if exists (select 1 from public.smartflow_alerts where tenant_id = v_tenant and dedupe_key = 'integracao:focus_nfe'
      and resolved_at is null) then
    raise exception 'FALHA 11: reabriu com erros de antes do encerramento à mão';
  end if;
  perform pg_temp.sf_attempt(v_tenant, v_freight3, v_cte3, 'focus_nfe', 'consulta', 'erro_tecnico', 8000,
    now() + interval '3 seconds', null, 'Focus NF fora do ar (503)');
  select * into v_alert_row from public.smartflow_alerts
  where tenant_id = v_tenant and dedupe_key = 'integracao:focus_nfe' and resolved_at is null;
  if not found or v_alert_row.id = v_alert2
    or (select count(*) from public.notifications where source = 'smartflow') <> v_count + 2 then
    raise exception 'FALHA 11: três erros novos não reabriram o alerta';
  end if;
  perform public.smartflow_admin_resolve_alert(v_tenant, v_alert_row.id, 'Suporte FrotaK');
  -- Documento parado encerrado à mão: a varredura não reabre o mesmo trecho do problema. O CT-e do
  -- teste 8 volta a ficar parado desde o envio de 40 minutos atrás.
  set local session_replication_role = replica;
  update public.freight_fiscal_documents set status = 'processando', last_error_code = null,
    last_error_kind = null, last_error_message = null
  where id = v_cte6;
  set local session_replication_role = origin;
  perform public.smartflow_scan_alerts(v_tenant);
  select * into v_alert_row from public.smartflow_alerts
  where tenant_id = v_tenant and dedupe_key = 'documento:' || v_cte6 and resolved_at is null;
  if not found then
    raise exception 'FALHA 11: documento parado de novo sem alerta';
  end if;
  perform public.smartflow_admin_resolve_alert(v_tenant, v_alert_row.id, 'Suporte FrotaK');
  perform public.smartflow_scan_alerts(v_tenant);
  if (select count(*) from public.smartflow_alerts where tenant_id = v_tenant and dedupe_key = 'documento:' || v_cte6)
      <> 2
    or exists (select 1 from public.smartflow_alerts where tenant_id = v_tenant
      and dedupe_key = 'documento:' || v_cte6 and resolved_at is null) then
    raise exception 'FALHA 11: a varredura reabriu o documento encerrado à mão';
  end if;
  -- Enviado de novo depois do encerramento e parado outra vez: aí sim, alerta novo.
  update public.smartflow_alerts set resolved_at = now() - interval '1 hour'
  where tenant_id = v_tenant and dedupe_key = 'documento:' || v_cte6 and resolution = 'manual';
  set local session_replication_role = replica;
  insert into public.freight_document_events (tenant_id, freight_id, document_id, doc_type, event_type, actor_kind,
    actor_label, from_status, to_status, occurred_at)
  values (v_tenant, v_freight6, v_cte6, 'cte', 'cte.enviado', 'sistema', 'FrotaK', 'pendente', 'processando',
    now() - interval '35 minutes');
  set local session_replication_role = origin;
  perform public.smartflow_scan_alerts(v_tenant);
  if (select count(*) from public.smartflow_alerts where tenant_id = v_tenant and dedupe_key = 'documento:' || v_cte6
      and resolved_at is null) <> 1 then
    raise exception 'FALHA 11: documento que parou de novo sem alerta novo';
  end if;
  update public.freight_fiscal_documents set status = 'rejeitado', last_error_code = '999',
    last_error_kind = 'negocio', last_error_message = 'Rejeição de teste' where id = v_cte6;
  perform public.smartflow_scan_alerts(v_tenant);

  -- 12. Desligar não apaga nada; religar marca só o que ficou sem documento --------------------------
  select count(*) into v_docs from public.freight_fiscal_documents where tenant_id = v_tenant;
  select count(*) into v_count from public.smartflow_alerts where tenant_id = v_tenant;
  perform pg_temp.sf_login(v_owner);
  v_freight7 := (public.link_vehicle_operation(v_vehicle7, v_driver7, null, null,
    v_sender, v_recipient, v_product, 3300, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform pg_temp.sf_login(null);
  -- Quem fica sabendo na timeline: os fretes ativos que o SmartFlow acompanhava (não os do fluxo antigo).
  select count(*) into v_notified
  from public.freight_smartflow s join public.freights f on f.id = s.freight_id
  where s.tenant_id = v_tenant and f.lifecycle_status = 'active' and not s.legacy_flow;
  v_result := public.smartflow_admin_deactivate(v_tenant, 'Equipe QA', v_platform);
  if v_notified < 2 or (v_result ->> 'freightsNotified')::int <> v_notified
    or (select count(*) from public.freight_document_events
        where tenant_id = v_tenant and event_type = 'smartflow.desligado') <> v_notified
    or exists (select 1 from public.freight_document_events
               where freight_id = v_freight1 and event_type = 'smartflow.desligado')
    or exists (select 1 from public.freight_document_events
               where event_type = 'smartflow.desligado' and tenant_id = v_tenant
                 and (actor_kind <> 'sistema' or actor_label <> 'Equipe QA'
                   or details ->> 'desligado_por' <> 'Equipe QA'
                   or message <> 'SmartFlow desligado: os documentos continuam no frete e a viagem deixa de depender deles.'))
    or coalesce(current_setting('smartflow.actor_kind', true), '') <> '' then
    raise exception 'FALHA 12: timeline do desligar % (esperava %)', v_result, v_notified;
  end if;
  if not (v_result ->> 'deactivated')::boolean or (v_result ->> 'moduleEnabled')::boolean
    or private.smartflow_enabled(v_tenant) or (v_result ->> 'legacyFreights')::int <> 2
    or (select string_agg(p ->> 'plate', ',' order by n) from jsonb_array_elements(v_result -> 'pendingLegacy')
        with ordinality as x(p, n)) <> 'GRP4D44,NOV7G77' then
    raise exception 'FALHA 12: desligar %', v_result;
  end if;
  if (select count(*) from public.freight_fiscal_documents where tenant_id = v_tenant) <> v_docs
    or (select count(*) from public.smartflow_alerts where tenant_id = v_tenant) <> v_count
    or not (select legacy_flow from public.freight_smartflow where freight_id = v_freight1) then
    raise exception 'FALHA 12: desligar apagou algo';
  end if;
  -- Desligar de novo não avisa ninguém outra vez.
  v_result := public.smartflow_admin_deactivate(v_tenant, 'Equipe QA', v_platform);
  if (v_result ->> 'deactivated')::boolean or (v_result ->> 'freightsNotified')::int <> 0
    or (select count(*) from public.freight_document_events
        where tenant_id = v_tenant and event_type = 'smartflow.desligado') <> v_notified then
    raise exception 'FALHA 12: segundo desligar %', v_result;
  end if;
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if v_result <> '{"enabled": false}'::jsonb then
    raise exception 'FALHA 12: app com o SmartFlow desligado %', v_result;
  end if;
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip_sequence(%L)', v_freight5),
    'MODULE_DISABLED', '12 sequência desligada', 'authenticated');
  perform pg_temp.sf_login(null);
  v_result := public.smartflow_admin_activate(v_tenant, 'Equipe QA', v_platform);
  if not (v_result ->> 'activated')::boolean or (v_result ->> 'legacyMarked')::int <> 2
    or (v_result ->> 'legacyFreights')::int <> 4 then
    raise exception 'FALHA 12: religar %', v_result;
  end if;
  if not (select legacy_flow from public.freight_smartflow where freight_id = v_freight4)
    or not (select legacy_flow from public.freight_smartflow where freight_id = v_freight7)
    or coalesce((select legacy_flow from public.freight_smartflow where freight_id = v_freight3), false)
    or coalesce((select legacy_flow from public.freight_smartflow where freight_id = v_freight5), false)
    or coalesce((select legacy_flow from public.freight_smartflow where freight_id = v_freight5b), false)
    or (select count(*) from public.freight_document_events
        where tenant_id = v_tenant and event_type = 'smartflow.fluxo_antigo') <> 4 then
    raise exception 'FALHA 12: marca do fluxo antigo ao religar';
  end if;
  perform pg_temp.sf_raises(format($q$insert into public.freight_fiscal_documents (tenant_id, freight_id,
    doc_type, status, provider, environment, reference) values (%L, %L, 'cte', 'pendente', 'focus_nfe',
    'homologacao', 'CTENOVO4')$q$, v_tenant, v_freight4), 'SMARTFLOW_LEGACY_FLOW', '12 CT-e no frete marcado ao religar');
  if private.smartflow_enabled(v_tenant_b)
    or exists (select 1 from public.freight_smartflow where tenant_id = v_tenant_b and legacy_flow) then
    raise exception 'FALHA 12: vizinho mexido';
  end if;

  -- 13. As funções internas não ficam expostas --------------------------------------------------------
  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname in ('smartflow_gates_freight', 'smartflow_block_legacy_documents', 'smartflow_segment_documents',
      'smartflow_raise_alert', 'smartflow_resolve_alert', 'smartflow_attempt_alerts', 'smartflow_scan_alerts',
      'smartflow_attempt_json', 'smartflow_alert_json', 'smartflow_activation_report', 'smartflow_alert_acknowledged')
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'));
  if v_count <> 0 then
    raise exception 'FALHA 13: % função interna exposta', v_count;
  end if;
  if not has_function_privilege('authenticated', 'public.get_smartflow_trip_sequence(uuid)', 'execute')
    or has_function_privilege('anon', 'public.get_smartflow_trip_sequence(uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.smartflow_admin_activate(uuid, text, uuid)', 'execute')
    or not has_function_privilege('service_role', 'public.smartflow_admin_activate(uuid, text, uuid)', 'execute')
    or not has_function_privilege('service_role', 'public.smartflow_scan_alerts(uuid)', 'execute')
    or has_table_privilege('authenticated', 'public.smartflow_alerts', 'select') then
    raise exception 'FALHA 13: permissões das funções novas';
  end if;
end;
$$;

rollback;
