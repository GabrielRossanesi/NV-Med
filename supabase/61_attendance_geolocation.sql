BEGIN;

ALTER TABLE public.unit_attendance_settings
  ALTER COLUMN latitude DROP NOT NULL,
  ALTER COLUMN longitude DROP NOT NULL,
  ADD COLUMN geofence_required boolean NOT NULL DEFAULT true,
  ADD COLUMN location_confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN checkin_early_min integer NOT NULL DEFAULT 30 CHECK (checkin_early_min BETWEEN 0 AND 180),
  ADD COLUMN late_min integer NOT NULL DEFAULT 10 CHECK (late_min BETWEEN 0 AND 180),
  ADD COLUMN checkout_before_min integer NOT NULL DEFAULT 30 CHECK (checkout_before_min BETWEEN 0 AND 180),
  ADD COLUMN checkout_after_min integer NOT NULL DEFAULT 30 CHECK (checkout_after_min BETWEEN 0 AND 180),
  ADD COLUMN early_departure_min integer NOT NULL DEFAULT 5 CHECK (early_departure_min BETWEEN 0 AND 180),
  ADD COLUMN site_address text CHECK (char_length(site_address)<=500),
  ADD COLUMN checkin_policy_since timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT valid_attendance_center CHECK ((latitude IS NULL) = (longitude IS NULL)
    AND (NOT location_confirmed OR latitude IS NOT NULL) AND (NOT geofence_required OR location_confirmed));
UPDATE public.unit_attendance_settings SET checkin_early_min=tolerance_min, checkout_before_min=tolerance_min, checkout_after_min=tolerance_min;
ALTER TABLE public.unit_attendance_settings
  ALTER COLUMN geofence_required SET DEFAULT false, ALTER COLUMN location_confirmed SET DEFAULT false;
ALTER TABLE public.unit_attendance_settings ADD COLUMN policy_from timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN policy_history jsonb NOT NULL DEFAULT '[]';

CREATE FUNCTION nv_master_private.version_attendance_policy()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (to_jsonb(NEW)-ARRAY['updated_at','updated_by','policy_history','policy_from'])
     IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['updated_at','updated_by','policy_history','policy_from']) THEN
    NEW.policy_history:=OLD.policy_history||jsonb_build_array(to_jsonb(OLD)-ARRAY['policy_history','updated_by','updated_at']);
    NEW.policy_from:=clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER nv_version_attendance_policy BEFORE UPDATE ON public.unit_attendance_settings
FOR EACH ROW EXECUTE FUNCTION nv_master_private.version_attendance_policy();

ALTER TABLE public.shift_attendance
  ADD COLUMN captured_at timestamptz,
  ADD COLUMN actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN justification text,
  ADD COLUMN policy jsonb,
  ADD COLUMN corrections jsonb NOT NULL DEFAULT '[]';
ALTER TABLE public.attendance_exceptions
  ADD COLUMN latitude numeric, ADD COLUMN longitude numeric,
  ADD COLUMN accuracy_m numeric, ADD COLUMN distance_m numeric, ADD COLUMN policy jsonb;
ALTER TABLE public.shift_attendance DROP CONSTRAINT shift_attendance_result_check;
ALTER TABLE public.shift_attendance ADD CONSTRAINT shift_attendance_result_check CHECK (
  result IN ('inside_perimeter','manual_approved','without_location') OR (result='gps_confirmed' AND kind='check_out'));
CREATE INDEX nv_attendance_shift_scope_idx ON public.shifts(organization_id,date) WHERE doctor_id IS NOT NULL AND status<>'cancelled';

CREATE FUNCTION public.nv_save_presence_settings(unit text, settings jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.unit_attendance_settings;
BEGIN
  IF NOT EXISTS (SELECT FROM public.units u WHERE u.id=unit AND public.nv_can_write(u.organization_id,'units')) THEN
    RAISE EXCEPTION 'Unidade indisponível.' USING ERRCODE='42501';
  END IF;
  c := jsonb_populate_record(NULL::public.unit_attendance_settings, settings);
  IF (c.radius_m BETWEEN 25 AND 5000 AND c.max_accuracy_m BETWEEN 5 AND 200
    AND c.checkin_early_min BETWEEN 0 AND 180 AND c.late_min BETWEEN 0 AND 180
    AND c.checkout_before_min BETWEEN 0 AND 180 AND c.checkout_after_min BETWEEN 0 AND 180
    AND c.early_departure_min BETWEEN 0 AND c.checkout_before_min AND c.allow_manual IS NOT NULL
    AND c.geofence_required IS NOT NULL AND c.location_confirmed IS NOT NULL
    AND ((c.latitude IS NULL AND c.longitude IS NULL AND NOT c.location_confirmed)
      OR (c.latitude BETWEEN -90 AND 90 AND c.longitude BETWEEN -180 AND 180))
    AND (NOT c.geofence_required OR c.location_confirmed)) IS NOT TRUE THEN
    RAISE EXCEPTION 'Confira as coordenadas, confirme o marcador e revise os limites de presença.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.unit_attendance_settings(unit_id,latitude,longitude,radius_m,max_accuracy_m,tolerance_min,allow_manual,geofence_required,
      location_confirmed,checkin_early_min,late_min,checkout_before_min,checkout_after_min,early_departure_min,site_address,updated_by)
  VALUES(unit,c.latitude,c.longitude,c.radius_m,c.max_accuracy_m,c.checkin_early_min,c.allow_manual,c.geofence_required,c.location_confirmed,
      c.checkin_early_min,c.late_min,c.checkout_before_min,c.checkout_after_min,c.early_departure_min,nullif(btrim(c.site_address),''),public.nv_session_actor())
  ON CONFLICT(unit_id) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,radius_m=excluded.radius_m,
    max_accuracy_m=excluded.max_accuracy_m,tolerance_min=excluded.tolerance_min,allow_manual=excluded.allow_manual,geofence_required=excluded.geofence_required,
    location_confirmed=excluded.location_confirmed,checkin_early_min=excluded.checkin_early_min,late_min=excluded.late_min,
    checkout_before_min=excluded.checkout_before_min,checkout_after_min=excluded.checkout_after_min,early_departure_min=excluded.early_departure_min,
    site_address=excluded.site_address,updated_by=excluded.updated_by,updated_at=clock_timestamp();
END
$$;

CREATE FUNCTION nv_master_private.attendance_policy(s public.shifts, c public.unit_attendance_settings)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT jsonb_build_object('starts_at',public.nv_shift_starts(s),'ends_at',public.nv_shift_ends(s),
    'time_zone',coalesce(s.shift_time_zone,u.time_zone,'America/Sao_Paulo'),
    'latitude',CASE WHEN c.location_confirmed THEN c.latitude END,
    'longitude',CASE WHEN c.location_confirmed THEN c.longitude END,
    'radius_m',c.radius_m,'max_accuracy_m',c.max_accuracy_m,'geofence_required',c.geofence_required,
    'checkin_early_min',coalesce(c.checkin_early_min,30),'late_min',coalesce(c.late_min,10),
    'checkout_before_min',coalesce(c.checkout_before_min,30),'checkout_after_min',coalesce(c.checkout_after_min,30),
    'early_departure_min',coalesce(c.early_departure_min,5))
  FROM public.units u WHERE u.id=s.unit_id
$$;

CREATE FUNCTION nv_master_private.attendance_config(c public.unit_attendance_settings, scheduled timestamptz)
RETURNS public.unit_attendance_settings LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE WHEN c.policy_from>scheduled THEN coalesce((
    SELECT jsonb_populate_record(NULL::public.unit_attendance_settings, v)
    FROM jsonb_array_elements(c.policy_history) v WHERE (v->>'policy_from')::timestamptz<=scheduled
    ORDER BY (v->>'policy_from')::timestamptz DESC LIMIT 1), c) ELSE c END
$$;

CREATE OR REPLACE FUNCTION public.nv_unit_attendance(unit text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT to_jsonb(c)-ARRAY['updated_by','updated_at','policy_history']
  FROM public.unit_attendance_settings c JOIN public.units u ON u.id=c.unit_id
  WHERE u.id=unit AND public.nv_can_write(u.organization_id,'units')
$$;

CREATE OR REPLACE FUNCTION public.nv_save_unit_attendance(unit text, lat numeric, lon numeric, radius integer,
  precision_m integer, tolerance integer, manual boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.nv_save_presence_settings(unit,jsonb_build_object('latitude',lat,'longitude',lon,'radius_m',radius,
    'max_accuracy_m',precision_m,'allow_manual',manual,'geofence_required',true,'location_confirmed',true,
    'checkin_early_min',tolerance,'late_min',10,'checkout_before_min',tolerance,'checkout_after_min',tolerance,
    'early_departure_min',least(5,tolerance)))
$$;

CREATE OR REPLACE FUNCTION public.nv_record_attendance(target text,event_kind text,lat numeric,lon numeric,precision_m numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.shifts; c public.unit_attendance_settings; at_server timestamptz; start_at timestamptz; end_at timestamptz;
  distance numeric; snapshot jsonb; actual_in timestamptz; prior text;
BEGIN
  SELECT * INTO s FROM public.shifts WHERE id=target FOR UPDATE;
  IF NOT FOUND OR NOT public.nv_owns_doctor(s.organization_id,s.doctor_id)
    OR NOT public.nv_credentialed_for_shift(s.doctor_id,s) THEN
    RAISE EXCEPTION 'Plantão indisponível.' USING ERRCODE='42501';
  END IF;
  IF event_kind IS NULL OR event_kind NOT IN ('check_in','check_out') THEN
    RAISE EXCEPTION 'Tipo de registro inválido.' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT FROM public.shift_attendance a WHERE a.shift_id=target AND a.kind=event_kind) THEN
    RAISE EXCEPTION 'Este registro de presença já foi realizado.' USING ERRCODE='22023';
  END IF;
  IF s.status<>'confirmed' OR s.type<>'onsite' THEN
    RAISE EXCEPTION 'A presença exige um plantão presencial confirmado.' USING ERRCODE='22023';
  END IF;
  IF event_kind='check_out' AND EXISTS (SELECT FROM public.attendance_exceptions e
    WHERE e.shift_id=target AND e.doctor_id=s.doctor_id AND e.kind=event_kind AND e.source='gps' AND e.status='pending') THEN
    RETURN;
  END IF;
  SELECT * INTO c FROM public.unit_attendance_settings WHERE unit_id=s.unit_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'A unidade ainda precisa configurar o registro de presença.' USING ERRCODE='22023'; END IF;
  at_server:=clock_timestamp();
  start_at:=public.nv_shift_starts(s);
  end_at:=public.nv_shift_ends(s);
  c:=nv_master_private.attendance_config(c,start_at);
  snapshot:=nv_master_private.attendance_policy(s,c);
  IF event_kind='check_in' AND at_server NOT BETWEEN start_at-make_interval(mins=>c.checkin_early_min) AND end_at THEN
    RAISE EXCEPTION 'O horário atual está fora da janela de check-in.' USING ERRCODE='22023';
  ELSIF event_kind='check_out' THEN
    SELECT a.recorded_at INTO actual_in FROM public.shift_attendance a WHERE a.shift_id=target AND a.kind='check_in';
    IF actual_in IS NULL THEN
      RAISE EXCEPTION 'Realize o check-in antes de registrar o check-out.' USING ERRCODE='22023';
    END IF;
    IF at_server NOT BETWEEN greatest(actual_in,end_at-make_interval(mins=>c.checkout_before_min)) AND end_at+make_interval(mins=>c.checkout_after_min) THEN
      RAISE EXCEPTION 'O horário atual está fora da janela de check-out.' USING ERRCODE='22023';
    END IF;
  END IF;
  IF c.geofence_required OR lat IS NOT NULL OR lon IS NOT NULL OR precision_m IS NOT NULL THEN
    IF (lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 AND precision_m>0 AND precision_m<=c.max_accuracy_m) IS NOT TRUE THEN
      RAISE EXCEPTION 'Localização inválida ou com precisão insuficiente. Tente novamente em uma área aberta.' USING ERRCODE='22023';
    END IF;
    IF c.geofence_required THEN
      distance:=12742000 * asin(sqrt(least(1.0,
        power(sin(radians((lat-c.latitude)::double precision)/2),2)
        +cos(radians(c.latitude::double precision))*cos(radians(lat::double precision))
        *power(sin(radians((lon-c.longitude)::double precision)/2),2))));
      IF distance-precision_m>c.radius_m THEN
        RAISE EXCEPTION 'Sua localização está fora do perímetro da unidade.' USING ERRCODE='22023';
      ELSIF distance+precision_m>c.radius_m THEN
        RAISE EXCEPTION 'O GPS não confirma sua posição no perímetro. Aproxime-se da unidade e tente novamente.' USING ERRCODE='22023';
      END IF;
    END IF;
  END IF;
  IF NOT c.geofence_required THEN lat:=NULL; lon:=NULL; precision_m:=NULL; END IF;
  prior:=CASE WHEN c.geofence_required THEN 'inside_perimeter' ELSE 'without_location' END;
  UPDATE public.attendance_exceptions SET status='superseded',decided_at=at_server
  WHERE shift_id=target AND kind=event_kind AND status='pending';
  IF event_kind='check_out' THEN
    INSERT INTO public.attendance_exceptions(shift_id,doctor_id,kind,reason,source,created_at,requested_by,latitude,longitude,accuracy_m,distance_m,policy)
    VALUES(target,s.doctor_id,event_kind,CASE WHEN c.geofence_required THEN 'Localização declarada pelo médico dentro do perímetro.'
      ELSE 'Saída declarada pelo médico sem validação geográfica.' END,'gps',at_server,public.nv_session_actor(),
      round(lat,6),round(lon,6),round(precision_m,1),round(distance,1),snapshot);
  ELSE
    INSERT INTO public.shift_attendance(shift_id,kind,doctor_id,unit_id,recorded_at,result,latitude,longitude,accuracy_m,distance_m,captured_at,actor_id,policy)
    VALUES(target,event_kind,s.doctor_id,s.unit_id,at_server,prior,round(lat,6),round(lon,6),round(precision_m,1),round(distance,1),
      at_server,public.nv_session_actor(),snapshot);
  END IF;
END
$$;

CREATE FUNCTION nv_master_private.attendance_effective_time(s public.shifts, at_local timestamp, event_kind text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE zone text; moment timestamptz;
BEGIN
  SELECT coalesce(s.shift_time_zone,u.time_zone,'America/Sao_Paulo') INTO zone FROM public.units u WHERE u.id=s.unit_id;
  moment := at_local AT TIME ZONE zone;
  IF moment IS NULL OR moment>statement_timestamp()
    OR moment<public.nv_shift_starts(s)-interval '3 hours' OR moment>public.nv_shift_ends(s)+interval '3 hours'
    OR (event_kind='check_in' AND moment>public.nv_shift_ends(s))
    OR EXISTS (SELECT FROM public.shift_attendance a WHERE a.shift_id=s.id AND
        ((event_kind='check_in' AND a.kind='check_out' AND a.recorded_at<moment)
        OR (event_kind='check_out' AND a.kind='check_in' AND a.recorded_at>moment))) THEN
    RAISE EXCEPTION 'Informe um horário efetivo compatível com este plantão e seus registros.' USING ERRCODE='22023';
  END IF;
  RETURN moment;
END
$$;

CREATE FUNCTION public.nv_regularize_attendance(target text, doctor text, event_kind text, effective_local timestamp, note text, expected_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.shifts; c public.unit_attendance_settings; previous public.shift_attendance; moment timestamptz;
  reviewer uuid:=public.nv_session_actor(); at_server timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO s FROM public.shifts WHERE id=target FOR UPDATE;
  IF NOT FOUND OR s.doctor_id IS DISTINCT FROM doctor OR doctor IS NULL OR NOT public.nv_coordinator(s.organization_id)
    OR NOT public.nv_can_action(s.organization_id,'escala','edit_past') OR public.nv_owns_doctor(s.organization_id,doctor)
    OR EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=doctor AND e.auth_user_id=reviewer) THEN
    RAISE EXCEPTION 'Seu perfil não pode regularizar a presença deste médico.' USING ERRCODE='42501';
  END IF;
  note:=btrim(note);
  IF s.type<>'onsite' OR s.status IN ('open','cancelled') OR event_kind IS NULL OR event_kind NOT IN ('check_in','check_out')
    OR note IS NULL OR length(note) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'Selecione uma alocação presencial e informe uma justificativa de 10 a 1000 caracteres.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO previous FROM public.shift_attendance WHERE shift_id=target AND kind=event_kind;
  IF coalesce(previous.captured_at,previous.recorded_at) IS DISTINCT FROM expected_at THEN
    RAISE EXCEPTION 'A presença mudou. Atualize a ficha antes de tentar novamente.' USING ERRCODE='40001';
  END IF;
  moment:=nv_master_private.attendance_effective_time(s,effective_local,event_kind);
  SELECT * INTO c FROM public.unit_attendance_settings WHERE unit_id=s.unit_id;
  INSERT INTO public.shift_attendance(shift_id,kind,doctor_id,unit_id,recorded_at,result,captured_at,actor_id,justification,policy)
  VALUES(target,event_kind,doctor,s.unit_id,moment,'manual_approved',at_server,reviewer,note,
    coalesce(previous.policy,nv_master_private.attendance_policy(s,c)))
  ON CONFLICT(shift_id,kind) DO UPDATE SET recorded_at=excluded.recorded_at,result=excluded.result,captured_at=excluded.captured_at,
    actor_id=excluded.actor_id,justification=excluded.justification,policy=excluded.policy,latitude=NULL,longitude=NULL,accuracy_m=NULL,distance_m=NULL,
    corrections=previous.corrections||jsonb_build_array(to_jsonb(previous)-'corrections');
  UPDATE public.attendance_exceptions SET status='superseded',decided_at=at_server,decided_by=reviewer,review_note=note
  WHERE shift_id=target AND kind=event_kind AND status='pending';
  INSERT INTO public.master_schedule_audit(organization_id,entity_id,shift_id,action,actor_id,unit_id,sector_id,shift_date,origin,previous,next)
  VALUES(s.organization_id,s.id,s.id,'attendance_regularized',reviewer,s.unit_id,s.sector_id,s.date,'manual',
    CASE WHEN previous.shift_id IS NOT NULL THEN jsonb_build_object('presence_kind',event_kind,'presence_at',previous.recorded_at,'presence_origin',previous.result) END,
    jsonb_build_object('presence_kind',event_kind,'presence_at',moment,'presence_origin','manual_approved'));
END
$$;

CREATE FUNCTION public.nv_presence_doctor_phone(org text,doctor text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.phone FROM public.doctors d WHERE d.id=doctor AND d.organization_id=org
    AND public.nv_can_action(org,'escala','view') AND public.nv_can_read_doctor_personal(org,doctor)
$$;

CREATE FUNCTION public.nv_can_geocode_unit(target text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.units u WHERE u.id=target AND public.nv_can_write(u.organization_id,'units'))
$$;

CREATE OR REPLACE FUNCTION public.nv_doctor_profile_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE credential_email text;
BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
  RAISE EXCEPTION 'A identidade e a empresa do médico devem ser preservadas.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('nv-doctor-profile:'||NEW.organization_id,0));
 SELECT a.email INTO credential_email FROM public.doctor_enrollments e JOIN auth.users a ON a.id=e.auth_user_id WHERE e.doctor_id=NEW.id;
 IF NEW.email IS DISTINCT FROM OLD.email AND credential_email IS NOT NULL AND lower(btrim(NEW.email))<>lower(credential_email) THEN
  RAISE EXCEPTION 'Altere o e-mail pela seção Acesso ao Portal Médico.' USING ERRCODE='22023';
 END IF;
 IF NEW.email IS DISTINCT FROM OLD.email AND credential_email IS NULL AND NOT public.nv_can_action(NEW.organization_id,'portal_medico','edit')
  AND NOT EXISTS(SELECT FROM public.doctor_access_operations o WHERE o.doctor_id=NEW.id AND o.action='email' AND o.status='pending' AND o.email=lower(btrim(NEW.email)) AND o.created_at>now()-interval '5 minutes') THEN
  RAISE EXCEPTION 'A alteração do e-mail exige gestão de acesso ao portal.' USING ERRCODE='42501';
 END IF;
 -- Validate only changed values so incomplete imported records can be corrected incrementally.
 IF (NEW.name IS DISTINCT FROM OLD.name AND length(btrim(NEW.name)) NOT BETWEEN 3 AND 150)
  OR (coalesce(NEW.phone,'') IS DISTINCT FROM coalesce(OLD.phone,'') AND coalesce(NEW.phone,'')<>'' AND NOT (
    (NEW.phone ~ '^[+][1-9][0-9() .-]*$' AND regexp_replace(NEW.phone,'[^0-9]','','g') ~ '^[1-9][0-9]{7,14}$'
      AND (NEW.phone !~ '^[+]55' OR regexp_replace(NEW.phone,'[^0-9]','','g') ~ '^55[1-9][0-9]{9,10}$'))
    OR (NEW.phone ~ '^[0-9() .-]+$' AND regexp_replace(NEW.phone,'[^0-9]','','g') ~ '^([1-9][0-9]{9,10}|55[1-9][0-9]{9,10})$')))
  OR (NEW.crm IS DISTINCT FROM OLD.crm AND coalesce(NEW.crm,'') !~ '^[0-9]{1,12}$')
  OR (NEW.crm_uf IS DISTINCT FROM OLD.crm_uf AND NEW.crm_uf NOT IN('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'))
  OR (NEW.cpf IS DISTINCT FROM OLD.cpf AND NOT public.nv_valid_cpf(regexp_replace(NEW.cpf,'[^0-9]','','g')))
  OR length(coalesce(NEW.address,''))>500
  OR (NEW.email IS DISTINCT FROM OLD.email AND (length(NEW.email)>254 OR NEW.email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
  OR (NEW.specialty IS DISTINCT FROM OLD.specialty AND NOT EXISTS(SELECT FROM public.organizations o WHERE o.id=NEW.organization_id AND coalesce(o.settings->'specialties','[]') ? NEW.specialty)) THEN
  RAISE EXCEPTION 'Confira os dados cadastrais alterados.' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT FROM public.doctors d WHERE d.organization_id=NEW.organization_id AND d.id<>NEW.id AND (
  (NEW.email IS DISTINCT FROM OLD.email AND lower(btrim(d.email))=lower(btrim(NEW.email))) OR
  (NEW.cpf IS DISTINCT FROM OLD.cpf AND regexp_replace(d.cpf,'[^0-9]','','g')=regexp_replace(NEW.cpf,'[^0-9]','','g')) OR
  ((NEW.crm,NEW.crm_uf) IS DISTINCT FROM (OLD.crm,OLD.crm_uf) AND upper(d.crm_uf)=upper(NEW.crm_uf) AND ltrim(d.crm,'0')=ltrim(NEW.crm,'0')))) THEN
  RAISE EXCEPTION 'Já existe um médico com este e-mail, CPF ou CRM na empresa.' USING ERRCODE='23505';
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION public.nv_review_presence(target uuid, approve boolean, note text, effective_local timestamp)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.shifts; r public.attendance_exceptions; c public.unit_attendance_settings;
  reviewer uuid:=public.nv_session_actor(); effective timestamptz;
BEGIN
  SELECT sh.* INTO s FROM public.shifts sh JOIN public.attendance_exceptions e ON e.shift_id=sh.id
  WHERE e.id=target FOR UPDATE OF sh;
  IF NOT FOUND OR NOT public.nv_coordinator(s.organization_id) THEN
    RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';
  END IF;
  SELECT * INTO r FROM public.attendance_exceptions WHERE id=target;
  IF r.requested_by=reviewer OR EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=r.doctor_id AND e.auth_user_id=reviewer) THEN
    RAISE EXCEPTION 'Peça a outro responsável para revisar esta presença.' USING ERRCODE='42501';
  END IF;
  note:=btrim(note);
  IF r.status<>'pending' OR approve IS NULL OR note IS NULL OR length(note) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'Escolha a decisão e informe uma justificativa de 10 a 1000 caracteres.' USING ERRCODE='22023';
  END IF;
  IF approve THEN
    SELECT * INTO c FROM public.unit_attendance_settings WHERE unit_id=s.unit_id;
    IF s.doctor_id IS DISTINCT FROM r.doctor_id OR s.status<>'confirmed' OR s.type<>'onsite'
      OR (r.source='manual' AND NOT coalesce(c.allow_manual,false))
      OR EXISTS (SELECT FROM public.shift_attendance WHERE shift_id=s.id AND kind=r.kind)
      OR (r.kind='check_out' AND now()<public.nv_shift_ends(s)) THEN
      RAISE EXCEPTION 'O plantão já foi alterado ou ainda não terminou. Confira antes de aprovar.' USING ERRCODE='22023';
    END IF;
    effective:=CASE WHEN r.source='gps' THEN r.created_at ELSE nv_master_private.attendance_effective_time(s,effective_local,r.kind) END;
    INSERT INTO public.shift_attendance(shift_id,kind,doctor_id,unit_id,recorded_at,result,latitude,longitude,accuracy_m,distance_m,
      captured_at,actor_id,justification,policy)
    VALUES(s.id,r.kind,s.doctor_id,s.unit_id,effective,CASE WHEN r.source='gps' THEN 'gps_confirmed' ELSE 'manual_approved' END,
      r.latitude,r.longitude,r.accuracy_m,r.distance_m,clock_timestamp(),reviewer,note,
      COALESCE(r.policy,CASE WHEN r.source='manual' THEN nv_master_private.attendance_policy(s,nv_master_private.attendance_config(c,public.nv_shift_starts(s))) END));
  END IF;
  UPDATE public.attendance_exceptions SET status=CASE WHEN approve THEN 'approved' ELSE 'rejected' END,
    decided_at=clock_timestamp(),decided_by=reviewer,review_note=note WHERE id=target;
  IF approve AND r.source='manual' THEN
    INSERT INTO public.master_schedule_audit(organization_id,entity_id,shift_id,action,actor_id,unit_id,sector_id,shift_date,origin,next)
    VALUES(s.organization_id,s.id,s.id,'attendance_regularized',reviewer,s.unit_id,s.sector_id,s.date,'manual',
      jsonb_build_object('presence_kind',r.kind,'presence_at',effective,'presence_origin','manual_approved'));
  END IF;
  IF approve AND r.kind='check_out' THEN UPDATE public.shifts SET status='completed' WHERE id=s.id; END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.nv_review_attendance(target uuid, approve boolean, note text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.nv_review_presence(target,approve,note,NULL)
$$;

CREATE OR REPLACE FUNCTION public.nv_attendance_queue(org text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(item ORDER BY item->>'at'),'[]') FROM (
    SELECT jsonb_build_object('id',e.id,'kind',e.kind,'source',e.source,'reason',e.reason,'at',e.created_at,
      'date',CASE WHEN e.kind='check_out' THEN (public.nv_shift_ends(s) AT TIME ZONE s.shift_time_zone)::date ELSE s.date END,
      'time',CASE WHEN e.kind='check_out' THEN s.end_time ELSE s.start_time END,'zone',s.shift_time_zone,
      'unit',u.name,'doctor',d.name,'geofence_required',e.policy->'geofence_required') item
    FROM public.attendance_exceptions e JOIN public.shifts s ON s.id=e.shift_id
    JOIN public.units u ON u.id=s.unit_id JOIN public.doctors d ON d.id=e.doctor_id
    WHERE s.organization_id=org AND e.status='pending' AND public.nv_coordinator(org)
    ORDER BY e.created_at,e.id LIMIT 100
  ) q
$$;

CREATE FUNCTION nv_master_private.attendance_details(s public.shifts, c public.unit_attendance_settings, precise boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
  WITH config AS (
    SELECT nv_master_private.attendance_policy(s,nv_master_private.attendance_config(c,public.nv_shift_starts(s))) AS value
  ), events AS (
    SELECT a.kind,a.recorded_at,a.result,a.policy,
      jsonb_build_object('kind',a.kind,'at',a.recorded_at,'result',a.result,'version',coalesce(a.captured_at,a.recorded_at),
        'captured_at',a.captured_at,'justification',a.justification,
        'delta_min',CASE WHEN a.policy IS NOT NULL THEN floor(extract(epoch FROM (a.recorded_at-
          ((a.policy->>CASE WHEN a.kind='check_in' THEN 'starts_at' ELSE 'ends_at' END)::timestamptz)))/60)::integer END)
      || CASE WHEN precise THEN jsonb_build_object('latitude',a.latitude,'longitude',a.longitude,'accuracy_m',a.accuracy_m,
        'distance_m',a.distance_m,'policy',a.policy,'actor',(SELECT ua.name FROM public.user_accounts ua
          WHERE ua.auth_user_id=a.actor_id ORDER BY ua.organization_id=s.organization_id DESC NULLS LAST LIMIT 1),
        'corrections',a.corrections) ELSE '{}'::jsonb END item
    FROM public.shift_attendance a WHERE a.shift_id=s.id AND a.doctor_id=s.doctor_id
  ), requests AS (
    SELECT e.kind,e.status,e.source,e.policy,jsonb_build_object('id',e.id,'kind',e.kind,'source',e.source,'status',e.status,
       'at',e.created_at,'review_note',e.review_note,'geofence_required',e.policy->'geofence_required')
      || CASE WHEN precise AND e.source='gps' THEN jsonb_build_object('latitude',e.latitude,'longitude',e.longitude,
        'accuracy_m',e.accuracy_m,'distance_m',e.distance_m,'policy',e.policy) ELSE '{}'::jsonb END item
    FROM public.attendance_exceptions e WHERE e.shift_id=s.id AND e.doctor_id=s.doctor_id
    ORDER BY e.created_at DESC,e.id LIMIT 20
  ), status AS (
    SELECT
      (SELECT recorded_at FROM events WHERE kind='check_in') AS checked_in,
      (SELECT recorded_at FROM events WHERE kind='check_out') AS checked_out,
      EXISTS (SELECT FROM requests WHERE kind='check_out' AND status='pending') AS pending_out,
      EXISTS (SELECT FROM events WHERE result='manual_approved') AS manual,
      EXISTS (SELECT FROM events WHERE kind='check_in' AND policy IS NOT NULL
        AND recorded_at>(policy->>'starts_at')::timestamptz+make_interval(mins=>(policy->>'late_min')::integer)) AS late,
      EXISTS (SELECT FROM events WHERE kind='check_out' AND policy IS NOT NULL
        AND recorded_at<(policy->>'ends_at')::timestamptz-make_interval(mins=>(policy->>'early_departure_min')::integer)) AS early,
      c.unit_id IS NOT NULL AND public.nv_shift_starts(s)>=c.checkin_policy_since AS tracked
  )
  SELECT jsonb_build_object('configured',c.unit_id IS NOT NULL,'allow_manual',coalesce(c.allow_manual,false),
    'geofence_required',coalesce((config.value->>'geofence_required')::boolean,false),
    'starts_at',config.value->'starts_at','ends_at',config.value->'ends_at','time_zone',config.value->'time_zone',
    'planned_min',extract(epoch FROM (public.nv_shift_ends(s)-public.nv_shift_starts(s)))/60,
    'recorded_min',extract(epoch FROM (checked_out-checked_in))/60,
    'can_record',s.status='confirmed' AND s.type='onsite' AND s.doctor_id IS NOT NULL
      AND public.nv_owns_doctor(s.organization_id,s.doctor_id) AND public.nv_credentialed_for_shift(s.doctor_id,s),
    'can_regularize',precise AND s.status NOT IN ('open','cancelled') AND s.type='onsite' AND s.doctor_id IS NOT NULL
      AND public.nv_can_action(s.organization_id,'escala','edit_past') AND NOT public.nv_owns_doctor(s.organization_id,s.doctor_id),
    'late',late,'early',early,'manual',manual,
    'status',CASE
      WHEN s.doctor_id IS NULL OR s.type<>'onsite' OR s.status='cancelled' THEN 'not_applicable'
      WHEN manual THEN 'manual'
      WHEN checked_out IS NOT NULL AND early THEN 'early'
      WHEN checked_out IS NOT NULL AND checked_in IS NOT NULL THEN 'complete'
      WHEN checked_out IS NOT NULL THEN 'checked_out'
      WHEN pending_out THEN 'awaiting_review'
      WHEN checked_in IS NOT NULL AND NOT tracked AND public.nv_shift_ends(s)<now() THEN 'checked_in'
      WHEN checked_in IS NOT NULL AND now()>public.nv_shift_ends(s)+make_interval(mins=>(config.value->>'checkout_after_min')::integer) THEN 'missing_out'
      WHEN checked_in IS NOT NULL AND now()>=public.nv_shift_ends(s)-make_interval(mins=>(config.value->>'checkout_before_min')::integer) THEN 'awaiting_out'
      WHEN checked_in IS NOT NULL AND now()>=public.nv_shift_starts(s) THEN 'on_duty'
      WHEN checked_in IS NOT NULL THEN 'checked_in'
      WHEN NOT tracked OR s.status<>'confirmed' THEN 'not_applicable'
      WHEN now()>public.nv_shift_ends(s) THEN 'missing_in'
      WHEN now()>public.nv_shift_starts(s)+make_interval(mins=>(config.value->>'late_min')::integer) THEN 'late'
      ELSE 'awaiting_in' END,
    'events',(SELECT coalesce(jsonb_agg(item ORDER BY recorded_at),'[]') FROM events),
    'requests',coalesce((SELECT jsonb_agg(item) FROM requests),'[]'))
  FROM config CROSS JOIN status
$$;

CREATE OR REPLACE FUNCTION public.nv_presence_summary(target text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT nv_master_private.attendance_details(s,c,public.nv_coordinator(s.organization_id))
  FROM public.shifts s LEFT JOIN public.unit_attendance_settings c ON c.unit_id=s.unit_id
  WHERE s.id=target AND (public.nv_owns_doctor(s.organization_id,s.doctor_id) OR public.nv_coordinator(s.organization_id))
$$;

CREATE FUNCTION public.nv_attendance_post(target text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_agg(jsonb_build_object('id',s.id,'doctor_id',s.doctor_id,'doctor',d.name,
    'details',nv_master_private.attendance_details(s,c,true)) ORDER BY s.date,s.start_time,s.id)
  FROM public.shifts root JOIN public.shifts s ON s.organization_id=root.organization_id
    AND (s.id=root.id OR (root.coverage_post_id IS NOT NULL AND s.coverage_post_id=root.coverage_post_id))
  LEFT JOIN public.doctors d ON d.id=s.doctor_id AND d.organization_id=root.organization_id
  LEFT JOIN public.unit_attendance_settings c ON c.unit_id=s.unit_id
  WHERE root.id=target AND public.nv_coordinator(root.organization_id) AND s.status<>'cancelled'
$$;

CREATE FUNCTION public.nv_attendance_report(org text, from_day date, through_day date, unit text DEFAULT NULL,
  sector text DEFAULT NULL, doctor text DEFAULT NULL, presence text DEFAULT NULL, page_offset integer DEFAULT 0, page_size integer DEFAULT 100,
  specialty text DEFAULT NULL, employment text DEFAULT NULL, include_overlap boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.nv_coordinator(org) THEN RAISE EXCEPTION 'Relatório de presença indisponível.' USING ERRCODE='42501'; END IF;
  IF from_day IS NULL OR through_day IS NULL OR through_day-from_day NOT BETWEEN 0 AND 92
     OR page_offset IS NULL OR page_offset<0 OR page_size IS NULL OR page_size NOT BETWEEN 0 AND 2000 THEN
    RAISE EXCEPTION 'Selecione um período de até 93 dias.' USING ERRCODE='22023';
  END IF;
  WITH details AS MATERIALIZED (
    SELECT s.id,s.date,s.start_time,s.end_time,d.name AS doctor_name,u.name AS unit_name,
      sec.name AS sector_name,nv_master_private.attendance_details(s,c,false) AS info
    FROM public.shifts s JOIN public.units u ON u.id=s.unit_id JOIN public.doctors d ON d.id=s.doctor_id
    LEFT JOIN public.sectors sec ON sec.id=s.sector_id
    LEFT JOIN public.unit_attendance_settings c ON c.unit_id=s.unit_id
    WHERE s.organization_id=org AND s.doctor_id IS NOT NULL AND s.status<>'cancelled'
      AND (s.date BETWEEN from_day AND through_day OR (include_overlap AND s.date=from_day-1 AND s.end_time<=s.start_time))
      AND (nv_attendance_report.unit IS NULL OR s.unit_id=nv_attendance_report.unit)
      AND (nv_attendance_report.sector IS NULL OR s.sector_id=nv_attendance_report.sector)
      AND (nv_attendance_report.doctor IS NULL OR s.doctor_id=nv_attendance_report.doctor)
      AND (nv_attendance_report.specialty IS NULL OR s.specialty=nv_attendance_report.specialty)
      AND (nv_attendance_report.employment IS NULL OR s.employment_type=nv_attendance_report.employment)
  ), filtered AS MATERIALIZED (
    SELECT * FROM details WHERE presence IS NULL OR info->>'status'=presence OR (presence IN ('late','early','manual') AND info->>presence='true')
  ), counts AS (
    SELECT key,count(*) AS n FROM details CROSS JOIN LATERAL (
      SELECT info->>'status' AS key UNION
      SELECT flag FROM unnest(ARRAY['late','early','manual']) flag WHERE info->>flag='true'
    ) states GROUP BY key
  ), rows AS (
    SELECT * FROM filtered ORDER BY date DESC,start_time,id OFFSET page_offset LIMIT page_size
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'counts',coalesce((SELECT jsonb_object_agg(key,n) FROM counts),'{}'),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(rows) ORDER BY date DESC,start_time,id) FROM rows),'[]')) INTO result;
  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION nv_master_private.attendance_policy(public.shifts,public.unit_attendance_settings),
  nv_master_private.attendance_config(public.unit_attendance_settings,timestamptz),nv_master_private.version_attendance_policy(),
  nv_master_private.attendance_effective_time(public.shifts,timestamp,text),
  nv_master_private.attendance_details(public.shifts,public.unit_attendance_settings,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.nv_save_presence_settings(text,jsonb),
  public.nv_regularize_attendance(text,text,text,timestamp,text,timestamptz),public.nv_presence_doctor_phone(text,text),
  public.nv_review_presence(uuid,boolean,text,timestamp),public.nv_attendance_post(text),
  public.nv_can_geocode_unit(text),
  public.nv_attendance_report(text,date,date,text,text,text,text,integer,integer,text,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.nv_save_presence_settings(text,jsonb),
  public.nv_regularize_attendance(text,text,text,timestamp,text,timestamptz),public.nv_presence_doctor_phone(text,text),
  public.nv_review_presence(uuid,boolean,text,timestamp),public.nv_attendance_post(text),
  public.nv_can_geocode_unit(text),
  public.nv_attendance_report(text,date,date,text,text,text,text,integer,integer,text,text,boolean) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
