-- Loopback-only extension of the NV Med PostgreSQL lab. Does not use any production data.
BEGIN;
DO $$ BEGIN
 IF session_user !~ '^nvmed_[0-9a-f]{32}$' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
   RAISE EXCEPTION 'lab only';
 END IF;
 IF has_function_privilege('anon','public.nv_action_inbox(text,uuid,integer)','EXECUTE')
   OR has_function_privilege('anon','public.nv_attendance_day(text,date,text,text,text)','EXECUTE')
   OR has_table_privilege('authenticated','public.portal_notifications','SELECT') THEN RAISE EXCEPTION 'grants'; END IF;
END $$;
-- Capture arguments of the local Realtime interface; these tests do not exercise WebSocket transport.
CREATE TABLE realtime.qa(event text,topic text,private boolean,payload jsonb);
CREATE OR REPLACE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO realtime.qa VALUES($2,$3,$4,$1)
$$;
CREATE OR REPLACE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('lab.topic',true) $$;
INSERT INTO public.units(id,organization_id,name,type) VALUES ('qa-external','approval-other','Unidade externa','hospital');
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}';
INSERT INTO public.shifts(id,organization_id,doctor_id,unit_id,sector_id,specialty,date,start_time,end_time,type,status,employment_type)
SELECT id,'approval-org','approval-doctor','approval-unit','approval-sector','Cirurgia',current_date+35,'07:00','13:00','onsite','pending','clt'
FROM (VALUES('qa-67')) r(id);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$ DECLARE a jsonb; b jsonb; n uuid; BEGIN
 a:=public.nv_action_inbox(); b:=public.nv_action_inbox();
 IF a IS DISTINCT FROM b OR (SELECT count(*) FROM jsonb_array_elements(a->'items') x WHERE x->>'shift_id'='qa-67' AND x->>'kind'='confirmation')<>1 THEN RAISE EXCEPTION 'confirmation'; END IF;
 SELECT (x->>'id')::uuid INTO STRICT n FROM jsonb_array_elements(a->'items') x WHERE x->>'shift_id'='qa-67';
 b:=public.nv_action_inbox(NULL,n);
 IF (b->>'unread')::int<>(a->>'unread')::int-1 THEN RAISE EXCEPTION 'read counter'; END IF;
 IF public.nv_portal_schedule(current_date+35,current_date+35,true)#>>'{0,approval_source}' IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'read changed shift'; END IF;
 PERFORM public.nv_approve_shift('qa-67',0,false);
 PERFORM public.nv_approve_shift('qa-67',0,false);
 IF EXISTS(SELECT FROM jsonb_array_elements(public.nv_action_inbox()->'items') x WHERE x->>'shift_id'='qa-67') THEN RAISE EXCEPTION 'resolved'; END IF;
 BEGIN PERFORM public.nv_attendance_day('approval-org'); RAISE EXCEPTION 'doctor access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.nv_staff_shifts WHERE id='qa-67' AND approval_source='doctor') THEN RAISE EXCEPTION 'staff view'; END IF;
 BEGIN PERFORM public.nv_attendance_day('approval-org',NULL,'qa-external'); RAISE EXCEPTION 'external unit'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE public.shifts SET start_time='07:30' WHERE id='qa-67';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$ DECLARE n jsonb; BEGIN
 SELECT x INTO STRICT n FROM jsonb_array_elements(public.nv_action_inbox()->'items') x WHERE x->>'shift_id'='qa-67';
 IF n->>'kind'<>'change' OR n->>'start_time'<>'07:30' OR n->>'message' NOT LIKE '%Confirme%' THEN RAISE EXCEPTION 'change'; END IF;
 BEGIN PERFORM public.nv_approve_shift('qa-67',0,false); RAISE EXCEPTION 'stale'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT public.nv_record_attendance('att-out','check_out',-3.10,-60.03,12);
SELECT public.nv_record_attendance('att-out','check_out',-3.10,-60.03,12);
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$ BEGIN
 BEGIN PERFORM public.nv_attendance_day('approval-org'); RAISE EXCEPTION 'external org'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF EXISTS(SELECT FROM jsonb_array_elements(public.nv_action_inbox('approval-org')->'items') x WHERE x->>'kind'='review') THEN RAISE EXCEPTION 'external inbox'; END IF;
END $$;
SET LOCAL request.jwt.claims='{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$ DECLARE msg jsonb; day date; panel jsonb; detail jsonb; BEGIN
 SELECT x INTO STRICT msg FROM jsonb_array_elements(public.nv_action_inbox('approval-org')->'items') x WHERE x->>'shift_id'='att-out';
 IF msg->>'kind' IS DISTINCT FROM 'review' OR msg::text ~ 'latitude|longitude' THEN RAISE EXCEPTION 'review notice'; END IF;
 PERFORM public.nv_action_inbox('approval-org',(msg->>'id')::uuid);
 day:=(msg->>'date')::date;
 panel:=public.nv_attendance_day('approval-org',day,'approval-unit','approval-sector');
 IF panel::text ~ 'latitude|longitude' THEN RAISE EXCEPTION 'coordinates on list'; END IF;
 detail:=public.nv_attendance_day('approval-org',day,'approval-unit',NULL,'att-out');
 IF detail#>>'{rows,0,reviews,0,id}' IS DISTINCT FROM msg->>'request_id' OR detail#>>'{rows,0,info,requests,0,latitude}' IS NULL THEN RAISE EXCEPTION 'review missing'; END IF;
 PERFORM public.nv_review_presence((msg->>'request_id')::uuid,true,'Teste local de conferência.',NULL);
 IF EXISTS(SELECT FROM jsonb_array_elements(public.nv_action_inbox('approval-org')->'items') x WHERE x->>'shift_id'='att-out') THEN RAISE EXCEPTION 'resolved review'; END IF;
 detail:=public.nv_attendance_day('approval-org',day,'approval-unit',NULL,'att-out');
 IF jsonb_array_length(detail#>'{rows,0,info,events}') IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'checkout'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM realtime.qa WHERE event='schedule' AND topic='nv-staff:approval-org')
 OR NOT EXISTS(SELECT FROM realtime.qa WHERE event='attendance' AND topic='nv-staff:approval-org')
 OR NOT EXISTS(SELECT FROM realtime.qa WHERE event='changed' AND topic='nv-portal:approval-org')
 OR EXISTS(SELECT FROM realtime.qa WHERE NOT private OR payload<>'{}'::jsonb) THEN RAISE EXCEPTION 'broadcast trigger'; END IF;
 PERFORM set_config('lab.topic','nv-staff:approval-org',true);
 IF NOT nv_master_private.staff_channel_allowed() THEN RAISE EXCEPTION 'staff channel'; END IF;
 PERFORM set_config('lab.topic','nv-staff:approval-other',true);
 IF nv_master_private.staff_channel_allowed() THEN RAISE EXCEPTION 'external channel'; END IF;
END $$;
ROLLBACK;
