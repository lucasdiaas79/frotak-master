-- SmartFlow documental, Onda 2 (202612290001 e 202612290002): municipios do IBGE, dados fiscais nos
-- cadastros, emitente e integracoes Focus NF e ANTT gravados so pelo Central, segredos cifrados
-- fora do alcance do navegador e o retrato de prontidao. Roda numa transacao e desfaz tudo.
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

-- Espera um erro com o codigo dado (prefixo da mensagem ou SQLSTATE) ao rodar o SQL, com o papel
-- dado. O papel volta sozinho: a subtransacao desfeita leva o SET LOCAL junto.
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

create function pg_temp.sf_envelope(p_data text) returns jsonb
language sql as $$
  select jsonb_build_object('v', 1, 'alg', 'A256GCM', 'kid', '0123456789abcdef',
    'iv', 'AAAAAAAAAAAAAAAA', 'tag', 'AAAAAAAAAAAAAAAAAAAAAA', 'data', p_data)
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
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
  v_driver uuid := gen_random_uuid();
  v_trailer1 uuid := gen_random_uuid();
  v_trailer2 uuid := gen_random_uuid();
  v_owner_row uuid := gen_random_uuid();
  v_freight uuid;
  v_result jsonb;
  v_snapshot jsonb;
  v_count integer;
  v_text text;
  v_failed boolean;
  v_emitter jsonb;
  v_new_owner uuid;
  v_row record;
begin
  -- 1. Municipios do IBGE ------------------------------------------------------------------------
  select count(*) into v_count from public.ibge_municipalities;
  if v_count <> 5571 then raise exception 'FALHA 1: % municipios, esperado 5571', v_count; end if;
  if private.smartflow_ibge_by_name('  SÃO CRISTÓVÃO ', 'se') is distinct from '2806701'
    or private.smartflow_ibge_by_name('Alta Floresta D''Oeste', 'RO') is distinct from '1100015'
    or private.smartflow_ibge_by_name('Brasília', 'DF') is distinct from '5300108'
    or private.smartflow_ibge_by_name('Aracaju', 'SP') is not null then
    raise exception 'FALHA 1: busca de municipio pelo nome';
  end if;

  -- 2. Digitos verificadores ----------------------------------------------------------------------
  if not private.smartflow_valid_cnpj('14.725.836/0001-68') or not private.smartflow_valid_cnpj('12.ABC.345/01DE-35')
    or private.smartflow_valid_cnpj('14725836000169') or private.smartflow_valid_cnpj('11111111111111')
    or private.smartflow_valid_cnpj('1472583600016') then
    raise exception 'FALHA 2: CNPJ';
  end if;
  if not private.smartflow_valid_cpf('123.456.789-09') or private.smartflow_valid_cpf('12345678900')
    or private.smartflow_valid_cpf('00000000000') then
    raise exception 'FALHA 2: CPF';
  end if;

  -- Cliente de teste
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-fiscal-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_viewer, v_roleless, v_outsider]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono Fiscal', 'SmartFlow Fiscal Ltda', null, '14725836000168', 'sf-fiscal-sql',
    'SmartFlow Fiscal', 'sf-fiscal-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  select p.tenant_id into v_other_tenant
  from private.provision_tenant(
    v_outsider, 'Outro Dono', 'Outra Transportadora Ltda', null, '99887766000105', 'sf-fiscal-outro',
    'Outra', 'sf-fiscal-outro', 'BASIC', now() - interval '1 day', now() + interval '1 year',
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

  -- 3. Colunas fiscais nos cadastros: so o formato e conferido ------------------------------------
  insert into public.senders (id, tenant_id, name, cnpj, city, state, address)
    values (v_sender, v_tenant, 'Remetente Fiscal', '44555666000181', 'São Cristóvão', 'SE', 'Rua A');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state, address, address_number,
    address_district, postal_code, ibge_city_code, state_registration, phone)
    values (v_recipient, v_tenant, 'Destinatario Fiscal', '32165498000139', 'Curitiba', 'PR',
      'Av. Brasil', '100', 'Centro', '80010000', '4106902', 'ISENTO', '41999990000');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership, cpf)
    values (v_driver, v_tenant, 'Motorista Terceiro', 'terceiro', '12345678900');
  insert into public.fleet_owners (id, tenant_id, tax_id, name, rntrc, uf, owner_kind)
    values (v_owner_row, v_tenant, '11144477735', 'Joao Proprietario', '012345678', 'SE', 'tac_independente');
  insert into public.vehicles (id, tenant_id, plate, type, ownership, tare_kg, capacity_kg,
    wheel_type, body_type, license_uf, axles, owner_id)
    values (v_vehicle, v_tenant, 'FIS1A23', 'CAVALO TRATOR', 'terceiro', 8500, 0 + 1000, '03', '00', 'SE', 3, v_owner_row);
  insert into public.trailers (id, tenant_id, identifier, type, ownership, tare_kg, capacity_kg, body_type, license_uf, axles)
    values (v_trailer1, v_tenant, 'FIS2B34', 'IMPLEMENTO', 'propria', 7000, 30000, '03', 'SE', 3),
           (v_trailer2, v_tenant, 'FIS3C45', 'IMPLEMENTO', 'propria', null, null, null, null, null);

  perform pg_temp.sf_raises(format('update public.senders set postal_code = %L where id = %L', '4900', v_sender),
    '23514', '3 CEP curto');
  perform pg_temp.sf_raises(format('update public.senders set state_registration = %L where id = %L', 'X12', v_sender),
    '23514', '3 IE com letra');
  perform pg_temp.sf_raises(format('update public.senders set ibge_city_code = %L where id = %L', '9999999', v_sender),
    '23503', '3 municipio inexistente');
  perform pg_temp.sf_raises(format('update public.drivers set cpf = %L where id = %L', '123.456.789-09', v_driver),
    '23514', '3 CPF com pontuacao');
  perform pg_temp.sf_raises(format('update public.vehicles set tare_kg = 0 where id = %L', v_vehicle),
    '23514', '3 tara zero');
  perform pg_temp.sf_raises(format('update public.vehicles set body_type = %L where id = %L', '09', v_vehicle),
    '23514', '3 carroceria fora da tabela');
  perform pg_temp.sf_raises(format('update public.vehicles set wheel_type = %L where id = %L', '07', v_vehicle),
    '23514', '3 rodado fora da tabela');
  perform pg_temp.sf_raises(format('update public.trailers set license_uf = %L where id = %L', 'XX', v_trailer2),
    '23514', '3 UF inexistente');
  perform pg_temp.sf_raises(format(
    'insert into public.fleet_owners (tenant_id, tax_id, name, owner_kind) values (%L, %L, %L, %L)',
    v_tenant, '111.444.777-35', 'Com pontos', 'outros'), '23514', '3 documento do proprietario com pontos');
  perform pg_temp.sf_raises(format(
    'insert into public.fleet_owners (tenant_id, tax_id, name, owner_kind) values (%L, %L, %L, %L)',
    v_tenant, '11144477735', 'Repetido', 'outros'), '23505', '3 proprietario repetido no cliente');
  -- Proprietario de outro cliente nao serve.
  insert into public.fleet_owners (tenant_id, tax_id, name) values (v_other_tenant, '98765432100', 'Dono de outro');
  perform pg_temp.sf_raises(format(
    'update public.vehicles set owner_id = (select id from public.fleet_owners where tenant_id = %L) where id = %L',
    v_other_tenant, v_vehicle), '23503', '3 proprietario de outro cliente');

  -- RLS: proprietarios seguem a frota do cliente.
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  select count(*) into v_count from public.fleet_owners;
  if v_count <> 1 then raise exception 'FALHA 3: operador ve % proprietarios, esperado 1', v_count; end if;
  update public.fleet_owners set rntrc = '12345678' where id = v_owner_row;
  get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'FALHA 3: operador nao corrigiu o proprietario'; end if;
  reset role;
  perform pg_temp.sf_login(v_outsider);
  set local role authenticated;
  select count(*) into v_count from public.fleet_owners where tenant_id = v_tenant;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 3: outro cliente ve proprietario'; end if;

  -- 4. O navegador nao grava emitente nem chama as funcoes do Central ------------------------------
  perform pg_temp.sf_login(v_owner);
  set local role authenticated;
  v_failed := false;
  begin
    insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
      state_registration, tax_regime, rntrc, address_street, address_number, address_district,
      postal_code, ibge_city_code)
    values (v_workspace, v_tenant, '14725836000168', 'X', '123', '3', '12345678', 'R', '1', 'B',
      '49000000', '2800308');
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception 'FALHA 4: dono gravou o emitente pelo navegador'; end if;
  v_failed := false;
  begin
    perform public.smartflow_admin_fiscal(v_tenant);
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception 'FALHA 4: navegador chamou smartflow_admin_fiscal'; end if;
  v_failed := false;
  begin
    perform public.smartflow_admin_secrets(v_tenant, 'focus_nfe');
  exception when insufficient_privilege then v_failed := true;
  end;
  if not v_failed then raise exception 'FALHA 4: navegador leu os segredos'; end if;
  v_failed := false;
  begin
    select count(*) into v_count from public.workspace_integration_credentials;
  exception when insufficient_privilege then v_failed := true;
  end;
  reset role;
  if not v_failed then raise exception 'FALHA 4: navegador leu a tabela de credenciais'; end if;

  -- 5. Emitente: validado no banco, mesma raiz do cliente -----------------------------------------
  -- O servidor do Central (service_role) pode chamar; o resto da secao roda como dono do banco.
  perform pg_temp.sf_login(null, 'service_role');
  set local role service_role;
  if public.smartflow_admin_fiscal(v_tenant) -> 'tenant' ->> 'cnpj' <> '14725836000168' then
    raise exception 'FALHA 5: service_role sem o retrato do Central';
  end if;
  reset role;
  v_emitter := jsonb_build_object(
    'cnpj', '14.725.836/0002-49', 'legalName', 'SmartFlow Fiscal Ltda', 'tradeName', 'SmartFlow',
    'stateRegistration', '271234567', 'taxRegime', '3', 'rntrc', '12345678',
    'addressStreet', 'Rua do Porto', 'addressNumber', '200', 'addressDistrict', 'Industrial',
    'postalCode', '49100-000', 'ibgeCityCode', '2806701', 'phone', '(79) 3222-1000',
    'email', 'Fiscal@SmartFlow.test');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"cnpj": "14725836000250"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:cnpj', '5 CNPJ com digito errado');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"cnpj": "99887766000105"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:cnpjRoot', '5 CNPJ de outra empresa');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"stateRegistration": "ISENTO"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:stateRegistration', '5 IE isenta no emitente');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"taxRegime": "5"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:taxRegime', '5 regime');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"rntrc": "1234567"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:rntrc', '5 RNTRC curto');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"ibgeCityCode": "9999999"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:ibgeCityCode', '5 municipio');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"addressNumber": " "}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:addressNumber', '5 numero vazio');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_emitter(%L, %L, %L)', v_tenant,
    v_emitter || '{"email": "sem-arroba"}', 'qa'), 'SMARTFLOW_FISCAL_INVALID:email', '5 e-mail');
  v_result := public.smartflow_admin_save_emitter(v_tenant, v_emitter, 'qa@frotak.test');
  if v_result -> 'emitter' ->> 'cnpj' <> '14725836000249' or v_result -> 'emitter' ->> 'cityName' <> 'São Cristóvão'
    or v_result -> 'emitter' ->> 'postalCode' <> '49100000' or v_result -> 'emitter' ->> 'phone' <> '7932221000'
    or v_result -> 'emitter' ->> 'email' <> 'fiscal@smartflow.test' or v_result -> 'emitter' ->> 'uf' <> 'SE'
    or v_result -> 'emitter' ->> 'updatedBy' <> 'qa@frotak.test' then
    raise exception 'FALHA 5: emitente gravado %', v_result -> 'emitter';
  end if;
  if v_result -> 'ownPlates' <> '["FIS2B34", "FIS3C45"]'::jsonb then
    raise exception 'FALHA 5: placas da frota propria %', v_result -> 'ownPlates';
  end if;

  -- 6. Focus NF: credencial por ambiente, teste antes de ativar, producao confirmada ---------------
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'sascar', '{}', 'qa'), 'SMARTFLOW_PROVIDER_UNKNOWN', '6 fornecedor');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'focus_nfe', '{"status": "active"}', 'qa'), 'SMARTFLOW_INTEGRATION_NOT_READY', '6 ativar sem nada');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'focus_nfe', jsonb_build_object('secrets', jsonb_build_object('token_homologacao', 'texto-aberto')), 'qa'),
    'SMARTFLOW_FISCAL_INVALID:envelope', '6 segredo sem cifra');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'focus_nfe', jsonb_build_object('secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('abcd'))), 'qa'),
    'SMARTFLOW_FISCAL_INVALID:secretKey', '6 segredo de outro fornecedor');

  -- So o token de producao, com teste aprovado em homologacao: homologacao nao usa producao.
  v_result := public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_producao', pg_temp.sf_envelope('cHJvZHVjYW8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'ok'))), 'qa');
  if (select (i ->> 'ready')::boolean from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe') then
    raise exception 'FALHA 6: homologacao pronta com o token de producao';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'focus_nfe', '{"status": "active"}', 'qa'), 'SMARTFLOW_INTEGRATION_NOT_READY', '6 ativar so com producao');

  v_result := public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_homologacao', pg_temp.sf_envelope('aG9tb2xvZ2FjYW8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'Token aceito')),
    'status', 'active'), 'qa@frotak.test');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe';
  if v_result ->> 'status' <> 'active' or not (v_result ->> 'ready')::boolean
    or v_result -> 'secretKeys' <> '["token_homologacao", "token_producao"]'::jsonb
    or v_result -> 'config' -> 'tests' -> 'homologacao' ->> 'by' <> 'qa@frotak.test' then
    raise exception 'FALHA 6: ativacao em homologacao %', v_result;
  end if;
  -- O Central recebe so os nomes dos segredos, nunca o envelope.
  v_text := public.smartflow_admin_fiscal(v_tenant)::text;
  if position('aG9tb2xvZ2FjYW8' in v_text) > 0 or position('cHJvZHVjYW8' in v_text) > 0 then
    raise exception 'FALHA 6: envelope no retrato do Central';
  end if;
  if public.smartflow_admin_secrets(v_tenant, 'focus_nfe') -> 'token_homologacao' ->> 'data' <> 'aG9tb2xvZ2FjYW8' then
    raise exception 'FALHA 6: servidor do Central nao recebe o envelope';
  end if;

  -- Trocar o token apaga o teste do ambiente e a integracao volta para inativa.
  v_result := public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'secrets', jsonb_build_object('token_homologacao', pg_temp.sf_envelope('bm92b3Rva2Vu'))), 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe';
  if v_result ->> 'status' <> 'inactive' or v_result -> 'config' -> 'tests' ? 'homologacao' then
    raise exception 'FALHA 6: token novo manteve o teste antigo %', v_result;
  end if;

  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'focus_nfe', '{"environment": "producao"}', 'qa'), 'SMARTFLOW_PRODUCTION_CONFIRM', '6 producao sem confirmar');
  v_result := public.smartflow_admin_save_integration(v_tenant, 'focus_nfe',
    '{"environment": "producao", "confirmProduction": true}', 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe';
  if v_result -> 'config' ->> 'environment' <> 'producao' or (v_result ->> 'ready')::boolean then
    raise exception 'FALHA 6: producao sem teste nao pode ficar pronta %', v_result;
  end if;
  -- Teste recusado grava o erro para o Central mostrar.
  v_result := public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'test', jsonb_build_object('environment', 'producao', 'result',
      jsonb_build_object('ok', false, 'message', 'A Focus NF recusou o token de produção.'))), 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe';
  if v_result ->> 'lastError' <> 'A Focus NF recusou o token de produção.' then
    raise exception 'FALHA 6: erro do teste nao gravado %', v_result;
  end if;
  -- Volta para homologacao, testa e ativa (usado no retrato abaixo).
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'environment', 'homologacao',
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'ok')),
    'status', 'active'), 'qa');

  -- 7. ANTT: certificado com validade, endereco https, teste por ambiente -------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'antt_ciot', '{"baseUrls": {"homologacao": "http://inseguro.test"}}', 'qa'),
    'SMARTFLOW_FISCAL_INVALID:baseUrl', '7 endereco sem https');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'antt_ciot', '{"certificate": {"notAfter": "amanha", "sha256": "x"}}', 'qa'),
    'SMARTFLOW_FISCAL_INVALID:certificate', '7 certificado sem impressao digital');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'antt_ciot', jsonb_build_object('certificate', jsonb_build_object('notAfter', 'nunca',
      'sha256', repeat('a', 64))), 'qa'), 'SMARTFLOW_FISCAL_INVALID:certificate', '7 validade ilegivel');
  -- Certificado vencido: o teste ate pode passar, mas nao ativa.
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'certificate', jsonb_build_object('notAfter', now() - interval '1 day', 'sha256', repeat('b', 64),
      'cnpj', '14725836000168', 'subject', 'SMARTFLOW FISCAL LTDA:14725836000168'),
    'secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('Y2VydGlmaWNhZG8')),
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'ok'))), 'qa');
  perform pg_temp.sf_raises(format('select public.smartflow_admin_save_integration(%L, %L, %L, %L)',
    v_tenant, 'antt_ciot', '{"status": "active"}', 'qa'), 'SMARTFLOW_INTEGRATION_NOT_READY', '7 certificado vencido');
  -- Certificado novo apaga os testes; com teste aprovado, ativa.
  v_result := public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'certificate', jsonb_build_object('notAfter', now() + interval '200 days', 'sha256', repeat('c', 64),
      'cnpj', '14725836000168', 'subject', 'SMARTFLOW FISCAL LTDA:14725836000168'),
    'secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('bm92b2NlcnQ'))), 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'antt_ciot';
  if v_result -> 'config' -> 'tests' <> '{}'::jsonb or v_result -> 'config' -> 'certificate' ->> 'setBy' <> 'qa' then
    raise exception 'FALHA 7: certificado novo manteve teste %', v_result -> 'config';
  end if;
  v_result := public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true,
      'message', 'Comunicação com a ANTT confirmada', 'eligible', true)), 'status', 'active'), 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'antt_ciot';
  if v_result ->> 'status' <> 'active' or not (v_result ->> 'ready')::boolean then
    raise exception 'FALHA 7: ANTT nao ativou %', v_result;
  end if;
  -- Endereco novo apaga so o teste daquele ambiente e desativa.
  v_result := public.smartflow_admin_save_integration(v_tenant, 'antt_ciot',
    '{"baseUrls": {"homologacao": "https://appservices-hml.antt.gov.br/pefServices/api"}}', 'qa');
  select i into v_result from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'antt_ciot';
  if v_result ->> 'status' <> 'inactive' or v_result -> 'config' -> 'tests' ? 'homologacao'
    or v_result -> 'config' -> 'baseUrls' ->> 'homologacao' <> 'https://appservices-hml.antt.gov.br/pefServices/api' then
    raise exception 'FALHA 7: troca de endereco %', v_result -> 'config';
  end if;

  -- 7b. Trocar o CNPJ ou o RNTRC do emitente pede teste novo ------------------------------------
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true,
      'message', 'ok', 'eligible', true)), 'status', 'active'), 'qa');
  -- Salvar o mesmo emitente nao mexe nos testes.
  v_result := public.smartflow_admin_save_emitter(v_tenant, v_emitter || '{"phone": "7932221001"}', 'qa');
  if (select count(*) from jsonb_array_elements(v_result -> 'integrations') i
      where i ->> 'status' = 'active' and i -> 'config' -> 'tests' ? 'homologacao') <> 2 then
    raise exception 'FALHA 7b: emitente igual apagou teste %', v_result -> 'integrations';
  end if;
  -- RNTRC novo: a ANTT volta para inativa sem teste; a Focus continua.
  v_result := public.smartflow_admin_save_emitter(v_tenant, v_emitter || '{"rntrc": "87654321"}', 'qa');
  if (select i ->> 'status' from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'antt_ciot') <> 'inactive'
    or (select i -> 'config' -> 'tests' from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'antt_ciot') <> '{}'::jsonb
    or (select i ->> 'status' from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe') <> 'active' then
    raise exception 'FALHA 7b: RNTRC novo %', v_result -> 'integrations';
  end if;
  -- CNPJ novo (outra filial): a Focus tambem pede teste novo.
  v_result := public.smartflow_admin_save_emitter(v_tenant, v_emitter || '{"cnpj": "14725836000168"}', 'qa');
  if (select i ->> 'status' from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe') <> 'inactive'
    or (select i -> 'config' -> 'tests' from jsonb_array_elements(v_result -> 'integrations') i where i ->> 'provider' = 'focus_nfe') <> '{}'::jsonb then
    raise exception 'FALHA 7b: CNPJ novo %', v_result -> 'integrations';
  end if;
  -- Volta ao emitente de antes, testa e ativa a Focus de novo (usado no retrato abaixo).
  perform public.smartflow_admin_save_emitter(v_tenant, v_emitter, 'qa@frotak.test');
  perform public.smartflow_admin_save_integration(v_tenant, 'focus_nfe', jsonb_build_object(
    'test', jsonb_build_object('environment', 'homologacao', 'result', jsonb_build_object('ok', true, 'message', 'ok')),
    'status', 'active'), 'qa');

  -- 8. Retrato de prontidao ----------------------------------------------------------------------
  perform pg_temp.sf_login(v_owner);
  v_freight := (public.link_vehicle_operation(v_vehicle, v_driver, v_trailer1, array[v_trailer1, v_trailer2],
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  perform pg_temp.sf_raises(format('select public.get_smartflow_readiness(%L)', v_freight),
    'MODULE_DISABLED', '8 modulo desligado');
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  perform pg_temp.sf_login(v_roleless);
  perform pg_temp.sf_raises(format('select public.get_smartflow_readiness(%L)', v_freight),
    'SMARTFLOW_ACCESS_DENIED', '8 sem cargo', 'authenticated');
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.get_smartflow_readiness(%L)', v_freight),
    'SMARTFLOW_ACCESS_DENIED', '8 outro cliente', 'authenticated');

  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_snapshot := public.get_smartflow_readiness(v_freight);
  -- O perfil Leitura ve o emitente (nao e segredo) e nao ve credenciais.
  select count(*) into v_count from public.smartflow_fiscal_settings;
  reset role;
  if v_count <> 1 then raise exception 'FALHA 8: leitura nao ve o emitente'; end if;
  if v_snapshot -> 'freight' ->> 'fleetType' <> 'terceiro' or v_snapshot -> 'freight' ->> 'paymentType' <> 'FOB'
    or v_snapshot -> 'freight' ->> 'productName' <> 'Calcario'
    or v_snapshot -> 'freight' -> 'streams' ->> 'nfe' <> 'pendente' then
    raise exception 'FALHA 8: frete no retrato %', v_snapshot -> 'freight';
  end if;
  if v_snapshot -> 'sender' -> 'municipality' ->> 'code' <> '2806701'
    or v_snapshot -> 'sender' -> 'municipality' ->> 'by' <> 'name'
    or v_snapshot -> 'recipient' -> 'municipality' ->> 'by' <> 'code'
    or v_snapshot -> 'recipient' ->> 'stateRegistration' <> 'ISENTO' then
    raise exception 'FALHA 8: municipios no retrato % / %', v_snapshot -> 'sender', v_snapshot -> 'recipient';
  end if;
  if v_snapshot -> 'driver' ->> 'cpf' <> '12345678900' or v_snapshot -> 'vehicle' ->> 'wheelType' <> '03'
    or v_snapshot -> 'vehicle' -> 'owner' ->> 'rntrc' <> '12345678'
    or jsonb_array_length(v_snapshot -> 'trailers') <> 2
    or v_snapshot -> 'trailers' -> 0 ->> 'plate' <> 'FIS2B34'
    or v_snapshot -> 'trailers' -> 1 ->> 'tareKg' is not null then
    raise exception 'FALHA 8: frota no retrato % / %', v_snapshot -> 'vehicle', v_snapshot -> 'trailers';
  end if;
  if v_snapshot -> 'emitter' ->> 'cnpj' <> '14725836000249'
    or v_snapshot -> 'integrations' -> 'focus' ->> 'environment' <> 'homologacao'
    or not (v_snapshot -> 'integrations' -> 'focus' ->> 'ready')::boolean
    or not (v_snapshot -> 'integrations' -> 'focus' ->> 'credentialSet')::boolean
    or (v_snapshot -> 'integrations' -> 'antt' ->> 'ready')::boolean
    or v_snapshot -> 'integrations' -> 'antt' -> 'certificate' ->> 'cnpj' <> '14725836000168' then
    raise exception 'FALHA 8: emitente e integracoes no retrato % / %', v_snapshot -> 'emitter', v_snapshot -> 'integrations';
  end if;
  v_text := v_snapshot::text;
  if position('bm92b3Rva2Vu' in v_text) > 0 or position('bm92b2NlcnQ' in v_text) > 0
    or position('cHJvZHVjYW8' in v_text) > 0 or position('A256GCM' in v_text) > 0 then
    raise exception 'FALHA 8: segredo no retrato do TMS';
  end if;

  -- O servidor do TMS le o mesmo retrato antes de emitir.
  perform pg_temp.sf_login(null, 'service_role');
  set local role service_role;
  if public.get_smartflow_readiness(v_freight) -> 'freight' ->> 'id' <> v_freight::text then
    raise exception 'FALHA 8: servidor do TMS sem retrato';
  end if;
  reset role;

  -- Corrigir o cadastro muda o retrato na hora (sem cache).
  update public.senders set ibge_city_code = '2800308', city = 'Aracaju' where id = v_sender;
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_snapshot := public.get_smartflow_readiness(v_freight);
  reset role;
  if v_snapshot -> 'sender' -> 'municipality' ->> 'code' <> '2800308'
    or v_snapshot -> 'sender' -> 'municipality' ->> 'by' <> 'code' then
    raise exception 'FALHA 8: correcao nao apareceu %', v_snapshot -> 'sender';
  end if;

  -- 9. Tempo real e remocao -------------------------------------------------------------------------
  select count(*) into v_count from pg_publication_tables
  where pubname = 'supabase_realtime' and tablename in ('fleet_owners', 'smartflow_fiscal_settings');
  if v_count <> 2 then raise exception 'FALHA 9: tempo real sem as tabelas novas'; end if;
  v_result := public.smartflow_admin_remove_integration(v_tenant, 'antt_ciot');
  select count(*) into v_count
  from public.workspace_integrations i
  join public.workspace_integration_credentials c on c.integration_id = i.id
  where i.tenant_id = v_tenant and i.provider = 'antt_ciot';
  if v_count <> 0 or jsonb_array_length(v_result -> 'integrations') <> 1 then
    raise exception 'FALHA 9: remover a ANTT deixou credencial';
  end if;

  -- 10. Correcao explicita do cadastro (demanda 07) -----------------------------------------------
  if not private.smartflow_valid_renavam('01234567897') or not private.smartflow_valid_renavam('1234567897')
    or private.smartflow_valid_renavam('01234567890') or private.smartflow_valid_renavam('00000000000') then
    raise exception 'FALHA 10: RENAVAM';
  end if;
  if private.smartflow_format_tax_id('44555666000181') <> '44.555.666/0001-81'
    or private.smartflow_format_tax_id('12abc34501de35') <> '12.ABC.345/01DE-35'
    or private.smartflow_format_tax_id('11144477735') <> '111.444.777-35' then
    raise exception 'FALHA 10: mascara de CPF/CNPJ';
  end if;

  -- Leitura nao corrige; outro cliente nao alcanca; modulo desligado bloqueia.
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"district": "Centro"}'), 'SMARTFLOW_PERMISSION_DENIED', '10 leitura', 'authenticated');
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"district": "Centro"}'), 'SMARTFLOW_PERMISSION_DENIED', '10 outro cliente', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L, %L, %L)',
    'owner', null, '{"taxId": "98765432100", "name": "X"}', null, v_other_tenant),
    'MODULE_DISABLED', '10 modulo desligado', 'authenticated');

  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"cnpj": "44555666000181"}'), 'SMARTFLOW_FISCAL_INVALID:cnpj', '10 chave fora da lista', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"taxId": "44555666000182"}'), 'SMARTFLOW_FISCAL_INVALID:taxId', '10 digito do CNPJ', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"taxId": ""}'), 'SMARTFLOW_FISCAL_INVALID:taxId', '10 CNPJ nao se apaga', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"postalCode": "4901"}'), 'SMARTFLOW_FISCAL_INVALID:postalCode', '10 CEP', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{"ibgeCityCode": "9999999"}'), 'SMARTFLOW_FISCAL_INVALID:ibgeCityCode', '10 municipio', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'sender', v_sender, '{}'), 'SMARTFLOW_FISCAL_INVALID:patch', '10 sem campos', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'freight', v_sender, '{"district": "Centro"}'), 'SMARTFLOW_CADASTRO_KIND_INVALID', '10 tipo', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'recipient', v_sender, '{"district": "Centro"}'), 'SMARTFLOW_CADASTRO_NOT_FOUND', '10 id de outro tipo', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L, %L)',
    'sender', v_sender, '{"district": "Centro"}', gen_random_uuid()), 'SMARTFLOW_FREIGHT_NOT_FOUND', '10 frete', 'authenticated');
  -- Recusa nao grava nada pela metade.
  select s.address_district into v_text from public.senders s where s.id = v_sender;
  if v_text is not null then raise exception 'FALHA 10: recusa gravou o bairro'; end if;

  set local role authenticated;
  v_result := public.smartflow_correct_cadastro('sender', v_sender, jsonb_build_object(
    'taxId', '44555666000181', 'number', 'S/N', 'district', 'Centro', 'postalCode', '49010-000',
    'ibgeCityCode', '2800308', 'stateRegistration', 'isento', 'phone', '(79) 3333-4444'), v_freight);
  reset role;
  select * into v_row from public.senders s where s.id = v_sender;
  if v_row.cnpj <> '44.555.666/0001-81' or v_row.postal_code <> '49010000' or v_row.city <> 'Aracaju'
    or v_row.state <> 'SE' or v_row.state_registration <> 'ISENTO' or v_row.phone <> '7933334444'
    or v_row.address_number <> 'S/N' or v_row.address <> 'Rua A' then
    raise exception 'FALHA 10: remetente gravado %', to_jsonb(v_row);
  end if;
  if v_result ->> 'created' <> 'false' or not (v_result -> 'changed' ? 'postal_code')
    or v_result -> 'changed' ? 'ibge_city_code' or v_result -> 'changed' ? 'city' then
    -- O municipio 2800308 e a cidade Aracaju ja tinham sido gravados no item 8.
    raise exception 'FALHA 10: campos alterados %', v_result;
  end if;
  select count(*), max(e.message) into v_count, v_text
  from public.freight_document_events e
  where e.freight_id = v_freight and e.event_type = 'cadastro.corrigido';
  if v_count <> 1
    or v_text <> 'Remetente corrigido no cadastro: CNPJ/CPF, inscrição estadual, número, bairro, CEP, telefone.' then
    raise exception 'FALHA 10: evento da correcao (% / %)', v_count, v_text;
  end if;
  select e.details into v_emitter from public.freight_document_events e
  where e.freight_id = v_freight and e.event_type = 'cadastro.corrigido';
  if v_emitter ->> 'kind' <> 'sender' or v_emitter ->> 'name' <> 'Remetente Fiscal'
    or v_emitter -> 'before' ->> 'postal_code' is not null
    or v_emitter -> 'after' ->> 'postal_code' <> '49010000'
    or v_emitter -> 'before' ->> 'cnpj' <> '44555666000181'
    or (select e.actor_kind from public.freight_document_events e
        where e.freight_id = v_freight and e.event_type = 'cadastro.corrigido') <> 'usuario' then
    raise exception 'FALHA 10: antes e depois %', v_emitter;
  end if;
  -- Repetir a mesma correcao nao muda nada nem polui a timeline.
  set local role authenticated;
  v_result := public.smartflow_correct_cadastro('sender', v_sender,
    '{"postalCode": "49010000", "district": "Centro"}', v_freight);
  reset role;
  select count(*) into v_count from public.freight_document_events e
  where e.freight_id = v_freight and e.event_type = 'cadastro.corrigido';
  if jsonb_array_length(v_result -> 'changed') <> 0 or v_count <> 1 then
    raise exception 'FALHA 10: correcao repetida registrou % (%)', v_count, v_result;
  end if;

  -- Motorista, veiculo e carreta.
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'driver', v_driver, '{"cpf": "12345678900"}'), 'SMARTFLOW_FISCAL_INVALID:cpf', '10 CPF', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'vehicle', v_vehicle, '{"renavam": "01234567890"}'), 'SMARTFLOW_FISCAL_INVALID:renavam', '10 RENAVAM', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'vehicle', v_vehicle, '{"tareKg": "0"}'), 'SMARTFLOW_FISCAL_INVALID:tareKg', '10 tara', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'vehicle', v_vehicle, '{"axles": "21"}'), 'SMARTFLOW_FISCAL_INVALID:axles', '10 eixos', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'trailer', v_trailer2, '{"wheelType": "03"}'), 'SMARTFLOW_FISCAL_INVALID:wheelType', '10 carreta sem rodado', 'authenticated');
  select o.id into v_new_owner from public.fleet_owners o where o.tenant_id = v_other_tenant;
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L)',
    'vehicle', v_vehicle, jsonb_build_object('ownerId', v_new_owner)), 'SMARTFLOW_FISCAL_INVALID:ownerId',
    '10 proprietario de outro cliente', 'authenticated');
  set local role authenticated;
  perform public.smartflow_correct_cadastro('driver', v_driver, '{"cpf": "111.444.777-35"}', v_freight);
  perform public.smartflow_correct_cadastro('trailer', v_trailer2, jsonb_build_object(
    'tareKg', '6800', 'capacityKg', 32000, 'capacityM3', '85,5', 'bodyType', '03', 'licenseUf', 'se',
    'axles', 2, 'renavam', '01234567897'), v_freight);
  reset role;
  select * into v_row from public.trailers t where t.id = v_trailer2;
  if v_row.tare_kg <> 6800 or v_row.capacity_kg <> 32000 or v_row.capacity_m3 <> 85.5
    or v_row.license_uf <> 'SE' or v_row.axles <> 2 or v_row.renavam <> '01234567897' then
    raise exception 'FALHA 10: carreta gravada %', to_jsonb(v_row);
  end if;
  if (select d.cpf from public.drivers d where d.id = v_driver) <> '11144477735' then
    raise exception 'FALHA 10: CPF do motorista';
  end if;

  -- Proprietario novo pelo checklist; o mesmo CPF/CNPJ reaproveita o cadastro.
  perform pg_temp.sf_raises(format('select public.smartflow_correct_cadastro(%L, %L, %L, %L, %L)',
    'owner', null, '{"taxId": "98765432100"}', null, v_tenant), 'SMARTFLOW_FISCAL_INVALID:owner',
    '10 proprietario sem nome', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_correct_cadastro('owner', null, jsonb_build_object(
    'taxId', '987.654.321-00', 'name', 'Novo Agregado', 'rntrc', '12345678', 'uf', 'se',
    'ownerKind', 'tac_agregado'), v_freight, v_tenant);
  v_new_owner := (v_result ->> 'id')::uuid;
  perform public.smartflow_correct_cadastro('trailer', v_trailer2,
    jsonb_build_object('ownerId', v_new_owner), v_freight);
  v_result := public.smartflow_correct_cadastro('owner', null,
    '{"taxId": "98765432100", "name": "Novo Agregado ME"}', null, v_tenant);
  reset role;
  if (v_result ->> 'id')::uuid <> v_new_owner or (v_result ->> 'created')::boolean then
    raise exception 'FALHA 10: proprietario duplicado %', v_result;
  end if;
  select * into v_row from public.fleet_owners o where o.id = v_new_owner;
  if v_row.tax_id <> '98765432100' or v_row.uf <> 'SE' or v_row.owner_kind <> 'tac_agregado'
    or v_row.name <> 'Novo Agregado ME' or v_row.tenant_id <> v_tenant then
    raise exception 'FALHA 10: proprietario gravado %', to_jsonb(v_row);
  end if;
  select count(*) into v_count from public.freight_document_events e
  where e.freight_id = v_freight and e.event_type = 'cadastro.corrigido';
  if v_count <> 5 or not exists (
    select 1 from public.freight_document_events e
    where e.freight_id = v_freight
      and e.message = 'Proprietário cadastrado: CPF/CNPJ, nome, RNTRC, UF, tipo de proprietário.'
  ) then
    raise exception 'FALHA 10: eventos de correcao %', v_count;
  end if;

  -- O retrato mostra a correcao na hora.
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_snapshot := public.get_smartflow_readiness(v_freight);
  reset role;
  if v_snapshot -> 'sender' ->> 'postalCode' <> '49010000' or v_snapshot -> 'driver' ->> 'cpf' <> '11144477735'
    or v_snapshot -> 'trailers' -> 1 -> 'owner' ->> 'name' <> 'Novo Agregado ME'
    or (v_snapshot -> 'trailers' -> 1 ->> 'tareKg')::int <> 6800 then
    raise exception 'FALHA 10: retrato depois da correcao % / %', v_snapshot -> 'sender', v_snapshot -> 'trailers';
  end if;

  raise notice 'smartflow_fiscal_readiness: OK';
end;
$$;

rollback;
