// Standalone PostgreSQL fixture. No external database, credentials or network calls.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function labelLab() {
  const { PGlite } = await import(pathToFileURL(process.env.NVMED_PGLITE_MODULE).href);
  const db = new PGlite();
  await db.exec(`
    create role authenticated;
    create role anon;
    create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key);
    create table public.organizations(id text primary key);
    create table public.user_accounts(auth_user_id uuid,organization_id text,type text,status text,can_edit boolean);
    create table public.shifts(id text primary key,organization_id text,doctor_id text,status text,payment_status text,
      paid_amount integer,paid_at timestamptz,coverage_post_id text,ends timestamptz default now()+interval '1 day');
    create table public.shift_coverage_posts(id text primary key,cancelled_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('fixture.actor')::uuid$$;
    create function public.nv_session_actor() returns uuid language sql stable as $$select auth.uid()$$;
    create function public.nv_org_access(org text) returns boolean language sql stable security definer as $$
      select exists(select from public.user_accounts where organization_id=org and auth_user_id=auth.uid() and status='active')$$;
    create function public.nv_can_action(org text, m text, a text) returns boolean language sql stable security definer as $$
      select public.nv_org_access(org) and exists(select from public.user_accounts where auth_user_id=auth.uid()
        and organization_id=org and (can_edit or (m='escala' and a='view')))$$;
    create function public.nv_shift_ends(s public.shifts) returns timestamptz language sql stable as $$select s.ends$$;
    create view public.nv_staff_shifts as select * from public.shifts where public.nv_can_action(organization_id,'escala','view');
    grant select on public.nv_staff_shifts to authenticated;
    insert into public.organizations values('fixture-org');
  `);
  await db.exec(await readFile(new URL('../supabase/70_schedule_labels.sql',import.meta.url),'utf8'));
  await db.exec(`
    insert into public.organizations values('company-b');
    insert into auth.users select ('55000000-0000-4000-8000-80000000000'||i)::uuid from generate_series(1,3) i;
    insert into public.user_accounts select id,case when id::text like '%2' then 'company-b' else 'fixture-org' end,
      'tenant_user','active',id::text not like '%3' from auth.users;
    insert into public.shifts(id,organization_id,doctor_id,status) values
      ('first','fixture-org','ana','confirmed'),('second','fixture-org','bruno','pending'),
      ('extra-ana','fixture-org','ana','pending'),('other','company-b','ana','pending'),('paid','fixture-org','ana','completed');
    set role authenticated;
  `);
  const login = i => db.query("select set_config('fixture.actor',$1,false)",['55000000-0000-4000-8000-80000000000'+i]);
  const read = async (org='fixture-org',catalog=false) => (await db.query('select public.nv_schedule_labels($1,$2) as data',[org,catalog])).rows[0].data;
  const write = async (operation,payload,org='fixture-org') => db.query('select public.nv_write_schedule_labels($1,$2,$3)',[org,operation,JSON.stringify(payload)]);
  await login(1);
  return {db,login,read,write};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {db,login,read,write}=await labelLab();
  const initial=await read();
  assert.deepEqual(initial.labels.map(l=>l.name),['CLT','Prefeitura']);
  const clt=initial.labels[0];
  const extra={name:'Plantão extra',color:'#2f8599',employment:null,visible:true};
  await write('save',extra);
  const manual=(await read()).labels[2];
  await write('move',{id:manual.id,direction:-1});
  assert.equal((await read()).labels[1].id,manual.id);
  const selection={ids:[manual.id],shiftId:'first',doctorId:'ana'};
  await write('assign',selection);
  assert.deepEqual((await read()).assignments,{first:[manual.id]});
  await assert.rejects(write('assign',{...selection,shiftId:'paid'}));
  await assert.rejects(write('assign',{...selection,shiftId:'other'}));
  await assert.rejects(write('assign',{...selection,doctorId:'bruno'}));
  await assert.rejects(write('assign',{...selection,ids:[clt.id]}));
  await assert.rejects(write('save',{...extra,color:'url(foo)',name:'Outra'}));
  await assert.rejects(write('save',{...extra,name:'Inválida',employment:'scp'}));
  await assert.rejects(write('save',{...extra,name:'  '}));
  await assert.rejects(db.exec('delete from public.schedule_labels'));
  await write('toggle',{id:manual.id,expected:true});
  assert.equal((await read()).labels[1].active,false);
  assert.deepEqual((await read()).assignments.first,[manual.id]);
  await assert.rejects(write('assign',selection));
  await write('toggle',{id:manual.id,expected:false});
  await login(2);
  assert.deepEqual(await read(),{labels:[],choices:{},assignments:{}});
  const b=(await read('company-b')).labels[0];
  await write('save',{...b,name:'Efetivo',color:'#113355'},'company-b');
  assert.equal((await read('company-b')).labels[0].color,'#113355');
  await assert.rejects(write('save',extra));
  await assert.rejects(write('preferences',{ids:[clt.id]},'company-b'));
  await assert.rejects(write('assign',{...selection,shiftId:'other'},'company-b'));
  await login(3);
  await assert.rejects(write('save',extra));
  await assert.rejects(write('assign',selection));
  await write('preferences',{ids:[clt.id]});
  assert.equal((await read()).choices[manual.id],false);
  await login(1);
  assert.deepEqual((await read()).choices,{});
  assert.deepEqual((await read()).labels[0],clt);
  await login(3);
  await write('reset',{});
  assert.deepEqual((await read()).choices,{});
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from nv_label_private.history')).rows[0].n,6);
  await db.close();
  console.log('PostgreSQL: catálogo, histórico, preferências, permissões, RLS e isolamento OK');
}
