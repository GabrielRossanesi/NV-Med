-- Runs after the approval concurrency fixture, in a disposable loopback database.
DO $$ BEGIN
 IF session_user !~ '^nvmed_[0-9a-f]{32}$' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
   RAISE EXCEPTION 'Execute este teste somente no laboratório descartável.';
 END IF;
END $$;

BEGIN;
INSERT INTO public.units(id,organization_id,name,type,time_zone)
VALUES ('attendance-unconfigured','approval-org','Unidade sem presença','hospital','America/Manaus'),
 ('attendance-optional','approval-org','Unidade sem GPS obrigatório','hospital','America/Manaus');
INSERT INTO public.sectors(id,organization_id,unit_id,name,specialties,primary_specialty)
VALUES ('attendance-unconfigured-sector','approval-org','attendance-unconfigured','Cirurgia',ARRAY['Cirurgia'],'Cirurgia'),
 ('attendance-optional-sector','approval-org','attendance-optional','Cirurgia',ARRAY['Cirurgia'],'Cirurgia');
INSERT INTO auth.users(id,email) VALUES ('61000000-0000-4000-8000-000000000001','att-optional@example.invalid');
INSERT INTO public.doctors(id,organization_id,name,crm,crm_uf,specialty,linked_units,phone)
VALUES ('attendance-optional-doctor','approval-org','Médico sintético','6139','AM','Cirurgia',ARRAY['attendance-optional'],'+442079460123');
INSERT INTO public.doctor_enrollments(doctor_id,organization_id,auth_user_id,birth_date,pix_key,
  submitted_name,submitted_phone,requested_specialties,approved_specialties,status)
VALUES ('attendance-optional-doctor','approval-org','61000000-0000-4000-8000-000000000001','1985-01-01','test@example.invalid',
 'Médico sintético','11999990000',ARRAY['Cirurgia'],ARRAY['Cirurgia'],'approved');
INSERT INTO public.doctor_banking(doctor_id,organization_id,pix_key,pix_key_type)
VALUES ('attendance-optional-doctor','approval-org','att-optional@example.invalid','email');
SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
SELECT public.nv_save_presence_settings('approval-unit',
 '{"latitude":-3.10,"longitude":-60.03,"radius_m":150,"max_accuracy_m":50,"geofence_required":true,"location_confirmed":true,
 "checkin_early_min":30,"late_min":10,"checkout_before_min":30,"checkout_after_min":90,"early_departure_min":5,"allow_manual":true}');
SELECT public.nv_save_presence_settings('attendance-optional',
 '{"latitude":null,"longitude":null,"radius_m":150,"max_accuracy_m":50,"geofence_required":false,"location_confirmed":false,
 "checkin_early_min":30,"late_min":10,"checkout_before_min":30,"checkout_after_min":30,"early_departure_min":5,"allow_manual":true}');
DO $$ DECLARE t timestamp:=date_trunc('minute',now() AT TIME ZONE 'America/Manaus');
BEGIN
 UPDATE public.unit_attendance_settings SET checkin_policy_since=now()-interval '1 day',policy_from=now()-interval '1 day' WHERE unit_id='approval-unit';
 INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type)
 SELECT item,'approval-org','approval-doctor','approval-unit','approval-sector','Cirurgia',a::date,to_char(a,'HH24:MI'),to_char(b,'HH24:MI'),'onsite','pending','clt'
 FROM (VALUES ('att-in',t-interval '20 minutes',t+interval '1 hour'),
  ('att-out',t-interval '6 hours',t-interval '45 minutes'),
  ('att-old',t-interval '3 days',t-interval '3 days'+interval '1 hour'),
  ('att-too-early',t+interval '3 hours',t+interval '4 hours')) x(item,a,b);
 INSERT INTO public.shifts(id,organization_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status)
 VALUES ('att-vacancy','approval-org','attendance-unconfigured','attendance-unconfigured-sector','Cirurgia',t::date,'07:00','19:00','onsite','open');
 INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type)
 VALUES ('att-optional','approval-org','attendance-optional-doctor','attendance-optional','attendance-optional-sector','Cirurgia',
   (t-interval '5 minutes')::date,to_char(t-interval '5 minutes','HH24:MI'),to_char(t+interval '1 hour','HH24:MI'),'onsite','pending','clt');
 PERFORM public.nv_approve_shift(id,approval_revision,true,'Aprovação sintética de presença') FROM public.shifts
 WHERE id IN ('att-in','att-out','att-old','att-too-early','att-optional');
 INSERT INTO public.shift_attendance(shift_id,kind,doctor_id,unit_id,recorded_at,result)
 VALUES ('att-out','check_in','approval-doctor','approval-unit',now()-interval '6 hours','inside_perimeter');
END $$;
COMMIT;

SELECT public.dblink_connect('attendance_peer',format('host=127.0.0.1 port=%s dbname=%s user=%s',
 current_setting('port'),current_database(),session_user));
SELECT public.dblink_exec('attendance_peer','SET ROLE authenticated');
SELECT * FROM public.dblink('attendance_peer',$remote$
 SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}',false)
$remote$) AS config(value text);

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
DO $$ BEGIN
 BEGIN
   PERFORM public.nv_record_attendance('att-in','check_in',-3.09,-60.03,12);
   RAISE EXCEPTION 'FAIL check-in outside';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%fora do perímetro%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-out','check_out',-3.09,-60.03,12);
   RAISE EXCEPTION 'FAIL check-out outside';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%fora do perímetro%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-in','check_in',-3.09875,-60.03,20);
   RAISE EXCEPTION 'FAIL ambiguous boundary';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%não confirma sua posição%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-in','check_in',-3.10,-60.03,51);
   RAISE EXCEPTION 'FAIL accuracy';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%precisão insuficiente%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-in','check_in',91,-60.03,12);
   RAISE EXCEPTION 'FAIL latitude';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%precisão insuficiente%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-in','check_in',NULL,NULL,NULL);
   RAISE EXCEPTION 'FAIL missing GPS';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%precisão insuficiente%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-too-early','check_in',-3.10,-60.03,12);
   RAISE EXCEPTION 'FAIL check-in window';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE '%fora da janela%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.nv_record_attendance('att-vacancy','check_in',-3.10,-60.03,12);
   RAISE EXCEPTION 'FAIL claiming another assignment';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT public.nv_record_attendance('att-in','check_in',-3.10,-60.03,12);
RESET ROLE;
SELECT public.dblink_send_query('attendance_peer',$remote$
 SELECT public.nv_record_attendance('att-in','check_in',-3.10,-60.03,12)::text
$remote$);
COMMIT;
SELECT * FROM public.dblink_get_result('attendance_peer',false) AS result(value text);
DO $$ BEGIN
 IF public.dblink_error_message('attendance_peer') NOT LIKE '%já foi realizado%'
   OR (SELECT count(*) FROM public.shift_attendance WHERE shift_id='att-in')<>1 THEN
   RAISE EXCEPTION 'FAIL concurrent registration was not deduplicated';
 END IF;
END $$;
SELECT public.dblink_disconnect('attendance_peer');

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
SELECT public.nv_record_attendance('att-out','check_out',-3.10,-60.03,12);
SELECT public.nv_record_attendance('att-out','check_out',-3.10,-60.03,12);
DO $$ DECLARE summary jsonb:=public.nv_presence_summary('att-in');
BEGIN
 IF summary->>'late'<>'true' OR summary->'events'->0 ? 'latitude'
   OR summary->>'time_zone'<>'America/Manaus' OR public.nv_attendance_post('att-in') IS NOT NULL
   OR public.nv_presence_summary('att-old')->>'status'<>'not_applicable' THEN
   RAISE EXCEPTION 'FAIL late, timezone, historical or coordinate projection: %',summary;
 END IF;
 IF has_table_privilege('authenticated','public.shift_attendance','INSERT')
   OR has_table_privilege('authenticated','public.shift_attendance','SELECT') THEN
   RAISE EXCEPTION 'FAIL direct client access to attendance table';
 END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
DO $$ BEGIN
 IF public.nv_presence_summary('att-in') IS NOT NULL OR public.nv_attendance_post('att-in') IS NOT NULL
   OR public.nv_presence_doctor_phone('approval-org','approval-doctor') IS NOT NULL THEN RAISE EXCEPTION 'FAIL cross-tenant projection'; END IF;
 BEGIN
   PERFORM public.nv_attendance_report('approval-org',current_date-1,current_date+1);
   RAISE EXCEPTION 'FAIL cross-tenant report';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
DO $$ DECLARE p jsonb; gps uuid; summary jsonb; result_row jsonb; rev timestamptz; financial jsonb; start_wall timestamptz;
BEGIN
 p:=public.nv_unit_attendance('approval-unit');
 BEGIN
   PERFORM public.nv_save_presence_settings('approval-unit',p||'{"location_confirmed":false}');
   RAISE EXCEPTION 'FAIL activated unconfirmed coordinates';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.nv_save_presence_settings('approval-unit',p||'{"latitude":-4.10,"longitude":-61.03,"radius_m":250}');
 gps:=(public.nv_presence_summary('att-out')->'requests'->0->>'id')::uuid;
 PERFORM public.nv_review_presence(gps,true,'Presença conferida com a unidade.',NULL);
 summary:=public.nv_presence_summary('att-out');
 IF summary->'events'->1->'policy'->>'radius_m'<>'150' OR summary->'events'->1->>'distance_m'<>'0.0'
   OR (SELECT status FROM public.nv_staff_shifts WHERE id='att-out')<>'completed' THEN
   RAISE EXCEPTION 'FAIL checkout or stored historical configuration: %',summary;
 END IF;
 summary:=public.nv_presence_summary('att-in');
 rev:=(summary->'events'->0->>'version')::timestamptz;
 SELECT jsonb_build_array(approval_source,payment_status,payment_amount,paid_amount,paid_at) INTO financial
 FROM public.nv_staff_shifts WHERE id='att-in';
 PERFORM public.nv_regularize_attendance('att-in','approval-doctor','check_in',
   (now() AT TIME ZONE 'America/Manaus')-interval '21 minutes','Horário confirmado no livro da unidade.',rev);
 summary:=public.nv_presence_summary('att-in');
 IF summary->'events'->0->>'result'<>'manual_approved' OR summary->'events'->0->>'latitude' IS NOT NULL
   OR summary->'events'->0->'corrections'->0->>'result'<>'inside_perimeter'
   OR (SELECT jsonb_build_array(approval_source,payment_status,payment_amount,paid_amount,paid_at) FROM public.nv_staff_shifts WHERE id='att-in')
      IS DISTINCT FROM financial THEN
   RAISE EXCEPTION 'FAIL corrections discarded original or affected shift approval: %',summary;
 END IF;
 start_wall:=clock_timestamp();
 result_row:=public.nv_attendance_report('approval-org',current_date-1,current_date+1,NULL,NULL,'approval-doctor','manual')->'rows'->0;
 IF result_row->>'id' IS DISTINCT FROM 'att-in' OR result_row->'info'->'events'->0 ? 'latitude'
   OR public.nv_presence_summary('att-vacancy')->>'configured'<>'false'
   OR public.nv_presence_doctor_phone('approval-org','attendance-optional-doctor')<>'+442079460123' THEN
   RAISE EXCEPTION 'FAIL attendance report projection, unconfigured unit or authorized contact';
 END IF;
 summary:=public.nv_presence_summary('att-out');
 rev:=(summary->'events'->1->>'version')::timestamptz;
 PERFORM public.nv_regularize_attendance('att-out','approval-doctor','check_out',
   ((summary->>'ends_at')::timestamptz AT TIME ZONE 'America/Manaus')-interval '7 minutes',
   'Saída confirmada pela supervisão local.',rev);
 IF public.nv_presence_summary('att-out')->>'early'<>'true' OR
   (SELECT status FROM public.nv_staff_shifts WHERE id='att-out')<>'completed' THEN
   RAISE EXCEPTION 'FAIL early checkout changed schedule state or was not detected';
 END IF;
 RAISE NOTICE 'PASS attendance summary in disposable fixture: % ms', round(extract(epoch FROM (clock_timestamp()-start_wall))*1000,1);
END $$;

DO $$ DECLARE plan jsonb; root jsonb; gap jsonb; segments jsonb;
BEGIN
 plan:=jsonb_build_object('date',current_date+7,'start_time','19:00','end_time','07:00','capacity',1);
 PERFORM public.nv_save_fractional_coverage(jsonb_build_object('id','att-night','organization_id','approval-org','unit_id','approval-unit',
  'sector_id','approval-sector','doctor_id','approval-doctor','date',current_date+7,'start_time','19:00','end_time','01:00',
  'specialty','Cirurgia','type','onsite','status','pending','coverage_mode','regular','employment_type','clt'),plan,NULL);
 SELECT to_jsonb(s) INTO root FROM public.nv_staff_shifts s WHERE id='att-night';
 SELECT to_jsonb(s) INTO gap FROM public.nv_staff_shifts s WHERE s.coverage_post->>'id'='att-night' AND s.status='open';
 PERFORM public.nv_save_coverage_draft(root,jsonb_build_array(gap||'{"doctor_id":"approval-offline","employment_type":"clt"}'),
   plan,(root->'coverage_post'->>'revision')::integer);
 segments:=public.nv_attendance_post('att-night');
 IF jsonb_array_length(segments)<>2 OR segments->0->'details'->>'ends_at' IS DISTINCT FROM segments->1->'details'->>'starts_at'
   OR (segments->0->'details'->>'planned_min')::numeric<>360 OR (segments->1->'details'->>'planned_min')::numeric<>360
   OR segments->0->>'doctor_id' IS NOT DISTINCT FROM segments->1->>'doctor_id' THEN
   RAISE EXCEPTION 'FAIL overnight split attendance projection: %',segments;
 END IF;
END $$;

SELECT set_config('request.jwt.claims','{"sub":"61000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
SELECT public.nv_record_attendance('att-optional','check_in',NULL,NULL,NULL);
DO $$ DECLARE summary jsonb:=public.nv_presence_summary('att-optional');
BEGIN
 IF summary->>'geofence_required'<>'false' OR summary->'events'->0->>'result'<>'without_location'
   OR summary->'events'->0 ? 'latitude' THEN RAISE EXCEPTION 'FAIL optional geolocation: %',summary; END IF;
END $$;
ROLLBACK;
