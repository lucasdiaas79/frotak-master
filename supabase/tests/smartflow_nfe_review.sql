-- SmartFlow documental, Onda 3 (202612290003): NF-e por XML, PDF ou foto vinculada ao frete (08),
-- conferencia com aprovacao ou reprovacao com motivo (09), varias NF-e por frete, etapa do caminhao
-- acompanhando a NF-e e o rascunho de CT-e, CIOT e MDF-e com a origem de cada campo (10).
-- Roda numa transacao e desfaz tudo.
begin;

create function pg_temp.sf_login(p_user uuid, p_role text default 'authenticated') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims',
    case when p_user is null and p_role = 'authenticated' then '{}'
      else jsonb_build_object('sub', p_user, 'role', p_role)::text end,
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

-- Chave de acesso com o digito verificador (mesma regra da SEFAZ).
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

create function pg_temp.sf_xml(
  p_key text, p_emit text, p_dest text, p_carrier text default null, p_cstat text default '100',
  p_amb integer default 1, p_mode text default '1', p_model text default '55', p_prot_key text default null
) returns text
language sql as $$
  select '<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">'
    || '<NFe><infNFe versao="4.00" Id="NFe' || p_key || '"><ide><cUF>' || substr(p_key, 1, 2) || '</cUF><cNF>'
    || substr(p_key, 36, 8) || '</cNF><natOp>VENDA</natOp><mod>' || p_model || '</mod><serie>'
    || substr(p_key, 23, 3)::int || '</serie><nNF>' || substr(p_key, 26, 9)::int
    || '</nNF><dhEmi>2026-12-29T08:30:00-03:00</dhEmi><tpNF>1</tpNF><tpEmis>' || substr(p_key, 35, 1)
    || '</tpEmis><tpAmb>' || p_amb || '</tpAmb></ide>'
    || '<emit><CNPJ>' || p_emit || '</CNPJ><xNome>Pedreira &amp; Cia</xNome><enderEmit><cMun>2800308</cMun>'
    || '<xMun>Aracaju</xMun><UF>SE</UF></enderEmit><IE>271234567</IE></emit>'
    || '<dest><CNPJ>' || p_dest || '</CNPJ><xNome>Destino Ltda</xNome><enderDest><cMun>4106902</cMun>'
    || '<xMun>Curitiba</xMun><UF>PR</UF></enderDest></dest>'
    || '<det nItem="1"><prod><xProd>AREIA</xProd><NCM>25051000</NCM><CFOP>6102</CFOP><vProd>500.00</vProd></prod></det>'
    || '<det nItem="2"><prod><xProd>CALCARIO</xProd><NCM>25210000</NCM><CFOP>6102</CFOP><vProd>17500.00</vProd></prod></det>'
    || '<total><ICMSTot><vProd>18000.00</vProd><vNF>18000.00</vNF></ICMSTot></total>'
    || '<transp><modFrete>' || p_mode || '</modFrete>'
    || coalesce('<transporta><CNPJ>' || p_carrier || '</CNPJ><xNome>Outra Transp</xNome></transporta>', '')
    || '<vol><qVol>1</qVol><pesoL>31800.000</pesoL><pesoB>32000.000</pesoB></vol></transp></infNFe></NFe>'
    || case when p_cstat is null then '' else
      '<protNFe versao="4.00"><infProt><tpAmb>' || p_amb || '</tpAmb><chNFe>' || coalesce(p_prot_key, p_key)
      || '</chNFe><dhRecbto>2026-12-29T08:31:00-03:00</dhRecbto><nProt>128260000000001</nProt><cStat>'
      || p_cstat || '</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>' end
    || '</nfeProc>';
$$;

-- Arquivo ja enviado ao bucket pela tela (a funcao confere que ele existe).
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

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_roleless uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_driver_user uuid := gen_random_uuid();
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
  v_key1 text;
  v_key2 text;
  v_key3 text;
  v_xml1 text;
  v_file jsonb;
  v_result jsonb;
  v_list jsonb;
  v_doc1 uuid;
  v_doc2 uuid;
  v_doc3 uuid;
  v_doc4 uuid;
  v_cte uuid;
  v_row record;
  v_count integer;
  v_text text;
  v_json jsonb;
  v_failed boolean;
begin
  -- 1. Chave de acesso e leitura do XML -----------------------------------------------------------
  v_key1 := pg_temp.sf_key(v_sender_cnpj, 1001);
  if not private.smartflow_valid_nfe_key(v_key1)
    or private.smartflow_valid_nfe_key(left(v_key1, 43) || ((right(v_key1, 1)::int + 1) % 10))
    or private.smartflow_valid_nfe_key(left(v_key1, 43))
    or private.smartflow_valid_nfe_key('35261244555666000181550010000010011123456781x') then
    raise exception 'FALHA 1: digito verificador da chave';
  end if;
  -- CNPJ alfanumerico: letra vale ASCII - 48 no calculo.
  if not private.smartflow_valid_nfe_key(pg_temp.sf_key('12ABC34501DE35', 7)) then
    raise exception 'FALHA 1: chave com CNPJ alfanumerico';
  end if;

  v_xml1 := pg_temp.sf_xml(v_key1, v_sender_cnpj, v_recipient_cnpj);
  v_json := private.smartflow_parse_nfe_xml(v_xml1);
  if v_json ->> 'key' <> v_key1 or v_json ->> 'number' <> '1001' or v_json ->> 'series' <> '1'
    or v_json -> 'emitter' ->> 'name' <> 'Pedreira & Cia' or v_json -> 'emitter' ->> 'taxId' <> v_sender_cnpj
    or v_json -> 'recipient' ->> 'taxId' <> v_recipient_cnpj
    or (v_json -> 'totals' ->> 'value')::numeric <> 18000
    or (v_json -> 'volumes' ->> 'grossKg')::numeric <> 32000
    or v_json -> 'items' -> 'main' ->> 'description' <> 'CALCARIO' or (v_json -> 'items' ->> 'count')::int <> 2
    or v_json -> 'protocol' ->> 'status' <> '100' or v_json ->> 'environment' <> 'producao'
    or v_json ->> 'freightMode' <> '1' then
    raise exception 'FALHA 1: leitura do XML %', v_json;
  end if;
  -- BOM e espacos antes do XML; XML so com NFe (sem protocolo) tambem le.
  v_json := private.smartflow_parse_nfe_xml(chr(65279) || '  ' || pg_temp.sf_xml(v_key1, v_sender_cnpj, v_recipient_cnpj, null, null));
  if v_json ? 'protocol' then raise exception 'FALHA 1: protocolo inventado'; end if;

  perform pg_temp.sf_raises('select private.smartflow_parse_nfe_xml(''<a><b></a>'')',
    'SMARTFLOW_NFE_XML_INVALID:malformado', '1 malformado');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]>' || v_xml1), 'SMARTFLOW_NFE_XML_INVALID:dtd', '1 DTD');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    '<cteProc xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte Id="CTe1"/></CTe></cteProc>'),
    'SMARTFLOW_NFE_XML_INVALID:sem_nfe', '1 XML de CT-e');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    pg_temp.sf_xml(pg_temp.sf_key(v_sender_cnpj, 1001, '65'), v_sender_cnpj, v_recipient_cnpj, null, '100', 1, '1', '65')),
    'SMARTFLOW_NFE_MODEL_INVALID', '1 NFC-e');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    replace(v_xml1, '<nNF>1001</nNF>', '<nNF>1002</nNF>')), 'SMARTFLOW_NFE_XML_INVALID:chave_divergente', '1 numero fora da chave');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    replace(v_xml1, 'NFe' || v_key1, 'NFe' || left(v_key1, 43) || ((right(v_key1, 1)::int + 1) % 10))),
    'SMARTFLOW_NFE_KEY_INVALID', '1 digito errado no XML');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    pg_temp.sf_xml(v_key1, v_sender_cnpj, v_recipient_cnpj, null, '100', 1, '1', '55', pg_temp.sf_key(v_sender_cnpj, 9))),
    'SMARTFLOW_NFE_XML_INVALID:protocolo_de_outra_nota', '1 protocolo de outra nota');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    pg_temp.sf_xml(v_key1, v_sender_cnpj, v_recipient_cnpj, null, '302')), 'SMARTFLOW_NFE_DENIED', '1 denegada');
  perform pg_temp.sf_raises(format('select private.smartflow_parse_nfe_xml(%L)',
    pg_temp.sf_xml(v_key1, v_sender_cnpj, v_recipient_cnpj, null, '204')), 'SMARTFLOW_NFE_NOT_AUTHORIZED:204', '1 rejeitada');

  -- Cliente de teste --------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-nfe-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_viewer, v_roleless, v_outsider, v_driver_user]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono NF-e', 'SmartFlow NF-e Ltda', null, v_emitter_cnpj, 'sf-nfe-sql',
    'SmartFlow NF-e', 'sf-nfe-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  select p.tenant_id into v_other_tenant
  from private.provision_tenant(
    v_outsider, 'Outro Dono', 'Outra Transportadora Ltda', null, '99887766000105', 'sf-nfe-outro',
    'Outra', 'sf-nfe-outro', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_other_tenant, 'tms', true, v_platform);
  for v_member in
    select * from (values (v_operator, 'DISPATCHER'), (v_viewer, 'VIEWER'), (v_roleless, null))
      as m(user_id, role_code)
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
  update public.profiles set full_name = 'Operadora Conferente' where id = v_operator;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', v_sender_cnpj, 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', v_recipient_cnpj, 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership, auth_user_id)
    values (v_driver, v_tenant, 'Motorista Um', 'propria', null),
           (v_driver2, v_tenant, 'Motorista Dois', 'propria', v_driver_user);
  insert into public.vehicles (id, tenant_id, plate, type, ownership)
    values (v_vehicle, v_tenant, 'NFE1A23', 'CAVALO TRATOR', 'propria'),
           (v_vehicle2, v_tenant, 'NFE2B34', 'CAVALO TRATOR', 'propria');
  insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
    state_registration, tax_regime, rntrc, address_street, address_number, address_district,
    postal_code, ibge_city_code)
  values (v_workspace, v_tenant, v_emitter_cnpj, 'SmartFlow NF-e Ltda', '271234567', '3', '12345678',
    'Rua do Porto', '200', 'Industrial', '49000000', '2800308');

  perform pg_temp.sf_login(v_owner);
  v_freight := (public.link_vehicle_operation(v_vehicle, v_driver, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_freight2 := (public.link_vehicle_operation(v_vehicle2, v_driver2, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle2, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');

  -- 2. Modulo desligado e permissoes ------------------------------------------------------------------
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'nota-1001.xml', 'application/xml');
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight, v_file, v_xml1),
    'MODULE_DISABLED', '2 modulo desligado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_nfes(%L)', v_freight),
    'MODULE_DISABLED', '2 lista com o modulo desligado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'cfop', '"5353"'),
    'MODULE_DISABLED', '2 rascunho com o modulo desligado', 'authenticated');
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);
  perform public.master_set_tenant_module(v_tenant, 'driver_app', true, v_platform);

  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight, v_file, v_xml1),
    'SMARTFLOW_PERMISSION_DENIED', '2 leitura nao vincula', 'authenticated');
  perform pg_temp.sf_login(v_roleless);
  perform pg_temp.sf_raises(format('select public.get_smartflow_nfes(%L)', v_freight),
    'SMARTFLOW_ACCESS_DENIED', '2 sem cargo nao le', 'authenticated');
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight, v_file, v_xml1),
    'SMARTFLOW_PERMISSION_DENIED', '2 outro cliente', 'authenticated');

  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight,
    jsonb_set(v_file, '{path}', to_jsonb(replace(v_file ->> 'path', v_freight::text, v_freight2::text))), v_xml1),
    'SMARTFLOW_NFE_FILE_INVALID', '2 arquivo na pasta de outro frete', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight,
    jsonb_set(v_file, '{path}', to_jsonb((v_file ->> 'path') || 'x')), v_xml1),
    'SMARTFLOW_NFE_FILE_MISSING', '2 arquivo que nao subiu', 'authenticated');

  -- 3. Falha nao muda nada; XML valido vincula --------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight, v_file,
    replace(v_xml1, '<nNF>1001</nNF>', '<nNF>1002</nNF>')), 'SMARTFLOW_NFE_XML_INVALID', '3 XML errado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L, %L)', v_freight, v_file, v_xml1,
    pg_temp.sf_key(v_sender_cnpj, 77)), 'SMARTFLOW_NFE_KEY_MISMATCH', '3 chave digitada diferente do XML', 'authenticated');
  select count(*) into v_count from public.freight_fiscal_documents where freight_id = v_freight;
  if v_count <> 0 or (select count(*) from public.freight_documents where freight_id = v_freight) <> 0
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'AGUARDANDO_NOTA'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'NFE_PENDENTE' then
    raise exception 'FALHA 3: falha na conferencia mudou o frete';
  end if;

  set local role authenticated;
  v_result := public.smartflow_link_nfe(v_freight, v_file, v_xml1);
  reset role;
  v_doc1 := (v_result ->> 'documentId')::uuid;
  select * into v_row from public.freight_fiscal_documents where id = v_doc1;
  if v_row.status <> 'em_conferencia' or v_row.access_key <> v_key1 or v_row.number <> '1001'
    or v_row.series <> '1' or v_row.issuer_cnpj <> v_sender_cnpj or v_row.environment <> 'producao'
    or v_row.protocol <> '128260000000001' or v_row.xml_storage_path <> v_file ->> 'path'
    or v_row.pdf_storage_path is not null
    or v_row.xml_sha256 <> encode(sha256(convert_to(v_xml1, 'UTF8')), 'hex')
    or v_row.metadata ->> 'formato' <> 'xml' or v_row.metadata ->> 'chave_origem' <> 'xml'
    or v_row.metadata -> 'nfe' -> 'items' -> 'main' ->> 'description' <> 'CALCARIO'
    or v_row.created_by <> v_operator or v_row.provider <> 'upload' then
    raise exception 'FALHA 3: documento vinculado %', to_jsonb(v_row);
  end if;
  -- Um anexo so, sem o espelho da Onda 1 criar outra NF-e.
  select count(*) into v_count from public.freight_fiscal_documents where freight_id = v_freight;
  if v_count <> 1 then raise exception 'FALHA 3: % documentos fiscais, esperado 1', v_count; end if;
  select * into v_row from public.freight_documents where id = (select source_document_id from public.freight_fiscal_documents where id = v_doc1);
  if v_row.kind <> 'nota_fiscal' or v_row.status <> 'em-conferencia' or v_row.source <> 'gestao_central'
    or v_row.vehicle_id <> v_vehicle or v_row.storage_path <> v_file ->> 'path' then
    raise exception 'FALHA 3: anexo do frete %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'NFE_EM_CONFERENCIA'
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'NOTA_EM_CONFERENCIA'
    or v_result ->> 'stage' <> 'NOTA_EM_CONFERENCIA' then
    raise exception 'FALHA 3: microstatus ou etapa depois do vinculo';
  end if;
  if not exists (select 1 from public.fleet_events where vehicle_id = v_vehicle
      and freight_stage = 'NOTA_EM_CONFERENCIA' and description = 'NF-e anexada para conferência.') then
    raise exception 'FALHA 3: etapa sem evento da frota';
  end if;
  select * into v_row from public.freight_document_events where document_id = v_doc1 and event_type = 'nfe.em_conferencia';
  if not found or v_row.actor_user_id <> v_operator or v_row.actor_label <> 'Operadora Conferente'
    or v_row.details ->> 'chave' <> v_key1 or v_row.details ->> 'formato' <> 'xml'
    or v_row.details ->> 'arquivo' <> 'nota-1001.xml' then
    raise exception 'FALHA 3: evento do vinculo %', to_jsonb(v_row);
  end if;
  if current_setting('smartflow.skip_mirror', true) = 'on' then
    raise exception 'FALHA 3: trava do espelho ficou ligada';
  end if;

  -- 4. Duplicidade --------------------------------------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight, v_file, v_xml1),
    'SMARTFLOW_NFE_FILE_IN_USE', '4 mesmo arquivo', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, %L)', v_freight,
    pg_temp.sf_upload(v_tenant, v_freight, 'de-novo.xml', 'text/xml'), v_xml1),
    'SMARTFLOW_NFE_DUPLICATE', '4 mesma NF-e no frete', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, null, %L)', v_freight2,
    pg_temp.sf_upload(v_tenant, v_freight2, 'foto.jpg', 'image/jpeg'), v_key1),
    'SMARTFLOW_NFE_IN_OTHER_FREIGHT:NFE1A23', '4 NF-e em outro frete ativo', 'authenticated');

  -- 5. PDF ou foto: chave digitada --------------------------------------------------------------------
  v_key2 := pg_temp.sf_key(v_sender_cnpj, 1002);
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'danfe-1002.pdf', 'application/pdf');
  set local role authenticated;
  v_result := public.smartflow_link_nfe(v_freight, v_file);
  reset role;
  v_doc2 := (v_result ->> 'documentId')::uuid;
  select * into v_row from public.freight_fiscal_documents where id = v_doc2;
  if v_row.access_key is not null or v_row.pdf_storage_path <> v_file ->> 'path' or v_row.xml_storage_path is not null
    or v_row.metadata ->> 'formato' <> 'pdf' or v_row.status <> 'em_conferencia' then
    raise exception 'FALHA 5: PDF sem chave %', to_jsonb(v_row);
  end if;
  if not (v_result -> 'checks') @> '[{"code": "sem_chave", "level": "erro"}]'::jsonb then
    raise exception 'FALHA 5: conferencia sem a falta da chave %', v_result -> 'checks';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L)', v_doc2, 'aprovar'),
    'SMARTFLOW_NFE_CHECK_FAILED:sem_chave', '5 aprovar sem chave', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_nfe_key(%L, %L)', v_doc2, left(v_key2, 43) || '0'),
    'SMARTFLOW_NFE_KEY_INVALID', '5 chave com digito errado', 'authenticated');
  if right(v_key2, 1) = '0' then
    raise exception 'FALHA 5: escolha outra NF-e para o teste do digito';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_set_nfe_key(%L, %L)', v_doc2, pg_temp.sf_key(v_sender_cnpj, 1002, '65')),
    'SMARTFLOW_NFE_MODEL_INVALID', '5 chave de NFC-e', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_nfe_key(%L, %L)', v_doc2, v_key1),
    'SMARTFLOW_NFE_DUPLICATE', '5 chave de outra NF-e do frete', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_nfe_key(%L, %L)', v_doc1, v_key2),
    'SMARTFLOW_NFE_KEY_FROM_XML', '5 trocar chave lida do XML', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_set_nfe_key(v_doc2, ' ' || substr(v_key2, 1, 4) || ' ' || substr(v_key2, 5) || ' ');
  reset role;
  select * into v_row from public.freight_fiscal_documents where id = v_doc2;
  if v_row.access_key <> v_key2 or v_row.number <> '1002' or v_row.series <> '1'
    or v_row.issuer_cnpj <> v_sender_cnpj or v_row.metadata ->> 'chave_origem' <> 'digitada' then
    raise exception 'FALHA 5: chave digitada %', to_jsonb(v_row);
  end if;
  if not exists (select 1 from public.freight_document_events where document_id = v_doc2
      and event_type = 'nfe.chave_informada' and details ->> 'chave' = v_key2 and actor_user_id = v_operator) then
    raise exception 'FALHA 5: evento da chave digitada';
  end if;

  -- 6. Conferencia: avisos pedem confirmacao, quem aprovou fica registrado --------------------------
  -- NF-e de outro emitente, com outra transportadora e de homologacao.
  v_key3 := pg_temp.sf_key('98765432000198', 55);
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'nota-55.xml', 'application/xml');
  set local role authenticated;
  v_result := public.smartflow_link_nfe(v_freight, v_file,
    pg_temp.sf_xml(v_key3, '98765432000198', v_recipient_cnpj, '99887766000105', '100', 2));
  reset role;
  v_doc3 := (v_result ->> 'documentId')::uuid;
  select coalesce(jsonb_agg(c ->> 'code' order by c ->> 'code'), '[]'::jsonb) into v_json
  from jsonb_array_elements(v_result -> 'checks') c;
  if v_json <> '["homologacao", "remetente_divergente", "transportadora_divergente"]'::jsonb then
    raise exception 'FALHA 6: avisos %', v_result -> 'checks';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L)', v_doc3, 'aprovar'),
    'SMARTFLOW_NFE_WARNINGS_UNCONFIRMED', '6 aprovar sem confirmar avisos', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L, null, true, %L)', v_doc3, 'aprovar', 'aprovada'),
    'SMARTFLOW_NFE_STATUS_CHANGED', '6 tela desatualizada', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L)', v_doc3, 'liberar'),
    'SMARTFLOW_NFE_DECISION_INVALID', '6 decisao invalida', 'authenticated');
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L, null, true)', v_doc3, 'aprovar'),
    'SMARTFLOW_PERMISSION_DENIED', '6 leitura nao aprova', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.smartflow_review_nfe(v_doc3, 'aprovar', 'Nota do fornecedor do cliente.', true, 'em_conferencia');
  reset role;
  select * into v_row from public.freight_fiscal_documents where id = v_doc3;
  if v_row.status <> 'aprovada' or v_row.reviewed_by <> v_operator or v_row.reviewed_at is null
    or v_row.review_reason <> 'Nota do fornecedor do cliente.'
    or jsonb_array_length(v_row.metadata -> 'avisos_confirmados') <> 3 then
    raise exception 'FALHA 6: aprovacao %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_doc3 and event_type = 'nfe.aprovada';
  if not found or v_row.actor_label <> 'Operadora Conferente' or v_row.from_status <> 'em_conferencia'
    or jsonb_array_length(v_row.details -> 'avisos') <> 3 or v_row.message <> 'Nota do fornecedor do cliente.' then
    raise exception 'FALHA 6: evento da aprovacao %', to_jsonb(v_row);
  end if;
  if (select status from public.freight_documents where id = (select source_document_id from public.freight_fiscal_documents where id = v_doc3)) <> 'aprovado' then
    raise exception 'FALHA 6: anexo nao ficou aprovado';
  end if;

  -- 7. Varias NF-e: o frete so passa quando todas estao aprovadas -------------------------------------
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'NFE_EM_CONFERENCIA'
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'NOTA_EM_CONFERENCIA' then
    raise exception 'FALHA 7: com NF-e em conferencia o frete avancou';
  end if;
  set local role authenticated;
  perform public.smartflow_review_nfe(v_doc1, 'aprovar');
  v_result := public.smartflow_review_nfe(v_doc2, 'aprovar');
  reset role;
  if (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'CTE_PENDENTE'
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'NOTA_APROVADA_AG_CTE'
    or (select status from public.vehicles where id = v_vehicle) <> 'aguardando-cte'
    or v_result ->> 'stage' <> 'NOTA_APROVADA_AG_CTE' then
    raise exception 'FALHA 7: todas aprovadas e o frete nao liberou o CT-e';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L)', v_doc1, 'aprovar'),
    'SMARTFLOW_NFE_STATUS_CHANGED', '7 aprovar duas vezes', 'authenticated');

  -- 8. Reprovar exige motivo e segura o CT-e; o reenvio substitui e guarda a anterior ---------------
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L, %L)', v_doc2, 'reprovar', ' curto '),
    'SMARTFLOW_NFE_REASON_REQUIRED', '8 motivo curto', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L, %L)', v_doc2, 'reprovar', repeat('x', 501)),
    'SMARTFLOW_NFE_REASON_TOO_LONG', '8 motivo longo', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_review_nfe(v_doc2, 'reprovar', 'Foto ilegível, peso não confere.');
  reset role;
  if (select status from public.freight_fiscal_documents where id = v_doc2) <> 'reprovada'
    or (select review_reason from public.freight_fiscal_documents where id = v_doc2) <> 'Foto ilegível, peso não confere.'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'NFE_REPROVADA'
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'AGUARDANDO_NOTA'
    or (select status from public.freight_documents where id = (select source_document_id from public.freight_fiscal_documents where id = v_doc2)) <> 'rejeitado' then
    raise exception 'FALHA 8: reprovacao nao segurou o frete';
  end if;
  select * into v_row from public.freight_document_events where document_id = v_doc2 and event_type = 'nfe.reprovada';
  if not found or v_row.message <> 'Foto ilegível, peso não confere.' or v_row.actor_user_id <> v_operator
    or v_row.details ->> 'motivo' <> 'Foto ilegível, peso não confere.' or v_row.from_status <> 'aprovada' then
    raise exception 'FALHA 8: evento da reprovacao %', to_jsonb(v_row);
  end if;
  -- O motivo nao vaza para o evento de microstatus da mesma transacao.
  if exists (select 1 from public.freight_document_events where freight_id = v_freight
      and event_type = 'microstatus.alterado' and message is not null) then
    raise exception 'FALHA 8: microstatus com mensagem';
  end if;
  if not exists (select 1 from public.fleet_events where vehicle_id = v_vehicle and freight_stage = 'AGUARDANDO_NOTA'
      and description = 'NF-e reprovada: Foto ilegível, peso não confere.') then
    raise exception 'FALHA 8: etapa sem o motivo';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L)', v_doc2, 'aprovar'),
    'SMARTFLOW_NFE_STATUS_CHANGED', '8 aprovar reprovada', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, null, null, %L)', v_freight,
    pg_temp.sf_upload(v_tenant, v_freight, 'x.pdf', 'application/pdf'), v_doc1),
    'SMARTFLOW_NFE_REPLACE_INVALID', '8 substituir aprovada', 'authenticated');
  -- Reenvio com o XML da mesma NF-e (mesma chave): substitui a reprovada.
  v_file := pg_temp.sf_upload(v_tenant, v_freight, 'nota-1002.xml', 'application/xml');
  set local role authenticated;
  v_result := public.smartflow_link_nfe(v_freight, v_file, pg_temp.sf_xml(v_key2, v_sender_cnpj, v_recipient_cnpj), null, v_doc2);
  reset role;
  v_doc4 := (v_result ->> 'documentId')::uuid;
  if (select replaces_document_id from public.freight_fiscal_documents where id = v_doc4) <> v_doc2
    or (select status from public.freight_fiscal_documents where id = v_doc2) <> 'reprovada'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'NFE_EM_CONFERENCIA'
    or (select freight_stage from public.vehicles where id = v_vehicle) <> 'NOTA_EM_CONFERENCIA' then
    raise exception 'FALHA 8: reenvio';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L, null, null, %L)', v_freight,
    pg_temp.sf_upload(v_tenant, v_freight, 'y.pdf', 'application/pdf'), v_doc2),
    'SMARTFLOW_NFE_REPLACE_INVALID', '8 substituir de novo a mesma', 'authenticated');
  set local role authenticated;
  v_list := public.get_smartflow_nfes(v_freight);
  reset role;
  if jsonb_array_length(v_list -> 'documents') <> 4 or v_list ->> 'stream' <> 'em_conferencia'
    or (v_list ->> 'locked')::boolean
    or not exists (select 1 from jsonb_array_elements(v_list -> 'documents') d
      where d ->> 'id' = v_doc2::text and d ->> 'replacedById' = v_doc4::text and not (d ->> 'live')::boolean
        and d ->> 'reviewedBy' = 'Operadora Conferente' and d ->> 'reviewReason' = 'Foto ilegível, peso não confere.')
    or not exists (select 1 from jsonb_array_elements(v_list -> 'documents') d
      where d ->> 'id' = v_doc1::text and d -> 'file' ->> 'name' = 'nota-1001.xml' and d ->> 'format' = 'xml') then
    raise exception 'FALHA 8: lista de NF-e %', v_list;
  end if;
  set local role authenticated;
  perform public.smartflow_review_nfe(v_doc4, 'aprovar');
  reset role;

  -- 9. CT-e enviado trava as NF-e; rejeitado libera ----------------------------------------------------
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference)
  values (v_tenant, v_freight, 'cte', 'processando', 'focus_nfe', 'CTEQA0001') returning id into v_cte;
  perform pg_temp.sf_raises(format('select public.smartflow_review_nfe(%L, %L, %L)', v_doc1, 'reprovar', 'Motivo qualquer longo'),
    'SMARTFLOW_NFE_LOCKED', '9 reprovar com CT-e enviado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_unlink_nfe(%L, %L)', v_doc1, 'Motivo qualquer longo'),
    'SMARTFLOW_NFE_LOCKED', '9 remover com CT-e enviado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L)', v_freight,
    pg_temp.sf_upload(v_tenant, v_freight, 'z.pdf', 'application/pdf')),
    'SMARTFLOW_NFE_LOCKED', '9 NF-e nova com CT-e enviado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'cfop', '"6353"'),
    'SMARTFLOW_DRAFT_LOCKED', '9 rascunho do CT-e enviado', 'authenticated');
  update public.freight_fiscal_documents set status = 'rejeitado' where id = v_cte;

  -- 10. Remover do frete exige motivo -------------------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_unlink_nfe(%L, %L)', v_doc3, 'curto'),
    'SMARTFLOW_NFE_REASON_REQUIRED', '10 motivo curto', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_unlink_nfe(v_doc3, 'Nota de outra carga, veio por engano.');
  reset role;
  if (select status from public.freight_fiscal_documents where id = v_doc3) <> 'cancelada'
    or (select cancelled_at from public.freight_fiscal_documents where id = v_doc3) is null
    or (select status from public.freight_documents where id = (select source_document_id from public.freight_fiscal_documents where id = v_doc3)) <> 'excluido'
    or not exists (select 1 from public.freight_document_events where document_id = v_doc3
      and event_type = 'nfe.cancelada' and message = 'Nota de outra carga, veio por engano.') then
    raise exception 'FALHA 10: remocao';
  end if;
  -- Depois de removida, a chave fica livre para outro frete.
  v_file := pg_temp.sf_upload(v_tenant, v_freight2, 'nota-55.xml', 'application/xml');
  set local role authenticated;
  perform public.smartflow_link_nfe(v_freight2, v_file,
    pg_temp.sf_xml(v_key3, '98765432000198', v_recipient_cnpj, null, '100', 2));
  reset role;
  perform pg_temp.sf_raises(format('select public.smartflow_unlink_nfe(%L, %L)', v_doc3, 'Motivo qualquer longo'),
    'SMARTFLOW_NFE_STATUS_CHANGED', '10 remover duas vezes', 'authenticated');

  -- 11. Rascunho: AUTO, MANUAL e OVERRIDE, sem mexer no cadastro mestre --------------------------------
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'cfop', '"6353"'),
    'SMARTFLOW_PERMISSION_DENIED', '11 leitura nao altera', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'nfe', 'cfop', '"6353"'),
    'SMARTFLOW_DRAFT_DOC_INVALID', '11 documento invalido', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'Remetente Nome', '"x"'),
    'SMARTFLOW_DRAFT_FIELD_INVALID', '11 campo invalido', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'remetente.nome', '{"a": {"b": 1}}'),
    'SMARTFLOW_DRAFT_VALUE_INVALID', '11 valor aninhado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight, 'cte', 'remetente.nome', to_jsonb(repeat('x', 501))),
    'SMARTFLOW_DRAFT_VALUE_INVALID', '11 texto longo', 'authenticated');

  set local role authenticated;
  -- OVERRIDE: havia valor automatico.
  v_result := public.smartflow_set_draft_field(v_freight, 'cte', 'remetente.nome', '"Pedreira Filial Norte"',
    '"Pedreira Remetente"', 'Nome do remetente');
  -- MANUAL: nao havia valor automatico.
  perform public.smartflow_set_draft_field(v_freight, 'mdfe', 'seguro.apolice', '"AP-2026-001"', null, 'Apólice');
  -- Municipio vai como objeto.
  perform public.smartflow_set_draft_field(v_freight, 'cte', 'municipio_fim',
    '{"code": "4113700", "name": "Londrina", "uf": "PR"}', '{"code": "4106902", "name": "Curitiba", "uf": "PR"}', 'Município de fim');
  -- Igual ao automatico: nao vira troca.
  v_json := public.smartflow_set_draft_field(v_freight, 'cte', 'cfop', '"6353"', '"6353"', 'CFOP');
  reset role;
  if v_result -> 'fields' -> 'remetente.nome' ->> 'origin' <> 'override'
    or v_result -> 'fields' -> 'remetente.nome' ->> 'value' <> 'Pedreira Filial Norte'
    or v_result -> 'fields' -> 'remetente.nome' ->> 'autoValue' <> 'Pedreira Remetente'
    or (v_result -> 'fields' -> 'remetente.nome' ->> 'by')::uuid <> v_operator
    or v_result -> 'fields' -> 'remetente.nome' ->> 'byLabel' <> 'Operadora Conferente'
    or (v_json ->> 'changed')::boolean or v_json -> 'fields' ? 'cfop' then
    raise exception 'FALHA 11: override %', v_result;
  end if;
  if (select fields -> 'seguro.apolice' ->> 'origin' from public.freight_document_drafts where freight_id = v_freight and doc_type = 'mdfe') <> 'manual'
    or (select fields -> 'municipio_fim' -> 'value' ->> 'code' from public.freight_document_drafts where freight_id = v_freight and doc_type = 'cte') <> '4113700' then
    raise exception 'FALHA 11: manual ou municipio';
  end if;
  -- Cadastro mestre intacto.
  if (select name from public.senders where id = v_sender) <> 'Pedreira Remetente'
    or (select cnpj from public.senders where id = v_sender) <> v_sender_cnpj then
    raise exception 'FALHA 11: override mexeu no cadastro do remetente';
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_freight
    and event_type = 'rascunho.campo_alterado' and details ->> 'campo' = 'remetente.nome';
  if not found or v_row.doc_type <> 'cte' or v_row.details ->> 'antes' <> 'Pedreira Remetente'
    or v_row.details ->> 'depois' <> 'Pedreira Filial Norte' or v_row.details ->> 'origem' <> 'override'
    or v_row.from_status <> 'auto' or v_row.to_status <> 'override' or v_row.actor_user_id <> v_operator then
    raise exception 'FALHA 11: evento do override %', to_jsonb(v_row);
  end if;
  -- Mudar de novo grava o valor anterior digitado; voltar ao automatico registra a volta.
  set local role authenticated;
  perform public.smartflow_set_draft_field(v_freight, 'cte', 'remetente.nome', '"Pedreira Filial Sul"',
    '"Pedreira Remetente"', 'Nome do remetente');
  v_json := public.smartflow_set_draft_field(v_freight, 'cte', 'remetente.nome', null, '"Pedreira Remetente"', 'Nome do remetente');
  reset role;
  if v_json -> 'fields' ? 'remetente.nome' or not (v_json ->> 'changed')::boolean then
    raise exception 'FALHA 11: restaurar %', v_json;
  end if;
  if not exists (select 1 from public.freight_document_events where freight_id = v_freight
      and event_type = 'rascunho.campo_alterado' and details ->> 'antes' = 'Pedreira Filial Norte'
      and details ->> 'depois' = 'Pedreira Filial Sul')
    or not exists (select 1 from public.freight_document_events where freight_id = v_freight
      and event_type = 'rascunho.campo_restaurado' and details ->> 'antes' = 'Pedreira Filial Sul'
      and details ->> 'depois' = 'Pedreira Remetente' and to_status = 'auto') then
    raise exception 'FALHA 11: historico do campo';
  end if;
  -- O navegador nao grava o rascunho direto.
  perform pg_temp.sf_raises(format('update public.freight_document_drafts set fields = %L where freight_id = %L', '{}', v_freight),
    '42501', '11 update direto', 'authenticated');

  -- 12. Contexto do rascunho e RLS -------------------------------------------------------------------
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_json := public.get_smartflow_document_context(v_freight);
  select count(*) into v_count from public.freight_document_drafts where freight_id = v_freight;
  reset role;
  if v_count <> 2 or jsonb_array_length(v_json -> 'nfes') <> 2
    or v_json -> 'drafts' -> 'mdfe' -> 'seguro.apolice' ->> 'value' <> 'AP-2026-001'
    or not (v_json -> 'editable' ->> 'cte')::boolean
    or v_json -> 'operation' ->> 'active' <> 'true'
    or v_json -> 'sender' ->> 'name' <> 'Pedreira Remetente'
    or v_json -> 'freight' ->> 'paymentType' <> 'FOB'
    or not exists (select 1 from jsonb_array_elements(v_json -> 'documents') d where d ->> 'docType' = 'cte' and d ->> 'status' = 'rejeitado') then
    raise exception 'FALHA 12: contexto %', v_json;
  end if;
  perform pg_temp.sf_login(v_outsider);
  set local role authenticated;
  select count(*) into v_count from public.freight_document_drafts where tenant_id = v_tenant;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 12: outro cliente ve o rascunho'; end if;
  perform pg_temp.sf_raises(format('select public.get_smartflow_document_context(%L)', v_freight),
    'SMARTFLOW_ACCESS_DENIED', '12 outro cliente le o contexto', 'authenticated');

  -- 13. O app do motorista envia a nota: vira NF-e em conferencia e o caminhao nao pula o CT-e (D42) --
  if (select freight_stage from public.vehicles where id = v_vehicle2) <> 'NOTA_EM_CONFERENCIA' then
    raise exception 'FALHA 13: etapa antes do app %', (select freight_stage from public.vehicles where id = v_vehicle2);
  end if;
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  perform public.driver_app_register_document('nota_fiscal', 'foto.jpg', 'image/jpeg', 2048,
    'freight-documents', v_tenant || '/' || v_freight2 || '/nota_fiscal/foto-app.jpg');
  reset role;
  select count(*) into v_count from public.freight_fiscal_documents
  where freight_id = v_freight2 and doc_type = 'nfe' and provider = 'upload' and metadata ->> 'origem' = 'motorista_app'
    and status = 'em_conferencia';
  if v_count <> 1 then raise exception 'FALHA 13: espelho do app parou (% NF-e)', v_count; end if;
  select freight_stage, status, vehicle_situation into v_row from public.vehicles where id = v_vehicle2;
  if v_row.freight_stage <> 'NOTA_EM_CONFERENCIA' or v_row.status <> 'parado-aguardando-carga'
    or v_row.vehicle_situation <> 'parado' then
    raise exception 'FALHA 13: o app do motorista pulou a conferencia %', to_jsonb(v_row);
  end if;
  if not exists (select 1 from public.fleet_events where vehicle_id = v_vehicle2
      and event_type = 'driver_invoice_sent' and freight_stage = 'NOTA_EM_CONFERENCIA') then
    raise exception 'FALHA 13: evento do app com a etapa errada';
  end if;
  -- O arraste do quadro tambem nao pula a conferencia; sem o SmartFlow ligado, nada muda.
  perform pg_temp.sf_login(v_owner);
  perform public.set_vehicle_status(v_vehicle2, 'aguardando-cte', 'Operador', 'Arrastou.', 'NOTA_APROVADA_AG_CTE');
  if (select freight_stage from public.vehicles where id = v_vehicle2) <> 'NOTA_EM_CONFERENCIA' then
    raise exception 'FALHA 13: arraste pulou a conferencia';
  end if;
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.sf_login(v_owner);
  perform public.set_vehicle_status(v_vehicle2, 'aguardando-cte', 'Operador', 'Sem SmartFlow.', 'NOTA_APROVADA_AG_CTE');
  if (select freight_stage from public.vehicles where id = v_vehicle2) <> 'NOTA_APROVADA_AG_CTE' then
    raise exception 'FALHA 13: trava agiu com o modulo desligado';
  end if;
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  -- 14. Frete encerrado nao recebe NF-e nem rascunho -----------------------------------------------------
  update public.freights set lifecycle_status = 'completed', completed_at = now() where id = v_freight2;
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_link_nfe(%L, %L)', v_freight2,
    pg_temp.sf_upload(v_tenant, v_freight2, 'w.pdf', 'application/pdf')),
    'SMARTFLOW_NFE_FREIGHT_CLOSED', '14 frete encerrado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_set_draft_field(%L, %L, %L, %L)', v_freight2, 'cte', 'cfop', '"5353"'),
    'SMARTFLOW_DRAFT_FREIGHT_CLOSED', '14 rascunho de frete encerrado', 'authenticated');

  raise notice 'smartflow_nfe_review: OK';
end;
$$;

rollback;
