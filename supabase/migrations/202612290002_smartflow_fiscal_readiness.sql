-- SmartFlow documental, Onda 2 (docs/smartflow, demandas 05, 06 e 07).
--
-- 1. Dados fiscais nos cadastros de hoje (D33): clientes (remetentes e destinatarios), motoristas,
--    veiculos e carretas ganham colunas opcionais; o proprietario do veiculo de terceiro ganha a
--    tabela fleet_owners. Nada muda para quem nao preencher: as telas so mostram estes campos com o
--    modulo ligado (D2).
-- 2. Empresa emitente (smartflow_fiscal_settings) e integracoes Focus NF e ANTT
--    (workspace_integrations, providers focus_nfe e antt_ciot), gravadas so pelo Central pelas
--    funcoes smartflow_admin_* (service_role), no banco unico e pelo agente da VPS (D28). Os segredos
--    chegam cifrados pelo servidor do Central (D29): o banco guarda o envelope e nunca o texto.
-- 3. get_smartflow_readiness: o retrato do frete que a regra de prontidao do TMS avalia (D34).
-- 4. smartflow_correct_cadastro: a correcao explicita do cadastro mestre pelo checklist e pelas
--    telas de cadastro, conferida e registrada na timeline do frete (demanda 07).

begin;

-- 0. Auxiliares --------------------------------------------------------------------------------

-- Nome sem acento, em minusculas e com espacos no lugar do resto (igual a ibge_municipalities).
create or replace function private.smartflow_name_key(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select nullif(btrim(regexp_replace(lower(translate(coalesce(p_value, ''),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
    'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', ' ', 'g')), '');
$$;

-- Codigo do IBGE pelo nome da cidade e pela UF, quando o cadastro ainda nao tem o codigo.
create or replace function private.smartflow_ibge_by_name(p_city text, p_uf text)
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
  select m.code
  from public.ibge_municipalities m
  where m.uf = upper(btrim(coalesce(p_uf, '')))
    and m.name_key = private.smartflow_name_key(p_city);
$$;

-- CNPJ numerico ou alfanumerico (IN RFB 2.229/2024): letras valem o codigo ASCII menos 48.
create or replace function private.smartflow_valid_cnpj(p_value text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v text := upper(regexp_replace(coalesce(p_value, ''), '[^0-9A-Za-z]', '', 'g'));
  v_w1 int[] := array[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  v_w2 int[] := array[6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  v_sum int;
  v_dv int;
  i int;
begin
  if v !~ '^[0-9A-Z]{12}[0-9]{2}$' or v ~ '^(.)\1{13}$' then
    return false;
  end if;
  v_sum := 0;
  for i in 1..12 loop
    v_sum := v_sum + (ascii(substr(v, i, 1)) - 48) * v_w1[i];
  end loop;
  v_dv := case when v_sum % 11 < 2 then 0 else 11 - v_sum % 11 end;
  if v_dv <> substr(v, 13, 1)::int then
    return false;
  end if;
  v_sum := 0;
  for i in 1..13 loop
    v_sum := v_sum + (ascii(substr(v, i, 1)) - 48) * v_w2[i];
  end loop;
  v_dv := case when v_sum % 11 < 2 then 0 else 11 - v_sum % 11 end;
  return v_dv = substr(v, 14, 1)::int;
end;
$$;

create or replace function private.smartflow_valid_cpf(p_value text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
  v_sum int;
  v_dv int;
  i int;
begin
  if v !~ '^[0-9]{11}$' or v ~ '^(.)\1{10}$' then
    return false;
  end if;
  v_sum := 0;
  for i in 1..9 loop
    v_sum := v_sum + substr(v, i, 1)::int * (11 - i);
  end loop;
  v_dv := case when v_sum % 11 < 2 then 0 else 11 - v_sum % 11 end;
  if v_dv <> substr(v, 10, 1)::int then
    return false;
  end if;
  v_sum := 0;
  for i in 1..10 loop
    v_sum := v_sum + substr(v, i, 1)::int * (12 - i);
  end loop;
  v_dv := case when v_sum % 11 < 2 then 0 else 11 - v_sum % 11 end;
  return v_dv = substr(v, 11, 1)::int;
end;
$$;

-- Workspace padrao do cliente: a configuracao fiscal e a do cliente inteiro (como a Sascar).
create or replace function private.smartflow_default_workspace(p_tenant_id uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select w.id
  from public.workspaces w
  where w.tenant_id = p_tenant_id and w.status <> 'archived'
  order by w.is_default desc, w.created_at
  limit 1;
$$;

revoke all on function private.smartflow_name_key(text) from public, anon;
revoke all on function private.smartflow_ibge_by_name(text, text) from public, anon, authenticated;
revoke all on function private.smartflow_valid_cnpj(text) from public, anon;
revoke all on function private.smartflow_valid_cpf(text) from public, anon;
revoke all on function private.smartflow_default_workspace(uuid) from public, anon, authenticated;
grant execute on function private.smartflow_name_key(text) to authenticated, service_role;
grant execute on function private.smartflow_valid_cnpj(text) to authenticated, service_role;
grant execute on function private.smartflow_valid_cpf(text) to authenticated, service_role;

-- 1. Dados fiscais nos cadastros -----------------------------------------------------------------
-- So o formato e conferido aqui. Digito verificador e completude ficam na prontidao (D34), que
-- diferencia dado ausente de dado invalido: um CPF com digito errado pode existir e aparece como
-- invalido no checklist, em vez de travar o cadastro de hoje.

do $$
declare
  v_table text;
begin
  foreach v_table in array array['senders', 'recipients'] loop
    execute format($f$
      alter table public.%1$I
        add column if not exists state_registration text,
        add column if not exists address_number text,
        add column if not exists address_complement text,
        add column if not exists address_district text,
        add column if not exists postal_code text,
        add column if not exists ibge_city_code text references public.ibge_municipalities(code),
        add column if not exists phone text;
      alter table public.%1$I drop constraint if exists %1$s_state_registration_chk;
      alter table public.%1$I add constraint %1$s_state_registration_chk
        check (state_registration is null or state_registration ~ '^(ISENTO|[0-9]{2,14})$');
      alter table public.%1$I drop constraint if exists %1$s_postal_code_chk;
      alter table public.%1$I add constraint %1$s_postal_code_chk
        check (postal_code is null or postal_code ~ '^[0-9]{8}$');
      alter table public.%1$I drop constraint if exists %1$s_phone_chk;
      alter table public.%1$I add constraint %1$s_phone_chk
        check (phone is null or phone ~ '^[0-9]{10,11}$');
      alter table public.%1$I drop constraint if exists %1$s_address_parts_chk;
      alter table public.%1$I add constraint %1$s_address_parts_chk check (
        coalesce(length(address_number), 0) <= 60
        and coalesce(length(address_complement), 0) <= 60
        and coalesce(length(address_district), 0) <= 60
      );
    $f$, v_table);
  end loop;
end;
$$;

alter table public.drivers add column if not exists cpf text;
alter table public.drivers drop constraint if exists drivers_cpf_chk;
alter table public.drivers add constraint drivers_cpf_chk check (cpf is null or cpf ~ '^[0-9]{11}$');

-- Proprietario do veiculo ou da carreta de terceiro (MDF-e: prop; CIOT: transportador contratado).
create table if not exists public.fleet_owners (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  tax_id text not null,
  name text not null,
  rntrc text,
  state_registration text,
  uf text,
  owner_kind text not null default 'tac_independente',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fleet_owners_tenant_id_uidx unique (tenant_id, id),
  constraint fleet_owners_tenant_tax_uidx unique (tenant_id, tax_id),
  constraint fleet_owners_tax_id_chk check (tax_id ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$'),
  constraint fleet_owners_name_chk check (btrim(name) <> '' and length(name) <= 60),
  constraint fleet_owners_rntrc_chk check (rntrc is null or rntrc ~ '^[0-9]{8,9}$'),
  constraint fleet_owners_state_registration_chk
    check (state_registration is null or state_registration ~ '^(ISENTO|[0-9]{2,14})$'),
  constraint fleet_owners_uf_chk check (uf is null or uf = any (array[
    'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE',
    'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'])),
  constraint fleet_owners_kind_chk
    check (owner_kind in ('tac_agregado', 'tac_independente', 'outros'))
);

drop trigger if exists fleet_owners_touch_updated_at on public.fleet_owners;
create trigger fleet_owners_touch_updated_at
  before update on public.fleet_owners
  for each row execute function public.touch_updated_at();

alter table public.fleet_owners enable row level security;
revoke all on table public.fleet_owners from public, anon;
grant select, insert, update, delete on table public.fleet_owners to authenticated, service_role;

drop policy if exists fleet_owners_tenant_access on public.fleet_owners;
create policy fleet_owners_tenant_access on public.fleet_owners
  for all to authenticated
  using ((select private.is_platform_user()) or tenant_id = any ((select private.fleet_enabled_tenants())::uuid[]))
  with check ((select private.is_platform_user()) or tenant_id = any ((select private.fleet_enabled_tenants())::uuid[]));

do $$
declare
  v_table text;
begin
  foreach v_table in array array['vehicles', 'trailers'] loop
    execute format($f$
      alter table public.%1$I
        add column if not exists tare_kg integer,
        add column if not exists capacity_kg integer,
        add column if not exists capacity_m3 numeric(7, 2),
        add column if not exists body_type text,
        add column if not exists license_uf text,
        add column if not exists axles smallint,
        add column if not exists owner_id uuid;
      alter table public.%1$I drop constraint if exists %1$s_owner_tenant_fk;
      alter table public.%1$I add constraint %1$s_owner_tenant_fk
        foreign key (tenant_id, owner_id) references public.fleet_owners (tenant_id, id);
      alter table public.%1$I drop constraint if exists %1$s_fiscal_chk;
      alter table public.%1$I add constraint %1$s_fiscal_chk check (
        (tare_kg is null or tare_kg between 1 and 999999)
        and (capacity_kg is null or capacity_kg between 1 and 999999)
        and (capacity_m3 is null or (capacity_m3 > 0 and capacity_m3 < 1000))
        and (body_type is null or body_type in ('00', '01', '02', '03', '04', '05'))
        and (axles is null or axles between 1 and 20)
        and (license_uf is null or license_uf = any (array[
          'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB',
          'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']))
      );
      create index if not exists %1$s_owner_idx on public.%1$I (owner_id) where owner_id is not null;
    $f$, v_table);
  end loop;
end;
$$;

-- Tipo de rodado (MDF-e tpRod) so existe no veiculo de tracao.
alter table public.vehicles add column if not exists wheel_type text;
alter table public.vehicles drop constraint if exists vehicles_wheel_type_chk;
alter table public.vehicles add constraint vehicles_wheel_type_chk
  check (wheel_type is null or wheel_type in ('01', '02', '03', '04', '05', '06'));

comment on column public.vehicles.wheel_type is
  'MDF-e tpRod: 01 truck, 02 toco, 03 cavalo mecanico, 04 VAN, 05 utilitario, 06 outros.';
comment on column public.vehicles.body_type is
  'MDF-e tpCar: 00 nao aplicavel, 01 aberta, 02 fechada/bau, 03 granelera, 04 porta container, 05 sider.';
comment on column public.trailers.body_type is
  'MDF-e tpCar: 00 nao aplicavel, 01 aberta, 02 fechada/bau, 03 granelera, 04 porta container, 05 sider.';
comment on table public.fleet_owners is
  'Proprietario de veiculo ou carreta de terceiro (MDF-e prop, CIOT). owner_kind: tpProp do MDF-e.';

-- 2. Empresa emitente ----------------------------------------------------------------------------

create table if not exists public.smartflow_fiscal_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  cnpj text not null,
  legal_name text not null,
  trade_name text,
  state_registration text not null,
  tax_regime text not null,
  rntrc text not null,
  address_street text not null,
  address_number text not null,
  address_complement text,
  address_district text not null,
  postal_code text not null,
  ibge_city_code text not null references public.ibge_municipalities(code),
  phone text,
  email text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint smartflow_fiscal_settings_cnpj_chk check (private.smartflow_valid_cnpj(cnpj)),
  constraint smartflow_fiscal_settings_names_chk check (
    btrim(legal_name) <> '' and length(legal_name) <= 60
    and (trade_name is null or length(trade_name) <= 60)
  ),
  constraint smartflow_fiscal_settings_ie_chk check (state_registration ~ '^[0-9]{2,14}$'),
  constraint smartflow_fiscal_settings_regime_chk check (tax_regime in ('1', '2', '3', '4')),
  constraint smartflow_fiscal_settings_rntrc_chk check (rntrc ~ '^[0-9]{8,9}$'),
  constraint smartflow_fiscal_settings_address_chk check (
    btrim(address_street) <> '' and length(address_street) <= 60
    and btrim(address_number) <> '' and length(address_number) <= 60
    and (address_complement is null or length(address_complement) <= 60)
    and btrim(address_district) <> '' and length(address_district) <= 60
    and postal_code ~ '^[0-9]{8}$'
  ),
  constraint smartflow_fiscal_settings_contact_chk check (
    (phone is null or phone ~ '^[0-9]{10,11}$')
    and (email is null or (length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
  ),
  constraint smartflow_fiscal_settings_tenant_workspace_fk
    foreign key (tenant_id, workspace_id) references public.workspaces (tenant_id, id)
);

drop trigger if exists smartflow_fiscal_settings_touch_updated_at on public.smartflow_fiscal_settings;
create trigger smartflow_fiscal_settings_touch_updated_at
  before update on public.smartflow_fiscal_settings
  for each row execute function public.touch_updated_at();

alter table public.smartflow_fiscal_settings enable row level security;
revoke all on table public.smartflow_fiscal_settings from public, anon, authenticated;
grant select on table public.smartflow_fiscal_settings to authenticated;
grant select, insert, update, delete on table public.smartflow_fiscal_settings to service_role;

drop policy if exists smartflow_fiscal_settings_read on public.smartflow_fiscal_settings;
create policy smartflow_fiscal_settings_read on public.smartflow_fiscal_settings
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

comment on table public.smartflow_fiscal_settings is
  'Empresa emitente do CT-e e do MDF-e (SmartFlow, demanda 05). Gravada so pelo Central.';

-- 3. Funcoes do Central (service_role) ------------------------------------------------------------
-- O Central chama estas funcoes direto (banco unico) ou pelo agente da VPS de banco (banco por
-- cliente). Erros: SMARTFLOW_<CODIGO>[:campo], traduzidos no Central.

create or replace function private.smartflow_fiscal_providers()
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
  select array['focus_nfe', 'antt_ciot'];
$$;

-- Segredos aceitos por fornecedor. Cada valor e um envelope cifrado pelo Central (D29).
create or replace function private.smartflow_secret_keys(p_provider text)
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_provider
    when 'focus_nfe' then array['token_homologacao', 'token_producao']
    when 'antt_ciot' then array['certificate']
    else '{}'::text[]
  end;
$$;

create or replace function private.smartflow_valid_envelope(p_value jsonb)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select jsonb_typeof(p_value) = 'object'
    and p_value ->> 'v' = '1'
    and coalesce(p_value ->> 'alg', '') = 'A256GCM'
    and coalesce(p_value ->> 'kid', '') ~ '^[0-9a-f]{16}$'
    and coalesce(p_value ->> 'iv', '') ~ '^[A-Za-z0-9_-]{16}$'
    and coalesce(p_value ->> 'tag', '') ~ '^[A-Za-z0-9_-]{22}$'
    and coalesce(p_value ->> 'data', '') ~ '^[A-Za-z0-9_-]+$'
    and length(p_value ->> 'data') between 4 and 90000
    and (select count(*) from jsonb_object_keys(p_value)) = 6;
$$;

-- Um fornecedor esta pronto para emitir no ambiente escolhido?
create or replace function private.smartflow_integration_ready(
  p_provider text,
  p_config jsonb,
  p_credentials jsonb
)
returns boolean
language sql
stable
set search_path = pg_catalog
as $$
  select coalesce(p_config ->> 'environment', '') in ('homologacao', 'producao')
    and coalesce((p_config -> 'tests' -> (p_config ->> 'environment') ->> 'ok')::boolean, false)
    and case p_provider
      when 'focus_nfe' then coalesce(p_credentials ? ('token_' || (p_config ->> 'environment')), false)
      when 'antt_ciot' then coalesce(p_credentials ? 'certificate', false)
        and coalesce((p_config -> 'certificate' ->> 'notAfter')::timestamptz > now(), false)
      else false
    end;
$$;

create or replace function public.smartflow_admin_fiscal(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
begin
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'tenant', (
      select jsonb_build_object('legalName', t.legal_name, 'tradeName', t.trade_name, 'cnpj', t.cnpj)
      from public.tenants t where t.id = p_tenant_id
    ),
    'workspaceId', v_workspace,
    'moduleEnabled', private.smartflow_enabled(p_tenant_id),
    'emitter', (
      select jsonb_build_object(
        'cnpj', s.cnpj, 'legalName', s.legal_name, 'tradeName', s.trade_name,
        'stateRegistration', s.state_registration, 'taxRegime', s.tax_regime, 'rntrc', s.rntrc,
        'addressStreet', s.address_street, 'addressNumber', s.address_number,
        'addressComplement', s.address_complement, 'addressDistrict', s.address_district,
        'postalCode', s.postal_code, 'ibgeCityCode', s.ibge_city_code,
        'cityName', m.name, 'uf', m.uf, 'phone', s.phone, 'email', s.email,
        'updatedBy', s.updated_by, 'updatedAt', s.updated_at
      )
      from public.smartflow_fiscal_settings s
      join public.ibge_municipalities m on m.code = s.ibge_city_code
      where s.workspace_id = v_workspace
    ),
    'integrations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'provider', i.provider,
        'status', i.status,
        'config', i.config,
        'lastError', i.last_error,
        'updatedAt', i.updated_at,
        'secretKeys', coalesce((
          select jsonb_agg(k order by k) from jsonb_object_keys(coalesce(c.credentials, '{}'::jsonb)) k
        ), '[]'::jsonb),
        'credentialsUpdatedAt', c.updated_at,
        'credentialsUpdatedBy', c.updated_by,
        'ready', private.smartflow_integration_ready(i.provider, i.config, coalesce(c.credentials, '{}'::jsonb))
      ) order by i.provider)
      from public.workspace_integrations i
      left join public.workspace_integration_credentials c on c.integration_id = i.id
      where i.workspace_id = v_workspace and i.provider = any (private.smartflow_fiscal_providers())
    ), '[]'::jsonb),
    -- Placas da frota propria, para a consulta de frota na ANTT (elegibilidade do CIOT direto).
    'ownPlates', coalesce((
      select jsonb_agg(p order by p)
      from (
        select distinct upper(regexp_replace(v.plate, '[^A-Za-z0-9]', '', 'g')) as p
        from public.vehicles v
        where v.tenant_id = p_tenant_id and v.ownership = 'propria'
        union
        select distinct upper(regexp_replace(t.identifier, '[^A-Za-z0-9]', '', 'g'))
        from public.trailers t
        where t.tenant_id = p_tenant_id and t.ownership = 'propria'
      ) plates
      where p ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.smartflow_admin_save_emitter(
  p_tenant_id uuid,
  p_emitter jsonb,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
  v_tenant_cnpj text;
  v_cnpj text := upper(regexp_replace(coalesce(p_emitter ->> 'cnpj', ''), '[^0-9A-Za-z]', '', 'g'));
  v_ie text := regexp_replace(coalesce(p_emitter ->> 'stateRegistration', ''), '[^0-9]', '', 'g');
  v_rntrc text := regexp_replace(coalesce(p_emitter ->> 'rntrc', ''), '[^0-9]', '', 'g');
  v_cep text := regexp_replace(coalesce(p_emitter ->> 'postalCode', ''), '[^0-9]', '', 'g');
  v_phone text := nullif(regexp_replace(coalesce(p_emitter ->> 'phone', ''), '[^0-9]', '', 'g'), '');
  v_city text := btrim(coalesce(p_emitter ->> 'ibgeCityCode', ''));
  v_email text := nullif(lower(btrim(coalesce(p_emitter ->> 'email', ''))), '');
  v_field text;
  v_old_cnpj text;
  v_old_rntrc text;
begin
  if v_workspace is null then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_emitter) <> 'object' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:emitter' using errcode = '22023';
  end if;
  select s.cnpj, s.rntrc into v_old_cnpj, v_old_rntrc
  from public.smartflow_fiscal_settings s where s.workspace_id = v_workspace;
  foreach v_field in array array['legalName', 'addressStreet', 'addressNumber', 'addressDistrict'] loop
    if btrim(coalesce(p_emitter ->> v_field, '')) = '' or length(btrim(p_emitter ->> v_field)) > 60 then
      raise exception 'SMARTFLOW_FISCAL_INVALID:%', v_field using errcode = '22023';
    end if;
  end loop;
  if not private.smartflow_valid_cnpj(v_cnpj) then
    raise exception 'SMARTFLOW_FISCAL_INVALID:cnpj' using errcode = '22023';
  end if;
  -- O emitente e o proprio cliente ou uma filial dele (mesma raiz de 8 caracteres).
  select upper(regexp_replace(coalesce(t.cnpj, ''), '[^0-9A-Za-z]', '', 'g')) into v_tenant_cnpj
  from public.tenants t where t.id = p_tenant_id;
  if length(v_tenant_cnpj) = 14 and left(v_tenant_cnpj, 8) <> left(v_cnpj, 8) then
    raise exception 'SMARTFLOW_FISCAL_INVALID:cnpjRoot' using errcode = '22023';
  end if;
  if v_ie !~ '^[0-9]{2,14}$' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:stateRegistration' using errcode = '22023';
  end if;
  if coalesce(p_emitter ->> 'taxRegime', '') not in ('1', '2', '3', '4') then
    raise exception 'SMARTFLOW_FISCAL_INVALID:taxRegime' using errcode = '22023';
  end if;
  if v_rntrc !~ '^[0-9]{8,9}$' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:rntrc' using errcode = '22023';
  end if;
  if v_cep !~ '^[0-9]{8}$' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:postalCode' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ibge_municipalities m where m.code = v_city) then
    raise exception 'SMARTFLOW_FISCAL_INVALID:ibgeCityCode' using errcode = '22023';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9]{10,11}$' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:phone' using errcode = '22023';
  end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'SMARTFLOW_FISCAL_INVALID:email' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_emitter ->> 'tradeName', ''))) > 60
    or length(btrim(coalesce(p_emitter ->> 'addressComplement', ''))) > 60 then
    raise exception 'SMARTFLOW_FISCAL_INVALID:length' using errcode = '22023';
  end if;

  insert into public.smartflow_fiscal_settings as s (
    workspace_id, tenant_id, cnpj, legal_name, trade_name, state_registration, tax_regime, rntrc,
    address_street, address_number, address_complement, address_district, postal_code,
    ibge_city_code, phone, email, updated_by
  ) values (
    v_workspace, p_tenant_id, v_cnpj, btrim(p_emitter ->> 'legalName'),
    nullif(btrim(coalesce(p_emitter ->> 'tradeName', '')), ''), v_ie, p_emitter ->> 'taxRegime',
    v_rntrc, btrim(p_emitter ->> 'addressStreet'), btrim(p_emitter ->> 'addressNumber'),
    nullif(btrim(coalesce(p_emitter ->> 'addressComplement', '')), ''),
    btrim(p_emitter ->> 'addressDistrict'), v_cep, v_city, v_phone, v_email, left(coalesce(p_actor, ''), 200)
  )
  on conflict (workspace_id) do update set
    cnpj = excluded.cnpj, legal_name = excluded.legal_name, trade_name = excluded.trade_name,
    state_registration = excluded.state_registration, tax_regime = excluded.tax_regime,
    rntrc = excluded.rntrc, address_street = excluded.address_street,
    address_number = excluded.address_number, address_complement = excluded.address_complement,
    address_district = excluded.address_district, postal_code = excluded.postal_code,
    ibge_city_code = excluded.ibge_city_code, phone = excluded.phone, email = excluded.email,
    updated_by = excluded.updated_by;

  -- O teste da ANTT valeu para o CNPJ e o RNTRC de antes (quem e o transportador e se pode gerar
  -- CIOT direto), e o da Focus para o CNPJ de antes: trocar um deles pede teste novo, e a
  -- integracao ativa volta para inativa ate o novo teste.
  update public.workspace_integrations i
  set config = jsonb_set(coalesce(i.config, '{}'::jsonb), '{tests}', '{}'::jsonb),
      status = case when i.status = 'active' then 'inactive' else i.status end,
      last_error = null
  where i.workspace_id = v_workspace
    and (
      (i.provider = 'antt_ciot' and (v_old_cnpj is distinct from v_cnpj or v_old_rntrc is distinct from v_rntrc))
      or (i.provider = 'focus_nfe' and v_old_cnpj is not null and v_old_cnpj <> v_cnpj)
    );

  return public.smartflow_admin_fiscal(p_tenant_id);
end;
$$;

-- Configuracao de um fornecedor. p_patch:
--   environment        'homologacao' | 'producao' (producao pede confirmProduction = true)
--   status             'active' | 'inactive' (ativo exige credencial e teste aprovado no ambiente)
--   baseUrls           ANTT: {homologacao, producao} (null volta ao endereco do DCS)
--   certificate        ANTT: metadados do certificado (sem chave), ou null para remover
--   secrets            {chave: envelope cifrado | null}
--   test               {environment, result}: resultado do teste feito pelo Central
-- Trocar a credencial, o certificado ou o endereco apaga o teste daquele ambiente: e preciso testar
-- de novo. Se a integracao ativa deixar de estar pronta, ela volta para inativa.
create or replace function public.smartflow_admin_save_integration(
  p_tenant_id uuid,
  p_provider text,
  p_patch jsonb,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_workspace uuid := private.smartflow_default_workspace(p_tenant_id);
  v_actor text := left(coalesce(p_actor, ''), 200);
  v_integration public.workspace_integrations;
  v_config jsonb;
  v_credentials jsonb;
  v_key text;
  v_value jsonb;
  v_env text;
  v_status text;
  v_url text;
  v_test jsonb;
  v_secrets_changed boolean := false;
begin
  if v_workspace is null then
    raise exception 'SMARTFLOW_TENANT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (p_provider = any (private.smartflow_fiscal_providers())) then
    raise exception 'SMARTFLOW_PROVIDER_UNKNOWN' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then
    raise exception 'SMARTFLOW_FISCAL_INVALID:patch' using errcode = '22023';
  end if;

  insert into public.workspace_integrations (workspace_id, tenant_id, provider, status, config)
  values (v_workspace, p_tenant_id, p_provider, 'inactive',
    jsonb_build_object('environment', 'homologacao', 'tests', '{}'::jsonb))
  on conflict (workspace_id, provider) do nothing;

  select * into v_integration
  from public.workspace_integrations i
  where i.workspace_id = v_workspace and i.provider = p_provider
  for update;

  v_config := coalesce(v_integration.config, '{}'::jsonb);
  if jsonb_typeof(v_config -> 'tests') is distinct from 'object' then
    v_config := v_config || jsonb_build_object('tests', '{}'::jsonb);
  end if;
  select coalesce(c.credentials, '{}'::jsonb) into v_credentials
  from public.workspace_integration_credentials c where c.integration_id = v_integration.id;
  v_credentials := coalesce(v_credentials, '{}'::jsonb);

  -- Ambiente
  if p_patch ? 'environment' then
    v_env := p_patch ->> 'environment';
    if v_env not in ('homologacao', 'producao') then
      raise exception 'SMARTFLOW_FISCAL_INVALID:environment' using errcode = '22023';
    end if;
    if v_env = 'producao' and coalesce(v_config ->> 'environment', '') <> 'producao'
      and coalesce((p_patch ->> 'confirmProduction')::boolean, false) is not true then
      raise exception 'SMARTFLOW_PRODUCTION_CONFIRM' using errcode = '22023';
    end if;
    v_config := jsonb_set(v_config, '{environment}', to_jsonb(v_env));
  end if;

  -- Enderecos da ANTT (o DCS manda pedir host e contexto a ANTT)
  if p_patch ? 'baseUrls' then
    if p_provider <> 'antt_ciot' or jsonb_typeof(p_patch -> 'baseUrls') <> 'object' then
      raise exception 'SMARTFLOW_FISCAL_INVALID:baseUrls' using errcode = '22023';
    end if;
    foreach v_env in array array['homologacao', 'producao'] loop
      if (p_patch -> 'baseUrls') ? v_env then
        v_url := nullif(btrim(coalesce(p_patch -> 'baseUrls' ->> v_env, '')), '');
        if v_url is not null and (length(v_url) > 300
          or v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9._~/-]*)?$') then
          raise exception 'SMARTFLOW_FISCAL_INVALID:baseUrl' using errcode = '22023';
        end if;
        if (v_config -> 'baseUrls' ->> v_env) is distinct from v_url then
          v_config := jsonb_set(v_config, array['baseUrls'],
            coalesce(v_config -> 'baseUrls', '{}'::jsonb) || jsonb_build_object(v_env, v_url));
          v_config := jsonb_set(v_config, '{tests}', (v_config -> 'tests') - v_env);
        end if;
      end if;
    end loop;
  end if;

  -- Metadados do certificado (a chave vem cifrada em secrets.certificate)
  if p_patch ? 'certificate' then
    if p_provider <> 'antt_ciot' then
      raise exception 'SMARTFLOW_FISCAL_INVALID:certificate' using errcode = '22023';
    end if;
    if jsonb_typeof(p_patch -> 'certificate') = 'object' then
      if coalesce(p_patch -> 'certificate' ->> 'notAfter', '') = ''
        or coalesce(p_patch -> 'certificate' ->> 'sha256', '') !~ '^[0-9a-f]{64}$' then
        raise exception 'SMARTFLOW_FISCAL_INVALID:certificate' using errcode = '22023';
      end if;
      begin
        perform (p_patch -> 'certificate' ->> 'notAfter')::timestamptz;
      exception when others then
        raise exception 'SMARTFLOW_FISCAL_INVALID:certificate' using errcode = '22023';
      end;
      v_config := jsonb_set(v_config, '{certificate}',
        (p_patch -> 'certificate') || jsonb_build_object('setAt', now(), 'setBy', v_actor));
    else
      v_config := v_config - 'certificate';
    end if;
    v_config := jsonb_set(v_config, '{tests}', '{}'::jsonb);
  end if;

  -- Segredos cifrados
  if p_patch ? 'secrets' then
    if jsonb_typeof(p_patch -> 'secrets') <> 'object' then
      raise exception 'SMARTFLOW_FISCAL_INVALID:secrets' using errcode = '22023';
    end if;
    for v_key, v_value in select * from jsonb_each(p_patch -> 'secrets') loop
      if not (v_key = any (private.smartflow_secret_keys(p_provider))) then
        raise exception 'SMARTFLOW_FISCAL_INVALID:secretKey' using errcode = '22023';
      end if;
      if v_value is null or jsonb_typeof(v_value) = 'null' then
        v_credentials := v_credentials - v_key;
      elsif private.smartflow_valid_envelope(v_value) then
        v_credentials := v_credentials || jsonb_build_object(v_key, v_value);
      else
        raise exception 'SMARTFLOW_FISCAL_INVALID:envelope' using errcode = '22023';
      end if;
      v_secrets_changed := true;
      -- O teste do ambiente daquela credencial deixa de valer.
      if v_key like 'token_%' then
        v_config := jsonb_set(v_config, '{tests}', (v_config -> 'tests') - substr(v_key, 7));
      else
        v_config := jsonb_set(v_config, '{tests}', '{}'::jsonb);
      end if;
    end loop;
  end if;

  -- Resultado de teste (gravado depois das trocas acima, para valer para a credencial nova)
  if p_patch ? 'test' then
    v_test := p_patch -> 'test';
    v_env := v_test ->> 'environment';
    if jsonb_typeof(v_test) <> 'object' or v_env not in ('homologacao', 'producao')
      or jsonb_typeof(v_test -> 'result') <> 'object'
      or jsonb_typeof(v_test -> 'result' -> 'ok') <> 'boolean' then
      raise exception 'SMARTFLOW_FISCAL_INVALID:test' using errcode = '22023';
    end if;
    v_config := jsonb_set(v_config, array['tests', v_env],
      (v_test -> 'result') || jsonb_build_object('at', now(), 'by', v_actor));
  end if;

  -- Situacao
  v_status := coalesce(p_patch ->> 'status', v_integration.status);
  if v_status not in ('active', 'inactive', 'error') then
    raise exception 'SMARTFLOW_FISCAL_INVALID:status' using errcode = '22023';
  end if;
  if v_status = 'active' and not private.smartflow_integration_ready(p_provider, v_config, v_credentials) then
    if p_patch ->> 'status' = 'active' then
      raise exception 'SMARTFLOW_INTEGRATION_NOT_READY' using errcode = '22023';
    end if;
    v_status := 'inactive';
  end if;

  update public.workspace_integrations
  set config = v_config,
      status = v_status,
      last_error = case
        when p_patch ? 'test' and not coalesce((v_test -> 'result' ->> 'ok')::boolean, false)
          then left(coalesce(v_test -> 'result' ->> 'message', 'Teste recusado.'), 500)
        when p_patch ? 'test' then null
        else last_error
      end
  where id = v_integration.id;

  if v_secrets_changed then
    if v_credentials = '{}'::jsonb then
      delete from public.workspace_integration_credentials where integration_id = v_integration.id;
    else
      insert into public.workspace_integration_credentials (integration_id, tenant_id, credentials, updated_by)
      values (v_integration.id, p_tenant_id, v_credentials, v_actor)
      on conflict (integration_id) do update
        set credentials = excluded.credentials, updated_by = excluded.updated_by;
    end if;
  end if;

  return public.smartflow_admin_fiscal(p_tenant_id);
end;
$$;

-- Envelopes cifrados, so para o servidor do Central testar sem pedir o segredo de novo.
create or replace function public.smartflow_admin_secrets(p_tenant_id uuid, p_provider text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select coalesce((
    select c.credentials
    from public.workspace_integrations i
    join public.workspace_integration_credentials c on c.integration_id = i.id
    where i.workspace_id = private.smartflow_default_workspace(p_tenant_id)
      and i.provider = p_provider
      and p_provider = any (private.smartflow_fiscal_providers())
  ), '{}'::jsonb);
$$;

create or replace function public.smartflow_admin_remove_integration(p_tenant_id uuid, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if not (p_provider = any (private.smartflow_fiscal_providers())) then
    raise exception 'SMARTFLOW_PROVIDER_UNKNOWN' using errcode = '22023';
  end if;
  delete from public.workspace_integrations
  where workspace_id = private.smartflow_default_workspace(p_tenant_id) and provider = p_provider;
  return public.smartflow_admin_fiscal(p_tenant_id);
end;
$$;

revoke all on function private.smartflow_fiscal_providers() from public, anon, authenticated;
revoke all on function private.smartflow_secret_keys(text) from public, anon, authenticated;
revoke all on function private.smartflow_valid_envelope(jsonb) from public, anon, authenticated;
revoke all on function private.smartflow_integration_ready(text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.smartflow_admin_fiscal(uuid) from public, anon, authenticated;
revoke all on function public.smartflow_admin_save_emitter(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.smartflow_admin_save_integration(uuid, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.smartflow_admin_secrets(uuid, text) from public, anon, authenticated;
revoke all on function public.smartflow_admin_remove_integration(uuid, text) from public, anon, authenticated;
grant execute on function public.smartflow_admin_fiscal(uuid) to service_role;
grant execute on function public.smartflow_admin_save_emitter(uuid, jsonb, text) to service_role;
grant execute on function public.smartflow_admin_save_integration(uuid, text, jsonb, text) to service_role;
grant execute on function public.smartflow_admin_secrets(uuid, text) to service_role;
grant execute on function public.smartflow_admin_remove_integration(uuid, text) to service_role;

-- 4. Retrato do frete para a prontidao (D34) -----------------------------------------------------
-- Tudo o que a regra do TMS (domain/readiness.ts) precisa, numa chamada e sem segredo. O
-- municipio vem do codigo gravado ou, sem ele, do nome da cidade e da UF ("by": "code" | "name").

create or replace function private.smartflow_party_snapshot(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row record;
  v_code text;
  v_by text;
begin
  if p_id is null then
    return null;
  end if;
  if p_kind = 'sender' then
    select s.id, s.name, s.cnpj, s.state_registration, s.address, s.address_number,
      s.address_complement, s.address_district, s.postal_code, s.city, s.state, s.ibge_city_code,
      s.phone
    into v_row from public.senders s where s.id = p_id;
  else
    select r.id, r.name, r.cnpj, r.state_registration, r.address, r.address_number,
      r.address_complement, r.address_district, r.postal_code, r.city, r.state, r.ibge_city_code,
      r.phone
    into v_row from public.recipients r where r.id = p_id;
  end if;
  if not found then
    return null;
  end if;
  v_code := v_row.ibge_city_code;
  v_by := case when v_code is not null then 'code' end;
  if v_code is null then
    v_code := private.smartflow_ibge_by_name(v_row.city, v_row.state);
    v_by := case when v_code is not null then 'name' end;
  end if;
  return jsonb_build_object(
    'kind', p_kind,
    'id', v_row.id,
    'name', v_row.name,
    'taxId', v_row.cnpj,
    'stateRegistration', v_row.state_registration,
    'street', v_row.address,
    'number', v_row.address_number,
    'complement', v_row.address_complement,
    'district', v_row.address_district,
    'postalCode', v_row.postal_code,
    'city', v_row.city,
    'state', v_row.state,
    'phone', v_row.phone,
    'municipality', (
      select jsonb_build_object('code', m.code, 'name', m.name, 'uf', m.uf, 'by', v_by)
      from public.ibge_municipalities m where m.code = v_code
    )
  );
end;
$$;

create or replace function private.smartflow_owner_snapshot(p_owner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select jsonb_build_object(
    'id', o.id, 'taxId', o.tax_id, 'name', o.name, 'rntrc', o.rntrc,
    'stateRegistration', o.state_registration, 'uf', o.uf, 'ownerKind', o.owner_kind
  )
  from public.fleet_owners o
  where o.id = p_owner_id;
$$;

create or replace function public.get_smartflow_readiness(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_workspace uuid;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  -- O servidor do TMS (service_role) le o mesmo retrato antes de emitir (Onda 4).
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
    and not private.smartflow_can(v_freight.tenant_id, 'smartflow.documents.read') then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  v_workspace := private.smartflow_default_workspace(v_freight.tenant_id);

  return jsonb_build_object(
    'freight', jsonb_build_object(
      'id', v_freight.id,
      'fleetType', v_state.fleet_type,
      'lifecycleStatus', v_freight.lifecycle_status,
      'paymentType', v_freight.freight_payment_type,
      'freightValue', v_freight.freight_value,
      'productName', (select p.name from public.products p where p.id = v_freight.product_id),
      'requirements', coalesce(v_state.doc_requirements, '{}'::jsonb),
      'streams', jsonb_build_object(
        'nfe', private.smartflow_stream_status(v_freight.id, 'nfe'),
        'cte', private.smartflow_stream_status(v_freight.id, 'cte'),
        'ciot', private.smartflow_stream_status(v_freight.id, 'ciot'),
        'mdfe', private.smartflow_stream_status(v_freight.id, 'mdfe')
      )
    ),
    'emitter', (
      select jsonb_build_object(
        'cnpj', s.cnpj, 'legalName', s.legal_name, 'stateRegistration', s.state_registration,
        'taxRegime', s.tax_regime, 'rntrc', s.rntrc, 'street', s.address_street,
        'number', s.address_number, 'district', s.address_district, 'postalCode', s.postal_code,
        'municipality', jsonb_build_object('code', m.code, 'name', m.name, 'uf', m.uf, 'by', 'code')
      )
      from public.smartflow_fiscal_settings s
      join public.ibge_municipalities m on m.code = s.ibge_city_code
      where s.workspace_id = v_workspace
    ),
    'integrations', jsonb_build_object(
      'focus', (
        select jsonb_build_object(
          'status', i.status,
          'environment', i.config ->> 'environment',
          'credentialSet', coalesce(c.credentials ? ('token_' || coalesce(i.config ->> 'environment', '')), false),
          'test', i.config -> 'tests' -> (i.config ->> 'environment'),
          'ready', private.smartflow_integration_ready(i.provider, i.config, coalesce(c.credentials, '{}'::jsonb))
        )
        from public.workspace_integrations i
        left join public.workspace_integration_credentials c on c.integration_id = i.id
        where i.workspace_id = v_workspace and i.provider = 'focus_nfe'
      ),
      'antt', (
        select jsonb_build_object(
          'status', i.status,
          'environment', i.config ->> 'environment',
          'credentialSet', coalesce(c.credentials ? 'certificate', false),
          'certificate', i.config -> 'certificate',
          'test', i.config -> 'tests' -> (i.config ->> 'environment'),
          'ready', private.smartflow_integration_ready(i.provider, i.config, coalesce(c.credentials, '{}'::jsonb))
        )
        from public.workspace_integrations i
        left join public.workspace_integration_credentials c on c.integration_id = i.id
        where i.workspace_id = v_workspace and i.provider = 'antt_ciot'
      )
    ),
    'sender', private.smartflow_party_snapshot('sender', v_freight.sender_id),
    'recipient', private.smartflow_party_snapshot('recipient', v_freight.recipient_id),
    'billingPartner', (
      select jsonb_build_object('id', b.id, 'name', b.legal_name, 'taxId', b.tax_id)
      from public.business_partners b where b.id = v_freight.billing_partner_id
    ),
    'driver', (
      select jsonb_build_object(
        'id', d.id, 'name', d.name, 'cpf', d.cpf, 'cnh', d.cnh, 'ownership', d.ownership
      )
      from public.drivers d where d.id = v_freight.driver_id
    ),
    'vehicle', (
      select jsonb_build_object(
        'id', v.id, 'plate', v.plate, 'renavam', v.renavam, 'tareKg', v.tare_kg,
        'capacityKg', v.capacity_kg, 'capacityM3', v.capacity_m3, 'wheelType', v.wheel_type,
        'bodyType', v.body_type, 'licenseUf', v.license_uf, 'axles', v.axles,
        'ownership', v.ownership, 'owner', private.smartflow_owner_snapshot(v.owner_id)
      )
      from public.vehicles v where v.id = v_freight.vehicle_id
    ),
    'trailers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'plate', t.identifier, 'renavam', t.renavam, 'tareKg', t.tare_kg,
        'capacityKg', t.capacity_kg, 'capacityM3', t.capacity_m3, 'bodyType', t.body_type,
        'licenseUf', t.license_uf, 'axles', t.axles, 'ownership', t.ownership,
        'owner', private.smartflow_owner_snapshot(t.owner_id)
      ) order by array_position(private.smartflow_freight_trailers(v_freight), t.id))
      from public.trailers t
      where t.id = any (private.smartflow_freight_trailers(v_freight))
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function private.smartflow_party_snapshot(text, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_owner_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.get_smartflow_readiness(uuid) from public, anon;
grant execute on function public.get_smartflow_readiness(uuid) to authenticated, service_role;

-- 5. Correcao explicita do cadastro (demanda 07, D34) -------------------------------------------
-- O checklist e as telas de cadastro gravam os dados fiscais por aqui; a emissao nunca chama esta
-- funcao. Ela so mexe nos campos pedidos, confere formato e digito verificador, exige
-- smartflow.documents.prepare e, com o frete informado, registra o antes e o depois na timeline.

create or replace function private.smartflow_format_tax_id(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when v ~ '^[0-9]{11}$' then regexp_replace(v, '^(.{3})(.{3})(.{3})(.{2})$', '\1.\2.\3-\4')
    when v ~ '^[0-9A-Z]{12}[0-9]{2}$'
      then regexp_replace(v, '^(.{2})(.{3})(.{3})(.{4})(.{2})$', '\1.\2.\3/\4-\5')
    else v
  end
  from (select upper(regexp_replace(coalesce(p_value, ''), '[^0-9A-Za-z]', '', 'g')) as v) s;
$$;

-- RENAVAM de 11 digitos (o de 9 recebe zeros a esquerda); mesma conta de isValidRenavam no TMS.
create or replace function private.smartflow_valid_renavam(p_value text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
  v_weights int[] := array[3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  v_sum int := 0;
  v_dv int;
begin
  if v !~ '^[0-9]{9,11}$' then
    return false;
  end if;
  v := lpad(v, 11, '0');
  if v ~ '^0+$' then
    return false;
  end if;
  for i in 1..10 loop
    v_sum := v_sum + substr(v, i, 1)::int * v_weights[i];
  end loop;
  v_dv := (v_sum * 10) % 11;
  if v_dv = 10 then
    v_dv := 0;
  end if;
  return v_dv = substr(v, 11, 1)::int;
end;
$$;

create or replace function private.smartflow_cadastro_label(p_column text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_column
    when 'cnpj' then 'CNPJ/CPF'
    when 'tax_id' then 'CPF/CNPJ'
    when 'state_registration' then 'inscrição estadual'
    when 'address' then 'logradouro'
    when 'address_number' then 'número'
    when 'address_complement' then 'complemento'
    when 'address_district' then 'bairro'
    when 'postal_code' then 'CEP'
    when 'ibge_city_code' then 'município'
    when 'phone' then 'telefone'
    when 'cpf' then 'CPF'
    when 'renavam' then 'RENAVAM'
    when 'tare_kg' then 'tara'
    when 'capacity_kg' then 'capacidade em kg'
    when 'capacity_m3' then 'capacidade em m³'
    when 'wheel_type' then 'tipo de rodado'
    when 'body_type' then 'tipo de carroceria'
    when 'license_uf' then 'UF de licenciamento'
    when 'axles' then 'eixos'
    when 'owner_id' then 'proprietário'
    when 'name' then 'nome'
    when 'rntrc' then 'RNTRC'
    when 'uf' then 'UF'
    when 'owner_kind' then 'tipo de proprietário'
    else p_column
  end;
$$;

-- p_kind: sender | recipient | driver | vehicle | trailer | owner. Para um proprietario novo,
-- p_id vai nulo e p_tenant_id diz o cliente (um CPF/CNPJ que ja existe no cliente e atualizado).
-- Chaves do p_patch por tipo:
--   sender, recipient: taxId, stateRegistration, street, number, complement, district,
--                      postalCode, ibgeCityCode (grava tambem cidade e UF do IBGE), phone
--   driver:            cpf
--   vehicle:           renavam, tareKg, capacityKg, capacityM3, wheelType, bodyType, licenseUf,
--                      axles, ownerId
--   trailer:           o mesmo do veiculo, sem wheelType
--   owner:             taxId, name, rntrc, stateRegistration, uf, ownerKind
-- Texto vazio limpa o campo, menos CPF/CNPJ da parte, logradouro, nome e tipo do proprietario.
create or replace function public.smartflow_correct_cadastro(
  p_kind text,
  p_id uuid,
  p_patch jsonb,
  p_freight_id uuid default null,
  p_tenant_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_party_keys text[] := array['taxId', 'stateRegistration', 'street', 'number', 'complement',
    'district', 'postalCode', 'ibgeCityCode', 'phone'];
  v_unit_keys text[] := array['renavam', 'tareKg', 'capacityKg', 'capacityM3', 'bodyType',
    'licenseUf', 'axles', 'ownerId'];
  v_ufs text[] := array['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS',
    'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
  v_allowed text[];
  v_table text;
  v_kind_label text;
  v_tenant uuid;
  v_id uuid := p_id;
  v_key text;
  v_text text;
  v_city public.ibge_municipalities;
  v_set jsonb := '{}'::jsonb;
  v_sql text;
  v_row_before jsonb;
  v_row_after jsonb;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed text[] := array[]::text[];
  v_labels text[] := array[]::text[];
  v_column text;
  v_created boolean := false;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' or p_patch = '{}'::jsonb then
    raise exception 'SMARTFLOW_FISCAL_INVALID:patch' using errcode = '22023';
  end if;
  v_allowed := case p_kind
    when 'sender' then v_party_keys
    when 'recipient' then v_party_keys
    when 'driver' then array['cpf']
    when 'vehicle' then v_unit_keys || array['wheelType']
    when 'trailer' then v_unit_keys
    when 'owner' then array['taxId', 'name', 'rntrc', 'stateRegistration', 'uf', 'ownerKind']
  end;
  if v_allowed is null then
    raise exception 'SMARTFLOW_CADASTRO_KIND_INVALID' using errcode = '22023';
  end if;
  v_table := case p_kind
    when 'sender' then 'senders' when 'recipient' then 'recipients' when 'driver' then 'drivers'
    when 'vehicle' then 'vehicles' when 'trailer' then 'trailers' else 'fleet_owners'
  end;
  v_kind_label := case p_kind
    when 'sender' then 'Remetente' when 'recipient' then 'Destinatário'
    when 'driver' then 'Motorista' when 'vehicle' then 'Veículo' when 'trailer' then 'Carreta'
    else 'Proprietário'
  end;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then
      raise exception 'SMARTFLOW_FISCAL_INVALID:%', v_key using errcode = '22023';
    end if;
  end loop;

  -- Cliente do registro; o proprietario novo usa o informado.
  if v_id is not null then
    execute format('select t.tenant_id from public.%I t where t.id = $1', v_table)
      into v_tenant using v_id;
    if v_tenant is null or (p_tenant_id is not null and p_tenant_id <> v_tenant) then
      raise exception 'SMARTFLOW_CADASTRO_NOT_FOUND' using errcode = 'P0002';
    end if;
  elsif p_kind = 'owner' and p_tenant_id is not null then
    v_tenant := p_tenant_id;
  else
    raise exception 'SMARTFLOW_CADASTRO_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_tenant, 'smartflow.documents.prepare');
  if p_freight_id is not null
    and not exists (select 1 from public.freights f where f.id = p_freight_id and f.tenant_id = v_tenant) then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;

  for v_key in select jsonb_object_keys(p_patch) loop
    v_text := nullif(btrim(coalesce(p_patch ->> v_key, '')), '');
    case v_key
      when 'taxId' then
        v_text := upper(regexp_replace(coalesce(v_text, ''), '[^0-9A-Za-z]', '', 'g'));
        if not (private.smartflow_valid_cnpj(v_text) or private.smartflow_valid_cpf(v_text)) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:taxId' using errcode = '22023';
        end if;
        if p_kind = 'owner' then
          v_set := v_set || jsonb_build_object('tax_id', v_text);
        else
          v_set := v_set || jsonb_build_object('cnpj', private.smartflow_format_tax_id(v_text));
        end if;
      when 'cpf' then
        v_text := nullif(regexp_replace(coalesce(v_text, ''), '[^0-9]', '', 'g'), '');
        if v_text is not null and not private.smartflow_valid_cpf(v_text) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:cpf' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('cpf', v_text);
      when 'stateRegistration' then
        if v_text is not null then
          v_text := case when v_text ~* '^isent[oa]$' then 'ISENTO'
            else regexp_replace(v_text, '[^0-9]', '', 'g') end;
          if v_text !~ '^(ISENTO|[0-9]{2,14})$' then
            raise exception 'SMARTFLOW_FISCAL_INVALID:stateRegistration' using errcode = '22023';
          end if;
        end if;
        v_set := v_set || jsonb_build_object('state_registration', v_text);
      when 'street' then
        if v_text is null or length(v_text) > 255 then
          raise exception 'SMARTFLOW_FISCAL_INVALID:street' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('address', v_text);
      when 'number', 'complement', 'district' then
        if length(coalesce(v_text, '')) > 60 then
          raise exception 'SMARTFLOW_FISCAL_INVALID:%', v_key using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('address_' || v_key, v_text);
      when 'postalCode' then
        v_text := nullif(regexp_replace(coalesce(v_text, ''), '[^0-9]', '', 'g'), '');
        if v_text is not null and v_text !~ '^[0-9]{8}$' then
          raise exception 'SMARTFLOW_FISCAL_INVALID:postalCode' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('postal_code', v_text);
      when 'ibgeCityCode' then
        select * into v_city from public.ibge_municipalities m where m.code = v_text;
        if not found then
          raise exception 'SMARTFLOW_FISCAL_INVALID:ibgeCityCode' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object(
          'ibge_city_code', v_city.code, 'city', v_city.name, 'state', v_city.uf);
      when 'phone' then
        v_text := nullif(regexp_replace(coalesce(v_text, ''), '[^0-9]', '', 'g'), '');
        if v_text is not null and v_text !~ '^[0-9]{10,11}$' then
          raise exception 'SMARTFLOW_FISCAL_INVALID:phone' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('phone', v_text);
      when 'renavam' then
        v_text := nullif(regexp_replace(coalesce(v_text, ''), '[^0-9]', '', 'g'), '');
        if v_text is not null and not private.smartflow_valid_renavam(v_text) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:renavam' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('renavam', v_text);
      when 'tareKg', 'capacityKg' then
        if v_text is not null and (v_text !~ '^[0-9]{1,6}$' or v_text::int < 1) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:%', v_key using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object(
          case v_key when 'tareKg' then 'tare_kg' else 'capacity_kg' end, v_text::int);
      when 'capacityM3' then
        v_text := replace(v_text, ',', '.');
        if v_text is not null and (v_text !~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' or v_text::numeric > 1000) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:capacityM3' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('capacity_m3', v_text::numeric);
      when 'wheelType' then
        if v_text is not null and v_text !~ '^0[1-6]$' then
          raise exception 'SMARTFLOW_FISCAL_INVALID:wheelType' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('wheel_type', v_text);
      when 'bodyType' then
        if v_text is not null and v_text !~ '^0[0-5]$' then
          raise exception 'SMARTFLOW_FISCAL_INVALID:bodyType' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('body_type', v_text);
      when 'licenseUf', 'uf' then
        v_text := upper(v_text);
        if v_text is not null and not (v_text = any (v_ufs)) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:%', v_key using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object(case v_key when 'uf' then 'uf' else 'license_uf' end, v_text);
      when 'axles' then
        if v_text is not null and (v_text !~ '^[0-9]{1,2}$' or v_text::int not between 1 and 20) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:axles' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('axles', v_text::int);
      when 'ownerId' then
        if v_text is not null and (
          v_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or not exists (
            select 1 from public.fleet_owners o where o.id = v_text::uuid and o.tenant_id = v_tenant
          )
        ) then
          raise exception 'SMARTFLOW_FISCAL_INVALID:ownerId' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('owner_id', v_text);
      when 'name' then
        if v_text is null or length(v_text) > 60 then
          raise exception 'SMARTFLOW_FISCAL_INVALID:name' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('name', v_text);
      when 'rntrc' then
        v_text := nullif(regexp_replace(coalesce(v_text, ''), '[^0-9]', '', 'g'), '');
        if v_text is not null and v_text !~ '^([0-9]{8}|0[0-9]{8})$' then
          raise exception 'SMARTFLOW_FISCAL_INVALID:rntrc' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('rntrc', v_text);
      when 'ownerKind' then
        if coalesce(v_text, '') not in ('tac_agregado', 'tac_independente', 'outros') then
          raise exception 'SMARTFLOW_FISCAL_INVALID:ownerKind' using errcode = '22023';
        end if;
        v_set := v_set || jsonb_build_object('owner_kind', v_text);
    end case;
  end loop;

  -- Proprietario novo: o mesmo CPF/CNPJ no cliente reaproveita o cadastro (unico por cliente).
  if p_kind = 'owner' and v_id is null then
    if not (v_set ? 'tax_id') or not (v_set ? 'name') then
      raise exception 'SMARTFLOW_FISCAL_INVALID:owner' using errcode = '22023';
    end if;
    select o.id into v_id from public.fleet_owners o
    where o.tenant_id = v_tenant and o.tax_id = v_set ->> 'tax_id';
    if v_id is null then
      insert into public.fleet_owners (tenant_id, tax_id, name)
      values (v_tenant, v_set ->> 'tax_id', v_set ->> 'name')
      returning id into v_id;
      v_created := true;
    end if;
  end if;

  execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_table)
    into v_row_before using v_id;
  select string_agg(format('%1$I = (jsonb_populate_record(null::public.%2$I, $1)).%1$I', k, v_table), ', ')
    into v_sql
  from jsonb_object_keys(v_set) k;
  execute format('update public.%I set %s where id = $2', v_table, v_sql) using v_set, v_id;
  execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_table)
    into v_row_after using v_id;

  -- Na ordem dos formularios, para a mensagem da timeline ler como a tela.
  for v_column in
    select k from jsonb_object_keys(v_set) k
    order by array_position(array['cnpj', 'tax_id', 'name', 'state_registration', 'address',
      'address_number', 'address_complement', 'address_district', 'postal_code', 'ibge_city_code',
      'city', 'state', 'phone', 'cpf', 'renavam', 'tare_kg', 'capacity_kg', 'capacity_m3',
      'wheel_type', 'body_type', 'license_uf', 'axles', 'owner_id', 'rntrc', 'uf', 'owner_kind'], k)
  loop
    if v_created or (v_row_before -> v_column) is distinct from (v_row_after -> v_column) then
      v_changed := v_changed || v_column;
      v_before := v_before || jsonb_build_object(
        v_column, case when v_created then null else v_row_before -> v_column end);
      v_after := v_after || jsonb_build_object(v_column, v_row_after -> v_column);
      -- Cidade e UF acompanham o municipio: um rotulo so.
      if v_column not in ('city', 'state') then
        v_labels := v_labels || private.smartflow_cadastro_label(v_column);
      end if;
    end if;
  end loop;
  if cardinality(v_labels) = 0 and cardinality(v_changed) > 0 then
    v_labels := array['município'];
  end if;

  if p_freight_id is not null and cardinality(v_changed) > 0 then
    perform private.smartflow_log_event(
      v_tenant, p_freight_id, null, null, 'cadastro.corrigido', null, null,
      format(case when v_created then '%s cadastrado: %s.' else '%s corrigido no cadastro: %s.' end,
        v_kind_label, array_to_string(v_labels, ', ')),
      jsonb_build_object(
        'kind', p_kind,
        'id', v_id,
        'name', coalesce(v_row_after ->> 'name', v_row_after ->> 'plate', v_row_after ->> 'identifier'),
        'fields', to_jsonb(v_changed),
        'before', v_before,
        'after', v_after
      )
    );
  end if;

  return jsonb_build_object(
    'kind', p_kind, 'id', v_id, 'created', v_created, 'changed', to_jsonb(v_changed)
  );
end;
$$;

revoke all on function private.smartflow_format_tax_id(text) from public, anon, authenticated;
revoke all on function private.smartflow_valid_renavam(text) from public, anon;
revoke all on function private.smartflow_cadastro_label(text) from public, anon, authenticated;
grant execute on function private.smartflow_valid_renavam(text) to authenticated, service_role;
revoke all on function public.smartflow_correct_cadastro(text, uuid, jsonb, uuid, uuid) from public, anon;
grant execute on function public.smartflow_correct_cadastro(text, uuid, jsonb, uuid, uuid)
  to authenticated, service_role;

-- Tempo real: corrigir o cadastro ou a configuracao atualiza o checklist na hora.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['fleet_owners', 'smartflow_fiscal_settings'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
