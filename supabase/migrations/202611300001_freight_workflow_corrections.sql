-- Correções do fluxo de frete da Central (Guia de módulos do TMS, 30/11/2026).
--
-- 1. Criação de fretes
--    - Vincular motorista ou caçamba a um veículo (telas Veículos, Motoristas e Terceiros) não cria
--      mais frete. Antes, o núcleo legado gerava um current_freight_id em toda vinculação, e o
--      veículo virava um "frete" sem origem nem destino em Carregamento.
--    - Criar frete exige veículo sem frete ativo e fora de quebra/manutenção, motorista ativo e livre
--      e caçamba livre. Antes, um veículo com frete ativo tinha o frete sobrescrito.
--    - O frete nasce "aguardando aceite do motorista" na mesma transação da criação.
-- 2. Versão do fluxo: workflow_version passa a subir a cada mudança de etapa, status ou frete, em
--    qualquer caminho (app, link, Central). É o que detecta conflito na movimentação manual.
-- 3. Movimentação manual da etapa (sem o app do motorista): manual_move_freight_card, que a tela
--    já chamava e não existia no banco. Segue as mesmas exigências do app: nota para conferência,
--    nota aprovada antes do CT-e, CT-e antes da viagem de entrega, canhoto e toneladas para
--    concluir a descarga. Registra auditoria em manual_workflow_overrides e fleet_events.
-- 4. A migration de terceiros passou a 202611260003 (o número 202611260002 já era das
--    notificações manuais nas VPS). Se ela rodar de novo num banco que já tinha a correção
--    202611270001, voltaria a versão com o bug; por isso a versão corrigida é reafirmada aqui.

-- ------------------------------------------------------------------ 4. Terceiros (reafirma 202611270001)

create or replace function private.freight_ownership_snapshot()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row jsonb := to_jsonb(new);
begin
  if new.ownership is null then
    if tg_table_name = 'freight_history' and v_row ->> 'freight_id' is not null then
      select f.ownership into new.ownership
      from public.freights f
      where f.id::text = v_row ->> 'freight_id';
    end if;
    if new.ownership is null and v_row ->> 'vehicle_id' is not null then
      select v.ownership into new.ownership
      from public.vehicles v
      where v.id::text = v_row ->> 'vehicle_id';
    end if;
    new.ownership := coalesce(new.ownership, 'propria');
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------ 2. Versão do fluxo

create or replace function private.bump_vehicle_workflow_version()
returns trigger
language plpgsql
set search_path = pg_catalog, public, private
as $$
begin
  -- A versão é controlada pelo banco: o valor enviado por um upsert da tela é ignorado.
  new.workflow_version := coalesce(old.workflow_version, 0)
    + case
        when new.status is distinct from old.status
          or new.freight_stage is distinct from old.freight_stage
          or new.current_freight_id is distinct from old.current_freight_id
        then 1
        else 0
      end;
  return new;
end;
$$;

drop trigger if exists vehicles_bump_workflow_version on public.vehicles;
create trigger vehicles_bump_workflow_version
  before update on public.vehicles
  for each row execute function private.bump_vehicle_workflow_version();

-- ------------------------------------------------------------------ 1. Vincular recursos

-- Troca motorista e caçambas do veículo sem tocar no frete (origem, destino, produto, valor e
-- current_freight_id ficam como estão).
create or replace function private.link_vehicle_resources(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_trailer_id uuid,
  p_trailer_ids uuid[]
)
returns public.vehicles
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_vehicle public.vehicles;
  v_trailer_ids uuid[];
  v_trailer_id uuid;
  v_position integer := 1;
begin
  select * into v_vehicle
  from public.vehicles
  where id = p_vehicle_id
    and private.can_access_tenant(tenant_id)
  for update;
  if not found then
    raise exception 'vehicle not found or not accessible';
  end if;

  v_trailer_ids := coalesce(
    p_trailer_ids,
    case when p_trailer_id is null then array[]::uuid[] else array[p_trailer_id] end
  );

  update public.drivers
  set vehicle_id = null
  where tenant_id = v_vehicle.tenant_id and vehicle_id = p_vehicle_id;

  update public.trailers
  set vehicle_id = null
  where tenant_id = v_vehicle.tenant_id and vehicle_id = p_vehicle_id;

  update public.vehicle_trailers
  set active = false, updated_at = now()
  where tenant_id = v_vehicle.tenant_id and vehicle_id = p_vehicle_id;

  if p_driver_id is not null then
    update public.drivers
    set vehicle_id = p_vehicle_id, updated_at = now()
    where id = p_driver_id and tenant_id = v_vehicle.tenant_id;
  end if;

  foreach v_trailer_id in array v_trailer_ids loop
    if v_trailer_id is not null then
      insert into public.vehicle_trailers (tenant_id, vehicle_id, trailer_id, position, active)
      values (v_vehicle.tenant_id, p_vehicle_id, v_trailer_id, v_position, true)
      on conflict (vehicle_id, trailer_id) do update
      set position = excluded.position,
          active = true,
          updated_at = now();

      update public.trailers
      set vehicle_id = p_vehicle_id, updated_at = now()
      where id = v_trailer_id and tenant_id = v_vehicle.tenant_id;

      v_position := v_position + 1;
    end if;
  end loop;

  update public.vehicles
  set driver_id = p_driver_id,
      trailer_id = v_trailer_ids[1],
      updated_at = now()
  where id = p_vehicle_id
  returning * into v_vehicle;

  insert into public.fleet_events (
    tenant_id, vehicle_id, freight_id, status, freight_stage, city, state,
    source, description, created_by, event_type, action_origin
  )
  values (
    v_vehicle.tenant_id, v_vehicle.id, v_vehicle.current_freight_id, v_vehicle.status,
    v_vehicle.freight_stage, v_vehicle.city, v_vehicle.state, 'Operador',
    'Vinculacao operacional atualizada', auth.uid(), 'operation_linked', 'app'
  );

  return v_vehicle;
end;
$$;

revoke all on function private.link_vehicle_resources(uuid, uuid, uuid, uuid[])
  from public, anon, authenticated;

-- Assinatura curta: só vincula recursos. Dados de frete continuam exigindo CIF/FOB (assinatura longa).
create or replace function public.link_vehicle_operation(
  p_vehicle_id uuid,
  p_driver_id uuid default null,
  p_trailer_id uuid default null,
  p_trailer_ids uuid[] default null,
  p_sender_id uuid default null,
  p_recipient_id uuid default null,
  p_product_id uuid default null,
  p_freight_value numeric default null
)
returns public.vehicles
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if p_sender_id is not null or p_recipient_id is not null
     or p_product_id is not null or p_freight_value is not null then
    raise exception 'FREIGHT_PAYMENT_TYPE_REQUIRED';
  end if;
  return private.link_vehicle_resources(p_vehicle_id, p_driver_id, p_trailer_id, p_trailer_ids);
end;
$$;

revoke all on function public.link_vehicle_operation(
  uuid, uuid, uuid, uuid[], uuid, uuid, uuid, numeric
) from public, anon, authenticated;
grant execute on function public.link_vehicle_operation(
  uuid, uuid, uuid, uuid[], uuid, uuid, uuid, numeric
) to authenticated;

-- ------------------------------------------------------------------ 1. Criar frete

create or replace function public.link_vehicle_operation(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_trailer_id uuid,
  p_trailer_ids uuid[],
  p_sender_id uuid,
  p_recipient_id uuid,
  p_product_id uuid,
  p_freight_value numeric,
  p_freight_payment_type text,
  p_payment_term_days integer default null,
  p_freight_pricing_mode text default 'fixed',
  p_freight_ton_price numeric default null
)
returns public.vehicles
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_vehicle public.vehicles;
  v_billing_partner_id uuid;
  v_pricing_mode text;
  v_fixed_value numeric;
  v_ton_price numeric;
  v_workspace_id uuid;
  v_trip_cycle_id uuid;
  v_tax jsonb;
  v_trailer_ids uuid[];
begin
  select * into v_vehicle
  from public.vehicles
  where id = p_vehicle_id and private.can_access_tenant(tenant_id)
  for update;
  if not found then raise exception 'vehicle not found or not accessible'; end if;

  -- O conjunto precisa estar apto: veículo sem frete ativo e fora de quebra/manutenção.
  if v_vehicle.current_freight_id is not null then
    raise exception 'FREIGHT_VEHICLE_BUSY';
  end if;
  if v_vehicle.status in ('parado-quebrado', 'manutencao') then
    raise exception 'FREIGHT_VEHICLE_UNAVAILABLE';
  end if;

  if p_sender_id is null or p_recipient_id is null then
    raise exception 'FREIGHT_ORIGIN_AND_DESTINATION_REQUIRED';
  end if;
  if p_product_id is null then
    raise exception 'FREIGHT_PRODUCT_REQUIRED';
  end if;
  if p_payment_term_days is not null and p_payment_term_days < 0 then
    raise exception 'FINANCIAL_INVALID_PAYMENT_TERM_DAYS';
  end if;

  -- Motorista ativo e sem outro frete em andamento.
  if p_driver_id is null then
    raise exception 'FREIGHT_DRIVER_REQUIRED';
  end if;
  if not exists (
    select 1 from public.drivers d
    where d.id = p_driver_id and d.tenant_id = v_vehicle.tenant_id and d.active = true
  ) then
    raise exception 'FREIGHT_DRIVER_INACTIVE';
  end if;
  if exists (
    select 1 from public.vehicles v
    where v.tenant_id = v_vehicle.tenant_id
      and v.id <> v_vehicle.id
      and v.driver_id = p_driver_id
      and v.current_freight_id is not null
      and coalesce(v.freight_stage, '') <> 'ENTREGA_FINALIZADA'
  ) then
    raise exception 'FREIGHT_DRIVER_BUSY';
  end if;

  -- Caçamba sem outro frete em andamento.
  v_trailer_ids := array_remove(coalesce(
    p_trailer_ids,
    case when p_trailer_id is null then array[]::uuid[] else array[p_trailer_id] end
  ), null);
  if cardinality(v_trailer_ids) > 0 and exists (
    select 1 from public.vehicles v
    where v.tenant_id = v_vehicle.tenant_id
      and v.id <> v_vehicle.id
      and v.current_freight_id is not null
      and coalesce(v.freight_stage, '') <> 'ENTREGA_FINALIZADA'
      and (
        v.trailer_id = any(v_trailer_ids)
        or exists (
          select 1 from public.vehicle_trailers vt
          where vt.vehicle_id = v.id and vt.active = true and vt.trailer_id = any(v_trailer_ids)
        )
      )
  ) then
    raise exception 'FREIGHT_TRAILER_BUSY';
  end if;

  v_pricing_mode := coalesce(nullif(btrim(p_freight_pricing_mode), ''), 'fixed');
  if v_pricing_mode not in ('fixed', 'per_ton') then
    raise exception 'FREIGHT_PRICING_MODE_INVALID';
  end if;

  v_fixed_value := case when v_pricing_mode = 'fixed' then p_freight_value else null end;
  v_ton_price := case when v_pricing_mode = 'per_ton' then p_freight_ton_price else null end;
  if v_pricing_mode = 'fixed' and (v_fixed_value is null or v_fixed_value <= 0) then
    raise exception 'FREIGHT_FIXED_VALUE_REQUIRED';
  end if;
  if v_pricing_mode = 'per_ton' and (v_ton_price is null or v_ton_price <= 0) then
    raise exception 'FREIGHT_TON_PRICE_REQUIRED';
  end if;

  v_billing_partner_id := private.resolve_freight_billing_partner(
    v_vehicle.tenant_id,
    upper(nullif(btrim(p_freight_payment_type), '')),
    p_sender_id,
    p_recipient_id
  );

  v_workspace_id := private.default_workspace_for_tenant(v_vehicle.tenant_id);
  v_tax := private.freight_tax_context(p_sender_id, p_recipient_id);

  v_vehicle := private.link_vehicle_operation_legacy_core(
    p_vehicle_id, p_driver_id, p_trailer_id, p_trailer_ids,
    p_sender_id, p_recipient_id, p_product_id, v_fixed_value
  );

  v_trip_cycle_id := private.ensure_open_driver_trip_cycle(
    v_vehicle.tenant_id,
    v_workspace_id,
    p_driver_id,
    v_vehicle.id,
    v_vehicle.trailer_id
  );

  -- Frete novo aguarda o aceite do motorista, na mesma transação da criação.
  update public.vehicles
  set freight_pricing_mode = v_pricing_mode,
      freight_ton_price = v_ton_price,
      unloaded_tons = null,
      freight_tax_rate = coalesce(nullif(v_tax->>'freight_tax_rate', '')::numeric, 0),
      freight_tax_rule_source = v_tax->>'freight_tax_rule_source',
      freight_origin_uf = v_tax->>'origin_uf',
      freight_destination_uf = v_tax->>'destination_uf',
      status = 'aguardando-motorista',
      vehicle_situation = 'parado',
      freight_stage = 'DISPONIVEL',
      workflow_flags = jsonb_set(
        coalesce(workflow_flags, '{}'::jsonb) - 'last_manual_override',
        '{pending_documents}',
        '[]'::jsonb,
        true
      ),
      last_transition_source = 'Operador',
      last_transition_by = auth.uid(),
      last_transition_at = now(),
      updated_at = now()
  where id = v_vehicle.id
  returning * into v_vehicle;

  update public.freights
  set freight_payment_type = upper(p_freight_payment_type),
      billing_partner_id = v_billing_partner_id,
      payment_term_days = p_payment_term_days,
      freight_pricing_mode = v_pricing_mode,
      freight_ton_price = v_ton_price,
      unloaded_tons = null,
      trip_cycle_id = v_trip_cycle_id,
      origin_uf = v_tax->>'origin_uf',
      destination_uf = v_tax->>'destination_uf',
      freight_tax_rate = coalesce(nullif(v_tax->>'freight_tax_rate', '')::numeric, 0),
      freight_tax_rule_source = v_tax->>'freight_tax_rule_source',
      snapshot = snapshot || jsonb_strip_nulls(jsonb_build_object(
        'freight_payment_type', upper(p_freight_payment_type),
        'billing_partner_id', v_billing_partner_id,
        'payment_term_days', p_payment_term_days,
        'freight_pricing_mode', v_pricing_mode,
        'freight_ton_price', v_ton_price,
        'trip_cycle_id', v_trip_cycle_id,
        'origin_uf', v_tax->>'origin_uf',
        'destination_uf', v_tax->>'destination_uf',
        'freight_tax_rate', coalesce(nullif(v_tax->>'freight_tax_rate', '')::numeric, 0),
        'freight_tax_rule_source', v_tax->>'freight_tax_rule_source'
      )),
      updated_at = now()
  where id = v_vehicle.current_freight_id
    and tenant_id = v_vehicle.tenant_id;

  if not found then raise exception 'CANONICAL_FREIGHT_NOT_CREATED'; end if;
  return v_vehicle;
end;
$$;

revoke all on function public.link_vehicle_operation(
  uuid, uuid, uuid, uuid[], uuid, uuid, uuid, numeric, text, integer, text, numeric
) from public, anon, authenticated;
grant execute on function public.link_vehicle_operation(
  uuid, uuid, uuid, uuid[], uuid, uuid, uuid, numeric, text, integer, text, numeric
) to authenticated;

-- ------------------------------------------------------------------ 3. Movimentação manual

-- Microetapas da movimentação manual. Espelha MANUAL_TARGET_OPTIONS em
-- frotak-tms/src/modules/fleet-core/domain/freightKanban.ts.
create or replace function private.manual_freight_targets()
returns table (code text, freight_stage text, status text, rank integer, label text)
language sql
immutable
set search_path = pg_catalog
as $$
  values
    ('WAITING_DRIVER', 'DISPONIVEL', 'aguardando-motorista', 0, 'Aguardando aceite do motorista'),
    ('LOADING_ROUTE', 'EM_ROTA_CARREGAR', 'rota-carregar', 1, 'Em rota para carregar'),
    ('LOADING_AT_ORIGIN', 'EM_ROTA_CARREGAR', 'parado-aguardando-carga', 2, 'Chegou ao remetente'),
    ('WAITING_INVOICE', 'AGUARDANDO_NOTA', 'parado-aguardando-carga', 3, 'Carregado, aguardando nota'),
    ('INVOICE_REVIEW', 'NOTA_EM_CONFERENCIA', 'aguardando-cte', 4, 'Nota em conferência'),
    ('INVOICE_APPROVED', 'NOTA_APROVADA_AG_CTE', 'aguardando-cte', 5, 'Nota aprovada, aguardando CT-e'),
    ('CTE_WAIT_DRIVER', 'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA', 'aguardando-confirmacao', 6, 'CT-e enviado, aguardando motorista'),
    ('DELIVERY_ROUTE', 'EM_ROTA_ENTREGA', 'rota-descarregar', 7, 'Em rota para entrega'),
    ('AT_DESTINATION', 'ENTREGUE_AG_FINALIZACAO', 'parado-descarregando', 8, 'Chegou ao destinatário'),
    ('DELIVERY_COMPLETED', 'ENTREGA_FINALIZADA', 'parado-aguardando-comando', 9, 'Descarga concluída, aguardando comando'),
    ('RETURNING_YARD', 'ENTREGA_FINALIZADA', 'rota-retornando', 10, 'Retornando ao pátio')
$$;

-- Posição atual no fluxo. Espelha currentWorkflowRank em freightKanban.ts.
create or replace function private.freight_workflow_rank(p_freight_stage text, p_status text)
returns integer
language sql
immutable
set search_path = pg_catalog
as $$
  select case coalesce(p_freight_stage, 'DISPONIVEL')
    when 'DISPONIVEL' then 0
    when 'EM_ROTA_CARREGAR' then case when p_status = 'rota-carregar' then 1 else 2 end
    when 'AGUARDANDO_NOTA' then 3
    when 'NOTA_EM_CONFERENCIA' then 4
    when 'NOTA_APROVADA_AG_CTE' then 5
    when 'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA' then 6
    when 'EM_ROTA_ENTREGA' then 7
    when 'ENTREGUE_AG_FINALIZACAO' then 8
    else case when p_status = 'rota-retornando' then 10 else 9 end
  end
$$;

create or replace function public.manual_move_freight_card(
  p_vehicle_id uuid,
  p_target_code text,
  p_expected_version integer,
  p_reason text,
  p_information_source text,
  p_occurred_at timestamptz,
  p_observation text default null,
  p_metadata jsonb default '{}'::jsonb,
  p_unloaded_tons numeric default null
)
returns public.vehicles
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_vehicle public.vehicles;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_target_stage text;
  v_target_status text;
  v_target_rank integer;
  v_target_label text;
  v_current_rank integer;
  v_from_status text;
  v_from_stage text;
  v_situation text;
  v_has_invoice boolean;
  v_invoice_approved boolean;
  v_has_cte boolean;
  v_has_receipt boolean;
  v_forward boolean;
  v_completing boolean;
  v_calculated_value numeric;
  v_pending jsonb;
  v_skipped text[];
  v_details jsonb;
  v_override_id uuid;
begin
  if char_length(v_reason) < 8 then
    raise exception 'MANUAL_MOVE_REASON_REQUIRED';
  end if;
  if coalesce(p_information_source, '') not in (
    'ligacao_motorista', 'whatsapp', 'rastreamento', 'cliente_remetente', 'destinatario',
    'equipe_patio', 'informacao_interna', 'correcao_operacional', 'outra'
  ) then
    raise exception 'MANUAL_MOVE_SOURCE_REQUIRED';
  end if;
  if p_occurred_at is null or p_occurred_at > now() + interval '5 minutes' then
    raise exception 'MANUAL_MOVE_OCCURRED_AT_INVALID';
  end if;

  select t.freight_stage, t.status, t.rank, t.label
    into v_target_stage, v_target_status, v_target_rank, v_target_label
  from private.manual_freight_targets() t
  where t.code = p_target_code;
  if not found then
    raise exception 'MANUAL_MOVE_TARGET_INVALID';
  end if;

  select * into v_vehicle
  from public.vehicles
  where id = p_vehicle_id
    and private.can_access_tenant(tenant_id)
  for update;
  if not found then
    raise exception 'vehicle not found or not accessible';
  end if;
  if v_vehicle.current_freight_id is null then
    raise exception 'MANUAL_MOVE_FREIGHT_NOT_ACTIVE';
  end if;
  if p_expected_version is not null and p_expected_version <> v_vehicle.workflow_version then
    raise exception using
      errcode = '40001',
      message = 'MANUAL_MOVE_CONFLICT: o frete foi atualizado por outra ação.';
  end if;

  v_from_status := v_vehicle.status;
  v_from_stage := coalesce(v_vehicle.freight_stage, 'DISPONIVEL');
  v_current_rank := private.freight_workflow_rank(v_from_stage, v_from_status);
  if v_target_rank = v_current_rank then
    raise exception 'MANUAL_MOVE_SAME_STAGE';
  end if;
  v_forward := v_target_rank > v_current_rank;
  v_completing := v_target_rank >= 9 and v_current_rank < 9;

  select
    coalesce(bool_or(fd.kind = 'nota_fiscal'), false),
    coalesce(bool_or(fd.kind = 'nota_fiscal' and fd.status = 'aprovado'), false),
    coalesce(bool_or(fd.kind in ('cte', 'cte_mdfe')), false),
    coalesce(bool_or(fd.kind in ('comprovante_entrega', 'comprovante_descarga', 'canhoto', 'recibo')), false)
    into v_has_invoice, v_invoice_approved, v_has_cte, v_has_receipt
  from public.freight_documents fd
  where fd.tenant_id = v_vehicle.tenant_id
    and fd.freight_id = v_vehicle.current_freight_id
    and coalesce(fd.status, 'anexado') not in ('rejeitado', 'rejected', 'deleted', 'excluido');

  -- Avançar manualmente continua sujeito aos documentos da etapa. Voltar (correção) não exige.
  if v_forward then
    if v_target_rank >= 4 and not v_has_invoice then
      raise exception 'MANUAL_MOVE_INVOICE_REQUIRED';
    end if;
    if v_target_rank >= 5 and v_current_rank < 5 and not v_invoice_approved then
      raise exception 'MANUAL_MOVE_INVOICE_APPROVAL_REQUIRED';
    end if;
    if v_target_rank >= 6 and not v_has_cte then
      raise exception 'MANUAL_MOVE_CTE_REQUIRED';
    end if;
    if v_completing then
      if not v_has_receipt then
        raise exception 'MANUAL_MOVE_RECEIPT_REQUIRED';
      end if;
      if p_unloaded_tons is null or p_unloaded_tons <= 0 then
        raise exception 'MANUAL_MOVE_UNLOADED_TONS_REQUIRED';
      end if;
      if v_vehicle.freight_pricing_mode = 'per_ton' then
        if v_vehicle.freight_ton_price is null or v_vehicle.freight_ton_price <= 0 then
          raise exception 'FREIGHT_TON_PRICE_REQUIRED';
        end if;
        v_calculated_value := round((v_vehicle.freight_ton_price * p_unloaded_tons)::numeric, 2);
      end if;
    end if;
  end if;

  select coalesce(array_agg(t.label order by t.rank), array[]::text[])
    into v_skipped
  from private.manual_freight_targets() t
  where v_forward and t.rank > v_current_rank and t.rank < v_target_rank;

  v_situation := case
    when v_target_status in ('rota-carregar', 'rota-descarregar', 'rota-retornando') then 'em-rota'
    else 'parado'
  end;
  v_pending := case
    when v_target_rank in (4, 5) and not v_has_cte then '["cte_mdfe"]'::jsonb
    else '[]'::jsonb
  end;

  v_details := jsonb_strip_nulls(jsonb_build_object(
    'freight_id', v_vehicle.current_freight_id,
    'target_code', p_target_code,
    'target_label', v_target_label,
    'from_status', v_from_status,
    'to_status', v_target_status,
    'from_freight_stage', v_from_stage,
    'to_freight_stage', v_target_stage,
    'from_rank', v_current_rank,
    'to_rank', v_target_rank,
    'backward', not v_forward,
    'skipped_stages', to_jsonb(v_skipped),
    'information_source', p_information_source,
    'occurred_at', p_occurred_at,
    'observation', nullif(btrim(coalesce(p_observation, '')), ''),
    'unloaded_tons', case when v_completing then p_unloaded_tons end,
    'calculated_freight_value', v_calculated_value,
    'client', coalesce(p_metadata, '{}'::jsonb)
  ));

  update public.vehicles
  set status = v_target_status,
      vehicle_situation = v_situation,
      freight_stage = v_target_stage,
      unloaded_tons = case when v_completing then p_unloaded_tons else unloaded_tons end,
      freight_value = case
        when v_completing and v_calculated_value is not null then v_calculated_value
        else freight_value
      end,
      workflow_flags = jsonb_set(
        jsonb_set(coalesce(workflow_flags, '{}'::jsonb), '{pending_documents}', v_pending, true),
        '{last_manual_override}',
        jsonb_build_object(
          'target_code', p_target_code,
          'at', now(),
          'by', auth.uid(),
          'occurred_at', p_occurred_at
        ),
        true
      ),
      last_transition_source = 'manual_override',
      last_transition_by = auth.uid(),
      last_transition_at = now(),
      updated_at = now()
  where id = v_vehicle.id
  returning * into v_vehicle;

  if v_completing then
    update public.freights
    set unloaded_tons = p_unloaded_tons,
        freight_value = coalesce(v_calculated_value, freight_value),
        snapshot = snapshot || jsonb_build_object(
          'unloaded_tons', p_unloaded_tons,
          'freight_pricing_mode', v_vehicle.freight_pricing_mode,
          'freight_ton_price', v_vehicle.freight_ton_price
        ),
        updated_at = now()
    where id = v_vehicle.current_freight_id
      and tenant_id = v_vehicle.tenant_id;
  end if;

  insert into public.manual_workflow_overrides (
    tenant_id, vehicle_id, target_code, reason, information_source, occurred_at, created_by, metadata
  )
  values (
    v_vehicle.tenant_id, v_vehicle.id, p_target_code, v_reason, p_information_source,
    p_occurred_at, auth.uid(), v_details
  )
  returning id into v_override_id;

  insert into public.fleet_events (
    tenant_id, vehicle_id, freight_id, status, freight_stage, city, state,
    source, description, created_by, event_type, action_origin, metadata
  )
  values (
    v_vehicle.tenant_id, v_vehicle.id, v_vehicle.current_freight_id, v_vehicle.status,
    v_vehicle.freight_stage, v_vehicle.city, v_vehicle.state, 'Operador',
    concat('Etapa ajustada pela expedição: ', v_target_label, '. Motivo: ', v_reason),
    auth.uid(), 'manual_stage_override', 'gestao_central',
    v_details || jsonb_build_object('override_id', v_override_id)
  );

  return v_vehicle;
end;
$$;

revoke all on function public.manual_move_freight_card(
  uuid, text, integer, text, text, timestamptz, text, jsonb, numeric
) from public, anon, authenticated;
grant execute on function public.manual_move_freight_card(
  uuid, text, integer, text, text, timestamptz, text, jsonb, numeric
) to authenticated;
