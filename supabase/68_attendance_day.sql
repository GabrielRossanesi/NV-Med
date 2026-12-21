-- Daily operations. Use the same permission and policy snapshots as the attendance report.
BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE FUNCTION public.nv_attendance_day(org text, day_filter date DEFAULT NULL, unit_filter text DEFAULT NULL,
  sector_filter text DEFAULT NULL, target text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.nv_org_access(org) IS NOT TRUE OR public.nv_coordinator(org) IS NOT TRUE
    OR NOT EXISTS (SELECT FROM public.organizations o WHERE o.id=org AND o.status='active')
    OR (unit_filter IS NOT NULL AND NOT EXISTS (SELECT FROM public.units u WHERE u.id=unit_filter AND u.organization_id=org))
    OR (sector_filter IS NOT NULL AND NOT EXISTS (SELECT FROM public.sectors sec WHERE sec.id=sector_filter
      AND sec.organization_id=org AND (unit_filter IS NULL OR sec.unit_id=unit_filter))) THEN
    RAISE EXCEPTION 'Presença indisponível.' USING ERRCODE='42501';
  END IF;
  RETURN (
    WITH scope AS MATERIALIZED (
      SELECT u.id,u.name,coalesce(day_filter,(now() AT TIME ZONE u.time_zone)::date) AS local_day
      FROM public.units u WHERE u.organization_id=org AND (unit_filter IS NULL OR u.id=unit_filter)
    ), records AS MATERIALIZED (
      SELECT s.id,s.date,s.start_time,s.end_time,s.unit_id,s.sector_id,d.name AS doctor_name,
        u.name AS unit_name,coalesce(sec.name,s.sector) AS sector_name,
        public.nv_shift_ends(s)<=now() AS ended,
        nv_master_private.attendance_details(s,c,target IS NOT NULL) AS info,
        CASE WHEN target IS NOT NULL THEN s.doctor_id END AS doctor_id,
        CASE WHEN target IS NOT NULL THEN (
          SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'source',r.source,'reason',r.reason,
            'at',r.created_at,'zone',s.shift_time_zone,'geofence_required',r.policy->'geofence_required',
            'date',CASE WHEN r.kind='check_out' THEN (public.nv_shift_ends(s) AT TIME ZONE s.shift_time_zone)::date ELSE s.date END,
            'time',CASE WHEN r.kind='check_out' THEN s.end_time ELSE s.start_time END,
            'unit',u.name,'doctor',d.name) ORDER BY r.created_at),'[]'::jsonb)
          FROM public.attendance_exceptions r WHERE r.shift_id=s.id AND r.doctor_id=s.doctor_id AND r.status='pending'
            AND r.requested_by IS DISTINCT FROM public.nv_session_actor()
            AND NOT EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=s.doctor_id
              AND e.auth_user_id=public.nv_session_actor())
        ) END AS reviews
      FROM scope u JOIN public.shifts s ON s.unit_id=u.id AND s.organization_id=org
      JOIN public.doctors d ON d.id=s.doctor_id AND d.organization_id=org
      LEFT JOIN public.sectors sec ON sec.id=s.sector_id AND sec.unit_id=u.id AND sec.organization_id=org
      LEFT JOIN public.unit_attendance_settings c ON c.unit_id=u.id
      WHERE (target IS NULL OR s.id=target) AND (sector_filter IS NULL OR s.sector_id=sector_filter)
        AND s.type='onsite' AND s.status NOT IN ('cancelled','open')
        AND (s.date=u.local_day OR (s.date=u.local_day-1
          AND public.nv_shift_ends(s)>(u.local_day::timestamp AT TIME ZONE s.shift_time_zone)))
    )
    SELECT jsonb_build_object('at',statement_timestamp(),
      'day', (SELECT CASE WHEN min(local_day)=max(local_day) THEN min(local_day) END FROM scope),
      'rows',coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.date,r.start_time,r.id),'[]'::jsonb))
    FROM records r WHERE r.info->>'status'<>'not_applicable' OR r.info->'events'<>'[]'::jsonb
      OR r.info->'requests' @> '[{"status":"pending"}]'::jsonb
  );
END $$;
REVOKE ALL ON FUNCTION public.nv_attendance_day(text,date,text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.nv_attendance_day(text,date,text,text,text) TO authenticated;
COMMIT;
