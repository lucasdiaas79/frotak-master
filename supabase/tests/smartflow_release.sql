-- SmartFlow documental, Onda 7 (202612310002): liberação da viagem. Pacote documental só com os
-- documentos vigentes do frete (37), versão nova quando eles mudam, App Motorista que lê, abre e
-- confirma só o pacote do frete dele (38), regra de liberação no banco para toda saída para a
-- Descarga, com a exceção autorizada que vale uma vez (39), entrega registrada pela expedição (D16)
-- e conciliação manual com fonte, motivo, anexo e o antes e o depois (40). Roda numa transação e
-- desfaz tudo.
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

-- Mensagem completa da recusa (para conferir o motivo que o operador e o motorista leem).
create function pg_temp.sf_error(p_sql text, p_role text default null) returns text
language plpgsql as $$
declare
  v_message text;
begin
  begin
    if p_role is not null then
      execute format('set local role %I', p_role);
    end if;
    execute p_sql;
    raise exception 'SF_SEM_ERRO';
  exception when others then
    v_message := sqlerrm;
  end;
  return v_message;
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
create function pg_temp.sf_fiscal(p_tenant uuid, p_freight uuid, p_tag text, p_cnpj text, p_number integer,
  p_mdfe_status text default 'autorizado')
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
    reference, number, series, access_key, protocol, authorized_at, pdf_storage_path, last_error_code,
    last_error_kind, last_error_message)
  values (v_mdfe, p_tenant, p_freight, 'mdfe', p_mdfe_status, 'focus_nfe', 'homologacao', 'MDFE' || p_tag,
    case when p_mdfe_status = 'autorizado' then p_number::text end, '1',
    case when p_mdfe_status = 'autorizado' then pg_temp.sf_key(p_cnpj, p_number, '58') end,
    case when p_mdfe_status = 'autorizado' then '9352600000' || lpad(p_number::text, 5, '0') end,
    case when p_mdfe_status = 'autorizado' then now() end,
    case when p_mdfe_status = 'autorizado' then pg_temp.sf_object(p_tenant || '/' || p_freight || '/mdfe/' || v_mdfe
      || '/damdfe-MDFE' || p_tag || '.pdf', 'application/pdf') end,
    case when p_mdfe_status = 'rejeitado' then '611' end,
    case when p_mdfe_status = 'rejeitado' then 'negocio' end,
    case when p_mdfe_status = 'rejeitado' then 'Rejeição: Existe MDF-e não encerrado para esta placa' end);
end;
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
  v_operator uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_driver_user uuid := gen_random_uuid();
  v_driver2_user uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_membership uuid;
  v_member record;
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_vehicle uuid := gen_random_uuid();
  v_vehicle2 uuid := gen_random_uuid();
  v_vehicle3 uuid := gen_random_uuid();
  v_vehicle4 uuid := gen_random_uuid();
  v_vehicle5 uuid := gen_random_uuid();
  v_driver uuid := gen_random_uuid();
  v_driver2 uuid := gen_random_uuid();
  v_driver3 uuid := gen_random_uuid();
  v_driver4 uuid := gen_random_uuid();
  v_driver5 uuid := gen_random_uuid();
  v_freight uuid;
  v_freight2 uuid;
  v_freight3 uuid;
  v_freight4 uuid;
  v_freight5 uuid;
  v_emitter_cnpj constant text := '11222333000181';
  v_sender_cnpj constant text := '44555666000181';
  v_recipient_cnpj constant text := '32165498000139';
  v_result jsonb;
  v_trip jsonb;
  v_package uuid;
  v_package2 uuid;
  v_cte uuid;
  v_mdfe uuid;
  v_row record;
  v_count integer;
  v_text text;
  v_path text;
  v_when timestamptz;
begin
  -- Cliente de teste ------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-lib-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_manager, v_viewer]) u;
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  values (v_driver_user, 'authenticated', 'authenticated', '5579990000001@driver.frotak.local', now(), now()),
         (v_driver2_user, 'authenticated', 'authenticated', '5579990000002@driver.frotak.local', now(), now());
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono Liberação', 'SmartFlow Liberação Ltda', null, v_emitter_cnpj, 'sf-lib-sql',
    'SmartFlow Liberação', 'sf-lib-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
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
  update public.profiles set full_name = 'Operadora Liberação' where id = v_operator;
  update public.profiles set full_name = 'Gestor Liberação' where id = v_manager;
  update public.profiles set full_name = 'Dono Liberação' where id = v_owner;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', v_sender_cnpj, 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', v_recipient_cnpj, 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  -- Motorista Um e Dois têm o App Motorista; Três, Quatro e Cinco não.
  insert into public.drivers (id, tenant_id, name, ownership, auth_user_id)
    values (v_driver, v_tenant, 'Motorista Um', 'propria', v_driver_user),
           (v_driver2, v_tenant, 'Motorista Dois', 'propria', v_driver2_user),
           (v_driver3, v_tenant, 'Motorista Três', 'propria', null),
           (v_driver4, v_tenant, 'Motorista Quatro', 'propria', null),
           (v_driver5, v_tenant, 'Motorista Cinco', 'propria', null);
  insert into public.vehicles (id, tenant_id, plate, type, ownership)
    values (v_vehicle, v_tenant, 'LIB1A11', 'CAVALO TRATOR', 'propria'),
           (v_vehicle2, v_tenant, 'LIB2B22', 'CAVALO TRATOR', 'propria'),
           (v_vehicle3, v_tenant, 'LIB3C33', 'CAVALO TRATOR', 'propria'),
           (v_vehicle4, v_tenant, 'LIB4D44', 'CAVALO TRATOR', 'propria'),
           (v_vehicle5, v_tenant, 'LIB5E55', 'CAVALO TRATOR', 'propria');

  perform pg_temp.sf_login(v_owner);
  v_freight := (public.link_vehicle_operation(v_vehicle, v_driver, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_freight2 := (public.link_vehicle_operation(v_vehicle2, v_driver3, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_freight3 := (public.link_vehicle_operation(v_vehicle3, v_driver4, null, null,
    v_sender, v_recipient, v_product, 2900, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_freight4 := (public.link_vehicle_operation(v_vehicle4, v_driver5, null, null,
    v_sender, v_recipient, v_product, 3100, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_freight5 := (public.link_vehicle_operation(v_vehicle5, v_driver2, null, null,
    v_sender, v_recipient, v_product, 3300, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle2, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle3, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle5, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');

  -- 1. Módulo desligado: a regra não existe e as funções recusam ------------------------------------
  perform public.set_vehicle_status(v_vehicle4, 'rota-descarregar', 'Operador', 'Saiu sem SmartFlow.', 'EM_ROTA_ENTREGA');
  if (select freight_stage from public.vehicles where id = v_vehicle4) <> 'EM_ROTA_ENTREGA'
    or exists (select 1 from public.freight_document_events where freight_id = v_freight4 and event_type like 'liberacao.%') then
    raise exception 'FALHA 1: módulo desligado segurou a viagem';
  end if;
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.get_smartflow_trip(%L)', v_freight),
    'MODULE_DISABLED', '1 leitura com o módulo desligado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L)', v_freight),
    'MODULE_DISABLED', '1 envio com o módulo desligado', 'authenticated');
  perform pg_temp.sf_login(v_driver_user);
  perform pg_temp.sf_raises('select public.get_driver_smartflow_package()', 'MODULE_DISABLED', '1 app sem o driver_app', 'authenticated');
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'driver_app', true, v_platform);
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if v_result <> '{"enabled": false}'::jsonb then
    raise exception 'FALHA 1: app com o SmartFlow desligado %', v_result;
  end if;

  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  -- Frete que já estava na Descarga quando o módulo ligou segue a viagem (Descarga -> Descarga).
  perform pg_temp.sf_login(v_operator);
  perform public.set_vehicle_status(v_vehicle4, 'parado-descarregando', 'Operador', 'Chegou.', 'ENTREGUE_AG_FINALIZACAO');
  if (select freight_stage from public.vehicles where id = v_vehicle4) <> 'ENTREGUE_AG_FINALIZACAO' then
    raise exception 'FALHA 1: viagem em andamento travou ao ligar o módulo';
  end if;

  -- 2. Sem documentos: o pacote não sai e a viagem não é liberada (37, 39) ---------------------------
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L)', v_freight),
    'SMARTFLOW_PERMISSION_DENIED', '2 leitura não envia', 'authenticated');
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight);
  reset role;
  if pg_temp.sf_codes(v_trip -> 'release' -> 'blockers') <> 'NFE_PENDENTE,CTE_PENDENTE,CIOT_PENDENTE,MDFE_PENDENTE,PACOTE_NAO_ENVIADO'
    or pg_temp.sf_codes(v_trip -> 'preview' -> 'pendencias') <> 'NFE,CTE,CIOT,MDFE'
    or (v_trip -> 'can' ->> 'send')::boolean or (v_trip -> 'can' ->> 'override')::boolean
    or (v_trip -> 'can' ->> 'reconcile')::boolean or v_trip -> 'packages' <> '[]'::jsonb
    or v_trip -> 'driver' ->> 'name' <> 'Motorista Um' or not (v_trip -> 'driver' ->> 'app')::boolean
    or not (v_trip ->> 'confirmationRequired')::boolean then
    raise exception 'FALHA 2: leitura sem documentos %', v_trip;
  end if;
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight);
  reset role;
  if not (v_trip -> 'can' ->> 'send')::boolean or (v_trip -> 'can' ->> 'override')::boolean
    or (v_trip -> 'can' ->> 'reconcile')::boolean then
    raise exception 'FALHA 2: permissões da operadora %', v_trip -> 'can';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L)', v_freight),
    'SMARTFLOW_PACKAGE_NOT_READY', '2 pacote sem documentos', 'authenticated');
  v_text := pg_temp.sf_error(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle,
    'rota-descarregar', 'Operador', 'Pulou a documentação.', 'EM_ROTA_ENTREGA'), 'authenticated');
  if v_text not like 'SMARTFLOW_RELEASE_BLOCKED: Falta a NF-e da carga.%'
    or v_text not like '%Falta emitir o MDF-e.%' or v_text not like '%O pacote documental ainda não foi enviado ao motorista.%' then
    raise exception 'FALHA 2: motivo da trava %', v_text;
  end if;
  if (select freight_stage from public.vehicles where id = v_vehicle) <> 'AGUARDANDO_NOTA'
    or exists (select 1 from public.freight_driver_packages where freight_id = v_freight) then
    raise exception 'FALHA 2: a recusa mudou o frete';
  end if;

  -- 3. Documentos prontos: pacote com os vigentes, nesta ordem (37) --------------------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_nfe(v_tenant, v_freight, 1001, v_sender_cnpj, v_recipient_cnpj);
  perform pg_temp.sf_fiscal(v_tenant, v_freight, 'LIBUM', v_emitter_cnpj, 501);
  select id into v_cte from public.freight_fiscal_documents where reference = 'CTELIBUM';
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, driver_id, kind, source, file_name,
    storage_bucket, storage_path, mime_type, status)
  values
    (v_tenant, v_vehicle, v_freight, null, 'anexo_frete', 'gestao_central', 'ordem-de-carregamento.pdf',
      'freight-documents', pg_temp.sf_object(v_tenant || '/' || v_freight || '/anexos/ordem.pdf', 'application/pdf'),
      'application/pdf', 'anexado'),
    (v_tenant, v_vehicle, v_freight, null, 'canhoto', 'gestao_central', 'canhoto-antigo.jpg',
      'freight-documents', v_tenant || '/' || v_freight || '/anexos/canhoto.jpg', 'image/jpeg', 'anexado'),
    (v_tenant, v_vehicle, v_freight, null, 'cte', 'gestao_central', 'cte-legado.pdf',
      'freight-documents', v_tenant || '/' || v_freight || '/anexos/cte.pdf', 'application/pdf', 'anexado'),
    (v_tenant, v_vehicle, v_freight, null, 'anexo_frete', 'gestao_central', 'rejeitado.pdf',
      'freight-documents', v_tenant || '/' || v_freight || '/anexos/rejeitado.pdf', 'application/pdf', 'rejeitado');
  if (select freight_stage from public.vehicles where id = v_vehicle) <> 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(v_vehicle, 'aguardando-cte', 'Operador', 'Nota aprovada.', 'NOTA_APROVADA_AG_CTE');
  end if;

  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight);
  reset role;
  if v_trip -> 'preview' -> 'pendencias' <> '[]'::jsonb
    or pg_temp.sf_codes(v_trip -> 'release' -> 'blockers') <> 'PACOTE_NAO_ENVIADO'
    or (select string_agg(i ->> 'kind', ',' order by n) from jsonb_array_elements(v_trip -> 'preview' -> 'items')
        with ordinality as x(i, n)) <> 'dacte,damdfe,ciot,nfe,anexo'
    or v_trip -> 'preview' -> 'items' -> 0 ->> 'label' <> 'DACTE nº 501'
    or v_trip -> 'preview' -> 'items' -> 0 ->> 'storageBucket' <> 'freight-documents'
    or v_trip -> 'preview' -> 'items' -> 0 ->> 'storagePath' not like v_tenant || '/' || v_freight || '/cte/%'
    or v_trip -> 'preview' -> 'items' -> 2 ->> 'label' <> 'CIOT 260000000501'
    or v_trip -> 'preview' -> 'items' -> 2 ->> 'notice' not like 'Pagamento do frete%'
    or v_trip -> 'preview' -> 'items' -> 2 ->> 'detail' not like 'verificador 4321%'
    or v_trip -> 'preview' -> 'items' -> 3 ->> 'label' <> 'NF-e nº 1001'
    or v_trip -> 'preview' -> 'items' -> 4 ->> 'fileName' <> 'ordem-de-carregamento.pdf' then
    raise exception 'FALHA 3: prévia do pacote %', v_trip -> 'preview';
  end if;

  set local role authenticated;
  v_result := public.smartflow_send_driver_package(v_freight, '  Boa viagem, confira o DAMDFE.  ');
  reset role;
  v_package := (v_result ->> 'packageId')::uuid;
  select * into v_row from public.freight_driver_packages where id = v_package;
  if (v_result ->> 'version')::int <> 1 or v_result ->> 'channel' <> 'app' or (v_result ->> 'items')::int <> 5
    or v_row.status <> 'enviado' or v_row.note <> 'Boa viagem, confira o DAMDFE.' or v_row.sent_by <> v_operator
    or v_row.sent_by_label <> 'Operadora Liberação' or jsonb_array_length(v_row.items) <> 5
    or v_row.fingerprint <> v_trip -> 'preview' ->> 'fingerprint' then
    raise exception 'FALHA 3: pacote enviado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_freight and event_type = 'pacote.enviado';
  if v_row.actor_kind <> 'usuario' or v_row.actor_user_id <> v_operator or (v_row.details ->> 'versao')::int <> 1
    or v_row.details ->> 'canal' <> 'app' or (v_row.details ->> 'itens')::int <> 5
    or v_row.details -> 'documentos' ->> 1 <> 'DAMDFE nº 501' or v_row.message <> 'Boa viagem, confira o DAMDFE.' then
    raise exception 'FALHA 3: evento do envio %', to_jsonb(v_row);
  end if;
  -- Documentos prontos e entregues: o caminhão espera o motorista (D4).
  if (select freight_stage from public.vehicles where id = v_vehicle) <> 'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'AGUARDANDO_MOTORISTA'
    or (select driver_package_sent_at from public.freight_smartflow where freight_id = v_freight) is null then
    raise exception 'FALHA 3: etapa depois do envio';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L)', v_freight),
    'SMARTFLOW_PACKAGE_UNCHANGED', '3 mesmo pacote de novo', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L, %L)', v_freight, repeat('x', 501)),
    'SMARTFLOW_PACKAGE_NOTE_TOO_LONG', '3 observação longa', 'authenticated');
  v_text := pg_temp.sf_error(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle,
    'rota-descarregar', 'Operador', 'Saiu sem o motorista confirmar.', 'EM_ROTA_ENTREGA'), 'authenticated');
  if v_text <> 'SMARTFLOW_RELEASE_BLOCKED: O motorista ainda não confirmou o recebimento do pacote (versão 1).' then
    raise exception 'FALHA 3: trava sem a confirmação %', v_text;
  end if;
  -- O quadro (manual_move_freight_card) passa pela mesma regra, com o CT-e emitido no lugar do anexo.
  v_text := pg_temp.sf_error(format('select public.manual_move_freight_card(%L, %L, null, %L, %L, now())', v_vehicle,
    'DELIVERY_ROUTE', 'Motorista avisou que saiu.', 'ligacao_motorista'), 'authenticated');
  if v_text not like 'SMARTFLOW_RELEASE_BLOCKED: O motorista ainda não confirmou%' then
    raise exception 'FALHA 3: quadro sem a regra da liberação %', v_text;
  end if;
  -- A linha do pacote só aparece para quem lê o SmartFlow.
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  select count(*) into v_count from public.freight_driver_packages where freight_id = v_freight;
  reset role;
  if v_count <> 1 then
    raise exception 'FALHA 3: leitura não vê o pacote';
  end if;

  -- 4. App Motorista: só o pacote do frete dele; abrir e confirmar gravam o horário (38) ------------
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  select count(*) into v_count from public.freight_driver_packages;
  reset role;
  if not (v_result ->> 'enabled')::boolean or (v_result ->> 'freightId')::uuid <> v_freight
    or (v_result -> 'package' ->> 'id')::uuid <> v_package or (v_result -> 'package' ->> 'version')::int <> 1
    or jsonb_array_length(v_result -> 'package' -> 'items') <> 5 or v_result -> 'package' ->> 'viewedAt' is not null
    or v_result -> 'package' ->> 'note' <> 'Boa viagem, confira o DAMDFE.' or v_count <> 0 then
    raise exception 'FALHA 4: pacote no app % (linhas visíveis: %)', v_result, v_count;
  end if;
  perform pg_temp.sf_login(v_driver2_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if (v_result ->> 'freightId')::uuid <> v_freight5 or v_result -> 'package' <> 'null'::jsonb then
    raise exception 'FALHA 4: outro motorista %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.driver_smartflow_package_viewed(%L, %L)', v_package, 'cte:' || v_cte),
    'SMARTFLOW_PACKAGE_NOT_FOUND', '4 outro motorista abre', 'authenticated');
  perform pg_temp.sf_raises(format('select public.driver_smartflow_package_confirm(%L)', v_package),
    'SMARTFLOW_PACKAGE_NOT_FOUND', '4 outro motorista confirma', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises('select public.get_driver_smartflow_package()',
    'driver not found for authenticated user', '4 equipe não lê como motorista', 'authenticated');

  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.driver_smartflow_package_viewed(v_package, 'cte:' || v_cte);
  if not (v_result ->> 'first')::boolean then
    raise exception 'FALHA 4: primeira abertura %', v_result;
  end if;
  v_result := public.driver_smartflow_package_viewed(v_package, 'cte:' || v_cte);
  if (v_result ->> 'first')::boolean then
    raise exception 'FALHA 4: segunda abertura %', v_result;
  end if;
  reset role;
  perform pg_temp.sf_raises(format('select public.driver_smartflow_package_viewed(%L, %L)', v_package, 'cte:outro'),
    'SMARTFLOW_PACKAGE_ITEM_NOT_FOUND', '4 arquivo fora do pacote', 'authenticated');
  select * into v_row from public.freight_driver_packages where id = v_package;
  if v_row.viewed_at is null or not (v_row.views ? ('cte:' || v_cte)) or v_row.confirmed_at is not null then
    raise exception 'FALHA 4: abertura gravada %', to_jsonb(v_row);
  end if;
  select count(*) into v_count from public.freight_document_events
  where freight_id = v_freight and event_type = 'pacote.visualizado';
  if v_count <> 1 or (select actor_kind from public.freight_document_events
      where freight_id = v_freight and event_type = 'pacote.visualizado') <> 'motorista' then
    raise exception 'FALHA 4: evento da abertura (% eventos)', v_count;
  end if;

  -- Documento novo depois do envio: o pacote fica desatualizado e a confirmação não libera.
  perform pg_temp.sf_login(v_operator);
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, mime_type, status)
  values (v_tenant, v_vehicle, v_freight, 'anexo_frete', 'gestao_central', 'autorizacao-portaria.pdf',
    'freight-documents', pg_temp.sf_object(v_tenant || '/' || v_freight || '/anexos/portaria.pdf', 'application/pdf'),
    'application/pdf', 'anexado');
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight);
  reset role;
  if not (v_trip ->> 'outdated')::boolean
    or pg_temp.sf_codes(v_trip -> 'release' -> 'blockers') <> 'PACOTE_DESATUALIZADO' then
    raise exception 'FALHA 4: pacote desatualizado %', v_trip -> 'release';
  end if;
  perform pg_temp.sf_login(v_driver_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if not (v_result -> 'package' ->> 'outdated')::boolean then
    raise exception 'FALHA 4: o app não sabe que o pacote mudou %', v_result -> 'package';
  end if;
  -- Pacote que já não bate com os documentos não se confirma (D75): espera a versão nova.
  perform pg_temp.sf_raises(format('select public.driver_smartflow_package_confirm(%L)', v_package),
    'SMARTFLOW_PACKAGE_OUTDATED', '4 confirmar pacote desatualizado', 'authenticated');
  if (select confirmed_at from public.freight_driver_packages where id = v_package) is not null then
    raise exception 'FALHA 4: confirmação gravada num pacote desatualizado';
  end if;
  v_text := pg_temp.sf_error(format('select public.driver_app_advance_stage(%L, %L)', v_vehicle, 'EM_ROTA_ENTREGA'), 'authenticated');
  if v_text <> 'SMARTFLOW_RELEASE_BLOCKED: Os documentos mudaram depois do envio do pacote (versão 1). Envie o pacote de novo.' then
    raise exception 'FALHA 4: app com pacote desatualizado %', v_text;
  end if;

  -- Reenvio: versão 2, a 1 fica substituída e o motorista confirma de novo.
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.smartflow_send_driver_package(v_freight);
  reset role;
  v_package2 := (v_result ->> 'packageId')::uuid;
  if (v_result ->> 'version')::int <> 2 or (v_result ->> 'items')::int <> 6
    or (select status from public.freight_driver_packages where id = v_package) <> 'substituido'
    or (select superseded_at from public.freight_driver_packages where id = v_package) is null
    or (select driver_confirmed_at from public.freight_smartflow where freight_id = v_freight) is not null
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'AGUARDANDO_MOTORISTA'
    or not exists (select 1 from public.freight_document_events where freight_id = v_freight
      and event_type = 'pacote.substituido' and (details ->> 'versao')::int = 1) then
    raise exception 'FALHA 4: reenvio %', v_result;
  end if;
  perform pg_temp.sf_login(v_driver_user);
  perform pg_temp.sf_raises(format('select public.driver_smartflow_package_viewed(%L, %L)', v_package, 'cte:' || v_cte),
    'SMARTFLOW_PACKAGE_SUPERSEDED', '4 pacote antigo', 'authenticated');
  set local role authenticated;
  v_result := public.driver_smartflow_package_confirm(v_package2);
  v_result := public.driver_smartflow_package_confirm(v_package2);
  reset role;
  if not (v_result ->> 'already')::boolean
    or (select confirmed_source from public.freight_driver_packages where id = v_package2) <> 'app'
    or (select confirmed_by_label from public.freight_driver_packages where id = v_package2) <> 'Motorista Um'
    or (select doc_status from public.freight_smartflow where freight_id = v_freight) <> 'DOCUMENTACAO_CONCLUIDA'
    or (select count(*) from public.freight_document_events where freight_id = v_freight
      and event_type = 'motorista.confirmou') <> 1 then
    raise exception 'FALHA 4: confirmação da versão 2 %', v_result;
  end if;

  -- O motorista segue viagem pelo app: liberação regular, com o horário e a origem.
  set local role authenticated;
  perform public.driver_app_advance_stage(v_vehicle, 'EM_ROTA_ENTREGA');
  reset role;
  select * into v_row from public.freight_smartflow where freight_id = v_freight;
  if (select freight_stage from public.vehicles where id = v_vehicle) <> 'EM_ROTA_ENTREGA'
    or v_row.released_at is null or v_row.release_mode <> 'regular' then
    raise exception 'FALHA 4: liberação regular %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_freight and event_type = 'liberacao.liberada';
  if v_row.details ->> 'etapa' <> 'EM_ROTA_ENTREGA' or v_row.details ->> 'origem' <> 'driver_app'
    or v_row.actor_kind <> 'motorista' then
    raise exception 'FALHA 4: evento da liberação %', to_jsonb(v_row);
  end if;

  -- 5. Correção para trás tira a liberação; a volta passa de novo pela regra -----------------------
  perform pg_temp.sf_login(v_operator);
  perform public.set_vehicle_status(v_vehicle, 'aguardando-confirmacao', 'Operador', 'Voltou ao pátio.',
    'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA');
  if (select released_at from public.freight_smartflow where freight_id = v_freight) is not null then
    raise exception 'FALHA 5: correção para trás manteve a liberação';
  end if;
  perform public.set_vehicle_status(v_vehicle, 'rota-descarregar', 'Operador', 'Saiu de novo.', 'EM_ROTA_ENTREGA');
  if (select count(*) from public.freight_document_events where freight_id = v_freight
      and event_type = 'liberacao.liberada') <> 2 then
    raise exception 'FALHA 5: nova liberação';
  end if;
  perform pg_temp.sf_login(v_owner);
  perform pg_temp.sf_raises(format('select public.smartflow_release_override(%L, %L)', v_freight,
    'Liberar sem pendência nenhuma'), 'SMARTFLOW_RELEASE_NOT_BLOCKED', '5 exceção sem pendência', 'authenticated');

  -- 6. Exceção: permissão, motivo, só as pendências daquele momento e uma vez (39) -----------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_nfe(v_tenant, v_freight2, 2001, v_sender_cnpj, v_recipient_cnpj);
  perform pg_temp.sf_fiscal(v_tenant, v_freight2, 'LIBDOIS', v_emitter_cnpj, 502, 'rejeitado');
  select id into v_mdfe from public.freight_fiscal_documents where reference = 'MDFELIBDOIS';
  if (select freight_stage from public.vehicles where id = v_vehicle2) <> 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(v_vehicle2, 'aguardando-cte', 'Operador', 'Nota aprovada.', 'NOTA_APROVADA_AG_CTE');
  end if;
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight2);
  reset role;
  if pg_temp.sf_codes(v_trip -> 'release' -> 'blockers') <> 'MDFE_REJEITADO,PACOTE_NAO_ENVIADO'
    or v_trip -> 'release' -> 'blockers' -> 0 ->> 'message'
      <> 'MDF-e rejeitado pela SEFAZ (611: Rejeição: Existe MDF-e não encerrado para esta placa).'
    or (v_trip -> 'driver' ->> 'app')::boolean then
    raise exception 'FALHA 6: pendências com o MDF-e rejeitado %', v_trip;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_release_override(%L, %L)', v_freight2,
    'Cliente autorizou a saída por telefone'), 'SMARTFLOW_PERMISSION_DENIED', '6 operadora sem a permissão', 'authenticated');
  perform pg_temp.sf_login(v_manager);
  perform pg_temp.sf_raises(format('select public.smartflow_release_override(%L, %L)', v_freight2,
    'Cliente autorizou a saída por telefone'), 'SMARTFLOW_PERMISSION_DENIED', '6 gestor sem a permissão', 'authenticated');
  perform pg_temp.sf_login(v_owner);
  perform pg_temp.sf_raises(format('select public.smartflow_release_override(%L, %L)', v_freight2, 'curto'),
    'SMARTFLOW_RELEASE_REASON_REQUIRED', '6 motivo curto', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_release_override(v_freight2, 'SEFAZ do PR fora do ar; MDF-e sai na contingência da Focus');
  reset role;
  if v_result -> 'codes' <> '["MDFE_REJEITADO", "PACOTE_NAO_ENVIADO"]'::jsonb or v_result ->> 'byLabel' <> 'Dono Liberação'
    or (v_result ->> 'expiresAt')::timestamptz <= now() + interval '3 hours'
    or not exists (select 1 from public.freight_document_events where freight_id = v_freight2
      and event_type = 'liberacao.excecao_autorizada' and actor_user_id = v_owner
      and message = 'SEFAZ do PR fora do ar; MDF-e sai na contingência da Focus') then
    raise exception 'FALHA 6: exceção autorizada %', v_result;
  end if;
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight2);
  reset role;
  if v_trip -> 'release' -> 'override' ->> 'reason' <> 'SEFAZ do PR fora do ar; MDF-e sai na contingência da Focus'
    or v_trip -> 'release' -> 'override' ? 'by' then
    raise exception 'FALHA 6: exceção na leitura %', v_trip -> 'release';
  end if;

  -- Pendência nova, que a exceção não cobre, continua travando.
  update public.freight_smartflow
  set release_override = jsonb_set(release_override, '{codes}', '["PACOTE_NAO_ENVIADO"]')
  where freight_id = v_freight2;
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle2,
    'rota-descarregar', 'Operador', 'Saída com exceção.', 'EM_ROTA_ENTREGA'), 'SMARTFLOW_RELEASE_BLOCKED',
    '6 pendência fora da exceção', 'authenticated');
  -- Exceção vencida também não vale.
  update public.freight_smartflow
  set release_override = jsonb_set(jsonb_set(release_override, '{codes}', '["MDFE_REJEITADO", "PACOTE_NAO_ENVIADO"]'),
    '{expiresAt}', to_jsonb(now() - interval '1 minute'))
  where freight_id = v_freight2;
  perform pg_temp.sf_raises(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle2,
    'rota-descarregar', 'Operador', 'Saída com exceção.', 'EM_ROTA_ENTREGA'), 'SMARTFLOW_RELEASE_BLOCKED',
    '6 exceção vencida', 'authenticated');
  update public.freight_smartflow
  set release_override = jsonb_set(release_override, '{expiresAt}', to_jsonb(now() + interval '1 hour'))
  where freight_id = v_freight2;
  set local role authenticated;
  perform public.set_vehicle_status(v_vehicle2, 'rota-descarregar', 'Operador', 'Saída com exceção.', 'EM_ROTA_ENTREGA');
  reset role;
  select * into v_row from public.freight_smartflow where freight_id = v_freight2;
  if v_row.release_mode <> 'excecao' or v_row.released_at is null or v_row.release_override is not null then
    raise exception 'FALHA 6: saída com exceção %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_freight2 and event_type = 'liberacao.liberada_excecao';
  if v_row.message <> 'SEFAZ do PR fora do ar; MDF-e sai na contingência da Focus'
    or v_row.details ->> 'autorizada_por' <> 'Dono Liberação' or v_row.actor_user_id <> v_operator
    or pg_temp.sf_codes(v_row.details -> 'pendencias') <> 'MDFE_REJEITADO,PACOTE_NAO_ENVIADO' then
    raise exception 'FALHA 6: evento da saída com exceção %', to_jsonb(v_row);
  end if;
  -- Vale uma vez: voltou e saiu de novo, trava outra vez.
  perform public.set_vehicle_status(v_vehicle2, 'aguardando-cte', 'Operador', 'Voltou.', 'NOTA_APROVADA_AG_CTE');
  perform pg_temp.sf_raises(format('select public.set_vehicle_status(%L, %L, %L, %L, %L)', v_vehicle2,
    'rota-descarregar', 'Operador', 'Saída de novo.', 'EM_ROTA_ENTREGA'), 'SMARTFLOW_RELEASE_BLOCKED',
    '6 exceção usada', 'authenticated');

  -- 7. Sem o app: a expedição registra a entrega, com canal e motivo (D16) --------------------------
  perform pg_temp.sf_nfe(v_tenant, v_freight3, 3001, v_sender_cnpj, v_recipient_cnpj);
  perform pg_temp.sf_fiscal(v_tenant, v_freight3, 'LIBTRES', v_emitter_cnpj, 503);
  if (select freight_stage from public.vehicles where id = v_vehicle3) <> 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(v_vehicle3, 'aguardando-cte', 'Operador', 'Nota aprovada.', 'NOTA_APROVADA_AG_CTE');
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L)', v_freight3,
    'whatsapp', 'Enviado no grupo da viagem'), 'SMARTFLOW_PACKAGE_NOT_SENT', '7 entrega sem pacote', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_send_driver_package(v_freight3);
  reset role;
  if v_result ->> 'channel' <> 'expedicao' then
    raise exception 'FALHA 7: canal sem o app %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L)', v_freight3,
    'pombo', 'Enviado no grupo da viagem'), 'SMARTFLOW_PACKAGE_CHANNEL_INVALID', '7 canal inválido', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L)', v_freight3,
    'whatsapp', 'curto'), 'SMARTFLOW_PACKAGE_REASON_REQUIRED', '7 motivo curto', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L, %L)', v_freight3,
    'whatsapp', 'Enviado no grupo da viagem', now() - interval '2 hours'), 'SMARTFLOW_PACKAGE_DATE_INVALID',
    '7 entrega antes do envio', 'authenticated');
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L)', v_freight3,
    'whatsapp', 'Enviado no grupo da viagem'), 'SMARTFLOW_PERMISSION_DENIED', '7 leitura não registra', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.smartflow_register_package_delivery(v_freight3, 'whatsapp',
    'PDFs enviados no WhatsApp do motorista, que respondeu recebido');
  reset role;
  select * into v_row from public.freight_driver_packages where freight_id = v_freight3 and status = 'enviado';
  if v_row.confirmed_source <> 'expedicao' or v_row.confirm_channel <> 'whatsapp' or v_row.confirmed_by <> v_operator
    or v_row.confirm_reason <> 'PDFs enviados no WhatsApp do motorista, que respondeu recebido'
    or (select driver_confirmed_at from public.freight_smartflow where freight_id = v_freight3) <> v_row.confirmed_at
    or not exists (select 1 from public.freight_document_events where freight_id = v_freight3
      and event_type = 'pacote.entregue' and details ->> 'canal' = 'whatsapp') then
    raise exception 'FALHA 7: entrega registrada %', to_jsonb(v_row);
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_register_package_delivery(%L, %L, %L)', v_freight3,
    'email', 'Mandado por e-mail também'), 'SMARTFLOW_PACKAGE_ALREADY_CONFIRMED', '7 segunda entrega', 'authenticated');
  set local role authenticated;
  perform public.manual_move_freight_card(v_vehicle3, 'DELIVERY_ROUTE', null, 'Motorista saiu com os PDFs.',
    'whatsapp', now());
  reset role;
  if (select freight_stage from public.vehicles where id = v_vehicle3) <> 'EM_ROTA_ENTREGA'
    or (select release_mode from public.freight_smartflow where freight_id = v_freight3) <> 'regular'
    or (select details ->> 'origem' from public.freight_document_events where freight_id = v_freight3
      and event_type = 'liberacao.liberada') <> 'manual_override' then
    raise exception 'FALHA 7: quadro liberou com o CT-e emitido';
  end if;

  -- 8. Conciliação manual: só microetapas que não são documento oficial (40, D15) ------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', now(), 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_PERMISSION_DENIED', '8 operadora sem a permissão', 'authenticated');
  perform pg_temp.sf_login(v_manager);
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'mdfe_autorizado',
    jsonb_build_object('source', 'portal_oficial', 'occurredAt', now(), 'reason', 'Autorizado no portal da SEFAZ')),
    'SMARTFLOW_RECONCILE_OFFICIAL', '8 documento oficial', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'qualquer',
    jsonb_build_object('source', 'telefone', 'occurredAt', now(), 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_RECONCILE_STEP_INVALID', '8 microetapa inválida', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'sinal', 'occurredAt', now(), 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_RECONCILE_SOURCE_INVALID', '8 fonte inválida', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', now() + interval '1 hour', 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_RECONCILE_DATE_INVALID', '8 data no futuro', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', 'ontem', 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_RECONCILE_DATE_INVALID', '8 data inválida', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', now(), 'reason', 'ok')),
    'SMARTFLOW_RECONCILE_REASON_REQUIRED', '8 motivo curto', 'authenticated');

  v_when := now() - interval '20 minutes';
  set local role authenticated;
  v_result := public.smartflow_reconcile(v_freight2, 'motorista_confirmou', jsonb_build_object('source', 'telefone',
    'occurredAt', v_when, 'reason', 'Motorista confirmou por telefone que recebeu os documentos'));
  reset role;
  select * into v_row from public.freight_smartflow_reconciliations where id = (v_result ->> 'id')::uuid;
  if v_row.step <> 'motorista_confirmou' or v_row.source <> 'telefone' or v_row.occurred_at <> v_when
    or v_row.before_state ->> 'motorista' <> 'não confirmou' or v_row.after_state ->> 'motorista' <> 'confirmou'
    or v_row.created_by <> v_manager or v_row.created_by_label <> 'Gestor Liberação'
    or (select driver_confirmed_at from public.freight_smartflow where freight_id = v_freight2) <> v_when then
    raise exception 'FALHA 8: conciliação da confirmação %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_freight2 and event_type = 'conciliacao.registrada';
  if v_row.details ->> 'microetapa' <> 'motorista_confirmou' or v_row.details ->> 'fonte' <> 'telefone'
    or v_row.details -> 'antes' ->> 'motorista' <> 'não confirmou' or v_row.details -> 'depois' ->> 'motorista' <> 'confirmou'
    or v_row.message <> 'Motorista confirmou por telefone que recebeu os documentos' or v_row.actor_user_id <> v_manager then
    raise exception 'FALHA 8: evento da conciliação %', to_jsonb(v_row);
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', now(), 'reason', 'Motorista confirmou de novo por telefone')),
    'SMARTFLOW_RECONCILE_UNCHANGED', '8 confirmação repetida', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_reconcile(v_freight2, 'motorista_pendente', jsonb_build_object('source', 'whatsapp',
    'occurredAt', now(), 'reason', 'Confirmação foi do motorista errado, refazer'));
  reset role;
  if (select driver_confirmed_at from public.freight_smartflow where freight_id = v_freight2) is not null
    or v_result -> 'after' ->> 'motorista' <> 'não confirmou' then
    raise exception 'FALHA 8: volta da confirmação %', v_result;
  end if;

  -- Dispensar documento oficial pede o anexo do motivo, na pasta da conciliação do frete.
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'exigencia',
    jsonb_build_object('source', 'email', 'occurredAt', now(), 'reason', 'Cliente emite o MDF-e da viagem',
      'stream', 'mdfe', 'required', false)), 'SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED', '8 dispensa sem anexo', 'authenticated');
  v_path := v_tenant || '/' || v_freight2 || '/smartflow/conciliacao/email-cliente.pdf';
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'exigencia',
    jsonb_build_object('source', 'email', 'occurredAt', now(), 'reason', 'Cliente emite o MDF-e da viagem',
      'stream', 'mdfe', 'required', false, 'attachmentPath', v_path, 'attachmentName', 'email-cliente.pdf')),
    'SMARTFLOW_RECONCILE_FILE_MISSING', '8 anexo que não subiu', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'exigencia',
    jsonb_build_object('source', 'email', 'occurredAt', now(), 'reason', 'Cliente emite o MDF-e da viagem',
      'stream', 'mdfe', 'required', false, 'attachmentPath', replace(v_path, v_freight2::text, v_freight::text),
      'attachmentName', 'email-cliente.pdf')), 'SMARTFLOW_RECONCILE_FILE_INVALID', '8 anexo de outro frete', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'exigencia',
    jsonb_build_object('source', 'email', 'occurredAt', now(), 'reason', 'Cliente emite o MDF-e da viagem',
      'stream', 'frete', 'required', false)), 'SMARTFLOW_RECONCILE_STREAM_INVALID', '8 frente inválida', 'authenticated');
  perform pg_temp.sf_object(v_path, 'application/pdf');
  set local role authenticated;
  v_result := public.smartflow_reconcile(v_freight2, 'exigencia', jsonb_build_object('source', 'email',
    'occurredAt', now(), 'reason', 'Cliente emite o MDF-e da viagem', 'stream', 'mdfe', 'required', false,
    'attachmentPath', v_path, 'attachmentName', 'email-cliente.pdf'));
  reset role;
  if v_result -> 'before' ->> 'mdfe' <> 'exigido' or v_result -> 'after' ->> 'mdfe' <> 'dispensado'
    or (select doc_summary ->> 'mdfe' from public.freight_smartflow where freight_id = v_freight2) <> 'dispensado'
    or (select attachment_name from public.freight_smartflow_reconciliations where id = (v_result ->> 'id')::uuid)
      <> 'email-cliente.pdf' then
    raise exception 'FALHA 8: dispensa do MDF-e %', v_result;
  end if;

  -- Divergência num documento oficial só pede nova consulta à integração (D15).
  update public.freight_fiscal_documents set sync_due_at = null where id = v_mdfe;
  set local role authenticated;
  v_result := public.smartflow_reconcile(v_freight2, 'consulta_documento', jsonb_build_object('source', 'portal_oficial',
    'occurredAt', now(), 'reason', 'No portal da SEFAZ o MDF-e aparece encerrado', 'documentId', v_mdfe));
  reset role;
  if (select sync_due_at from public.freight_fiscal_documents where id = v_mdfe) is null
    or (select status from public.freight_fiscal_documents where id = v_mdfe) <> 'rejeitado'
    or v_result -> 'after' ->> 'consulta' <> 'pedida à integração'
    or not exists (select 1 from public.freight_document_events where document_id = v_mdfe
      and event_type = 'conciliacao.registrada') then
    raise exception 'FALHA 8: consulta pedida %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight2, 'consulta_documento',
    jsonb_build_object('source', 'portal_oficial', 'occurredAt', now(), 'reason', 'Documento de outro frete aqui',
      'documentId', v_cte)), 'SMARTFLOW_RECONCILE_DOCUMENT_INVALID', '8 documento de outro frete', 'authenticated');

  -- A conciliação é só inclusão e a leitura vê tudo.
  perform pg_temp.sf_raises(format('update public.freight_smartflow_reconciliations set reason = %L where freight_id = %L',
    'Trocar o motivo depois do fato', v_freight2), 'SMARTFLOW_HISTORY_IMMUTABLE', '8 alterar conciliação');
  perform pg_temp.sf_raises(format('delete from public.freight_smartflow_reconciliations where freight_id = %L', v_freight2),
    'SMARTFLOW_HISTORY_IMMUTABLE', '8 apagar conciliação');
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_trip := public.get_smartflow_trip(v_freight2);
  reset role;
  if jsonb_array_length(v_trip -> 'reconciliations') <> 4
    or v_trip -> 'reconciliations' -> 0 ->> 'step' <> 'consulta_documento' then
    raise exception 'FALHA 8: leitura das conciliações %', v_trip -> 'reconciliations';
  end if;

  -- 9. Frete encerrado não muda mais ----------------------------------------------------------------
  perform pg_temp.sf_login(v_owner);
  update public.freights set lifecycle_status = 'completed' where id = v_freight5;
  perform pg_temp.sf_raises(format('select public.smartflow_send_driver_package(%L)', v_freight5),
    'SMARTFLOW_FREIGHT_NOT_ACTIVE', '9 envio em frete encerrado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_release_override(%L, %L)', v_freight5,
    'Liberar frete que já acabou'), 'SMARTFLOW_FREIGHT_NOT_ACTIVE', '9 exceção em frete encerrado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_reconcile(%L, %L, %L)', v_freight5, 'motorista_confirmou',
    jsonb_build_object('source', 'telefone', 'occurredAt', now(), 'reason', 'Motorista confirmou por telefone')),
    'SMARTFLOW_FREIGHT_NOT_ACTIVE', '9 conciliação em frete encerrado', 'authenticated');
  perform pg_temp.sf_login(v_driver2_user);
  set local role authenticated;
  v_result := public.get_driver_smartflow_package();
  reset role;
  if v_result ->> 'freightId' is not null then
    raise exception 'FALHA 9: app com frete encerrado %', v_result;
  end if;

  -- 10. As funções internas não ficam expostas -------------------------------------------------------
  perform pg_temp.sf_login(v_owner);
  perform pg_temp.sf_raises(format('select private.smartflow_release_blockers(%L)', v_freight), '42501',
    '10 regra interna', 'authenticated');
  perform pg_temp.sf_raises(format('select private.smartflow_package_items(%L)', v_freight), '42501',
    '10 itens internos', 'authenticated');
  perform pg_temp.sf_raises(format('insert into public.freight_driver_packages (tenant_id, freight_id, version, items, fingerprint, channel) values (%L, %L, 9, %L, %L, %L)',
    v_tenant, v_freight, '[]', 'x', 'app'), '42501', '10 pacote direto', 'authenticated');
end;
$$;

rollback;
