-- SmartFlow documental, Onda 4 (202612300001): CT-e pela Focus NF. Emissao com trava por frete e a
-- mesma referencia nas novas tentativas (13, 16), resultado aplicado sem voltar atras (14, 15),
-- avisos repetidos uma vez so (14), arquivos guardados com hash (17), cancelamento (18) e carta de
-- correcao (19). Roda numa transacao e desfaz tudo.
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
create function pg_temp.sf_payload(p_cnpj text, p_key text) returns jsonb
language sql as $$
  select jsonb_build_object('modal', '01', 'tipo_documento', '0', 'cnpj_emitente', p_cnpj,
    'cfop', '6353', 'valor_total', '3500.00', 'nfes', jsonb_build_array(jsonb_build_object('chave_nfe', p_key)))
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_roleless uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_other_tenant uuid;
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
  v_cte_key text;
  v_file jsonb;
  v_result jsonb;
  v_payload jsonb;
  v_nfe uuid;
  v_cte uuid;
  v_cte2 uuid;
  v_cte3 uuid;
  v_ref text;
  v_cce uuid;
  v_mdfe uuid;
  v_row record;
  v_count integer;
  v_corr uuid := gen_random_uuid();
  -- Avisos da Focus que já estavam no banco (o E2E deixa os dele): o teste conta só os seus.
  v_hooks0 integer := (select count(*) from public.smartflow_focus_hooks);
begin
  -- Cliente de teste ------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-cte-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_manager, v_viewer, v_roleless, v_outsider]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono CT-e', 'SmartFlow CT-e Ltda', null, v_emitter_cnpj, 'sf-cte-sql',
    'SmartFlow CT-e', 'sf-cte-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  select p.tenant_id into v_other_tenant
  from private.provision_tenant(
    v_outsider, 'Outro Dono', 'Outra Transportadora Ltda', null, '99887766000105', 'sf-cte-outro',
    'Outra', 'sf-cte-outro', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_other_tenant, 'tms', true, v_platform);
  for v_member in
    select * from (values (v_operator, 'DISPATCHER'), (v_manager, 'MANAGER'), (v_viewer, 'VIEWER'),
      (v_roleless, null)) as m(user_id, role_code)
  loop
    insert into public.workspace_memberships (workspace_id, user_id, status, is_owner, joined_at)
    values (v_workspace, v_member.user_id, 'active', false, now())
    returning id into v_membership;
    if v_member.role_code is not null then
      insert into public.membership_roles (membership_id, role_id, workspace_id)
      select v_membership, wr.id, v_workspace from public.workspace_roles wr
      where wr.workspace_id = v_workspace and wr.code = v_member.role_code;
    end if;
  end loop;
  update public.profiles set full_name = 'Operadora Emissora' where id = v_operator;
  update public.profiles set full_name = 'Gestor Fiscal' where id = v_manager;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', v_sender_cnpj, 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', v_recipient_cnpj, 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership)
    values (v_driver, v_tenant, 'Motorista Um', 'propria'), (v_driver2, v_tenant, 'Motorista Dois', 'propria');
  insert into public.vehicles (id, tenant_id, plate, type, ownership)
    values (v_vehicle, v_tenant, 'CTE1A23', 'CAVALO TRATOR', 'propria'),
           (v_vehicle2, v_tenant, 'CTE2B34', 'CAVALO TRATOR', 'propria');
  insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
    state_registration, tax_regime, rntrc, address_street, address_number, address_district,
    postal_code, ibge_city_code)
  values (v_workspace, v_tenant, v_emitter_cnpj, 'SmartFlow CT-e Ltda', '271234567', '3', '12345678',
    'Rua do Porto', '200', 'Industrial', '49000000', '2800308');

  perform pg_temp.sf_login(v_owner);
  v_freight := (public.link_vehicle_operation(v_vehicle, v_driver, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_freight2 := (public.link_vehicle_operation(v_vehicle2, v_driver2, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle2, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  v_nfe_key := pg_temp.sf_key(v_sender_cnpj, 1001);
  v_payload := pg_temp.sf_payload(v_emitter_cnpj, v_nfe_key);

  -- 1. Acesso: so a service_role escreve; modulo desligado recusa ----------------------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), '42501', '1 usuario chama a emissao', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_apply(%L, %L, %L)', gen_random_uuid(),
    '{"status": "autorizado"}', 'aviso'), '42501', '1 usuario aplica resultado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_focus_access(%L)', v_tenant), '42501',
    '1 usuario le os tokens', 'authenticated');
  perform pg_temp.sf_raises('select count(*) from public.smartflow_focus_hooks', '42501', '1 usuario le os avisos', 'authenticated');
  perform pg_temp.sf_raises(format('insert into public.freight_fiscal_corrections (tenant_id, freight_id, document_id, field, field_label, new_value) values (%L, %L, %L, %L, %L, %L)',
    v_tenant, v_freight, gen_random_uuid(), 'observacao', 'Obs', 'x'), '42501', '1 usuario grava carta', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.issue'),
    'MODULE_DISABLED', '1 modulo desligado: sessao', 'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_cte(%L)', v_freight),
    'MODULE_DISABLED', '1 modulo desligado: leitura', 'authenticated');
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'MODULE_DISABLED', '1 modulo desligado: emissao', 'service_role');

  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  -- 2. Sessao e permissao (o servidor confere antes de agir) --------------------------------------
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.smartflow_action_actor(v_freight, 'smartflow.documents.issue');
  reset role;
  if (v_result ->> 'userId')::uuid <> v_operator or v_result ->> 'label' <> 'Operadora Emissora'
    or (v_result ->> 'tenantId')::uuid <> v_tenant then
    raise exception 'FALHA 2: sessao do operador %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.cancel'),
    'SMARTFLOW_PERMISSION_DENIED', '2 operador nao cancela', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.correct'),
    'SMARTFLOW_PERMISSION_DENIED', '2 operador nao corrige', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.release.override'),
    'SMARTFLOW_PERMISSION_DENIED', '2 permissao fora da lista', 'authenticated');
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.issue'),
    'SMARTFLOW_PERMISSION_DENIED', '2 leitura nao emite', 'authenticated');
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.read'),
    'SMARTFLOW_PERMISSION_DENIED', '2 outro cliente', 'authenticated');
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_freight, 'smartflow.documents.read'),
    'SMARTFLOW_ACCESS_DENIED', '2 sem sessao', 'authenticated');
  perform pg_temp.sf_login(v_manager);
  set local role authenticated;
  v_result := public.smartflow_action_actor(v_freight, 'smartflow.documents.cancel');
  v_result := public.smartflow_action_actor(v_freight, 'smartflow.documents.correct');
  reset role;

  -- 3. Ordem dos documentos e integracao ---------------------------------------------------------
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_NFE_PENDING', '3 NF-e pendente');
  -- A tela sabe que a NF-e ainda segura o CT-e (mesma regra do envio).
  if (public.get_smartflow_cte(v_freight) ->> 'nfeReady')::boolean then
    raise exception 'FALHA 3: NF-e pendente aparece como pronta';
  end if;

  -- NF-e aprovada pela tela da Onda 3.
  perform pg_temp.sf_login(v_operator);
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'nota-1001.xml', 'application/xml');
  set local role authenticated;
  v_nfe := (public.smartflow_link_nfe(v_freight, v_file, pg_temp.sf_xml(v_nfe_key, v_sender_cnpj, v_recipient_cnpj)) ->> 'documentId')::uuid;
  perform public.smartflow_review_nfe(v_nfe, 'aprovar', null, true);
  reset role;
  if private.smartflow_stream_status(v_freight, 'nfe') <> 'aprovada'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_PENDENTE' then
    raise exception 'FALHA 3: NF-e aprovada e CT-e pendente';
  end if;

  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_FOCUS_NOT_READY', '3 Focus sem token');
  v_result := public.smartflow_focus_access(v_tenant);
  if (v_result ->> 'ready')::boolean or (v_result ->> 'configured')::boolean then
    raise exception 'FALHA 3: Focus pronta sem cadastro %', v_result;
  end if;

  perform pg_temp.sf_login(null);
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_homologacao', pg_temp.sf_envelope('aG9tb2xvZ2FjYW8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'Token aceito')),
    'status', 'active'), 'qa@frotak.test');
  perform pg_temp.sf_login(null, 'service_role');
  v_result := public.smartflow_focus_access(v_tenant);
  if not (v_result ->> 'ready')::boolean or v_result ->> 'environment' <> 'homologacao'
    or v_result -> 'tokens' -> 'homologacao' ->> 'data' <> 'aG9tb2xvZ2FjYW8' or v_result -> 'tokens' ? 'producao'
    or v_result ->> 'emitterCnpj' <> v_emitter_cnpj or v_result -> 'hooks' <> '{}'::jsonb then
    raise exception 'FALHA 3: acesso a Focus %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'producao', v_corr), 'SMARTFLOW_CTE_FOCUS_NOT_READY', '3 ambiente diferente do ativo');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload - 'modal', '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_PAYLOAD_INVALID', '3 sem modal');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'XYZ', 'homologacao', v_corr), 'SMARTFLOW_CTE_PAYLOAD_INVALID', '3 impressao invalida');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, null, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_ACCESS_DENIED', '3 sem usuario');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight2, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_NFE_PENDING', '3 outro frete sem NF-e');
  if exists (select 1 from public.freight_fiscal_documents where freight_id = v_freight and doc_type = 'cte') then
    raise exception 'FALHA 3: recusa criou CT-e';
  end if;

  -- 4. Emissao (13) ------------------------------------------------------------------------------
  v_result := public.smartflow_cte_begin(v_freight, v_operator, v_payload,
    '{"cfop": {"origem": "auto"}}', 'abcdef12', 'homologacao', v_corr);
  v_cte := (v_result ->> 'documentId')::uuid;
  v_ref := v_result ->> 'reference';
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'processando' or v_row.provider <> 'focus_nfe' or v_row.environment <> 'homologacao'
    or v_ref <> 'CTE' || replace(v_cte::text, '-', '') or v_row.reference <> v_ref
    or v_row.sent_payload <> v_payload or v_row.metadata ->> 'impressao' <> 'abcdef12'
    or v_row.metadata -> 'origens' -> 'cfop' ->> 'origem' <> 'auto' or v_row.created_by <> v_operator
    or v_row.issuer_cnpj <> v_emitter_cnpj or v_row.sync_due_at <= now() or (v_result ->> 'reused')::boolean then
    raise exception 'FALHA 4: CT-e aberto %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.processando';
  if v_row.actor_kind <> 'usuario' or v_row.actor_user_id <> v_operator or v_row.actor_label <> 'Operadora Emissora'
    or v_row.integration <> 'focus_nfe' or v_row.correlation_id <> v_corr then
    raise exception 'FALHA 4: autor do envio %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_PROCESSANDO'
    or not private.smartflow_nfe_locked(v_freight) then
    raise exception 'FALHA 4: microstatus e trava da NF-e';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_IN_PROGRESS', '4 segundo clique');
  -- Um CT-e aberto por frete, mesmo por fora das funcoes.
  perform pg_temp.sf_raises(format('insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference) values (%L, %L, %L, %L, %L, %L)',
    v_tenant, v_freight, 'cte', 'pendente', 'focus_nfe', 'CTEDUPLICADO'), '23505', '4 segundo CT-e aberto');

  -- Tentativa registrada (44).
  perform public.smartflow_cte_attempt(v_cte, v_operator, jsonb_build_object(
    'operation', 'emissao', 'correlationId', v_corr, 'method', 'POST', 'endpoint', '/v2/cte?ref=' || v_ref,
    'request', v_payload, 'status', 202, 'response', '{"status": "processando_autorizacao"}',
    'outcome', 'pendente', 'latencyMs', 180));
  if (select count(*) from public.freight_fiscal_attempts where document_id = v_cte and outcome = 'pendente'
      and response_status = 202 and created_by = v_operator and correlation_id = v_corr) <> 1 then
    raise exception 'FALHA 4: tentativa da emissao';
  end if;

  -- Resposta da emissao: consulta em 15 s; consultas seguintes com espera crescente.
  v_result := public.smartflow_cte_apply(v_cte, '{"status": "processando"}', 'emissao', v_operator, v_corr);
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.sync_due_at <> now() + interval '15 seconds' or v_row.sync_attempts <> 0 or v_row.last_synced_at is not null then
    raise exception 'FALHA 4: agenda depois do envio %', to_jsonb(v_row);
  end if;
  perform public.smartflow_cte_apply(v_cte, '{"status": "processando"}', 'agendada');
  perform public.smartflow_cte_apply(v_cte, '{"status": "processando"}', 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.sync_due_at <> now() + interval '2 minutes' or v_row.sync_attempts <> 2
    or v_row.last_sync_source <> 'agendada' or v_row.last_synced_at is null then
    raise exception 'FALHA 4: espera crescente %', to_jsonb(v_row);
  end if;
  if private.smartflow_cte_backoff(6) <> interval '30 minutes' or private.smartflow_cte_backoff(40) <> interval '30 minutes' then
    raise exception 'FALHA 4: teto da espera';
  end if;

  -- 5. Rejeicao e nova tentativa com a mesma referencia (16) --------------------------------------
  v_result := public.smartflow_cte_apply(v_cte, jsonb_build_object('status', 'rejeitado', 'sefazStatus', '704',
    'sefazMessage', 'Rejeicao: CFOP invalido', 'errorCode', '704', 'errorMessage', 'Rejeicao: CFOP invalido',
    'errors', '[{"codigo": "704", "mensagem": "CFOP invalido"}]'::jsonb), 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'rejeitado' or v_row.last_error_code <> '704' or v_row.last_error_kind <> 'negocio'
    or v_row.last_error_message <> 'Rejeicao: CFOP invalido' or v_row.sync_due_at is not null
    or v_row.metadata -> 'erros' -> 0 ->> 'codigo' <> '704' or v_row.metadata -> 'focus' ->> 'statusSefaz' <> '704' then
    raise exception 'FALHA 5: rejeicao %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.rejeitado';
  if v_row.message <> 'Rejeicao: CFOP invalido' or v_row.actor_kind <> 'integracao' or v_row.actor_label <> 'Focus NF'
    or v_row.from_status <> 'processando' then
    raise exception 'FALHA 5: evento da rejeicao %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_REJEITADO'
    or private.smartflow_nfe_locked(v_freight) or not private.smartflow_draft_editable(v_freight, 'cte') then
    raise exception 'FALHA 5: rejeitado libera NF-e e rascunho';
  end if;
  -- Consulta velha de "processando" nao desfaz a rejeicao.
  v_result := public.smartflow_cte_apply(v_cte, '{"status": "processando"}', 'agendada');
  if (v_result ->> 'applied')::boolean or (select status from public.freight_fiscal_documents where id = v_cte) <> 'rejeitado' then
    raise exception 'FALHA 5: processando depois da rejeicao %', v_result;
  end if;

  v_payload := jsonb_set(v_payload, '{cfop}', '"6352"');
  v_result := public.smartflow_cte_begin(v_freight, v_operator, v_payload, '{"cfop": {"origem": "manual"}}',
    'abcdef34', 'homologacao', v_corr);
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if (v_result ->> 'documentId')::uuid <> v_cte or v_result ->> 'reference' <> v_ref
    or not (v_result ->> 'reused')::boolean or v_result ->> 'previousStatus' <> 'rejeitado'
    or v_row.status <> 'processando' or v_row.last_error_code is not null or v_row.last_error_message is not null
    or v_row.sent_payload ->> 'cfop' <> '6352' or v_row.metadata ->> 'impressao' <> 'abcdef34'
    or v_row.metadata -> 'erros' <> '[]'::jsonb then
    raise exception 'FALHA 5: nova tentativa %', to_jsonb(v_row);
  end if;
  -- Rejeicao observada antes do novo envio e da tentativa anterior: nao vale.
  v_result := public.smartflow_cte_apply(v_cte, jsonb_build_object('status', 'rejeitado', 'errorCode', '704',
    'observedAt', now() - interval '1 second'), 'agendada');
  if (v_result ->> 'applied')::boolean or (select status from public.freight_fiscal_documents where id = v_cte) <> 'processando' then
    raise exception 'FALHA 5: rejeicao antiga aplicada %', v_result;
  end if;
  -- Historico mantem as duas tentativas.
  if (select count(*) from public.freight_document_events where document_id = v_cte and event_type = 'cte.processando') <> 2 then
    raise exception 'FALHA 5: historico das tentativas';
  end if;

  -- 6. Autorizacao, arquivos e aviso (14, 15, 17) ----------------------------------------------------
  v_cte_key := pg_temp.sf_key(v_emitter_cnpj, 15, '57');
  v_result := public.smartflow_cte_apply(v_cte, jsonb_build_object('status', 'autorizado', 'accessKey', 'CTe' || v_cte_key,
    'number', '15', 'series', '1', 'protocol', '328260000000015', 'sefazStatus', '100',
    'sefazMessage', 'Autorizado o uso do CT-e', 'observedAt', now(),
    'files', jsonb_build_object('xml', 'https://focus.test/a.xml', 'dacte', 'https://focus.test/a.pdf')), 'aviso');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'autorizado' or v_row.access_key <> v_cte_key or v_row.number <> '15'
    or v_row.protocol <> '328260000000015' or v_row.authorized_at is null or v_row.last_error_code is not null
    or v_row.last_sync_source <> 'aviso' or not (v_result ->> 'needFiles')::boolean
    or v_row.sync_due_at <> now() + interval '1 minute' or v_row.metadata -> 'arquivosFocus' ->> 'xml' <> 'https://focus.test/a.xml' then
    raise exception 'FALHA 6: autorizacao %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) like 'CTE_%'
    or private.smartflow_stream_status(v_freight, 'cte') <> 'autorizado' or not private.smartflow_nfe_locked(v_freight) then
    raise exception 'FALHA 6: microstatus depois do CT-e';
  end if;
  -- Consulta atrasada de "processando" nao volta o CT-e.
  v_result := public.smartflow_cte_apply(v_cte, '{"status": "processando"}', 'agendada');
  v_result := public.smartflow_cte_apply(v_cte, '{"status": "rejeitado", "errorCode": "999"}', 'agendada');
  if (select status from public.freight_fiscal_documents where id = v_cte) <> 'autorizado' then
    raise exception 'FALHA 6: CT-e autorizado voltou';
  end if;
  if (select count(*) from public.freight_document_events where document_id = v_cte and event_type = 'cte.autorizado') <> 1 then
    raise exception 'FALHA 6: um evento de autorizacao';
  end if;

  -- Aviso repetido grava uma vez.
  v_result := public.smartflow_cte_webhook(v_cte, 'a1b2c3d4e5f60718', '{"status": "autorizado", "status_sefaz": "100"}');
  if (v_result ->> 'duplicate')::boolean then raise exception 'FALHA 6: primeiro aviso'; end if;
  v_result := public.smartflow_cte_webhook(v_cte, 'a1b2c3d4e5f60718', '{"status": "autorizado", "status_sefaz": "100"}');
  if not (v_result ->> 'duplicate')::boolean then raise exception 'FALHA 6: aviso repetido'; end if;
  if (select count(*) from public.freight_document_events where document_id = v_cte and event_type = 'cte.aviso_recebido') <> 1 then
    raise exception 'FALHA 6: aviso duplicado no historico';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_webhook(%L, %L, %L)', v_cte, 'xyz', '{}'),
    'SMARTFLOW_CTE_WEBHOOK_INVALID', '6 impressao do aviso');
  if (public.smartflow_cte_by_reference(v_tenant, v_ref) ->> 'documentId')::uuid <> v_cte
    or public.smartflow_cte_by_reference(v_other_tenant, v_ref) is not null then
    raise exception 'FALHA 6: busca pela referencia';
  end if;
  -- Aviso sem a referencia: a chave de 44 digitos acha o mesmo CT-e, so no proprio cliente.
  if (public.smartflow_cte_by_reference(v_tenant, v_cte_key) ->> 'documentId')::uuid is distinct from v_cte
    or public.smartflow_cte_by_reference(v_other_tenant, v_cte_key) is not null
    or public.smartflow_cte_by_reference(v_tenant, '12345678901234567890123456789012345678901234') is not null then
    raise exception 'FALHA 6: busca pela chave';
  end if;

  -- Fila: documento vencido sai uma vez e ganha folga.
  update public.freight_fiscal_documents set sync_due_at = now() - interval '1 second' where id = v_cte;
  v_result := public.smartflow_cte_due(10);
  if jsonb_array_length(v_result) <> 1 or (v_result -> 0 ->> 'documentId')::uuid <> v_cte
    or v_result -> 0 -> 'files' ->> 'dacte' <> 'https://focus.test/a.pdf' or (v_result -> 0 ->> 'hasXml')::boolean then
    raise exception 'FALHA 6: fila %', v_result;
  end if;
  if jsonb_array_length(public.smartflow_cte_due(10)) <> 0 then
    raise exception 'FALHA 6: documento saiu duas vezes da fila';
  end if;
  -- Focus fora do ar: espera crescente, situacao igual.
  if public.smartflow_cte_reschedule(v_cte) <> now() + interval '1 minute'
    or public.smartflow_cte_reschedule(v_cte) <> now() + interval '2 minutes'
    or (select status from public.freight_fiscal_documents where id = v_cte) <> 'autorizado' then
    raise exception 'FALHA 6: nova consulta com espera';
  end if;
  update public.freight_fiscal_documents set sync_attempts = 0 where id = v_cte;

  -- Copia que falha volta para a fila; a que da certo grava caminho e hash uma vez.
  v_result := public.smartflow_cte_set_files(v_cte, '{"failed": true, "message": "timeout"}');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if not (v_result ->> 'retry')::boolean or v_row.sync_attempts <> 1 or v_row.sync_due_at <> now() + interval '1 minute'
    or v_row.metadata -> 'arquivosErro' ->> 'mensagem' <> 'timeout' then
    raise exception 'FALHA 6: copia com falha %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_cte_set_files(v_cte, jsonb_build_object(
    'xml', jsonb_build_object('path', v_tenant || '/' || v_freight || '/cte/' || v_cte || '/cte.xml', 'sha256', repeat('a', 64)),
    'pdf', jsonb_build_object('path', v_tenant || '/' || v_freight || '/cte/' || v_cte || '/dacte.pdf', 'sha256', repeat('b', 64))));
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.xml_sha256 <> repeat('a', 64) or v_row.pdf_storage_path not like '%/dacte.pdf' or v_row.sync_due_at is not null
    or v_row.sync_attempts <> 0 or v_row.metadata ? 'arquivosErro' or v_result -> 'saved' <> '["XML", "DACTE"]'::jsonb then
    raise exception 'FALHA 6: arquivos guardados %', to_jsonb(v_row);
  end if;
  perform public.smartflow_cte_set_files(v_cte, jsonb_build_object(
    'xml', jsonb_build_object('path', 'outro/caminho.xml', 'sha256', repeat('c', 64))));
  if (select xml_sha256 from public.freight_fiscal_documents where id = v_cte) <> repeat('a', 64)
    or (select count(*) from public.freight_document_events where document_id = v_cte and event_type = 'cte.arquivos_guardados') <> 1 then
    raise exception 'FALHA 6: arquivo guardado nao muda';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin(%L, %L, %L, %L, %L, %L, %L)',
    v_freight, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr), 'SMARTFLOW_CTE_ALREADY_AUTHORIZED', '6 emitir de novo');

  -- Consulta pelo operador fica no historico.
  perform public.smartflow_cte_apply(v_cte, jsonb_build_object('status', 'autorizado', 'accessKey', v_cte_key), 'operador', v_manager);
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.consultado';
  if v_row.actor_user_id <> v_manager or v_row.actor_label <> 'Gestor Fiscal' or (v_row.details ->> 'mudou')::boolean then
    raise exception 'FALHA 6: consulta do operador %', to_jsonb(v_row);
  end if;

  -- 7. Leitura da tela (17) ------------------------------------------------------------------------
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_result := public.get_smartflow_cte(v_freight);
  select count(*) into v_count from public.freight_fiscal_corrections;
  reset role;
  if (v_result ->> 'currentId')::uuid <> v_cte or jsonb_array_length(v_result -> 'documents') <> 1
    or v_result -> 'documents' -> 0 ->> 'accessKey' <> v_cte_key or v_result -> 'documents' -> 0 ->> 'pdfPath' is null
    or jsonb_array_length(v_result -> 'attempts') <> 1 or v_result -> 'attempts' -> 0 ->> 'actorLabel' <> 'Operadora Emissora'
    or not (v_result ->> 'canAudit')::boolean or v_result -> 'attempts' -> 0 -> 'request' ->> 'modal' <> '01' then
    raise exception 'FALHA 7: leitura do CT-e %', v_result;
  end if;
  if not (v_result ->> 'active')::boolean or not (v_result ->> 'required')::boolean
    or not (v_result ->> 'nfeReady')::boolean then
    raise exception 'FALHA 7: frete ativo, CT-e exigido e NF-e pronta %', v_result;
  end if;
  perform pg_temp.sf_login(v_roleless);
  perform pg_temp.sf_raises(format('select public.get_smartflow_cte(%L)', v_freight), 'SMARTFLOW_ACCESS_DENIED', '7 sem cargo', 'authenticated');
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.get_smartflow_cte(%L)', v_freight), 'SMARTFLOW_ACCESS_DENIED', '7 outro cliente', 'authenticated');

  -- 8. Carta de correcao (19) -----------------------------------------------------------------------
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'valor_total', '9999.00'),
    'SMARTFLOW_CCE_FIELD_BLOCKED', '8 valor nao se corrige');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'cnpj_destinatario', '11222333000181'),
    'SMARTFLOW_CCE_FIELD_BLOCKED', '8 destinatario nao se troca');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'cep_destinatario', '8000-000'),
    'SMARTFLOW_CCE_VALUE_INVALID', '8 CEP invalido');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'observacao', '   '),
    'SMARTFLOW_CCE_VALUE_INVALID', '8 valor vazio');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, null, 'observacao', 'Texto'),
    'SMARTFLOW_ACCESS_DENIED', '8 sem usuario');
  v_result := public.smartflow_cte_begin_correction(v_cte, v_manager, 'observacao', 'Entrega pelo portao 2', v_corr);
  v_cce := (v_result ->> 'correctionId')::uuid;
  if v_result ->> 'reference' <> v_ref or v_result ->> 'field' <> 'observacao' then
    raise exception 'FALHA 8: pedido da carta %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'bairro_destinatario', 'Centro'),
    'SMARTFLOW_CCE_IN_PROGRESS', '8 uma carta por vez');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, 'Frete desistido pelo cliente final'),
    'SMARTFLOW_CCE_IN_PROGRESS', '8 cancelar com carta em andamento');
  v_result := public.smartflow_cte_finish_correction(v_cce, v_manager, jsonb_build_object('outcome', 'autorizada',
    'sequence', 1, 'sefazStatus', '135', 'message', 'Evento registrado',
    'xml', jsonb_build_object('path', v_tenant || '/' || v_freight || '/cte/' || v_cte || '/cce-1.xml', 'sha256', repeat('d', 64))));
  select * into v_row from public.freight_fiscal_corrections where id = v_cce;
  if v_row.status <> 'autorizada' or v_row.sequence <> 1 or v_row.xml_sha256 <> repeat('d', 64)
    or v_row.requested_by_label <> 'Gestor Fiscal' or v_row.finished_at is null then
    raise exception 'FALHA 8: carta autorizada %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.carta_correcao';
  if v_row.details ->> 'numero' <> '1' or v_row.details ->> 'valor' <> 'Entrega pelo portao 2' or v_row.actor_user_id <> v_manager then
    raise exception 'FALHA 8: evento da carta %', to_jsonb(v_row);
  end if;
  -- Repetir o fim nao muda nada.
  v_result := public.smartflow_cte_finish_correction(v_cce, v_manager, '{"outcome": "rejeitada"}');
  if v_result ->> 'status' <> 'autorizada' then raise exception 'FALHA 8: carta fechada mudou'; end if;
  -- Recusa da SEFAZ fica com a mensagem; sem numero.
  v_cce := (public.smartflow_cte_begin_correction(v_cte, v_manager, 'cep_destinatario', '80000000') ->> 'correctionId')::uuid;
  perform public.smartflow_cte_finish_correction(v_cce, v_manager, '{"outcome": "rejeitada", "sefazStatus": "490", "message": "Rejeicao: campo nao pode ser corrigido"}');
  select * into v_row from public.freight_fiscal_corrections where id = v_cce;
  if v_row.status <> 'rejeitada' or v_row.sequence is not null or v_row.message not like 'Rejeicao:%' then
    raise exception 'FALHA 8: carta recusada %', to_jsonb(v_row);
  end if;
  -- Sem o numero da SEFAZ, segue a ultima.
  v_cce := (public.smartflow_cte_begin_correction(v_cte, v_manager, 'bairro_destinatario', 'Centro') ->> 'correctionId')::uuid;
  perform public.smartflow_cte_finish_correction(v_cce, v_manager, '{"outcome": "autorizada"}');
  if (select sequence from public.freight_fiscal_corrections where id = v_cce) <> 2 then
    raise exception 'FALHA 8: sequencia da carta';
  end if;
  perform pg_temp.sf_raises(format('update public.freight_fiscal_corrections set new_value = %L where id = %L', 'outro', v_cce),
    'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE', '8 valor da carta nao muda');
  perform pg_temp.sf_raises(format('delete from public.freight_fiscal_corrections where id = %L', v_cce),
    'SMARTFLOW_HISTORY_IMMUTABLE', '8 carta nao se apaga');
  -- Leitura: cliente ve as suas; outro cliente nao ve.
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  select count(*) into v_count from public.freight_fiscal_corrections;
  reset role;
  if v_count <> 3 then raise exception 'FALHA 8: leitura das cartas %', v_count; end if;
  perform pg_temp.sf_login(v_outsider);
  set local role authenticated;
  select count(*) into v_count from public.freight_fiscal_corrections;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 8: outro cliente leu as cartas'; end if;
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_result := public.get_smartflow_cte(v_freight);
  reset role;
  if jsonb_array_length(v_result -> 'corrections') <> 3 or v_result -> 'corrections' -> 0 ->> 'label' <> 'Observações' then
    raise exception 'FALHA 8: cartas na tela %', v_result -> 'corrections';
  end if;

  -- 9. Cancelamento (18) ----------------------------------------------------------------------------
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, 'curto'),
    'SMARTFLOW_CTE_CANCEL_REASON', '9 justificativa curta');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, repeat('x', 256)),
    'SMARTFLOW_CTE_CANCEL_REASON', '9 justificativa longa');
  -- MDF-e vivo leva a chave do CT-e.
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference)
  values (v_tenant, v_freight, 'mdfe', 'autorizado', 'focus_nfe', 'MDFETESTE1') returning id into v_mdfe;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, 'Frete desistido pelo cliente final'),
    'SMARTFLOW_CTE_CANCEL_MDFE', '9 MDF-e autorizado');
  update public.freight_fiscal_documents set status = 'cancelado', cancelled_at = now() where id = v_mdfe;

  v_result := public.smartflow_cte_begin_cancel(v_cte, v_manager, '  Frete   desistido pelo cliente final ');
  if v_result ->> 'reason' <> 'Frete desistido pelo cliente final' then
    raise exception 'FALHA 9: justificativa normalizada %', v_result;
  end if;
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'autorizado' or v_row.metadata -> 'cancelamento' ->> 'situacao' <> 'enviando' then
    raise exception 'FALHA 9: pedido de cancelamento %', to_jsonb(v_row);
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, 'Frete desistido pelo cliente final'),
    'SMARTFLOW_CTE_CANCEL_IN_PROGRESS', '9 dois cancelamentos');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'observacao', 'x'),
    'SMARTFLOW_CTE_CANCEL_IN_PROGRESS', '9 carta durante o cancelamento');
  -- SEFAZ recusa: o CT-e continua autorizado e o motivo fica no historico.
  v_result := public.smartflow_cte_finish_cancel(v_cte, v_manager, '{"outcome": "recusado", "sefazStatus": "220", "sefazMessage": "Rejeicao: CT-e autorizada ha mais de 7 dias"}');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'autorizado' or v_row.metadata -> 'cancelamento' ->> 'situacao' <> 'recusado'
    or v_row.cancelled_at is not null or v_row.cancel_reason is not null then
    raise exception 'FALHA 9: cancelamento recusado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.cancelamento_recusado';
  if v_row.message <> 'Rejeicao: CT-e autorizada ha mais de 7 dias' or v_row.details ->> 'statusSefaz' <> '220' then
    raise exception 'FALHA 9: evento da recusa %', to_jsonb(v_row);
  end if;
  -- Falha tecnica: continua autorizado e entra na fila de consulta.
  perform public.smartflow_cte_begin_cancel(v_cte, v_manager, 'Frete desistido pelo cliente final');
  perform public.smartflow_cte_finish_cancel(v_cte, v_manager, '{"outcome": "erro", "message": "A Focus NF nao respondeu a tempo."}');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'autorizado' or v_row.sync_due_at <> now() + interval '1 minute'
    or v_row.metadata -> 'cancelamento' ->> 'situacao' <> 'erro'
    or not exists (select 1 from public.freight_document_events where document_id = v_cte and event_type = 'cte.cancelamento_falhou') then
    raise exception 'FALHA 9: cancelamento com falha tecnica %', to_jsonb(v_row);
  end if;
  -- Nova tentativa aceita.
  perform public.smartflow_cte_begin_cancel(v_cte, v_manager, 'Frete desistido pelo cliente final');
  v_result := public.smartflow_cte_finish_cancel(v_cte, v_manager, '{"outcome": "cancelado", "sefazStatus": "135", "files": {"cancelXml": "https://focus.test/c.xml"}}');
  select * into v_row from public.freight_fiscal_documents where id = v_cte;
  if v_row.status <> 'cancelado' or v_row.cancel_reason <> 'Frete desistido pelo cliente final' or v_row.cancelled_at is null
    or v_row.sync_due_at is null or v_row.metadata -> 'arquivosFocus' ->> 'cancelXml' <> 'https://focus.test/c.xml'
    or v_row.access_key <> v_cte_key then
    raise exception 'FALHA 9: cancelado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_cte and event_type = 'cte.cancelado';
  if v_row.message <> 'Motivo: Frete desistido pelo cliente final' or v_row.actor_user_id <> v_manager then
    raise exception 'FALHA 9: evento do cancelamento %', to_jsonb(v_row);
  end if;
  perform public.smartflow_cte_set_files(v_cte, jsonb_build_object(
    'cancelXml', jsonb_build_object('path', v_tenant || '/' || v_freight || '/cte/' || v_cte || '/cancelamento.xml', 'sha256', repeat('e', 64))));
  if (select cancel_xml_sha256 from public.freight_fiscal_documents where id = v_cte) <> repeat('e', 64) then
    raise exception 'FALHA 9: XML do cancelamento';
  end if;
  -- Cancelado e final.
  v_result := public.smartflow_cte_apply(v_cte, jsonb_build_object('status', 'autorizado', 'accessKey', v_cte_key), 'agendada');
  if (v_result ->> 'applied')::boolean or (select status from public.freight_fiscal_documents where id = v_cte) <> 'cancelado' then
    raise exception 'FALHA 9: cancelado voltou';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte, v_manager, 'Frete desistido pelo cliente final'),
    'SMARTFLOW_CTE_NOT_AUTHORIZED', '9 cancelar de novo');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte, v_manager, 'observacao', 'x'),
    'SMARTFLOW_CTE_NOT_AUTHORIZED', '9 carta em CT-e cancelado');
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_PENDENTE'
    or private.smartflow_nfe_locked(v_freight) then
    raise exception 'FALHA 9: frete volta a pedir CT-e';
  end if;

  -- 10. Novo CT-e depois do cancelado; denegado e final -------------------------------------------
  v_result := public.smartflow_cte_begin(v_freight, v_operator, v_payload, '{}', 'abcdef56', 'homologacao', v_corr);
  v_cte2 := (v_result ->> 'documentId')::uuid;
  select * into v_row from public.freight_fiscal_documents where id = v_cte2;
  if v_cte2 = v_cte or v_row.replaces_document_id <> v_cte or v_row.reference = v_ref or (v_result ->> 'reused')::boolean then
    raise exception 'FALHA 10: novo CT-e %', to_jsonb(v_row);
  end if;
  perform public.smartflow_cte_apply(v_cte2, '{"status": "denegado", "sefazStatus": "301", "sefazMessage": "Uso denegado: irregularidade fiscal do emitente"}', 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_cte2;
  if v_row.status <> 'denegado' or v_row.last_error_code <> '301' or v_row.last_error_kind <> 'negocio' then
    raise exception 'FALHA 10: denegado %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_cte_apply(v_cte2, '{"status": "autorizado"}', 'agendada');
  if (v_result ->> 'applied')::boolean then raise exception 'FALHA 10: denegado mudou'; end if;
  v_cte3 := (public.smartflow_cte_begin(v_freight, v_operator, v_payload, '{}', 'abcdef78', 'homologacao', v_corr) ->> 'documentId')::uuid;
  if (select replaces_document_id from public.freight_fiscal_documents where id = v_cte3) <> v_cte2 then
    raise exception 'FALHA 10: CT-e depois do denegado';
  end if;

  -- 11. Falha tecnica sem envio volta para pendente; 404 da consulta tambem -----------------------
  perform public.smartflow_cte_apply(v_cte3, '{"status": "pendente", "errorCode": "focus_429", "errorMessage": "A Focus NF limitou as chamadas. Tente de novo em 1 minuto."}', 'emissao', v_operator);
  select * into v_row from public.freight_fiscal_documents where id = v_cte3;
  if v_row.status <> 'pendente' or v_row.last_error_kind <> 'tecnico' or v_row.sync_due_at is not null
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_PENDENTE' then
    raise exception 'FALHA 11: pendente tecnico %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_cte_begin(v_freight, v_operator, v_payload, '{}', 'abcdef78', 'homologacao', v_corr);
  if (v_result ->> 'documentId')::uuid <> v_cte3 or v_result ->> 'previousStatus' <> 'pendente' then
    raise exception 'FALHA 11: reenvio do pendente %', v_result;
  end if;

  -- 12. Avisos cadastrados na Focus -----------------------------------------------------------------
  perform public.smartflow_focus_save_hook(v_tenant, 'homologacao', 'cte', 'hook123', 'https://sf.frotak.com/api/smartflow/focus/webhook/x', v_emitter_cnpj);
  perform public.smartflow_focus_save_hook(v_tenant, 'homologacao', 'cte', 'hook456', 'https://sf.frotak.com/api/smartflow/focus/webhook/x', v_emitter_cnpj);
  v_result := public.smartflow_focus_access(v_tenant);
  if v_result -> 'hooks' -> 'homologacao:cte' ->> 'id' <> 'hook456' or (select count(*) from public.smartflow_focus_hooks) - v_hooks0 <> 1 then
    raise exception 'FALHA 12: aviso cadastrado %', v_result -> 'hooks';
  end if;

  -- 13. Modulo desligado: nada novo comeca; o que esta na Focus continua chegando ------------------
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.sf_login(null, 'service_role');
  perform public.smartflow_cte_apply(v_cte3, jsonb_build_object('status', 'autorizado', 'accessKey', pg_temp.sf_key(v_emitter_cnpj, 16, '57')), 'agendada');
  if (select status from public.freight_fiscal_documents where id = v_cte3) <> 'autorizado' then
    raise exception 'FALHA 13: resultado com o modulo desligado';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_cancel(%L, %L, %L)', v_cte3, v_manager, 'Frete desistido pelo cliente final'),
    'MODULE_DISABLED', '13 cancelar com o modulo desligado');
  perform pg_temp.sf_raises(format('select public.smartflow_cte_begin_correction(%L, %L, %L, %L)', v_cte3, v_manager, 'observacao', 'x'),
    'MODULE_DISABLED', '13 corrigir com o modulo desligado');

  raise notice 'smartflow_cte: ok';
end;
$$;

rollback;
