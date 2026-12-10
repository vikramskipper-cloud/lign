create or replace function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
declare
  before_row jsonb;
  after_row jsonb;
  changes jsonb;
begin
  if old.status is distinct from new.status then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason));
  end if;
  if old.project_id is not null and new.project_id is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'project_removed',jsonb_build_object('projectId',old.project_id));
  end if;
  if auth.uid() is null then return new; end if;

  before_row:=to_jsonb(old)||jsonb_build_object('assigned_user_id',coalesce(old.assigned_user_id,
    (select user_id from public.workspace_members where id=old.assigned_member_id)));
  after_row:=to_jsonb(new)||jsonb_build_object('assigned_user_id',coalesce(new.assigned_user_id,
    (select user_id from public.workspace_members where id=new.assigned_member_id)));
  select jsonb_agg(jsonb_build_object('field',fields.key,'before',before_row->fields.key,'after',after_row->fields.key)
    order by fields.position) into changes
    from unnest(array['title','name','company','email','phone','project_type','requirements','intake_location',
      'budget','timeline','source','workspace_id','assigned_user_id','client_id','notes'])
      with ordinality fields(key,position)
    where before_row->fields.key is distinct from after_row->fields.key;

  if (old.estimated_value,old.currency) is distinct from (new.estimated_value,new.currency) then
    changes:=coalesce(changes,'[]'::jsonb)||jsonb_build_array(jsonb_build_object(
      'field','estimated_value',
      'before',jsonb_build_object('amount',old.estimated_value,'currency',old.currency),
      'after',jsonb_build_object('amount',new.estimated_value,'currency',new.currency)
    ));
  end if;
  if changes is null then return new; end if;

  -- Snapshot readable names so the audit still makes sense if a record is renamed later.
  select jsonb_agg(
    case change->>'field'
      when 'workspace_id' then change||jsonb_build_object(
        'before',coalesce((select name from public.workspaces where id=old.workspace_id and organization_id=new.organization_id),''),
        'after',coalesce((select name from public.workspaces where id=new.workspace_id and organization_id=new.organization_id),''))
      when 'assigned_user_id' then change||jsonb_build_object(
        'before',coalesce((select display_name from public.profiles where id=(before_row->>'assigned_user_id')::uuid),''),
        'after',coalesce((select display_name from public.profiles where id=(after_row->>'assigned_user_id')::uuid),''))
      when 'client_id' then change||jsonb_build_object(
        'before',coalesce((select name from public.crm_clients where id=old.client_id and organization_id=new.organization_id),''),
        'after',coalesce((select name from public.crm_clients where id=new.client_id and organization_id=new.organization_id),''))
      when 'project_type' then change||jsonb_build_object(
        'before',coalesce(old.intake_project_type,public.crm_website_form_disciplines(new.organization_id)->>old.project_type,old.project_type),
        'after',coalesce(new.intake_project_type,public.crm_website_form_disciplines(new.organization_id)->>new.project_type,new.project_type))
      else change end order by position) into changes
    from jsonb_array_elements(changes) with ordinality items(change,position);

  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(new.organization_id,new.id,auth.uid(),'details_edited',jsonb_build_object('changes',changes));
  return new;
end $$;

drop trigger crm_log_enquiry on public.crm_enquiries;
create trigger crm_log_enquiry after update of status,project_id,follow_up_on,title,name,company,email,phone,
  project_type,requirements,budget,timeline,source,notes,workspace_id,intake_location,estimated_value,currency,
  assigned_user_id,assigned_member_id,client_id
  on public.crm_enquiries for each row execute function public.crm_log_enquiry();

notify pgrst, 'reload schema';
