alter table public.crm_enquiries add column last_follow_up_at timestamptz;

create function public.crm_log_follow_up(p_enquiry uuid,p_expected timestamptz,p_follow_up_on date,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; event_at timestamptz:=clock_timestamp();
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  if e.status in ('won','lost') then raise exception 'Reopen this enquiry to log a follow-up.' using errcode='22023'; end if;
  if length(coalesce(p_note,''))>1000 then raise exception 'Keep the note to 1,000 characters.' using errcode='22023'; end if;
  update public.crm_enquiries set last_follow_up_at=event_at,follow_up_on=p_follow_up_on,updated_at=event_at where id=p_enquiry;
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'follow_up_logged',
      jsonb_build_object('note',nullif(btrim(p_note),''),'nextDate',p_follow_up_on),event_at);
end $$;
revoke all on function public.crm_log_follow_up(uuid,timestamptz,date,text) from public,anon,authenticated;
grant execute on function public.crm_log_follow_up(uuid,timestamptz,date,text) to authenticated;

create or replace function public.crm_list(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer)
returns jsonb language sql stable set search_path='' as $$
  with people as materialized (
    select (person->>'id')::uuid as id,person->>'name' as name
    from jsonb_array_elements(public.crm_enquiry_assignees(p_org)) person where p_tab='enquiries'
  ), records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',person.name,
      'assignee_user_id',coalesce(e.assigned_user_id,m.user_id)) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e left join lateral (
      select m.user_id from public.workspace_members m where m.id=e.assigned_member_id and m.status='active' limit 1
    ) m on true
    left join people person on person.id=coalesce(e.assigned_user_id,m.user_id)
    where p_tab='enquiries' and e.organization_id=p_org and (p_workspace is null or e.workspace_id=p_workspace)
      and (p_status='' or e.status=p_status) and (p_assignee='' or (p_assignee='unassigned' and coalesce(e.assigned_user_id,m.user_id) is null)
      or (p_assignee='mine' and coalesce(e.assigned_user_id,m.user_id)=auth.uid()) or coalesce(e.assigned_user_id,m.user_id)::text=p_assignee or e.assigned_member_id::text=p_assignee)
      and (p_due is null or (e.follow_up_on<=p_due and e.status not in ('won','lost')))
      and strpos(lower(concat_ws(' ',e.title,e.name,e.company,e.email,e.phone,e.requirements,e.source)),lower(btrim(p_search)))>0
    union all
    select to_jsonb(c)||jsonb_build_object('email',t.email,'phone',t.phone,'contact_name',t.name),c.updated_at,c.id
    from public.crm_clients c left join public.crm_client_contacts l on l.client_id=c.id and l.is_primary
    left join public.crm_contacts t on t.id=l.contact_id
    where p_tab='clients' and c.organization_id=p_org and (strpos(lower(c.name),lower(btrim(p_search)))>0 or exists(
      select 1 from public.crm_client_contacts x join public.crm_contacts m on m.id=x.contact_id where x.client_id=c.id
      and strpos(lower(concat_ws(' ',m.name,m.email,m.phone)),lower(btrim(p_search)))>0))
  ), page as (select * from records order by sort_date desc,id limit 25 offset 25 * greatest(0,least(p_page,10000)))
  select jsonb_build_object('total',(select count(*) from records),'rows',coalesce((select jsonb_agg(row order by sort_date desc,id) from page),'[]'))
    || case when p_tab='enquiries' then jsonb_build_object('values',coalesce((
      select jsonb_agg(v order by v.currency) from (
        select row->>'currency' as currency,sum((row->>'estimated_value')::numeric) as amount
        from records where row->>'estimated_value' is not null group by row->>'currency'
      ) v
    ),'[]')) else '{}'::jsonb end
$$;
