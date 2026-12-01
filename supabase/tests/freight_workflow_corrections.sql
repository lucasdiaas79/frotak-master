-- Correcoes do fluxo de frete (202611300001): criar frete, vincular recursos sem criar frete e
-- movimentacao manual da etapa com as exigencias de documentos. Roda numa transacao e desfaz tudo.
begin;

do $$
declare
  v_user uuid := gen_random_uuid();
  v_other_user uuid := gen_random_uuid();
  v_tenant uuid := gen_random_uuid();
  v_other_tenant uuid := gen_random_uuid();
  v_workspace uuid := gen_random_uuid();
  v_other_workspace uuid := gen_random_uuid();
  v_v1 uuid := gen_random_uuid();
  v_v2 uuid := gen_random_uuid();
  v_v3 uuid := gen_random_uuid();
  v_d1 uuid := gen_random_uuid();
  v_d2 uuid := gen_random_uuid();
  v_d3 uuid := gen_random_uuid();
  v_t1 uuid := gen_random_uuid();
  v_t2 uuid := gen_random_uuid();
  v_sender uuid := gen_random_uuid();
  v_recipient uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_vehicle public.vehicles;
  v_freight uuid;
  v_version integer;
  v_count integer;
  v_text text;
  v_value numeric;
begin
  insert into auth.users (id, aud, role, email, created_at, updated_at) values
    (v_user, 'authenticated', 'authenticated', 'operador@exemplo.test', now(), now()),
    (v_other_user, 'authenticated', 'authenticated', 'outra@exemplo.test', now(), now());
  insert into public.tenants (id, slug, legal_name, status) values
    (v_tenant, 'frete-teste', 'Transportes Teste', 'active'),
    (v_other_tenant, 'frete-outra', 'Outra Transportadora', 'active');
  insert into public.workspaces (id, tenant_id, name, slug, status, is_default) values
    (v_workspace, v_tenant, 'Matriz', 'matriz-frete', 'active', true),
    (v_other_workspace, v_other_tenant, 'Matriz', 'matriz-outra-frete', 'active', true);
  insert into public.workspace_memberships (workspace_id, user_id, status, is_owner) values
    (v_workspace, v_user, 'active', true),
    (v_other_workspace, v_other_user, 'active', true);
  insert into public.tenant_platform_products (tenant_id, platform_product_id, enabled, starts_at)
  select t.id, p.id, true, now() - interval '1 day'
  from public.platform_products p cross join (values (v_tenant), (v_other_tenant)) as t(id)
  where p.code = 'tms'
  on conflict do nothing;
  insert into public.workspace_modules (workspace_id, module_id, enabled, starts_at)
  select w.id, m.id, true, now() - interval '1 day'
  from public.modules m cross join (values (v_workspace), (v_other_workspace)) as w(id)
  where m.code = 'fleet_core'
  on conflict do nothing;

  insert into public.drivers (id, tenant_id, name) values
    (v_d1, v_tenant, 'Motorista Um'), (v_d2, v_tenant, 'Motorista Dois'), (v_d3, v_tenant, 'Motorista Tres');
  insert into public.trailers (id, tenant_id, identifier, type) values
    (v_t1, v_tenant, 'CAC-1', 'CACAMBA'), (v_t2, v_tenant, 'CAC-2', 'CACAMBA');
  insert into public.senders (id, tenant_id, name, city, state) values
    (v_sender, v_tenant, 'Usina Norte', 'Aracaju', 'SE');
  insert into public.recipients (id, tenant_id, name, city, state) values
    (v_recipient, v_tenant, 'Porto Sul', 'Salvador', 'BA');
  insert into public.products (id, tenant_id, name) values (v_product, v_tenant, 'Acucar');
  insert into public.vehicles (id, tenant_id, plate, type) values
    (v_v1, v_tenant, 'AAA1A11', 'Cavalo'),
    (v_v2, v_tenant, 'BBB2B22', 'Cavalo'),
    (v_v3, v_tenant, 'CCC3C33', 'Cavalo');

  perform set_config('request.jwt.claim.sub', v_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);

  if not private.can_access_tenant(v_tenant) then
    raise exception 'Preparo: operador sem acesso ao tenant de teste.';
  end if;

  -- 1. Vincular motorista e cacamba (telas Veiculos, Motoristas, Terceiros) nao cria frete.
  v_vehicle := public.link_vehicle_operation(
    p_vehicle_id => v_v1, p_driver_id => v_d1, p_trailer_id => v_t1, p_trailer_ids => array[v_t1]
  );
  if v_vehicle.current_freight_id is not null then
    raise exception '1: vincular recursos criou frete %', v_vehicle.current_freight_id;
  end if;
  if v_vehicle.driver_id <> v_d1 or v_vehicle.trailer_id <> v_t1 then
    raise exception '1: vinculo nao gravou motorista/cacamba';
  end if;
  select count(*) into v_count from public.freights where vehicle_id = v_v1;
  if v_count <> 0 then
    raise exception '1: vincular recursos gerou % frete(s) canonico(s)', v_count;
  end if;

  -- 2. Preco fixo vazio e motorista ausente sao recusados pelo banco.
  begin
    perform public.link_vehicle_operation(v_v1, v_d1, v_t1, array[v_t1], v_sender, v_recipient,
      v_product, null, 'CIF', null, 'fixed', null);
    raise exception '2: aceitou frete fixo sem valor';
  exception when others then
    if sqlerrm <> 'FREIGHT_FIXED_VALUE_REQUIRED' then raise; end if;
  end;
  begin
    perform public.link_vehicle_operation(v_v1, null, v_t1, array[v_t1], v_sender, v_recipient,
      v_product, 2000, 'CIF', null, 'fixed', null);
    raise exception '2: aceitou frete sem motorista';
  exception when others then
    if sqlerrm <> 'FREIGHT_DRIVER_REQUIRED' then raise; end if;
  end;

  -- 3. Criar frete: nasce aguardando aceite, com frete canonico e versao nova.
  select workflow_version into v_version from public.vehicles where id = v_v1;
  v_vehicle := public.link_vehicle_operation(v_v1, v_d1, v_t1, array[v_t1], v_sender, v_recipient,
    v_product, 2000, 'CIF', 30, 'fixed', null);
  v_freight := v_vehicle.current_freight_id;
  if v_freight is null then
    raise exception '3: frete nao criado';
  end if;
  if v_vehicle.status <> 'aguardando-motorista' or v_vehicle.freight_stage <> 'DISPONIVEL'
     or v_vehicle.vehicle_situation <> 'parado' then
    raise exception '3: frete criado em %/%/%', v_vehicle.status, v_vehicle.freight_stage, v_vehicle.vehicle_situation;
  end if;
  if v_vehicle.workflow_version <= v_version then
    raise exception '3: versao nao subiu (% -> %)', v_version, v_vehicle.workflow_version;
  end if;
  if not exists (
    select 1 from public.freights
    where id = v_freight and lifecycle_status = 'active' and sender_id = v_sender
      and freight_payment_type = 'CIF' and payment_term_days = 30
  ) then
    raise exception '3: frete canonico sem os dados da criacao';
  end if;

  -- 4. Veiculo com frete ativo nao recebe outro frete (antes sobrescrevia o atual).
  begin
    perform public.link_vehicle_operation(v_v1, v_d1, v_t1, array[v_t1], v_sender, v_recipient,
      v_product, 3000, 'CIF', null, 'fixed', null);
    raise exception '4: sobrescreveu frete ativo';
  exception when others then
    if sqlerrm <> 'FREIGHT_VEHICLE_BUSY' then raise; end if;
  end;
  if (select freight_value from public.vehicles where id = v_v1) <> 2000 then
    raise exception '4: valor do frete ativo mudou';
  end if;

  -- 5. Motorista e cacamba em outro frete em andamento ficam indisponiveis.
  begin
    perform public.link_vehicle_operation(v_v2, v_d1, v_t2, array[v_t2], v_sender, v_recipient,
      v_product, 1000, 'CIF', null, 'fixed', null);
    raise exception '5: motorista ocupado aceito';
  exception when others then
    if sqlerrm <> 'FREIGHT_DRIVER_BUSY' then raise; end if;
  end;
  begin
    perform public.link_vehicle_operation(v_v2, v_d2, v_t1, array[v_t1], v_sender, v_recipient,
      v_product, 1000, 'CIF', null, 'fixed', null);
    raise exception '5: cacamba ocupada aceita';
  exception when others then
    if sqlerrm <> 'FREIGHT_TRAILER_BUSY' then raise; end if;
  end;
  update public.vehicles set status = 'parado-quebrado' where id = v_v3;
  begin
    perform public.link_vehicle_operation(v_v3, v_d3, null, null, v_sender, v_recipient,
      v_product, 1000, 'CIF', null, 'fixed', null);
    raise exception '5: veiculo quebrado aceito';
  exception when others then
    if sqlerrm <> 'FREIGHT_VEHICLE_UNAVAILABLE' then raise; end if;
  end;

  -- 6. Trocar o motorista de um frete ativo pela vinculacao preserva origem, destino e valor.
  v_vehicle := public.link_vehicle_operation(
    p_vehicle_id => v_v1, p_driver_id => v_d2, p_trailer_id => v_t1, p_trailer_ids => array[v_t1]
  );
  if v_vehicle.current_freight_id <> v_freight or v_vehicle.sender_id <> v_sender
     or v_vehicle.freight_value <> 2000 or v_vehicle.driver_id <> v_d2 then
    raise exception '6: vinculacao alterou dados do frete ativo';
  end if;

  -- 7. Versao controlada pelo banco: upsert com versao velha nao volta a versao.
  select workflow_version into v_version from public.vehicles where id = v_v1;
  update public.vehicles set workflow_version = 0, model = 'FH' where id = v_v1;
  if (select workflow_version from public.vehicles where id = v_v1) <> v_version then
    raise exception '7: versao regrediu pela gravacao da tela';
  end if;

  -- 8. Movimentacao manual: validacoes de entrada e conflito.
  begin
    perform public.manual_move_freight_card(v_v1, 'LOADING_ROUTE', v_version, 'curto',
      'whatsapp', now());
    raise exception '8: motivo curto aceito';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_REASON_REQUIRED' then raise; end if;
  end;
  begin
    perform public.manual_move_freight_card(v_v1, 'LOADING_ROUTE', v_version, 'Motorista ligou e aceitou',
      'pombo', now());
    raise exception '8: fonte invalida aceita';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_SOURCE_REQUIRED' then raise; end if;
  end;
  begin
    perform public.manual_move_freight_card(v_v1, 'LOADING_ROUTE', v_version - 1,
      'Motorista ligou e aceitou', 'ligacao_motorista', now());
    raise exception '8: versao velha aceita';
  exception when serialization_failure then
    null;
  end;
  begin
    perform public.manual_move_freight_card(v_v2, 'LOADING_ROUTE', null,
      'Motorista ligou e aceitou', 'ligacao_motorista', now());
    raise exception '8: moveu veiculo sem frete';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_FREIGHT_NOT_ACTIVE' then raise; end if;
  end;

  -- 9. Aceite pelo telefone: avanca e audita.
  v_vehicle := public.manual_move_freight_card(v_v1, 'LOADING_ROUTE', v_version,
    'Motorista ligou e aceitou', 'ligacao_motorista', now() - interval '10 minutes', 'obs teste');
  if v_vehicle.status <> 'rota-carregar' or v_vehicle.freight_stage <> 'EM_ROTA_CARREGAR'
     or v_vehicle.vehicle_situation <> 'em-rota' or v_vehicle.workflow_version <= v_version then
    raise exception '9: aceite manual gravou %/%/% v%', v_vehicle.status, v_vehicle.freight_stage,
      v_vehicle.vehicle_situation, v_vehicle.workflow_version;
  end if;
  if not exists (
    select 1 from public.manual_workflow_overrides
    where vehicle_id = v_v1 and target_code = 'LOADING_ROUTE' and created_by = v_user
      and information_source = 'ligacao_motorista' and metadata->>'freight_id' = v_freight::text
  ) then
    raise exception '9: auditoria em manual_workflow_overrides ausente';
  end if;
  if not exists (
    select 1 from public.fleet_events
    where vehicle_id = v_v1 and event_type = 'manual_stage_override' and freight_id = v_freight
      and freight_stage = 'EM_ROTA_CARREGAR' and source = 'Operador'
  ) then
    raise exception '9: evento manual_stage_override ausente';
  end if;
  if (select freight_stage from public.freights where id = v_freight) <> 'EM_ROTA_CARREGAR' then
    raise exception '9: frete canonico nao acompanhou a etapa';
  end if;

  -- 10. Nota obrigatoria para conferencia; nota aprovada antes de passar da conferencia.
  begin
    perform public.manual_move_freight_card(v_v1, 'INVOICE_REVIEW', null,
      'Nota recebida por whatsapp', 'whatsapp', now());
    raise exception '10: avancou sem nota';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_INVOICE_REQUIRED' then raise; end if;
  end;
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values (v_tenant, v_v1, v_freight, 'nota_fiscal', 'gestao_central', 'nf.jpg', 'freight-documents',
    v_tenant || '/' || v_freight || '/nota_fiscal/nf.jpg', 'rejeitado');
  begin
    perform public.manual_move_freight_card(v_v1, 'INVOICE_REVIEW', null,
      'Nota recebida por whatsapp', 'whatsapp', now());
    raise exception '10: nota reprovada valeu como nota';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_INVOICE_REQUIRED' then raise; end if;
  end;
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values (v_tenant, v_v1, v_freight, 'nota_fiscal', 'gestao_central', 'nf2.jpg', 'freight-documents',
    v_tenant || '/' || v_freight || '/nota_fiscal/nf2.jpg', 'em-conferencia');
  v_vehicle := public.manual_move_freight_card(v_v1, 'INVOICE_REVIEW', null,
    'Nota recebida por whatsapp', 'whatsapp', now());
  if v_vehicle.freight_stage <> 'NOTA_EM_CONFERENCIA' then
    raise exception '10: nao foi para conferencia (%)', v_vehicle.freight_stage;
  end if;
  select metadata into strict v_text from (
    select metadata::text from public.manual_workflow_overrides
    where vehicle_id = v_v1 and target_code = 'INVOICE_REVIEW'
  ) s(metadata);
  if v_text not like '%Chegou ao remetente%' or v_text not like '%Carregado, aguardando nota%' then
    raise exception '10: etapas puladas nao registradas: %', v_text;
  end if;
  begin
    perform public.manual_move_freight_card(v_v1, 'INVOICE_APPROVED', null,
      'Nota conferida pela equipe', 'informacao_interna', now());
    raise exception '10: passou da conferencia sem nota aprovada';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_INVOICE_APPROVAL_REQUIRED' then raise; end if;
  end;
  update public.freight_documents set status = 'aprovado'
  where freight_id = v_freight and kind = 'nota_fiscal' and file_name = 'nf2.jpg';
  perform public.manual_move_freight_card(v_v1, 'INVOICE_APPROVED', null,
    'Nota conferida pela equipe', 'informacao_interna', now());

  -- 11. CT-e obrigatorio antes da viagem de entrega.
  begin
    perform public.manual_move_freight_card(v_v1, 'DELIVERY_ROUTE', null,
      'Motorista saiu carregado', 'rastreamento', now());
    raise exception '11: viagem de entrega sem CT-e';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_CTE_REQUIRED' then raise; end if;
  end;
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values (v_tenant, v_v1, v_freight, 'cte_mdfe', 'gestao_central', 'cte.pdf', 'freight-documents',
    v_tenant || '/' || v_freight || '/cte_mdfe/cte.pdf', 'anexado');
  v_vehicle := public.manual_move_freight_card(v_v1, 'DELIVERY_ROUTE', null,
    'Motorista saiu carregado', 'rastreamento', now());
  if v_vehicle.status <> 'rota-descarregar' or v_vehicle.workflow_flags->'pending_documents' <> '[]'::jsonb then
    raise exception '11: viagem de entrega gravou % / %', v_vehicle.status, v_vehicle.workflow_flags;
  end if;

  -- 12. Concluir descarga exige canhoto e toneladas; aguarda comando da Central.
  begin
    perform public.manual_move_freight_card(v_v1, 'DELIVERY_COMPLETED', null,
      'Destinatario confirmou descarga', 'destinatario', now(), null, '{}'::jsonb, 30);
    raise exception '12: concluiu sem canhoto';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_RECEIPT_REQUIRED' then raise; end if;
  end;
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values (v_tenant, v_v1, v_freight, 'canhoto', 'gestao_central', 'canhoto.jpg', 'freight-documents',
    v_tenant || '/' || v_freight || '/canhoto/canhoto.jpg', 'anexado');
  begin
    perform public.manual_move_freight_card(v_v1, 'DELIVERY_COMPLETED', null,
      'Destinatario confirmou descarga', 'destinatario', now());
    raise exception '12: concluiu sem toneladas';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_UNLOADED_TONS_REQUIRED' then raise; end if;
  end;
  v_vehicle := public.manual_move_freight_card(v_v1, 'DELIVERY_COMPLETED', null,
    'Destinatario confirmou descarga', 'destinatario', now(), null, '{}'::jsonb, 30);
  if v_vehicle.status <> 'parado-aguardando-comando' or v_vehicle.freight_stage <> 'ENTREGA_FINALIZADA'
     or v_vehicle.unloaded_tons <> 30 then
    raise exception '12: conclusao gravou %/% % t', v_vehicle.status, v_vehicle.freight_stage, v_vehicle.unloaded_tons;
  end if;
  if (select unloaded_tons from public.freights where id = v_freight) <> 30 then
    raise exception '12: frete canonico sem toneladas';
  end if;

  -- 13. Voltar uma etapa (correcao) nao exige documento e nao apaga historico; mesma etapa recusa.
  v_vehicle := public.manual_move_freight_card(v_v1, 'AT_DESTINATION', null,
    'Descarga ainda nao terminou', 'correcao_operacional', now());
  if v_vehicle.freight_stage <> 'ENTREGUE_AG_FINALIZACAO' then
    raise exception '13: retorno de etapa falhou';
  end if;
  begin
    perform public.manual_move_freight_card(v_v1, 'AT_DESTINATION', null,
      'Descarga ainda nao terminou', 'correcao_operacional', now());
    raise exception '13: mesma etapa aceita';
  exception when others then
    if sqlerrm <> 'MANUAL_MOVE_SAME_STAGE' then raise; end if;
  end;
  select count(*) into v_count from public.manual_workflow_overrides where vehicle_id = v_v1;
  if v_count <> 6 then
    raise exception '13: esperava 6 movimentacoes auditadas, veio %', v_count;
  end if;

  -- 14. Frete por tonelada: valor calculado na conclusao manual.
  v_vehicle := public.link_vehicle_operation(v_v2, v_d3, v_t2, array[v_t2], v_sender, v_recipient,
    v_product, null, 'CIF', null, 'per_ton', 50);
  v_freight := v_vehicle.current_freight_id;
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, status)
  values
    (v_tenant, v_v2, v_freight, 'nota_fiscal', 'gestao_central', 'nf.jpg', 'freight-documents', 'x/nf', 'aprovado'),
    (v_tenant, v_v2, v_freight, 'cte', 'gestao_central', 'cte.xml', 'freight-documents', 'x/cte', 'anexado'),
    (v_tenant, v_v2, v_freight, 'comprovante_descarga', 'gestao_central', 'c.jpg', 'freight-documents', 'x/c', 'anexado');
  v_vehicle := public.manual_move_freight_card(v_v2, 'DELIVERY_COMPLETED', null,
    'Terceiro sem app entregou a carga', 'whatsapp', now(), null, '{}'::jsonb, 20.5);
  if v_vehicle.freight_value <> 1025 then
    raise exception '14: valor por tonelada errado: %', v_vehicle.freight_value;
  end if;
  select freight_value into v_value from public.freights where id = v_freight;
  if v_value <> 1025 then
    raise exception '14: frete canonico com valor %', v_value;
  end if;

  -- 15. Usuario de outra empresa nao move o card.
  perform set_config('request.jwt.claim.sub', v_other_user::text, true);
  begin
    perform public.manual_move_freight_card(v_v1, 'DELIVERY_ROUTE', null,
      'Tentativa de outra empresa', 'outra', now());
    raise exception '15: outra empresa moveu o card';
  exception when others then
    if sqlerrm <> 'vehicle not found or not accessible' then raise; end if;
  end;

  raise notice 'freight_workflow_corrections: 15 cenarios OK';
end;
$$;

rollback;
