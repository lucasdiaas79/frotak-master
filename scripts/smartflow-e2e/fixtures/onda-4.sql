-- Onda 4 do SmartFlow: o que o CT-e (demandas 11 a 19) precisa alem de fixtures/onda-1.sql,
-- onda-2.sql e onda-3.sql, que rodam antes. Dados FICTICIOS.
--
--   Ceramica Horizonte (remetente do SFJ0J00) e Distribuidora Litoral (destinataria do SFG7G77 e
--   do SFJ0J00): endereco fiscal completo, como o da Mineradora no onda-3.sql.
--   SFD4D44, SFG7G77 e SFJ0J00: aliquota de ICMS da rota, como o SFI9I99 no onda-3.sql.
--
-- A Construtora Pilar continua com a cidade errada ("Curitba"): no SFI9I99 a conferencia do CT-e
-- mostra o municipio de fim faltando e o "Preencher" leva ao campo. As NF-e em XML entram pelo
-- setup do cenario (arquivo de verdade no armazenamento e a mesma conferencia da tela).

begin;

update public.senders
set address = 'Avenida Joao Naves de Avila',
    address_number = '3200',
    address_district = 'Santa Monica',
    postal_code = '38408100',
    ibge_city_code = '3170206',
    state_registration = '0623456780012',
    phone = '3432345678'
where id = '5f000000-0000-4000-8100-000000000002';

update public.recipients
set address = 'Rua do Porto',
    address_number = '410',
    address_district = 'Valongo',
    postal_code = '11010030',
    ibge_city_code = '3548500',
    state_registration = '633123456114',
    phone = '1332345678'
where id = '5f000000-0000-4000-8200-000000000002';

update public.freights
set freight_tax_rate = 12, freight_tax_rule_source = 'manual', origin_uf = 'SP', destination_uf = 'PR'
where id = (select current_freight_id from public.vehicles where plate = 'SFD4D44');

update public.freights
set freight_tax_rate = 12, freight_tax_rule_source = 'manual', origin_uf = 'SP', destination_uf = 'SP'
where id = (select current_freight_id from public.vehicles where plate = 'SFG7G77');

update public.freights
set freight_tax_rate = 12, freight_tax_rule_source = 'manual', origin_uf = 'MG', destination_uf = 'SP'
where id = (select current_freight_id from public.vehicles where plate = 'SFJ0J00');

commit;
