-- After 69. Existing appointments, employment types and contracts are never rewritten.
begin;
set local lock_timeout = '5s';

create table public.schedule_labels (
  id uuid primary key default gen_random_uuid(),
  organization_id text not null references public.organizations on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 28 and name !~ '[[:cntrl:]]'),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  employment text check (employment in ('clt','concursado','pj')),
  visible boolean not null default true,
  active boolean not null default true,
  position integer not null,
  unique (organization_id,id)
);
create unique index schedule_label_names on public.schedule_labels(organization_id,lower(name));

create table public.schedule_label_preferences (
  organization_id text not null,
  actor uuid not null references auth.users on delete cascade,
  label_id uuid not null,
  visible boolean not null,
  primary key (organization_id,actor,label_id),
  foreign key (organization_id,label_id) references public.schedule_labels(organization_id,id) on delete cascade
);

create table public.schedule_label_assignments (
  organization_id text not null,
  shift_id text not null references public.shifts on delete cascade,
  label_id uuid not null,
  primary key (organization_id,shift_id,label_id),
  foreign key (organization_id,label_id) references public.schedule_labels(organization_id,id) on delete cascade
);

create schema nv_label_private;
revoke all on schema nv_label_private from public,anon,authenticated;
grant usage on schema nv_label_private to authenticated;
create table nv_label_private.history (
  organization_id text not null references public.organizations on delete cascade,
  actor uuid not null,
  changed_at timestamptz not null default clock_timestamp(),
  operation text not null,
  details jsonb not null
);
alter table nv_label_private.history enable row level security;
revoke all on nv_label_private.history from public,anon,authenticated;

alter table public.schedule_labels enable row level security;
alter table public.schedule_label_preferences enable row level security;
alter table public.schedule_label_assignments enable row level security;
revoke all on public.schedule_labels, public.schedule_label_preferences, public.schedule_label_assignments from public,anon,authenticated;
grant select on public.schedule_labels, public.schedule_label_preferences, public.schedule_label_assignments to authenticated;
create policy label_catalog on public.schedule_labels for select to authenticated using (
  public.nv_org_access(organization_id) and (public.nv_can_action(organization_id,'escala','view')
    or public.nv_can_action(organization_id,'configuracoes','edit')));
create policy label_choices on public.schedule_label_preferences for select to authenticated using (
  actor=(select auth.uid()) and public.nv_org_access(organization_id) and public.nv_can_action(organization_id,'escala','view'));
create policy label_segments on public.schedule_label_assignments for select to authenticated using (
  public.nv_org_access(organization_id) and public.nv_can_action(organization_id,'escala','view')
  and exists(select 1 from public.nv_staff_shifts s where s.id=shift_id and s.organization_id=schedule_label_assignments.organization_id));

create function nv_label_private.seed(org text) returns void language sql set search_path='' as $$
  insert into public.schedule_labels(organization_id,name,color,employment,position)
  values (org,'CLT','#8150C8','clt',1),(org,'Prefeitura','#D88908','concursado',2);
$$;
create function nv_label_private.seed_company() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform nv_label_private.seed(new.id);
  return new;
end;
$$;
revoke all on function nv_label_private.seed(text),nv_label_private.seed_company() from public,anon,authenticated;
create trigger schedule_label_defaults after insert on public.organizations
for each row execute function nv_label_private.seed_company();
select nv_label_private.seed(id) from public.organizations;

-- Invoker reads use the same permissions and shift scope as the schedule.
create function public.nv_schedule_labels(org text, catalog_only boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'labels',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'color',l.color,
      'employment',l.employment,'visible',l.visible,'active',l.active) order by l.position,l.id)
      from public.schedule_labels l where l.organization_id=org),'[]'::jsonb),
    'choices',coalesce((select jsonb_object_agg(p.label_id,p.visible) from public.schedule_label_preferences p
      where not catalog_only and p.organization_id=org and p.actor=auth.uid()),'{}'::jsonb),
    'assignments',coalesce((select jsonb_object_agg(a.shift_id,a.ids) from
      (select shift_id,jsonb_agg(label_id) ids from public.schedule_label_assignments
       where not catalog_only and organization_id=org group by shift_id) a),'{}'::jsonb));
$$;

-- No direct DML. Check actor, organization, operation and every supplied ID inside the transaction.
create function nv_label_private.write_labels(org text, operation text, payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := public.nv_session_actor();
  target_id uuid;
  selected uuid[];
  current_label public.schedule_labels;
  neighbor public.schedule_labels;
  segment public.shifts;
  change_record jsonb;
begin
  if actor_id is null or public.nv_org_access(org) is not true or jsonb_typeof(payload) is distinct from 'object'
    then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended('schedule-labels:'||org,0));
  if operation in ('save','move','toggle') then
    if public.nv_can_action(org,'configuracoes','edit') is not true or not exists(
      select from public.user_accounts where auth_user_id=actor_id and organization_id=org and type='tenant_user' and status='active'
    ) then raise insufficient_privilege; end if;
    target_id := (payload->>'id')::uuid;
    if target_id is not null or operation <> 'save' then
      select * into strict current_label from public.schedule_labels where organization_id=org and id=target_id for update;
    end if;
    if operation='save' then
      if jsonb_typeof(payload->'name') is distinct from 'string' or jsonb_typeof(payload->'visible') is distinct from 'boolean'
        then raise exception 'invalid label'; end if;
      if target_id is null then
        insert into public.schedule_labels(organization_id,name,color,employment,visible,position)
        select org,btrim(payload->>'name'),payload->>'color',payload->>'employment',(payload->>'visible')::boolean,coalesce(max(position),0)+1
          from public.schedule_labels where organization_id=org returning id into target_id;
      else
        update public.schedule_labels set name=btrim(payload->>'name'),color=payload->>'color',
          employment=payload->>'employment',visible=(payload->>'visible')::boolean where id=target_id;
      end if;
    elsif operation='toggle' then
      update public.schedule_labels set active=not active where id=target_id and active=(payload->>'expected')::boolean;
      if not found then raise exception 'stale label'; end if;
    else
      if payload->>'direction' is null or payload->>'direction' not in ('-1','1') then raise exception 'invalid direction'; end if;
      select * into strict neighbor from public.schedule_labels where organization_id=org
        and position=current_label.position+(payload->>'direction')::integer;
      update public.schedule_labels set position=case when id=target_id then neighbor.position else current_label.position end
        where id in (target_id,neighbor.id);
    end if;
    select jsonb_build_object('before',current_label,'after',l) into change_record from public.schedule_labels l where id=target_id;
  elsif operation in ('assign','preferences','reset') then
    if public.nv_can_action(org,'escala','view') is not true then raise insufficient_privilege; end if;
    if operation <> 'reset' then
      if jsonb_typeof(payload->'ids') is distinct from 'array' then raise exception 'invalid selection'; end if;
      selected := array(select jsonb_array_elements_text(payload->'ids')::uuid);
      if cardinality(selected) <> (select count(*) from public.schedule_labels where organization_id=org and active
        and id=any(selected) and (operation<>'assign' or employment is null)) then raise exception 'invalid selection'; end if;
    end if;
    if operation='assign' then
      if public.nv_can_action(org,'escala','edit') is not true then raise insufficient_privilege; end if;
      select * into strict segment from public.shifts where organization_id=org and id=payload->>'shiftId' for update;
      if segment.status in ('cancelled','completed') or segment.payment_status='paid' or segment.paid_at is not null
        or segment.paid_amount is not null or public.nv_shift_ends(segment) is null or public.nv_shift_ends(segment)<=now()
        or segment.doctor_id is distinct from (payload->>'doctorId')
        or exists(select from public.shift_coverage_posts where id=segment.coverage_post_id and cancelled_at is not null)
        then raise insufficient_privilege; end if;
      delete from public.schedule_label_assignments a using public.schedule_labels l
        where a.organization_id=org and a.shift_id=segment.id and l.id=a.label_id and l.active and l.employment is null;
      insert into public.schedule_label_assignments(organization_id,shift_id,label_id) select org,segment.id,unnest(selected);
      change_record := jsonb_build_object('shiftId',segment.id,'ids',selected);
    else
      delete from public.schedule_label_preferences where organization_id=org and actor=actor_id;
      if operation='preferences' then
        insert into public.schedule_label_preferences(organization_id,actor,label_id,visible)
          select org,actor_id,id,id=any(selected) from public.schedule_labels where organization_id=org and active;
      end if;
      return;
    end if;
  else
    raise insufficient_privilege;
  end if;
  insert into nv_label_private.history(organization_id,actor,operation,details) values(org,actor_id,operation,change_record);
end;
$$;
create function public.nv_write_schedule_labels(org text,operation text,payload jsonb)
returns void language sql security invoker set search_path='' as $$
  select nv_label_private.write_labels(org,operation,payload);
$$;
revoke all on function public.nv_schedule_labels(text,boolean),public.nv_write_schedule_labels(text,text,jsonb),
  nv_label_private.write_labels(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.nv_schedule_labels(text,boolean),public.nv_write_schedule_labels(text,text,jsonb),
  nv_label_private.write_labels(text,text,jsonb) to authenticated;
commit;
