-- Onda 2 do SmartFlow: o que o checklist de prontidao (demanda 07) e o Central (demandas 05 e 06)
-- precisam alem do fixtures/onda-1.sql, que roda antes. Dados FICTICIOS.
--
-- Os cadastros da Onda 1 sao como os de hoje: sem rua, bairro, CEP, tara, rodado, carroceria ou
-- proprietario, entao o checklist mostra o que falta. Mais dois dados antigos errados, para ele
-- mostrar tambem o que esta invalido (o banco so confere o formato ao gravar; o digito
-- verificador e o municipio sao conferidos pelo checklist):
--   Construtora Pilar (destinataria do SFI9I99): cidade "Curitba", fora da tabela do IBGE
--   Felipe Nunes (motorista do SFI9I99): CPF 123.456.789-00, digito verificador errado
--
-- E um usuario do Master so de consulta (papel support), para conferir que ele ve a aba Fiscal
-- sem poder gravar nada. Senha igual a dos outros usuarios locais.

begin;

do $$
declare
  v_support constant uuid := '5f000000-0000-4000-8000-000000000002';
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    phone_change, phone_change_token, email_change_token_current, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_support, 'authenticated', 'authenticated',
    'consulta@smartflow.test', crypt('SmartFlow#2026', gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', 'Consulta FrotaK'), now(), now(),
    '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (
    id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_support::text, v_support,
    jsonb_build_object('sub', v_support::text, 'email', 'consulta@smartflow.test', 'email_verified', true),
    'email', now(), now(), now()
  );
  insert into public.platform_users (user_id, platform_role, active)
  values (v_support, 'support', true);

  update public.recipients set city = 'Curitba'
  where id = '5f000000-0000-4000-8200-000000000001';
  update public.drivers set cpf = '12345678900'
  where id = '5f000000-0000-4000-8400-000000000009';
end $$;

commit;
