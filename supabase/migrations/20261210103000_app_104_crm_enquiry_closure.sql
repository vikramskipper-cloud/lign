alter table public.crm_enquiries add column closed_at timestamptz;

create or replace function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status is distinct from new.status then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason));
  end if;
  if old.project_id is not null and new.project_id is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'project_removed',jsonb_build_object('projectId',old.project_id));
  end if;
  if new.status in ('won','lost') and old.follow_up_on is not null and new.follow_up_on is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'follow_up_cleared',jsonb_build_object('previousDate',old.follow_up_on));
  end if;
  return new;
end $$;
drop trigger crm_log_enquiry on public.crm_enquiries;
create trigger crm_log_enquiry after update of status,project_id,follow_up_on on public.crm_enquiries
  for each row execute function public.crm_log_enquiry();

-- Prefer the actual last stage change. The converted-to-won backfill logged
-- migration time in history, so those rows use their original conversion date.
update public.crm_enquiries e
set closed_at=coalesce(
  (select case when h.detail->>'from'='converted' then e.converted_at else h.created_at end
   from public.crm_history h where h.enquiry_id=e.id and h.event='stage_changed' and h.detail->>'to'=e.status
   order by h.created_at desc,h.id desc limit 1),
  e.converted_at,e.updated_at,e.created_at
),follow_up_on=null
where e.status in ('won','lost');

create function public.crm_normalize_enquiry_closure() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status in ('won','lost') then
    new.follow_up_on:=null;
    if tg_op='INSERT' or old.status is distinct from new.status then
      new.closed_at:=clock_timestamp();
    else
      new.closed_at:=old.closed_at;
    end if;
  else
    new.closed_at:=null;
  end if;
  return new;
end $$;
revoke all on function public.crm_normalize_enquiry_closure() from public,anon,authenticated;
create trigger crm_normalize_enquiry_closure before insert or update on public.crm_enquiries
  for each row execute function public.crm_normalize_enquiry_closure();
