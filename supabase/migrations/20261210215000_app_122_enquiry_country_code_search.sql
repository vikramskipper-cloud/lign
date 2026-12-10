-- Search legacy Indian mobile numbers with an explicit country-code query
-- while leaving the stored phone and the organisation's region untouched.
create function public.crm_enquiry_phone_matches(p_phone text,p_digits text,p_explicit_country boolean,p_legacy_indian boolean)
returns boolean language sql immutable set search_path='' as $$
  with phone as (
    select regexp_replace(split_part(lower(trim(coalesce(p_phone,''))),' ext. ',1),'[^0-9]','','g') as digits,
      starts_with(trim(coalesce(p_phone,'')),'+') as has_country
  )
  select p_digits<>'' and (
    case when p_explicit_country then starts_with(digits,p_digits) and ((has_country and length(digits)>=7) or length(digits)>=11)
      else length(p_digits)>=3 and strpos(digits,p_digits)>0 end
    or (p_legacy_indian and not has_country and digits ~ '^0?[6-9][0-9]{9}$'
      and starts_with(p_digits,'91') and (p_explicit_country or length(p_digits)=12)
      and starts_with('91'||right(digits,10),p_digits))
  ) from phone
$$;

revoke all on function public.crm_enquiry_phone_matches(text,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.crm_enquiry_phone_matches(text,text,boolean,boolean) to authenticated,service_role;

create or replace function public.crm_list_filtered(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer,p_sources text[])
returns jsonb language sql stable set search_path='' as $$
  with studio as (
    select coalesce(settings#>>'{regional,timeZone}','') in ('','UTC','Asia/Kolkata','Asia/Calcutta')
      and coalesce(settings#>>'{regional,currency}','') in ('','INR') as allow_legacy_indian
    from public.organizations where id=p_org
  ), people as materialized (
    select (person->>'id')::uuid as id,person->>'name' as name
    from jsonb_array_elements(public.crm_enquiry_assignees(p_org)) person where p_tab='enquiries'
  ), search as (
    select lower(trim(coalesce(p_search,''))) as raw,
      trim(regexp_replace(lower(coalesce(p_search,'')),'[^[:alnum:]]+',' ','g')) as words,
      regexp_replace(coalesce(p_search,''),'[^0-9]','','g') as digits,
      lower(trim(coalesce(p_search,''))) ~ '^\+?[0-9 ().-]+$' as is_phone
  ), records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',person.name,
      'assignee_user_id',coalesce(e.assigned_user_id,m.user_id)) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e left join lateral (
      select m.user_id from public.workspace_members m where m.id=e.assigned_member_id and m.status='active' limit 1
    ) m on true
    left join people person on person.id=coalesce(e.assigned_user_id,m.user_id)
    left join public.crm_client_contacts primary_contact
      on primary_contact.client_id=e.client_id and primary_contact.is_primary and e.contact_id is null and e.email is null
    left join public.crm_contacts contact on contact.id=coalesce(e.contact_id,primary_contact.contact_id)
      and contact.organization_id=e.organization_id
    left join public.crm_clients client on client.id=e.client_id and client.organization_id=e.organization_id
    cross join search
    cross join lateral (select lower(concat_ws(' ',e.title,e.name,e.company,e.email,e.phone,e.requirements,
      e.intake_location,e.source,client.name,contact.name,contact.email,contact.phone)) as searchable) match_text
    where p_tab='enquiries' and e.organization_id=p_org and (p_workspace is null or e.workspace_id=p_workspace)
      and (p_status='' or e.status=p_status) and (p_assignee='' or (p_assignee='unassigned' and coalesce(e.assigned_user_id,m.user_id) is null)
      or (p_assignee in ('mine','me') and coalesce(e.assigned_user_id,m.user_id)=auth.uid()) or coalesce(e.assigned_user_id,m.user_id)::text=p_assignee or e.assigned_member_id::text=p_assignee)
      and (coalesce(cardinality(p_sources),0)=0 or
        (case when e.source='form' then 'website'
              when e.source in ('call','email','whatsapp','referral','walk_in','website') then e.source
              else 'other' end)=any(p_sources))
      and (p_due is null or (e.follow_up_on<=p_due and e.status not in ('won','lost')))
      and (
        ((not search.is_phone or not starts_with(search.raw,'+'))
          and (strpos(match_text.searchable,search.raw)>0
            or (search.words<>'' and strpos(regexp_replace(match_text.searchable,'[^[:alnum:]]+',' ','g'),search.words)>0)))
        or (search.is_phone and (
          public.crm_enquiry_phone_matches(e.phone,search.digits,starts_with(search.raw,'+'),coalesce((select allow_legacy_indian from studio),false))
          or public.crm_enquiry_phone_matches(contact.phone,search.digits,starts_with(search.raw,'+'),coalesce((select allow_legacy_indian from studio),false))))
      )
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

notify pgrst, 'reload schema';
