-- SmartFlow documental, Onda 6 (202612310001): MDF-e pela Focus NF. Emissao com trava por frete,
-- so depois da NF-e, do CT-e e do CIOT, com a mesma referencia nas novas tentativas (32, 33),
-- resultado aplicado sem voltar atras (33), avisos repetidos uma vez so (33), arquivos guardados
-- com hash (34), placa com MDF-e aberto (611), cancelamento em 24 horas (35), encerramento depois da
-- viagem com municipio do IBGE (36) e os gatilhos da viagem. Roda numa transacao e desfaz tudo.
begin;

-- Onda 7 (D76): a ida para a Descarga passa pela regra de liberação. Este teste cuida do fim da
-- viagem, não da liberação (coberta em smartflow_release.sql): a viagem sai por exceção, que é o
-- caminho oficial com pendência, cobrindo as pendências do momento.
create function pg_temp.sf_release(p_freight uuid) returns void
language sql as $$
  update public.freight_smartflow
  set release_override = jsonb_build_object(
    'at', now(),
    'by', null,
    'byLabel', 'Teste SQL',
    'reason', 'Liberação fora do escopo deste teste',
    'codes', coalesce((
      select jsonb_agg(b ->> 'code') from jsonb_array_elements(private.smartflow_release_blockers(p_freight)) b
    ), '[]'::jsonb),
    'expiresAt', now() + interval '1 hour'
  )
  where freight_id = p_freight;
$$;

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

create function pg_temp.sf_upload(p_tenant uuid, p_freight uuid, p_name text, p_mime text)
returns jsonb
language plpgsql as $$
declare
  v_path text := p_tenant || '/' || p_freight || '/nota_fiscal/' || replace(gen_random_uuid()::text, '-', '')
    || '-' || p_name;
begin
  insert into storage.objects (bucket_id, name, metadata)
  values ('freight-documents', v_path, jsonb_build_object('mimetype', p_mime, 'size', 2048));
  return jsonb_build_object('path', v_path, 'name', p_name, 'mime', p_mime, 'size', 2048);
end;
$$;

create function pg_temp.sf_envelope(p_data text) returns jsonb
language sql as $$
  select jsonb_build_object('v', 1, 'alg', 'A256GCM', 'kid', '0123456789abcdef',
    'iv', 'AAAAAAAAAAAAAAAA', 'tag', 'AAAAAAAAAAAAAAAAAAAAAA', 'data', p_data)
$$;

-- Payload minimo que o mapeador do TMS monta (o banco so confere a forma).
create function pg_temp.sf_payload(p_cnpj text, p_plate text, p_uf_fim text, p_emitente text default '1') returns jsonb
language sql as $$
  select jsonb_build_object('emitente', p_emitente, 'cnpj_emitente', p_cnpj, 'uf_inicio', 'SE', 'uf_fim', p_uf_fim,
    'municipios_carregamento', jsonb_build_array(jsonb_build_object('codigo', '2800308', 'nome', 'Aracaju')),
    'municipios_descarregamento', jsonb_build_array(jsonb_build_object('codigo', '4106902', 'nome', 'Curitiba')),
    'valor_total_carga', '18000.00',
    'modal_rodoviario', jsonb_build_object('placa_veiculo', p_plate, 'registro_nacional_transporte', '12345678'))
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_membership uuid;
  v_member record;
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_vehicle uuid := gen_random_uuid();
  v_vehicle2 uuid := gen_random_uuid();
  v_driver uuid := gen_random_uuid();
  v_driver2 uuid := gen_random_uuid();
  v_freight uuid;
  v_freight2 uuid;
  v_emitter_cnpj constant text := '11222333000181';
  v_sender_cnpj constant text := '44555666000181';
  v_recipient_cnpj constant text := '32165498000139';
  v_nfe_key text;
  v_mdfe_key text;
  v_file jsonb;
  v_result jsonb;
  v_payload jsonb;
  v_nfe uuid;
  v_mdfe uuid;
  v_mdfe2 uuid;
  v_ref text;
  v_row record;
  v_count integer;
  v_corr uuid := gen_random_uuid();
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  -- Cliente de teste ------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-mdfe-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_manager, v_viewer]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono MDF-e', 'SmartFlow MDF-e Ltda', null, v_emitter_cnpj, 'sf-mdfe-sql',
    'SmartFlow MDF-e', 'sf-mdfe-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  for v_member in
    select * from (values (v_operator, 'DISPATCHER'), (v_manager, 'MANAGER'), (v_viewer, 'VIEWER'))
      as m(user_id, role_code)
  loop
    insert into public.workspace_memberships (workspace_id, user_id, status, is_owner, joined_at)
    values (v_workspace, v_member.user_id, 'active', false, now())
    returning id into v_membership;
    insert into public.membership_roles (membership_id, role_id, workspace_id)
    select v_membership, wr.id, v_workspace from public.workspace_roles wr
    where wr.workspace_id = v_workspace and wr.code = v_member.role_code;
  end loop;
  update public.profiles set full_name = 'Operadora MDF-e' where id = v_operator;
  update public.profiles set full_name = 'Gestor MDF-e' where id = v_manager;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', v_sender_cnpj, 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', v_recipient_cnpj, 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership)
    values (v_driver, v_tenant, 'Motorista Um', 'propria'), (v_driver2, v_tenant, 'Motorista Dois', 'propria');
  insert into public.vehicles (id, tenant_id, plate, type, ownership)
    values (v_vehicle, v_tenant, 'MDF1A23', 'CAVALO TRATOR', 'propria'),
           (v_vehicle2, v_tenant, 'MDF2B34', 'CAVALO TRATOR', 'propria');
  insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
    state_registration, tax_regime, rntrc, address_street, address_number, address_district,
    postal_code, ibge_city_code)
  values (v_workspace, v_tenant, v_emitter_cnpj, 'SmartFlow MDF-e Ltda', '271234567', '3', '12345678',
    'Rua do Porto', '200', 'Industrial', '49000000', '2800308');

  perform pg_temp.sf_login(v_owner);
  v_freight := (public.link_vehicle_operation(v_vehicle, v_driver, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_freight2 := (public.link_vehicle_operation(v_vehicle2, v_driver2, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle2, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  v_nfe_key := pg_temp.sf_key(v_sender_cnpj, 1001);
  v_payload := pg_temp.sf_payload(v_emitter_cnpj, 'MDF1A23', 'PR');

  -- 1. Acesso: so a service_role escreve; modulo desligado recusa ----------------------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), '42501', '1 usuario chama a emissao', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_apply(%L, %L, %L)', gen_random_uuid(),
    '{"status": "autorizado"}', 'aviso'), '42501', '1 usuario aplica resultado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', gen_random_uuid(),
    v_operator, '{}'), '42501', '1 usuario encerra direto', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_due(%s)', 5), '42501', '1 usuario le a fila', 'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_mdfe(%L)', v_freight),
    'MODULE_DISABLED', '1 modulo desligado: leitura', 'authenticated');
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'MODULE_DISABLED', '1 modulo desligado: emissao', 'service_role');

  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  -- 2. Ordem dos documentos: NF-e, CT-e e CIOT antes do MDF-e (30) --------------------------------
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_NFE_PENDING', '2 NF-e pendente');
  v_result := public.get_smartflow_mdfe(v_freight);
  if (v_result ->> 'nfeReady')::boolean or (v_result ->> 'cteReady')::boolean or (v_result ->> 'ciotReady')::boolean
    or not (v_result ->> 'required')::boolean or (v_result ->> 'canClose')::boolean then
    raise exception 'FALHA 2: leitura antes dos documentos %', v_result;
  end if;

  perform pg_temp.sf_login(v_operator);
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'nota-1001.xml', 'application/xml');
  set local role authenticated;
  v_nfe := (public.smartflow_link_nfe(v_freight, v_file, pg_temp.sf_xml(v_nfe_key, v_sender_cnpj, v_recipient_cnpj)) ->> 'documentId')::uuid;
  perform public.smartflow_review_nfe(v_nfe, 'aprovar', null, true);
  reset role;

  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_CTE_PENDING', '2 CT-e pendente');
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment,
    reference, access_key, authorized_at, sent_payload)
  values (v_tenant, v_freight, 'cte', 'autorizado', 'focus_nfe', 'homologacao', 'CTEMDFETESTE1',
    pg_temp.sf_key(v_emitter_cnpj, 77, '57'), now(), '{"valor_total": "3500.00"}');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_CIOT_PENDING', '2 CIOT pendente');
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference,
    ciot_code, authorized_at, metadata)
  values (v_tenant, v_freight, 'ciot', 'gerado', 'ipef', 'CIOTMDFETESTE1', '123456789012', now(),
    jsonb_build_object('origem', 'manual', 'responsavel', '32165498000139'));
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_FOCUS_NOT_READY', '2 Focus sem token');
  v_result := public.get_smartflow_mdfe(v_freight);
  if not (v_result ->> 'nfeReady')::boolean or not (v_result ->> 'cteReady')::boolean
    or not (v_result ->> 'ciotReady')::boolean or v_result ->> 'currentId' is not null then
    raise exception 'FALHA 2: leitura com os documentos %', v_result;
  end if;

  -- O contexto do rascunho traz o que o MDF-e reaproveita (30).
  v_result := public.get_smartflow_document_context(v_freight);
  if (select count(*) from jsonb_array_elements(v_result -> 'documents') e
      where e ->> 'docType' = 'ciot' and e ->> 'ciotResponsible' = '32165498000139') <> 1
    or (select count(*) from jsonb_array_elements(v_result -> 'documents') e
      where e ->> 'docType' = 'cte' and (e ->> 'value')::numeric = 3500) <> 1
    or v_result -> 'mdfeHistory' -> 'last' <> 'null'::jsonb
    or v_result -> 'mdfeHistory' -> 'lastPayment' <> 'null'::jsonb
    or v_result -> 'mdfeHistory' -> 'open' <> '[]'::jsonb then
    raise exception 'FALHA 2: contexto do MDF-e %', v_result -> 'mdfeHistory';
  end if;

  perform pg_temp.sf_login(null);
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_homologacao', pg_temp.sf_envelope('aG9tb2xvZ2FjYW8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'Token aceito')),
    'status', 'active'), 'qa@frotak.test');
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'producao', v_corr), 'SMARTFLOW_MDFE_FOCUS_NOT_READY', '2 ambiente diferente do ativo');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload || '{"emitente": "3"}', '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_PAYLOAD_INVALID', '2 emitente invalido');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload - 'modal_rodoviario', '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_PAYLOAD_INVALID', '2 sem rodoviario');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'XYZ', 'homologacao', v_corr), 'SMARTFLOW_MDFE_PAYLOAD_INVALID', '2 impressao invalida');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, null, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_ACCESS_DENIED', '2 sem usuario');
  if exists (select 1 from public.freight_fiscal_documents where freight_id = v_freight and doc_type = 'mdfe') then
    raise exception 'FALHA 2: recusa criou MDF-e';
  end if;

  -- 3. Emissao (32) ------------------------------------------------------------------------------
  v_result := public.smartflow_mdfe_begin(v_freight, v_operator, v_payload,
    '{"carga.tipo": {"origem": "manual"}}', 'abcdef12', 'homologacao', v_corr);
  v_mdfe := (v_result ->> 'documentId')::uuid;
  v_ref := v_result ->> 'reference';
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'processando' or v_row.provider <> 'focus_nfe' or v_row.environment <> 'homologacao'
    or v_ref <> 'MDFE' || replace(v_mdfe::text, '-', '') or v_row.reference <> v_ref
    or v_row.sent_payload <> v_payload or v_row.metadata ->> 'impressao' <> 'abcdef12'
    or v_row.metadata -> 'origens' -> 'carga.tipo' ->> 'origem' <> 'manual' or v_row.created_by <> v_operator
    or v_row.issuer_cnpj <> v_emitter_cnpj or (v_result ->> 'reused')::boolean then
    raise exception 'FALHA 3: MDF-e aberto %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.processando';
  if v_row.actor_kind <> 'usuario' or v_row.actor_user_id <> v_operator or v_row.actor_label <> 'Operadora MDF-e'
    or v_row.integration <> 'focus_nfe' or v_row.correlation_id <> v_corr then
    raise exception 'FALHA 3: autor do envio %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'MDFE_PROCESSANDO' then
    raise exception 'FALHA 3: microstatus processando';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_IN_PROGRESS', '3 segundo clique');
  perform pg_temp.sf_raises(format('insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference) values (%L, %L, %L, %L, %L, %L)',
    v_tenant, v_freight, 'mdfe', 'pendente', 'focus_nfe', 'MDFEDUPLICADO'), '23505', '3 segundo MDF-e aberto');

  perform public.smartflow_mdfe_attempt(v_mdfe, v_operator, jsonb_build_object(
    'operation', 'emissao', 'correlationId', v_corr, 'method', 'POST', 'endpoint', '/v2/mdfe?ref=' || v_ref,
    'request', v_payload, 'status', 202, 'response', '{"status": "processando_autorizacao"}',
    'outcome', 'pendente', 'latencyMs', 210));
  if (select count(*) from public.freight_fiscal_attempts where document_id = v_mdfe and outcome = 'pendente'
      and response_status = 202 and created_by = v_operator and provider = 'focus_nfe') <> 1 then
    raise exception 'FALHA 3: tentativa da emissao';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_attempt(%L, %L, %L)', (select id from public.freight_fiscal_documents where reference = 'CTEMDFETESTE1'),
    v_operator, '{}'), 'SMARTFLOW_DOCUMENT_NOT_FOUND', '3 tentativa em CT-e');

  v_result := public.smartflow_mdfe_apply(v_mdfe, '{"status": "processando"}', 'emissao', v_operator, v_corr);
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.sync_due_at <> now() + interval '15 seconds' or v_row.sync_attempts <> 0 then
    raise exception 'FALHA 3: agenda depois do envio %', to_jsonb(v_row);
  end if;

  -- 4. Rejeicao com codigo e mensagem; novo envio na mesma referencia (33) -------------------------
  v_result := public.smartflow_mdfe_apply(v_mdfe, jsonb_build_object('status', 'rejeitado', 'sefazStatus', '611',
    'sefazMessage', 'Rejeição: Existe MDF-e não encerrado para esta placa',
    'errors', jsonb_build_array(jsonb_build_object('codigo', '611', 'mensagem', 'Rejeição: Existe MDF-e não encerrado para esta placa'))),
    'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'rejeitado' or v_row.last_error_code <> '611' or v_row.last_error_kind <> 'negocio'
    or v_row.last_error_message not like 'Rejeição: Existe MDF-e%' or v_row.metadata -> 'erros' -> 0 ->> 'codigo' <> '611'
    or v_row.sync_due_at is not null
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'MDFE_REJEITADO' then
    raise exception 'FALHA 4: rejeicao %', to_jsonb(v_row);
  end if;
  if not (select private.smartflow_draft_editable(v_freight, 'mdfe')) then
    raise exception 'FALHA 4: rascunho travado depois da rejeicao';
  end if;
  v_result := public.smartflow_mdfe_begin(v_freight, v_operator, v_payload || '{"uf_fim": "PR"}', '{}', 'abcdef34', 'homologacao', v_corr);
  if (v_result ->> 'documentId')::uuid <> v_mdfe or v_result ->> 'reference' <> v_ref
    or not (v_result ->> 'reused')::boolean or v_result ->> 'previousStatus' <> 'rejeitado' then
    raise exception 'FALHA 4: reenvio %', v_result;
  end if;
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.last_error_code is not null or v_row.metadata -> 'erros' <> '[]'::jsonb or v_row.metadata ->> 'impressao' <> 'abcdef34' then
    raise exception 'FALHA 4: reenvio limpa o erro %', to_jsonb(v_row);
  end if;

  -- 5. Autorizacao, arquivos e consulta velha (33, 34) -------------------------------------------
  v_mdfe_key := pg_temp.sf_key(v_emitter_cnpj, 15, '58');
  v_result := public.smartflow_mdfe_apply(v_mdfe, jsonb_build_object('status', 'autorizado', 'accessKey', 'MDFe' || v_mdfe_key,
    'number', '15', 'series', '1', 'sefazStatus', '100', 'sefazMessage', 'Autorizado o uso do MDF-e',
    'files', jsonb_build_object('xml', 'https://focus.test/arquivos/' || v_ref || '.xml',
      'damdfe', 'https://focus.test/arquivos/' || v_ref || '.pdf')), 'aviso');
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'autorizado' or v_row.access_key <> v_mdfe_key or v_row.number <> '15'
    or v_row.authorized_at is null or not (v_result ->> 'needFiles')::boolean or v_row.sync_due_at is null
    or private.smartflow_stream_status(v_freight, 'mdfe') <> 'autorizado' then
    raise exception 'FALHA 5: autorizado %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_mdfe_apply(v_mdfe, jsonb_build_object('status', 'processando',
    'observedAt', now() - interval '1 hour'), 'agendada');
  if (v_result ->> 'applied')::boolean or (select status from public.freight_fiscal_documents where id = v_mdfe) <> 'autorizado' then
    raise exception 'FALHA 5: consulta velha voltou atras %', v_result;
  end if;
  v_result := public.smartflow_mdfe_apply(v_mdfe, '{"status": "rejeitado"}', 'agendada');
  if (v_result ->> 'applied')::boolean then
    raise exception 'FALHA 5: autorizado virou rejeitado';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_ALREADY_AUTHORIZED', '5 emitir de novo');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_apply(%L, %L, %L)', v_mdfe, '{"status": "denegado"}', 'aviso'),
    'SMARTFLOW_MDFE_RESULT_INVALID', '5 situacao que o MDF-e nao tem');

  v_result := public.smartflow_mdfe_set_files(v_mdfe, jsonb_build_object(
    'xml', jsonb_build_object('path', v_tenant || '/' || v_freight || '/mdfe/' || v_mdfe || '/mdfe-' || v_ref || '.xml', 'sha256', repeat('a', 64)),
    'pdf', jsonb_build_object('path', v_tenant || '/' || v_freight || '/mdfe/' || v_mdfe || '/damdfe-' || v_ref || '.pdf', 'sha256', repeat('b', 64))));
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.xml_sha256 <> repeat('a', 64) or v_row.pdf_storage_path not like '%damdfe-%' or v_row.sync_due_at is not null
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.arquivos_guardados'
      and message = 'XML, DAMDFE guardados no armazenamento do cliente.') <> 1 then
    raise exception 'FALHA 5: arquivos %', to_jsonb(v_row);
  end if;
  -- A tela traz o prazo do cancelamento e o municipio de descarregamento.
  v_result := public.get_smartflow_mdfe(v_freight);
  if (v_result ->> 'currentId')::uuid <> v_mdfe
    or (v_result -> 'documents' -> 0 ->> 'cancelDeadline')::timestamptz <> v_row.authorized_at + interval '24 hours'
    or v_result -> 'documents' -> 0 -> 'unloadPlace' ->> 'codigo' <> '4106902'
    or v_result -> 'documents' -> 0 -> 'unloadPlace' ->> 'uf' <> 'PR'
    or jsonb_array_length(v_result -> 'attempts') <> 1 then
    raise exception 'FALHA 5: leitura do autorizado %', v_result;
  end if;

  -- 6. Aviso repetido uma vez so e busca pela referencia ou pela chave (33) -----------------------
  v_result := public.smartflow_mdfe_webhook(v_mdfe, repeat('c', 32), '{"status": "autorizado", "status_sefaz": "100"}');
  if (v_result ->> 'duplicate')::boolean then
    raise exception 'FALHA 6: primeiro aviso';
  end if;
  v_result := public.smartflow_mdfe_webhook(v_mdfe, repeat('c', 32), '{"status": "autorizado"}');
  if not (v_result ->> 'duplicate')::boolean
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.aviso_recebido') <> 1 then
    raise exception 'FALHA 6: aviso repetido';
  end if;
  if (public.smartflow_mdfe_by_reference(v_tenant, v_ref) ->> 'documentId')::uuid <> v_mdfe
    or (public.smartflow_mdfe_by_reference(v_tenant, v_mdfe_key) ->> 'documentId')::uuid <> v_mdfe
    or public.smartflow_mdfe_by_reference(v_tenant, 'CTEMDFETESTE1') is not null then
    raise exception 'FALHA 6: busca pela referencia';
  end if;

  -- 7. Placa com MDF-e aberto em outro frete (611) e ultimo seguro reaproveitado (30) -------------
  update public.freight_smartflow set doc_requirements = doc_requirements || '{"nfe": false, "cte": false, "ciot": false}'
  where freight_id = v_freight2;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight2, v_operator, pg_temp.sf_payload(v_emitter_cnpj, 'MDF1A23', 'PR', '2'), '{}', 'abcdef56', 'homologacao', v_corr),
    'SMARTFLOW_MDFE_PLATE_OPEN', '7 placa com MDF-e aberto');
  v_result := public.get_smartflow_document_context(v_freight2);
  if v_result -> 'mdfeHistory' -> 'open' -> 0 ->> 'plate' <> 'MDF1A23' or v_result -> 'mdfeHistory' -> 'open' -> 0 ->> 'ufFim' <> 'PR'
    or (v_result -> 'mdfeHistory' -> 'last' ->> 'documentId')::uuid <> v_mdfe
    -- O MDF-e de teste sai sem pagamento: o banco nao vem dele (D67).
    or v_result -> 'mdfeHistory' -> 'lastPayment' <> 'null'::jsonb then
    raise exception 'FALHA 7: MDF-e aberto no contexto %', v_result -> 'mdfeHistory';
  end if;
  v_mdfe2 := (public.smartflow_mdfe_begin(v_freight2, v_operator, pg_temp.sf_payload(v_emitter_cnpj, 'MDF2B34', 'PR', '2'),
    '{}', 'abcdef56', 'homologacao', v_corr) ->> 'documentId')::uuid;
  perform public.smartflow_mdfe_apply(v_mdfe2, jsonb_build_object('status', 'autorizado',
    'accessKey', pg_temp.sf_key(v_emitter_cnpj, 16, '58')), 'agendada');

  -- 8. Cancelamento (35): justificativa, prazo de 24 horas e recusa ------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', v_mdfe, v_manager, 'curto'),
    'SMARTFLOW_MDFE_CANCEL_REASON', '8 justificativa curta');
  update public.freight_fiscal_documents set authorized_at = now() - interval '25 hours' where id = v_mdfe;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', v_mdfe, v_manager, 'Viagem desistida pelo cliente final'),
    'SMARTFLOW_MDFE_CANCEL_DEADLINE', '8 fora das 24 horas');
  update public.freight_fiscal_documents set authorized_at = now() - interval '1 hour' where id = v_mdfe;
  v_result := public.smartflow_mdfe_begin_cancel(v_mdfe, v_manager, '  Viagem   desistida pelo cliente final ');
  if v_result ->> 'reason' <> 'Viagem desistida pelo cliente final'
    or (select metadata -> 'cancelamento' ->> 'situacao' from public.freight_fiscal_documents where id = v_mdfe) <> 'enviando'
    or (select count(*) from public.freight_document_events where document_id = v_mdfe
      and event_type = 'mdfe.cancelamento_solicitado' and actor_user_id = v_manager) <> 1 then
    raise exception 'FALHA 8: pedido de cancelamento %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', v_mdfe, v_manager, 'Viagem desistida pelo cliente final'),
    'SMARTFLOW_MDFE_CANCEL_IN_PROGRESS', '8 segundo cancelamento');
  perform public.smartflow_mdfe_finish_cancel(v_mdfe, v_manager, '{"outcome": "recusado", "sefazStatus": "219", "sefazMessage": "Rejeição: circulação do MDF-e verificada"}');
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'autorizado' or v_row.metadata -> 'cancelamento' ->> 'situacao' <> 'recusado'
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.cancelamento_recusado') <> 1 then
    raise exception 'FALHA 8: cancelamento recusado %', to_jsonb(v_row);
  end if;

  -- 9. Encerramento (36): so depois da viagem, municipio do IBGE na UF, data valida ----------------
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    '{"codigo": "4106902", "uf": "PR"}'), 'SMARTFLOW_MDFE_TRIP_NOT_FINISHED', '9 viagem em andamento');
  perform pg_temp.sf_release(v_freight);
  update public.vehicles set freight_stage = 'ENTREGA_FINALIZADA' where id = v_vehicle;
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.metadata -> 'encerramento' ->> 'situacao' <> 'aguardando'
    or v_row.metadata -> 'encerramento' -> 'local' ->> 'codigo' <> '4106902'
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.encerramento_pendente') <> 1 then
    raise exception 'FALHA 9: pedido de encerramento %', v_row.metadata -> 'encerramento';
  end if;
  if not (public.get_smartflow_mdfe(v_freight) ->> 'canClose')::boolean then
    raise exception 'FALHA 9: tela nao libera o encerramento';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    '{"codigo": "4106902", "uf": "SP"}'), 'SMARTFLOW_MDFE_CLOSE_PLACE', '9 municipio fora da UF');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    '{"codigo": "9999999", "uf": "PR"}'), 'SMARTFLOW_MDFE_CLOSE_PLACE', '9 municipio fora do IBGE');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    jsonb_build_object('codigo', '4106902', 'uf', 'PR', 'data', v_today + 1)), 'SMARTFLOW_MDFE_CLOSE_DATE', '9 data futura');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    jsonb_build_object('codigo', '4106902', 'uf', 'PR', 'data', v_today - 3)), 'SMARTFLOW_MDFE_CLOSE_DATE', '9 data antes da autorizacao');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, null,
    '{"codigo": "4106902", "uf": "PR"}'), 'SMARTFLOW_ACCESS_DENIED', '9 sem usuario');

  v_result := public.smartflow_mdfe_begin_close(v_mdfe, v_operator, '{"codigo": "4106902", "uf": "pr", "nome": "ignorado"}');
  if v_result -> 'place' ->> 'nome' <> 'Curitiba' or v_result -> 'place' ->> 'uf' <> 'PR' or (v_result ->> 'date')::date <> v_today
    or (select metadata -> 'encerramento' ->> 'situacao' from public.freight_fiscal_documents where id = v_mdfe) <> 'enviando'
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.encerramento_solicitado'
      and message like 'Encerramento em Curitiba/PR%' and actor_user_id = v_operator) <> 1 then
    raise exception 'FALHA 9: pedido de encerramento %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', v_mdfe, v_operator,
    '{"codigo": "4106902", "uf": "PR"}'), 'SMARTFLOW_MDFE_CLOSE_IN_PROGRESS', '9 segundo encerramento');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', v_mdfe, v_manager, 'Viagem desistida pelo cliente final'),
    'SMARTFLOW_MDFE_CLOSE_IN_PROGRESS', '9 cancelar durante o encerramento');

  -- Recusa fica pendente no frete, sem agenda.
  perform public.smartflow_mdfe_finish_close(v_mdfe, v_operator, '{"outcome": "recusado", "sefazStatus": "615", "sefazMessage": "Rejeição: data de encerramento inválida"}');
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'autorizado' or v_row.metadata -> 'encerramento' ->> 'situacao' <> 'recusado'
    or v_row.metadata -> 'encerramento' ->> 'statusSefaz' <> '615' or v_row.sync_due_at is not null
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.encerramento_recusado'
      and message = 'Rejeição: data de encerramento inválida') <> 1 then
    raise exception 'FALHA 9: encerramento recusado %', to_jsonb(v_row);
  end if;

  -- Falha tecnica tenta de novo sozinha, com espera crescente.
  perform public.smartflow_mdfe_begin_close(v_mdfe, v_operator, '{"codigo": "4106902", "uf": "PR"}');
  perform public.smartflow_mdfe_finish_close(v_mdfe, v_operator, '{"outcome": "erro", "message": "A Focus NF não respondeu a tempo."}');
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.metadata -> 'encerramento' ->> 'situacao' <> 'erro' or v_row.sync_due_at is null
    or (v_row.metadata -> 'encerramento' ->> 'tentativas')::integer <> 2
    or (select count(*) from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.encerramento_falhou') <> 1 then
    raise exception 'FALHA 9: encerramento com falha %', to_jsonb(v_row);
  end if;
  update public.freight_fiscal_documents set sync_due_at = now() - interval '1 second' where id = v_mdfe;
  v_result := public.smartflow_mdfe_due(10);
  if (select count(*) from jsonb_array_elements(v_result) e where (e ->> 'documentId')::uuid = v_mdfe
      and e -> 'close' ->> 'situacao' = 'erro' and e -> 'close' -> 'local' ->> 'codigo' = '4106902') <> 1 then
    raise exception 'FALHA 9: fila do encerramento %', v_result;
  end if;

  -- Nova tentativa do agendador encerra; o XML do encerramento vai para o armazenamento.
  v_result := public.smartflow_mdfe_begin_close(v_mdfe, null, '{"codigo": "4106902", "uf": "PR"}', 'agendada');
  perform public.smartflow_mdfe_finish_close(v_mdfe, null, jsonb_build_object('outcome', 'encerrado', 'sefazStatus', '135',
    'sefazMessage', 'Evento registrado e vinculado a MDF-e',
    'files', jsonb_build_object('closeXml', 'https://focus.test/arquivos/' || v_ref || '-enc.xml')));
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe;
  if v_row.status <> 'encerrado' or v_row.closed_at is null or v_row.metadata -> 'encerramento' ->> 'situacao' <> 'encerrado'
    or v_row.metadata -> 'arquivosFocus' ->> 'closeXml' is null or v_row.sync_due_at is null
    or private.smartflow_stream_status(v_freight, 'mdfe') <> 'encerrado' then
    raise exception 'FALHA 9: encerrado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_mdfe and event_type = 'mdfe.encerrado';
  if v_row.message <> 'Encerrado em Curitiba/PR.' or v_row.actor_kind <> 'integracao' then
    raise exception 'FALHA 9: evento do encerramento %', to_jsonb(v_row);
  end if;
  perform public.smartflow_mdfe_set_files(v_mdfe, jsonb_build_object('closeXml', jsonb_build_object(
    'path', v_tenant || '/' || v_freight || '/mdfe/' || v_mdfe || '/encerramento-' || v_ref || '.xml', 'sha256', repeat('d', 64))));
  if (select close_xml_sha256 from public.freight_fiscal_documents where id = v_mdfe) <> repeat('d', 64) then
    raise exception 'FALHA 9: XML do encerramento';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', v_mdfe, v_manager, 'Viagem desistida pelo cliente final'),
    'SMARTFLOW_MDFE_ALREADY_CLOSED', '9 cancelar encerrado');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_MDFE_ALREADY_CLOSED', '9 emitir depois de encerrado');
  v_result := public.smartflow_mdfe_apply(v_mdfe, '{"status": "autorizado"}', 'agendada');
  if (v_result ->> 'applied')::boolean or v_result ->> 'status' <> 'encerrado' then
    raise exception 'FALHA 9: encerrado voltou para autorizado';
  end if;

  -- 10. Frete concluido com o MDF-e aberto agenda o encerramento no descarregamento -----------------
  update public.freights set lifecycle_status = 'completed' where id = v_freight2;
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe2;
  if v_row.metadata -> 'encerramento' ->> 'situacao' <> 'agendado'
    or v_row.metadata -> 'encerramento' -> 'local' ->> 'nome' <> 'Curitiba'
    or v_row.sync_due_at < now() + interval '4 minutes'
    or (select count(*) from public.freight_document_events where document_id = v_mdfe2 and event_type = 'mdfe.encerramento_agendado'
      and message like '%encerra o MDF-e em Curitiba/PR em 5 minutos.') <> 1 then
    raise exception 'FALHA 10: encerramento agendado %', to_jsonb(v_row);
  end if;
  -- Aviso ou consulta no meio nao apaga a agenda do encerramento.
  perform public.smartflow_mdfe_apply(v_mdfe2, '{"status": "autorizado", "sefazStatus": "100"}', 'aviso');
  if (select sync_due_at from public.freight_fiscal_documents where id = v_mdfe2) is distinct from v_row.sync_due_at then
    raise exception 'FALHA 10: aviso apagou o encerramento agendado';
  end if;
  if (select count(*) from jsonb_array_elements(public.smartflow_mdfe_due(10)) e
      where (e ->> 'documentId')::uuid = v_mdfe2) <> 0 then
    raise exception 'FALHA 10: encerramento agendado saiu antes da hora';
  end if;
  -- Viagem concluida: o agendador encerra mesmo com o frete arquivado.
  v_result := public.smartflow_mdfe_begin_close(v_mdfe2, null, v_row.metadata -> 'encerramento' -> 'local', 'agendada');
  if v_result -> 'place' ->> 'codigo' <> '4106902' then
    raise exception 'FALHA 10: encerramento do frete concluido %', v_result;
  end if;

  -- 11. Cancelamento que a SEFAZ aceita tira o MDF-e do frete ----------------------------------------
  update public.freights set lifecycle_status = 'active' where id = v_freight2;
  update public.freight_fiscal_documents set metadata = metadata - 'encerramento', sync_due_at = null where id = v_mdfe2;
  perform public.smartflow_mdfe_begin_cancel(v_mdfe2, v_manager, 'Viagem desistida pelo cliente final');
  perform public.smartflow_mdfe_finish_cancel(v_mdfe2, v_manager, jsonb_build_object('outcome', 'cancelado', 'sefazStatus', '135',
    'files', jsonb_build_object('cancelXml', 'https://focus.test/arquivos/x-can.xml')));
  select * into v_row from public.freight_fiscal_documents where id = v_mdfe2;
  if v_row.status <> 'cancelado' or v_row.cancel_reason <> 'Viagem desistida pelo cliente final' or v_row.cancelled_at is null
    or private.smartflow_stream_status(v_freight2, 'mdfe') <> 'pendente' or v_row.sync_due_at is null then
    raise exception 'FALHA 11: cancelado %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_mdfe_begin(v_freight2, v_operator, pg_temp.sf_payload(v_emitter_cnpj, 'MDF2B34', 'PR', '2'),
    '{}', 'abcdef90', 'homologacao', v_corr);
  if (select replaces_document_id from public.freight_fiscal_documents where id = (v_result ->> 'documentId')::uuid) <> v_mdfe2 then
    raise exception 'FALHA 11: novo MDF-e depois do cancelado';
  end if;

  -- 12. Modulo desligado: nada novo comeca; o que esta na Focus continua chegando --------------------
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.sf_login(null, 'service_role');
  perform public.smartflow_mdfe_apply((v_result ->> 'documentId')::uuid, jsonb_build_object('status', 'autorizado',
    'accessKey', pg_temp.sf_key(v_emitter_cnpj, 17, '58')), 'agendada');
  if (select status from public.freight_fiscal_documents where id = (v_result ->> 'documentId')::uuid) <> 'autorizado' then
    raise exception 'FALHA 12: resultado com o modulo desligado';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_cancel(%L, %L, %L)', (v_result ->> 'documentId')::uuid,
    v_manager, 'Viagem desistida pelo cliente final'), 'MODULE_DISABLED', '12 cancelar com o modulo desligado');
  perform pg_temp.sf_raises(format('select public.smartflow_mdfe_begin_close(%L, %L, %L)', (v_result ->> 'documentId')::uuid,
    v_operator, '{"codigo": "4106902", "uf": "PR"}'), 'MODULE_DISABLED', '12 encerrar com o modulo desligado');

  raise notice 'smartflow_mdfe: ok';
end;
$$;

rollback;
