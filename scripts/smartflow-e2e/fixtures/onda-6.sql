-- Onda 6 do SmartFlow: o que o MDF-e (demandas 30 a 36) precisa alem de fixtures/onda-1.sql a
-- onda-5.sql, que rodam antes. Dados FICTICIOS (CPF e CNPJ com digito valido, de ninguem).
--
--   Dados do veiculo que o MDF-e leva (tara, capacidade, rodado, carroceria e UF de licenciamento)
--   dos cavalos e das carretas dos fretes do MDF-e. A carreta SFR9E99 (do SFI9I99) fica sem tara e
--   sem capacidade: a conferencia mostra o que falta e o "Preencher" leva ao campo.
--   CPF dos motoristas. O Felipe Nunes (SFI9I99) continua com o CPF errado do onda-2.sql.
--   Proprietarios de terceiro (fleet_owners):
--     Joao Terceiro, TAC dono do cavalo TRC4D44 e da carreta TRR3F33, sem inscricao estadual
--     (vai "ISENTO", D69);
--     Locadora Rodocargas, dona da carreta TRR7F77 (do SFG7G77), com a inscricao "12": o banco
--     aceita o formato, a SEFAZ rejeita (580) e o cenario corrige no cadastro.
--
-- CT-e autorizado, CIOT gerado e as NF-e em XML entram pelo setup do cenario (scenarios/onda-6.mjs).

begin;

update public.vehicles
set tare_kg = 9200, wheel_type = '03', body_type = '00', license_uf = 'SP'
where plate in ('SFD4D44', 'SFE5E55', 'SFG7G77', 'SFI9I99', 'TRC4D44');

update public.vehicles
set tare_kg = 9400, wheel_type = '03', body_type = '00', license_uf = 'MG'
where plate = 'SFJ0J00';

update public.trailers
set tare_kg = 8100, capacity_kg = 37000, body_type = '03', license_uf = 'SP'
where identifier in ('SFR4E44', 'SFR5E55', 'TRR7F77', 'TRR3F33');

update public.trailers
set tare_kg = 8300, capacity_kg = 36000, body_type = '03', license_uf = 'MG'
where identifier = 'SFR0E00';

update public.trailers
set tare_kg = null, capacity_kg = null, body_type = '03', license_uf = 'SP'
where identifier = 'SFR9E99';

update public.drivers set cpf = '41830655264' where id = '5f000000-0000-4000-8400-000000000004';
update public.drivers set cpf = '73155429810' where id = '5f000000-0000-4000-8400-000000000005';
update public.drivers set cpf = '28601344925' where id = '5f000000-0000-4000-8400-000000000007';
update public.drivers set cpf = '60485117797' where id = '5f000000-0000-4000-8400-000000000010';
update public.drivers set cpf = '91537264052' where id = '5f000000-0000-4000-8400-000000000003';

insert into public.fleet_owners (id, tenant_id, tax_id, name, rntrc, state_registration, uf, owner_kind)
select v.id, t.id, v.tax_id, v.name, v.rntrc, v.ie, v.uf, v.kind
from public.tenants t
cross join (values
  ('5f000000-0000-4000-8700-000000000001'::uuid, '91537264052', 'João Terceiro', '087654321', null, 'SP', 'tac_independente'),
  ('5f000000-0000-4000-8700-000000000002'::uuid, '58361472000150', 'Locadora Rodocargas Ltda', '076543210', '12', 'SP', 'outros')
) as v(id, tax_id, name, rntrc, ie, uf, kind)
where t.slug = 'sf-teste'
on conflict (id) do update
set tax_id = excluded.tax_id, name = excluded.name, rntrc = excluded.rntrc,
    state_registration = excluded.state_registration, uf = excluded.uf, owner_kind = excluded.owner_kind;

update public.vehicles set owner_id = '5f000000-0000-4000-8700-000000000001' where plate = 'TRC4D44';
update public.trailers set owner_id = '5f000000-0000-4000-8700-000000000001' where identifier = 'TRR3F33';
update public.trailers set owner_id = '5f000000-0000-4000-8700-000000000002' where identifier = 'TRR7F77';

commit;
