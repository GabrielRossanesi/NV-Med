\if :{?seed_legacy_pricing}
BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('62000000-0000-4000-8000-000000000001','price-manager@example.invalid'),
 ('62000000-0000-4000-8000-000000000002','price-outsider@example.invalid'),
 ('62000000-0000-4000-8000-000000000003','price-scheduler@example.invalid'),
 ('62000000-0000-4000-8000-000000000004','price-doctor@example.invalid');
INSERT INTO public.organizations(id,name,settings) VALUES
 ('price-org','Empresa sintética','{"specialties":["Cirurgia"],"requiredDocuments":[]}'),
 ('price-other','Outra empresa','{}');
INSERT INTO public.user_accounts(id,auth_user_id,name,email,type,organization_id,role) VALUES
 ('price-manager','62000000-0000-4000-8000-000000000001','Direção','price-manager@example.invalid','tenant_user','price-org','Diretor'),
 ('price-outsider','62000000-0000-4000-8000-000000000002','Outra direção','price-outsider@example.invalid','tenant_user','price-other','Diretor'),
 ('price-scheduler','62000000-0000-4000-8000-000000000003','Escalista','price-scheduler@example.invalid','tenant_user','price-org','Escalista');
INSERT INTO public.units(id,organization_id,name,type,time_zone) VALUES ('price-unit','price-org','Hospital','hospital','America/Manaus');
INSERT INTO public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
VALUES ('price-sector','price-org','price-unit','Cirurgia',ARRAY['Cirurgia'],'Cirurgia');
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units)
SELECT 'price-'||code,'price-org','Médico '||code,'620'||code,'AM','Cirurgia',ARRAY['price-unit']
FROM (VALUES ('a'),('b'),('c')) fixture(code);
INSERT INTO public.doctor_banking(doctor_id,organization_id,pix_key,pix_key_type)
SELECT id,'price-org',id||'@example.invalid','email' FROM public.doctors WHERE organization_id='price-org';
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,birth_date,pix_key,submitted_name,submitted_phone,requested_specialties,approved_specialties,status)
SELECT id,'price-org','1985-01-01',id||'@example.invalid',name,'11999990000',ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved'
FROM public.doctors WHERE organization_id='price-org';
UPDATE public.doctor_enrollments SET auth_user_id='62000000-0000-4000-8000-000000000004' WHERE doctor_id='price-c';
INSERT INTO public.organization_shift_rates(id,organization_id,unit_id,duration_minutes,amount_cents,active) VALUES
 ('62000000-0000-4000-8000-000000000010','price-org','price-unit',720,150000,true),
 ('62000000-0000-4000-8000-000000000011','price-org','price-unit',390,80001,true),
 ('62000000-0000-4000-8000-000000000012','price-org','price-unit',NULL,200000,true),
 ('62000000-0000-4000-8000-000000000013','price-org','price-unit',60,0,false);
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,
 employment_type,employer_name,payment_amount,payment_status,paid_at)
VALUES ('price-historical','price-org','price-a','price-unit','price-sector','Cirurgia',current_date-10,'07:00','19:00','onsite',
 'confirmed','pj','Empresa sintética',1500,'paid',now()-interval '9 days');
CREATE TABLE pg_temp.pricing_prerelease AS SELECT to_jsonb(s) AS original FROM public.shifts s WHERE id='price-historical';
COMMIT;
\else
BEGIN;

DO $migration$
DECLARE exact_rate public.organization_shift_rates;
BEGIN
  SELECT * INTO STRICT exact_rate FROM public.organization_shift_rates WHERE id='62000000-0000-4000-8000-000000000010';
  IF (exact_rate.hourly_cents,exact_rate.amount_cents) IS DISTINCT FROM (12500::bigint,150000::bigint)
    OR (SELECT count(*) FROM public.organization_shift_rates WHERE organization_id='price-org' AND hourly_cents IS NULL)<>3 THEN
    RAISE EXCEPTION 'FAIL exact conversion or legacy retention';
  END IF;
  IF (SELECT to_jsonb(s) FROM public.shifts s WHERE id='price-historical') IS DISTINCT FROM (SELECT original FROM pg_temp.pricing_prerelease) THEN
    RAISE EXCEPTION 'FAIL historical payment changed in migration';
  END IF;
  IF has_table_privilege('authenticated','public.organization_shift_rates','SELECT')
    OR has_table_privilege('authenticated','nv_master_private.shift_rate_history','SELECT')
    OR has_function_privilege('anon','public.nv_save_shift_rate(text,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.nv_resolve_shift_rate(public.shifts)','EXECUTE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.organization_shift_rates'::regclass) THEN
    RAISE EXCEPTION 'FAIL financial grants or RLS changed';
  END IF;
END $migration$;

CREATE FUNCTION pg_temp.pricing_shift(target text, who text, day date, starts text, ends text, agreement jsonb)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('id',target,'organization_id','price-org','unit_id','price-unit','sector_id','price-sector',
   'doctor_id',who,'date',day,'start_time',starts,'end_time',ends,'type','onsite','specialty','Cirurgia',
   'status','pending','employment_type','pj','employer_name','Empresa sintética','agreement',agreement);
$$;

CREATE FUNCTION pg_temp.pricing_selection(mode text, rule jsonb, cents integer, previous jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('mode',mode,'frequency','on_delivery','rate_id',rule->>'id','rate_hourly_cents',rule->>'hourly_cents',
   'rate_cents',cents,'expected_amount_cents',((previous->>'payment_amount')::numeric*100)::bigint,
   'expected_frequency',previous->>'payment_frequency','expected_changed_at',previous->'payment_agreement'->>'changed_at',
   'reason','Conferência financeira sintética.');
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"62000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $agreements$
DECLARE
  general jsonb;
  specific jsonb;
  historic jsonb;
  first_shift jsonb;
  second_shift jsonb;
  missing jsonb;
  draft jsonb;
  selected jsonb;
  saved jsonb;
  original jsonb;
  plan jsonb;
  revision integer;
  start_day date := current_date+30;
BEGIN
  historic := jsonb_build_object('id','62000000-0000-4000-8000-000000000010','hourly_cents',12500);
  IF jsonb_array_length(public.nv_shift_rates('price-org'))<>4 THEN RAISE EXCEPTION 'FAIL read legacy review inventory'; END IF;
  missing := public.nv_save_operational_shifts(jsonb_build_array(pg_temp.pricing_shift('price-missing','price-a',start_day,
    '07:00','13:30',pg_temp.pricing_selection('unconfigured',NULL,NULL))))->0;
  IF missing->>'payment_amount' IS NOT NULL OR missing->'payment_agreement'->>'mode' IS DISTINCT FROM 'unconfigured' THEN
    RAISE EXCEPTION 'FAIL missing rules must leave amount unset: %',missing;
  END IF;

  general := public.nv_save_shift_rate('price-org',NULL,'{"hourly_cents":12500,"active":true}');
  specific := public.nv_save_shift_rate('price-org',NULL,'{"unit_id":"price-unit","duration_minutes":360,"hourly_cents":13000,"active":true}');
  BEGIN
    PERFORM public.nv_save_shift_rate('price-org',NULL,'{"unit_id":"price-unit","duration_minutes":360,"hourly_cents":15000,"active":true}');
    RAISE EXCEPTION 'FAIL duplicate scope accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  first_shift := public.nv_save_operational_shifts(jsonb_build_array(pg_temp.pricing_shift('price-first','price-a',start_day+1,'19:00','07:00',
    pg_temp.pricing_selection('default',historic,150000))))->0;
  IF (first_shift->>'payment_amount')::numeric IS DISTINCT FROM 1500::numeric
    OR (first_shift->'payment_agreement'->>'hourly_rate_cents')::integer IS DISTINCT FROM 12500
    OR (first_shift->'payment_agreement'->>'duration_minutes')::numeric IS DISTINCT FROM 720::numeric THEN
    RAISE EXCEPTION 'FAIL overnight snapshot: %',first_shift;
  END IF;

  historic := public.nv_save_shift_rate('price-org',(historic->>'id')::uuid,'{"unit_id":"price-unit","duration_minutes":720,"hourly_cents":14000,"active":true}');
  IF (SELECT payment_agreement FROM public.nv_staff_shifts WHERE id='price-first') IS DISTINCT FROM first_shift->'payment_agreement' THEN
    RAISE EXCEPTION 'FAIL edit of rate changed snapshot';
  END IF;

  plan := jsonb_build_object('date',start_day+1,'start_time','19:00','end_time','07:00','capacity',1);
  selected := pg_temp.pricing_selection('override',specific,78000) ||
    '{"amount_cents":90000,"override_reason":"Valor fixo negociado."}';
  second_shift := pg_temp.pricing_shift('price-second','price-b',start_day+2,'01:00','07:00',selected);
  saved := public.nv_save_coverage_draft(first_shift,jsonb_build_array(first_shift||'{"end_time":"01:00"}',second_shift),plan);
  IF jsonb_array_length(saved)<>2 OR (SELECT sum((r->>'payment_amount')::numeric) FROM jsonb_array_elements(saved) r) IS DISTINCT FROM 1650::numeric
    OR (SELECT payment_amount FROM public.nv_staff_shifts WHERE id='price-first') IS DISTINCT FROM 750::numeric
    OR (SELECT payment_agreement->>'hourly_rate_cents' FROM public.nv_staff_shifts WHERE id='price-first') IS DISTINCT FROM '12500' THEN
    RAISE EXCEPTION 'FAIL per segment, prior rate and override: %',saved;
  END IF;
  SELECT to_jsonb(s) INTO second_shift FROM public.nv_staff_shifts s WHERE id='price-second';
  revision := (second_shift->'coverage_post'->>'revision')::integer;
  saved := public.nv_save_coverage_draft(second_shift,jsonb_build_array(second_shift||'{"end_time":"06:30"}'),plan,revision);
  IF (SELECT payment_amount FROM public.nv_staff_shifts WHERE id='price-second') IS DISTINCT FROM 900::numeric
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(saved) r WHERE r->>'status'='open' AND r->>'payment_amount' IS NULL) THEN
    RAISE EXCEPTION 'FAIL fixed override and gap without payable';
  END IF;
  SELECT to_jsonb(s) INTO second_shift FROM public.nv_staff_shifts s WHERE id='price-second';
  second_shift := public.nv_edit_shift_agreement('price-second',pg_temp.pricing_selection('recorded',NULL,NULL,second_shift));
  IF (second_shift->>'payment_amount')::numeric IS DISTINCT FROM 715::numeric THEN RAISE EXCEPTION 'FAIL disabling override'; END IF;

  SELECT to_jsonb(s) INTO first_shift FROM public.nv_staff_shifts s WHERE id='price-first';
  selected := pg_temp.pricing_selection('default',specific,78000,first_shift);
  BEGIN
    PERFORM public.nv_edit_shift_agreement('price-first',selected);
    RAISE EXCEPTION 'FAIL switch to current rate without explicit confirmation';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  first_shift := public.nv_edit_shift_agreement('price-first',selected||'{"use_current_rate":true}');
  IF (first_shift->>'payment_amount')::numeric IS DISTINCT FROM 780::numeric
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(public.nv_shift_payment_history('price-first',NULL)) h
      WHERE h->'previous'->>'amount'='750.00' AND h->'next'->'agreement'->>'hourly_rate_cents'='13000') THEN
    RAISE EXCEPTION 'FAIL explicit refresh and payment audit';
  END IF;

  SELECT to_jsonb(s) INTO original FROM public.nv_staff_shifts s WHERE id='price-first';
  PERFORM public.nv_register_shift_payment('price-first','62000000-0000-4000-8000-000000000020',50,current_date-1,'pix');
  BEGIN
    PERFORM public.nv_edit_shift_agreement('price-first',pg_temp.pricing_selection('recorded',NULL,NULL,original));
    RAISE EXCEPTION 'FAIL repricing a partially settled agreement';
  EXCEPTION WHEN insufficient_privilege OR invalid_parameter_value THEN NULL; END;
  IF (SELECT payment_agreement FROM public.nv_staff_shifts WHERE id='price-first') IS DISTINCT FROM original->'payment_agreement'
    OR (SELECT paid_amount FROM public.nv_staff_shifts WHERE id='price-first') IS DISTINCT FROM 50::numeric THEN
    RAISE EXCEPTION 'FAIL preserved partially settled agreement';
  END IF;
  IF NOT EXISTS(SELECT FROM jsonb_array_elements(public.nv_report_filtered_shifts(
    'price-org',start_day,start_day+2,'{}',true)->'rows') r WHERE r->>'id'='price-first'
    AND (r->>'agreed')::numeric=780 AND (r->>'paid_amount')::numeric=50 AND (r->>'balance')::numeric=730) THEN
    RAISE EXCEPTION 'FAIL report must use stored agreement and settlement';
  END IF;

  plan := jsonb_build_object('date',start_day+4,'start_time','07:00','end_time','07:00','capacity',1);
  draft := pg_temp.pricing_shift('price-full-day','price-c',start_day+4,'07:00','07:00',pg_temp.pricing_selection('default',general,300000));
  PERFORM public.nv_save_fractional_coverage(draft,plan,NULL);
  IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='price-full-day' AND payment_amount=3000
    AND (payment_agreement->>'duration_minutes')::numeric=1440) THEN RAISE EXCEPTION 'FAIL explicit 24 hours'; END IF;

  draft := pg_temp.pricing_shift('price-zero','price-c',start_day+7,'08:00','13:00',
    pg_temp.pricing_selection('override',general,62500)||'{"amount_cents":0,"override_reason":"Plantão voluntário."}');
  BEGIN
    PERFORM public.nv_save_operational_shifts(jsonb_build_array(draft));
    RAISE EXCEPTION 'FAIL zero without confirmation';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  saved := public.nv_save_operational_shifts(jsonb_build_array(jsonb_set(draft,'{agreement,zero_confirmed}','true',true)))->0;
  IF (saved->>'payment_amount')::numeric IS DISTINCT FROM 0::numeric THEN RAISE EXCEPTION 'FAIL explicit zero'; END IF;

  draft := pg_temp.pricing_shift('price-cash','price-c',start_day+8,'08:00','13:00',pg_temp.pricing_selection('default',general,62500))
    || jsonb_build_object('cash_payment',jsonb_build_object('id','62000000-0000-4000-8000-000000000021',
      'amount',625,'paid_on',current_date-1,'method','cash'));
  saved := public.nv_save_operational_shifts(jsonb_build_array(draft))->0;
  IF (saved->>'payment_amount',saved->>'paid_amount',saved->>'payment_status')
    IS DISTINCT FROM ('625.00','625.00','paid') THEN RAISE EXCEPTION 'FAIL hourly agreement and cash payment must persist together'; END IF;
END $agreements$;

DO $master$
DECLARE
  spec jsonb;
  saved jsonb;
  generic_rule jsonb;
  template_id uuid;
  occurrence_id text;
  start_day date := current_date+10;
BEGIN
  SELECT rule INTO generic_rule FROM jsonb_array_elements(public.nv_shift_rates('price-org')) rule WHERE rule->>'unit_id' IS NULL;
  spec := pg_temp.pricing_shift('unused','price-c',start_day,'08:00','13:00',NULL) || jsonb_build_object(
    'frequency','weeks','interval_weeks',1,'weekdays',jsonb_build_array(extract(dow FROM start_day)),
    'start_date',start_day,'anchor_date',start_day,'end_date',start_day+7);
  saved := public.nv_master_save_rule('price-org',NULL,spec,0,start_day,2,pg_temp.pricing_selection('default',generic_rule,62500),false);
  template_id := (saved->>'id')::uuid;
  SELECT id INTO STRICT occurrence_id FROM public.nv_staff_shifts WHERE organization_id='price-org' AND date=start_day AND doctor_id='price-c'
    AND payment_amount=625 AND payment_agreement->>'origin'='master';
  PERFORM public.nv_save_shift_rate('price-org',(generic_rule->>'id')::uuid,'{"hourly_cents":14000,"active":true}');
  PERFORM public.nv_master_generate('price-org',template_id);
  IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id=occurrence_id AND payment_amount=625) THEN
    RAISE EXCEPTION 'FAIL Master recalculated existing occurrence';
  END IF;
  SELECT rule INTO generic_rule FROM jsonb_array_elements(public.nv_shift_rates('price-org')) rule WHERE rule->>'unit_id' IS NULL;
  spec := spec || jsonb_build_object('doctor_id','price-b','start_time','07:00','end_time','07:00','start_date',start_day+2,
    'end_date',start_day+2,'anchor_date',start_day+2,'weekdays',jsonb_build_array(extract(dow FROM start_day+2)),
    'coverage_plan','{"start_time":"07:00","end_time":"07:00","capacity":1}'::jsonb);
  PERFORM public.nv_master_save_rule('price-org',NULL,spec,0,start_day+2,2,pg_temp.pricing_selection('default',generic_rule,336000),false);
  IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE organization_id='price-org' AND date=start_day+2 AND doctor_id='price-b'
    AND payment_amount=3360 AND payment_agreement->>'hourly_rate_cents'='14000') THEN
    RAISE EXCEPTION 'FAIL new Master occurrence uses the current rate for a planned 24-hour shift';
  END IF;
END $master$;

SELECT set_config('request.jwt.claims','{"sub":"62000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
DO $doctor$
BEGIN
  PERFORM public.nv_approve_shift('price-full-day',0,false);
  BEGIN
    PERFORM public.nv_edit_shift_agreement('price-full-day','{"mode":"manual","amount_cents":1,"frequency":"on_delivery"}');
    RAISE EXCEPTION 'FAIL doctor changed own agreement';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $doctor$;
SELECT set_config('request.jwt.claims','{"sub":"62000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $approved$
DECLARE previous jsonb;
BEGIN
  SELECT to_jsonb(s) INTO previous FROM public.nv_staff_shifts s WHERE id='price-full-day';
  IF previous->>'approval_source' IS DISTINCT FROM 'doctor' THEN RAISE EXCEPTION 'FAIL approval prerequisite'; END IF;
  BEGIN
    PERFORM public.nv_edit_shift_agreement('price-full-day',pg_temp.pricing_selection('recorded',NULL,NULL,previous));
    RAISE EXCEPTION 'FAIL editing a confirmed agreement';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT payment_amount FROM public.nv_staff_shifts WHERE id='price-full-day') IS DISTINCT FROM 3000::numeric THEN
    RAISE EXCEPTION 'FAIL doctor-approved agreement changed';
  END IF;
END $approved$;

SELECT set_config('request.jwt.claims','{"sub":"62000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
DO $scheduler$
BEGIN
  IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='price-first' AND payment_amount IS NULL AND payment_agreement IS NULL) THEN
    RAISE EXCEPTION 'FAIL scheduler finance redaction';
  END IF;
  BEGIN
    PERFORM public.nv_shift_rates('price-org');
    RAISE EXCEPTION 'FAIL scheduler rate read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.nv_save_shift_rate('price-org',NULL,'{"hourly_cents":12500,"active":true}');
    RAISE EXCEPTION 'FAIL scheduler rate write';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $scheduler$;

SELECT set_config('request.jwt.claims','{"sub":"62000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
DO $tenant$
BEGIN
  IF EXISTS (SELECT FROM public.nv_staff_shifts WHERE organization_id='price-org') THEN
    RAISE EXCEPTION 'FAIL tenant isolation';
  END IF;
  BEGIN
    PERFORM public.nv_shift_rates('price-org');
    RAISE EXCEPTION 'FAIL cross-tenant rate read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $tenant$;
RESET ROLE;

DO $audit$
BEGIN
  IF NOT EXISTS(SELECT FROM nv_master_private.shift_rate_history WHERE organization_id='price-org'
    AND previous->>'hourly_cents'='12500' AND next->>'hourly_cents'='14000'
    AND actor='62000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'FAIL rule history';
  END IF;
  RAISE NOTICE 'PASS: hourly pricing migration, agreements, coverage, cash, Master, permissions and audit.';
END $audit$;
ROLLBACK;
\endif
