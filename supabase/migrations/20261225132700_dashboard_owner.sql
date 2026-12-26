create or replace function public.is_dashboard_owner()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $function$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'dashboard_owner', 'false') = 'true'
$function$;

revoke all on function public.is_dashboard_owner() from public;
grant execute on function public.is_dashboard_owner() to authenticated;
