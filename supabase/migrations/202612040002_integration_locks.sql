-- Trava por integracao usada pela sincronizacao da Sascar (acquire/release_integration_lock).
-- As funcoes e a tabela existem na producao antiga, vindas do projeto central-dias-main, mas nunca
-- entraram nesta sequencia: em banco novo (todos os clientes das VPS) a sincronizacao falhava ja no
-- primeiro passo. Onde as funcoes ja existem, nada muda.

begin;

create table if not exists public.integration_locks (
  key text primary key,
  locked_until timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.integration_locks enable row level security;
revoke all on table public.integration_locks from public, anon, authenticated;
grant select, insert, update, delete on table public.integration_locks to service_role;

do $$
begin
  if to_regprocedure('public.acquire_integration_lock(text, integer)') is null then
    execute $create$
      create function public.acquire_integration_lock(p_key text, p_ttl_seconds integer default 55)
      returns boolean
      language plpgsql
      security definer
      set search_path = public
      as $body$
      declare
        v_acquired boolean;
      begin
        -- Pega a trava se ela nao existe ou ja venceu; quem chega com a trava valendo recebe false.
        insert into public.integration_locks (key, locked_until, updated_at)
        values (p_key, now() + make_interval(secs => greatest(coalesce(p_ttl_seconds, 55), 1)), now())
        on conflict (key) do update
          set locked_until = excluded.locked_until, updated_at = now()
          where public.integration_locks.locked_until < now()
        returning true into v_acquired;
        return coalesce(v_acquired, false);
      end;
      $body$;
    $create$;
  end if;

  if to_regprocedure('public.release_integration_lock(text)') is null then
    execute $create$
      create function public.release_integration_lock(p_key text)
      returns void
      language sql
      security definer
      set search_path = public
      as $body$
        delete from public.integration_locks where key = p_key;
      $body$;
    $create$;
  end if;
end;
$$;

revoke all on function public.acquire_integration_lock(text, integer) from public, anon, authenticated;
revoke all on function public.release_integration_lock(text) from public, anon, authenticated;
grant execute on function public.acquire_integration_lock(text, integer) to service_role;
grant execute on function public.release_integration_lock(text) to service_role;

commit;
