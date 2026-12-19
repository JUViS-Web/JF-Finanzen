create or replace function public.jff_get_organization_context()
returns jsonb language sql stable security definer set search_path='' as $$
 select case when o.id is null then null else jsonb_build_object('id',o.id,'name',o.name) end
 from public.jf_platform_organizations o
 where o.id=jff_private.current_organization_id()
 limit 1;
$$;
revoke all on function public.jff_get_organization_context() from public;
grant execute on function public.jff_get_organization_context() to authenticated;
