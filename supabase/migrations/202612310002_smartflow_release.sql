-- SmartFlow documental · Onda 7: liberação da viagem (demandas 37 a 40).
--
-- 37 (D74): pacote documental da viagem. O banco monta os itens só com os documentos vigentes do
--     próprio frete: DACTE, DAMDFE, CIOT com o aviso da ANTT, NF-e aprovadas e os demais anexos da
--     operação. Cada envio vira uma versão em freight_driver_packages, com a impressão dos itens; o
--     envio anterior fica substituído e o motorista confirma de novo.
-- 38 (D75): App Motorista. O motorista lê só o pacote do frete ativo do caminhão dele, abre os
--     arquivos e confirma; a primeira abertura de cada arquivo e a confirmação gravam o horário.
--     Sem o app, a expedição registra a entrega com o canal e o motivo (D16).
-- 39 (D76): regra de liberação no banco (D14). Toda mudança de etapa do veículo que leva o frete
--     para a Descarga (quadro, App Motorista, link do terceiro, troca de status) passa por
--     private.smartflow_release_blockers. A exceção pede a permissão e o motivo, vale uma vez e só
--     para as pendências que existiam quando foi autorizada.
-- 40 (D77): conciliação manual das microetapas que não são documento oficial (confirmação do
--     motorista, exigência de documento), com fonte, data e hora, motivo, anexo e o antes e o
--     depois. Documento oficial só pede nova consulta à integração (D15).

begin;

-- 1. Tabelas ---------------------------------------------------------------------------------

alter table public.freight_smartflow
  add column if not exists release_override jsonb,
  add column if not exists released_at timestamptz,
  add column if not exists release_mode text;

alter table public.freight_smartflow drop constraint if exists freight_smartflow_release_mode_chk;
alter table public.freight_smartflow add constraint freight_smartflow_release_mode_chk
  check (release_mode is null or release_mode in ('regular', 'excecao'));

create table if not exists public.freight_driver_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  version integer not null,
  status text not null default 'enviado',
  items jsonb not null,
  fingerprint text not null,
  channel text not null,
  note text,
  sent_by uuid,
  sent_by_label text,
  sent_at timestamptz not null default now(),
  viewed_at timestamptz,
  views jsonb not null default '{}'::jsonb,
  confirmed_at timestamptz,
  confirmed_source text,
  confirmed_by uuid,
  confirmed_by_label text,
  confirm_channel text,
  confirm_reason text,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint freight_driver_packages_version_uq unique (freight_id, version),
  constraint freight_driver_packages_status_chk check (status in ('enviado', 'substituido')),
  constraint freight_driver_packages_channel_chk check (channel in ('app', 'expedicao')),
  constraint freight_driver_packages_items_chk check (jsonb_typeof(items) = 'array'),
  constraint freight_driver_packages_views_chk check (jsonb_typeof(views) = 'object'),
  constraint freight_driver_packages_note_chk check (note is null or char_length(note) <= 500),
  constraint freight_driver_packages_confirm_chk check (
    (confirmed_source is null or confirmed_source in ('app', 'expedicao', 'conciliacao'))
    and (confirm_channel is null
      or confirm_channel in ('whatsapp', 'email', 'impresso', 'presencial', 'telefone', 'outro'))
    and (confirm_reason is null or char_length(confirm_reason) between 10 and 500)
  )
);

create unique index if not exists freight_driver_packages_current_idx
  on public.freight_driver_packages (freight_id) where status = 'enviado';
create index if not exists freight_driver_packages_tenant_idx
  on public.freight_driver_packages (tenant_id, sent_at desc);

drop trigger if exists freight_driver_packages_updated_at on public.freight_driver_packages;
create trigger freight_driver_packages_updated_at
  before update on public.freight_driver_packages
  for each row execute function public.set_updated_at();

-- Conciliação manual (40): só inclusão, como os eventos.
create table if not exists public.freight_smartflow_reconciliations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  freight_id uuid not null references public.freights(id) on delete restrict,
  step text not null,
  source text not null,
  occurred_at timestamptz not null,
  reason text not null,
  attachment_path text,
  attachment_name text,
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_by_label text,
  created_at timestamptz not null default clock_timestamp(),
  constraint freight_smartflow_reconciliations_step_chk check (
    step in ('motorista_confirmou', 'motorista_pendente', 'exigencia', 'consulta_documento')
  ),
  constraint freight_smartflow_reconciliations_source_chk check (
    source in ('telefone', 'whatsapp', 'email', 'presencial', 'portal_oficial', 'sistema_externo', 'outro')
  ),
  constraint freight_smartflow_reconciliations_reason_chk check (char_length(reason) between 15 and 500)
);

create index if not exists freight_smartflow_reconciliations_freight_idx
  on public.freight_smartflow_reconciliations (freight_id, created_at desc);

drop trigger if exists freight_smartflow_reconciliations_immutable on public.freight_smartflow_reconciliations;
create trigger freight_smartflow_reconciliations_immutable
  before update or delete on public.freight_smartflow_reconciliations
  for each row execute function private.smartflow_block_history_change();
drop trigger if exists freight_smartflow_reconciliations_no_truncate on public.freight_smartflow_reconciliations;
create trigger freight_smartflow_reconciliations_no_truncate
  before truncate on public.freight_smartflow_reconciliations
  for each statement execute function private.smartflow_block_history_change();

alter table public.freight_driver_packages enable row level security;
alter table public.freight_smartflow_reconciliations enable row level security;

revoke all on table public.freight_driver_packages, public.freight_smartflow_reconciliations
  from public, anon, authenticated;
grant select on table public.freight_driver_packages, public.freight_smartflow_reconciliations
  to authenticated;
grant all on table public.freight_driver_packages, public.freight_smartflow_reconciliations
  to service_role;

drop policy if exists freight_driver_packages_select on public.freight_driver_packages;
create policy freight_driver_packages_select on public.freight_driver_packages
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

drop policy if exists freight_smartflow_reconciliations_select on public.freight_smartflow_reconciliations;
create policy freight_smartflow_reconciliations_select on public.freight_smartflow_reconciliations
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

-- 2. Pacote documental (37) --------------------------------------------------------------------

create or replace function private.smartflow_try_uuid(p_value text)
returns uuid
language plpgsql
immutable
set search_path = pg_catalog
as $$
begin
  return nullif(btrim(coalesce(p_value, '')), '')::uuid;
exception when others then
  return null;
end;
$$;

-- Etapas do veículo: o que conta como saída para a Descarga (39).
create or replace function private.smartflow_release_target(p_stage text)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select coalesce(p_stage, '') in ('EM_ROTA_ENTREGA', 'ENTREGUE_AG_FINALIZACAO', 'ENTREGA_FINALIZADA');
$$;

-- Documento fiscal vigente do frete: o mais novo que nenhum outro substituiu.
create or replace function private.smartflow_live_fiscal(p_freight_id uuid, p_doc_type text)
returns public.freight_fiscal_documents
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select d.*
  from public.freight_fiscal_documents d
  where d.freight_id = p_freight_id
    and d.doc_type = p_doc_type
    and not exists (
      select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
    )
  order by d.created_at desc
  limit 1;
$$;

-- Itens do pacote: só documentos vigentes do próprio frete, nesta ordem: DACTE, DAMDFE, CIOT (com o
-- aviso da ANTT e o comprovante da IPEF, U2), NF-e aprovadas e os demais anexos da operação. O
-- comprovante de entrega e o canhoto vêm depois da viagem e não entram.
create or replace function private.smartflow_package_items(p_freight_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  with fiscal as (
    select d.*
    from public.freight_fiscal_documents d
    where d.freight_id = p_freight_id
      and d.doc_type in ('cte', 'ciot', 'mdfe')
      and d.status in ('autorizado', 'gerado', 'contingencia')
      and not exists (
        select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
      )
  ),
  items as (
    select 10 as ord, f.created_at, jsonb_strip_nulls(jsonb_build_object(
      'key', 'cte:' || f.id,
      'kind', 'dacte',
      'docType', 'cte',
      'documentId', f.id,
      'label', 'DACTE' || coalesce(' nº ' || f.number, ''),
      'detail', 'CT-e' || coalesce(' · série ' || f.series, '') || coalesce(' · chave ' || f.access_key, ''),
      'storageBucket', case when f.pdf_storage_path is not null then 'freight-documents' end,
      'storagePath', f.pdf_storage_path,
      'fileName', 'dacte-' || coalesce(f.number, f.reference) || '.pdf',
      'mimeType', 'application/pdf'
    )) as item
    from fiscal f where f.doc_type = 'cte'
    union all
    select 20, f.created_at, jsonb_strip_nulls(jsonb_build_object(
      'key', 'mdfe:' || f.id,
      'kind', 'damdfe',
      'docType', 'mdfe',
      'documentId', f.id,
      'label', 'DAMDFE' || coalesce(' nº ' || f.number, ''),
      'detail', 'MDF-e' || coalesce(' · série ' || f.series, '') || coalesce(' · chave ' || f.access_key, ''),
      'storageBucket', case when f.pdf_storage_path is not null then 'freight-documents' end,
      'storagePath', f.pdf_storage_path,
      'fileName', 'damdfe-' || coalesce(f.number, f.reference) || '.pdf',
      'mimeType', 'application/pdf'
    ))
    from fiscal f where f.doc_type = 'mdfe'
    union all
    select 30, f.created_at, jsonb_strip_nulls(jsonb_build_object(
      'key', 'ciot:' || f.id,
      'kind', 'ciot',
      'docType', 'ciot',
      'documentId', f.id,
      'label', case when f.status = 'contingencia' then 'CIOT em contingência'
        else 'CIOT ' || coalesce(f.ciot_code, '') end,
      'detail', nullif(concat_ws(' · ',
        case when f.ciot_verifier is not null then 'verificador ' || f.ciot_verifier end,
        case when f.protocol is not null then 'protocolo ' || f.protocol end,
        case when f.provider = 'ipef' then coalesce(f.metadata ->> 'instituicao', 'IPEF') end
      ), ''),
      'notice', nullif(trim(coalesce(f.antt_notice, '')), ''),
      'storageBucket', case when f.pdf_storage_path is not null then 'freight-documents' end,
      'storagePath', f.pdf_storage_path,
      'fileName', case when f.pdf_storage_path is not null
        then coalesce(nullif(f.metadata ->> 'arquivo', ''), 'comprovante-ciot.pdf') end,
      'mimeType', case when f.pdf_storage_path is not null then 'application/pdf' end
    ))
    from fiscal f where f.doc_type = 'ciot'
    union all
    select 40, a.created_at, jsonb_strip_nulls(jsonb_build_object(
      'key', 'anexo:' || a.id,
      'kind', 'nfe',
      'documentId', a.id,
      'label', 'NF-e' || coalesce(' nº ' || n.number, ''),
      'detail', coalesce('chave ' || n.access_key, a.file_name),
      'storageBucket', a.storage_bucket,
      'storagePath', a.storage_path,
      'fileName', a.file_name,
      'mimeType', a.mime_type
    ))
    from public.freight_documents a
    left join lateral (
      select d.number, d.access_key
      from public.freight_fiscal_documents d
      where d.source_document_id = a.id and d.doc_type = 'nfe'
      order by d.created_at desc
      limit 1
    ) n on true
    where a.freight_id = p_freight_id
      and a.kind = 'nota_fiscal'
      and lower(coalesce(a.status, '')) in ('aprovado', 'aprovada')
    union all
    select 50, a.created_at, jsonb_strip_nulls(jsonb_build_object(
      'key', 'anexo:' || a.id,
      'kind', 'anexo',
      'documentId', a.id,
      'label', coalesce(nullif(a.file_name, ''), 'Anexo da operação'),
      'detail', 'Anexo da operação',
      'storageBucket', a.storage_bucket,
      'storagePath', a.storage_path,
      'fileName', a.file_name,
      'mimeType', a.mime_type
    ))
    from public.freight_documents a
    where a.freight_id = p_freight_id
      and a.kind not in ('nota_fiscal', 'cte', 'cte_mdfe', 'comprovante_entrega',
        'comprovante_descarga', 'canhoto', 'recibo')
      and lower(coalesce(a.status, '')) not in ('rejeitado', 'rejected', 'reprovado', 'deleted', 'excluido')
      and a.storage_path is not null
  )
  select coalesce(jsonb_agg(item order by ord, created_at), '[]'::jsonb) from items;
$$;

-- Impressão do pacote: muda quando entra, sai ou troca de arquivo algum documento.
create or replace function private.smartflow_package_fingerprint(p_items jsonb)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select md5(coalesce((
    select string_agg((i ->> 'key') || '|' || coalesce(i ->> 'storagePath', ''), ',' order by i ->> 'key')
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) i
  ), ''));
$$;

-- O que falta para montar o pacote (37: CT-e, CIOT e MDF-e obrigatórios concluídos).
create or replace function private.smartflow_package_pendencias(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_summary jsonb := private.smartflow_compute_doc_state(p_freight_id) -> 'summary';
  v_out jsonb := '[]'::jsonb;
  v_doc public.freight_fiscal_documents;
begin
  if v_summary ->> 'nfe' not in ('aprovada', 'dispensada') then
    v_out := v_out || jsonb_build_object('code', 'NFE', 'stream', 'nfe',
      'message', 'A NF-e da carga ainda não foi aprovada.');
  end if;
  if v_summary ->> 'cte' not in ('autorizado', 'dispensado') then
    v_out := v_out || jsonb_build_object('code', 'CTE', 'stream', 'cte',
      'message', 'O CT-e ainda não foi autorizado.');
  end if;
  if v_summary ->> 'ciot' not in ('gerado', 'contingencia', 'dispensado') then
    v_out := v_out || jsonb_build_object('code', 'CIOT', 'stream', 'ciot',
      'message', 'O CIOT ainda não foi gerado nem registrado.');
  end if;
  if v_summary ->> 'mdfe' not in ('autorizado', 'dispensado') then
    v_out := v_out || jsonb_build_object('code', 'MDFE', 'stream', 'mdfe',
      'message', 'O MDF-e ainda não foi autorizado.');
  end if;
  if v_summary ->> 'cte' = 'autorizado' then
    v_doc := private.smartflow_live_fiscal(p_freight_id, 'cte');
    if v_doc.pdf_storage_path is null then
      v_out := v_out || jsonb_build_object('code', 'DACTE', 'stream', 'cte',
        'message', 'O DACTE ainda não foi guardado. O FrotaK busca o arquivo na Focus NF.');
    end if;
  end if;
  if v_summary ->> 'mdfe' = 'autorizado' then
    v_doc := private.smartflow_live_fiscal(p_freight_id, 'mdfe');
    if v_doc.pdf_storage_path is null then
      v_out := v_out || jsonb_build_object('code', 'DAMDFE', 'stream', 'mdfe',
        'message', 'O DAMDFE ainda não foi guardado. O FrotaK busca o arquivo na Focus NF.');
    end if;
  end if;
  return v_out;
end;
$$;

-- Motorista do frete: o do frete, senão o do caminhão que o leva.
create or replace function private.smartflow_freight_driver(p_freight_id uuid)
returns public.drivers
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select d.*
  from public.freights f
  left join public.vehicles v on v.current_freight_id = f.id
  join public.drivers d on d.id = coalesce(f.driver_id, v.driver_id)
  where f.id = p_freight_id
  limit 1;
$$;

create or replace function private.smartflow_actor_label()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select coalesce(
    (select d.name from public.drivers d where d.auth_user_id = auth.uid() limit 1),
    (select coalesce(nullif(trim(p.full_name), ''), p.email) from public.profiles p where p.id = auth.uid()),
    'FrotaK'
  );
$$;

create or replace function public.smartflow_send_driver_package(p_freight_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_vehicle public.vehicles;
  v_driver public.drivers;
  v_previous public.freight_driver_packages;
  v_items jsonb;
  v_pendencias jsonb;
  v_fingerprint text;
  v_version integer;
  v_channel text;
  v_id uuid;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.issue');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_FREIGHT_NOT_ACTIVE' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'SMARTFLOW_PACKAGE_NOTE_TOO_LONG' using errcode = '22023';
  end if;
  perform private.smartflow_ensure_freight(p_freight_id);
  perform 1 from public.freight_smartflow s where s.freight_id = p_freight_id for update;

  v_pendencias := private.smartflow_package_pendencias(p_freight_id);
  if jsonb_array_length(v_pendencias) > 0 then
    raise exception 'SMARTFLOW_PACKAGE_NOT_READY' using errcode = '22023', detail = v_pendencias::text;
  end if;
  v_items := private.smartflow_package_items(p_freight_id);
  v_fingerprint := private.smartflow_package_fingerprint(v_items);

  select * into v_previous
  from public.freight_driver_packages p
  where p.freight_id = p_freight_id and p.status = 'enviado'
  for update;
  if found and v_previous.fingerprint = v_fingerprint then
    raise exception 'SMARTFLOW_PACKAGE_UNCHANGED' using errcode = '22023';
  end if;

  v_driver := private.smartflow_freight_driver(p_freight_id);
  v_channel := case
    when private.tenant_has_module(v_freight.tenant_id, 'driver_app')
      and v_driver.id is not null and v_driver.auth_user_id is not null and v_driver.active
    then 'app'
    else 'expedicao'
  end;

  if v_previous.id is not null then
    update public.freight_driver_packages
    set status = 'substituido', superseded_at = now()
    where id = v_previous.id;
    perform private.smartflow_log_event(
      v_freight.tenant_id, p_freight_id, null, null, 'pacote.substituido',
      'enviado', 'substituido', null,
      jsonb_build_object('versao', v_previous.version)
    );
  end if;

  select coalesce(max(p.version), 0) + 1 into v_version
  from public.freight_driver_packages p where p.freight_id = p_freight_id;

  insert into public.freight_driver_packages (
    tenant_id, freight_id, version, status, items, fingerprint, channel, note, sent_by, sent_by_label
  ) values (
    v_freight.tenant_id, p_freight_id, v_version, 'enviado', v_items, v_fingerprint, v_channel,
    v_note, auth.uid(), private.smartflow_actor_label()
  )
  returning id into v_id;

  -- Pacote novo pede confirmação nova (38).
  update public.freight_smartflow
  set driver_package_sent_at = now(), driver_confirmed_at = null
  where freight_id = p_freight_id;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, null, 'pacote.enviado',
    null, 'enviado', v_note,
    jsonb_build_object(
      'versao', v_version,
      'canal', v_channel,
      'itens', jsonb_array_length(v_items),
      'documentos', (select coalesce(jsonb_agg(i ->> 'label'), '[]'::jsonb) from jsonb_array_elements(v_items) i)
    )
  );

  -- Documentos prontos e entregues: o caminhão passa a esperar a confirmação do motorista (D4).
  select * into v_vehicle from public.vehicles v where v.current_freight_id = p_freight_id limit 1;
  if v_vehicle.id is not null and v_vehicle.freight_stage = 'NOTA_APROVADA_AG_CTE' then
    perform public.set_vehicle_status(
      v_vehicle.id, 'aguardando-confirmacao', 'Sistema',
      format('Pacote documental enviado ao motorista (versão %s).', v_version),
      'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA'
    );
  end if;

  perform private.smartflow_refresh_doc_state(p_freight_id);

  return jsonb_build_object(
    'packageId', v_id,
    'version', v_version,
    'channel', v_channel,
    'items', jsonb_array_length(v_items)
  );
end;
$$;

-- Sem o app (ou fora dele), a expedição registra que entregou e que o motorista recebeu (D16).
create or replace function public.smartflow_register_package_delivery(
  p_freight_id uuid,
  p_channel text,
  p_reason text,
  p_occurred_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_package public.freight_driver_packages;
  v_reason text := trim(coalesce(p_reason, ''));
  v_when timestamptz := coalesce(p_occurred_at, now());
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.issue');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_FREIGHT_NOT_ACTIVE' using errcode = '22023';
  end if;
  if p_channel is null
    or p_channel not in ('whatsapp', 'email', 'impresso', 'presencial', 'telefone', 'outro') then
    raise exception 'SMARTFLOW_PACKAGE_CHANNEL_INVALID' using errcode = '22023';
  end if;
  if char_length(v_reason) not between 10 and 500 then
    raise exception 'SMARTFLOW_PACKAGE_REASON_REQUIRED' using errcode = '22023';
  end if;

  select * into v_package
  from public.freight_driver_packages p
  where p.freight_id = p_freight_id and p.status = 'enviado'
  for update;
  if not found then
    raise exception 'SMARTFLOW_PACKAGE_NOT_SENT' using errcode = '22023';
  end if;
  if v_package.confirmed_at is not null then
    raise exception 'SMARTFLOW_PACKAGE_ALREADY_CONFIRMED' using errcode = '22023';
  end if;
  if v_when < v_package.sent_at - interval '1 minute' or v_when > now() + interval '5 minutes' then
    raise exception 'SMARTFLOW_PACKAGE_DATE_INVALID' using errcode = '22023';
  end if;

  update public.freight_driver_packages
  set confirmed_at = v_when,
      confirmed_source = 'expedicao',
      confirmed_by = auth.uid(),
      confirmed_by_label = private.smartflow_actor_label(),
      confirm_channel = p_channel,
      confirm_reason = v_reason
  where id = v_package.id;

  update public.freight_smartflow
  set driver_confirmed_at = v_when
  where freight_id = p_freight_id;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, null, 'pacote.entregue',
    'enviado', 'confirmado', v_reason,
    jsonb_build_object('versao', v_package.version, 'canal', p_channel, 'informado_em', v_when)
  );
  perform private.smartflow_refresh_doc_state(p_freight_id);

  return jsonb_build_object('packageId', v_package.id, 'version', v_package.version, 'confirmedAt', v_when);
end;
$$;

-- 3. App Motorista (38) ------------------------------------------------------------------------

-- Frete ativo do motorista logado: o mesmo caminhão que get_driver_app_context escolhe.
create or replace function private.smartflow_driver_active_freight(p_driver public.drivers)
returns public.freights
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select f.*
  from (
    select v.*
    from public.vehicles v
    where v.tenant_id = p_driver.tenant_id
      and (v.driver_id = p_driver.id or v.id = p_driver.vehicle_id)
    order by (v.current_freight_id is not null) desc, v.updated_at desc
    limit 1
  ) v
  join public.freights f on f.id = v.current_freight_id
  where f.lifecycle_status = 'active'
    and coalesce(f.driver_id, v.driver_id) = p_driver.id;
$$;

create or replace function public.get_driver_smartflow_package()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_driver public.drivers := private.current_driver();
  v_freight public.freights;
  v_package public.freight_driver_packages;
  v_required boolean;
begin
  if not private.smartflow_enabled(v_driver.tenant_id) then
    return jsonb_build_object('enabled', false);
  end if;
  v_freight := private.smartflow_driver_active_freight(v_driver);
  if v_freight.id is null then
    return jsonb_build_object('enabled', true, 'freightId', null, 'package', null);
  end if;
  select coalesce((s.doc_requirements ->> 'motorista')::boolean, true) into v_required
  from public.freight_smartflow s where s.freight_id = v_freight.id;

  select * into v_package
  from public.freight_driver_packages p
  where p.freight_id = v_freight.id and p.status = 'enviado';

  return jsonb_build_object(
    'enabled', true,
    'freightId', v_freight.id,
    'confirmationRequired', coalesce(v_required, true),
    'package', case when v_package.id is null then null else jsonb_build_object(
      'id', v_package.id,
      'version', v_package.version,
      'sentAt', v_package.sent_at,
      'note', v_package.note,
      'viewedAt', v_package.viewed_at,
      'views', v_package.views,
      'confirmedAt', v_package.confirmed_at,
      'confirmedSource', v_package.confirmed_source,
      'items', v_package.items,
      -- Os documentos mudaram depois do envio: o app espera a versão nova (D75).
      'outdated', v_package.fingerprint
        <> private.smartflow_package_fingerprint(private.smartflow_package_items(v_freight.id))
    ) end
  );
end;
$$;

-- O motorista só mexe no pacote vigente do frete ativo dele.
create or replace function private.smartflow_driver_package_for_update(p_package_id uuid)
returns public.freight_driver_packages
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_driver public.drivers := private.current_driver();
  v_freight public.freights;
  v_package public.freight_driver_packages;
begin
  perform private.assert_smartflow_enabled(v_driver.tenant_id);
  v_freight := private.smartflow_driver_active_freight(v_driver);
  select * into v_package
  from public.freight_driver_packages p
  where p.id = p_package_id
  for update;
  if not found or v_freight.id is null or v_package.freight_id <> v_freight.id then
    raise exception 'SMARTFLOW_PACKAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_package.status <> 'enviado' then
    raise exception 'SMARTFLOW_PACKAGE_SUPERSEDED' using errcode = '22023';
  end if;
  return v_package;
end;
$$;

create or replace function public.driver_smartflow_package_viewed(p_package_id uuid, p_item_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_package public.freight_driver_packages := private.smartflow_driver_package_for_update(p_package_id);
  v_item jsonb;
  v_first boolean;
begin
  select i into v_item
  from jsonb_array_elements(v_package.items) i
  where i ->> 'key' = p_item_key;
  if v_item is null then
    raise exception 'SMARTFLOW_PACKAGE_ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_first := v_package.viewed_at is null;
  if not (v_package.views ? p_item_key) then
    update public.freight_driver_packages
    set views = views || jsonb_build_object(p_item_key, now()),
        viewed_at = coalesce(viewed_at, now())
    where id = v_package.id;
  end if;
  if v_first then
    perform private.smartflow_log_event(
      v_package.tenant_id, v_package.freight_id, null, null, 'pacote.visualizado',
      null, null, null,
      jsonb_build_object('versao', v_package.version, 'documento', v_item ->> 'label'),
      'pacote.visualizado:' || v_package.id
    );
  end if;
  return jsonb_build_object('packageId', v_package.id, 'itemKey', p_item_key, 'first', v_first);
end;
$$;

create or replace function public.driver_smartflow_package_confirm(p_package_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_package public.freight_driver_packages := private.smartflow_driver_package_for_update(p_package_id);
begin
  if v_package.confirmed_at is not null then
    return jsonb_build_object('packageId', v_package.id, 'confirmedAt', v_package.confirmed_at, 'already', true);
  end if;
  -- Não se confirma um pacote que já não bate com os documentos do frete (D75): a expedição
  -- reenvia e o motorista confirma a versão nova.
  if v_package.fingerprint
    <> private.smartflow_package_fingerprint(private.smartflow_package_items(v_package.freight_id))
  then
    raise exception 'SMARTFLOW_PACKAGE_OUTDATED' using errcode = '22023';
  end if;
  update public.freight_driver_packages
  set confirmed_at = now(),
      confirmed_source = 'app',
      confirmed_by = auth.uid(),
      confirmed_by_label = private.smartflow_actor_label(),
      viewed_at = coalesce(viewed_at, now())
  where id = v_package.id;
  update public.freight_smartflow
  set driver_confirmed_at = now()
  where freight_id = v_package.freight_id;
  perform private.smartflow_log_event(
    v_package.tenant_id, v_package.freight_id, null, null, 'motorista.confirmou',
    'enviado', 'confirmado', null,
    jsonb_build_object('versao', v_package.version, 'canal', 'app')
  );
  perform private.smartflow_refresh_doc_state(v_package.freight_id);
  return jsonb_build_object('packageId', v_package.id, 'confirmedAt', now(), 'already', false);
end;
$$;

-- 4. Regra de liberação (39) -------------------------------------------------------------------

-- Pendências que seguram a saída para a Descarga, com o motivo exato para o operador e o motorista.
create or replace function private.smartflow_release_blockers(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_summary jsonb := private.smartflow_compute_doc_state(p_freight_id) -> 'summary';
  v_out jsonb := '[]'::jsonb;
  v_doc public.freight_fiscal_documents;
  v_nfe_reason text;
  v_package public.freight_driver_packages;
  v_error text;
begin
  case v_summary ->> 'nfe'
    when 'pendente' then
      v_out := v_out || jsonb_build_object('code', 'NFE_PENDENTE', 'stream', 'nfe',
        'message', 'Falta a NF-e da carga.');
    when 'recebida', 'em_conferencia' then
      v_out := v_out || jsonb_build_object('code', 'NFE_EM_CONFERENCIA', 'stream', 'nfe',
        'message', 'A NF-e ainda está em conferência.');
    when 'reprovada' then
      select d.review_reason into v_nfe_reason
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and d.doc_type = 'nfe' and d.status = 'reprovada'
      order by d.reviewed_at desc nulls last, d.created_at desc limit 1;
      v_out := v_out || jsonb_build_object('code', 'NFE_REPROVADA', 'stream', 'nfe',
        'message', 'A NF-e foi reprovada na conferência' || coalesce(': ' || v_nfe_reason, '') || '.');
    else null;
  end case;

  v_doc := private.smartflow_live_fiscal(p_freight_id, 'cte');
  v_error := nullif(concat_ws(': ', v_doc.last_error_code, v_doc.last_error_message), '');
  case v_summary ->> 'cte'
    when 'rejeitado' then
      v_out := v_out || jsonb_build_object('code', 'CTE_REJEITADO', 'stream', 'cte',
        'message', 'CT-e rejeitado pela SEFAZ' || coalesce(' (' || v_error || ')', '') || '.');
    when 'pendente' then
      v_out := v_out || jsonb_build_object('code', 'CTE_PENDENTE', 'stream', 'cte',
        'message', 'Falta emitir o CT-e.');
    when 'processando' then
      v_out := v_out || jsonb_build_object('code', 'CTE_PROCESSANDO', 'stream', 'cte',
        'message', 'O CT-e ainda está em processamento na SEFAZ.');
    else null;
  end case;

  v_doc := private.smartflow_live_fiscal(p_freight_id, 'ciot');
  v_error := nullif(concat_ws(': ', v_doc.last_error_code, v_doc.last_error_message), '');
  case v_summary ->> 'ciot'
    when 'rejeitado' then
      v_out := v_out || jsonb_build_object('code', 'CIOT_REJEITADO', 'stream', 'ciot',
        'message', 'CIOT recusado pela ANTT' || coalesce(' (' || v_error || ')', '') || '.');
    when 'pendente' then
      v_out := v_out || jsonb_build_object('code', 'CIOT_PENDENTE', 'stream', 'ciot',
        'message', 'Falta gerar ou registrar o CIOT.');
    when 'processando' then
      v_out := v_out || jsonb_build_object('code', 'CIOT_PROCESSANDO', 'stream', 'ciot',
        'message', 'O CIOT ainda aguarda a resposta da ANTT.');
    else null;
  end case;

  v_doc := private.smartflow_live_fiscal(p_freight_id, 'mdfe');
  v_error := nullif(concat_ws(': ', v_doc.last_error_code, v_doc.last_error_message), '');
  case v_summary ->> 'mdfe'
    when 'rejeitado' then
      v_out := v_out || jsonb_build_object('code', 'MDFE_REJEITADO', 'stream', 'mdfe',
        'message', 'MDF-e rejeitado pela SEFAZ' || coalesce(' (' || v_error || ')', '') || '.');
    when 'pendente' then
      v_out := v_out || jsonb_build_object('code', 'MDFE_PENDENTE', 'stream', 'mdfe',
        'message', case when v_doc.status = 'cancelado'
          then 'O MDF-e foi cancelado. Falta emitir um novo.'
          else 'Falta emitir o MDF-e.' end);
    when 'processando' then
      v_out := v_out || jsonb_build_object('code', 'MDFE_PROCESSANDO', 'stream', 'mdfe',
        'message', 'O MDF-e ainda está em processamento na SEFAZ.');
    when 'encerrado' then
      v_out := v_out || jsonb_build_object('code', 'MDFE_ENCERRADO', 'stream', 'mdfe',
        'message', 'O MDF-e já foi encerrado. A viagem precisa de um MDF-e aberto.');
    else null;
  end case;

  select * into v_package
  from public.freight_driver_packages p
  where p.freight_id = p_freight_id and p.status = 'enviado';
  if v_package.id is not null
    and v_package.fingerprint <> private.smartflow_package_fingerprint(private.smartflow_package_items(p_freight_id))
  then
    v_out := v_out || jsonb_build_object('code', 'PACOTE_DESATUALIZADO', 'stream', 'motorista',
      'message', format('Os documentos mudaram depois do envio do pacote (versão %s). Envie o pacote de novo.',
        v_package.version));
  elsif v_summary ->> 'motorista' not in ('confirmado', 'dispensado') then
    if v_package.id is null then
      v_out := v_out || jsonb_build_object('code', 'PACOTE_NAO_ENVIADO', 'stream', 'motorista',
        'message', 'O pacote documental ainda não foi enviado ao motorista.');
    else
      v_out := v_out || jsonb_build_object('code', 'MOTORISTA_NAO_CONFIRMOU', 'stream', 'motorista',
        'message', format('O motorista ainda não confirmou o recebimento do pacote (versão %s).',
          v_package.version));
    end if;
  end if;

  return v_out;
end;
$$;

-- Avisos que não seguram a saída.
create or replace function private.smartflow_release_warnings(p_freight_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select case
    when private.smartflow_compute_doc_state(p_freight_id) -> 'summary' ->> 'ciot' = 'contingencia'
    then jsonb_build_array(jsonb_build_object('code', 'CIOT_CONTINGENCIA', 'stream', 'ciot',
      'message', 'CIOT em contingência: o FrotaK transmite à ANTT quando ela voltar.'))
    else '[]'::jsonb
  end;
$$;

-- Exceção vigente (39): autorizada, não usada e dentro do prazo.
create or replace function private.smartflow_release_override_valid(p_override jsonb)
returns boolean
language sql
stable
set search_path = pg_catalog
as $$
  select p_override is not null
    and (p_override ->> 'expiresAt')::timestamptz > now();
$$;

-- Gatilho da liberação (D14): toda troca de etapa do veículo que leva o frete para a Descarga.
create or replace function private.smartflow_release_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight_id uuid := new.current_freight_id;
  v_state public.freight_smartflow;
  v_blockers jsonb;
  v_override jsonb;
  v_uncovered integer;
  v_text text;
begin
  if new.freight_stage is not distinct from old.freight_stage
    or v_freight_id is null
    or v_freight_id is distinct from old.current_freight_id
  then
    return new;
  end if;
  if not private.smartflow_enabled(new.tenant_id) then
    return new;
  end if;

  -- Correção para trás (da Descarga de volta a uma etapa da viagem): a liberação deixa de valer.
  -- Disponível é o fim do frete, não correção: a liberação fica no histórico do frete.
  if private.smartflow_release_target(old.freight_stage) then
    if not private.smartflow_release_target(new.freight_stage)
      and coalesce(new.freight_stage, 'DISPONIVEL') <> 'DISPONIVEL'
    then
      update public.freight_smartflow
      set released_at = null, release_mode = null
      where freight_id = v_freight_id and released_at is not null;
    end if;
    return new;
  end if;
  if not private.smartflow_release_target(new.freight_stage) then
    return new;
  end if;

  perform private.smartflow_ensure_freight(v_freight_id);
  select * into v_state from public.freight_smartflow s where s.freight_id = v_freight_id for update;
  if not found then
    return new;
  end if;

  v_blockers := private.smartflow_release_blockers(v_freight_id);
  if jsonb_array_length(v_blockers) = 0 then
    update public.freight_smartflow
    set released_at = now(), release_mode = 'regular', release_override = null
    where freight_id = v_freight_id;
    perform private.smartflow_log_event(
      new.tenant_id, v_freight_id, null, null, 'liberacao.liberada',
      null, 'liberada', null,
      jsonb_build_object('etapa', new.freight_stage, 'origem', new.last_transition_source)
    );
    return new;
  end if;

  v_override := v_state.release_override;
  if private.smartflow_release_override_valid(v_override) then
    select count(*) into v_uncovered
    from jsonb_array_elements(v_blockers) b
    where not coalesce(v_override -> 'codes', '[]'::jsonb) ? (b ->> 'code');
    if v_uncovered = 0 then
      update public.freight_smartflow
      set released_at = now(), release_mode = 'excecao', release_override = null
      where freight_id = v_freight_id;
      perform private.smartflow_log_event(
        new.tenant_id, v_freight_id, null, null, 'liberacao.liberada_excecao',
        null, 'liberada', v_override ->> 'reason',
        jsonb_build_object(
          'etapa', new.freight_stage,
          'origem', new.last_transition_source,
          'pendencias', v_blockers,
          'autorizada_por', v_override ->> 'byLabel',
          'autorizada_em', v_override ->> 'at'
        )
      );
      return new;
    end if;
  end if;

  select string_agg(b ->> 'message', ' ' order by n) into v_text
  from jsonb_array_elements(v_blockers) with ordinality as x(b, n);
  raise exception 'SMARTFLOW_RELEASE_BLOCKED: %', v_text
    using errcode = 'P0001', detail = v_blockers::text,
      hint = 'Resolva as pendências do frete ou peça a liberação com exceção.';
end;
$$;

-- Depois de vehicles_smartflow_hold_note (ordem alfabética dos gatilhos BEFORE): a NF-e pode
-- segurar o frete na conferência antes desta regra olhar a etapa final.
drop trigger if exists vehicles_smartflow_release on public.vehicles;
create trigger vehicles_smartflow_release
  before update of freight_stage on public.vehicles
  for each row execute function private.smartflow_release_guard();

create or replace function public.smartflow_release_override(p_freight_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_reason text := trim(coalesce(p_reason, ''));
  v_blockers jsonb;
  v_override jsonb;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.release.override');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_FREIGHT_NOT_ACTIVE' using errcode = '22023';
  end if;
  if char_length(v_reason) not between 15 and 500 then
    raise exception 'SMARTFLOW_RELEASE_REASON_REQUIRED' using errcode = '22023';
  end if;
  perform private.smartflow_ensure_freight(p_freight_id);
  perform 1 from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  v_blockers := private.smartflow_release_blockers(p_freight_id);
  if jsonb_array_length(v_blockers) = 0 then
    raise exception 'SMARTFLOW_RELEASE_NOT_BLOCKED' using errcode = '22023';
  end if;

  v_override := jsonb_build_object(
    'at', now(),
    'by', auth.uid(),
    'byLabel', private.smartflow_actor_label(),
    'reason', v_reason,
    'codes', (select jsonb_agg(b ->> 'code') from jsonb_array_elements(v_blockers) b),
    'blockers', v_blockers,
    'expiresAt', now() + interval '4 hours'
  );
  update public.freight_smartflow set release_override = v_override where freight_id = p_freight_id;
  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, null, 'liberacao.excecao_autorizada',
    null, 'excecao', v_reason,
    jsonb_build_object('pendencias', v_blockers, 'expira_em', v_override ->> 'expiresAt')
  );
  return v_override;
end;
$$;

-- 5. Conciliação manual (40) -------------------------------------------------------------------

create or replace function public.smartflow_reconcile(p_freight_id uuid, p_step text, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_package public.freight_driver_packages;
  v_doc public.freight_fiscal_documents;
  v_input jsonb := coalesce(p_input, '{}'::jsonb);
  v_source text := v_input ->> 'source';
  v_reason text := trim(coalesce(v_input ->> 'reason', ''));
  v_when timestamptz := private.smartflow_try_timestamptz(v_input ->> 'occurredAt');
  v_path text := nullif(trim(coalesce(v_input ->> 'attachmentPath', '')), '');
  v_name text := nullif(trim(coalesce(v_input ->> 'attachmentName', '')), '');
  v_stream text := v_input ->> 'stream';
  v_required boolean;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_id uuid;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.reconcile');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_FREIGHT_NOT_ACTIVE' using errcode = '22023';
  end if;
  -- Conciliação não fabrica documento oficial (D15): CT-e, CIOT e MDF-e só pelas integrações.
  if coalesce(p_step, '') ~ '^(nfe|cte|ciot|mdfe|documento)_' then
    raise exception 'SMARTFLOW_RECONCILE_OFFICIAL' using errcode = '42501';
  end if;
  if p_step is null
    or p_step not in ('motorista_confirmou', 'motorista_pendente', 'exigencia', 'consulta_documento') then
    raise exception 'SMARTFLOW_RECONCILE_STEP_INVALID' using errcode = '22023';
  end if;
  if v_source is null
    or v_source not in ('telefone', 'whatsapp', 'email', 'presencial', 'portal_oficial', 'sistema_externo', 'outro') then
    raise exception 'SMARTFLOW_RECONCILE_SOURCE_INVALID' using errcode = '22023';
  end if;
  if v_when is null or v_when > now() + interval '5 minutes' or v_when < v_freight.created_at - interval '1 day' then
    raise exception 'SMARTFLOW_RECONCILE_DATE_INVALID' using errcode = '22023';
  end if;
  if char_length(v_reason) not between 15 and 500 then
    raise exception 'SMARTFLOW_RECONCILE_REASON_REQUIRED' using errcode = '22023';
  end if;
  if v_path is not null then
    if v_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/smartflow/conciliacao/[A-Za-z0-9._-]{1,200}$'
      or split_part(v_path, '/', 1) <> v_freight.tenant_id::text
      or split_part(v_path, '/', 2) <> p_freight_id::text
      or v_name is null or char_length(v_name) > 255
    then
      raise exception 'SMARTFLOW_RECONCILE_FILE_INVALID' using errcode = '22023';
    end if;
    perform 1 from storage.objects o where o.bucket_id = 'freight-documents' and o.name = v_path;
    if not found then
      raise exception 'SMARTFLOW_RECONCILE_FILE_MISSING' using errcode = 'P0002';
    end if;
  end if;

  perform private.smartflow_ensure_freight(p_freight_id);
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id for update;
  select * into v_package
  from public.freight_driver_packages p
  where p.freight_id = p_freight_id and p.status = 'enviado'
  for update;

  if p_step = 'motorista_confirmou' then
    if v_state.driver_confirmed_at is not null then
      raise exception 'SMARTFLOW_RECONCILE_UNCHANGED' using errcode = '22023';
    end if;
    v_before := jsonb_build_object('motorista', 'não confirmou', 'confirmadoEm', null);
    update public.freight_smartflow set driver_confirmed_at = v_when where freight_id = p_freight_id;
    if v_package.id is not null and v_package.confirmed_at is null then
      update public.freight_driver_packages
      set confirmed_at = v_when, confirmed_source = 'conciliacao', confirmed_by = auth.uid(),
          confirmed_by_label = private.smartflow_actor_label(),
          confirm_reason = left(v_reason, 500)
      where id = v_package.id;
    end if;
    v_after := jsonb_build_object('motorista', 'confirmou', 'confirmadoEm', v_when);
  elsif p_step = 'motorista_pendente' then
    if v_state.driver_confirmed_at is null then
      raise exception 'SMARTFLOW_RECONCILE_UNCHANGED' using errcode = '22023';
    end if;
    v_before := jsonb_build_object('motorista', 'confirmou', 'confirmadoEm', v_state.driver_confirmed_at);
    update public.freight_smartflow set driver_confirmed_at = null where freight_id = p_freight_id;
    if v_package.id is not null and v_package.confirmed_at is not null then
      update public.freight_driver_packages
      set confirmed_at = null, confirmed_source = null, confirmed_by = null, confirmed_by_label = null,
          confirm_channel = null, confirm_reason = null
      where id = v_package.id;
    end if;
    v_after := jsonb_build_object('motorista', 'não confirmou', 'confirmadoEm', null);
  elsif p_step = 'exigencia' then
    if v_stream is null or v_stream not in ('nfe', 'cte', 'ciot', 'mdfe', 'motorista') then
      raise exception 'SMARTFLOW_RECONCILE_STREAM_INVALID' using errcode = '22023';
    end if;
    if jsonb_typeof(v_input -> 'required') <> 'boolean' then
      raise exception 'SMARTFLOW_RECONCILE_STREAM_INVALID' using errcode = '22023';
    end if;
    v_required := (v_input ->> 'required')::boolean;
    if coalesce((v_state.doc_requirements ->> v_stream)::boolean, true) = v_required then
      raise exception 'SMARTFLOW_RECONCILE_UNCHANGED' using errcode = '22023';
    end if;
    if not v_required and v_stream in ('cte', 'ciot', 'mdfe') then
      if v_path is null then
        raise exception 'SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED' using errcode = '22023';
      end if;
      if exists (
        select 1 from public.freight_fiscal_documents d
        where d.freight_id = p_freight_id and d.doc_type = v_stream and d.status = 'processando'
      ) then
        raise exception 'SMARTFLOW_RECONCILE_DOCUMENT_IN_FLIGHT' using errcode = '22023';
      end if;
    end if;
    v_before := jsonb_build_object(v_stream, case when coalesce((v_state.doc_requirements ->> v_stream)::boolean, true)
      then 'exigido' else 'dispensado' end);
    update public.freight_smartflow
    set doc_requirements = doc_requirements || jsonb_build_object(v_stream, v_required)
    where freight_id = p_freight_id;
    v_after := jsonb_build_object(v_stream, case when v_required then 'exigido' else 'dispensado' end);
  else
    -- consulta_documento: a realidade diverge de um documento oficial. Só a integração muda o
    -- estado: o FrotaK pede uma consulta agora e registra a divergência.
    select * into v_doc
    from public.freight_fiscal_documents d
    where d.id = private.smartflow_try_uuid(v_input ->> 'documentId') and d.freight_id = p_freight_id;
    if not found or v_doc.provider not in ('focus_nfe', 'antt') or v_doc.doc_type not in ('cte', 'ciot', 'mdfe') then
      raise exception 'SMARTFLOW_RECONCILE_DOCUMENT_INVALID' using errcode = '22023';
    end if;
    v_before := jsonb_build_object('documento', v_doc.doc_type, 'situacao', v_doc.status);
    update public.freight_fiscal_documents set sync_due_at = now() where id = v_doc.id;
    v_after := jsonb_build_object('documento', v_doc.doc_type, 'situacao', v_doc.status,
      'consulta', 'pedida à integração');
  end if;

  insert into public.freight_smartflow_reconciliations (
    tenant_id, freight_id, step, source, occurred_at, reason, attachment_path, attachment_name,
    before_state, after_state, created_by, created_by_label
  ) values (
    v_freight.tenant_id, p_freight_id, p_step, v_source, v_when, v_reason, v_path, v_name,
    v_before, v_after, auth.uid(), private.smartflow_actor_label()
  )
  returning id into v_id;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, case when p_step = 'consulta_documento' then v_doc.id end,
    case when p_step = 'consulta_documento' then v_doc.doc_type end,
    'conciliacao.registrada', null, null, v_reason,
    jsonb_build_object(
      'microetapa', p_step,
      'fonte', v_source,
      'ocorrido_em', v_when,
      'antes', v_before,
      'depois', v_after,
      'anexo', v_name,
      'conciliacao_id', v_id
    )
  );
  perform private.smartflow_refresh_doc_state(p_freight_id);

  return jsonb_build_object('id', v_id, 'step', p_step, 'before', v_before, 'after', v_after);
end;
$$;

-- 6. Leitura para a tela -----------------------------------------------------------------------

create or replace function public.get_smartflow_trip(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_state public.freight_smartflow;
  v_driver public.drivers;
  v_items jsonb;
  v_current public.freight_driver_packages;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.read');
  select * into v_state from public.freight_smartflow s where s.freight_id = p_freight_id;
  v_driver := private.smartflow_freight_driver(p_freight_id);
  v_items := private.smartflow_package_items(p_freight_id);
  select * into v_current
  from public.freight_driver_packages p
  where p.freight_id = p_freight_id and p.status = 'enviado';

  return jsonb_build_object(
    'freightId', p_freight_id,
    'active', v_freight.lifecycle_status = 'active',
    'preview', jsonb_build_object(
      'items', v_items,
      'fingerprint', private.smartflow_package_fingerprint(v_items),
      'pendencias', private.smartflow_package_pendencias(p_freight_id)
    ),
    'packages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'version', p.version, 'status', p.status, 'items', p.items,
        'fingerprint', p.fingerprint, 'channel', p.channel, 'note', p.note,
        'sentAt', p.sent_at, 'sentByLabel', p.sent_by_label, 'viewedAt', p.viewed_at,
        'views', p.views, 'confirmedAt', p.confirmed_at, 'confirmedSource', p.confirmed_source,
        'confirmedByLabel', p.confirmed_by_label, 'confirmChannel', p.confirm_channel,
        'confirmReason', p.confirm_reason, 'supersededAt', p.superseded_at
      ) order by p.version desc)
      from public.freight_driver_packages p where p.freight_id = p_freight_id
    ), '[]'::jsonb),
    'outdated', v_current.id is not null
      and v_current.fingerprint <> private.smartflow_package_fingerprint(v_items),
    'driver', case when v_driver.id is null then null else jsonb_build_object(
      'name', v_driver.name,
      'app', private.tenant_has_module(v_freight.tenant_id, 'driver_app')
        and v_driver.auth_user_id is not null and v_driver.active
    ) end,
    'driverConfirmedAt', v_state.driver_confirmed_at,
    'confirmationRequired', coalesce((v_state.doc_requirements ->> 'motorista')::boolean, true),
    'requirements', coalesce(v_state.doc_requirements, '{}'::jsonb),
    'release', jsonb_build_object(
      'blockers', private.smartflow_release_blockers(p_freight_id),
      'warnings', private.smartflow_release_warnings(p_freight_id),
      'releasedAt', v_state.released_at,
      'mode', v_state.release_mode,
      'override', case when private.smartflow_release_override_valid(v_state.release_override)
        then v_state.release_override - 'by' end
    ),
    'reconciliations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'step', r.step, 'source', r.source, 'occurredAt', r.occurred_at,
        'reason', r.reason, 'attachmentPath', r.attachment_path, 'attachmentName', r.attachment_name,
        'before', r.before_state, 'after', r.after_state, 'createdByLabel', r.created_by_label,
        'createdAt', r.created_at
      ) order by r.created_at desc)
      from public.freight_smartflow_reconciliations r where r.freight_id = p_freight_id
    ), '[]'::jsonb),
    -- Documentos oficiais vigentes que a conciliação pode pedir para consultar de novo (D15).
    'officialDocuments', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', d.id, 'docType', d.doc_type, 'status', d.status, 'number', d.number,
        'ciotCode', d.ciot_code, 'reference', d.reference
      )) order by d.doc_type, d.created_at desc)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id
        and d.doc_type in ('cte', 'ciot', 'mdfe')
        and d.provider in ('focus_nfe', 'antt')
        and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
    ), '[]'::jsonb),
    'can', jsonb_build_object(
      'send', private.smartflow_can(v_freight.tenant_id, 'smartflow.documents.issue'),
      'override', private.smartflow_can(v_freight.tenant_id, 'smartflow.release.override'),
      'reconcile', private.smartflow_can(v_freight.tenant_id, 'smartflow.reconcile')
    )
  );
end;
$$;

-- 6b. Movimentação manual com o SmartFlow ligado (39) ----------------------------------------

-- Mesma função de 202611300001; muda só a exigência do CT-e quando o SmartFlow está ligado.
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

  -- SmartFlow ligado (Onda 7): o CT-e é o que o FrotaK emitiu (ou dispensou), não um anexo, e a
  -- saída para a Descarga passa pela regra de liberação (gatilho vehicles_smartflow_release).
  if private.smartflow_enabled(v_vehicle.tenant_id) then
    v_has_cte := v_has_cte or coalesce(
      private.smartflow_compute_doc_state(v_vehicle.current_freight_id) -> 'summary' ->> 'cte'
        in ('autorizado', 'encerrado', 'dispensado'),
      false
    );
  end if;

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

-- 7. Permissões das funções --------------------------------------------------------------------

revoke all on function private.smartflow_release_target(text) from public, anon, authenticated;
revoke all on function private.smartflow_try_uuid(text) from public, anon, authenticated;
revoke all on function private.smartflow_live_fiscal(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_package_items(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_package_fingerprint(jsonb) from public, anon, authenticated;
revoke all on function private.smartflow_package_pendencias(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_freight_driver(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_actor_label() from public, anon, authenticated;
revoke all on function private.smartflow_driver_active_freight(public.drivers) from public, anon, authenticated;
revoke all on function private.smartflow_driver_package_for_update(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_release_blockers(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_release_warnings(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_release_override_valid(jsonb) from public, anon, authenticated;
revoke all on function private.smartflow_release_guard() from public, anon, authenticated;

revoke all on function public.smartflow_send_driver_package(uuid, text) from public, anon;
grant execute on function public.smartflow_send_driver_package(uuid, text) to authenticated;
revoke all on function public.smartflow_register_package_delivery(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.smartflow_register_package_delivery(uuid, text, text, timestamptz) to authenticated;
revoke all on function public.get_driver_smartflow_package() from public, anon;
grant execute on function public.get_driver_smartflow_package() to authenticated;
revoke all on function public.driver_smartflow_package_viewed(uuid, text) from public, anon;
grant execute on function public.driver_smartflow_package_viewed(uuid, text) to authenticated;
revoke all on function public.driver_smartflow_package_confirm(uuid) from public, anon;
grant execute on function public.driver_smartflow_package_confirm(uuid) to authenticated;
revoke all on function public.smartflow_release_override(uuid, text) from public, anon;
grant execute on function public.smartflow_release_override(uuid, text) to authenticated;
revoke all on function public.smartflow_reconcile(uuid, text, jsonb) from public, anon;
grant execute on function public.smartflow_reconcile(uuid, text, jsonb) to authenticated;
revoke all on function public.get_smartflow_trip(uuid) from public, anon;
grant execute on function public.get_smartflow_trip(uuid) to authenticated, service_role;
revoke all on function public.manual_move_freight_card(
  uuid, text, integer, text, text, timestamptz, text, jsonb, numeric
) from public, anon, authenticated;
grant execute on function public.manual_move_freight_card(
  uuid, text, integer, text, text, timestamptz, text, jsonb, numeric
) to authenticated;

-- Tempo real: a tela do frete acompanha o pacote (aberturas do motorista) e as conciliações.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['freight_driver_packages', 'freight_smartflow_reconciliations'] loop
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
