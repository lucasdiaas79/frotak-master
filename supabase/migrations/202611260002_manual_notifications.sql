-- Notificacao manual disparada pela equipe FrotaK no Master: gera um aviso imediato para os
-- usuarios ativos da(s) transportadora(s), com envio ao Windows pendente (push_status = 'pending').
begin;

create or replace function public.master_emit_manual_notification(
  p_tenant uuid,
  p_title text,
  p_body text,
  p_link_path text default '/notificacoes'
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_title text := left(btrim(coalesce(p_title, '')), 140);
  v_body text := left(btrim(coalesce(p_body, '')), 500);
  v_link text := case
    when p_link_path ~ '^/[A-Za-z0-9/_.=&%-]*$' and p_link_path !~ '^//' then p_link_path
    else '/notificacoes'
  end;
  v_count integer;
begin
  if v_body = '' then
    raise exception 'Informe o texto da notificacao.' using errcode = '22023';
  end if;
  if v_title = '' then
    v_title := 'Comunicado FrotaK';
  end if;

  insert into public.notifications (
    tenant_id, user_id, rule_id, title, body, link_path, source, push_status
  )
  select
    t.id,
    r.user_id,
    null,
    v_title,
    v_body,
    v_link,
    'manual',
    'pending'
  from public.tenants t
  cross join lateral private.notification_recipients(t.id, '{}'::text[]) r
  where (p_tenant is null or t.id = p_tenant)
    and t.status in ('active', 'trial');

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.master_emit_manual_notification(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.master_emit_manual_notification(uuid, text, text, text) to service_role;

commit;
