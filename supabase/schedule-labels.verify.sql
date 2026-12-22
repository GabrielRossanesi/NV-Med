begin;
do $$ begin
  if session_user !~ '^nvmed_[0-9a-f]{32}$' or inet_server_addr() is distinct from '127.0.0.1'::inet then
    raise exception 'Only for the disposable NV Med lab';
  end if;
  if has_function_privilege('anon','public.nv_schedule_labels(text,boolean)','execute')
    or has_function_privilege('anon','public.nv_write_schedule_labels(text,text,jsonb)','execute')
    or has_table_privilege('authenticated','public.schedule_labels','update')
    or has_table_privilege('authenticated','public.schedule_label_assignments','insert')
    then raise exception 'Unexpected label grants'; end if;
end $$;

insert into public.organizations(id,name,settings) values
  ('qa70','Empresa A','{"specialties":["Cirurgia"]}'),('qa70b','Empresa B','{}');
insert into auth.users(id,email) select ('70000000-0000-4000-8000-00000000000'||i)::uuid,
  'qa70-'||i||'@example.invalid' from generate_series(1,3) i;
insert into public.user_accounts(id,auth_user_id,name,email,type,organization_id,role)
select 'qa70-'||i,('70000000-0000-4000-8000-00000000000'||i)::uuid,'Equipe de teste',
  'qa70-'||i||'@example.invalid','tenant_user',case when i=2 then 'qa70b' else 'qa70' end,
  case when i=3 then 'Financeiro' else 'Diretor' end from generate_series(1,3) i;
insert into public.units(id,organization_id,name,type,time_zone) values ('qa70-unit','qa70','Unidade','hospital','America/Sao_Paulo');
insert into public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
values ('qa70-sector','qa70','qa70-unit','Cirurgia',array['Cirurgia'],'Cirurgia');
insert into public.shifts(id,organization_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type)
values ('qa70-shift','qa70','qa70-unit','qa70-sector','Cirurgia',current_date+5,'07:00','19:00','onsite','open','clt');

set local role authenticated;
set local request.jwt.claims='{"sub":"70000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ declare manual uuid; begin
  if (select count(*) from public.schedule_labels)<>2 then raise exception 'Catalog leaked'; end if;
  perform public.nv_write_schedule_labels('qa70','save','{"name":"Extra","visible":true,"color":"#008C86"}');
  select id into strict manual from public.schedule_labels where name='Extra';
  perform public.nv_write_schedule_labels('qa70','assign',jsonb_build_object('shiftId','qa70-shift','ids',array[manual]));
  if public.nv_schedule_labels('qa70')#>>'{assignments,qa70-shift,0}' is distinct from manual::text then
    raise exception 'Missing association'; end if;
  perform public.nv_write_schedule_labels('qa70','toggle',jsonb_build_object('id',manual,'expected',true));
  if (select active from public.schedule_labels where id=manual) or not exists(select from public.schedule_label_assignments)
    then raise exception 'Lost history'; end if;
  begin
    perform public.nv_write_schedule_labels('qa70b','save','{"name":"Extra","visible":true,"color":"#111111"}');
    raise exception 'Cross-tenant write';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims='{"sub":"70000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$ declare clt uuid; begin
  if exists(select from public.schedule_label_assignments) or exists(select from public.schedule_labels where organization_id='qa70')
    then raise exception 'Cross-tenant read'; end if;
  select id into strict clt from public.schedule_labels where employment='clt';
  perform public.nv_write_schedule_labels('qa70b','save',jsonb_build_object('id',clt,'name','Efetivo','visible',true,'employment','clt','color','#115599'));
  if public.nv_schedule_labels('qa70b')#>>'{labels,0,color}' is distinct from '#115599' then raise exception 'Company color'; end if;
end $$;
set local request.jwt.claims='{"sub":"70000000-0000-4000-8000-000000000003","role":"authenticated"}';
do $$ begin
  perform public.nv_write_schedule_labels('qa70','preferences','{"ids":[]}');
  if (select count(*) from public.schedule_label_preferences)<>2 then raise exception 'Viewer choices'; end if;
  begin
    perform public.nv_write_schedule_labels('qa70','save','{"name":"Extra B","visible":true,"color":"#111111"}');
    raise exception 'Viewer changed catalog';
  exception when insufficient_privilege then null; end;
  begin
    perform public.nv_write_schedule_labels('qa70','assign','{"shiftId":"qa70-shift","ids":[]}');
    raise exception 'Viewer changed assignment';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims='{"sub":"70000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ begin
  if exists(select from public.schedule_label_preferences) then raise exception 'Private choices leaked'; end if;
  if public.nv_schedule_labels('qa70')#>>'{labels,0,name}' is distinct from 'CLT' then raise exception 'Tenant configuration mixed'; end if;
end $$;
rollback;
