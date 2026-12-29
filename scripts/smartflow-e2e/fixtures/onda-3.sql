-- Onda 3 do SmartFlow: o que a conferencia das NF-e (demandas 08 e 09) e o rascunho dos
-- documentos (demanda 10) precisam alem de fixtures/onda-1.sql e fixtures/onda-2.sql, que rodam
-- antes. Dados FICTICIOS.
--
--   Mineradora Vale do Sul (remetente de SFB2B22, SFI9I99 e TRC4D44): endereco fiscal completo,
--   para o rascunho mostrar os dados que vem do cadastro. A Construtora Pilar continua com a
--   cidade errada do onda-2.sql ("Curitba"): o rascunho mostra o municipio faltando.
--   SFI9I99: aliquota de ICMS da rota (12%), para o rascunho do CT-e sugerir o ICMS.
--
-- As NF-e (XML, PDF e foto) entram pela tela, no cenario; o reenvio do motorista e simulado como o
-- App Motorista grava (freight_documents), no cenario.

begin;

update public.senders
set address = 'Rodovia Raposo Tavares',
    address_number = 'km 92',
    address_district = 'Distrito Industrial',
    postal_code = '18087000',
    ibge_city_code = '3552205',
    state_registration = '798765432110',
    phone = '1532345678'
where id = '5f000000-0000-4000-8100-000000000001';

update public.freights
set freight_tax_rate = 12, freight_tax_rule_source = 'manual', origin_uf = 'SP', destination_uf = 'PR'
where id = (select current_freight_id from public.vehicles where plate = 'SFI9I99');

commit;
