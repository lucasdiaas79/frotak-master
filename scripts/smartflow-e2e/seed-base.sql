-- Carga de teste do SmartFlow documental (pilha local frotak-sf). Dados FICTICIOS.
-- Cria o cliente "Transportes Serra Fiscal" pelo provisionamento oficial, com usuarios por cargo,
-- frota propria e de terceiros, remetentes, destinatarios e produtos.
--
-- Senha de todos os usuarios locais: SmartFlow#2026 (so existe neste banco descartavel).
-- Roda sozinho no "stack.sh reset", logo depois das migrations (veja o README da pasta).

begin;

do $$
declare
  v_platform constant uuid := '5f000000-0000-4000-8000-000000000001';
  v_owner constant uuid := '5f000000-0000-4000-8000-000000000010';
  v_manager constant uuid := '5f000000-0000-4000-8000-000000000011';
  v_operator constant uuid := '5f000000-0000-4000-8000-000000000012';
  v_viewer constant uuid := '5f000000-0000-4000-8000-000000000013';
  v_password constant text := crypt('SmartFlow#2026', gen_salt('bf'));
  v_user record;
  v_tenant uuid;
  v_workspace uuid;
  v_membership uuid;
begin
  for v_user in
    select * from (values
      (v_platform, 'plataforma@smartflow.test', 'Equipe FrotaK'),
      (v_owner, 'dono@smartflow.test', 'Dona Serra Fiscal'),
      (v_manager, 'gestor@smartflow.test', 'Gestor Serra Fiscal'),
      (v_operator, 'operador@smartflow.test', 'Operador Serra Fiscal'),
      (v_viewer, 'leitura@smartflow.test', 'Leitura Serra Fiscal')
    ) as u(id, email, full_name)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      phone_change, phone_change_token, email_change_token_current, reauthentication_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_user.id, 'authenticated', 'authenticated',
      v_user.email, v_password, now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', v_user.full_name), now(), now(),
      '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (
      id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_user.id::text, v_user.id,
      jsonb_build_object('sub', v_user.id::text, 'email', v_user.email, 'email_verified', true),
      'email', now(), now(), now()
    );
  end loop;

  insert into public.platform_users (user_id, platform_role, active)
  values (v_platform, 'super_admin', true);

  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dona Serra Fiscal', 'Transportes Serra Fiscal Ltda', 'Serra Fiscal',
    '11222333000181', 'sf-teste', 'Serra Fiscal', 'sf-teste', 'BASIC',
    now() - interval '1 day', now() + interval '1 year', 'Mensal', 50,
    array['fleet_core'], v_platform
  ) p;

  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);
  perform public.master_set_tenant_module(v_tenant, 'fleet_core', true, v_platform);
  perform public.master_set_tenant_module(v_tenant, 'driver_app', true, v_platform);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);

  update public.profiles set must_change_password = false where id = v_owner;

  for v_user in
    select * from (values
      (v_manager, 'MANAGER'), (v_operator, 'DISPATCHER'), (v_viewer, 'VIEWER')
    ) as m(user_id, role_code)
  loop
    insert into public.workspace_memberships (workspace_id, user_id, status, is_owner, joined_at)
    values (v_workspace, v_user.user_id, 'active', false, now())
    returning id into v_membership;
    insert into public.membership_roles (membership_id, role_id, workspace_id)
    select v_membership, wr.id, v_workspace
    from public.workspace_roles wr
    where wr.workspace_id = v_workspace and wr.code = v_user.role_code;
  end loop;

  -- Cadastros ----------------------------------------------------------------------------
  insert into public.senders (id, tenant_id, name, cnpj, city, state) values
    ('5f000000-0000-4000-8100-000000000001', v_tenant, 'Mineradora Vale do Sul Ltda', '44555666000181', 'Sorocaba', 'SP'),
    ('5f000000-0000-4000-8100-000000000002', v_tenant, 'Cerâmica Horizonte S.A.', '77888999000181', 'Uberlândia', 'MG');

  insert into public.recipients (id, tenant_id, name, cnpj, city, state) values
    ('5f000000-0000-4000-8200-000000000001', v_tenant, 'Construtora Pilar Ltda', '32165498000139', 'Curitiba', 'PR'),
    ('5f000000-0000-4000-8200-000000000002', v_tenant, 'Distribuidora Litoral Ltda', '96385274000115', 'Santos', 'SP');

  insert into public.products (id, tenant_id, name) values
    ('5f000000-0000-4000-8300-000000000001', v_tenant, 'Calcário agrícola'),
    ('5f000000-0000-4000-8300-000000000002', v_tenant, 'Argila expandida');

  -- Motoristas: dois proprios e um terceiro (TAC).
  insert into public.drivers (id, tenant_id, name, phone, cnh, ownership) values
    ('5f000000-0000-4000-8400-000000000001', v_tenant, 'Carlos Pereira', '11988887701', '12345678901', 'propria'),
    ('5f000000-0000-4000-8400-000000000002', v_tenant, 'Marcos Oliveira', '11988887702', '23456789012', 'propria'),
    ('5f000000-0000-4000-8400-000000000003', v_tenant, 'João Terceiro', '11988887703', '34567890123', 'terceiro');

  -- Cavalos: tres proprios e um terceiro.
  insert into public.vehicles (id, tenant_id, plate, type, brand, model, manufacture_year, renavam, ownership, city, state, driver_id) values
    ('5f000000-0000-4000-8500-000000000001', v_tenant, 'SFA1A11', 'CAVALO TRATOR', 'Scania', 'R 450', 2022, '01234567890', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000001'),
    ('5f000000-0000-4000-8500-000000000002', v_tenant, 'SFB2B22', 'CAVALO TRATOR', 'Volvo', 'FH 540', 2023, '12345678901', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000002'),
    ('5f000000-0000-4000-8500-000000000003', v_tenant, 'SFC3C33', 'CAVALO TRATOR', 'DAF', 'XF 480', 2021, '23456789012', 'propria', 'Uberlândia', 'MG', null),
    ('5f000000-0000-4000-8500-000000000004', v_tenant, 'TRC4D44', 'CAVALO TRATOR', 'Mercedes-Benz', 'Actros 2651', 2020, '34567890123', 'terceiro', 'Santos', 'SP', '5f000000-0000-4000-8400-000000000003');

  -- Implementos: dois proprios e um terceiro.
  insert into public.trailers (id, tenant_id, identifier, type, implement_type, implement_model, renavam, ownership, vehicle_id) values
    ('5f000000-0000-4000-8600-000000000001', v_tenant, 'SFR1E11', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia', '45678901234', 'propria', '5f000000-0000-4000-8500-000000000001'),
    ('5f000000-0000-4000-8600-000000000002', v_tenant, 'SFR2E22', 'IMPLEMENTO', 'Caçamba basculante', 'Basculante 3 eixos', '56789012345', 'propria', '5f000000-0000-4000-8500-000000000002'),
    ('5f000000-0000-4000-8600-000000000003', v_tenant, 'TRR3F33', 'IMPLEMENTO', 'Carreta graneleira', 'Bitrem', '67890123456', 'terceiro', '5f000000-0000-4000-8500-000000000004');

  update public.vehicles set trailer_id = '5f000000-0000-4000-8600-000000000001' where id = '5f000000-0000-4000-8500-000000000001';
  update public.vehicles set trailer_id = '5f000000-0000-4000-8600-000000000002' where id = '5f000000-0000-4000-8500-000000000002';
  update public.vehicles set trailer_id = '5f000000-0000-4000-8600-000000000003' where id = '5f000000-0000-4000-8500-000000000004';
  update public.drivers set vehicle_id = '5f000000-0000-4000-8500-000000000001' where id = '5f000000-0000-4000-8400-000000000001';
  update public.drivers set vehicle_id = '5f000000-0000-4000-8500-000000000002' where id = '5f000000-0000-4000-8400-000000000002';
  update public.drivers set vehicle_id = '5f000000-0000-4000-8500-000000000004' where id = '5f000000-0000-4000-8400-000000000003';
end;
$$;

commit;
