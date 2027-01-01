-- SmartFlow documental (202701010001, D84): tabela oficial do piso minimo da ANTT, Portaria SUROC
-- nº 22/2026 sobre o Anexo II da Resolucao 5.867/2020. Confere a versao, as quatro tabelas, os
-- valores de conferencia, as celulas vazias, a impressao digital do gerador e que so migration
-- grava. Roda numa transacao e desfaz tudo.
begin;

do $$
declare
  v_version public.smartflow_piso_versions;
  v_count integer;
  v_digest text;
  v_table record;
  v_ran boolean;
begin
  -- 1. Versao oficial, vigencia e regra do retorno vazio (92% do CCD, art. 5º, § 6º).
  select * into v_version from public.smartflow_piso_versions where id = 'ANTT-SUROC-22-2026';
  if v_version.id is null then
    raise exception 'FALHA 1: versao ANTT-SUROC-22-2026 ausente';
  end if;
  if v_version.situacao <> 'oficial' or v_version.vigencia_inicio <> date '2026-09-30'
    or v_version.publicado_em <> date '2026-09-29'
    or (v_version.parametros ->> 'retornoVazioFator')::numeric <> 0.92
    or (v_version.parametros ->> 'precoDieselS10')::numeric <> 7.33
    or position('Portaria SUROC nº 22/2026' in v_version.norma) = 0
    or position('5.867/2020' in v_version.norma) = 0
    or position('Portaria SUROC nº 22/2026' in v_version.fonte) <> 1 then
    raise exception 'FALHA 1: versao %', to_jsonb(v_version);
  end if;

  -- 2. Quatro tabelas, os 12 tipos de carga em cada uma e os eixos da ANTT.
  for v_table in
    select t.tabela, t.esperado, count(c.*) as total, count(distinct c.tipo_carga) as tipos,
      bool_and(c.ccd > 0 and c.cc > 0) as positivos
    from (values ('A', 78), ('B', 58), ('C', 78), ('D', 58)) as t(tabela, esperado)
    left join public.smartflow_piso_coefficients c
      on c.version_id = 'ANTT-SUROC-22-2026' and c.tabela = t.tabela
    group by t.tabela, t.esperado
  loop
    if v_table.total <> v_table.esperado or v_table.tipos <> 12 or not v_table.positivos then
      raise exception 'FALHA 2: tabela % com % coeficientes e % tipos', v_table.tabela, v_table.total, v_table.tipos;
    end if;
  end loop;

  -- 3. Valores de conferencia: carga geral 3 e 6 eixos (fonte independente), granel solido 5 eixos
  --    nas tabelas A e C (o caminho do E2E) e uma linha com celulas vazias.
  select count(*) into v_count
  from public.smartflow_piso_coefficients c
  join (values
    ('A', 5, 3, 5.2177, 541.86),
    ('A', 5, 6, 7.5347, 671.93),
    ('A', 1, 5, 6.8548, 664.83),
    ('C', 1, 5, 5.8290, 229.64),
    ('A', 12, 9, 9.9531, 1052.26),
    ('B', 1, 4, 5.3538, 533.40)
  ) as e(tabela, tipo_carga, eixos, ccd, cc)
    on c.tabela = e.tabela and c.tipo_carga = e.tipo_carga and c.eixos = e.eixos
      and c.ccd = e.ccd and c.cc = e.cc
  where c.version_id = 'ANTT-SUROC-22-2026';
  if v_count <> 6 then
    raise exception 'FALHA 3: so % de 6 valores de conferencia batem', v_count;
  end if;

  -- 4. Celula vazia no anexo nao vira coeficiente: o TMS pede a confirmacao do operador.
  if exists (
    select 1 from public.smartflow_piso_coefficients
    where version_id = 'ANTT-SUROC-22-2026'
      and (tabela, tipo_carga, eixos) in (('A', 4, 2), ('A', 12, 7), ('B', 1, 2), ('C', 12, 2))
  ) then
    raise exception 'FALHA 4: coeficiente onde o anexo deixa a celula vazia';
  end if;

  -- 5. Mesma impressao digital que o gerador calculou a partir do texto oficial.
  select count(*), md5(string_agg(format('%s|%s|%s|%s|%s', tabela, tipo_carga, eixos, ccd, cc), ';'
      order by tabela, tipo_carga, eixos))
    into v_count, v_digest
    from public.smartflow_piso_coefficients where version_id = 'ANTT-SUROC-22-2026';
  if v_count <> 272 or v_digest <> '2e2b24b21967efaf9541d17a43a03633' then
    raise exception 'FALHA 5: % coeficientes, md5 %', v_count, v_digest;
  end if;

  -- 6. O usuario do sistema le a tabela, mas nao grava, nao muda e nao apaga (so migration grava).
  set local role authenticated;
  select count(*) into v_count from public.smartflow_piso_coefficients where version_id = 'ANTT-SUROC-22-2026';
  if v_count <> 272 then
    raise exception 'FALHA 6: usuario le % coeficientes', v_count;
  end if;
  begin
    v_ran := false;
    update public.smartflow_piso_coefficients set ccd = 0 where version_id = 'ANTT-SUROC-22-2026';
    v_ran := true;
    raise exception 'SF_SEM_ERRO';
  exception when others then
    if v_ran or sqlstate <> '42501' then
      raise exception 'FALHA 6: usuario mudou o coeficiente (%: %)', sqlstate, sqlerrm;
    end if;
  end;
  begin
    v_ran := false;
    delete from public.smartflow_piso_versions where id = 'ANTT-SUROC-22-2026';
    v_ran := true;
    raise exception 'SF_SEM_ERRO';
  exception when others then
    if v_ran or sqlstate <> '42501' then
      raise exception 'FALHA 6: usuario apagou a versao (%: %)', sqlstate, sqlerrm;
    end if;
  end;
  reset role;

  -- 7. Versoes oficiais nao se sobrepoem: cada tabela nova fecha a anterior na vespera.
  if exists (
    select 1
    from public.smartflow_piso_versions a
    join public.smartflow_piso_versions b on a.id < b.id
    where a.situacao = 'oficial' and b.situacao = 'oficial'
      and daterange(a.vigencia_inicio, a.vigencia_fim, '[]') && daterange(b.vigencia_inicio, b.vigencia_fim, '[]')
  ) then
    raise exception 'FALHA 7: duas versoes oficiais valem no mesmo dia';
  end if;
end;
$$;

rollback;
