-- Onda 5 do SmartFlow: o que o CIOT (demandas 20 a 29) precisa alem de fixtures/onda-1.sql a
-- onda-4.sql, que rodam antes. Dados FICTICIOS.
--
--   Eixos dos cavalos e das carretas dos fretes do CIOT direto: a composicao de 5 eixos escolhe o
--   coeficiente do piso. O SFR9E99 (carreta do SFI9I99) fica fora da frota do transportador no
--   simulador da ANTT: a validacao mostra o bloqueio B15.
--   Versao de TESTE da tabela do piso minimo (TESTE-E2E): coeficientes inventados, so valem fora
--   da producao (a producao so usa versao oficial, D57). Tabela A (lotacao) e C (alto desempenho)
--   para granel solido (tipo 1) e carga geral (tipo 5). Comeca hoje (Brasilia) para ficar a frente
--   da tabela oficial da ANTT (D84), que comeca antes: na homologacao vale a de inicio mais recente.
--   O cenario tms-ciot-piso tira a de teste da vigencia por um momento para conferir a oficial.
--
-- Os campos do CIOT que nao vem do cadastro (fim previsto, distancia, natureza, pagamento) entram
-- pelo setup do cenario no rascunho, como o operador digitaria (smartflow_set_draft_field).

begin;

update public.vehicles set axles = 3
where plate in ('SFB2B22', 'SFD4D44', 'SFE5E55', 'SFI9I99', 'SFJ0J00');

update public.trailers set axles = 2
where identifier in ('SFR2E22', 'SFR4E44', 'SFR5E55', 'SFR9E99', 'SFR0E00');

delete from public.smartflow_piso_versions where id = 'TESTE-E2E';

insert into public.smartflow_piso_versions
  (id, norma, situacao, vigencia_inicio, vigencia_fim, fonte, publicado_em, parametros, observacao)
values
  ('TESTE-E2E', 'Tabela de teste do E2E (sem valor legal)', 'teste',
   (now() at time zone 'America/Sao_Paulo')::date, null,
   'Coeficientes inventados para o teste do SmartFlow', date '2026-01-01',
   '{"retornoVazioFator": 0.92}'::jsonb,
   'So para o ambiente de teste: a producao ignora versao de teste.');

insert into public.smartflow_piso_coefficients (version_id, tabela, tipo_carga, eixos, ccd, cc)
values
  ('TESTE-E2E', 'A', 1, 5, 6.0000, 600.00),
  ('TESTE-E2E', 'A', 1, 6, 6.5000, 650.00),
  ('TESTE-E2E', 'A', 5, 5, 6.2000, 610.00),
  ('TESTE-E2E', 'C', 1, 5, 4.5000, 450.00),
  ('TESTE-E2E', 'C', 5, 5, 4.7000, 460.00);

commit;
