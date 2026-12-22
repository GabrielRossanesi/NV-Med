// Runs the real Next.js UI against a loopback-only fixture. PostgreSQL is covered separately.
import assert from 'node:assert/strict';
import { mkdir, open, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { calculateFractionalCoverage, coveragePlanInterval } from '../src/lib/fractionalCoverage.ts';
import { coverageClock, coverageLocalDate } from '../src/lib/coverageDraft.ts';
import { runAttendanceChecks } from './attendance.browser.mjs';
import { checkCalendar } from './calendar.browser.mjs';

const require = createRequire(import.meta.url);
const moduleUrl = process.env.NVMED_PLAYWRIGHT_MODULE || pathToFileURL(path.join(homedir(), 'AppData/Local/NVMed-Backups/LabTools/nvmed-playwright/node_modules/playwright-core/index.mjs')).href;
const { chromium } = await import(moduleUrl);
const output = path.resolve(process.env.NVMED_COVERAGE_ARTIFACTS || 'Import/_interactive-coverage');
// Next normalizes the loopback origin to localhost for same-origin route handlers.
const pageUrl = 'http://localhost:3119';
const dataUrl = 'http://127.0.0.1:54329';
const zone = 'America/Sao_Paulo';
const attendanceOnly = process.env.NVMED_ATTENDANCE_BROWSER === '1';
const operations = process.env.NVMED_OPERATIONS_BROWSER === '1' ? await import('./operations.browser.mjs') : null;
const settlementOnly = process.env.NVMED_SETTLEMENT_BROWSER === '1';
const gridOnly = process.env.NVMED_GRID_BROWSER === '1';
const labelDb = gridOnly && process.env.NVMED_PGLITE_MODULE ? await (await import('./scheduleLabels.lab.mjs')).labelLab() : null;
const calendarOnly = process.env.NVMED_CALENDAR_BROWSER === '1';
const selectionOnly = process.env.NVMED_SELECT_BROWSER === '1' || calendarOnly;
const pricingOnly = process.env.NVMED_HOURLY_PRICING_BROWSER === '1';
const today = coverageLocalDate(Date.now(), zone);
const day = coverageLocalDate(Date.now() + 90 * 86_400_000, zone);
const nextDay = coverageLocalDate(Date.parse(`${day}T12:00:00Z`) + 86_400_000, zone);
const actorId = '55000000-0000-4000-8000-000000000001';
const org = { id: 'fixture-org', name: 'Empresa de homologação', status: 'active', settings: { specialties: ['Cirurgia'], requiredDocuments: [] } };
const companySettings = new Map([[org.id, org.settings]]);
let companyRevision = new Date().toISOString();
const user = { id: actorId, email: 'coverage@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
const staff = { id: 'staff', auth_user_id: actorId, name: 'Coordenação de plantões', email: user.email, type: 'tenant_user', organization_id: org.id, role: 'Diretor', status: 'active', additional_permissions: {} };
const unit = { id: 'fixture-unit', organization_id: org.id, name: 'Hospital de homologação', status: 'active', type: 'hospital', time_zone: zone, specialties: ['Cirurgia'] };
const sector = { id: 'fixture-sector', organization_id: org.id, unit_id: unit.id, name: 'Cirurgia geral', status: 'active', primary_specialty: 'Cirurgia', specialties: ['Cirurgia'], required_doctors: 1, default_start_time: '07:00', default_end_time: '19:00',
  coverage_periods: [{kind:'day',startTime:'07:00',endTime:'19:00',requiredDoctors:1},{kind:'night',startTime:'19:00',endTime:'07:00',requiredDoctors:1}] };
const doctors = [ ['ana','Dra. Ana Ribeiro'], ['bruno','Dr. Bruno Reis'], ['clara','Dra. Clara Melo'] ].map(([id,name]) => ({ id,name,organization_id:org.id,crm:'1234',crm_uf:'SP',specialty:'Cirurgia',status:'active',linked_units:[unit.id] }));
const part = (id, start, end, doctor, extras = {}) => ({ id, doctor_id: doctor || null, date: day, start_time: start, end_time: end, status: doctor ? 'pending' : 'open',
  approval_source: 'pending', approval_revision: 0, organization_id: org.id, unit_id: unit.id, sector_id: sector.id, specialty: 'Cirurgia', type: 'onsite',
  coverage_mode: 'regular', employment_type: 'clt', payment_status: 'pending', payment_frequency: 'on_delivery', ...extras });
function span(row) { return coveragePlanInterval({date:row.date,startTime:row.start_time,endTime:row.end_time},zone); }
function withPost(row, id, revision, plan) {
  const scheduled = span(plan), segment = span(row);
  return { ...row, approval_ended_at: new Date(segment.end).toISOString(), coverage_post: {
    id, revision, date: plan.date, startTime: plan.start_time, endTime: plan.end_time, capacity: plan.capacity, timeZone: zone, published: false,
    startsAt: new Date(scheduled.start).toISOString(), endsAt: new Date(scheduled.end).toISOString(),
    segmentStartsAt: new Date(segment.start).toISOString(), segmentEndsAt: new Date(segment.end).toISOString(),
    segmentDate: row.date, segmentStartTime: row.start_time, segmentEndTime: row.end_time,
  } };
}
const plan = {date:day,start_time:'07:00',end_time:'19:00',capacity:1};
const rateRows = [{ id:'hourly-general',organization_id:org.id,unit_id:unit.id,sector_id:null,turn:null,specialty:null,shift_type:null,
  duration_minutes:null,hourly_cents:12500,amount_cents:null,active:true }];
const rateWrites = [];
let rows = [];
let writes = [];
let excludedClock = '';
let appearance = null;
const attendanceFixture = {
  calls: [], forms: [], records: [], geofence: true,
  settings: { latitude:-23.55,longitude:-46.63,radius_m:150,max_accuracy_m:50,
    geofence_required:true,location_confirmed:true,allow_manual:true,checkin_early_min:30,late_min:10,
    checkout_before_min:30,checkout_after_min:30,early_departure_min:5 },
};
const summary = (row, events = []) => ({
  configured:true,allow_manual:true,can_record:true,can_regularize:true,geofence_required:attendanceFixture.geofence,
  starts_at:new Date(span(row).start).toISOString(),ends_at:new Date(span(row).end).toISOString(),time_zone:zone,
  planned_min:(span(row).end-span(row).start)/60_000,recorded_min:events.length===2?535:null,
  status:events.length===2?'complete':events.length?'checked_in':'awaiting_in',late:false,early:false,manual:false,events,
  requests:attendanceFixture.records.filter(item=>item.kind==='check_out').map(item=>({ ...item,id:'review',source:'gps',status:'pending' })),
});
const fixtureEvents = [
  { kind:'check_in',at:day+'T13:04:00Z',result:'inside_perimeter',latitude:-23.5499,longitude:-46.6299,accuracy_m:12,distance_m:15,
    policy:{ ...attendanceFixture.settings } },
  { kind:'check_out',at:day+'T21:59:00Z',result:'gps_confirmed',latitude:-23.5502,longitude:-46.63,accuracy_m:10,distance_m:22,
    policy:{ ...attendanceFixture.settings } },
];
function seed(parts, planned = plan, id = 'post', linked = true) {
  rows = parts.map(row => linked ? withPost(row,id,1,planned) : row);
  writes = [];
}

const server = http.createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', pageUrl);
  response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] || 'authorization, apikey, content-type, x-client-info');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  response.setHeader('Content-Type', 'application/json');
  if (request.method === 'OPTIONS') { response.end(); return; }
  const send = value => response.end(JSON.stringify(value));
  const url = new URL(request.url, dataUrl);
  const name = url.pathname.split('/').at(-1);
  if (url.pathname === '/auth/v1/user') return send(user);
  if (name === 'organizations' && request.method === 'PATCH') {
    assert.equal(url.searchParams.get('id'), 'eq.' + org.id);
    assert.equal(url.searchParams.get('updated_at'), 'eq.' + companyRevision);
    let body = '';
    for await (const chunk of request) body += chunk;
    const update = JSON.parse(body);
    assert.deepEqual(Object.keys(update), ['settings']);
    assert.deepEqual(update.settings.specialties, org.settings.specialties);
    assert.deepEqual(update.settings.requiredDocuments, org.settings.requiredDocuments);
    org.settings = update.settings;
    companySettings.set(org.id, org.settings);
    companyRevision = new Date().toISOString();
    return send([{id:org.id}]);
  }
  if (url.pathname.startsWith('/auth/')) return send({ factors: [], all: [], totp: [], data: user });
  if (url.pathname.includes('/rpc/')) {
    let body = '';
    for await (const chunk of request) body += chunk;
    const args = body ? JSON.parse(body) : {};
    if (name === 'nv_schedule_labels') return send(labelDb ? await labelDb.read(args.org,args.catalog_only)
      : (await import('../src/lib/scheduleLabels.ts')).initialLabels);
    if (name === 'nv_write_schedule_labels' && labelDb) {
      try { await labelDb.write(args.operation,args.payload,args.org); return send(null); }
      catch (error) { response.statusCode=400; return send({code:error.code}); }
    }
    if (gridOnly && name === 'nv_save_fractional_coverage') {
      const current = rows.find(row => row.id === args.record.id);
      const post = current?.coverage_post;
      if (!post || args.expected_revision !== post.revision || args.record.doctor_id !== current.doctor_id
        || args.record.start_time !== current.start_time || args.record.end_time !== current.end_time) {
        response.statusCode = 409;
        return send({ message: 'Trecho ou revisão incorreta' });
      }
      const siblings = rows.filter(row => row.coverage_post?.id === post.id);
      for (const row of siblings) row.coverage_post = { ...row.coverage_post, revision: post.revision + 1 };
      Object.assign(current, args.record);
      writes.push(args);
      return send(siblings);
    }
    if (operations && operations.respond({ name, args, send, response, unit, sector, org, doctors, today, summary, fixtureEvents })) return;
    if (gridOnly && name === 'nv_schedule_available_vacancies') return send(rows.filter(row => row.id.startsWith('open-')).map(row => row.id));
    if (calendarOnly && name === 'nv_attendance_queue') return send([{
      id:'manual-test',kind:'check_in',source:'manual',date:today,time:'19:00',at:today+'T22:00:00Z',
      unit:unit.name,doctor:doctors[0].name,reason:'Revisão sintética',zone:'America/Manaus',
    }]);
    if (calendarOnly && name === 'nv_attendance_report') return send({total:0,counts:{},rows:[]});
    if ((calendarOnly || gridOnly) && ['nv_master_overview_scoped','nv_master_overview'].includes(name)) {
      return send({rules:[],occurrences:[],audit:[],absences:[],cron_enabled:true});
    }
    if (selectionOnly && name === 'nv_report_filtered_shifts') return send({rows:[],finance:false,attendance:false});
    if (selectionOnly && name === 'nv_report_catalog') return send({
      units:[unit], sectors:[{...sector,unitId:unit.id}], doctors, specialties:['Cirurgia'],
    });
    if (settlementOnly && name === 'nv_schedule_history') return send({items:[],actors:[],has_more:false});
    if (settlementOnly && name === 'nv_shift_payment_movements') return send(writes.filter(m=>m.target===args.target));
    if (settlementOnly && name === 'nv_attendance_post') return send(rows.filter(row=>row.status!=='cancelled').map(row=>({
      id:row.id,doctor_id:row.doctor_id,doctor:doctors.find(item=>item.id===row.doctor_id)?.name,
      details:summary(row,row.doctor_id==='ana'?fixtureEvents:[]),
    })));
    if (settlementOnly && name === 'nv_settle_shifts') {
      const [payment] = args.entries;
      const item = rows.find(row => row.id === payment.target);
      const reversing = payment.reverse_id && writes.find(m=>m.id===payment.reverse_id);
      assert.ok(!reversing || payment.note.trim().length>=3);
      const amount = reversing ? -reversing.amount : payment.amount;
      writes.push({...payment,amount,reversal_of:payment.reverse_id});
      const paid = (item.paid_amount || 0) + amount;
      item.paid_amount = paid || null;
      item.paid_at = paid ? payment.paid_on + 'T15:00:00Z' : null;
      item.payment_status = paid ? 'paid' : 'pending';
      item.settlement = {...item.settlement, state:paid===item.payment_amount?'paid':paid?'partial':'scheduled',
        released:paid<item.payment_amount,paid,balance:item.payment_amount-paid,version:'v'+(writes.length+1)};
      return send([item]);
    }
    if (pricingOnly) {
      if (name === 'nv_shift_rates') return send(rateRows);
      if (name === 'nv_preview_pj_due') return send(null);
      if (name === 'nv_save_shift_rate') {
        rateWrites.push(args);
        const index = rateRows.findIndex(row => row.id === args.target);
        const saved = { id:args.target || 'hourly-new',organization_id:args.org,amount_cents:null,...args.rule };
        if (index < 0) rateRows.push(saved);
        else rateRows[index] = saved;
        return send(saved);
      }
    }
    if (attendanceOnly) {
      attendanceFixture.calls.push(name);
      if (name === 'nv_unit_attendance') return send(attendanceFixture.settings);
      if (name === 'nv_doctor_banking') return send({ complete:true,can_edit:false,can_history:false,details:{} });
      if (name === 'nv_save_presence_settings') { attendanceFixture.forms.push(args.settings); return send(null); }
      if (name === 'nv_attendance_post') return send(rows.map(row=>({ id:row.id,doctor_id:row.doctor_id,
        doctor:doctors.find(item=>item.id===row.doctor_id)?.name,details:summary(row,row.doctor_id==='ana'?fixtureEvents:[]) })));
      if (name === 'nv_attendance_report') return send({ total:1,counts:{on_duty:1}, rows:args.page_size===0?[]:[{
        id:'primary', date:day, doctor_name:doctors[0].name, unit_name:unit.name, sector_name:sector.name,
        info:summary(part('primary','10:00','19:00','ana'),fixtureEvents),
      }]});
      if (name === 'nv_portal_enrollments') return send([{ doctor_id:'ana',name:doctors[0].name,organization_id:org.id,organization:org.name,
        status:'approved',crm:'1234',uf:'SP',phone:'(11) 98765-4321',specialties:['Cirurgia'] }]);
      if (name === 'nv_portal_schedule') return send([{ id:'portal-attendance',date:today,start_time:'07:00',end_time:'19:00',
        assigned_to_me:true,upcoming:true,status:'confirmed',approval_source:'doctor',organization:org.name,unit:unit.name,sector:sector.name }]);
      if (name === 'nv_presence_summary') return send(summary({ ...part('portal-attendance','07:00','19:00','ana'),date:today },
        attendanceFixture.records.filter(item=>item.kind==='check_in')));
      if (name === 'nv_record_attendance') {
        attendanceFixture.records.push({ kind:args.event_kind,at:today+'T10:00:00Z',result:args.lat==null?'without_location':'inside_perimeter',
          latitude:args.lat,longitude:args.lon,accuracy_m:args.precision_m });
        return send(null);
      }
    }
    if (name === 'nv_presence_doctor_phone') return send((attendanceOnly || settlementOnly) && args.doctor === 'ana' ? '+55 (11) 98765-4321' : null);
    if (name === 'nv_eligible_shift_doctors') return send(doctors.filter(x => x.id !== 'ana' || args.candidate.start_time !== excludedClock).map(x => x.id));
    if (name === 'nv_session_ready') return send(true);
    if (name === 'nv_can_action') return send(staff.additional_permissions[args.module+'.'+args.action] !== 'deny');
    if (name === 'nv_workspace_documents' || name === 'nv_workspace_document_audit') return send([]);
    if (name === 'nv_account_preferences') return send(appearance);
    if (name === 'nv_save_account_preferences') {
      appearance = { ...appearance, ...args.changes };
      return send(appearance);
    }
    if (name === 'nv_save_coverage_draft') {
      writes.push(args);
      const post = rows.find(r => r.id === args.anchor.id)?.coverage_post;
      const id = post?.id || args.anchor.id;
      const revision = (post?.revision || 0) + 1;
      const updated = new Map(rows.map(row => [row.id,row]));
      args.records.forEach(row => updated.set(row.id, {...updated.get(row.id),...row}));
      const allocations = [...updated.values()].filter(row => row.doctor_id && row.status !== 'cancelled');
      const totals = calculateFractionalCoverage(span(args.planned),args.planned.capacity,allocations.map(span));
      assert.ok(totals);
      const gaps = totals.gaps.map((gap,index) => part(`gap-${revision}-${index}`,coverageClock(gap.start,zone),coverageClock(gap.end,zone),null,{date:coverageLocalDate(gap.start,zone)}));
      const saved = [...allocations,...gaps,...[...updated.values()].filter(row => row.status==='cancelled')];
      rows = saved.map(row => withPost(row,id,revision,args.planned));
      return send(rows);
    }
    return send([]);
  }
  const sectors = selectionOnly ? [sector, ...['Clínica médica','Pediatria','Cardiologia','UTI','Ortopedia','Neurologia','Pneumologia','Obstetrícia','Odontologia']
    .map((name, i) => ({ ...sector, id: 'sector-' + i, name }))] : [sector];
  const data = ({ organizations:[{...org,updated_at:companyRevision}], user_accounts:[staff], doctors, units:[unit], sectors, nv_staff_shifts:rows })[name] || [];
  return send(request.headers.accept?.includes('vnd.pgrst.object') ? data[0] ?? null : data);
});

await mkdir(output,{recursive:true});
await new Promise((resolve,reject) => server.listen(54329,'127.0.0.1',resolve).once('error',reject));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/SUPABASE|DATABASE|POSTGRES|^PG|^VERCEL|^NVMED_|^NODE_(ENV|OPTIONS)$/i.test(key)));
Object.assign(env, { NEXT_PUBLIC_SUPABASE_URL:dataUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture', SUPABASE_SERVICE_ROLE_KEY:'', NVMED_ENVIRONMENT:'development', VERCEL:'0', NEXT_TELEMETRY_DISABLED:'1' });
const log = await open(path.join(output,'next.log'),'w');
const web = spawn(process.execPath,[require.resolve('next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port','3119'],{env,stdio:['ignore',log.fd,log.fd],windowsHide:true});
const checks = [];
let browser;
let page;
try {
  for (let i=0;;i++) {
    try { if ((await fetch(`${pageUrl}/login`)).ok) break; } catch { /* wait for Next */ }
    if (i>100 || web.exitCode !== null) throw new Error('Next local indisponível. Consulte next.log.');
    await new Promise(resolve => setTimeout(resolve,500));
  }
  browser = await chromium.launch({executablePath:process.env.NVMED_BROWSER_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000}, hasTouch: selectionOnly});
  const encoded = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires = Math.floor(Date.now()/1000)+3600;
  const token = `${encoded({alg:'HS256',typ:'JWT'})}.${encoded({sub:actorId,exp:expires,role:'authenticated',aud:'authenticated'})}.localtest`;
  await context.addCookies([{name:'sb-127-auth-token',value:'base64-'+encoded({access_token:token,refresh_token:'local-only',token_type:'bearer',expires_at:expires,user}),url:pageUrl}]);
  page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => process.stderr.write(`${error.message}\n`));
  const native = [];
  page.on('dialog', dialog => { native.push(dialog.type()); void dialog.dismiss(); });
  if (gridOnly || settlementOnly || selectionOnly) await page.route('**/api/workspace/overview?*', route => route.fulfill({json:{schedule:{},units:{},issues:[]}}));
  const panel = page.getByRole('region',{name:'Cobertura do posto'});
  const bar = panel.getByLabel('Barra de cobertura');
  const intervals = panel.getByRole('list',{name:'Intervalos do posto'});
  const form = page.locator('#shift-entry-form');
  const button = (name) => form.getByRole('button',{name,exact:true});
  const add = () => panel.getByRole('button',{name:'Adicionar médico',exact:true}).click();
  const doctorField = form.getByRole('combobox',{name:/^Médico(?! do segundo)/});
  const location = `${pageUrl}/escala?view=list&date=${day}&unitId=${unit.id}&sectorId=${sector.id}`;
  const capture = async (name, fullPage = false) => {
    const options = {path:path.join(output,`${name}.png`),animations:'disabled',fullPage};
    try { await page.screenshot(options); }
    catch (error) {
      if (!error.message.includes('Unable to capture screenshot')) throw error;
      await page.waitForTimeout(600);
      await page.screenshot(options);
    }
  };
  async function openRow(index=0, vacancy=false) {
    await page.getByRole('button',{name:vacancy?'Ver posto':'Ver ficha',exact:true}).nth(index).click();
    await panel.waitFor();
  }
  async function load() {
    await page.goto(location, {waitUntil:'commit'}).catch(error => {
      if (!error.message.includes('net::ERR_ABORTED')) throw error;
      return page.goto(location, {waitUntil:'commit'});
    });
    await page.getByRole('heading',{name:'Escala médica'}).waitFor({timeout:45_000});
    await page.getByRole('button',{name:/Edição bloqueada/}).click();
    await page.getByRole('button',{name:'Confirmar desbloqueio',exact:true}).click();
  }
  async function selectDoctor(label, value) {
    const select = label === 'Médico' ? doctorField : form.getByRole('combobox',{name:new RegExp(`^${label}`)});
    await select.locator(`option[value="${value}"]`).waitFor({state:'attached'});
    await select.selectOption(value);
  }
  async function save() {
    await page.getByRole('button',{name:'Salvar plantão',exact:true}).click();
    await page.locator('dialog').waitFor({state:'detached'});
    await page.getByRole('heading',{name:'Escala médica',exact:true}).waitFor();
  }

  if (operations) {
    doctors.push({ ...doctors[0], id: 'daniel', name: 'Dr. Daniel Lima' });
    const slots = ['pending','administrative','automatic','legacy'].map((source,index) => part('slot-'+index, '07:00', '13:00',
      doctors[index % doctors.length].id, {date:today,sector:sector.name,approval_source:source,status:index ? 'confirmed' : 'pending'}));
    rows = slots;
    await operations.run({ page, pageUrl, capture, checks, slots, staff });
  } else if (gridOnly) {
    doctors[2].name = 'Dra. Clara Melo de Albuquerque';
    const contracts = ['clt', 'concursado', 'pj'];
    for (let i = -35; i <= 35; i++) {
      const date = coverageLocalDate(Date.parse(today + 'T12:00:00Z') + i * 86_400_000, zone);
      const index = i + 36;
      rows.push(part('day-' + date, '07:00', '19:00', doctors[index % 3].id, { date, employment_type:contracts[index % 3] }));
      if (index % 5) rows.push(part((index % 4 ? 'night-' : 'open-') + date, '19:00', '07:00',
        index % 4 ? doctors[(index + 1) % 3].id : null, { date, employment_type:index % 4 ? 'pj' : 'concursado' }));
    }
    await page.goto(location.replace('view=list','view=week').replace(day,today));
    const grid = page.getByRole('region',{name:/^Calendário .* com médicos e vagas/});
    await grid.locator('[data-schedule-tone=day]').first().waitFor();
    const switchView = async name => {
      await page.getByRole('navigation',{name:/^Visualização da escala/}).getByRole('button',{name,exact:true}).click();
      const mode = { 'Mês':'mensal', 'Semana':'semanal', 'Dia':'diário' }[name];
      await page.getByRole('region',{name:'Calendário ' + mode + ' com médicos e vagas'}).waitFor();
      await grid.locator('[data-schedule-tone=day]').first().waitFor();
    };
    const close = async () => {
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({state:'detached'});
    };
    const snapshot = async name => {
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await grid.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await capture(name);
    };
    const setDark = dark => page.evaluate(value => document.documentElement.classList.toggle('dark',value),dark);
    const selected = grid.locator('td[data-selected=true]');
    await snapshot('week');
    assert.equal(await grid.getByRole('columnheader').count(),7);
    const trigger = selected.getByRole('button',{name:/^Ver plantões/});
    await trigger.press('Enter');
    await page.getByText(/Cobertura total do dia/).first().waitFor();
    await close();
    assert.ok(await trigger.evaluate(node => document.activeElement === node));
    await selected.locator('[data-schedule-tone=day]').click();
    await page.getByRole('dialog',{name:/Ficha do plantão/}).getByText(/Ana Ribeiro/).first().waitFor();
    await page.getByRole('tab',{name:'Visão geral'}).waitFor();
    await capture('ficha-grade');
    await close();
    await grid.locator('[data-schedule-tone=planned]').first().click();
    await page.getByText(/Cobertura total do dia/).first().waitFor();
    await close();
    checks.push('Semana, detalhes por teclado, retorno de foco, ficha individual e posto previsto');
    await switchView('Dia');
    await grid.getByRole('columnheader',{name:'Plantões do dia'}).waitFor({state:'attached'});
    await snapshot('day');
    await switchView('Mês');
    await snapshot('month');
    await setDark(true);
    await snapshot('month-dark');
    await setDark(false);
    checks.push('Dia e mês com nomes longos e temas claro e escuro');
    await page.emulateMedia({ reducedMotion:'reduce' });
    for (const width of [360,390]) {
      await page.setViewportSize({width,height:844});
      await switchView('Mês');
      const picker = grid.getByRole('group',{name:'Selecionar dia'});
      await picker.waitFor();
      assert.ok(await picker.getByRole('button').count() >= 28);
      await picker.getByRole('button').nth(1).click();
      assert.equal(await picker.getByRole('button').nth(1).getAttribute('aria-pressed'),'true');
      await grid.evaluate(node => node.scrollIntoView({block:'center'}));
      await snapshot('month-' + width);
      await switchView('Semana');
      assert.equal(await picker.getByRole('button').count(),7);
      await picker.getByRole('button').nth(3).click();
      await grid.evaluate(node => node.scrollIntoView({block:'center'}));
      await snapshot('week-' + width);
      await grid.locator('[data-schedule-tone=day]').click();
      await page.getByRole('dialog',{name:/Ficha do plantão/}).waitFor();
      await page.getByRole('tab',{name:'Visão geral'}).waitFor();
      await capture('ficha-grade-'+width);
      await close();
      await switchView('Dia');
      await grid.evaluate(node => node.scrollIntoView({block:'center'}));
      await snapshot('day-' + width);
      await setDark(true);
      checks.push('Navegação, agenda e ficha em ' + width + ' px com movimento reduzido');
    }
    const labels = ['Geral', 'CLT', 'Prefeitura', 'Terceirizados'];
    const employment = page.getByRole('combobox',{name:'Vínculo do plantão',exact:true});
    const chooseEmployment = async label => {
      await employment.click();
      await page.getByRole('listbox',{name:'Vínculo do plantão'}).getByRole('option',{name:label,exact:true}).click();
      assert.equal(await employment.locator('option:checked').innerText(),label);
    };
    const panel = page.getByRole('region', {name:/^(Geral|CLT|Prefeitura|Terceirizados)$/});
    const tone = value => panel.locator(`[data-schedule-tone="${value}"]`);
    sector.coverage_periods = [
      {kind:'day',startTime:'06:00',endTime:'17:00',requiredDoctors:5},
      {kind:'night',startTime:'17:00',endTime:'06:00',requiredDoctors:4},
    ];
    seed([
      ...contracts.flatMap((employment_type, i) => [
        part('day-' + i,'06:00','17:00',doctors[i].id,{employment_type,status:'confirmed'}),
        part('night-' + i,'17:00','06:00',doctors[i].id,{employment_type}),
      ]),
      part('untyped','06:00','17:00','ana',{employment_type:null}),
      part('open-planned','17:00','06:00',null,{employment_type:'clt'}),
      part('open-untyped','06:00','17:00',null,{employment_type:null}),
    ],plan,'unused',false);
    await page.goto(location.replace('view=list','view=day'));
    await tone('available').nth(1).waitFor();
    assert.equal(await employment.inputValue(),'');
    const period = page.getByRole('group',{name:'Navegação por período'}).locator('[aria-live=polite]');
    const dateLabel = await period.innerText();
    const scope = page.getByRole('region',{name:'Seleção da escala'});
    const selection = await scope.innerText();
    function luminance(rgb) {
      const [r,g,b] = rgb.match(/\d+/g).map(channel => Number(channel)/255)
        .map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
      return 0.2126*r + 0.7152*g + 0.0722*b;
    }
    for (const width of [1440,390,360]) {
      await page.setViewportSize({width,height:900});
      for (const dark of [false,true]) {
        await setDark(dark);
        const colors = new Set();
        for (const [index,label] of labels.entries()) {
          await chooseEmployment(label);
          assert.equal(await period.innerText(),dateLabel);
          assert.equal(await scope.innerText(),selection);
          assert.equal(await tone('day').count(),index ? 1 : 4);
          assert.equal(await tone('night').count(),index ? 1 : 3);
          assert.equal(await tone('available').count(),[2,1,0,0][index]);
          if (index < 2) {
            const red = await tone('available').first().evaluate(el => getComputedStyle(el).color);
            assert.equal(red,dark ? 'rgb(253, 162, 172)' : 'rgb(171, 57, 76)');
          }
          if (index) assert.ok((await tone('night').innerText()).includes(doctors[index-1].name));
          for (const kind of ['day','night']) {
            const item = tone(kind).first();
            assert.ok((await item.innerText()).includes(kind === 'day' ? 'Diurno' : 'Noturno'));
            const [bg,fg] = await item.evaluate(el => [getComputedStyle(el).backgroundColor,getComputedStyle(el).color]);
            const [light,deep] = kind === 'day' ? [bg,fg] : [fg,bg];
            assert.ok((luminance(light)+0.05)/(luminance(deep)+0.05) >= 4.5, label + ' ' + kind);
            colors.add(bg);
          }
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (width < 768) await employment.evaluate(el => window.scrollBy(0,el.getBoundingClientRect().top-64));
          if (width !== 390) await capture('employment-' + [width,dark?'dark':'light',label].join('-'));
        }
        assert.equal(colors.size,8);
      }
    }
    await page.setViewportSize({width:1440,height:1000});
    await employment.press('Enter');
    const menu = page.getByRole('listbox',{name:'Vínculo do plantão'});
    await menu.press('Home');
    await menu.press('ArrowDown');
    await menu.press('Enter');
    assert.equal(await employment.inputValue(),'clt');
    await switchView('Semana');
    await chooseEmployment('Prefeitura');
    await grid.getByText(doctors[1].name).first().waitFor();
    await switchView('Mês');
    await chooseEmployment('Terceirizados');
    await grid.getByText(doctors[2].name).first().waitFor();
    await page.getByRole('navigation',{name:'Visualização da escala'}).getByRole('button',{name:'Plantões'}).click();
    await chooseEmployment('CLT');
    assert.equal(await tone('night').count(),1);
    await capture('employment-list');
    await page.getByText('Filtros avançados',{exact:true}).click();
    await page.getByRole('combobox',{name:'Médico',exact:true}).selectOption('ana');
    await chooseEmployment('Terceirizados');
    await panel.getByText(/Nenhum plantão ou vaga corresponde/).waitFor();
    await chooseEmployment('CLT');
    assert.equal(await tone('day').count(),1);
    assert.equal(await tone('available').count(),0);
    await page.getByRole('button',{name:'Escala Master',exact:true}).click();
    await page.getByRole('heading',{name:'Rotina dos médicos fixos'}).waitFor();
    assert.equal(await page.locator('[data-schedule-employment]').count(),0);
    assert.equal(await employment.count(),0);
    await page.getByRole('button',{name:'Escala Geral',exact:true}).click();
    await page.getByRole('button',{name:/Edição bloqueada/}).waitFor();
    assert.equal(await employment.inputValue(),'clt');
    checks.push('Vínculo do plantão, vagas, cores, filtros, teclado e isolamento da Master');

    // Both doctors also work as third parties. Contract models do not set the label.
    doctors[0].contract_model='scp';
    doctors[1].contract_model='pj';
    sector.coverage_periods = [
      {kind:'day',startTime:'07:00',endTime:'19:00',requiredDoctors:1},
      {kind:'night',startTime:'19:00',endTime:'07:00',requiredDoctors:1},
    ];
    rows = [
      withPost(part('first','07:00','13:00','ana',{employment_type:'clt',status:'confirmed'}),'split',1,plan),
      withPost(part('second','13:00','19:00','bruno',{employment_type:'concursado'}),'split',1,plan),
      ...['ana','bruno'].map(id => part('extra-'+id,'19:00','07:00',id,{coverage_mode:'adhoc',employment_type:'pj'})),
      part('legacy','08:00','14:00','clara',{employment_type:null}),
      part('open-planned','14:00','19:00',null,{employment_type:'clt'}),
      part('open-untyped','19:00','07:00',null,{employment_type:null}),
    ];
    await page.goto(location.replace('view=list','view=day'));
    await tone('available').nth(1).waitFor();
    const expected = [
      ['07:00–13:00',doctors[0].name,'CLT'], ['13:00–19:00',doctors[1].name,'Prefeitura'],
      ['19:00–07:00',doctors[0].name,null], ['19:00–07:00',doctors[1].name,null],
      ['08:00–14:00',doctors[2].name,'Sem vínculo'],
      ['14:00–19:00','Vaga aberta','CLT (previsto)'], ['19:00–07:00','Vaga aberta','Sem vínculo'],
    ];
    const badges = panel.locator('[data-employment-badge]');
    for (const width of [1440,390,360]) {
      await page.setViewportSize({width,height:width === 1440 ? 1100 : 1000});
      for (const dark of [false,true]) {
        await setDark(dark);
        const theme = dark ? 'escuro' : 'claro';
        for (const view of ['Dia','Semana','Mês']) {
          await switchView(view);
          await tone('available').nth(1).waitFor();
          assert.equal(await badges.count(),expected.filter(item=>item[2]).length);
          for (const [time,name,contract] of expected) {
            const card = grid.locator('.nv-grid-shift').filter({hasText:name}).filter({hasText:time});
            const badge = card.locator('[data-employment-badge]');
            if (!contract) { assert.equal(await badge.count(),0); continue; }
            assert.equal(await badge.innerText(),contract);
            const [bg,fg,fits] = await badge.evaluate(el => [
              getComputedStyle(el).backgroundColor,getComputedStyle(el).color,
              el.scrollWidth <= el.clientWidth + 1 && el.closest('button').scrollWidth <= el.closest('button').clientWidth + 1,
            ]);
            const values = [luminance(bg), luminance(fg)];
            assert.ok((Math.max(...values)+0.05)/(Math.min(...values)+0.05) >= 4.5,contract);
            assert.ok(fits, [view,width,contract].join(' '));
          }
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (width === 1440 || view === 'Dia') {
            if (width < 768) await employment.evaluate(el => window.scrollBy(0,el.getBoundingClientRect().top - 64));
            await page.mouse.move(0,0);
            await capture(`geral-${view}-${width}-${theme}`,view === 'Mês');
          }
        }
        await page.getByRole('navigation',{name:/^Visualização da escala/})
          .getByRole('button',{name:width === 1440 ? 'Plantões' : 'Lista',exact:true}).click();
        await tone('available').nth(1).waitFor();
        assert.equal(await badges.count(),expected.filter(item=>item[2]).length);
        await panel.getByText('Confirmado',{exact:true}).first().waitFor();
        await panel.getByText('Aguardando confirmação',{exact:true}).first().waitFor();
        if (width === 1440) await capture(`geral-lista-${width}-${theme}`);
      }
    }
    await switchView('Dia');
    await tone('available').nth(1).waitFor();
    await chooseEmployment('Terceirizados');
    assert.equal(await tone('night').count(),2);
    assert.equal(await tone('day').count(),0);
    await chooseEmployment('Prefeitura');
    assert.match(await tone('day').innerText(),/Bruno Reis/);
    await chooseEmployment('Geral');
    assert.equal(await badges.count(),expected.filter(item=>item[2]).length);
    checks.push('Geral com CLT e Prefeitura no mesmo posto, extras PJ, sem vínculo, vagas e situações da lista');

    if (labelDb) {
      const { checkScheduleLabels } = await import('./scheduleLabels.browser.mjs');
      const switchCompany = async second => {
        await labelDb.login(second ? 2 : 1);
        org.id = second ? 'company-b' : 'fixture-org';
        org.settings = companySettings.get(org.id) ?? { specialties:['Cirurgia'],requiredDocuments:[] };
        org.name = second ? 'Empresa B de homologação' : 'Empresa de homologação';
        for (const resource of [staff, unit, sector, ...doctors, ...rows]) resource.organization_id = org.id;
      };
      await checkScheduleLabels({page, pageUrl, location, capture, setDark, grid, checks, labelDb, switchCompany, chooseEmployment, staff, writes});
    }
    assert.equal(writes.length,labelDb ? 2 : 0);
    writes = [];
    seed([part('paid','07:00','13:00','ana',{payment_status:'paid'}),part('editable','13:00','19:00','bruno')]);
    await page.setViewportSize({width:1440,height:1000});
    await load();
    await openRow();
    const paid = intervals.getByRole('article').filter({hasText:doctors[0].name});
    const editable = intervals.getByRole('article').filter({hasText:doctors[1].name});
    await editable.getByRole('combobox',{name:'Vínculo',exact:true}).waitFor();
    await paid.waitFor();
    assert.equal(await paid.getByRole('combobox').count(),0);
    assert.equal(await paid.getByRole('button',{name:'Editar etiquetas'}).count(),0);
    await capture('ficha-trecho-pago');
    seed([part('extra-ana','07:00','19:00','ana',{employment_type:'pj',employer_name:'Empresa de teste'})]);
    await load();
    await openRow();
    await intervals.getByRole('combobox',{name:'Vínculo',exact:true}).waitFor();
    await intervals.getByRole('button',{name:/^(Editar|Ver) etiquetas$/}).waitFor();
    await setDark(false);
    await capture('ficha-plantao-inteiro');
    await page.getByRole('button',{name:'Editar plantão',exact:true}).click();
    await form.getByRole('combobox',{name:'Vínculo',exact:true}).waitFor();
    assert.equal(await form.locator('details[open]').count(),0);
    assert.equal(writes.length,0);
    checks.push('Trecho pago protegido, outro trecho editável e vínculo no formulário principal');
    // At 14:00 the 08:00 post and 13:00 gap have already started. Only 15:00 accepts applications.
    const date = coverageLocalDate(Date.now() - 86400000, zone);
    await page.clock.setFixedTime(new Date(date + 'T14:00:00-03:00'));
    sector.coverage_periods[0].requiredDoctors = 4;
    const partial = { ...plan, date };
    rows = [
      withPost(part('covered','07:00','13:00','ana',{date,employment_type:'clt'}),'partial',1,partial),
      withPost(part('gap','13:00','19:00',null,{date,employment_type:'pj'}),'partial',1,partial),
      part('uncovered','08:00','14:00',null,{date,employment_type:null,approval_started_at:date+'T08:00:00-03:00'}),
      part('open-future','15:00','19:00',null,{date,employment_type:'clt',approval_started_at:date+'T15:00:00-03:00'}),
      part('night','19:00','07:00','bruno',{date,employment_type:'concursado'}),
    ];
    await page.goto(location.replace(day,date).replace('view=list','view=day'));
    const cell = grid.locator('td').filter({hasText:doctors[0].name});
    const slot = time => cell.locator('.nv-grid-shift').filter({hasText:time});
    const style = card => card.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.backgroundColor,css.borderColor,css.borderStyle,css.color,getComputedStyle(el.querySelector('svg')).color];
    });
    for (const width of [1440,390,360]) {
      await page.setViewportSize({width,height:width === 1440 ? 1050 : 1000});
      for (const dark of [false,true]) {
        await setDark(dark);
        for (const view of ['Dia','Semana','Mês']) {
          await switchView(view);
          await page.mouse.move(0,0);
          await slot('15:00–19:00').getByText('Vaga aberta',{exact:true}).waitFor();
          const red = await style(slot('15:00–19:00'));
          assert.equal(red[3],dark ? 'rgb(253, 162, 172)' : 'rgb(171, 57, 76)');
          assert.equal(red[4],red[3]);
          for (const time of ['08:00–14:00','13:00–19:00']) {
            const card = slot(time);
            assert.deepEqual(await style(card),red);
            assert.match(await card.innerText(),/Vaga aberta/);
            assert.match(await card.getAttribute('title'),/^Vaga aberta/);
          }
          assert.doesNotMatch(await slot('13:00–19:00').innerText(),/PJ \(previsto\)/);
          assert.match(await slot('07:00–13:00').innerText(),/Ana Ribeiro[\s\S]*CLT/);
          assert.equal(await slot('07:00–13:00').getAttribute('data-schedule-tone'),'day');
          assert.equal(await slot('19:00–07:00').getAttribute('data-schedule-tone'),'night');
          const planned = cell.locator('[data-schedule-tone="planned"]');
          assert.match(await planned.innerText(),/Posto previsto por criar/);
          const neutral = await style(planned);
          assert.equal(neutral[2],'dashed');
          assert.notEqual(neutral[0],red[0]);
          assert.notEqual(neutral[3],red[3]);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (width < 768) await employment.evaluate(el => window.scrollBy(0,el.getBoundingClientRect().top - 64));
          await capture(`vagas-${view}-${width}-${dark?'escuro':'claro'}`,width === 1440 && view === 'Mês');
        }
      }
    }
    checks.push('Cartões de vaga publicada, posto sem médico e trecho descoberto idênticos, previsão neutra e tracejada');
    assert.equal(writes.length,0);
  } else if (calendarOnly) {
    await page.goto(pageUrl+'/relatorios/plantoes');
    await checkCalendar(page,capture);
    checks.push('Calendário, intervalos e relógio');
    await page.goto(pageUrl+'/escala/presenca');
    await page.getByText('Revisão de presença',{exact:true}).click();
    const effective = page.getByLabel('Data e horário efetivos',{exact:true});
    const submitted = () => effective.evaluate(el=>new FormData(el.form).get('effective'));
    await effective.fill('290220282359');
    assert.equal(await submitted(),'2028-02-29T23:59');
    await effective.fill('');
    await page.getByRole('button',{name:'Abrir calendário · Data e horário efetivos'}).click();
    const calendar = page.locator('.nv-calendar:not([inert])');
    const date = await calendar.locator('button[aria-current=date]').getAttribute('data-day');
    await calendar.locator('button[aria-current=date]').click();
    await calendar.getByRole('group',{name:'Horas'}).getByText('19',{exact:true}).click();
    await calendar.getByRole('group',{name:'Minutos'}).getByText('07',{exact:true}).click();
    await capture('manual-attendance');
    await calendar.getByText('Aplicar 19:07').click();
    assert.equal(await submitted(),date+'T19:07');
    checks.push('Registro de presença preserva o horário civil e a data da unidade');
    await load();
    await page.getByRole('button',{name:'Escala Master',exact:true}).click();
    await page.getByRole('button',{name:'Cadastrar médico fixo',exact:true}).click();
    const master = page.locator('dialog[open]').last();
    const start = master.getByLabel('Início',{exact:true});
    const end = master.getByLabel('Término',{exact:true});
    await start.fill('1907');
    await end.fill('0712');
    await master.getByText('O plantão termina no dia seguinte.').waitFor();
    await capture('master-night');
    await master.getByLabel('Primeiro dia da recorrência',{exact:true}).fill('29022028');
    const until = master.getByLabel('Data final opcional',{exact:true});
    await until.fill('28022028');
    assert.equal(await until.evaluate(el=>el.validity.valid),false);
    await until.press('ArrowDown');
    assert.equal(await calendar.locator('[data-day="2028-02-28"]').isDisabled(),true);
    await calendar.locator('[data-day="2028-03-01"]').click();
    assert.equal(await until.inputValue(),'01/03/2028');
    checks.push('Escala Master conserva turno noturno e limites da recorrência');
    assert.equal(writes.length,0);
  } else if (selectionOnly) {
    seed([part('primary','07:00','19:00','ana')]);
    await page.setViewportSize({width:360,height:760});
    await page.goto(pageUrl+'/escala');
    await page.getByRole('combobox',{name:'Unidade',exact:true}).selectOption(unit.id);
    const initialScope = page.getByRole('button',{name:/^Setores ·/});
    await initialScope.tap();
    const sectorList = page.getByRole('listbox',{name:'Setores'});
    await sectorList.waitFor();
    await page.waitForFunction(() => {
      const panel = document.querySelector('.nv-options:not([inert])');
      return panel && getComputedStyle(panel).opacity === '1';
    });
    await capture('setores-inicio-360');
    await page.getByRole('button',{name:'Selecionar vários'}).tap();
    for (const name of ['Cirurgia geral','Clínica médica']) {
      await sectorList.getByRole('option',{name,exact:true}).tap();
    }
    assert.equal(await page.getByRole('combobox',{name:'Vínculo do plantão'}).count(),0);
    await page.getByRole('button',{name:'Concluir',exact:true}).tap();
    await sectorList.waitFor({state:'hidden'});
    await initialScope.getByText('2 setores selecionados').waitFor();
    await page.getByRole('combobox',{name:'Vínculo do plantão'}).waitFor();
    checks.push('Seleção inicial de vários setores em 360 px abre a grade só ao concluir');
    await page.setViewportSize({width:1440,height:1000});
    await load();
    const jump = page.getByLabel('Ir para data',{exact:true});
    await jump.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    assert.equal(await jump.inputValue(),nextDay.split('-').reverse().join('/'));
    await jump.fill(day.split('-').reverse().join('/'));
    assert.equal(await jump.inputValue(),day.split('-').reverse().join('/'));
    checks.push('Navegação de data por teclado na escala e retorno por digitação');
    const sectors = page.getByRole('button',{name:/^Setores ·/});
    const list = () => page.getByRole('listbox');
    const menu = () => page.locator('.nv-options:not([inert])');
    const checkBounds = async () => {
      await list().waitFor();
      await page.waitForTimeout(220);
      const box = await menu().boundingBox();
      const {width,height} = page.viewportSize();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,JSON.stringify(box));
    };
    for (const mobile of [false,true]) {
      await page.setViewportSize(mobile ? {width:375,height:740} : {width:1440,height:1000});
      await page.emulateMedia({reducedMotion:mobile?'reduce':'no-preference'});
      await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),mobile);
      if (mobile) await sectors.tap(); else await sectors.press('Enter');
      await checkBounds();
      const search = menu().getByRole('combobox');
      await search.fill('sem resultado');
      await menu().getByText('Nenhum resultado encontrado.').waitFor();
      await search.fill('clinica');
      await search.press('Enter');
      await list().waitFor({state:'hidden'});
      await sectors.getByText('Clínica médica').waitFor();
      await sectors.click();
      await menu().getByText('Selecionar vários').click();
      await list().getByText('Cirurgia geral').click();
      await menu().getByText('2 setores selecionados').waitFor();
      await checkBounds();
      assert.equal(await list().getByRole('option',{selected:true}).count(),2);
      await capture(mobile?'mobile-dark':'desktop-light');
      await menu().getByText('Concluir').click();
      await list().waitFor({state:'hidden'});
      await sectors.getByText('2 setores selecionados').waitFor();
      await sectors.click();
      await menu().getByText('Selecionar todos').click();
      await list().waitFor({state:'hidden'});
      await sectors.getByText('Todos os setores').waitFor();
      await sectors.click();
      await menu().getByText(/Inclui novos setores/).waitFor();
      await menu().getByText('Selecionar vários').click();
      await menu().getByText('Limpar seleção').click();
      await menu().getByText('0 setores selecionados').waitFor();
      await list().getByText('Cirurgia geral').click();
      await checkBounds();
      await page.keyboard.press('Escape');
      await list().waitFor({state:'hidden'});
      await sectors.getByText('Todos os setores').waitFor();
      assert.ok(await sectors.evaluate(el => el === document.activeElement));
      await sectors.click();
      await list().getByText('Cirurgia geral').click();
      await list().waitFor({state:'hidden'});
      await sectors.getByText('Cirurgia geral').waitFor();
      await sectors.click();
      await page.mouse.click(3,150);
      await list().waitFor({state:'hidden'});
      const field = page.getByRole('combobox',{name:'Unidade',exact:true}).first();
      if (mobile) await field.tap(); else await field.click();
      await checkBounds();
      await list().getByText(unit.name).click();
      await list().waitFor({state:'hidden'});
      assert.equal(await field.inputValue(),unit.id);
      checks.push(mobile?'Seleção no celular escuro e movimento reduzido':'Seleção no desktop claro');
    }
    await page.setViewportSize({width:1280,height:860});
    await openRow();
    await panel.getByRole('button',{name:'Substituir médico'}).click();
    await doctorField.click();
    await checkBounds();
    await capture('modal-dark');
    await page.keyboard.press('Escape');
    await list().waitFor({state:'hidden'});
    assert.ok(await doctorField.evaluate(el => el === document.activeElement && el.closest('dialog').open));
    await doctorField.press('b');
    await menu().getByRole('combobox').fill('bruno');
    await page.keyboard.press('Enter');
    await list().waitFor({state:'hidden'});
    assert.equal(await doctorField.inputValue(),'bruno');
    checks.push('Seleção dentro da ficha e retorno de foco');
    // Leave the unsaved replacement draft in its tab, with the navigation guard intact.
    page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.route('**/api/workspace/overview?*', route => route.fulfill({json:{schedule:{},units:{},issues:[]}}));
    await page.goto(pageUrl+'/financeiro');
    const period = page.locator('#finance-filter-fields select').first();
    await period.selectOption('month');
    const ref = page.getByLabel('Referência',{exact:true});
    await ref.fill('022028');
    await ref.press('ArrowDown');
    await menu().getByRole('button',{name:'Março',exact:true}).click();
    assert.equal(await ref.inputValue(),'03/2028');
    checks.push('Competência mensal sem mudança de dia');
    await period.click();
    await checkBounds();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.equal(await period.inputValue(),'all');
    assert.ok(await page.locator('#finance-filter-fields input').first().isDisabled());
    checks.push('Período financeiro e referência desabilitada');
    await page.goto(pageUrl+'/relatorios/plantoes');
    const company = page.getByRole('combobox',{name:'Empresa',exact:true});
    await company.click();
    await checkBounds();
    await list().getByText(org.name).click();
    assert.equal(await company.inputValue(),org.id);
    checks.push('Empresa no relatório de plantões');
    await page.goto(pageUrl+'/unidades');
    await page.getByRole('button',{name:'Nova Unidade',exact:true}).click();
    await page.getByRole('button',{name:/^Especialidades ·/}).click();
    await checkBounds();
    await list().getByText('Cirurgia',{exact:true}).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:/Especialidades · Todas as especialidades/}).waitFor();
    checks.push('Especialidades no cadastro de unidade');
    await page.goto(pageUrl+'/configuracoes/documentos');
    await page.getByRole('button',{name:'Nova exigência',exact:true}).click();
    const radio = page.getByRole('radio',{name:/Unidades específicas/});
    await radio.check();
    const required = page.getByRole('checkbox',{name:'Documento obrigatório'});
    const previous = await required.isChecked();
    await required.click();
    assert.equal(await required.isChecked(),!previous);
    for (const input of [radio, required]) assert.equal(await input.evaluate(el=>getComputedStyle(el).appearance),'none');
    await capture('documentos');
    await page.getByRole('button',{name:/^Unidades ·/}).click();
    await checkBounds();
    await list().getByText(unit.name).click();
    await page.keyboard.press('Escape');
    assert.ok(await radio.isChecked());
    checks.push('Radio, checkbox independente e unidades na configuração de documentos');
    assert.equal(writes.length,0);
  } else if (settlementOnly) {
    seed([part('vacancy','07:00','10:00',null),part('primary','10:00','19:00','ana',{
      employment_type:'pj',employer_name:'Clínica de teste',payment_amount:1200,
      settlement:{version:'v1',state:'scheduled',balance:1200,paid:0,advance:true,released:true},
    })]);
    await load();
    await page.getByRole('button',{name:'Visão financeira'}).click();
    await page.getByText('Aguardando pagamento',{exact:true}).last().waitFor();
    await openRow();
    const roster = page.locator('#shift-roster');
    await roster.getByText('75% coberto').waitFor();
    const doctorCard = roster.getByRole('article').filter({hasText:'Ana Ribeiro'});
    const dialog = page.locator('dialog[open]');
    const tab = name=>dialog.getByRole('tab',{name,exact:true});
    const action = name=>dialog.getByRole('button',{name,exact:true});
    const oneDialog = async () => {
      assert.equal(await dialog.count(),1);
      assert.ok(await dialog.evaluate(el=>[el,...el.querySelectorAll('*')].filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1 && getComputedStyle(n).overflowX==='visible').length===0));
    };
    assert.equal(await dialog.getByRole('tab').count(),3);
    assert.equal(await roster.locator('details').count(),0);
    await oneDialog();
    const lengths = await bar.getByRole('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().width));
    assert.equal(lengths.length,2);
    assert.ok(Math.abs(lengths[1] - 3 * lengths[0]) < 1);
    await tab('Visão geral').press('End');
    await dialog.getByText('Intervalos e aprovações',{exact:true}).waitFor();
    await dialog.getByText(/10:00–19:00/).last().waitFor();
    await tab('Dados operacionais').press('Home');
    assert.equal(await doctorCard.getByRole('link',{name:'Enviar WhatsApp'}).getAttribute('href'),'https://wa.me/5511987654321');
    await action('Dados do profissional').click();
    await oneDialog();
    await action('Voltar').click();
    await action('Check-in / Check-out').click();
    await dialog.getByRole('button',{name:'Aproximar mapa'}).click();
    await action('Regularizar presença').click();
    await action('Salvar regularização').waitFor();
    await action('Cancelar').click();
    await dialog.getByText(/Dentro do perímetro/).first().waitFor();
    await oneDialog();
    await capture('presence');
    await action('Voltar').click();
    await action('Histórico').click();
    await action('Consultar histórico financeiro').click();
    await dialog.getByText('Nenhuma alteração financeira registrada.').waitFor();
    await oneDialog();
    await action('Voltar').click();
    checks.push('Proporção, abas por teclado, profissional, contato, GPS e histórico no mesmo diálogo');
    await capture('desktop');
    await tab('Financeiro').click();
    await capture('finance');
    for (const width of [768,390,360]) {
      await page.setViewportSize({width,height:844});
      await oneDialog();
      await capture('finance-'+width);
      await tab('Dados operacionais').click();
      await oneDialog();
      await capture('operations-'+width);
      await tab('Financeiro').click();
    }
    await page.setViewportSize({width:1440,height:900});
    await action('Marcar como pago').click();
    await oneDialog();
    const paidOn = page.getByLabel('Data do pagamento',{exact:true});
    const iso = await page.locator('[name=cashDate]').inputValue();
    assert.equal(await paidOn.inputValue(),iso.split('-').reverse().join('/'));
    await paidOn.press('ArrowDown');
    const calendar = page.locator('.nv-calendar:not([inert])');
    const tomorrow = new Date(iso+'T00:00:00Z');
    tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
    assert.ok(await calendar.locator('[data-day="'+tomorrow.toISOString().slice(0,10)+'"]').isDisabled());
    await capture('payment-calendar');
    await calendar.getByText('Ir para hoje',{exact:true}).click();
    assert.equal(await paidOn.evaluate(el=>new FormData(el.form).get('cashDate')),iso);
    await page.locator('[name=cashAmount]').fill('800');
    await page.locator('[name=cashMethod]').selectOption('pix');
    await page.locator('form').getByRole('button',{name:'Confirmar pagamento'}).click();
    const registered = dialog.getByLabel('Dados financeiros registrados');
    await registered.getByText('Parcialmente pago',{exact:true}).waitFor();
    assert.equal(writes.length,1);
    assert.equal(writes[0].amount,800);
    assert.match(await registered.innerText(),/400,00/);
    await tab('Visão geral').click();
    await doctorCard.getByText('Parcialmente pago',{exact:true}).waitFor();
    await tab('Financeiro').click();
    await action('Marcar como pendente').click();
    await action('Estornar').click();
    await oneDialog();
    await action('Confirmar estorno').click();
    assert.equal(writes.length,1);
    await dialog.getByLabel('Justificativa',{exact:true}).fill('Correção de teste');
    await action('Confirmar estorno').click();
    await registered.getByText('Aguardando pagamento',{exact:true}).waitFor({state:'attached'});
    if (await action('Voltar').count()) await action('Voltar').click();
    assert.equal(writes.length,2);
    assert.equal(writes[1].reverse_id,writes[0].id);
    await tab('Visão geral').click();
    checks.push('Pagamento antecipado, baixa parcial, saldo e estorno justificado');
    for (const dark of [false,true]) for (const width of [1440,768,390,360]) {
      await page.setViewportSize({width,height:844});
      await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),dark);
      await page.waitForTimeout(300);
      assert.equal(await roster.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await capture('roster-'+width+'-'+(dark?'dark':'light'));
      if (width === 360) {
        await doctorCard.scrollIntoViewIfNeeded();
        await capture('doctor-'+(dark?'dark':'light'));
      }
    }
    checks.push('Temas e larguras 1440, 768, 390 e 360 px');
    await roster.getByRole('button',{name:'Adicionar médico'}).click();
    assert.equal(await form.getByLabel('Início do intervalo',{exact:true}).inputValue(),'07:00');
    assert.equal(await form.getByLabel('Fim do intervalo',{exact:true}).inputValue(),'10:00');
    await selectDoctor('Médico','bruno');
    await capture('add');
    const commitEditor = async () => {
      await page.getByRole('button',{name:'Salvar plantão',exact:true}).click();
      await form.waitFor({state:'detached'});
    };
    await commitEditor();
    await roster.getByText('100% coberto').waitFor();
    await page.waitForTimeout(320);
    await capture('two-doctors');
    await page.setViewportSize({width:1440,height:900});
    await capture('two-desktop');
    await page.setViewportSize({width:360,height:844});
    await action('Check-in / Check-out').click();
    await dialog.getByRole('button',{name:/Bruno Reis/}).click();
    await dialog.getByText(/Sem coordenadas registradas/).waitFor();
    assert.equal(await action('Aproximar mapa').count(),0);
    await capture('empty-presence');
    await action('Voltar').click();
    checks.push('Presença por trecho sem registros, sem coordenadas e sem mapa fictício');
    const second = roster.getByRole('article').filter({hasText:'Bruno Reis'});
    const clt = second.locator('[data-employment-badge="clt"]');
    assert.equal(await clt.innerText(),'CLT');
    assert.equal(await second.getByRole('combobox',{name:'Vínculo',exact:true}).inputValue(),'clt');
    assert.ok(await clt.evaluate(el => getComputedStyle(el).color !== getComputedStyle(el).backgroundColor));
    await second.getByRole('button',{name:'Substituir médico'}).click();
    await oneDialog();
    await selectDoctor('Médico','clara');
    assert.equal(await form.getByLabel('Fim do médico',{exact:true}).inputValue(),'10:00');
    await commitEditor();
    await roster.getByRole('article').filter({hasText:'Clara Melo'}).getByRole('button',{name:'Remover médico'}).click();
    await page.getByRole('dialog',{name:'Remover médico?'}).getByRole('button',{name:'Remover médico'}).click();
    await roster.getByText('75% coberto').waitFor();
    assert.equal(rows.filter(row=>row.status==='open').length,1);
    checks.push('Preenchimento automático, substituição, remoção e recomposição da vaga');
    await bar.getByRole('button',{name:/07:00–10:00/}).click();
    assert.equal(await form.getByLabel('Início do intervalo',{exact:true}).inputValue(),'07:00');
    assert.equal(await form.getByLabel('Fim do intervalo',{exact:true}).inputValue(),'10:00');
    checks.push('O trecho de vaga e Adicionar médico abrem o mesmo intervalo');
    await selectDoctor('Médico','bruno');
    await action('Cancelar').click();
    await action('Retomar para salvar').waitFor();
    await oneDialog();
    await action('Retomar para salvar').click();
    assert.equal(await doctorField.inputValue(),'bruno');
    await action('Cancelar').click();
    await action('Descartar e bloquear').click();
    await form.waitFor({state:'detached'});
    await action('Fechar detalhes').click();
    await dialog.waitFor({state:'detached'});
    checks.push('Proteção de rascunho na mesma ficha, retomada e descarte sem salvar');

    await page.setViewportSize({width:1440,height:900});
    seed([part('split','07:00','19:00','ana')]);
    await load(); await openRow();
    await action('Adicionar médico').click();
    await selectDoctor('Médico do segundo intervalo','bruno');
    await button('Aplicar divisão').click();
    await oneDialog();
    await commitEditor();
    assert.deepEqual(rows.filter(row=>row.status!=='cancelled').map(row=>[row.start_time,row.end_time,row.doctor_id]),
      [['07:00','13:00','ana'],['13:00','19:00','bruno']]);
    await roster.getByText('100% coberto').waitFor();
    await action('Fechar detalhes').click();
    await dialog.waitFor({state:'detached'});
    checks.push('Fracionamento de plantão integral em duas alocações de seis horas');

    seed([part('whole','07:00','19:00','ana',{employment_type:'pj',payment_frequency:'monthly',payment_amount:1500,
      settlement:{version:'full',state:'scheduled',balance:1500,paid:0,advance:false,released:true}})]);
    await load(); await openRow();
    await roster.getByText('100% coberto').waitFor();
    await action('Editar plantão').click();
    await form.waitFor();
    await oneDialog();
    await capture('edit');
    await action('Cancelar').click();
    await tab('Financeiro').click();
    await registered.getByText('Mensal',{exact:true}).waitFor();
    await action('Marcar como pago').click();
    await page.locator('[name=cashMethod]').selectOption('pix');
    await action('Confirmar pagamento').click();
    await registered.getByText('Pago',{exact:true}).waitFor();
    assert.equal(writes.length,1);
    assert.equal(writes[0].amount,1500);
    await registered.getByText(writes[0].paid_on.split('-').reverse().join('/'),{exact:true}).waitFor();
    assert.equal(await action('Marcar como pago').count(),0);
    await action('Movimentações').click();
    await action('Estornar').waitFor();
    await oneDialog();
    await page.keyboard.press('Escape');
    await tab('Financeiro').waitFor();
    await action('Fechar detalhes').click();
    await dialog.waitFor({state:'detached'});
    checks.push('Plantão integral, edição, mensal quitado, movimentações e retorno por Escape');

    seed([part('cash','07:00','13:00','ana',{employment_type:'pj',payment_amount:600,
      settlement:{version:'cash',state:'scheduled',balance:600,paid:0,advance:false,released:true}}),
      part('month','13:00','19:00','bruno',{employment_type:'pj',payment_amount:900,payment_frequency:'monthly',
        settlement:{version:'month',state:'pending',balance:900,paid:0,advance:false,released:false,reason:'Aguarda vencimento'}})]);
    await load(); await openRow();
    await tab('Financeiro').click();
    const monthly = dialog.getByRole('article').filter({hasText:'Bruno Reis'});
    await monthly.getByText('Mensal',{exact:true}).waitFor();
    assert.equal(await monthly.getByRole('button',{name:'Marcar como pago'}).count(),0);
    assert.match(await dialog.getByLabel('Repasses por trecho').innerText(),/1.500,00/);
    await action('Marcar como pago').click();
    await page.locator('[name=cashMethod]').selectOption('pix');
    await action('Confirmar pagamento').click();
    await registered.getByText('Pago',{exact:true}).waitFor();
    assert.equal(writes[0].target,'cash');
    assert.equal(writes[0].amount,600);
    assert.equal(rows.find(row=>row.id==='month').settlement.balance,900);
    assert.equal(await monthly.getByRole('button',{name:'Marcar como pendente'}).count(),0);
    await dialog.getByText('Baixa registrada.',{exact:true}).waitFor({state:'hidden'});
    await capture('split-finance');
    await action('Fechar detalhes').click();
    await dialog.waitFor({state:'detached'});
    checks.push('Pagamento à vista em um trecho mantém o saldo mensal bloqueado do outro médico');

    seed([part('open','07:00','19:00',null,{employment_type:null})]);
    await load(); await openRow(0,true);
    await roster.getByText('0% coberto',{exact:true}).waitFor();
    await action('Check-in / Check-out').click();
    await dialog.getByText(/Sem médico escalado para registrar presença/).waitFor();
    await action('Voltar').click();
    await tab('Financeiro').click();
    await dialog.getByText(/Nenhum trecho com repasse/).waitFor();
    await action('Fechar detalhes').click();
    await dialog.waitFor({state:'detached'});
    checks.push('Posto inteiramente descoberto e estados vazios');

    staff.role='Escalista';
    seed([part('restricted','07:00','19:00','ana',{employment_type:'pj',payment_amount:2000,
      settlement:{version:'x',state:'scheduled',balance:2000,paid:0,released:true}})]);
    await load(); await openRow();
    assert.equal(await tab('Financeiro').count(),0);
    assert.equal(await action('Marcar como pago').count(),0);
    assert.equal(await action('Movimentações').count(),0);
    assert.equal(await action('Check-in / Check-out').count(),0);
    assert.equal(await dialog.getByRole('link',{name:'Enviar WhatsApp'}).count(),0);
    assert.doesNotMatch(await roster.innerText(),/R\$|Aguardando pagamento|À vista/);
    await tab('Dados operacionais').click();
    await oneDialog();
    await capture('restricted');
    checks.push('Escalista sem valores, ações financeiras, presença administrativa ou telefone');

  } else if (pricingOnly) {
    rateRows[0].duration_minutes = 720;
    await page.goto(`${pageUrl}/configuracoes/valores-plantoes`);
    await page.getByRole('heading',{name:'Valores de plantões'}).waitFor();
    await page.getByText(/125,00\/h/).waitFor();
    const simulator = page.getByRole('region',{name:'Simulador de tarifas'});
    const full = simulator.getByRole('region',{name:'Plantão de 12h',exact:true});
    const fractional = simulator.getByRole('region',{name:'Plantão de 6h30',exact:true});
    const split = simulator.getByRole('region',{name:'Dois trechos de 6h',exact:true});
    await simulator.getByRole('combobox',{name:'Unidade',exact:true}).selectOption(unit.id);
    await full.getByText(/1\.500,00/).waitFor();
    await full.getByText('Regra aplicada',{exact:true}).waitFor();
    await fractional.getByText('A regra exige 12 horas. Este trecho tem 6h30min.').waitFor();
    assert.equal(await split.getByText('A regra exige 12 horas. Este trecho tem 6 horas.').count(),2);
    assert.equal(await rateWrites.length,0);
    await capture('00-simulador-1440');

    rateRows[0].duration_minutes = null;
    rateRows.push({ ...rateRows[0], id:'hourly-night', turn:'night', duration_minutes:360, hourly_cents:13000 });
    await page.reload();
    await simulator.getByRole('combobox',{name:'Unidade',exact:true}).selectOption(unit.id);
    await simulator.getByRole('combobox',{name:'Posto',exact:true}).selectOption(sector.id);
    await simulator.getByLabel('Início dos cenários',{exact:true}).fill('13:00');
    await fractional.getByText(/812,50/).waitFor();
    await split.getByText(/750,00/).waitFor();
    await split.getByText(/780,00/).waitFor();
    await split.getByText('19:00–01:00',{exact:true}).waitFor();
    for (const width of [390,360]) {
      await page.setViewportSize({width,height:844});
      assert.equal(await simulator.evaluate(element => element.scrollWidth <= element.clientWidth),true);
      await split.evaluate(element => element.scrollIntoView({block:'end'}));
      await capture(`00-simulador-${width}`);
    }
    await page.setViewportSize({width:1440,height:1000});
    assert.equal(rateWrites.length,0);
    rateRows.pop();
    checks.push('simulador de 12h, 6h30 e dois trechos de 6h, diagnóstico de duração e mudança de turno à noite');

    await page.getByRole('button',{name:'Nova regra'}).click();
    const rule = page.locator('dialog[open]').filter({hasText:'Nova regra financeira'});
    await rule.getByRole('combobox',{name:'Unidade',exact:true}).selectOption(unit.id);
    await rule.getByRole('combobox',{name:/Duração do plantão/}).selectOption('exact');
    await rule.getByLabel('Horas',{exact:true}).fill('6');
    await rule.getByLabel('Minutos adicionais').fill('30');
    await rule.getByLabel('Valor por hora (R$)').fill('1.250,10');
    await rule.getByText('Simular antes de salvar',{exact:true}).click();
    const draftScenario = rule.getByRole('region',{name:'Plantão de 6h30',exact:true});
    await draftScenario.getByText('Regra em edição',{exact:true}).waitFor();
    await draftScenario.getByText(/8\.125,65/).waitFor();
    assert.equal(rateWrites.length,0);
    await capture('01-regra-fracionada-claro');
    await rule.getByRole('button',{name:'Salvar regra'}).click();
    const savedRates = page.getByRole('region',{name:'Valores padrão cadastrados'});
    await savedRates.getByText(/1\.250,10\/h/).waitFor();
    assert.equal(rateWrites[0].rule.duration_minutes,390);
    assert.equal(rateWrites[0].rule.hourly_cents,125010);
    await savedRates.getByRole('listitem').filter({hasText:'6h30min'}).getByRole('button',{name:'Editar regra'}).click();
    const edit = page.locator('dialog[open]').filter({hasText:'Editar regra financeira'});
    assert.equal(await edit.getByLabel('Horas',{exact:true}).inputValue(),'6');
    assert.equal(await edit.getByLabel('Minutos adicionais').inputValue(),'30');
    await edit.getByRole('combobox',{name:/Duração do plantão/}).selectOption('any');
    await edit.getByRole('combobox',{name:'Unidade',exact:true}).selectOption('');
    await edit.getByRole('button',{name:'Salvar regra'}).click();
    await edit.waitFor({state:'hidden'});
    assert.equal(rateWrites[1].rule.duration_minutes,null);
    checks.push('cadastro e edição de valor por hora com máscara, duração específica e qualquer duração');

    const agreement = { mode:'default',hourly_rate_cents:12500,duration_minutes:360,standard_amount_cents:75000,final_amount_cents:75000,
      origin:'hourly_rule',rate:{...rateRows[0],amount_cents:75000},kind:'agreement',changed_at:new Date().toISOString() };
    seed([part('first','07:00','13:00','ana',{employment_type:'pj',employer_name:'PJ sintética',payment_amount:750,payment_agreement:agreement}),
      part('second','13:00','19:00','bruno',{employment_type:'pj',employer_name:'PJ sintética',payment_amount:900,
        payment_agreement:{...agreement,mode:'override',final_amount_cents:90000,override_reason:'Valor fixo combinado.'}})]);
    await load();
    await openRow();
    const summary = form.locator('summary').filter({hasText:'Dados financeiros'});
    await summary.getByText(/750,00/).waitFor();
    assert.equal(await summary.evaluate(element => element.parentElement.open),false);
    await summary.scrollIntoViewIfNeeded();
    await capture('02-previsao-recolhida-claro');
    await summary.click();
    await form.getByText(/125,00\/h/).waitFor();
    await form.getByText('Vencimento previsto sem data definida').waitFor();
    await summary.evaluate(element => element.scrollIntoView({block:'start'}));
    await capture('03-previsao-expandida-claro');
    const end = form.getByLabel('Fim do médico',{exact:true});
    await end.fill('12:30');
    if (await end.inputValue() !== '12:30') {
      await end.focus();
      await end.press('ArrowLeft');
      await end.press('ArrowDown');
    }
    await summary.getByText(/687,50/).waitFor();
    await bar.getByRole('button',{name:/Bruno Reis, 13:00–19:00/}).click();
    await summary.getByText(/900,00/).waitFor();
    if (!await form.getByLabel('Aplicar valor diferenciado').isVisible()) await summary.click();
    assert.equal(await form.getByLabel('Aplicar valor diferenciado').isChecked(),true);
    await summary.evaluate(element => element.scrollIntoView({block:'start'}));
    await capture('04-valor-diferenciado-desktop');
    checks.push('previsão recolhida com atualização pelos horários e acordo individual por segmento');
    await page.getByRole('button',{name:'Cancelar',exact:true}).click();
    await page.getByRole('button',{name:'Descartar e bloquear',exact:true}).click();
    await page.getByRole('button',{name:/Edição bloqueada/}).waitFor();
    await page.getByRole('button',{name:'Usar tema escuro'}).click();
    await page.getByRole('button',{name:/Edição bloqueada/}).click();
    await page.getByRole('button',{name:'Confirmar desbloqueio',exact:true}).click();
    await openRow(1);
    await summary.click();
    await form.getByLabel('Aplicar valor diferenciado').waitFor();
    for (const width of [390,360]) {
      await page.setViewportSize({width,height:844});
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
      assert.equal(await form.evaluate(element => element.scrollWidth <= element.clientWidth),true);
      await summary.evaluate(element => element.scrollIntoView({block:'start'}));
      await capture(`05-valor-diferenciado-escuro-${width}`);
    }
    checks.push('ficha financeira responsiva em 1440, 390 e 360 px nos temas claro e escuro');
  } else if (attendanceOnly) {
    seed([part('earlier','07:00','10:00','bruno'),part('primary','10:00','19:00','ana')]);
    await runAttendanceChecks({ page,context,pageUrl,org,unit,day,location,capture,fixture:attendanceFixture,checks });
  } else {
  seed([part('vacancy','07:00','10:00',null,{employment_type:null}),part('primary','10:00','19:00','ana',
    {status:'confirmed',approval_source:'manual',approval_revision:3,notes:'Registro sintético preservado'})]);
  const original = rows.find(row => row.id === 'primary');
  const withoutPost = row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'coverage_post'));
  await load(); await openRow();
  await capture('01-painel-interativo');
  await bar.getByRole('button',{name:/Ana Ribeiro, 10:00–19:00/}).click();
  assert.equal(await doctorField.inputValue(),'ana');
  assert.equal(await form.getByLabel('Início do médico',{exact:true}).inputValue(),'10:00');
  assert.equal(await form.getByLabel('Fim do médico',{exact:true}).inputValue(),'19:00');
  assert.equal(await form.getByLabel('Data',{exact:true}).inputValue(),day.split('-').reverse().join('/'));
  await capture('03-alocacao-verde');
  await bar.getByRole('button',{name:'Indisponível para captação, 07:00–10:00',exact:true}).click();
  assert.equal(await doctorField.inputValue(),'');
  assert.equal(await form.getByLabel('Início do intervalo',{exact:true}).inputValue(),'07:00');
  assert.equal(await form.getByLabel('Fim do intervalo',{exact:true}).inputValue(),'10:00');
  await capture('02-vaga-vermelha');
  await selectDoctor('Médico','bruno');
  await intervals.getByRole('button',{name:/Bruno Reis.*07:00–10:00/}).waitFor();
  assert.equal(await panel.getByText('12h',{exact:true}).count(),2);
  assert.equal(await bar.getByRole('button',{name:/Vaga aberta/}).count(),0);
  await intervals.getByRole('button',{name:/Ana Ribeiro.*10:00–19:00/}).click();
  assert.equal(await doctorField.inputValue(),'ana');
  assert.equal(await form.getByLabel('Início do médico',{exact:true}).inputValue(),'10:00');
  await selectDoctor('Médico','clara');
  await selectDoctor('Médico','ana');
  await intervals.getByRole('button',{name:/Bruno Reis.*07:00–10:00/}).click();
  assert.equal(await doctorField.inputValue(),'bruno');
  assert.equal(await form.getByLabel('Fim do médico',{exact:true}).inputValue(),'10:00');
  assert.equal(writes.length,0);
  await capture('06-dois-medicos');
  await save();
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].records.map(r=>[r.id,r.start_time,r.end_time,r.doctor_id]),[['vacancy','07:00','10:00','bruno']]);
  assert.deepEqual(withoutPost(rows.find(row => row.id === 'primary')),withoutPost(original));
  assert.equal(await page.getByRole('button',{name:'Ver ficha',exact:true}).count(),2);
  await capture('04-escala-geral');
  await openRow();
  await intervals.getByRole('button',{name:/Ana Ribeiro.*10:00–19:00/}).click();
  assert.equal(await doctorField.inputValue(),'ana');
  await intervals.getByRole('button',{name:/Bruno Reis.*07:00–10:00/}).click();
  assert.equal(await doctorField.inputValue(),'bruno');
  checks.push('vaga 07:00–10:00, campos contextuais, alternância, gravação somente da vaga e reabertura com a alocação original intacta');

  seed([part('vacancy','07:00','08:00'),part('primary','08:00','19:00','ana')]);
  await load(); await openRow();
  await bar.getByRole('button',{name:'Indisponível para captação, 07:00–08:00',exact:true}).click();
  await selectDoctor('Médico','bruno');
  await bar.getByRole('button',{name:/Ana Ribeiro, 08:00–19:00/}).click();
  await selectDoctor('Médico','clara');
  await save();
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].records.map(r=>[r.start_time,r.end_time,r.doctor_id]).sort(),[['07:00','08:00','bruno'],['08:00','19:00','clara']]);
  checks.push('vaga de uma hora e substituição com o mesmo horário em uma operação');

  seed([part('primary','07:00','19:00','ana')],plan,'post',false);
  await load(); await openRow();
  await bar.getByRole('button',{name:/Ana Ribeiro, 07:00–19:00/}).click();
  assert.equal(await doctorField.inputValue(),'ana');
  await button('Dividir plantão').click();
  const secondDoctor = form.getByRole('combobox',{name:/^Médico do segundo intervalo/});
  await secondDoctor.locator('option[value="bruno"]').waitFor({state:'attached'});
  assert.equal(await secondDoctor.inputValue(),'');
  await button('Aplicar divisão').click();
  await intervals.getByRole('button',{name:/Ana Ribeiro.*07:00–13:00/}).waitFor();
  await intervals.getByRole('button',{name:/Intervalo sem médico.*13:00–19:00/}).waitFor();
  assert.equal(writes.length,0);
  await save();
  assert.deepEqual(writes[0].records.map(row=>[row.start_time,row.end_time,row.doctor_id]),[['07:00','13:00','ana']]);
  assert.equal(rows.filter(row=>row.status==='open' && row.start_time==='13:00' && row.end_time==='19:00' && row.doctor_id===null).length,1);
  checks.push('divisão sem seleção mantém o médico no primeiro trecho e cria vaga no segundo');

  seed([part('primary','07:00','19:00','ana')],plan,'post',false);
  await load(); await openRow(); await add();
  await form.getByRole('heading',{name:'Dividir plantão',exact:true}).waitFor();
  assert.equal(await form.getByLabel('Horário da divisão',{exact:true}).inputValue(),'13:00');
  assert.equal(await secondDoctor.inputValue(),'');
  await selectDoctor('Médico do segundo intervalo','bruno');
  await capture('05-divisao-rapida');
  await button('Aplicar divisão').click();
  await intervals.getByRole('button',{name:/Bruno Reis.*13:00–19:00/}).waitFor();
  await save();
  assert.deepEqual(writes[0].records.map(r=>[r.start_time,r.end_time,r.doctor_id]),[['07:00','13:00','ana'],['13:00','19:00','bruno']]);
  checks.push('divisão de 12 horas e inclusão sem redução manual');

  seed([part('primary','07:00','10:00','ana'),part('vacancy','10:00','13:00')],{...plan,end_time:'13:00'});
  await load(); await openRow(); await add();
  await form.getByLabel('Início do intervalo',{exact:true}).fill('10:45');
  await form.getByLabel('Fim do intervalo',{exact:true}).fill('12:15');
  await selectDoctor('Médico','bruno');
  await intervals.getByRole('button',{name:/Intervalo sem médico.*10:00–10:45/}).waitFor();
  await intervals.getByRole('button',{name:/Intervalo sem médico.*12:15–13:00/}).waitFor();
  await intervals.getByRole('button',{name:/Ana Ribeiro/}).focus(); await page.keyboard.press('Enter');
  await button('Remover alocação').click();
  await intervals.getByRole('button',{name:/Intervalo sem médico.*07:00–10:45/}).waitFor();
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  const discard = page.getByRole('dialog',{name:'Alterações não salvas',exact:true});
  await discard.getByRole('button',{name:'Descartar e bloquear',exact:true}).click();
  assert.equal(writes.length,0);
  assert.equal(rows[0].doctor_id,'ana');
  assert.equal(rows[1].start_time,'10:00');
  assert.deepEqual(native,[]);
  checks.push('vaga parcial, posto de seis horas, lista por teclado, remoção e descarte sem gravação');

  seed([part('primary','19:00','07:00','ana')],{...plan,start_time:'19:00',end_time:'07:00'});
  await load(); await openRow(); await add();
  assert.equal(await form.getByLabel('Horário da divisão',{exact:true}).inputValue(),'01:00');
  await selectDoctor('Médico do segundo intervalo','clara'); await button('Aplicar divisão').click();
  await page.setViewportSize({width:390,height:844});
  await panel.getByRole('heading',{name:'Cobertura do posto'}).scrollIntoViewIfNeeded();
  assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await capture('07-noturno-mobile-390');
  await page.setViewportSize({width:360,height:800});
  await panel.getByRole('heading',{name:'Cobertura do posto'}).scrollIntoViewIfNeeded();
  assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await capture('08-noturno-mobile-360');
  await page.setViewportSize({width:1440,height:1000}); await save();
  assert.equal(writes[0].records.find(row=>row.doctor_id==='clara').date,nextDay);
  checks.push('noite atravessa meia-noite e se mantém utilizável em 390 e 360 px');

  seed([part('primary','07:00','13:00','ana'),part('second','13:00','19:00','bruno')]);
  await load(); await openRow();
  await bar.getByRole('button',{name:/Ana Ribeiro/}).click();
  excludedClock='08:00';
  await form.getByLabel('Início do médico',{exact:true}).fill('08:00');
  await form.getByText(/médico selecionado não está elegível/).waitFor();
  await form.getByLabel('Início do médico',{exact:true}).fill('07:00');
  await form.getByText(/médico selecionado não está elegível/).waitFor({state:'hidden'});
  await form.getByLabel('Fim do médico',{exact:true}).fill('14:00');
  await form.getByRole('status').filter({hasText:'capacidade contratada'}).waitFor();
  await page.getByRole('button',{name:'Salvar plantão',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'capacidade contratada'}).waitFor();
  assert.equal(writes.length,0);
  checks.push('elegibilidade após mudança de horário, limpeza do aviso e bloqueio de sobreposição');
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('button',{name:'Descartar e bloquear',exact:true}).click();
  await page.getByRole('button',{name:/Edição bloqueada/}).waitFor();

  seed([part('primary','07:00','19:00','ana'),part('vacancy','07:00','19:00')],{...plan,capacity:2});
  await load(); await openRow(); await add();
  await selectDoctor('Médico','bruno');
  assert.equal(await panel.getByText('24h',{exact:true}).count(),2);
  await save();
  assert.equal(writes[0].planned.capacity,2);
  assert.equal(writes[0].records.length,1);
  checks.push('preenchimento da capacidade simultânea sem aumentar a capacidade');

  seed([part('primary','07:00','13:00','ana',{payment_status:'paid'}),part('second','13:00','19:00','bruno')]);
  await load(); await openRow();
  await bar.getByRole('button',{name:/Ana Ribeiro/}).click();
  await form.getByText(/fluxo financeiro.*pagamento registrado/).waitFor();
  assert.equal(await doctorField.isDisabled(),true);
  await bar.getByRole('button',{name:/Bruno Reis/}).click();
  await button('Remover alocação').click(); await save();
  assert.equal(writes[0].records.length,1);
  assert.equal(writes[0].records[0].id,'second');
  await page.getByRole('button',{name:'Ver posto',exact:true}).first().waitFor();
  await capture('09-vaga-individual-na-escala');
  await openRow(0,true);
  await intervals.getByRole('button',{name:/Ana Ribeiro.*07:00–13:00/}).waitFor();
  await intervals.getByRole('button',{name:/Indisponível para captação.*13:00–19:00/}).waitFor();
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await openRow();
  await bar.getByRole('button',{name:/Ana Ribeiro/}).click();
  await form.getByText(/fluxo financeiro.*pagamento registrado/).waitFor();
  await intervals.getByRole('button',{name:/Indisponível para captação.*13:00–19:00/}).click();
  assert.equal(await doctorField.inputValue(),'');
  await selectDoctor('Médico','clara');
  await save();
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1].records.map(r=>[r.start_time,r.end_time,r.doctor_id]),[['13:00','19:00','clara']]);
  assert.equal(rows.find(row=>row.id==='primary').payment_status,'paid');
  checks.push('alocação paga mantém a restrição, remoção cria vaga individual e a ficha da vaga permite preenchê-la');
  }

  await writeFile(path.join(output,'checks.json'),JSON.stringify(checks,null,2));
  process.stdout.write(`${checks.length} fluxos no navegador verificados.\n`);
} catch (error) {
  if ((operations || gridOnly || selectionOnly || settlementOnly || pricingOnly || attendanceOnly) && page) {
    await writeFile(path.join(output,'browser-error.txt'),await page.locator('body').ariaSnapshot());
  }
  throw error;
} finally {
  await browser?.close();
  await labelDb?.db.close();
  web.kill();
  await log.close();
  await new Promise(resolve => server.close(resolve));
}
