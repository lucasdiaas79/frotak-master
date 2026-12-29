-- SmartFlow documental, Onda 3 (demandas 08, 09 e 10). Decisoes D37 a D43 em
-- docs/smartflow/DECISOES.md.
--
-- 08: a NF-e chega por XML, PDF ou foto e fica vinculada ao frete. O arquivo original vai para o
--     bucket freight-documents, como hoje; o banco le o XML (xpath), confere a chave e guarda o que
--     leu. Um frete pode ter varias NF-e. Falha em qualquer conferencia nao grava nada.
-- 09: aprovar ou reprovar cada NF-e. Reprovar exige motivo; aprovar exige a chave de acesso e a
--     confirmacao dos avisos da conferencia. Reenvio substitui a versao anterior, que fica no
--     historico. A etapa do caminhao acompanha a NF-e (set_vehicle_status, como a tela de hoje).
-- 10: rascunho de CT-e, CIOT e MDF-e por frete. O valor automatico sai dos cadastros e da operacao
--     (regra no TMS, domain/draftCatalog.ts); aqui ficam so os campos digitados (MANUAL) ou trocados
--     (OVERRIDE), com o antes e o depois na timeline. O cadastro mestre nunca muda por aqui.

begin;

-- 1. Colunas e indices -------------------------------------------------------------------------

alter table public.freight_fiscal_documents
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_reason text;

-- CNPJ alfanumerico (IN RFB 2.229/2024) entra na chave de acesso nas posicoes 7 a 18.
alter table public.freight_fiscal_documents
  drop constraint if exists freight_fiscal_documents_access_key_chk;
alter table public.freight_fiscal_documents
  add constraint freight_fiscal_documents_access_key_chk
  check (access_key is null or access_key ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$');

alter table public.freight_fiscal_documents
  drop constraint if exists freight_fiscal_documents_review_reason_chk;
alter table public.freight_fiscal_documents
  add constraint freight_fiscal_documents_review_reason_chk
  check (review_reason is null or char_length(review_reason) <= 500);

create index if not exists freight_fiscal_documents_access_key_idx
  on public.freight_fiscal_documents (tenant_id, access_key)
  where access_key is not null;

create table if not exists public.freight_document_drafts (
  freight_id uuid not null references public.freights(id) on delete restrict,
  doc_type text not null,
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  fields jsonb not null default '{}'::jsonb,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (freight_id, doc_type),
  constraint freight_document_drafts_type_chk check (doc_type in ('cte', 'ciot', 'mdfe')),
  constraint freight_document_drafts_fields_chk check (jsonb_typeof(fields) = 'object')
);

create index if not exists freight_document_drafts_tenant_idx
  on public.freight_document_drafts (tenant_id);

drop trigger if exists freight_document_drafts_set_updated_at on public.freight_document_drafts;
create trigger freight_document_drafts_set_updated_at
  before update on public.freight_document_drafts
  for each row execute function public.set_updated_at();

-- 2. Chave de acesso e leitura do XML ----------------------------------------------------------

-- Chave de 44 posicoes com o digito verificador (modulo 11, pesos 2 a 9 da direita para a
-- esquerda). No CNPJ alfanumerico cada letra vale o codigo ASCII menos 48, e o digito vale igual.
create or replace function private.smartflow_valid_nfe_key(p_key text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v_sum integer := 0;
  v_weight integer := 2;
  v_dv integer;
  i integer;
begin
  if p_key is null or p_key !~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$' then
    return false;
  end if;
  for i in reverse 43..1 loop
    v_sum := v_sum + (ascii(substr(p_key, i, 1)) - 48) * v_weight;
    v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
  end loop;
  v_dv := 11 - (v_sum % 11);
  if v_dv >= 10 then
    v_dv := 0;
  end if;
  return v_dv = ascii(substr(p_key, 44, 1)) - 48;
end;
$$;

create or replace function private.smartflow_normalize_key(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^0-9A-Za-z]', '', 'g')), '');
$$;

-- CPF e CNPJ comparaveis: so letras e numeros, CPF com zeros a esquerda como na chave.
create or replace function private.smartflow_tax14(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog, private
as $$
  select case when char_length(v) = 11 then lpad(v, 14, '0') else v end
  from (select private.smartflow_normalize_key(p_value) as v) s;
$$;

create or replace function private.smartflow_xml_unescape(p_value text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select replace(replace(replace(replace(replace(p_value,
    '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&apos;', ''''), '&amp;', '&');
$$;

-- Texto do primeiro no do caminho, no espaco de nomes da NF-e (prefixo n).
create or replace function private.smartflow_nfe_text(p_doc xml, p_path text)
returns text
language sql
immutable
set search_path = pg_catalog, private
as $$
  select nullif(btrim(private.smartflow_xml_unescape(
    (xpath('string(' || p_path || ')', p_doc,
      array[array['n', 'http://www.portalfiscal.inf.br/nfe']]))[1]::text
  )), '');
$$;

create or replace function private.smartflow_nfe_texts(p_doc xml, p_path text)
returns text[]
language sql
immutable
set search_path = pg_catalog, private
as $$
  select coalesce(array_agg(btrim(private.smartflow_xml_unescape(x::text)) order by o), '{}'::text[])
  from unnest(xpath(p_path || '/text()', p_doc,
    array[array['n', 'http://www.portalfiscal.inf.br/nfe']])) with ordinality as t(x, o);
$$;

create or replace function private.smartflow_try_numeric(p_value text)
returns numeric
language plpgsql
immutable
set search_path = pg_catalog
as $$
begin
  return nullif(btrim(coalesce(p_value, '')), '')::numeric;
exception when others then
  return null;
end;
$$;

create or replace function private.smartflow_try_timestamptz(p_value text)
returns timestamptz
language plpgsql
immutable
set search_path = pg_catalog
as $$
begin
  return nullif(btrim(coalesce(p_value, '')), '')::timestamptz;
exception when others then
  return null;
end;
$$;

-- Le o XML da NF-e (nfeProc ou NFe, modelo 55). Recusa o que nao e NF-e, chave invalida ou que nao
-- bate com a identificacao, protocolo de outra nota e NF-e denegada ou nao autorizada. Devolve o
-- que o SmartFlow usa: identificacao, emitente, destinatario, transportadora, volumes, totais,
-- item principal e protocolo. XML com DTD e recusado antes da leitura (entidades externas).
create or replace function private.smartflow_parse_nfe_xml(p_xml text)
returns jsonb
language plpgsql
immutable
set search_path = pg_catalog, private
as $$
declare
  v_text text;
  v_doc xml;
  v_key text;
  v_model text;
  v_series text;
  v_number text;
  v_emit_cnpj text;
  v_emit_cpf text;
  v_emit_tax text;
  v_cstat text;
  v_values text[];
  v_names text[];
  v_ncms text[];
  v_cfops text[];
  v_best integer;
  v_best_value numeric;
  v_value numeric;
  v_item text;
  v_gross numeric := 0;
  v_net numeric := 0;
  v_quantity numeric := 0;
  v_count integer;
  i integer;
begin
  if p_xml is null or btrim(p_xml) = '' then
    raise exception 'SMARTFLOW_NFE_XML_INVALID:vazio' using errcode = '22023';
  end if;
  if octet_length(p_xml) > 5242880 then
    raise exception 'SMARTFLOW_NFE_XML_TOO_LARGE' using errcode = '22023';
  end if;
  v_text := regexp_replace(p_xml, '^[\s\ufeff]+', '');
  if v_text ~* '<!(doctype|entity)' then
    raise exception 'SMARTFLOW_NFE_XML_INVALID:dtd' using errcode = '22023';
  end if;
  begin
    if not xml_is_well_formed_document(v_text) then
      raise exception 'malformado';
    end if;
    v_doc := xmlparse(document v_text);
  exception when others then
    raise exception 'SMARTFLOW_NFE_XML_INVALID:malformado' using errcode = '22023';
  end;

  v_key := private.smartflow_normalize_key(
    regexp_replace(coalesce(private.smartflow_nfe_text(v_doc, '//n:infNFe/@Id'), ''), '^NFe', '')
  );
  if v_key is null then
    raise exception 'SMARTFLOW_NFE_XML_INVALID:sem_nfe' using errcode = '22023';
  end if;
  if not private.smartflow_valid_nfe_key(v_key) then
    raise exception 'SMARTFLOW_NFE_KEY_INVALID' using errcode = '22023';
  end if;
  v_model := private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:mod');
  if v_model is distinct from '55' or substr(v_key, 21, 2) <> '55' then
    raise exception 'SMARTFLOW_NFE_MODEL_INVALID' using errcode = '22023';
  end if;

  v_series := private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:serie');
  v_number := private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:nNF');
  v_emit_cnpj := private.smartflow_normalize_key(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:CNPJ'));
  v_emit_cpf := private.smartflow_normalize_key(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:CPF'));
  v_emit_tax := coalesce(v_emit_cnpj, v_emit_cpf);
  if coalesce(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:cUF'), '') <> substr(v_key, 1, 2)
    or lpad(coalesce(v_series, ''), 3, '0') <> substr(v_key, 23, 3)
    or lpad(coalesce(v_number, ''), 9, '0') <> substr(v_key, 26, 9)
    or coalesce(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:tpEmis'), '') <> substr(v_key, 35, 1)
    or lpad(coalesce(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:cNF'), ''), 8, '0') <> substr(v_key, 36, 8)
    or coalesce(private.smartflow_tax14(v_emit_tax), '') <> substr(v_key, 7, 14)
  then
    raise exception 'SMARTFLOW_NFE_XML_INVALID:chave_divergente' using errcode = '22023';
  end if;

  v_cstat := private.smartflow_nfe_text(v_doc, '//n:protNFe/n:infProt/n:cStat');
  if v_cstat is not null then
    if private.smartflow_normalize_key(private.smartflow_nfe_text(v_doc, '//n:protNFe/n:infProt/n:chNFe'))
      is distinct from v_key then
      raise exception 'SMARTFLOW_NFE_XML_INVALID:protocolo_de_outra_nota' using errcode = '22023';
    end if;
    if v_cstat in ('110', '205', '301', '302', '303') then
      raise exception 'SMARTFLOW_NFE_DENIED' using errcode = '22023';
    end if;
    if v_cstat not in ('100', '150') then
      raise exception 'SMARTFLOW_NFE_NOT_AUTHORIZED:%', v_cstat using errcode = '22023';
    end if;
  end if;

  -- Volumes: a NF-e pode ter varios grupos vol; soma peso bruto, liquido e quantidade.
  foreach v_item in array private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:transp/n:vol/n:pesoB') loop
    v_gross := v_gross + coalesce(private.smartflow_try_numeric(v_item), 0);
  end loop;
  foreach v_item in array private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:transp/n:vol/n:pesoL') loop
    v_net := v_net + coalesce(private.smartflow_try_numeric(v_item), 0);
  end loop;
  foreach v_item in array private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:transp/n:vol/n:qVol') loop
    v_quantity := v_quantity + coalesce(private.smartflow_try_numeric(v_item), 0);
  end loop;

  -- Item principal: o de maior valor. Cada det tem um prod com xProd, NCM, CFOP e vProd.
  v_values := private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:det/n:prod/n:vProd');
  v_names := private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:det/n:prod/n:xProd');
  v_ncms := private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:det/n:prod/n:NCM');
  v_cfops := private.smartflow_nfe_texts(v_doc, '//n:infNFe/n:det/n:prod/n:CFOP');
  v_count := coalesce(array_length(v_names, 1), 0);
  for i in 1..coalesce(array_length(v_values, 1), 0) loop
    v_value := private.smartflow_try_numeric(v_values[i]);
    if v_value is not null and (v_best_value is null or v_value > v_best_value) then
      v_best_value := v_value;
      v_best := i;
    end if;
  end loop;
  if v_best is null and v_count > 0 then
    v_best := 1;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'source', 'xml',
    'version', private.smartflow_nfe_text(v_doc, '//n:infNFe/@versao'),
    'key', v_key,
    'model', v_model,
    'series', v_series,
    'number', v_number,
    'issuedAt', private.smartflow_try_timestamptz(coalesce(
      private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:dhEmi'),
      private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:dEmi'))),
    'nature', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:natOp'),
    'operationType', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:tpNF'),
    'environment', case private.smartflow_nfe_text(v_doc, '//n:infNFe/n:ide/n:tpAmb')
      when '1' then 'producao' when '2' then 'homologacao' end,
    'emitter', jsonb_strip_nulls(jsonb_build_object(
      'taxId', v_emit_tax,
      'name', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:xNome'),
      'tradeName', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:xFant'),
      'stateRegistration', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:IE'),
      'street', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:xLgr'),
      'number', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:nro'),
      'complement', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:xCpl'),
      'district', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:xBairro'),
      'municipalityCode', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:cMun'),
      'municipalityName', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:xMun'),
      'uf', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:UF'),
      'postalCode', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:CEP'),
      'phone', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:emit/n:enderEmit/n:fone')
    )),
    'recipient', nullif(jsonb_strip_nulls(jsonb_build_object(
      'taxId', private.smartflow_normalize_key(coalesce(
        private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:CNPJ'),
        private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:CPF'))),
      'foreignId', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:idEstrangeiro'),
      'name', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:xNome'),
      'stateRegistration', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:IE'),
      'street', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:xLgr'),
      'number', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:nro'),
      'complement', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:xCpl'),
      'district', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:xBairro'),
      'municipalityCode', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:cMun'),
      'municipalityName', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:xMun'),
      'uf', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:UF'),
      'postalCode', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:CEP'),
      'phone', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:dest/n:enderDest/n:fone')
    )), '{}'::jsonb),
    'carrier', nullif(jsonb_strip_nulls(jsonb_build_object(
      'taxId', private.smartflow_normalize_key(coalesce(
        private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:transporta/n:CNPJ'),
        private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:transporta/n:CPF'))),
      'name', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:transporta/n:xNome'),
      'stateRegistration', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:transporta/n:IE'),
      'uf', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:transporta/n:UF')
    )), '{}'::jsonb),
    'freightMode', private.smartflow_nfe_text(v_doc, '//n:infNFe/n:transp/n:modFrete'),
    'volumes', jsonb_build_object('quantity', v_quantity, 'grossKg', v_gross, 'netKg', v_net),
    'totals', jsonb_strip_nulls(jsonb_build_object(
      'value', private.smartflow_try_numeric(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:total/n:ICMSTot/n:vNF')),
      'products', private.smartflow_try_numeric(private.smartflow_nfe_text(v_doc, '//n:infNFe/n:total/n:ICMSTot/n:vProd'))
    )),
    'items', jsonb_build_object(
      'count', v_count,
      'main', case when v_best is not null then jsonb_strip_nulls(jsonb_build_object(
        'description', v_names[v_best],
        'ncm', v_ncms[v_best],
        'cfop', v_cfops[v_best],
        'value', private.smartflow_try_numeric(v_values[v_best])
      )) end
    ),
    'protocol', case when v_cstat is not null then jsonb_strip_nulls(jsonb_build_object(
      'number', private.smartflow_nfe_text(v_doc, '//n:protNFe/n:infProt/n:nProt'),
      'status', v_cstat,
      'message', private.smartflow_nfe_text(v_doc, '//n:protNFe/n:infProt/n:xMotivo'),
      'receivedAt', private.smartflow_try_timestamptz(
        private.smartflow_nfe_text(v_doc, '//n:protNFe/n:infProt/n:dhRecbto'))
    )) end
  ));
end;
$$;

-- Dados que a chave digitada (NF-e por PDF ou foto) ja diz: UF, emitente, serie e numero.
create or replace function private.smartflow_nfe_from_key(p_key text)
returns jsonb
language sql
immutable
set search_path = pg_catalog, private
as $$
  select jsonb_build_object(
    'source', 'key',
    'key', p_key,
    'model', substr(p_key, 21, 2),
    'series', ltrim(substr(p_key, 23, 3), '0'),
    'number', ltrim(substr(p_key, 26, 9), '0'),
    'emitter', jsonb_build_object(
      'taxId', case when substr(p_key, 7, 3) = '000' and substr(p_key, 7, 14) ~ '^[0-9]+$'
        and not private.smartflow_valid_cnpj(substr(p_key, 7, 14))
        then substr(p_key, 10, 11) else substr(p_key, 7, 14) end
    )
  );
$$;

-- 3. Regras da NF-e no frete ---------------------------------------------------------------------

-- Depois que o CT-e (ou o MDF-e) saiu, as NF-e do frete ficam como estao: o documento enviado ja
-- leva as chaves. Cancelado ou rejeitado libera de novo.
create or replace function private.smartflow_nfe_locked(p_freight_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select exists (
    select 1
    from public.freight_fiscal_documents d
    where d.freight_id = p_freight_id
      and (
        (d.doc_type = 'cte' and d.status in ('processando', 'autorizado'))
        or (d.doc_type = 'mdfe' and d.status in ('processando', 'autorizado', 'encerrado'))
      )
      and not exists (
        select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
      )
  );
$$;

-- NF-e que vale: nao reprovada, nao removida e nao substituida.
create or replace function private.smartflow_nfe_live(p_document public.freight_fiscal_documents)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select p_document.doc_type = 'nfe'
    and p_document.status not in ('reprovada', 'cancelada')
    and not exists (
      select 1 from public.freight_fiscal_documents n where n.replaces_document_id = p_document.id
    );
$$;

-- A mesma chave nao fica duas vezes no frete nem em outro frete ativo do cliente (D41).
create or replace function private.smartflow_assert_nfe_key_free(
  p_tenant_id uuid,
  p_freight_id uuid,
  p_key text,
  p_ignore uuid
)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_other record;
begin
  select d.freight_id, (select v.plate from public.vehicles v where v.id = f.vehicle_id) as plate
  into v_other
  from public.freight_fiscal_documents d
  join public.freights f on f.id = d.freight_id
  where d.tenant_id = p_tenant_id
    and d.doc_type = 'nfe'
    and d.access_key = p_key
    and d.id is distinct from p_ignore
    and private.smartflow_nfe_live(d)
    and (d.freight_id = p_freight_id or f.lifecycle_status = 'active')
  order by (d.freight_id = p_freight_id) desc
  limit 1;
  if not found then
    return;
  end if;
  if v_other.freight_id = p_freight_id then
    raise exception 'SMARTFLOW_NFE_DUPLICATE' using errcode = '23505';
  end if;
  raise exception 'SMARTFLOW_NFE_IN_OTHER_FREIGHT:%', coalesce(v_other.plate, '-') using errcode = '23505';
end;
$$;

-- Conferencia da NF-e (D39): erro segura a aprovacao; aviso precisa de confirmacao. Calculada na
-- leitura, entao acompanha os cadastros e a empresa emitente.
create or replace function private.smartflow_nfe_checks(p_document_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_freight public.freights;
  v_nfe jsonb;
  v_out jsonb := '[]'::jsonb;
  v_sender record;
  v_recipient record;
  v_emitter_cnpj text;
  v_emit_tax text;
  v_dest_tax text;
  v_carrier_tax text;
begin
  select * into v_doc from public.freight_fiscal_documents d where d.id = p_document_id;
  if not found or v_doc.doc_type <> 'nfe' then
    return v_out;
  end if;
  select * into v_freight from public.freights f where f.id = v_doc.freight_id;
  v_nfe := coalesce(v_doc.metadata -> 'nfe', '{}'::jsonb);

  if v_doc.access_key is null then
    v_out := v_out || jsonb_build_object('code', 'sem_chave', 'level', 'erro', 'message',
      'Informe a chave de acesso de 44 dígitos: ela vai no CT-e e no MDF-e.');
  end if;
  if v_doc.xml_storage_path is not null and v_nfe -> 'protocol' is null then
    v_out := v_out || jsonb_build_object('code', 'sem_protocolo', 'level', 'aviso', 'message',
      'O XML não traz o protocolo de autorização da SEFAZ. Confira se a NF-e foi autorizada.');
  end if;
  if v_nfe ->> 'environment' = 'homologacao' then
    v_out := v_out || jsonb_build_object('code', 'homologacao', 'level', 'aviso', 'message',
      'NF-e emitida em homologação, sem valor fiscal.');
  end if;

  select s.name, s.cnpj into v_sender from public.senders s where s.id = v_freight.sender_id;
  select r.name, r.cnpj into v_recipient from public.recipients r where r.id = v_freight.recipient_id;
  v_emit_tax := private.smartflow_tax14(coalesce(
    v_nfe -> 'emitter' ->> 'taxId', case when v_doc.access_key is not null then substr(v_doc.access_key, 7, 14) end));
  if v_emit_tax is not null and v_sender.cnpj is not null
    and v_emit_tax <> private.smartflow_tax14(v_sender.cnpj) then
    v_out := v_out || jsonb_build_object('code', 'remetente_divergente', 'level', 'aviso', 'message',
      format('O emitente da NF-e (%s%s) não é o remetente do frete (%s, %s).',
        private.smartflow_format_tax_id(ltrim(v_emit_tax, '0')),
        coalesce(', ' || (v_nfe -> 'emitter' ->> 'name'), ''),
        coalesce(v_sender.name, '-'), private.smartflow_format_tax_id(v_sender.cnpj)));
  end if;
  v_dest_tax := private.smartflow_tax14(v_nfe -> 'recipient' ->> 'taxId');
  if v_dest_tax is not null and v_recipient.cnpj is not null
    and v_dest_tax <> private.smartflow_tax14(v_recipient.cnpj) then
    v_out := v_out || jsonb_build_object('code', 'destinatario_divergente', 'level', 'aviso', 'message',
      format('O destinatário da NF-e (%s%s) não é o destinatário do frete (%s, %s).',
        private.smartflow_format_tax_id(v_nfe -> 'recipient' ->> 'taxId'),
        coalesce(', ' || (v_nfe -> 'recipient' ->> 'name'), ''),
        coalesce(v_recipient.name, '-'), private.smartflow_format_tax_id(v_recipient.cnpj)));
  end if;

  select s.cnpj into v_emitter_cnpj
  from public.smartflow_fiscal_settings s
  where s.workspace_id = private.smartflow_default_workspace(v_doc.tenant_id);
  v_carrier_tax := private.smartflow_tax14(v_nfe -> 'carrier' ->> 'taxId');
  if v_carrier_tax is not null and v_emitter_cnpj is not null
    and v_carrier_tax <> private.smartflow_tax14(v_emitter_cnpj) then
    v_out := v_out || jsonb_build_object('code', 'transportadora_divergente', 'level', 'aviso', 'message',
      format('A NF-e indica outra transportadora (%s%s).',
        private.smartflow_format_tax_id(v_nfe -> 'carrier' ->> 'taxId'),
        coalesce(', ' || (v_nfe -> 'carrier' ->> 'name'), '')));
  end if;
  if v_nfe ->> 'freightMode' = '9' then
    v_out := v_out || jsonb_build_object('code', 'sem_frete', 'level', 'aviso', 'message',
      'A NF-e informa "sem ocorrência de transporte" (modalidade de frete 9).');
  end if;
  return v_out;
end;
$$;

-- A etapa do caminhao acompanha a NF-e (D42), so dentro das etapas da nota e pela mesma funcao da
-- tela de hoje (fleet_events, app do motorista e notificacoes seguem iguais). Sem NF-e ou com NF-e
-- reprovada, volta para "aguardando nota" (o app pede a nota de novo); em conferencia, "nota em
-- conferencia"; tudo aprovado, "aguardando CT-e".
create or replace function private.smartflow_sync_note_stage(p_freight_id uuid, p_description text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_vehicle public.vehicles;
  v_required boolean;
  v_target text;
begin
  select coalesce((s.doc_requirements ->> 'nfe')::boolean, true) into v_required
  from public.freight_smartflow s where s.freight_id = p_freight_id;
  if v_required is false then
    return null;
  end if;
  select * into v_vehicle from public.vehicles v where v.current_freight_id = p_freight_id limit 1;
  if not found
    or coalesce(v_vehicle.freight_stage, '') not in ('AGUARDANDO_NOTA', 'NOTA_EM_CONFERENCIA', 'NOTA_APROVADA_AG_CTE')
  then
    return v_vehicle.freight_stage;
  end if;
  v_target := case private.smartflow_stream_status(p_freight_id, 'nfe')
    when 'aprovada' then 'NOTA_APROVADA_AG_CTE'
    when 'recebida' then 'NOTA_EM_CONFERENCIA'
    when 'em_conferencia' then 'NOTA_EM_CONFERENCIA'
    else 'AGUARDANDO_NOTA'
  end;
  if v_target = v_vehicle.freight_stage then
    return v_target;
  end if;
  perform public.set_vehicle_status(
    v_vehicle.id,
    case when v_target = 'NOTA_APROVADA_AG_CTE' then 'aguardando-cte' else 'parado-aguardando-carga' end,
    'Operador',
    p_description,
    v_target
  );
  return v_target;
end;
$$;

-- Com o SmartFlow, so a NF-e aprovada leva o caminhao para "aguardando CT-e" (D42). O app do
-- motorista e o arraste do quadro ainda pulam a conferencia: dentro das etapas da nota, o pulo fica
-- em "nota em conferencia" (ou "aguardando nota", sem NF-e valida). Fora delas nada muda.
create or replace function private.smartflow_hold_note_stage()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_required boolean;
  v_status text;
begin
  if new.freight_stage is distinct from 'NOTA_APROVADA_AG_CTE'
    or old.freight_stage is not distinct from new.freight_stage
    or coalesce(old.freight_stage, '') not in ('AGUARDANDO_NOTA', 'NOTA_EM_CONFERENCIA')
    or new.current_freight_id is null
    or new.current_freight_id is distinct from old.current_freight_id
  then
    return new;
  end if;
  if not private.smartflow_enabled(new.tenant_id) then
    return new;
  end if;
  select coalesce((s.doc_requirements ->> 'nfe')::boolean, true) into v_required
  from public.freight_smartflow s where s.freight_id = new.current_freight_id;
  if not found or v_required is false then
    return new;
  end if;
  v_status := private.smartflow_stream_status(new.current_freight_id, 'nfe');
  if v_status = 'aprovada' then
    return new;
  end if;
  new.freight_stage := case
    when v_status in ('recebida', 'em_conferencia') then 'NOTA_EM_CONFERENCIA'
    else 'AGUARDANDO_NOTA'
  end;
  new.status := 'parado-aguardando-carga';
  new.vehicle_situation := 'parado';
  return new;
end;
$$;

drop trigger if exists vehicles_smartflow_hold_note on public.vehicles;
create trigger vehicles_smartflow_hold_note
  before update of freight_stage on public.vehicles
  for each row execute function private.smartflow_hold_note_stage();

-- 4. Espelho e eventos ---------------------------------------------------------------------------

-- As funcoes da Onda 3 gravam o anexo e o documento fiscal juntos; o espelho da Onda 1 continua
-- para o app do motorista e para a tela sem o SmartFlow.
create or replace function private.smartflow_on_freight_document_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_row public.freight_documents := case when tg_op = 'DELETE' then old else new end;
begin
  if coalesce(current_setting('smartflow.skip_mirror', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else null end;
  end if;
  if v_row.kind <> 'nota_fiscal' or v_row.freight_id is null then
    return case when tg_op = 'DELETE' then old else null end;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;
  if private.smartflow_enabled(v_row.tenant_id) then
    perform private.smartflow_mirror_nfe(v_row, tg_op = 'DELETE');
  end if;
  return case when tg_op = 'DELETE' then old else null end;
end;
$$;

-- Mesmo evento da Onda 1, com o formato do arquivo, o motivo da reprovacao ou da remocao e os
-- avisos confirmados na aprovacao.
create or replace function private.smartflow_on_fiscal_document_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_details jsonb := jsonb_strip_nulls(jsonb_build_object(
    'referencia', new.reference,
    'chave', new.access_key,
    'numero', new.number,
    'serie', case when new.doc_type = 'nfe' then new.series end,
    'protocolo', new.protocol,
    'ciot', new.ciot_code,
    'arquivo', new.metadata ->> 'arquivo',
    'origem', new.metadata ->> 'origem',
    'formato', new.metadata ->> 'formato',
    'substitui', new.replaces_document_id,
    'erro', new.last_error_code,
    'tipo_erro', new.last_error_kind,
    'avisos', case when new.status = 'aprovada'
      and jsonb_array_length(coalesce(new.metadata -> 'avisos_confirmados', '[]'::jsonb)) > 0
      then new.metadata -> 'avisos_confirmados' end
  ));
  -- Motivo da reprovacao, da remocao ou a observacao da aprovacao vai como mensagem do evento.
  v_message text := coalesce(new.last_error_message, case
    when new.doc_type = 'nfe' and new.status in ('aprovada', 'reprovada', 'cancelada') then new.review_reason
  end);
begin
  if tg_op = 'INSERT' then
    -- Documento chegou antes de a etapa mudar: a Documentacao comeca com ele (D27).
    perform private.smartflow_mark_documentation_started(new.freight_id);
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      null, new.status, v_message, v_details
    );
  elsif new.status is distinct from old.status then
    perform private.smartflow_log_event(
      new.tenant_id, new.freight_id, new.id, new.doc_type, new.doc_type || '.' || new.status,
      old.status, new.status, v_message, v_details
    );
  else
    return null;
  end if;
  perform private.smartflow_refresh_doc_state(new.freight_id);
  return null;
end;
$$;

-- 5. Funcoes da tela: vincular, conferir, informar a chave e remover ----------------------------

create or replace function private.smartflow_user_label(p_user uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select coalesce(nullif(trim(p.full_name), ''), p.email)
  from public.profiles p
  where p.id = p_user;
$$;

-- Vincula ao frete a NF-e cujo arquivo a tela acabou de enviar ao bucket (08). Com XML, o banco le
-- e confere; com PDF ou foto, a chave e opcional aqui e obrigatoria para aprovar. p_replaces
-- reenvia uma NF-e ainda nao aprovada, que fica no historico como substituida.
create or replace function public.smartflow_link_nfe(
  p_freight_id uuid,
  p_file jsonb,
  p_xml text default null,
  p_access_key text default null,
  p_replaces uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, storage
as $$
declare
  v_freight public.freights;
  v_vehicle_id uuid;
  v_path text := btrim(coalesce(p_file ->> 'path', ''));
  v_name text := btrim(coalesce(p_file ->> 'name', ''));
  v_object record;
  v_mime text;
  v_size bigint;
  v_format text;
  v_parsed jsonb;
  v_key text;
  v_typed text := private.smartflow_normalize_key(p_access_key);
  v_old public.freight_fiscal_documents;
  v_source uuid;
  v_id uuid;
  v_stage text;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.prepare');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_NFE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  v_vehicle_id := coalesce(
    (select v.id from public.vehicles v where v.current_freight_id = p_freight_id limit 1),
    v_freight.vehicle_id
  );
  if v_vehicle_id is null then
    raise exception 'SMARTFLOW_NFE_NO_VEHICLE' using errcode = '22023';
  end if;
  if private.smartflow_nfe_locked(p_freight_id) then
    raise exception 'SMARTFLOW_NFE_LOCKED' using errcode = '22023';
  end if;

  -- Arquivo no bucket, na pasta do frete, ainda sem uso.
  if v_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/nota_fiscal/[A-Za-z0-9._-]{1,200}$'
    or split_part(v_path, '/', 1) <> v_freight.tenant_id::text
    or split_part(v_path, '/', 2) <> p_freight_id::text
  then
    raise exception 'SMARTFLOW_NFE_FILE_INVALID' using errcode = '22023';
  end if;
  if char_length(v_name) not between 1 and 255 then
    raise exception 'SMARTFLOW_NFE_FILE_INVALID' using errcode = '22023';
  end if;
  select o.metadata into v_object
  from storage.objects o
  where o.bucket_id = 'freight-documents' and o.name = v_path;
  if not found then
    raise exception 'SMARTFLOW_NFE_FILE_MISSING' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.freight_documents d where d.storage_path = v_path) then
    raise exception 'SMARTFLOW_NFE_FILE_IN_USE' using errcode = '23505';
  end if;
  v_mime := lower(coalesce(nullif(v_object.metadata ->> 'mimetype', ''), p_file ->> 'mime', ''));
  v_size := coalesce(private.smartflow_try_numeric(v_object.metadata ->> 'size'),
    private.smartflow_try_numeric(p_file ->> 'size'))::bigint;

  if p_xml is not null then
    v_format := 'xml';
    v_parsed := private.smartflow_parse_nfe_xml(p_xml);
    v_key := v_parsed ->> 'key';
    if v_typed is not null and v_typed <> v_key then
      raise exception 'SMARTFLOW_NFE_KEY_MISMATCH' using errcode = '22023';
    end if;
  else
    v_format := case
      when v_mime = 'application/pdf' or lower(v_name) like '%.pdf' then 'pdf'
      when v_mime like 'image/%' then 'imagem'
      when v_mime in ('application/xml', 'text/xml') or lower(v_name) like '%.xml' then 'xml'
      else 'arquivo'
    end;
    if v_format = 'xml' then
      -- XML sem o conteudo: a tela sempre manda o texto para o banco conferir.
      raise exception 'SMARTFLOW_NFE_XML_INVALID:vazio' using errcode = '22023';
    end if;
    if v_typed is not null then
      if not private.smartflow_valid_nfe_key(v_typed) then
        raise exception 'SMARTFLOW_NFE_KEY_INVALID' using errcode = '22023';
      end if;
      if substr(v_typed, 21, 2) <> '55' then
        raise exception 'SMARTFLOW_NFE_MODEL_INVALID' using errcode = '22023';
      end if;
      v_key := v_typed;
      v_parsed := private.smartflow_nfe_from_key(v_key);
    end if;
  end if;

  if p_replaces is not null then
    select * into v_old from public.freight_fiscal_documents d where d.id = p_replaces for update;
    if not found or v_old.freight_id <> p_freight_id or v_old.doc_type <> 'nfe'
      or v_old.status not in ('recebida', 'em_conferencia', 'reprovada')
      or exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = v_old.id)
    then
      raise exception 'SMARTFLOW_NFE_REPLACE_INVALID' using errcode = '22023';
    end if;
  end if;
  if v_key is not null then
    perform private.smartflow_assert_nfe_key_free(v_freight.tenant_id, p_freight_id, v_key, p_replaces);
  end if;

  if private.smartflow_ensure_freight(p_freight_id) then
    perform private.smartflow_refresh_doc_state(p_freight_id);
  end if;
  if not exists (select 1 from public.freight_smartflow s where s.freight_id = p_freight_id) then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform set_config('smartflow.skip_mirror', 'on', true);
  insert into public.freight_documents (
    tenant_id, vehicle_id, freight_id, driver_id, kind, source, file_name, storage_bucket,
    storage_path, mime_type, size_bytes, status
  ) values (
    v_freight.tenant_id, v_vehicle_id, p_freight_id, v_freight.driver_id, 'nota_fiscal',
    'gestao_central', v_name, 'freight-documents', v_path, nullif(v_mime, ''), v_size, 'em-conferencia'
  )
  returning id into v_source;
  perform set_config('smartflow.skip_mirror', 'off', true);

  insert into public.freight_fiscal_documents (
    tenant_id, freight_id, doc_type, status, provider, environment, reference, access_key, number,
    series, protocol, issuer_cnpj, issued_at, xml_storage_path, xml_sha256, pdf_storage_path,
    source_document_id, replaces_document_id, metadata, created_by
  ) values (
    v_freight.tenant_id, p_freight_id, 'nfe', 'em_conferencia', 'upload',
    v_parsed ->> 'environment', private.smartflow_reference('nfe', v_source), v_key,
    v_parsed ->> 'number', v_parsed ->> 'series', v_parsed -> 'protocol' ->> 'number',
    v_parsed -> 'emitter' ->> 'taxId', (v_parsed ->> 'issuedAt')::timestamptz,
    case when v_format = 'xml' then v_path end,
    case when v_format = 'xml' then encode(sha256(convert_to(p_xml, 'UTF8')), 'hex') end,
    case when v_format <> 'xml' then v_path end,
    v_source, p_replaces,
    jsonb_strip_nulls(jsonb_build_object(
      'arquivo', v_name,
      'origem', 'gestao_central',
      'formato', v_format,
      'mime', nullif(v_mime, ''),
      'tamanho', v_size,
      'chave_origem', case when v_format = 'xml' then 'xml' when v_key is not null then 'digitada' end,
      'nfe', v_parsed
    )),
    auth.uid()
  )
  returning id into v_id;

  v_stage := private.smartflow_sync_note_stage(p_freight_id, 'NF-e anexada para conferência.');
  return jsonb_build_object(
    'documentId', v_id,
    'status', 'em_conferencia',
    'accessKey', v_key,
    'stage', v_stage,
    'checks', private.smartflow_nfe_checks(v_id)
  );
end;
$$;

-- Aprovar ou reprovar uma NF-e (09). p_expected_status evita decidir sobre uma tela velha.
create or replace function public.smartflow_review_nfe(
  p_document_id uuid,
  p_decision text,
  p_reason text default null,
  p_confirm_warnings boolean default false,
  p_expected_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_freight public.freights;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_checks jsonb;
  v_warnings jsonb;
  v_error text;
  v_status text;
  v_stage text;
begin
  select * into v_doc from public.freight_fiscal_documents d where d.id = p_document_id for update;
  if not found or v_doc.doc_type <> 'nfe' then
    raise exception 'SMARTFLOW_NFE_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_doc.tenant_id, 'smartflow.documents.prepare');
  select * into v_freight from public.freights f where f.id = v_doc.freight_id;
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_NFE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_decision is null or p_decision not in ('aprovar', 'reprovar') then
    raise exception 'SMARTFLOW_NFE_DECISION_INVALID' using errcode = '22023';
  end if;
  if p_expected_status is not null and p_expected_status <> v_doc.status then
    raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
  end if;
  if v_doc.status = 'cancelada'
    or exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = v_doc.id)
  then
    raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'SMARTFLOW_NFE_REASON_TOO_LONG' using errcode = '22023';
  end if;

  if p_decision = 'aprovar' then
    if v_doc.status not in ('recebida', 'em_conferencia') then
      raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
    end if;
    v_checks := private.smartflow_nfe_checks(v_doc.id);
    select c ->> 'code' into v_error
    from jsonb_array_elements(v_checks) c where c ->> 'level' = 'erro' limit 1;
    if v_error is not null then
      raise exception 'SMARTFLOW_NFE_CHECK_FAILED:%', v_error using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(c), '[]'::jsonb) into v_warnings
    from jsonb_array_elements(v_checks) c where c ->> 'level' = 'aviso';
    if jsonb_array_length(v_warnings) > 0 and not coalesce(p_confirm_warnings, false) then
      raise exception 'SMARTFLOW_NFE_WARNINGS_UNCONFIRMED' using errcode = '22023';
    end if;
    -- Chave de outra NF-e aprovada enquanto esta esperava (corrida entre fretes).
    perform private.smartflow_assert_nfe_key_free(v_doc.tenant_id, v_doc.freight_id, v_doc.access_key, v_doc.id);
    v_status := 'aprovada';
    update public.freight_fiscal_documents
    set status = 'aprovada',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        review_reason = v_reason,
        metadata = metadata || jsonb_build_object('avisos_confirmados', (
          select coalesce(jsonb_agg(w ->> 'message'), '[]'::jsonb) from jsonb_array_elements(v_warnings) w
        ))
    where id = v_doc.id;
  else
    if v_reason is null or char_length(v_reason) < 8 then
      raise exception 'SMARTFLOW_NFE_REASON_REQUIRED' using errcode = '22023';
    end if;
    if v_doc.status not in ('recebida', 'em_conferencia', 'aprovada') then
      raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
    end if;
    if v_doc.status = 'aprovada' and private.smartflow_nfe_locked(v_doc.freight_id) then
      raise exception 'SMARTFLOW_NFE_LOCKED' using errcode = '22023';
    end if;
    v_status := 'reprovada';
    update public.freight_fiscal_documents
    set status = 'reprovada',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        review_reason = v_reason
    where id = v_doc.id;
  end if;

  if v_doc.source_document_id is not null then
    perform set_config('smartflow.skip_mirror', 'on', true);
    update public.freight_documents
    set status = case when v_status = 'aprovada' then 'aprovado' else 'rejeitado' end
    where id = v_doc.source_document_id;
    perform set_config('smartflow.skip_mirror', 'off', true);
  end if;

  v_stage := private.smartflow_sync_note_stage(
    v_doc.freight_id,
    case when v_status = 'aprovada' then 'NF-e aprovada na conferência.'
      else 'NF-e reprovada: ' || v_reason end
  );
  return jsonb_build_object('documentId', v_doc.id, 'status', v_status, 'stage', v_stage);
end;
$$;

-- Chave digitada da NF-e recebida por PDF ou foto (D38).
create or replace function public.smartflow_set_nfe_key(p_document_id uuid, p_access_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_freight public.freights;
  v_key text := private.smartflow_normalize_key(p_access_key);
  v_parsed jsonb;
begin
  select * into v_doc from public.freight_fiscal_documents d where d.id = p_document_id for update;
  if not found or v_doc.doc_type <> 'nfe' then
    raise exception 'SMARTFLOW_NFE_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_doc.tenant_id, 'smartflow.documents.prepare');
  select * into v_freight from public.freights f where f.id = v_doc.freight_id;
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_NFE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if v_doc.status not in ('recebida', 'em_conferencia')
    or exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = v_doc.id)
  then
    raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
  end if;
  if v_doc.xml_storage_path is not null then
    raise exception 'SMARTFLOW_NFE_KEY_FROM_XML' using errcode = '22023';
  end if;
  if not private.smartflow_valid_nfe_key(v_key) then
    raise exception 'SMARTFLOW_NFE_KEY_INVALID' using errcode = '22023';
  end if;
  if substr(v_key, 21, 2) <> '55' then
    raise exception 'SMARTFLOW_NFE_MODEL_INVALID' using errcode = '22023';
  end if;
  if v_key is not distinct from v_doc.access_key then
    return jsonb_build_object('documentId', v_doc.id, 'accessKey', v_key, 'changed', false);
  end if;
  perform private.smartflow_assert_nfe_key_free(v_doc.tenant_id, v_doc.freight_id, v_key, v_doc.id);

  v_parsed := private.smartflow_nfe_from_key(v_key);
  update public.freight_fiscal_documents
  set access_key = v_key,
      number = v_parsed ->> 'number',
      series = v_parsed ->> 'series',
      issuer_cnpj = v_parsed -> 'emitter' ->> 'taxId',
      metadata = metadata || jsonb_build_object('chave_origem', 'digitada', 'nfe', v_parsed)
  where id = v_doc.id;

  perform private.smartflow_log_event(
    v_doc.tenant_id, v_doc.freight_id, v_doc.id, 'nfe', 'nfe.chave_informada', null, null, null,
    jsonb_strip_nulls(jsonb_build_object(
      'chave', v_key, 'numero', v_parsed ->> 'number', 'serie', v_parsed ->> 'series',
      'chave_anterior', v_doc.access_key
    ))
  );
  return jsonb_build_object('documentId', v_doc.id, 'accessKey', v_key, 'changed', true);
end;
$$;

-- Tira do frete uma NF-e vinculada por engano (D41). O arquivo e o historico ficam.
create or replace function public.smartflow_unlink_nfe(p_document_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_doc public.freight_fiscal_documents;
  v_freight public.freights;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_stage text;
begin
  select * into v_doc from public.freight_fiscal_documents d where d.id = p_document_id for update;
  if not found or v_doc.doc_type <> 'nfe' then
    raise exception 'SMARTFLOW_NFE_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_doc.tenant_id, 'smartflow.documents.prepare');
  select * into v_freight from public.freights f where f.id = v_doc.freight_id;
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_NFE_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) < 8 then
    raise exception 'SMARTFLOW_NFE_REASON_REQUIRED' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'SMARTFLOW_NFE_REASON_TOO_LONG' using errcode = '22023';
  end if;
  if v_doc.status = 'cancelada'
    or exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = v_doc.id)
  then
    raise exception 'SMARTFLOW_NFE_STATUS_CHANGED' using errcode = '40001';
  end if;
  if private.smartflow_nfe_locked(v_doc.freight_id) then
    raise exception 'SMARTFLOW_NFE_LOCKED' using errcode = '22023';
  end if;

  update public.freight_fiscal_documents
  set status = 'cancelada',
      cancelled_at = now(),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_reason = v_reason
  where id = v_doc.id;

  if v_doc.source_document_id is not null then
    perform set_config('smartflow.skip_mirror', 'on', true);
    update public.freight_documents set status = 'excluido' where id = v_doc.source_document_id;
    perform set_config('smartflow.skip_mirror', 'off', true);
  end if;

  v_stage := private.smartflow_sync_note_stage(v_doc.freight_id, 'NF-e removida do frete: ' || v_reason);
  return jsonb_build_object('documentId', v_doc.id, 'status', 'cancelada', 'stage', v_stage);
end;
$$;

-- NF-e do frete para a tela: todas as versoes, com arquivo, conferencia e quem decidiu.
create or replace function public.get_smartflow_nfes(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_enabled(v_freight.tenant_id);
  if not private.smartflow_can(v_freight.tenant_id, 'smartflow.documents.read') then
    raise exception 'SMARTFLOW_ACCESS_DENIED' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'freightId', p_freight_id,
    'active', v_freight.lifecycle_status = 'active',
    'locked', private.smartflow_nfe_locked(p_freight_id),
    'stream', private.smartflow_stream_status(p_freight_id, 'nfe'),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'status', d.status,
        'live', private.smartflow_nfe_live(d),
        'accessKey', d.access_key,
        'number', d.number,
        'series', d.series,
        'issuerTaxId', d.issuer_cnpj,
        'issuedAt', d.issued_at,
        'environment', d.environment,
        'protocol', d.protocol,
        'reference', d.reference,
        'format', coalesce(d.metadata ->> 'formato', case
          when lower(coalesce(fd.mime_type, '')) like 'image/%' then 'imagem'
          when lower(coalesce(fd.mime_type, '')) = 'application/pdf' then 'pdf'
          else 'arquivo' end),
        'keySource', d.metadata ->> 'chave_origem',
        'xmlSha256', d.xml_sha256,
        'nfe', d.metadata -> 'nfe',
        'replacesDocumentId', d.replaces_document_id,
        'replacedById', (
          select n.id from public.freight_fiscal_documents n where n.replaces_document_id = d.id limit 1
        ),
        'reviewedAt', d.reviewed_at,
        'reviewedBy', private.smartflow_user_label(d.reviewed_by),
        'reviewReason', d.review_reason,
        'confirmedWarnings', coalesce(d.metadata -> 'avisos_confirmados', '[]'::jsonb),
        'createdAt', d.created_at,
        'createdBy', private.smartflow_user_label(d.created_by),
        'file', case when fd.id is not null then jsonb_build_object(
          'bucket', fd.storage_bucket,
          'path', fd.storage_path,
          'name', fd.file_name,
          'mime', fd.mime_type,
          'size', fd.size_bytes,
          'source', fd.source
        ) end,
        'checks', case when private.smartflow_nfe_live(d) and d.status <> 'aprovada'
          then private.smartflow_nfe_checks(d.id) else '[]'::jsonb end
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      left join public.freight_documents fd on fd.id = d.source_document_id
      where d.freight_id = p_freight_id and d.doc_type = 'nfe'
    ), '[]'::jsonb)
  );
end;
$$;

-- 6. Rascunho dos documentos (10, D43) -----------------------------------------------------------

create or replace function private.smartflow_valid_draft_value(p_value jsonb)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select case jsonb_typeof(p_value)
    when 'string' then char_length(p_value #>> '{}') <= 500
    when 'number' then true
    when 'boolean' then true
    when 'array' then jsonb_array_length(p_value) <= 100 and not exists (
      select 1 from jsonb_array_elements(p_value) e
      where jsonb_typeof(e) not in ('string', 'number') or char_length(e #>> '{}') > 120
    )
    when 'object' then (select count(*) from jsonb_each(p_value)) <= 8 and not exists (
      select 1 from jsonb_each(p_value) e
      where jsonb_typeof(e.value) not in ('string', 'number', 'boolean', 'null')
        or char_length(e.value #>> '{}') > 200
    )
    else false
  end;
$$;

-- O rascunho de um documento so muda antes do envio ou depois de rejeitado.
create or replace function private.smartflow_draft_editable(p_freight_id uuid, p_doc_type text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select private.smartflow_stream_status(p_freight_id, p_doc_type) in ('pendente', 'rejeitado');
$$;

-- Grava ou desfaz um campo do rascunho. p_value nulo volta ao automatico; igual ao automatico
-- tambem. p_auto_value e o valor que a tela calculou dos cadastros naquele momento: vai na timeline
-- para mostrar de onde o operador partiu.
create or replace function public.smartflow_set_draft_field(
  p_freight_id uuid,
  p_doc_type text,
  p_field text,
  p_value jsonb,
  p_auto_value jsonb default null,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_freight public.freights;
  v_value jsonb := case when p_value is null or p_value = 'null'::jsonb then null else p_value end;
  v_auto jsonb := case
    when p_auto_value is null or p_auto_value = 'null'::jsonb or p_auto_value = '""'::jsonb then null
    else p_auto_value end;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_fields jsonb;
  v_previous jsonb;
  v_origin text;
  v_user uuid := auth.uid();
begin
  select * into v_freight from public.freights f where f.id = p_freight_id;
  if not found then
    raise exception 'SMARTFLOW_FREIGHT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform private.assert_smartflow_can(v_freight.tenant_id, 'smartflow.documents.prepare');
  if v_freight.lifecycle_status <> 'active' then
    raise exception 'SMARTFLOW_DRAFT_FREIGHT_CLOSED' using errcode = '22023';
  end if;
  if p_doc_type is null or p_doc_type not in ('cte', 'ciot', 'mdfe') then
    raise exception 'SMARTFLOW_DRAFT_DOC_INVALID' using errcode = '22023';
  end if;
  if p_field is null or p_field !~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$' or char_length(p_field) > 80 then
    raise exception 'SMARTFLOW_DRAFT_FIELD_INVALID' using errcode = '22023';
  end if;
  if v_label is not null and char_length(v_label) > 120 then
    raise exception 'SMARTFLOW_DRAFT_FIELD_INVALID' using errcode = '22023';
  end if;
  if (v_value is not null and not private.smartflow_valid_draft_value(v_value))
    or (v_auto is not null and not private.smartflow_valid_draft_value(v_auto))
  then
    raise exception 'SMARTFLOW_DRAFT_VALUE_INVALID' using errcode = '22023';
  end if;
  if not private.smartflow_draft_editable(p_freight_id, p_doc_type) then
    raise exception 'SMARTFLOW_DRAFT_LOCKED' using errcode = '22023';
  end if;

  insert into public.freight_document_drafts (freight_id, doc_type, tenant_id)
  values (p_freight_id, p_doc_type, v_freight.tenant_id)
  on conflict (freight_id, doc_type) do nothing;
  select d.fields into v_fields
  from public.freight_document_drafts d
  where d.freight_id = p_freight_id and d.doc_type = p_doc_type
  for update;
  v_previous := v_fields -> p_field;

  -- Igual ao automatico: nao e troca, e a volta ao automatico.
  if v_value is not null and v_auto is not null and v_value = v_auto then
    v_value := null;
  end if;

  if v_value is null then
    if v_previous is null then
      return jsonb_build_object('fields', v_fields, 'changed', false);
    end if;
    update public.freight_document_drafts
    set fields = fields - p_field, updated_by = v_user
    where freight_id = p_freight_id and doc_type = p_doc_type
    returning fields into v_fields;
    perform private.smartflow_log_event(
      v_freight.tenant_id, p_freight_id, null, p_doc_type, 'rascunho.campo_restaurado',
      v_previous ->> 'origin', 'auto', null,
      jsonb_strip_nulls(jsonb_build_object(
        'documento', p_doc_type, 'campo', p_field,
        'rotulo', coalesce(v_label, v_previous ->> 'label'),
        'antes', v_previous -> 'value', 'depois', v_auto, 'origem_antes', v_previous ->> 'origin'
      ))
    );
    return jsonb_build_object('fields', v_fields, 'changed', true);
  end if;

  if v_previous is not null and v_previous -> 'value' = v_value then
    return jsonb_build_object('fields', v_fields, 'changed', false);
  end if;
  v_origin := case when v_auto is null then 'manual' else 'override' end;

  update public.freight_document_drafts
  set fields = fields || jsonb_build_object(p_field, jsonb_strip_nulls(jsonb_build_object(
        'value', v_value,
        'origin', v_origin,
        'autoValue', v_auto,
        'label', v_label,
        'by', v_user,
        'byLabel', private.smartflow_user_label(v_user),
        'at', now()
      ))),
      updated_by = v_user
  where freight_id = p_freight_id and doc_type = p_doc_type
  returning fields into v_fields;

  perform private.smartflow_log_event(
    v_freight.tenant_id, p_freight_id, null, p_doc_type, 'rascunho.campo_alterado',
    coalesce(v_previous ->> 'origin', 'auto'), v_origin, null,
    jsonb_strip_nulls(jsonb_build_object(
      'documento', p_doc_type, 'campo', p_field, 'rotulo', v_label,
      'antes', coalesce(v_previous -> 'value', v_auto), 'depois', v_value,
      'valor_automatico', v_auto, 'origem', v_origin
    ))
  );
  return jsonb_build_object('fields', v_fields, 'changed', true);
end;
$$;

-- Tudo o que o rascunho precisa numa chamada: o retrato da prontidao, a operacao, as NF-e, os
-- documentos ja emitidos e os campos gravados. O servidor (service_role) le o mesmo na emissao.
create or replace function public.get_smartflow_document_context(p_freight_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_base jsonb;
  v_freight public.freights;
begin
  v_base := public.get_smartflow_readiness(p_freight_id);
  select * into v_freight from public.freights f where f.id = p_freight_id;
  return v_base || jsonb_build_object(
    'operation', jsonb_build_object(
      'originUf', v_freight.origin_uf,
      'destinationUf', v_freight.destination_uf,
      'taxRate', v_freight.freight_tax_rate,
      'taxRuleSource', v_freight.freight_tax_rule_source,
      'paymentTermDays', v_freight.payment_term_days,
      'startedAt', v_freight.started_at,
      'loadedAt', v_freight.loaded_at,
      'active', v_freight.lifecycle_status = 'active'
    ),
    'nfes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'status', d.status, 'accessKey', d.access_key, 'number', d.number,
        'series', d.series, 'nfe', d.metadata -> 'nfe'
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id and private.smartflow_nfe_live(d)
    ), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'docType', d.doc_type, 'status', d.status, 'accessKey', d.access_key,
        'number', d.number, 'series', d.series, 'ciotCode', d.ciot_code, 'protocol', d.protocol
      ) order by d.created_at, d.id)
      from public.freight_fiscal_documents d
      where d.freight_id = p_freight_id
        and d.doc_type in ('cte', 'ciot', 'mdfe')
        and d.status not in ('cancelado', 'pendente')
        and not exists (
          select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id
        )
    ), '[]'::jsonb),
    'drafts', coalesce((
      select jsonb_object_agg(d.doc_type, d.fields)
      from public.freight_document_drafts d where d.freight_id = p_freight_id
    ), '{}'::jsonb),
    'editable', jsonb_build_object(
      'cte', private.smartflow_draft_editable(p_freight_id, 'cte'),
      'ciot', private.smartflow_draft_editable(p_freight_id, 'ciot'),
      'mdfe', private.smartflow_draft_editable(p_freight_id, 'mdfe')
    )
  );
end;
$$;

-- 7. Permissoes, RLS e tempo real ----------------------------------------------------------------

revoke all on function private.smartflow_valid_nfe_key(text) from public, anon;
grant execute on function private.smartflow_valid_nfe_key(text) to authenticated, service_role;
revoke all on function private.smartflow_normalize_key(text) from public, anon, authenticated;
revoke all on function private.smartflow_tax14(text) from public, anon, authenticated;
revoke all on function private.smartflow_xml_unescape(text) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_text(xml, text) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_texts(xml, text) from public, anon, authenticated;
revoke all on function private.smartflow_try_numeric(text) from public, anon, authenticated;
revoke all on function private.smartflow_try_timestamptz(text) from public, anon, authenticated;
revoke all on function private.smartflow_parse_nfe_xml(text) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_from_key(text) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_locked(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_live(public.freight_fiscal_documents) from public, anon, authenticated;
revoke all on function private.smartflow_assert_nfe_key_free(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function private.smartflow_nfe_checks(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_sync_note_stage(uuid, text) from public, anon, authenticated;
revoke all on function private.smartflow_hold_note_stage() from public, anon, authenticated;
revoke all on function private.smartflow_user_label(uuid) from public, anon, authenticated;
revoke all on function private.smartflow_valid_draft_value(jsonb) from public, anon, authenticated;
revoke all on function private.smartflow_draft_editable(uuid, text) from public, anon, authenticated;

revoke all on function public.smartflow_link_nfe(uuid, jsonb, text, text, uuid) from public, anon;
grant execute on function public.smartflow_link_nfe(uuid, jsonb, text, text, uuid) to authenticated;
revoke all on function public.smartflow_review_nfe(uuid, text, text, boolean, text) from public, anon;
grant execute on function public.smartflow_review_nfe(uuid, text, text, boolean, text) to authenticated;
revoke all on function public.smartflow_set_nfe_key(uuid, text) from public, anon;
grant execute on function public.smartflow_set_nfe_key(uuid, text) to authenticated;
revoke all on function public.smartflow_unlink_nfe(uuid, text) from public, anon;
grant execute on function public.smartflow_unlink_nfe(uuid, text) to authenticated;
revoke all on function public.get_smartflow_nfes(uuid) from public, anon;
grant execute on function public.get_smartflow_nfes(uuid) to authenticated;
revoke all on function public.smartflow_set_draft_field(uuid, text, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.smartflow_set_draft_field(uuid, text, text, jsonb, jsonb, text) to authenticated;
revoke all on function public.get_smartflow_document_context(uuid) from public, anon;
grant execute on function public.get_smartflow_document_context(uuid) to authenticated, service_role;

alter table public.freight_document_drafts enable row level security;
revoke all on table public.freight_document_drafts from public, anon, authenticated;
grant select on table public.freight_document_drafts to authenticated;
grant select, insert, update, delete on table public.freight_document_drafts to service_role;

drop policy if exists freight_document_drafts_read on public.freight_document_drafts;
create policy freight_document_drafts_read on public.freight_document_drafts
  for select to authenticated
  using (tenant_id = any ((select private.smartflow_tenants_with('smartflow.documents.read'))::uuid[]));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = 'freight_document_drafts'
    )
  then
    alter publication supabase_realtime add table public.freight_document_drafts;
  end if;
end;
$$;

commit;
