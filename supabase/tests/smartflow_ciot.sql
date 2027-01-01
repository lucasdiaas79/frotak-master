-- SmartFlow documental, Onda 5 (202612300002): CIOT pela ANTT. Validacao do transportador e da
-- frota (20), piso minimo versionado (21), declaracao com trava por frete e um CIOT aberto (23),
-- retorno com verificador, protocolo e aviso (24), consulta sem voltar atras (25), retificacao so
-- de fracionada (26), cancelamento com prazo (27), encerramento ao fim da viagem (28),
-- contingencia so depois de falha tecnica (29) e registro manual de terceiro (U2). Roda numa
-- transacao e desfaz tudo.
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

create function pg_temp.sf_envelope(p_data text) returns jsonb
language sql as $$
  select jsonb_build_object('v', 1, 'alg', 'A256GCM', 'kid', '0123456789abcdef',
    'iv', 'AAAAAAAAAAAAAAAA', 'tag', 'AAAAAAAAAAAAAAAAAAAAAA', 'data', p_data)
$$;

create function pg_temp.sf_upload(p_tenant uuid, p_freight uuid, p_name text, p_mime text,
  p_size bigint default 4096, p_folder text default 'ciot')
returns jsonb
language plpgsql as $$
declare
  v_path text := p_tenant || '/' || p_freight || '/' || p_folder || '/'
    || replace(gen_random_uuid()::text, '-', '') || '-' || p_name;
begin
  insert into storage.objects (bucket_id, name, metadata)
  values ('freight-documents', v_path, jsonb_build_object('mimetype', p_mime, 'size', p_size));
  return jsonb_build_object('path', v_path, 'name', p_name, 'mime', p_mime, 'size', p_size);
end;
$$;

-- Declaracao minima que o mapeador do TMS monta (o banco so confere a forma).
create function pg_temp.sf_payload(p_id text, p_type integer, p_cnpj text, p_justification text default null)
returns jsonb
language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'IdOperacaoTransporte', p_id,
    'TipoOperacao', p_type,
    'CpfCnpjContratado', p_cnpj,
    'RNTRCContratado', '012345678',
    'CpfCnpjContratante', '44555666000181',
    'ValorFrete', '3500.00',
    'DataDeclaracao', to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'IndContingencia', case when p_justification is null then 'false' else 'true' end,
    'JustificativaContingencia', p_justification,
    'DataInicioViagem', to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
    'DataFimViagem', to_char((now() at time zone 'America/Sao_Paulo') + interval '3 days', 'YYYY-MM-DD'),
    'Veiculos', jsonb_build_array(jsonb_build_object('Placa', 'SFA1A11', 'NumeroEixos', '3'),
      jsonb_build_object('Placa', 'SFR1E11', 'NumeroEixos', '3')),
    'DadosCarga', jsonb_build_object('CodigoNaturezaCarga', '0001', 'PesoCarga', '32000.00', 'CodigoTipoCarga', '1')
  ))
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_other_tenant uuid;
  v_membership uuid;
  v_member record;
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_vehicle1 uuid := gen_random_uuid();
  v_vehicle2 uuid := gen_random_uuid();
  v_vehicle3 uuid := gen_random_uuid();
  v_vehicle4 uuid := gen_random_uuid();
  v_driver1 uuid := gen_random_uuid();
  v_driver2 uuid := gen_random_uuid();
  v_driver3 uuid := gen_random_uuid();
  v_driver4 uuid := gen_random_uuid();
  v_f1 uuid;
  v_f2 uuid;
  v_f3 uuid;
  v_f4 uuid;
  v_emitter_cnpj constant text := '11222333000181';
  v_year integer := extract(year from now() at time zone 'America/Sao_Paulo')::integer;
  v_piso_ok jsonb := '{"situacao": "conforme", "versao": "TESTE-SQL", "valorPiso": 2100.5}'::jsonb;
  v_result jsonb;
  v_payload jsonb;
  v_valid uuid;
  v_blocked uuid;
  v_ciot uuid;
  v_ciot2 uuid;
  v_frac uuid;
  v_manual uuid;
  v_manual2 uuid;
  v_rect uuid;
  v_file jsonb;
  v_row record;
  v_count integer;
  v_text text;
  v_corr uuid := gen_random_uuid();
begin
  -- Cliente de teste ------------------------------------------------------------------------------
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-ciot-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_operator, v_manager, v_viewer, v_outsider]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);
  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono CIOT', 'SmartFlow CIOT Ltda', null, v_emitter_cnpj, 'sf-ciot-sql',
    'SmartFlow CIOT', 'sf-ciot-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  select p.tenant_id into v_other_tenant
  from private.provision_tenant(
    v_outsider, 'Outro Dono', 'Outra Transportadora Ltda', null, '99887766000105', 'sf-ciot-outro',
    'Outra', 'sf-ciot-outro', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_other_tenant, 'tms', true, v_platform);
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
  update public.profiles set full_name = 'Operadora CIOT' where id = v_operator;
  update public.profiles set full_name = 'Gestor CIOT' where id = v_manager;

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Pedreira Remetente', '44555666000181', 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destino Ltda', '32165498000139', 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership)
    values (v_driver1, v_tenant, 'Motorista Um', 'propria'), (v_driver2, v_tenant, 'Motorista Dois', 'terceiro'),
           (v_driver3, v_tenant, 'Motorista Tres', 'propria'), (v_driver4, v_tenant, 'Motorista Quatro', 'propria');
  insert into public.vehicles (id, tenant_id, plate, type, ownership, axles)
    values (v_vehicle1, v_tenant, 'SFA1A11', 'CAVALO TRATOR', 'propria', 3),
           (v_vehicle2, v_tenant, 'SFT2B22', 'CAVALO TRATOR', 'terceiro', 3),
           (v_vehicle3, v_tenant, 'SFC3C33', 'CAVALO TRATOR', 'propria', 3),
           (v_vehicle4, v_tenant, 'SFD4D44', 'CAVALO TRATOR', 'propria', 3);
  insert into public.smartflow_fiscal_settings (workspace_id, tenant_id, cnpj, legal_name,
    state_registration, tax_regime, rntrc, address_street, address_number, address_district,
    postal_code, ibge_city_code)
  values (v_workspace, v_tenant, v_emitter_cnpj, 'SmartFlow CIOT Ltda', '271234567', '3', '12345678',
    'Rua do Porto', '200', 'Industrial', '49000000', '2800308');

  perform pg_temp.sf_login(v_owner);
  v_f1 := (public.link_vehicle_operation(v_vehicle1, v_driver1, null, null,
    v_sender, v_recipient, v_product, 3500, 'FOB', 30, 'fixed', null)).current_freight_id;
  v_f2 := (public.link_vehicle_operation(v_vehicle2, v_driver2, null, null,
    v_sender, v_recipient, v_product, 2800, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_f3 := (public.link_vehicle_operation(v_vehicle3, v_driver3, null, null,
    v_sender, v_recipient, v_product, 1900, 'CIF', 0, 'fixed', null)).current_freight_id;
  v_f4 := (public.link_vehicle_operation(v_vehicle4, v_driver4, null, null,
    v_sender, v_recipient, v_product, 2500, 'CIF', 0, 'fixed', null)).current_freight_id;
  perform public.set_vehicle_status(v_vehicle1, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle2, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  perform public.set_vehicle_status(v_vehicle3, 'parado-aguardando-carga', 'Operador', 'Carregou.', 'AGUARDANDO_NOTA');
  v_payload := pg_temp.sf_payload('900000000011', 1, v_emitter_cnpj);

  -- 1. Acesso: so a service_role escreve; modulo desligado recusa ----------------------------------
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr, '{}'), '42501', '1 usuario declara', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_antt_access(%L)', v_tenant), '42501',
    '1 usuario le o certificado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_reserve(%L, %s)', v_tenant, v_year), '42501',
    '1 usuario reserva numero', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_save_validation(%L, %L, %L, %L)', v_f1, v_operator,
    v_corr, '{"outcome": "liberado", "environment": "homologacao"}'), '42501', '1 usuario grava validacao', 'authenticated');
  perform pg_temp.sf_raises('select count(*) from public.smartflow_ciot_sequences', '42501', '1 usuario le a sequencia', 'authenticated');
  perform pg_temp.sf_raises(format('insert into public.freight_antt_validations (tenant_id, freight_id, environment, outcome) values (%L, %L, %L, %L)',
    v_tenant, v_f1, 'homologacao', 'liberado'), '42501', '1 usuario grava validacao direto', 'authenticated');
  perform pg_temp.sf_raises('insert into public.smartflow_piso_versions (id, norma, situacao, vigencia_inicio, fonte) values (''X-1'', ''Norma'', ''oficial'', current_date, ''fonte'')',
    '42501', '1 usuario grava piso', 'authenticated');
  perform pg_temp.sf_raises(format('select public.get_smartflow_ciot(%L)', v_f1), 'MODULE_DISABLED',
    '1 modulo desligado: leitura', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2, '{}'),
    'MODULE_DISABLED', '1 modulo desligado: registro manual', 'authenticated');
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year)), 'MODULE_DISABLED', '1 modulo desligado: declaracao', 'service_role');

  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  -- 2. Permissoes de encerrar e de cancelar (D53) --------------------------------------------------
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.smartflow_action_actor(v_f1, 'smartflow.documents.close');
  v_result := public.smartflow_action_actor(v_f1, 'smartflow.documents.issue');
  reset role;
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_f1, 'smartflow.documents.cancel'),
    'SMARTFLOW_PERMISSION_DENIED', '2 operador nao cancela', 'authenticated');
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_action_actor(%L, %L)', v_f1, 'smartflow.documents.close'),
    'SMARTFLOW_PERMISSION_DENIED', '2 leitura nao encerra', 'authenticated');

  -- 3. ANTT do cliente -----------------------------------------------------------------------------
  perform pg_temp.sf_login(null, 'service_role');
  v_result := public.smartflow_antt_access(v_tenant);
  if (v_result ->> 'ready')::boolean or (v_result ->> 'configured')::boolean then
    raise exception 'FALHA 3: ANTT pronta sem cadastro %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year)), 'SMARTFLOW_CIOT_ANTT_NOT_READY', '3 sem ANTT');

  perform pg_temp.sf_login(null);
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'secrets', jsonb_build_object('certificate', pg_temp.sf_envelope('Y2VydGlmaWNhZG8')),
    'certificate', jsonb_build_object('notAfter', now() + interval '200 days', 'sha256', repeat('a', 64)),
    'baseUrls', jsonb_build_object('homologacao', 'https://localhost:57592/pefServices'),
    'test', jsonb_build_object('environment', 'homologacao', 'result',
      jsonb_build_object('ok', true, 'eligible', false, 'message', 'Não é ETC')),
    'status', 'active'), 'qa@frotak.test');
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year)), 'SMARTFLOW_CIOT_ANTT_NOT_READY', '3 empresa nao elegivel');
  perform pg_temp.sf_login(null);
  perform public.smartflow_admin_save_integration(v_tenant, 'antt_ciot', jsonb_build_object(
    'test', jsonb_build_object('environment', 'homologacao', 'result',
      jsonb_build_object('ok', true, 'eligible', true, 'message', 'ETC ativa'))), 'qa@frotak.test');
  perform pg_temp.sf_login(null, 'service_role');
  v_result := public.smartflow_antt_access(v_tenant);
  if not (v_result ->> 'ready')::boolean or not (v_result ->> 'eligible')::boolean
    or v_result ->> 'status' <> 'active' or v_result ->> 'environment' <> 'homologacao'
    or v_result -> 'certificate' ->> 'data' <> 'Y2VydGlmaWNhZG8'
    or v_result ->> 'baseUrl' <> 'https://localhost:57592/pefServices'
    or v_result -> 'emitter' ->> 'rntrc' <> '12345678' then
    raise exception 'FALHA 3: acesso a ANTT %', v_result;
  end if;

  -- Versao de teste do piso (so migration grava; aqui o teste roda como dono do banco).
  insert into public.smartflow_piso_versions (id, norma, situacao, vigencia_inicio, fonte, parametros)
  values ('TESTE-SQL', 'Tabela de teste (não oficial)', 'teste', current_date - 10, 'Teste SQL',
    '{"retornoVazio": {"fatorCcd": 0.92}}');
  insert into public.smartflow_piso_coefficients (version_id, tabela, tipo_carga, eixos, ccd, cc)
  values ('TESTE-SQL', 'A', 1, 6, 6.5, 650), ('TESTE-SQL', 'C', 1, 6, 7.1, 700), ('TESTE-SQL', 'B', 1, 6, 5, 500);

  -- 4. Validacao do transportador e da frota (20) --------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_save_validation(%L, %L, %L, %L)', v_f1, v_operator,
    v_corr, '{"outcome": "talvez", "environment": "homologacao"}'), 'SMARTFLOW_CIOT_RESULT_INVALID', '4 resultado invalido');
  v_result := public.smartflow_ciot_save_validation(v_f1, v_operator, v_corr, jsonb_build_object(
    'outcome', 'bloqueado', 'environment', 'homologacao', 'plates', jsonb_build_array('SFA1A11', 'sfr1e11', 'x'),
    'reasons', jsonb_build_array('A placa SFR1E11 não está na frota da empresa na ANTT.'),
    'warnings', jsonb_build_array('Razão social diferente do cadastro.'),
    'transporter', jsonb_build_object('rntrc', '012345678', 'situacao', 'ATIVO'), 'protocol', 'P-1',
    'message', 'Validação bloqueada.'));
  v_blocked := (v_result ->> 'validationId')::uuid;
  select * into v_row from public.freight_antt_validations where id = v_blocked;
  if v_row.outcome <> 'bloqueado' or v_row.plates <> array['SFA1A11', 'SFR1E11'] or v_row.checked_by <> v_operator
    or v_row.checked_by_label <> 'Operadora CIOT' or v_row.transporter ->> 'situacao' <> 'ATIVO' then
    raise exception 'FALHA 4: validacao gravada %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where freight_id = v_f1 and event_type = 'ciot.validacao_bloqueada';
  if v_row.id is null or v_row.actor_label <> 'Operadora CIOT' or v_row.integration <> 'antt'
    or v_row.details -> 'motivos' ->> 0 not like 'A placa SFR1E11%' or v_row.details ->> 'validacao' <> v_blocked::text then
    raise exception 'FALHA 4: evento da validacao bloqueada %', to_jsonb(v_row);
  end if;
  perform pg_temp.sf_raises(format('update public.freight_antt_validations set outcome = %L where id = %L', 'liberado', v_blocked),
    'SMARTFLOW_HISTORY_IMMUTABLE', '4 validacao nao muda');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_blocked, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_VALIDATION_REQUIRED', '4 validacao bloqueada');
  v_valid := (public.smartflow_ciot_save_validation(v_f1, v_operator, v_corr, jsonb_build_object(
    'outcome', 'liberado', 'environment', 'homologacao', 'plates', jsonb_build_array('SFA1A11'))) ->> 'validationId')::uuid;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f2, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_MANUAL_ONLY', '4 terceiro so registra a mao');

  -- 5. Piso minimo (21) ----------------------------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid)),
    'SMARTFLOW_CIOT_PISO_CONFIRMATION', '5 lotacao sem piso');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid,
      'piso', '{"situacao": "abaixo", "versao": "TESTE-SQL"}'::jsonb)),
    'SMARTFLOW_CIOT_BELOW_PISO', '5 abaixo do piso');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid,
      'piso', '{"situacao": "sem_tabela"}'::jsonb)),
    'SMARTFLOW_CIOT_PISO_CONFIRMATION', '5 sem tabela e sem confirmacao');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid,
      'piso', '{"situacao": "conforme", "versao": "NAO-EXISTE"}'::jsonb)),
    'SMARTFLOW_CIOT_PISO_CONFIRMATION', '5 versao inexistente');
  perform pg_temp.sf_raises('insert into public.smartflow_piso_coefficients (version_id, tabela, tipo_carga, eixos, ccd, cc) values (''TESTE-SQL'', ''A'', 1, 8, 1, 1)',
    '23514', '5 eixos fora da tabela');

  -- 6. Declaracao (23) ----------------------------------------------------------------------------
  if public.smartflow_ciot_reserve(v_tenant, v_year) <> 1 or public.smartflow_ciot_reserve(v_tenant, v_year) <> 2 then
    raise exception 'FALHA 6: sequencia do identificador';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000099', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_PAYLOAD_INVALID', '6 identificador diferente do enviado');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'producao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_ANTT_NOT_READY', '6 ambiente diferente do ativo');
  v_result := public.smartflow_ciot_begin(v_f1, v_operator, v_payload, '{"valor_frete": {"origem": "auto"}}',
    'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok));
  v_ciot := (v_result ->> 'documentId')::uuid;
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'processando' or v_row.provider <> 'antt' or v_row.antt_operation_id <> '900000000011'
    or v_row.antt_operation_year <> v_year or v_row.ciot_code is not null or v_row.sent_payload <> v_payload
    or v_row.reference <> 'CIOT' || replace(v_ciot::text, '-', '') or v_row.metadata ->> 'validacao' <> v_valid::text
    or v_row.metadata -> 'piso' ->> 'versao' <> 'TESTE-SQL' or v_row.sync_due_at <= now()
    or (v_result ->> 'reused')::boolean then
    raise exception 'FALHA 6: CIOT aberto %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.processando';
  if v_row.actor_label <> 'Operadora CIOT' or v_row.integration <> 'antt' or v_row.correlation_id <> v_corr
    or v_row.details ->> 'operacao' <> '900000000011' then
    raise exception 'FALHA 6: evento do envio %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_f1) <> 'CIOT_PROCESSANDO' then
    raise exception 'FALHA 6: microstatus do envio';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_IN_PROGRESS', '6 segundo envio');
  perform pg_temp.sf_raises(format('insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, reference) values (%L, %L, %L, %L, %L, %L)',
    v_tenant, v_f1, 'ciot', 'pendente', 'antt', 'CIOTDUPLICADO1'), '23505', '6 dois CIOT abertos no frete');

  -- 7. Falha tecnica no envio: ANTT indisponivel, nao rejeicao (29) --------------------------------
  perform public.smartflow_ciot_attempt(v_f1, v_ciot, v_operator, jsonb_build_object(
    'operation', 'declaracao', 'environment', 'homologacao', 'correlationId', v_corr, 'method', 'POST',
    'endpoint', 'https://localhost:57592/pefServices/DeclaracaoOperacaoTransporte', 'request', v_payload,
    'outcome', 'erro_tecnico', 'errorCode', 'timeout', 'errorMessage', 'A ANTT não respondeu em 25 segundos.'));
  v_result := public.smartflow_ciot_apply(v_ciot, jsonb_build_object('status', 'processando',
    'errorMessage', 'A ANTT não respondeu em 25 segundos.', 'errorCode', 'timeout'), 'emissao', v_operator, v_corr);
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'processando' or v_row.metadata -> 'ultimaFalha' ->> 'mensagem' <> 'A ANTT não respondeu em 25 segundos.'
    or v_row.last_error_kind is distinct from 'tecnico' or v_row.last_error_code is distinct from 'timeout'
    or v_row.last_error_message is distinct from 'A ANTT não respondeu em 25 segundos.'
    or v_row.sync_due_at > now() + interval '20 seconds' or v_row.sync_attempts <> 0 then
    raise exception 'FALHA 7: falha tecnica %', to_jsonb(v_row);
  end if;
  if not exists (select 1 from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.antt_indisponivel') then
    raise exception 'FALHA 7: evento de indisponibilidade';
  end if;
  if exists (select 1 from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.rejeitado') then
    raise exception 'FALHA 7: falha tecnica virou rejeicao';
  end if;
  if private.smartflow_ciot_contingency_since(v_f1) is null then
    raise exception 'FALHA 7: contingencia nao liberada depois da falha tecnica';
  end if;

  -- 8. Contingencia (29) ---------------------------------------------------------------------------
  v_payload := pg_temp.sf_payload('900000000022', 1, v_emitter_cnpj, 'ANTT fora do ar desde as 10h');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000022', 'operationYear', v_year, 'piso', v_piso_ok,
      'contingency', jsonb_build_object('justificativa', 'ANTT fora do ar desde as 10h'))),
    'SMARTFLOW_CIOT_OPERATION_ID_MISMATCH', '8 contingencia com outro identificador');
  v_payload := pg_temp.sf_payload('900000000011', 1, v_emitter_cnpj, 'curta');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'piso', v_piso_ok,
      'contingency', jsonb_build_object('justificativa', 'curta'))),
    'SMARTFLOW_CIOT_CONTINGENCY_REASON', '8 justificativa curta');
  v_payload := pg_temp.sf_payload('900000000011', 1, v_emitter_cnpj, 'ANTT fora do ar desde as 10h');
  v_result := public.smartflow_ciot_begin(v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000011', 'operationYear', v_year, 'piso', v_piso_ok,
      'contingency', jsonb_build_object('justificativa', '  ANTT fora do ar   desde as 10h ')));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if (v_result ->> 'documentId')::uuid <> v_ciot or v_result ->> 'previousStatus' <> 'processando'
    or v_row.status <> 'contingencia' or v_row.ciot_code <> '900000000011'
    or v_row.metadata -> 'contingencia' ->> 'justificativa' <> 'ANTT fora do ar desde as 10h'
    or v_row.metadata -> 'contingencia' ->> 'situacao' <> 'aguardando' then
    raise exception 'FALHA 8: contingencia registrada %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.contingencia';
  if v_row.message <> 'Justificativa: ANTT fora do ar desde as 10h' or v_row.from_status <> 'processando' then
    raise exception 'FALHA 8: evento da contingencia %', to_jsonb(v_row);
  end if;
  if private.smartflow_stream_status(v_f1, 'ciot') <> 'contingencia'
    or (select doc_summary ->> 'ciot' from public.freight_smartflow where freight_id = v_f1) <> 'contingencia'
    or (select doc_status from public.freight_smartflow where freight_id = v_f1) = 'CIOT_PROCESSANDO' then
    raise exception 'FALHA 8: contingencia ainda conta como processando';
  end if;
  -- A mensagem da contingencia nao vaza para o evento do microstatus.
  if exists (select 1 from public.freight_document_events where freight_id = v_f1 and event_type = 'microstatus.alterado'
    and message like 'Justificativa%') then
    raise exception 'FALHA 8: justificativa vazou para o microstatus';
  end if;

  -- 9. Transmissao da contingencia e retorno (24, 25) ---------------------------------------------
  update public.freight_fiscal_documents set sync_due_at = now() - interval '1 second' where id = v_ciot;
  v_result := public.smartflow_ciot_due(10);
  if jsonb_array_length(v_result) <> 1 or v_result -> 0 ->> 'job' <> 'transmitir'
    or v_result -> 0 -> 'payload' ->> 'IndContingencia' <> 'true' or v_result -> 0 ->> 'operationId' <> '900000000011' then
    raise exception 'FALHA 9: trabalho da contingencia %', v_result;
  end if;
  if jsonb_array_length(public.smartflow_ciot_due(10)) <> 0 then
    raise exception 'FALHA 9: o mesmo trabalho saiu duas vezes';
  end if;
  v_result := public.smartflow_ciot_apply(v_ciot, jsonb_build_object('status', 'contingencia',
    'errorMessage', 'ANTT ainda fora do ar.'), 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'contingencia' or v_row.sync_attempts <> 1 or v_row.sync_due_at is null
    or v_row.metadata -> 'ultimaFalha' ->> 'mensagem' <> 'ANTT ainda fora do ar.' then
    raise exception 'FALHA 9: contingencia sem resposta %', to_jsonb(v_row);
  end if;
  v_result := public.smartflow_ciot_apply(v_ciot, jsonb_build_object('status', 'gerado',
    'code', '900000000011', 'verifier', '4321', 'protocol', 'PROT-123', 'codes', jsonb_build_array('110'),
    'messages', jsonb_build_array('Operação declarada'), 'operation', 'transmissao',
    'notice', 'Transportador com pendência de cadastro na ANTT: regularize em 30 dias.',
    'raw', '{"Protocolo": "PROT-123"}'::jsonb), 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'gerado' or v_row.ciot_code <> '900000000011' or v_row.ciot_verifier <> '4321'
    or v_row.protocol <> 'PROT-123' or v_row.antt_notice not like 'Transportador com pendência%'
    or v_row.authorized_at is null or v_row.sync_due_at is not null or v_row.metadata ? 'ultimaFalha'
    or v_row.metadata -> 'contingencia' ->> 'situacao' <> 'transmitida'
    or v_row.metadata -> 'antt' -> 'codigos' ->> 0 <> '110' or v_row.provider_response ->> 'Protocolo' <> 'PROT-123' then
    raise exception 'FALHA 9: CIOT gerado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.gerado';
  if v_row.actor_label <> 'ANTT' or v_row.actor_kind <> 'integracao' or v_row.details ->> 'verificador' <> '4321'
    or v_row.details ->> 'aviso' not like 'Transportador%' then
    raise exception 'FALHA 9: evento do CIOT gerado %', to_jsonb(v_row);
  end if;
  select count(*) into v_count from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.aviso_transportador';
  if v_count <> 1 then
    raise exception 'FALHA 9: aviso do transportador na timeline (%)', v_count;
  end if;
  -- Mesmo retorno de novo nao repete o aviso; resposta velha nao volta atras (25).
  perform public.smartflow_ciot_apply(v_ciot, jsonb_build_object('status', 'gerado', 'code', '900000000011',
    'verifier', '4321', 'notice', 'Transportador com pendência de cadastro na ANTT: regularize em 30 dias.'), 'operador', v_operator);
  v_result := public.smartflow_ciot_apply(v_ciot, jsonb_build_object('status', 'rejeitado', 'errorMessage', 'velha'), 'agendada');
  if (v_result ->> 'applied')::boolean or v_result ->> 'status' <> 'gerado' then
    raise exception 'FALHA 9: rejeicao velha mudou o CIOT %', v_result;
  end if;
  select count(*) into v_count from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.aviso_transportador';
  if v_count <> 1 or not exists (select 1 from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.consultado') then
    raise exception 'FALHA 9: consulta repetiu o aviso ou nao ficou registrada';
  end if;
  if (select doc_summary ->> 'ciot' from public.freight_smartflow where freight_id = v_f1) <> 'gerado' then
    raise exception 'FALHA 9: frente do CIOT';
  end if;
  -- O contexto do rascunho leva o verificador e o aviso (MDF-e e motorista) e o piso vigente.
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  v_result := public.get_smartflow_document_context(v_f1);
  reset role;
  if v_result -> 'documents' -> 0 ->> 'ciotVerifier' <> '4321' or v_result -> 'documents' -> 0 ->> 'anttNotice' is null
    or v_result -> 'piso' -> 'versions' -> 0 ->> 'id' <> 'TESTE-SQL'
    or jsonb_array_length(v_result -> 'piso' -> 'versions' -> 0 -> 'coeficientes') <> 2 then
    raise exception 'FALHA 9: contexto do rascunho %', v_result -> 'documents';
  end if;
  -- A tabela oficial (D84) vem junto, so com as tabelas A e C que o TMS usa.
  if not exists (
    select 1 from jsonb_array_elements(v_result -> 'piso' -> 'versions') v
    where v ->> 'id' = 'ANTT-SUROC-22-2026' and v ->> 'situacao' = 'oficial'
      and (v -> 'parametros' ->> 'retornoVazioFator')::numeric = 0.92
      and jsonb_array_length(v -> 'coeficientes') = 156
      and not exists (select 1 from jsonb_array_elements(v -> 'coeficientes') c where c ->> 'tabela' not in ('A', 'C'))
  ) then
    raise exception 'FALHA 9: tabela oficial fora do contexto do rascunho %', v_result -> 'piso';
  end if;
  perform pg_temp.sf_login(null, 'service_role');

  -- 10. Cancelamento (27) --------------------------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_ciot, v_manager, 'curto'),
    'SMARTFLOW_CIOT_CANCEL_REASON', '10 motivo curto');
  update public.freight_fiscal_documents set sent_payload = jsonb_set(sent_payload, '{DataInicioViagem}',
    to_jsonb(to_char((now() at time zone 'America/Sao_Paulo') - interval '2 days', 'YYYY-MM-DD'))) where id = v_ciot;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_ciot, v_manager, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_CANCEL_DEADLINE', '10 fora do prazo de 24 horas');
  update public.freight_fiscal_documents set sent_payload = jsonb_set(sent_payload, '{DataInicioViagem}',
    to_jsonb(to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'))) where id = v_ciot;
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment, reference)
  values (v_tenant, v_f1, 'mdfe', 'autorizado', 'focus_nfe', 'homologacao', 'MDFETESTECIOT1');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_ciot, v_manager, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_CANCEL_MDFE', '10 MDF-e autorizado leva o CIOT');
  update public.freight_fiscal_documents set status = 'cancelado' where reference = 'MDFETESTECIOT1';
  v_result := public.smartflow_ciot_begin_cancel(v_ciot, v_manager, 'Viagem desistida pelo cliente');
  if v_result ->> 'code' <> '900000000011' or v_result ->> 'verifier' <> '4321' then
    raise exception 'FALHA 10: pedido de cancelamento %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_ciot, v_manager, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_CANCEL_IN_PROGRESS', '10 cancelamento em andamento');
  perform public.smartflow_ciot_finish_cancel(v_ciot, v_manager, jsonb_build_object('outcome', 'recusado',
    'codes', jsonb_build_array('235'), 'message', 'Operação já consultada pela fiscalização.'));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'gerado' or v_row.metadata -> 'cancelamento' ->> 'situacao' <> 'recusado'
    or not exists (select 1 from public.freight_document_events where document_id = v_ciot
      and event_type = 'ciot.cancelamento_recusado' and message = 'Operação já consultada pela fiscalização.') then
    raise exception 'FALHA 10: cancelamento recusado %', to_jsonb(v_row);
  end if;
  perform public.smartflow_ciot_begin_cancel(v_ciot, v_manager, 'Viagem desistida pelo cliente');
  perform public.smartflow_ciot_finish_cancel(v_ciot, v_manager, jsonb_build_object('outcome', 'cancelado',
    'protocol', 'CANC-1', 'codes', jsonb_build_array('110')));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot;
  if v_row.status <> 'cancelado' or v_row.cancel_reason <> 'Viagem desistida pelo cliente' or v_row.cancelled_at is null
    or v_row.metadata -> 'cancelamento' ->> 'protocolo' <> 'CANC-1' then
    raise exception 'FALHA 10: CIOT cancelado %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_ciot and event_type = 'ciot.cancelado';
  if v_row.message <> 'Motivo: Viagem desistida pelo cliente' or v_row.actor_label <> 'Gestor CIOT' then
    raise exception 'FALHA 10: evento do cancelamento %', to_jsonb(v_row);
  end if;
  if private.smartflow_stream_status(v_f1, 'ciot') <> 'pendente' then
    raise exception 'FALHA 10: frente do CIOT depois do cancelamento';
  end if;

  -- 11. Nova declaracao depois do cancelamento; rejeicao de negocio (23) --------------------------
  v_payload := pg_temp.sf_payload('900000000033', 1, v_emitter_cnpj);
  v_result := public.smartflow_ciot_begin(v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000033', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok));
  v_ciot2 := (v_result ->> 'documentId')::uuid;
  if v_ciot2 = v_ciot or (select replaces_document_id from public.freight_fiscal_documents where id = v_ciot2) <> v_ciot then
    raise exception 'FALHA 11: novo CIOT nao aponta o cancelado';
  end if;
  perform public.smartflow_ciot_attempt(v_f1, v_ciot2, v_operator, jsonb_build_object(
    'operation', 'declaracao', 'outcome', 'erro_negocio', 'errorCode', '291'));
  perform public.smartflow_ciot_apply(v_ciot2, jsonb_build_object('status', 'rejeitado', 'errorCode', '291',
    'errorMessage', 'Valor do frete abaixo do piso mínimo.', 'codes', jsonb_build_array('291'),
    'errors', jsonb_build_array(jsonb_build_object('codigo', '291', 'mensagem', 'Valor do frete abaixo do piso mínimo.'))),
    'emissao', v_operator, v_corr);
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if v_row.status <> 'rejeitado' or v_row.last_error_kind <> 'negocio' or v_row.last_error_code <> '291'
    or v_row.metadata -> 'erros' -> 0 ->> 'codigo' <> '291' then
    raise exception 'FALHA 11: rejeicao %', to_jsonb(v_row);
  end if;
  if (select doc_status from public.freight_smartflow where freight_id = v_f1) <> 'CIOT_REJEITADO' then
    raise exception 'FALHA 11: microstatus da rejeicao';
  end if;
  v_payload := pg_temp.sf_payload('900000000033', 1, v_emitter_cnpj, 'ANTT fora do ar desde as 10h');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000033', 'operationYear', v_year, 'piso', v_piso_ok,
      'contingency', jsonb_build_object('justificativa', 'ANTT fora do ar desde as 10h'))),
    'SMARTFLOW_CIOT_CONTINGENCY_NOT_ALLOWED', '11 rejeicao de negocio nao vira contingencia');
  v_payload := pg_temp.sf_payload('900000000044', 1, v_emitter_cnpj);
  v_result := public.smartflow_ciot_begin(v_f1, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000044', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if (v_result ->> 'documentId')::uuid <> v_ciot2 or v_result ->> 'previousStatus' <> 'rejeitado'
    or v_row.antt_operation_id <> '900000000044' or v_row.metadata -> 'operacoesAnteriores' -> 0 ->> 'id' <> '900000000033'
    or v_row.last_error_code is not null then
    raise exception 'FALHA 11: nova tentativa %', to_jsonb(v_row);
  end if;
  -- Consulta encontra o CIOT (sem aviso: a consulta nao devolve o AvisoTransportador).
  perform public.smartflow_ciot_apply(v_ciot2, jsonb_build_object('status', 'gerado', 'code', '900000000044',
    'verifier', '1111', 'operation', 'consulta'), 'agendada');
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if v_row.status <> 'gerado' or not (v_row.metadata ->> 'avisoNaoRecuperado')::boolean then
    raise exception 'FALHA 11: CIOT recuperado pela consulta %', to_jsonb(v_row);
  end if;

  -- 12. Encerramento ao fim da viagem (28) --------------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_close(%L, %L)', v_ciot2, v_operator),
    'SMARTFLOW_CIOT_CLOSE_TOO_EARLY', '12 encerrar antes do fim da viagem');
  perform pg_temp.sf_release(v_f1);
  update public.vehicles set freight_stage = 'ENTREGA_FINALIZADA' where id = v_vehicle1;
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if v_row.metadata -> 'encerramento' ->> 'situacao' <> 'agendado' or v_row.sync_due_at < now() + interval '4 minutes'
    or not exists (select 1 from public.freight_document_events where document_id = v_ciot2 and event_type = 'ciot.encerramento_agendado') then
    raise exception 'FALHA 12: encerramento agendado %', to_jsonb(v_row);
  end if;
  -- Cartao voltou antes do envio: o agendador desagenda.
  update public.vehicles set freight_stage = 'ENTREGUE_AG_FINALIZACAO' where id = v_vehicle1;
  update public.freight_fiscal_documents set sync_due_at = now() - interval '1 second' where id = v_ciot2;
  v_result := public.smartflow_ciot_due(10);
  if jsonb_array_length(v_result) <> 0
    or (select metadata -> 'encerramento' ->> 'situacao' from public.freight_fiscal_documents where id = v_ciot2) <> 'aguardando' then
    raise exception 'FALHA 12: viagem voltou e o encerramento continuou agendado % %', v_result,
      (select metadata -> 'encerramento' from public.freight_fiscal_documents where id = v_ciot2);
  end if;
  update public.vehicles set freight_stage = 'ENTREGA_FINALIZADA' where id = v_vehicle1;
  update public.freight_fiscal_documents set sync_due_at = now() - interval '1 second' where id = v_ciot2;
  v_result := public.smartflow_ciot_due(10);
  if jsonb_array_length(v_result) <> 1 or v_result -> 0 ->> 'job' <> 'encerrar' then
    raise exception 'FALHA 12: trabalho de encerramento %', v_result;
  end if;
  v_result := public.smartflow_ciot_begin_close(v_ciot2, null);
  if v_result ->> 'operationType' <> '1' or v_result ->> 'weight' <> '32000.00' or v_result ->> 'code' <> '900000000044' then
    raise exception 'FALHA 12: dados do encerramento %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_close(%L, %L)', v_ciot2, v_operator),
    'SMARTFLOW_CIOT_CLOSE_IN_PROGRESS', '12 encerramento em andamento');
  perform public.smartflow_ciot_finish_close(v_ciot2, null, jsonb_build_object('outcome', 'erro', 'message', 'Tempo esgotado.'));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if v_row.status <> 'gerado' or v_row.metadata -> 'encerramento' ->> 'situacao' <> 'erro' or v_row.sync_attempts <> 1
    or v_row.sync_due_at is null
    or not exists (select 1 from public.freight_document_events where document_id = v_ciot2 and event_type = 'ciot.encerramento_falhou') then
    raise exception 'FALHA 12: falha no encerramento %', to_jsonb(v_row);
  end if;
  perform public.smartflow_ciot_begin_close(v_ciot2, v_operator);
  perform public.smartflow_ciot_finish_close(v_ciot2, v_operator, jsonb_build_object('outcome', 'encerrado', 'protocol', 'ENC-1'));
  select * into v_row from public.freight_fiscal_documents where id = v_ciot2;
  if v_row.status <> 'encerrado' or v_row.closed_at is null or v_row.sync_due_at is not null
    or v_row.metadata -> 'encerramento' ->> 'protocolo' <> 'ENC-1' or private.smartflow_stream_status(v_f1, 'ciot') <> 'encerrado' then
    raise exception 'FALHA 12: CIOT encerrado %', to_jsonb(v_row);
  end if;
  if not exists (select 1 from public.freight_document_events where document_id = v_ciot2 and event_type = 'ciot.encerrado'
    and actor_label = 'Operadora CIOT') then
    raise exception 'FALHA 12: evento do encerramento';
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_ciot2, v_manager, 'Depois de encerrado nao cancela'),
    'SMARTFLOW_CIOT_NOT_GENERATED', '12 encerrado nao cancela');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin(%L, %L, %L, %L, %L, %L, %L, %L)',
    v_f1, v_operator, pg_temp.sf_payload('900000000055', 1, v_emitter_cnpj), '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000055', 'operationYear', v_year, 'validationId', v_valid, 'piso', v_piso_ok)),
    'SMARTFLOW_CIOT_ALREADY_GENERATED', '12 nao declara de novo depois de encerrado');

  -- 13. Retificacao so de carga fracionada (26) ---------------------------------------------------
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_ciot2, v_manager,
    '{"valorFrete": "4000"}', 'Valor combinado mudou'), 'SMARTFLOW_CIOT_NOT_GENERATED', '13 encerrado nao retifica');
  v_valid := (public.smartflow_ciot_save_validation(v_f3, v_operator, v_corr, jsonb_build_object(
    'outcome', 'liberado', 'environment', 'homologacao', 'plates', jsonb_build_array('SFC3C33'))) ->> 'validationId')::uuid;
  v_payload := pg_temp.sf_payload('900000000066', 2, v_emitter_cnpj);
  v_frac := (public.smartflow_ciot_begin(v_f3, v_operator, v_payload, '{}', 'abcdef12', 'homologacao', v_corr,
    jsonb_build_object('operationId', '900000000066', 'operationYear', v_year, 'validationId', v_valid,
      'piso', '{"situacao": "nao_aplicavel"}'::jsonb)) ->> 'documentId')::uuid;
  perform public.smartflow_ciot_apply(v_frac, jsonb_build_object('status', 'gerado', 'code', '900000000066',
    'verifier', '2222', 'protocol', 'P-FRAC'), 'emissao', v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_frac, v_manager,
    '{"destino": "x"}', 'Valor combinado mudou'), 'SMARTFLOW_CIOT_RECTIFY_INVALID', '13 campo fora da lista');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_frac, v_manager,
    '{"valorFrete": "3500"}', 'Valor combinado mudou'), 'SMARTFLOW_CIOT_RECTIFY_UNCHANGED', '13 nada mudou');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_frac, v_manager,
    '{"valorFrete": "-1"}', 'Valor combinado mudou'), 'SMARTFLOW_CIOT_RECTIFY_INVALID', '13 valor negativo');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_frac, v_manager,
    '{"valorFrete": "4000"}', 'curto'), 'SMARTFLOW_CIOT_RECTIFY_REASON', '13 motivo curto');
  v_result := public.smartflow_ciot_begin_rectification(v_frac, v_manager,
    '{"valorFrete": "4000", "pesoCarga": "31000.5", "tipoCarga": "05"}', 'Valor e peso conferidos na balança');
  v_rect := (v_result ->> 'rectificationId')::uuid;
  if v_result -> 'after' ->> 'valorFrete' <> '4000.00' or v_result -> 'after' ->> 'pesoCarga' <> '31000.50'
    or v_result -> 'after' ->> 'tipoCarga' <> '5' or v_result -> 'before' ->> 'valorFrete' <> '3500.00'
    or v_result -> 'after' ->> 'naturezaCarga' <> '0001' then
    raise exception 'FALHA 13: pedido de retificacao %', v_result;
  end if;
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_rectification(%L, %L, %L, %L)', v_frac, v_manager,
    '{"valorFrete": "4100"}', 'Outra mudança no valor'), 'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS', '13 retificacao em andamento');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_frac, v_manager, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_RECTIFY_IN_PROGRESS', '13 cancelar durante a retificacao');
  perform public.smartflow_ciot_finish_rectification(v_rect, v_manager, jsonb_build_object('outcome', 'recusada',
    'codes', jsonb_build_array('236'), 'message', 'Prazo de retificação encerrado.'));
  if (select status from public.freight_ciot_rectifications where id = v_rect) <> 'recusada'
    or (select metadata ? 'vigente' from public.freight_fiscal_documents where id = v_frac) then
    raise exception 'FALHA 13: retificacao recusada mudou os dados';
  end if;
  v_rect := (public.smartflow_ciot_begin_rectification(v_frac, v_manager, '{"valorFrete": "4000"}',
    'Valor combinado mudou no contrato') ->> 'rectificationId')::uuid;
  perform public.smartflow_ciot_finish_rectification(v_rect, v_manager, jsonb_build_object('outcome', 'retificada',
    'protocol', 'RET-1', 'codes', jsonb_build_array('110')));
  select * into v_row from public.freight_fiscal_documents where id = v_frac;
  if v_row.metadata -> 'vigente' ->> 'valorFrete' <> '4000.00' or v_row.sent_payload ->> 'ValorFrete' <> '3500.00' then
    raise exception 'FALHA 13: dados vigentes depois da retificacao %', v_row.metadata;
  end if;
  select * into v_row from public.freight_document_events where document_id = v_frac and event_type = 'ciot.retificado';
  if v_row.details -> 'antes' ->> 'valorFrete' <> '3500.00' or v_row.details -> 'depois' ->> 'valorFrete' <> '4000.00'
    or v_row.details ->> 'protocolo' <> 'RET-1' or v_row.actor_label <> 'Gestor CIOT' then
    raise exception 'FALHA 13: evento da retificacao %', to_jsonb(v_row);
  end if;
  perform pg_temp.sf_raises(format('update public.freight_ciot_rectifications set after_values = %L where id = %L', '{}', v_rect),
    'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE', '13 retificacao nao muda');
  perform pg_temp.sf_raises(format('delete from public.freight_ciot_rectifications where id = %L', v_rect),
    'SMARTFLOW_HISTORY_IMMUTABLE', '13 retificacao nao se apaga');

  -- 14. Registro manual de terceiro (U2) ----------------------------------------------------------
  perform pg_temp.sf_login(v_viewer);
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2, '{}'),
    'SMARTFLOW_PERMISSION_DENIED', '14 leitura nao registra', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  v_file := pg_temp.sf_upload(v_tenant, v_f2, 'ciot-ipef.pdf', 'application/pdf');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '1234', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725', 'file', v_file)),
    'SMARTFLOW_CIOT_CODE_INVALID', '14 codigo curto', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'responsibleTaxId', '52998224725', 'file', v_file)),
    'SMARTFLOW_CIOT_INSTITUTION_REQUIRED', '14 sem instituicao', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'institution', 'Pamcard', 'responsibleTaxId', '11111111111', 'file', v_file)),
    'SMARTFLOW_CIOT_RESPONSIBLE_INVALID', '14 CPF invalido', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725',
      'file', pg_temp.sf_upload(v_tenant, v_f2, 'nota.pdf', 'application/pdf', 4096, 'nota_fiscal'))),
    'SMARTFLOW_CIOT_FILE_INVALID', '14 arquivo fora da pasta do CIOT', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725',
      'file', jsonb_build_object('path', v_tenant || '/' || v_f2 || '/ciot/inexistente.pdf', 'name', 'inexistente.pdf'))),
    'SMARTFLOW_CIOT_FILE_MISSING', '14 arquivo nao enviado', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725',
      'file', pg_temp.sf_upload(v_tenant, v_f2, 'grande.pdf', 'application/pdf', 25 * 1024 * 1024))),
    'SMARTFLOW_CIOT_FILE_INVALID', '14 arquivo grande demais', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '123456789012', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725',
      'file', pg_temp.sf_upload(v_tenant, v_f2, 'planilha.xlsx', 'application/vnd.ms-excel'))),
    'SMARTFLOW_CIOT_FILE_INVALID', '14 formato de arquivo', 'authenticated');
  set local role authenticated;
  v_result := public.smartflow_ciot_register_manual(v_f2, jsonb_build_object('code', '1234.5678.9012-3456',
    'institution', ' Pamcard   Pagamentos ', 'responsibleTaxId', '529.982.247-25', 'note', 'CIOT emitido pela IPEF do terceiro.',
    'file', v_file));
  reset role;
  v_manual := (v_result ->> 'documentId')::uuid;
  select * into v_row from public.freight_fiscal_documents where id = v_manual;
  if v_row.status <> 'gerado' or v_row.provider <> 'ipef' or v_row.ciot_code <> '123456789012' or v_row.ciot_verifier <> '3456'
    or v_row.pdf_storage_path <> v_file ->> 'path' or v_row.metadata ->> 'instituicao' <> 'Pamcard Pagamentos'
    or v_row.metadata ->> 'responsavel' <> '52998224725' or v_row.metadata ->> 'origem' <> 'manual' or v_row.created_by <> v_operator then
    raise exception 'FALHA 14: CIOT manual %', to_jsonb(v_row);
  end if;
  select * into v_row from public.freight_document_events where document_id = v_manual and event_type = 'ciot.gerado';
  if v_row.actor_label <> 'Operadora CIOT' or v_row.integration <> 'ipef' or v_row.details ->> 'instituicao' <> 'Pamcard Pagamentos'
    or v_row.message <> 'CIOT emitido pela IPEF do terceiro.' then
    raise exception 'FALHA 14: evento do registro manual %', to_jsonb(v_row);
  end if;
  -- Mesmo CIOT em outro frete; arquivo ja usado; troca sem confirmar.
  v_file := pg_temp.sf_upload(v_tenant, v_f4, 'ciot-outro.pdf', 'application/pdf');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f4,
    jsonb_build_object('code', '123456789012', 'file', v_file)), 'SMARTFLOW_CIOT_CODE_IN_USE', '14 CIOT de outro frete', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '999999999999', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725',
      'file', jsonb_build_object('path', (select pdf_storage_path from public.freight_fiscal_documents where id = v_manual),
        'name', 'ciot-ipef.pdf'))), 'SMARTFLOW_CIOT_FILE_IN_USE', '14 arquivo ja usado', 'authenticated');
  v_file := pg_temp.sf_upload(v_tenant, v_f2, 'ciot-novo.pdf', 'image/jpeg');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '999999999999', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725', 'file', v_file)),
    'SMARTFLOW_CIOT_REPLACE_REQUIRED', '14 troca sem confirmar', 'authenticated');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_register_manual(%L, %L)', v_f2,
    jsonb_build_object('code', '999999999999', 'institution', 'Pamcard', 'responsibleTaxId', '52998224725', 'file', v_file,
      'replace', jsonb_build_object('documentId', v_manual, 'reason', 'Código digitado errado no registro'))),
    'SMARTFLOW_PERMISSION_DENIED', '14 operador nao troca CIOT', 'authenticated');
  perform pg_temp.sf_login(v_manager);
  set local role authenticated;
  v_manual2 := (public.smartflow_ciot_register_manual(v_f2, jsonb_build_object('code', '999999999999',
    'institution', 'Pamcard', 'responsibleTaxId', '52998224725', 'file', v_file,
    'replace', jsonb_build_object('documentId', v_manual, 'reason', 'Código digitado errado no registro'))) ->> 'documentId')::uuid;
  reset role;
  if (select status from public.freight_fiscal_documents where id = v_manual) <> 'cancelado'
    or (select replaces_document_id from public.freight_fiscal_documents where id = v_manual2) <> v_manual
    or not exists (select 1 from public.freight_document_events where document_id = v_manual and event_type = 'ciot.cancelado'
      and message = 'Substituído: Código digitado errado no registro') then
    raise exception 'FALHA 14: troca do CIOT manual';
  end if;
  -- Acoes da ANTT nao valem para CIOT manual, e vice-versa.
  perform pg_temp.sf_login(null, 'service_role');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_manual2, v_manager, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_NOT_DIRECT', '14 cancelamento na ANTT de CIOT manual');
  perform pg_temp.sf_login(v_manager);
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_cancel_manual(%L, %L)', v_frac, 'Viagem desistida pelo cliente'),
    'SMARTFLOW_CIOT_NOT_MANUAL', '14 cancelamento manual de CIOT da ANTT', 'authenticated');
  perform pg_temp.sf_login(v_operator);
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_close_manual(%L)', v_manual2),
    'SMARTFLOW_CIOT_CLOSE_TOO_EARLY', '14 encerrar manual antes do fim', 'authenticated');
  perform pg_temp.sf_login(null);
  perform pg_temp.sf_release(v_f2);
  update public.vehicles set freight_stage = 'ENTREGA_FINALIZADA' where id = v_vehicle2;
  if not exists (select 1 from public.freight_document_events where document_id = v_manual2 and event_type = 'ciot.encerramento_pendente') then
    raise exception 'FALHA 14: lembrete de encerrar na instituicao';
  end if;
  perform pg_temp.sf_login(v_operator);
  set local role authenticated;
  perform public.smartflow_ciot_close_manual(v_manual2, 'Encerrado no portal da Pamcard.');
  reset role;
  select * into v_row from public.freight_fiscal_documents where id = v_manual2;
  if v_row.status <> 'encerrado' or not (v_row.metadata -> 'encerramento' ->> 'manual')::boolean then
    raise exception 'FALHA 14: CIOT manual encerrado %', to_jsonb(v_row);
  end if;

  -- 15. Frete cancelado com CIOT valendo deixa o lembrete (27, 28) ---------------------------------
  perform pg_temp.sf_login(v_operator);
  v_file := pg_temp.sf_upload(v_tenant, v_f4, 'ciot-f4.png', 'image/png');
  set local role authenticated;
  v_manual := (public.smartflow_ciot_register_manual(v_f4, jsonb_build_object('code', '555555555555', 'file', v_file)) ->> 'documentId')::uuid;
  reset role;
  if (select provider from public.freight_fiscal_documents where id = v_manual) <> 'upload' then
    raise exception 'FALHA 15: frota propria registra como upload';
  end if;
  perform pg_temp.sf_login(null);
  update public.freights set lifecycle_status = 'cancelled' where id = v_f4;
  if not exists (select 1 from public.freight_document_events where document_id = v_manual and event_type = 'ciot.frete_cancelado') then
    raise exception 'FALHA 15: lembrete do frete cancelado';
  end if;

  -- 16. Leitura da tela ----------------------------------------------------------------------------
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  v_result := public.get_smartflow_ciot(v_f1);
  reset role;
  if jsonb_array_length(v_result -> 'documents') <> 2 or (v_result ->> 'currentId')::uuid <> v_ciot2
    or jsonb_array_length(v_result -> 'attempts') <> 2 or jsonb_array_length(v_result -> 'validations') <> 2
    or not (v_result ->> 'tripFinished')::boolean or v_result ->> 'stage' <> 'ENTREGA_FINALIZADA'
    or v_result -> 'antt' ->> 'environment' <> 'homologacao' or not (v_result -> 'antt' ->> 'eligible')::boolean
    or v_result -> 'documents' -> 0 ->> 'cancelReason' <> 'Viagem desistida pelo cliente'
    or v_result -> 'documents' -> 0 ->> 'cancelDeadline' is null then
    raise exception 'FALHA 16: leitura do CIOT %', v_result;
  end if;
  perform pg_temp.sf_login(v_outsider);
  perform pg_temp.sf_raises(format('select public.get_smartflow_ciot(%L)', v_f1), 'SMARTFLOW_ACCESS_DENIED',
    '16 outro cliente le o CIOT', 'authenticated');
  set local role authenticated;
  select count(*) into v_count from public.freight_antt_validations where freight_id = v_f1;
  reset role;
  if v_count <> 0 then
    raise exception 'FALHA 16: RLS das validacoes (%)', v_count;
  end if;

  -- 17. Modulo desligado: nada novo comeca; o que esta na ANTT continua chegando ------------------
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.sf_login(null, 'service_role');
  perform public.smartflow_ciot_apply(v_frac, jsonb_build_object('status', 'gerado', 'protocol', 'P-FRAC'), 'agendada');
  perform pg_temp.sf_raises(format('select public.smartflow_ciot_begin_cancel(%L, %L, %L)', v_frac, v_manager, 'Viagem desistida pelo cliente'),
    'MODULE_DISABLED', '17 cancelar com o modulo desligado');

  raise notice 'smartflow_ciot: ok';
end;
$$;

rollback;
