-- Onda 1 do SmartFlow: fretes de teste em cada situacao documental. Dados FICTICIOS.
-- Roda logo depois do "stack.sh reset" (seed-base.sql), pelo setup do scenarios/onda-1.mjs.
--
-- O que e de verdade e o que e simulado:
-- - Frete, etapas e NF-e seguem o mesmo caminho da tela (link_vehicle_operation,
--   set_vehicle_status e freight_documents), feitos pela dona do cliente.
-- - CT-e, CIOT e MDF-e SIMULAM o retorno da Focus NF e da ANTT, que so chegam nas Ondas 4 a 6.
--   Na timeline eles aparecem como "Integração Simulador Focus NF" ou "Simulador ANTT".
-- - A confirmacao do motorista simula o App Motorista (Onda 7).
--
-- Frota propria
--   SFA1A11  disponivel, com motorista: o cenario cria o frete pela tela
--   SFB2B22  carregado, aguardando NF-e: o cenario anexa, reprova e aprova a nota pela tela
--   SFC3C33  disponivel, sem motorista
--   SFD4D44  CT-e rejeitado pela SEFAZ (539)
--   SFE5E55  em rota para carregar
--   SFF6F66  documentos prontos, aguardando a confirmacao do motorista
--   SFI9I99  frete de ANTES do SmartFlow, nota aprovada (CT-e pendente)
--   SFJ0J00  frete de ANTES do SmartFlow, carregado aguardando a nota
-- Terceiros
--   TRC4D44  frete de ANTES do SmartFlow, cavalo, motorista e implemento de terceiro, NF-e em
--            conferencia
--   SFG7G77  cavalo e motorista proprios com implemento de terceiro (CT-e pendente)
--   SFH8H88  cavalo e implemento proprios com motorista de terceiro, documentacao concluida,
--            em rota de entrega; CIOT registrado a mao (IPEF, decisao U2)

begin;

create function pg_temp.login(p_user uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims',
    case when p_user is null then '{}'
      else jsonb_build_object('sub', p_user, 'role', 'authenticated')::text end,
    true);
  perform set_config('smartflow.actor_kind', '', true);
  perform set_config('smartflow.actor_label', '', true);
end;
$$;

-- Quem age a seguir e um simulador de integracao, nao um usuario.
create function pg_temp.integration(p_label text) returns void
language plpgsql as $$
begin
  perform pg_temp.login(null);
  perform set_config('smartflow.actor_kind', 'integracao', true);
  perform set_config('smartflow.actor_label', p_label, true);
end;
$$;

create function pg_temp.driver(p_name text) returns void
language plpgsql as $$
begin
  perform pg_temp.login(null);
  perform set_config('smartflow.actor_kind', 'motorista', true);
  perform set_config('smartflow.actor_label', p_name, true);
end;
$$;

create function pg_temp.stage(p_vehicle uuid, p_status text, p_stage text, p_text text)
returns void
language sql as $$
  select public.set_vehicle_status(
    p_vehicle_id => p_vehicle, p_status => p_status, p_source => 'Operador',
    p_description => p_text, p_freight_stage => p_stage
  );
$$;

-- NF-e como a tela grava (GestaoFrotaPage.handleDocument). O arquivo PDF vai para o armazenamento
-- no setup do cenario (scenarios/onda-1.mjs), no mesmo caminho.
create function pg_temp.nota(p_vehicle uuid, p_file text) returns uuid
language sql as $$
  insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, mime_type, status)
  select v.tenant_id, v.id, v.current_freight_id, 'nota_fiscal', 'gestao_central', p_file,
    'freight-documents',
    v.tenant_id || '/' || v.current_freight_id || '/nota_fiscal/' || p_file, 'application/pdf',
    'em-conferencia'
  from public.vehicles v where v.id = p_vehicle
  returning id
$$;

create function pg_temp.freight(p_vehicle uuid) returns uuid
language sql as $$ select current_freight_id from public.vehicles where id = p_vehicle $$;

create function pg_temp.key(p_model text, p_number integer, p_dv text) returns text
language sql as $$
  select '35' || '2612' || '11222333000181' || p_model || '001' || lpad(p_number::text, 9, '0')
    || '1' || lpad(p_number::text, 8, '0') || p_dv
$$;

-- Documento fiscal como a integracao grava (Ondas 4 a 6).
create function pg_temp.fiscal(p_vehicle uuid, p_type text, p_status text, p_reference text,
  p_provider text default 'focus_nfe', p_replaces uuid default null)
returns uuid
language sql as $$
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
    environment, reference, issuer_cnpj, issued_at, replaces_document_id)
  select v.tenant_id, v.current_freight_id, p_type, p_status, p_provider, 'homologacao',
    p_reference, '11222333000181', clock_timestamp(), p_replaces
  from public.vehicles v where v.id = p_vehicle
  returning id
$$;

do $$
declare
  v_platform constant uuid := '5f000000-0000-4000-8000-000000000001';
  v_owner constant uuid := '5f000000-0000-4000-8000-000000000010';
  v_s1 constant uuid := '5f000000-0000-4000-8100-000000000001';
  v_s2 constant uuid := '5f000000-0000-4000-8100-000000000002';
  v_r1 constant uuid := '5f000000-0000-4000-8200-000000000001';
  v_r2 constant uuid := '5f000000-0000-4000-8200-000000000002';
  v_p1 constant uuid := '5f000000-0000-4000-8300-000000000001';
  v_p2 constant uuid := '5f000000-0000-4000-8300-000000000002';
  v_sfb constant uuid := '5f000000-0000-4000-8500-000000000002';
  v_trc constant uuid := '5f000000-0000-4000-8500-000000000004';
  v_sfd constant uuid := '5f000000-0000-4000-8500-000000000005';
  v_sfe constant uuid := '5f000000-0000-4000-8500-000000000006';
  v_sff constant uuid := '5f000000-0000-4000-8500-000000000007';
  v_sfg constant uuid := '5f000000-0000-4000-8500-000000000008';
  v_sfh constant uuid := '5f000000-0000-4000-8500-000000000009';
  v_sfi constant uuid := '5f000000-0000-4000-8500-000000000010';
  v_sfj constant uuid := '5f000000-0000-4000-8500-000000000011';
  v_tenant uuid;
  v_doc uuid;
  v_nota uuid;
begin
  select id into v_tenant from public.tenants where slug = 'sf-teste';

  -- Cadastros extras ------------------------------------------------------------------------
  insert into public.drivers (id, tenant_id, name, phone, cnh, ownership) values
    ('5f000000-0000-4000-8400-000000000004', v_tenant, 'Paulo Souza', '11988887704', '45678901234', 'propria'),
    ('5f000000-0000-4000-8400-000000000005', v_tenant, 'Renato Lima', '11988887705', '56789012345', 'propria'),
    ('5f000000-0000-4000-8400-000000000006', v_tenant, 'Ana Ribeiro', '11988887706', '67890123456', 'propria'),
    ('5f000000-0000-4000-8400-000000000007', v_tenant, 'Bruno Costa', '11988887707', '78901234567', 'propria'),
    ('5f000000-0000-4000-8400-000000000008', v_tenant, 'Diego Almeida', '11988887708', '89012345678', 'terceiro'),
    ('5f000000-0000-4000-8400-000000000009', v_tenant, 'Felipe Nunes', '11988887709', '90123456789', 'propria'),
    ('5f000000-0000-4000-8400-000000000010', v_tenant, 'Gustavo Reis', '11988887710', '01234567891', 'propria');

  insert into public.vehicles (id, tenant_id, plate, type, brand, model, manufacture_year, renavam, ownership, city, state, driver_id) values
    (v_sfd, v_tenant, 'SFD4D44', 'CAVALO TRATOR', 'Scania', 'R 500', 2023, '45678901230', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000004'),
    (v_sfe, v_tenant, 'SFE5E55', 'CAVALO TRATOR', 'Volvo', 'FH 460', 2022, '45678901231', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000005'),
    (v_sff, v_tenant, 'SFF6F66', 'CAVALO TRATOR', 'DAF', 'XF 530', 2024, '45678901232', 'propria', 'Uberlândia', 'MG', '5f000000-0000-4000-8400-000000000006'),
    (v_sfg, v_tenant, 'SFG7G77', 'CAVALO TRATOR', 'Iveco', 'S-Way 480', 2023, '45678901233', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000007'),
    (v_sfh, v_tenant, 'SFH8H88', 'CAVALO TRATOR', 'Scania', 'G 410', 2021, '45678901234', 'propria', 'Santos', 'SP', '5f000000-0000-4000-8400-000000000008'),
    (v_sfi, v_tenant, 'SFI9I99', 'CAVALO TRATOR', 'Volvo', 'FH 540', 2022, '45678901235', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000009'),
    (v_sfj, v_tenant, 'SFJ0J00', 'CAVALO TRATOR', 'Mercedes-Benz', 'Actros 2548', 2021, '45678901236', 'propria', 'Uberlândia', 'MG', '5f000000-0000-4000-8400-000000000010');

  insert into public.trailers (id, tenant_id, identifier, type, implement_type, implement_model, renavam, ownership, vehicle_id) values
    ('5f000000-0000-4000-8600-000000000004', v_tenant, 'SFR4E44', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia', '56789012340', 'propria', v_sfd),
    ('5f000000-0000-4000-8600-000000000005', v_tenant, 'SFR5E55', 'IMPLEMENTO', 'Caçamba basculante', 'Basculante 3 eixos', '56789012341', 'propria', v_sfe),
    ('5f000000-0000-4000-8600-000000000006', v_tenant, 'SFR6E66', 'IMPLEMENTO', 'Carreta graneleira', 'Bitrem', '56789012342', 'propria', v_sff),
    ('5f000000-0000-4000-8600-000000000007', v_tenant, 'TRR7F77', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia', '56789012343', 'terceiro', v_sfg),
    ('5f000000-0000-4000-8600-000000000008', v_tenant, 'SFR8E88', 'IMPLEMENTO', 'Caçamba basculante', 'Basculante 3 eixos', '56789012344', 'propria', v_sfh),
    ('5f000000-0000-4000-8600-000000000009', v_tenant, 'SFR9E99', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia', '56789012345', 'propria', v_sfi),
    ('5f000000-0000-4000-8600-000000000010', v_tenant, 'SFR0E00', 'IMPLEMENTO', 'Carreta graneleira', 'Bitrem', '56789012346', 'propria', v_sfj);

  update public.vehicles v set trailer_id = t.id
  from public.trailers t
  where t.vehicle_id = v.id and v.id in (v_sfd, v_sfe, v_sff, v_sfg, v_sfh, v_sfi, v_sfj);
  update public.drivers d set vehicle_id = v.id
  from public.vehicles v
  where v.driver_id = d.id and v.id in (v_sfd, v_sfe, v_sff, v_sfg, v_sfh, v_sfi, v_sfj);

  -- Fretes de ANTES do SmartFlow (modulo desligado) --------------------------------------------
  perform pg_temp.login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', false, v_platform);
  perform pg_temp.login(v_owner);

  -- SFI9I99: nota aprovada, aguardando CT-e (coluna "Aguardando CT-e/MDF-e" do quadro de hoje).
  perform public.link_vehicle_operation(v_sfi, '5f000000-0000-4000-8400-000000000009',
    '5f000000-0000-4000-8600-000000000009', array['5f000000-0000-4000-8600-000000000009'::uuid],
    v_s1, v_r1, v_p1, 12500, 'CIF', 30, 'fixed', null);
  perform pg_temp.stage(v_sfi, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfi, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  v_nota := pg_temp.nota(v_sfi, 'nf-sfi9i99.pdf');
  perform pg_temp.stage(v_sfi, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.stage(v_sfi, 'aguardando-cte', 'NOTA_APROVADA_AG_CTE', 'Nota aprovada pela expedição.');

  -- SFJ0J00: carregado, aguardando a nota (coluna "Carregamento" do quadro de hoje).
  perform public.link_vehicle_operation(v_sfj, '5f000000-0000-4000-8400-000000000010',
    '5f000000-0000-4000-8600-000000000010', array['5f000000-0000-4000-8600-000000000010'::uuid],
    v_s2, v_r2, v_p2, 9800, 'FOB', 28, 'fixed', null);
  perform pg_temp.stage(v_sfj, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfj, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');

  -- TRC4D44: tudo de terceiro, nota em conferencia.
  perform public.link_vehicle_operation(v_trc, '5f000000-0000-4000-8400-000000000003',
    '5f000000-0000-4000-8600-000000000003', array['5f000000-0000-4000-8600-000000000003'::uuid],
    v_s1, v_r2, v_p1, 11200, 'CIF', 30, 'fixed', null);
  perform pg_temp.stage(v_trc, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_trc, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  perform pg_temp.nota(v_trc, 'nf-trc4d44.pdf');
  perform pg_temp.stage(v_trc, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');

  -- Liga o SmartFlow: os tres fretes ativos ganham classificacao e microstatus (carga inicial).
  perform pg_temp.login(null);
  perform public.master_set_tenant_module(v_tenant, 'smartflow_docs', true, v_platform);
  perform pg_temp.login(v_owner);

  -- Fretes que ja nascem com o SmartFlow -------------------------------------------------------
  -- SFB2B22: carregado, aguardando a nota (o cenario anexa pela tela).
  perform public.link_vehicle_operation(v_sfb, '5f000000-0000-4000-8400-000000000002',
    '5f000000-0000-4000-8600-000000000002', array['5f000000-0000-4000-8600-000000000002'::uuid],
    v_s1, v_r1, v_p1, 13400, 'CIF', 30, 'fixed', null);
  perform pg_temp.stage(v_sfb, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfb, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');

  -- SFE5E55: em rota para carregar.
  perform public.link_vehicle_operation(v_sfe, '5f000000-0000-4000-8400-000000000005',
    '5f000000-0000-4000-8600-000000000005', array['5f000000-0000-4000-8600-000000000005'::uuid],
    v_s2, v_r1, v_p2, 8700, 'FOB', 28, 'fixed', null);
  perform pg_temp.stage(v_sfe, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');

  -- SFD4D44: nota aprovada; CT-e enviado e rejeitado pela SEFAZ.
  perform public.link_vehicle_operation(v_sfd, '5f000000-0000-4000-8400-000000000004',
    '5f000000-0000-4000-8600-000000000004', array['5f000000-0000-4000-8600-000000000004'::uuid],
    v_s1, v_r1, v_p1, 12900, 'CIF', 30, 'fixed', null);
  perform pg_temp.stage(v_sfd, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfd, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  v_nota := pg_temp.nota(v_sfd, 'nf-sfd4d44.pdf');
  perform pg_temp.stage(v_sfd, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.stage(v_sfd, 'aguardando-cte', 'NOTA_APROVADA_AG_CTE', 'Nota aprovada pela expedição.');
  perform pg_temp.integration('Simulador Focus NF');
  v_doc := pg_temp.fiscal(v_sfd, 'cte', 'processando', 'CTE' || replace(pg_temp.freight(v_sfd)::text, '-', '') || '1');
  update public.freight_fiscal_documents
  set status = 'rejeitado', last_error_code = '539', last_error_kind = 'negocio',
      last_error_message = 'Rejeição: Duplicidade de CT-e [nRec:351000000012345]'
  where id = v_doc;
  perform pg_temp.login(v_owner);

  -- SFF6F66: CT-e, CIOT e MDF-e autorizados; falta o motorista confirmar.
  perform public.link_vehicle_operation(v_sff, '5f000000-0000-4000-8400-000000000006',
    '5f000000-0000-4000-8600-000000000006', array['5f000000-0000-4000-8600-000000000006'::uuid],
    v_s2, v_r2, v_p2, 15200, 'FOB', 28, 'fixed', null);
  perform pg_temp.stage(v_sff, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sff, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  v_nota := pg_temp.nota(v_sff, 'nf-sff6f66.pdf');
  perform pg_temp.stage(v_sff, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.stage(v_sff, 'aguardando-cte', 'NOTA_APROVADA_AG_CTE', 'Nota aprovada pela expedição.');
  perform pg_temp.integration('Simulador Focus NF');
  v_doc := pg_temp.fiscal(v_sff, 'cte', 'processando', 'CTE' || replace(pg_temp.freight(v_sff)::text, '-', '') || '1');
  update public.freight_fiscal_documents
  set status = 'autorizado', number = '1201', series = '1', access_key = pg_temp.key('57', 1201, '3'),
      protocol = '135260000001201', authorized_at = clock_timestamp(),
      xml_storage_path = v_tenant || '/fixture/cte-1201.xml', pdf_storage_path = v_tenant || '/fixture/dacte-1201.pdf'
  where id = v_doc;
  perform pg_temp.integration('Simulador ANTT');
  v_doc := pg_temp.fiscal(v_sff, 'ciot', 'processando', 'CIOT' || replace(pg_temp.freight(v_sff)::text, '-', '') || '1', 'antt');
  update public.freight_fiscal_documents
  set status = 'gerado', ciot_code = '260000012010', protocol = 'ANTT2612001201', authorized_at = clock_timestamp()
  where id = v_doc;
  perform pg_temp.integration('Simulador Focus NF');
  v_doc := pg_temp.fiscal(v_sff, 'mdfe', 'processando', 'MDFE' || replace(pg_temp.freight(v_sff)::text, '-', '') || '1');
  update public.freight_fiscal_documents
  set status = 'autorizado', number = '301', series = '1', access_key = pg_temp.key('58', 301, '7'),
      protocol = '935260000000301', authorized_at = clock_timestamp(),
      xml_storage_path = v_tenant || '/fixture/mdfe-301.xml', pdf_storage_path = v_tenant || '/fixture/damdfe-301.pdf'
  where id = v_doc;
  perform pg_temp.login(v_owner);
  perform pg_temp.stage(v_sff, 'aguardando-confirmacao', 'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA', 'Documentos enviados ao motorista.');

  -- SFG7G77: implemento de terceiro; nota aprovada, CT-e pendente.
  perform public.link_vehicle_operation(v_sfg, '5f000000-0000-4000-8400-000000000007',
    '5f000000-0000-4000-8600-000000000007', array['5f000000-0000-4000-8600-000000000007'::uuid],
    v_s1, v_r2, v_p1, 11800, 'CIF', 30, 'fixed', null);
  perform pg_temp.stage(v_sfg, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfg, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  v_nota := pg_temp.nota(v_sfg, 'nf-sfg7g77.pdf');
  perform pg_temp.stage(v_sfg, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.stage(v_sfg, 'aguardando-cte', 'NOTA_APROVADA_AG_CTE', 'Nota aprovada pela expedição.');

  -- SFH8H88: motorista de terceiro; documentacao concluida e em rota de entrega.
  perform public.link_vehicle_operation(v_sfh, '5f000000-0000-4000-8400-000000000008',
    '5f000000-0000-4000-8600-000000000008', array['5f000000-0000-4000-8600-000000000008'::uuid],
    v_s2, v_r1, v_p2, 10400, 'FOB', 28, 'fixed', null);
  perform pg_temp.stage(v_sfh, 'rota-carregar', 'EM_ROTA_CARREGAR', 'Motorista saiu para carregar.');
  perform pg_temp.stage(v_sfh, 'parado-aguardando-carga', 'AGUARDANDO_NOTA', 'Carregamento concluído.');
  v_nota := pg_temp.nota(v_sfh, 'nf-sfh8h88.pdf');
  perform pg_temp.stage(v_sfh, 'parado-aguardando-carga', 'NOTA_EM_CONFERENCIA', 'Nota anexada para conferência.');
  update public.freight_documents set status = 'aprovado' where id = v_nota;
  perform pg_temp.stage(v_sfh, 'aguardando-cte', 'NOTA_APROVADA_AG_CTE', 'Nota aprovada pela expedição.');
  perform pg_temp.integration('Simulador Focus NF');
  v_doc := pg_temp.fiscal(v_sfh, 'cte', 'processando', 'CTE' || replace(pg_temp.freight(v_sfh)::text, '-', '') || '1');
  update public.freight_fiscal_documents
  set status = 'autorizado', number = '1188', series = '1', access_key = pg_temp.key('57', 1188, '9'),
      protocol = '135260000001188', authorized_at = clock_timestamp()
  where id = v_doc;
  -- CIOT de terceiro: a expedicao registra o CIOT da IPEF a mao (U2).
  perform pg_temp.login(v_owner);
  insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
    environment, reference, ciot_code, authorized_at, pdf_storage_path, metadata)
  values (v_tenant, pg_temp.freight(v_sfh), 'ciot', 'gerado', 'ipef', 'homologacao',
    'CIOT' || replace(pg_temp.freight(v_sfh)::text, '-', '') || '1', '260000011880',
    clock_timestamp(), v_tenant || '/fixture/comprovante-ciot-ipef.pdf',
    jsonb_build_object('arquivo', 'comprovante-ciot-ipef.pdf'));
  perform pg_temp.integration('Simulador Focus NF');
  v_doc := pg_temp.fiscal(v_sfh, 'mdfe', 'processando', 'MDFE' || replace(pg_temp.freight(v_sfh)::text, '-', '') || '1');
  update public.freight_fiscal_documents
  set status = 'autorizado', number = '298', series = '1', access_key = pg_temp.key('58', 298, '1'),
      protocol = '935260000000298', authorized_at = clock_timestamp()
  where id = v_doc;
  perform pg_temp.login(v_owner);
  perform pg_temp.stage(v_sfh, 'aguardando-confirmacao', 'CTE_GERADA_AG_CONFIRMACAO_MOTORISTA', 'Documentos enviados ao motorista.');
  perform pg_temp.driver('Diego Almeida');
  update public.freight_smartflow set driver_confirmed_at = clock_timestamp()
  where freight_id = pg_temp.freight(v_sfh);
  perform pg_temp.login(v_owner);
  -- Onda 7 (D76): a saida para a entrega passa pela regra de liberacao. Este frete representa uma
  -- viagem que ja saiu (sem os PDFs do CT-e e do MDF-e, o pacote nao sai): o dono libera por
  -- excecao, o caminho oficial com pendencia. O pacote e a liberacao sao testados na Onda 7.
  update public.freight_smartflow s
  set release_override = jsonb_build_object(
    'at', now(), 'by', v_owner, 'byLabel', 'Carga de teste',
    'reason', 'Viagem anterior à regra de liberação (carga de teste)',
    'codes', coalesce((select jsonb_agg(b ->> 'code')
      from jsonb_array_elements(private.smartflow_release_blockers(s.freight_id)) b), '[]'::jsonb),
    'expiresAt', now() + interval '1 hour')
  where s.freight_id = pg_temp.freight(v_sfh)
    and jsonb_array_length(private.smartflow_release_blockers(s.freight_id)) > 0;
  perform pg_temp.stage(v_sfh, 'rota-descarregar', 'EM_ROTA_ENTREGA', 'Motorista confirmou os documentos e saiu para entregar.');
end;
$$;

commit;
