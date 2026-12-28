-- SmartFlow documental, base (202612280001): modulo desligado por padrao, permissoes por cargo
-- aplicadas na ativacao e funcoes de acesso. Roda numa transacao e desfaz tudo.
begin;

do $$
declare
  v_platform uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_operator uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_tenant uuid;
  v_workspace uuid;
  v_membership uuid;
  v_count integer;
  v_failed boolean;
begin
  insert into auth.users (id, aud, role, email, created_at, updated_at) values
    (v_platform, 'authenticated', 'authenticated', 'sf-plataforma@exemplo.test', now(), now()),
    (v_owner, 'authenticated', 'authenticated', 'sf-dono@exemplo.test', now(), now()),
    (v_operator, 'authenticated', 'authenticated', 'sf-operador@exemplo.test', now(), now()),
    (v_viewer, 'authenticated', 'authenticated', 'sf-leitura@exemplo.test', now(), now());
  insert into public.platform_users (user_id, platform_role, active) values (v_platform, 'super_admin', true);

  select p.tenant_id, p.workspace_id into v_tenant, v_workspace
  from private.provision_tenant(
    v_owner, 'Dono SF', 'SmartFlow Teste Ltda', null, '14725836000168', 'sf-teste-sql',
    'SmartFlow Teste', 'sf-teste-sql', 'BASIC', now() - interval '1 day', now() + interval '1 year',
    'Mensal', 10, array['fleet_core'], v_platform
  ) p;
  perform public.master_set_tenant_product(v_tenant, 'tms', true, v_platform);

  for v_count in 1..2 loop
    insert into public.workspace_memberships (workspace_id, user_id, status, is_owner, joined_at)
    values (v_workspace, case v_count when 1 then v_operator else v_viewer end, 'active', false, now())
    returning id into v_membership;
    insert into public.membership_roles (membership_id, role_id, workspace_id)
    select v_membership, wr.id, v_workspace from public.workspace_roles wr
    where wr.workspace_id = v_workspace and wr.code = case v_count when 1 then 'DISPATCHER' else 'VIEWER' end;
  end loop;

  -- 1. O modulo existe e nasce desligado.
  if not exists (select 1 from public.modules where code = 'smartflow_docs' and active) then
    raise exception 'FALHA: modulo smartflow_docs ausente';
  end if;
  if private.smartflow_enabled(v_tenant) then
    raise exception 'FALHA: modulo ligado sem ninguem ligar';
  end if;
  select count(*) into v_count from public.permissions p join public.modules m on m.id = p.module_id
  where m.code = 'smartflow_docs' and p.code like 'smartflow.%' and p.active;
  if v_count <> 10 then raise exception 'FALHA: esperava 10 permissoes, veio %', v_count; end if;

  -- 2. Sem o modulo, ninguem passa, nem o dono.
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  if private.smartflow_can(v_tenant, 'smartflow.documents.read') then
    raise exception 'FALHA: permissao valendo com o modulo desligado';
  end if;
  v_failed := false;
  begin
    perform private.assert_smartflow_enabled(v_tenant);
  exception when others then
    v_failed := sqlerrm like 'MODULE_DISABLED:smartflow_docs%';
  end;
  if not v_failed then raise exception 'FALHA: assert sem MODULE_DISABLED'; end if;

  -- 3. Ligar aplica o padrao por cargo.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);
  if not private.smartflow_enabled(v_tenant) then raise exception 'FALHA: modulo nao ligou'; end if;

  select count(*) into v_count from public.role_permissions rp
  join public.workspace_roles wr on wr.id = rp.role_id
  join public.permissions p on p.id = rp.permission_id
  where wr.workspace_id = v_workspace and wr.code = 'DISPATCHER' and p.code like 'smartflow.%';
  if v_count <> 5 then raise exception 'FALHA: operador com % permissoes do SmartFlow', v_count; end if;

  -- 4. Operador emite e nao cancela; leitura so le; dono faz tudo.
  perform set_config('request.jwt.claim.sub', v_operator::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  if not private.smartflow_can(v_tenant, 'smartflow.documents.issue') then
    raise exception 'FALHA: operador sem emitir';
  end if;
  if private.smartflow_can(v_tenant, 'smartflow.documents.cancel') then
    raise exception 'FALHA: operador cancelando';
  end if;
  v_failed := false;
  begin
    perform private.assert_smartflow_can(v_tenant, 'smartflow.release.override');
  exception when others then
    v_failed := sqlerrm like 'SMARTFLOW_PERMISSION_DENIED:smartflow.release.override%';
  end;
  if not v_failed then raise exception 'FALHA: operador liberou excecao'; end if;

  perform set_config('request.jwt.claim.sub', v_viewer::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_viewer, 'role', 'authenticated')::text, true);
  if not private.smartflow_can(v_tenant, 'smartflow.documents.read') then
    raise exception 'FALHA: leitura sem ver';
  end if;
  if private.smartflow_can(v_tenant, 'smartflow.documents.prepare') then
    raise exception 'FALHA: leitura conferindo documento';
  end if;

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  if not private.smartflow_can(v_tenant, 'smartflow.release.override') then
    raise exception 'FALHA: dono sem excecao';
  end if;

  -- 5. Desligar bloqueia de novo, sem apagar permissao.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  if private.smartflow_can(v_tenant, 'smartflow.documents.read') then
    raise exception 'FALHA: permissao valendo depois de desligar';
  end if;
  select count(*) into v_count from public.role_permissions rp
  join public.workspace_roles wr on wr.id = rp.role_id
  join public.permissions p on p.id = rp.permission_id
  where wr.workspace_id = v_workspace and p.code like 'smartflow.%';
  if v_count = 0 then raise exception 'FALHA: desligar apagou permissoes'; end if;

  raise notice 'smartflow_module: OK';
end;
$$;

rollback;
