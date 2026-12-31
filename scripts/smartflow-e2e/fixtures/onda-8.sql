-- Onda 8 do SmartFlow: o que a operacao (demandas 41 a 46) precisa alem de fixtures/onda-1.sql a
-- onda-6.sql e do setup da Onda 7, que rodam antes. Dados FICTICIOS (CPF com digito valido, de
-- ninguem).
--
--   GRP1G11 e GRP2G22  frota propria, com motorista e carreta: o cenario cria pela tela um frete em
--                      grupo para os dois (cada caminhao com o proprio frete, demanda 41)
--   LNG1L11            frota propria, com motorista e carreta: o cenario cria pela tela um tiro
--                      longo de tres trechos (demanda 42)
--   SFA1A11            o caminhao do ponta a ponta: o cenario cria pela tela, depois de ligar o
--                      SmartFlow, um frete que passa por NF-e, CT-e, CIOT, MDF-e, pacote, App
--                      Motorista e liberacao. Aqui ganha o que o CIOT e o MDF-e leem do cadastro
--                      (eixos, tara, rodado, carroceria, UF) e o CPF do motorista Carlos Pereira.
--
-- Os fretes nascem pela tela, no cenario; aqui so os cadastros.

begin;

do $$
declare
  v_tenant uuid;
begin
  select id into v_tenant from public.tenants where slug = 'sf-teste';

  insert into public.drivers (id, tenant_id, name, phone, cnh, cpf, ownership) values
    ('5f000000-0000-4000-8400-000000000011', v_tenant, 'Lucas Prado', '11988887711', '11223344556', '48219357673', 'propria'),
    ('5f000000-0000-4000-8400-000000000012', v_tenant, 'Rafael Dias', '11988887712', '22334455667', '73504826126', 'propria'),
    ('5f000000-0000-4000-8400-000000000013', v_tenant, 'Tiago Moura', '11988887713', '33445566778', '16039584793', 'propria');

  insert into public.vehicles (id, tenant_id, plate, type, brand, model, manufacture_year, renavam, ownership,
    city, state, driver_id, tare_kg, wheel_type, body_type, license_uf, axles) values
    ('5f000000-0000-4000-8500-000000000012', v_tenant, 'GRP1G11', 'CAVALO TRATOR', 'Scania', 'R 450', 2023,
      '78901234561', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000011', 9100, '03', '00', 'SP', 3),
    ('5f000000-0000-4000-8500-000000000013', v_tenant, 'GRP2G22', 'CAVALO TRATOR', 'Volvo', 'FH 460', 2022,
      '78901234562', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000012', 9150, '03', '00', 'SP', 3),
    ('5f000000-0000-4000-8500-000000000014', v_tenant, 'LNG1L11', 'CAVALO TRATOR', 'DAF', 'XF 480', 2024,
      '78901234563', 'propria', 'Sorocaba', 'SP', '5f000000-0000-4000-8400-000000000013', 9300, '03', '00', 'SP', 3);

  insert into public.trailers (id, tenant_id, identifier, type, implement_type, implement_model, renavam, ownership,
    vehicle_id, tare_kg, capacity_kg, body_type, license_uf, axles) values
    ('5f000000-0000-4000-8600-000000000011', v_tenant, 'GRR1E11', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia',
      '67890123451', 'propria', '5f000000-0000-4000-8500-000000000012', 8100, 37000, '03', 'SP', 2),
    ('5f000000-0000-4000-8600-000000000012', v_tenant, 'GRR2E22', 'IMPLEMENTO', 'Carreta graneleira', 'Vanderleia',
      '67890123452', 'propria', '5f000000-0000-4000-8500-000000000013', 8100, 37000, '03', 'SP', 2),
    ('5f000000-0000-4000-8600-000000000013', v_tenant, 'LNR3E33', 'IMPLEMENTO', 'Caçamba basculante', 'Basculante 3 eixos',
      '67890123453', 'propria', '5f000000-0000-4000-8500-000000000014', 8400, 35000, '03', 'SP', 2);

  update public.vehicles v set trailer_id = t.id
  from public.trailers t
  where t.vehicle_id = v.id and v.plate in ('GRP1G11', 'GRP2G22', 'LNG1L11');
  update public.drivers d set vehicle_id = v.id
  from public.vehicles v
  where v.driver_id = d.id and v.plate in ('GRP1G11', 'GRP2G22', 'LNG1L11');

  -- SFA1A11 (ponta a ponta): o que o CIOT e o MDF-e leem do cadastro.
  update public.vehicles
  set tare_kg = 9200, wheel_type = '03', body_type = '00', license_uf = 'SP', axles = 3
  where plate = 'SFA1A11';
  update public.trailers
  set tare_kg = 8100, capacity_kg = 37000, body_type = '03', license_uf = 'SP', axles = 2
  where identifier = 'SFR1E11';
  update public.drivers set cpf = '90361725434' where id = '5f000000-0000-4000-8400-000000000001';
end;
$$;

commit;
