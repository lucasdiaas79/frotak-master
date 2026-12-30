-- SmartFlow documental, Onda 1 (202612280002): tipo de frota, documentos, microstatus, timeline,
-- reclassificacao auditada, RLS e o modulo desligado sem efeito. Roda numa transacao e desfaz tudo.
begin;

create function pg_temp.sf_status(p_freight uuid) returns text
language sql as $$ select doc_status from public.freight_smartflow where freight_id = p_freight $$;

create function pg_temp.sf_expect(p_freight uuid, p_expected text, p_step text) returns void
language plpgsql as $$
declare
  v_status text := pg_temp.sf_status(p_freight);
begin
  if v_status is distinct from p_expected then
    raise exception 'FALHA %: microstatus %, esperado %', p_step, v_status, p_expected;
  end if;
end;
$$;

create function pg_temp.sf_fleet(p_freight uuid) returns text
language sql as $$ select fleet_type from public.freight_smartflow where freight_id = p_freight $$;

create function pg_temp.sf_login(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims',
    case when p_user is null then '{}' else jsonb_build_object('sub', p_user, 'role', 'authenticated')::text end,
    true);
end;
$$;

create function pg_temp.sf_nota(p_tenant uuid, p_vehicle uuid, p_freight uuid, p_file text, p_status text)
returns uuid
language sql as $$
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values (p_tenant, p_vehicle, p_freight, 'nota_fiscal', 'gestao_central', p_file, 'freight-documents',
    p_tenant || '/' || p_freight || '/nota_fiscal/' || p_file, p_status)
  returning id
$$;

create function pg_temp.sf_doc(p_tenant uuid, p_freight uuid, p_type text, p_status text,
  p_replaces uuid default null)
returns uuid
language sql as $$
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
    environment, reference, replaces_document_id)
  values (p_tenant, p_freight, p_type, p_status, case when p_type = 'ciot' then 'antt' else 'focus_nfe' end,
    'homologacao', upper(p_type) || replace(gen_random_uuid()::text, '-', ''), p_replaces)
  returning id
$$;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_financial uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_roleless uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_membership uuid;
  v_member record;
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  -- 1: tudo proprio; 2: tudo terceiro; 3: implemento terceiro; 4: motorista terceiro
  v_v1 uuid := gen_random_uuid(); v_d1 uuid := gen_random_uuid(); v_t1 uuid := gen_random_uuid();
  v_v2 uuid := gen_random_uuid(); v_d2 uuid := gen_random_uuid(); v_t2 uuid := gen_random_uuid();
  v_v3 uuid := gen_random_uuid(); v_d3 uuid := gen_random_uuid(); v_t3 uuid := gen_random_uuid();
  v_v4 uuid := gen_random_uuid(); v_d4 uuid := gen_random_uuid();
  v_f1 uuid; v_f2 uuid; v_f3 uuid; v_f4 uuid;
  v_nota uuid;
  v_cte uuid;
  v_ciot uuid;
  v_mdfe uuid;
  v_event public.freight_document_events;
  v_access jsonb;
  v_count integer;
  v_text text;
  v_failed boolean;
begin
  insert into auth.users (id, aud, role, email, created_at, updated_at)
  select u, 'authenticated', 'authenticated', 'sf-doc-' || u || '@exemplo.test', now(), now()
  from unnest(array[v_platform, v_owner, v_manager, v_operator, v_financial, v_viewer, v_roleless, v_outsider]) u;
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);

  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono Docs', 'SmartFlow Docs Ltda', null, '14725836000168', 'sf-docs-sql',
    'SmartFlow Docs', 'sf-docs-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  update public.profiles set full_name = 'Gestora Docs' where id = v_manager;

  for v_member in
    select * from (values
      (v_manager, 'MANAGER'), (v_operator, 'DISPATCHER'), (v_financial, 'FINANCIAL'),
      (v_viewer, 'VIEWER'), (v_roleless, null)
    ) as m(user_id, role_code)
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

  insert into public.senders (id, tenant_id, name, cnpj, city, state)
    values (v_sender, v_tenant, 'Remetente Docs', '44555666000181', 'Sorocaba', 'SP');
  insert into public.recipients (id, tenant_id, name, cnpj, city, state)
    values (v_recipient, v_tenant, 'Destinatario Docs', '32165498000139', 'Curitiba', 'PR');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Calcario');
  insert into public.drivers (id, tenant_id, name, ownership) values
    (v_d1, v_tenant, 'Motorista Proprio 1', 'propria'),
    (v_d2, v_tenant, 'Motorista Terceiro 2', 'terceiro'),
    (v_d3, v_tenant, 'Motorista Proprio 3', 'propria'),
    (v_d4, v_tenant, 'Motorista Terceiro 4', 'terceiro');
  insert into public.trailers (id, tenant_id, identifier, type, ownership) values
    (v_t1, v_tenant, 'DOC1T11', 'IMPLEMENTO', 'propria'),
    (v_t2, v_tenant, 'DOC2T22', 'IMPLEMENTO', 'terceiro'),
    (v_t3, v_tenant, 'DOC3T33', 'IMPLEMENTO', 'terceiro');
  insert into public.vehicles (id, tenant_id, plate, type, ownership) values
    (v_v1, v_tenant, 'DOC1A11', 'CAVALO TRATOR', 'propria'),
    (v_v2, v_tenant, 'DOC2A22', 'CAVALO TRATOR', 'terceiro'),
    (v_v3, v_tenant, 'DOC3A33', 'CAVALO TRATOR', 'propria'),
    (v_v4, v_tenant, 'DOC4A44', 'CAVALO TRATOR', 'propria');

  perform pg_temp.sf_login(v_owner);

  -- 1. Modulo desligado: frete e nota seguem como hoje, sem nada do SmartFlow.
  v_f1 := (public.link_vehicle_operation(v_v1, v_d1, v_t1, array[v_t1], v_sender, v_recipient,
    v_product, 2000, 'CIF', 30, 'fixed', null)).current_freight_id;
  perform pg_temp.sf_nota(v_tenant, v_v1, v_f1, 'nf1.pdf', 'em-conferencia');
  select count(*) into v_count from public.freight_smartflow where tenant_id = v_tenant;
  if v_count <> 0 then raise exception 'FALHA 1: estado criado com o modulo desligado'; end if;
  select count(*) into v_count from public.freight_fiscal_documents where tenant_id = v_tenant;
  if v_count <> 0 then raise exception 'FALHA 1: NF-e espelhada com o modulo desligado'; end if;

  -- 2. Ligar o modulo: o frete ativo ganha estado e a nota ja enviada entra como NF-e (carga).
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);
  if pg_temp.sf_fleet(v_f1) is distinct from 'propria' then
    raise exception 'FALHA 2: frete 1 deveria ser frota propria, veio %', pg_temp.sf_fleet(v_f1);
  end if;
  perform pg_temp.sf_expect(v_f1, 'NFE_EM_CONFERENCIA', '2 carga da nota');
  select * into v_event from public.freight_document_events
  where freight_id = v_f1 and event_type = 'frota.classificada';
  if v_event.to_status is distinct from 'propria' or v_event.actor_label <> 'Ativação do SmartFlow' then
    raise exception 'FALHA 2: carga sem a classificacao (% / %)', v_event.to_status, v_event.actor_label;
  end if;
  -- A nota ja enviada coloca o frete em Documentacao (D27).
  select * into v_event from public.freight_document_events
  where freight_id = v_f1 and event_type = 'documentacao.iniciada';
  if v_event.actor_kind <> 'sistema' or v_event.actor_label <> 'Ativação do SmartFlow' then
    raise exception 'FALHA 2: carga deveria sair em nome do sistema, veio % / %',
      v_event.actor_kind, v_event.actor_label;
  end if;

  -- 3. Frete novo ja nasce classificado: qualquer item de terceiro faz o frete ser terceiro.
  perform pg_temp.sf_login(v_owner);
  v_f2 := (public.link_vehicle_operation(v_v2, v_d2, v_t2, array[v_t2], v_sender, v_recipient,
    v_product, 2000, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_f3 := (public.link_vehicle_operation(v_v3, v_d3, v_t3, array[v_t3], v_sender, v_recipient,
    v_product, 2000, 'CIF', 30, 'fixed', null)).current_freight_id;
  v_f4 := (public.link_vehicle_operation(v_v4, v_d4, null, null, v_sender, v_recipient,
    v_product, 2000, 'CIF', 30, 'fixed', null)).current_freight_id;
  if pg_temp.sf_fleet(v_f2) <> 'terceiro' or pg_temp.sf_fleet(v_f3) <> 'terceiro'
    or pg_temp.sf_fleet(v_f4) <> 'terceiro' then
    raise exception 'FALHA 3: classificacao % / % / %',
      pg_temp.sf_fleet(v_f2), pg_temp.sf_fleet(v_f3), pg_temp.sf_fleet(v_f4);
  end if;

  -- 3b. O microstatus nasce na entrada da coluna Documentacao (D27); antes, so a classificacao.
  perform pg_temp.sf_expect(v_f2, null, '3b frete novo sem microstatus');
  select * into v_event from public.freight_document_events
  where freight_id = v_f2 and event_type = 'frota.classificada';
  if v_event.to_status is distinct from 'terceiro' or v_event.actor_user_id is distinct from v_owner then
    raise exception 'FALHA 3b: classificacao sem tipo ou sem autor';
  end if;
  perform public.set_vehicle_status(v_v2, 'rota-carregar', 'Operador', 'Saiu para carregar.',
    'EM_ROTA_CARREGAR');
  perform pg_temp.sf_expect(v_f2, null, '3b indo carregar');
  select count(*) into v_count from public.freight_document_events
  where freight_id = v_f2 and event_type in ('documentacao.iniciada', 'microstatus.alterado');
  if v_count <> 0 then raise exception 'FALHA 3b: % eventos de microstatus antes de carregar', v_count; end if;
  perform public.set_vehicle_status(v_v2, 'parado-aguardando-carga', 'Operador', 'Carregou.',
    'AGUARDANDO_NOTA');
  perform pg_temp.sf_expect(v_f2, 'NFE_PENDENTE', '3b carregado');
  select * into v_event from public.freight_document_events
  where freight_id = v_f2 and event_type = 'documentacao.iniciada';
  if v_event.actor_user_id is distinct from v_owner then
    raise exception 'FALHA 3b: inicio da Documentacao sem autor';
  end if;
  select count(*) into v_count from public.freight_document_events ms
  where ms.freight_id = v_f2 and ms.event_type = 'microstatus.alterado'
    and ms.from_status is null and ms.to_status = 'NFE_PENDENTE'
    and ms.occurred_at > v_event.occurred_at;
  if v_count <> 1 then raise exception 'FALHA 3b: primeiro microstatus fora de ordem ou ausente'; end if;
  -- Voltar a etapa nao desfaz o inicio nem registra outro.
  perform public.set_vehicle_status(v_v2, 'rota-carregar', 'Operador', 'Voltou para carregar.',
    'EM_ROTA_CARREGAR');
  perform public.set_vehicle_status(v_v2, 'parado-aguardando-carga', 'Operador', 'Carregou de novo.',
    'AGUARDANDO_NOTA');
  select count(*) into v_count from public.freight_document_events
  where freight_id = v_f2 and event_type = 'documentacao.iniciada';
  if v_count <> 1 then raise exception 'FALHA 3b: % inicios de Documentacao', v_count; end if;
  perform pg_temp.sf_expect(v_f2, 'NFE_PENDENTE', '3b etapa de volta');
  -- Os outros fretes novos seguem sem microstatus: nao carregaram.
  perform pg_temp.sf_expect(v_f3, null, '3b frete 3');
  perform pg_temp.sf_expect(v_f4, null, '3b frete 4');

  -- 4. NF-e: reprovar, reenviar (a nova substitui a reprovada) e aprovar.
  select source_document_id into v_nota from public.freight_fiscal_documents where freight_id = v_f1;
  update public.freight_documents set status = 'rejeitado' where id = v_nota;
  perform pg_temp.sf_expect(v_f1, 'NFE_REPROVADA', '4 reprovar');
  v_nota := pg_temp.sf_nota(v_tenant, v_v1, v_f1, 'nf1-correta.pdf', 'em-conferencia');
  perform pg_temp.sf_expect(v_f1, 'NFE_EM_CONFERENCIA', '4 reenviar');
  select count(*) into v_count from public.freight_fiscal_documents
  where freight_id = v_f1 and replaces_document_id is not null;
  if v_count <> 1 then raise exception 'FALHA 4: nota reenviada nao substituiu a reprovada'; end if;
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.sf_expect(v_f1, 'CTE_PENDENTE', '4 aprovar');
  select * into v_event from public.freight_document_events
  where freight_id = v_f1 and event_type = 'nfe.aprovada';
  if v_event.actor_kind <> 'usuario' or v_event.actor_user_id <> v_owner
    or v_event.from_status <> 'em_conferencia' or v_event.to_status <> 'aprovada' then
    raise exception 'FALHA 4: evento de aprovacao sem autor ou sem de/para';
  end if;

  -- 5. Antes da emissao, trocar o implemento por um de terceiro recalcula o tipo (e volta).
  perform public.link_vehicle_operation(p_vehicle_id => v_v1, p_driver_id => v_d1,
    p_trailer_id => v_t2, p_trailer_ids => array[v_t2]);
  if pg_temp.sf_fleet(v_f1) <> 'terceiro' then
    raise exception 'FALHA 5: troca para implemento de terceiro nao recalculou (%)', pg_temp.sf_fleet(v_f1);
  end if;
  perform public.link_vehicle_operation(p_vehicle_id => v_v1, p_driver_id => v_d1,
    p_trailer_id => v_t1, p_trailer_ids => array[v_t1]);
  if pg_temp.sf_fleet(v_f1) <> 'propria' then raise exception 'FALHA 5: nao voltou para propria'; end if;
  select count(*) into v_count from public.freight_document_events
  where freight_id = v_f1 and event_type = 'frota.recalculada';
  if v_count <> 2 then raise exception 'FALHA 5: esperava 2 recalculos na timeline, veio %', v_count; end if;
  -- Cadastro do motorista mudou para terceiro: tambem recalcula.
  update public.drivers set ownership = 'terceiro' where id = v_d1;
  if pg_temp.sf_fleet(v_f1) <> 'terceiro' then raise exception 'FALHA 5: cadastro do motorista nao recalculou'; end if;
  update public.drivers set ownership = 'propria' where id = v_d1;

  -- 6. CT-e em processamento trava o tipo de frota; precedencia: rejeicao > processamento > pendencia.
  perform pg_temp.sf_login(null);
  v_cte := pg_temp.sf_doc(v_tenant, v_f1, 'cte', 'processando');
  perform pg_temp.sf_expect(v_f1, 'CTE_PROCESSANDO', '6 CT-e enviado');
  if not (select fleet_type_locked from public.freight_smartflow where freight_id = v_f1) then
    raise exception 'FALHA 6: o envio do CT-e nao travou o tipo de frota';
  end if;
  perform pg_temp.sf_login(v_owner);
  perform public.link_vehicle_operation(p_vehicle_id => v_v1, p_driver_id => v_d1,
    p_trailer_id => v_t2, p_trailer_ids => array[v_t2]);
  if pg_temp.sf_fleet(v_f1) <> 'propria' then raise exception 'FALHA 6: tipo mudou depois de travado'; end if;
  perform public.link_vehicle_operation(p_vehicle_id => v_v1, p_driver_id => v_d1,
    p_trailer_id => v_t1, p_trailer_ids => array[v_t1]);
  perform pg_temp.sf_login(null);

  v_ciot := pg_temp.sf_doc(v_tenant, v_f1, 'ciot', 'rejeitado');
  perform pg_temp.sf_expect(v_f1, 'CIOT_REJEITADO', '6 rejeicao antes de processamento');
  update public.freight_fiscal_documents set status = 'rejeitado', last_error_code = '539',
    last_error_kind = 'negocio', last_error_message = 'Rejeicao: duplicidade de CT-e' where id = v_cte;
  perform pg_temp.sf_expect(v_f1, 'CTE_REJEITADO', '6 CT-e antes de CIOT');
  update public.freight_fiscal_documents set status = 'processando' where id = v_cte;
  update public.freight_fiscal_documents set status = 'autorizado', access_key = repeat('1', 44),
    protocol = '135260000000001' where id = v_cte;
  perform pg_temp.sf_expect(v_f1, 'CIOT_REJEITADO', '6 CT-e autorizado com CIOT rejeitado');
  -- Um CIOT aberto por frete (Onda 5): a nova tentativa usa o mesmo documento.
  update public.freight_fiscal_documents set status = 'gerado', ciot_code = '123456789012'
  where id = v_ciot;
  perform pg_temp.sf_expect(v_f1, 'MDFE_PENDENTE', '6 CIOT gerado na nova tentativa');
  v_mdfe := pg_temp.sf_doc(v_tenant, v_f1, 'mdfe', 'processando');
  perform pg_temp.sf_expect(v_f1, 'MDFE_PROCESSANDO', '6 MDF-e enviado');
  update public.freight_fiscal_documents set status = 'autorizado' where id = v_mdfe;
  perform pg_temp.sf_expect(v_f1, 'AGUARDANDO_MOTORISTA', '6 documentos prontos');
  update public.freight_smartflow set driver_confirmed_at = now() where freight_id = v_f1;
  perform pg_temp.sf_expect(v_f1, 'DOCUMENTACAO_CONCLUIDA', '6 motorista confirmou');
  select doc_summary::text into v_text from public.freight_smartflow where freight_id = v_f1;
  if v_text <> '{"cte": "autorizado", "nfe": "aprovada", "ciot": "gerado", "mdfe": "autorizado", "motorista": "confirmado"}' then
    raise exception 'FALHA 6: resumo inesperado %', v_text;
  end if;
  -- MDF-e encerrado continua valendo como pronto.
  update public.freight_fiscal_documents set status = 'encerrado' where id = v_mdfe;
  perform pg_temp.sf_expect(v_f1, 'DOCUMENTACAO_CONCLUIDA', '6 MDF-e encerrado');

  -- 7. Exigencia dispensada pula a frente; erro nunca muda a etapa do frete.
  update public.freight_smartflow
  set doc_requirements = doc_requirements || '{"nfe": false, "cte": false, "ciot": false}'::jsonb
  where freight_id = v_f2;
  perform pg_temp.sf_expect(v_f2, 'MDFE_PENDENTE', '7 dispensas');
  select freight_stage into v_text from public.vehicles where id = v_v1;
  if v_text <> 'DISPONIVEL' then
    raise exception 'FALHA 7: documento mudou a etapa do frete para %', v_text;
  end if;

  -- 8. Timeline: microstatus com de/para e erro com tipo e mensagem.
  select count(*) into v_count from public.freight_document_events
  where freight_id = v_f1 and event_type = 'microstatus.alterado';
  if v_count < 10 then raise exception 'FALHA 8: so % mudancas de microstatus na timeline', v_count; end if;
  select * into v_event from public.freight_document_events
  where freight_id = v_f1 and event_type = 'cte.rejeitado';
  if v_event.message <> 'Rejeicao: duplicidade de CT-e' or v_event.details ->> 'tipo_erro' <> 'negocio' then
    raise exception 'FALHA 8: rejeicao sem mensagem ou tipo de erro';
  end if;
  -- Na mesma transacao, o documento vem antes do microstatus que ele causou (clock_timestamp).
  select count(*) into v_count
  from public.freight_document_events doc
  join public.freight_document_events ms
    on ms.freight_id = doc.freight_id
   and ms.event_type = 'microstatus.alterado'
   and ms.from_status = 'NFE_EM_CONFERENCIA' and ms.to_status = 'CTE_PENDENTE'
  where doc.freight_id = v_f1 and doc.event_type = 'nfe.aprovada'
    and ms.occurred_at > doc.occurred_at;
  if v_count <> 1 then raise exception 'FALHA 8: timeline fora de ordem na mesma transacao'; end if;

  -- 9. Historico nao se altera nem se apaga, nem pela service role.
  v_failed := false;
  begin
    update public.freight_document_events set message = 'alterado' where id = v_event.id;
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_HISTORY_IMMUTABLE%';
  end;
  if not v_failed then raise exception 'FALHA 9: evento alterado'; end if;
  v_failed := false;
  begin
    delete from public.freight_document_events where id = v_event.id;
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_HISTORY_IMMUTABLE%';
  end;
  if not v_failed then raise exception 'FALHA 9: evento apagado'; end if;
  insert into public.freight_fiscal_attempts (tenant_id, freight_id, document_id, provider, operation,
    environment, correlation_id, http_method, endpoint, response_status, outcome, latency_ms)
  values (v_tenant, v_f1, v_cte, 'focus_nfe', 'emitir', 'homologacao', gen_random_uuid(), 'POST',
    '/v2/cte', 202, 'pendente', 180);
  v_failed := false;
  begin
    delete from public.freight_fiscal_attempts where document_id = v_cte;
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_HISTORY_IMMUTABLE%';
  end;
  if not v_failed then raise exception 'FALHA 9: tentativa apagada'; end if;
  v_failed := false;
  begin
    update public.freight_fiscal_documents set doc_type = 'mdfe' where id = v_cte;
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE%';
  end;
  if not v_failed then raise exception 'FALHA 9: tipo do documento mudou'; end if;

  -- 10. Reclassificacao: so com permissao e motivo, registrada na timeline; arrasto nao troca.
  perform pg_temp.sf_login(v_operator);
  v_failed := false;
  begin
    perform public.smartflow_reclassify_freight(v_f2, 'propria', 'Contrato de agregado virou frota');
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_PERMISSION_DENIED:smartflow.freights.reclassify%';
  end;
  if not v_failed then raise exception 'FALHA 10: operador reclassificou'; end if;
  perform pg_temp.sf_login(v_manager);
  v_failed := false;
  begin
    perform public.smartflow_reclassify_freight(v_f2, 'propria', 'curto');
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_REASON_REQUIRED%';
  end;
  if not v_failed then raise exception 'FALHA 10: aceitou motivo curto'; end if;
  v_failed := false;
  begin
    perform public.smartflow_reclassify_freight(v_f2, 'terceiro', 'Motivo qualquer longo');
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_FLEET_TYPE_UNCHANGED%';
  end;
  if not v_failed then raise exception 'FALHA 10: aceitou reclassificar para o mesmo tipo'; end if;
  perform public.smartflow_reclassify_freight(v_f2, 'propria', 'Cavalo arrendado com motorista da casa');
  select * into v_event from public.freight_document_events
  where freight_id = v_f2 and event_type = 'frota.reclassificada';
  if v_event.from_status <> 'terceiro' or v_event.to_status <> 'propria'
    or v_event.actor_label <> 'Gestora Docs' or v_event.message <> 'Cavalo arrendado com motorista da casa' then
    raise exception 'FALHA 10: reclassificacao sem de/para, autor ou motivo';
  end if;
  -- Definido a mao, mudanca de cadastro nao volta atras.
  update public.trailers set ownership = 'terceiro' where id = v_t2;
  if pg_temp.sf_fleet(v_f2) <> 'propria' then raise exception 'FALHA 10: cadastro desfez a reclassificacao'; end if;

  -- 11. RLS: quadro para quem acessa a frota; documentos com permissao; tentativas com auditoria.
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  select count(*) into v_count from public.freight_smartflow;
  if v_count <> 4 then reset role; raise exception 'FALHA 11: leitura viu % estados', v_count; end if;
  select count(*) into v_count from public.freight_fiscal_attempts;
  if v_count <> 1 then reset role; raise exception 'FALHA 11: leitura sem a tentativa (auditoria)'; end if;
  v_failed := false;
  begin
    insert into public.freight_document_events (tenant_id, freight_id, event_type, actor_kind)
    values (v_tenant, v_f1, 'teste.forjado', 'usuario');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  reset role;
  if not v_failed then raise exception 'FALHA 11: usuario gravou evento direto'; end if;

  perform pg_temp.sf_login(v_financial);
  set local role authenticated;
  select count(*) into v_count from public.freight_fiscal_documents;
  if v_count = 0 then reset role; raise exception 'FALHA 11: financeiro sem ver documentos'; end if;
  select count(*) into v_count from public.freight_fiscal_attempts;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 11: financeiro viu tentativas sem auditoria'; end if;

  perform pg_temp.sf_login(v_roleless);
  set local role authenticated;
  select count(*) into v_count from public.freight_smartflow;
  if v_count <> 4 then reset role; raise exception 'FALHA 11: membro sem cargo sem o quadro (%)', v_count; end if;
  select count(*) into v_count from public.freight_document_events;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 11: membro sem cargo viu a timeline'; end if;

  perform pg_temp.sf_login(v_outsider);
  set local role authenticated;
  select count(*) into v_count from public.freight_smartflow;
  select v_count + count(*) into v_count from public.freight_fiscal_documents;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 11: usuario de fora viu % linhas', v_count; end if;

  -- 11b. A tela pergunta o que o usuario pode fazer: cada cargo recebe so as suas permissoes.
  v_failed := false;
  begin
    perform public.get_smartflow_access(v_workspace);
  exception when others then
    v_failed := sqlerrm = 'SMARTFLOW_ACCESS_DENIED';
  end;
  if not v_failed then raise exception 'FALHA 11b: usuario de fora leu o acesso do cliente'; end if;
  perform pg_temp.sf_login(v_viewer);
  v_access := public.get_smartflow_access(v_workspace);
  if v_access->>'moduleEnabled' <> 'true' or (v_access->>'tenantId')::uuid <> v_tenant
    or v_access->'permissions' <> '["smartflow.audit.read", "smartflow.documents.read"]'::jsonb then
    raise exception 'FALHA 11b: acesso da leitura %', v_access;
  end if;
  perform pg_temp.sf_login(v_operator);
  v_access := public.get_smartflow_access(v_workspace);
  if jsonb_array_length(v_access->'permissions') <> 5
    or v_access->'permissions' ? 'smartflow.freights.reclassify'
    or not v_access->'permissions' ? 'smartflow.documents.issue' then
    raise exception 'FALHA 11b: acesso do operador %', v_access;
  end if;
  perform pg_temp.sf_login(v_manager);
  v_access := public.get_smartflow_access(v_workspace);
  if not v_access->'permissions' ? 'smartflow.freights.reclassify'
    or v_access->'permissions' ? 'smartflow.release.override' then
    raise exception 'FALHA 11b: acesso da gestora %', v_access;
  end if;
  perform pg_temp.sf_login(v_roleless);
  v_access := public.get_smartflow_access(v_workspace);
  if v_access->'permissions' <> '[]'::jsonb or v_access->>'moduleEnabled' <> 'true' then
    raise exception 'FALHA 11b: acesso do membro sem cargo %', v_access;
  end if;
  perform pg_temp.sf_login(v_platform);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_platform, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  v_access := public.get_smartflow_access(v_workspace);
  if jsonb_array_length(v_access->'permissions') <> 10 then
    raise exception 'FALHA 11b: equipe FrotaK sem todas as permissoes %', v_access;
  end if;

  -- 12. Historico do frete leva a classificacao, e o frete concluido nao recalcula mais.
  perform pg_temp.sf_login(null);
  insert into public.freight_history (tenant_id, freight_id, vehicle_id, driver_id, trailer_id,
    vehicle_plate, started_at, finished_at, finish_reason, final_status, final_freight_stage)
  values (v_tenant, v_f3, v_v3, v_d3, v_t3, 'DOC3A33', now() - interval '1 day', now(),
    'finalizado_pela_expedicao', 'parado-aguardando-comando', 'ENTREGA_FINALIZADA');
  select fleet_type into v_text from public.freight_history where freight_id = v_f3;
  if v_text is distinct from 'terceiro' then raise exception 'FALHA 12: historico sem classificacao (%)', v_text; end if;
  if not (select fleet_type_locked from public.freight_smartflow where freight_id = v_f3) then
    raise exception 'FALHA 12: frete concluido sem travar a classificacao';
  end if;

  -- 13. Desligar: nada novo e espelhado e ninguem le; nada e apagado. Religar recupera o que faltou.
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.sf_login(v_owner);
  v_nota := pg_temp.sf_nota(v_tenant, v_v4, v_f4, 'nf4.pdf', 'em-conferencia');
  select count(*) into v_count from public.freight_fiscal_documents where freight_id = v_f4;
  if v_count <> 0 then raise exception 'FALHA 13: espelhou nota com o modulo desligado'; end if;
  perform pg_temp.sf_login(v_viewer);
  set local role authenticated;
  select count(*) into v_count from public.freight_fiscal_documents;
  select v_count + count(*) into v_count from public.freight_smartflow;
  reset role;
  if v_count <> 0 then raise exception 'FALHA 13: leitura com o modulo desligado (%)', v_count; end if;
  v_access := public.get_smartflow_access(v_workspace);
  if v_access->>'moduleEnabled' <> 'false' or v_access->'permissions' <> '[]'::jsonb then
    raise exception 'FALHA 13: acesso com o modulo desligado %', v_access;
  end if;
  select count(*) into v_count from public.freight_document_events where tenant_id = v_tenant;
  if v_count = 0 then raise exception 'FALHA 13: desligar apagou a timeline'; end if;
  perform pg_temp.sf_login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);
  perform pg_temp.sf_expect(v_f4, 'NFE_EM_CONFERENCIA', '13 religar recupera a nota');

  raise notice 'smartflow_documents_base: OK';
end;
$$;

rollback;
