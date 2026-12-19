import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

assert.equal(process.env.PGHOST, '127.0.0.1');
assert.match(process.env.PGUSER, /^nvmed_[a-f0-9]{32}$/);
const actor = `SET ROLE authenticated; SET request.jwt.claims = '{"sub":"66000000-0000-4000-8000-000000000001","role":"authenticated"}';`;
function query(sql) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.NVMED_STORAGE_PSQL, ['-XqAt', '-v', 'ON_ERROR_STOP=1'], {windowsHide:true});
    let output = '';
    p.stdout.on('data', data => { output += data; });
    p.stderr.on('data', data => { output += data; });
    p.on('error', reject);
    p.on('close', code => resolve({code, output:output.trim()}));
    p.stdin.end(sql);
  });
}
const version = await query(actor + "SELECT settlement->>'version' FROM public.nv_staff_shifts WHERE id='monthly-3';");
assert.match(version.output, /^[a-f0-9]{32}$/);
const race = actor + `BEGIN;
  SELECT public.nv_settle_shifts(jsonb_build_array(jsonb_build_object('target','monthly-3','amount',300,
    'id',gen_random_uuid(),'version','${version.output}','method','pix','paid_on',current_date-1))) IS NOT NULL;
  SELECT pg_sleep(0.6);
  COMMIT;`;
const results = await Promise.all([query(race),query(race)]);
assert.deepEqual(results.map(item => item.code).sort(), [0,3], JSON.stringify(results));
assert.match(results.find(item => item.code === 3).output, /Saldo alterado/);
assert.equal((await query("SELECT count(*),sum(amount) FROM public.shift_payment_movements WHERE shift_id='monthly-3';")).output,'1|300.00');
console.log('PASS: duas conexões, uma única baixa parcial.');
