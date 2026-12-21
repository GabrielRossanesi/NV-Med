-- Draft after 66. No cron, delivery service or new approval policy.
BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE public.portal_notifications
  ADD COLUMN notice_kind text CHECK (notice_kind IN ('confirmation','change','cancel','review','removed','silent')),
  ADD COLUMN notice_org text,
  ADD COLUMN notice_shift text,
  ADD COLUMN former_day date,
  ADD COLUMN notice_doctor text,
  ADD COLUMN notice_revision integer,
  ADD COLUMN notice_request uuid;
CREATE INDEX nv_inbox_recipient ON public.portal_notifications(recipient_id,created_at DESC);

-- Keep vacancy subscriptions. A status-only approval must never emit a generic shift change.
CREATE OR REPLACE FUNCTION public.nv_notify_shift_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := public.nv_session_actor(); reason text; category text;
BEGIN
  IF TG_OP <> 'DELETE' AND NEW.coverage_post_id IS NULL AND NEW.status = 'open' AND NEW.specialty IS NOT NULL AND public.nv_shift_starts(NEW) > now()
    AND (TG_OP = 'INSERT' OR OLD.status <> 'open') THEN
    INSERT INTO public.portal_notifications(recipient_id, event_key, message)
    SELECT e.auth_user_id, 'vacancy:' || NEW.id || ':' || NEW.updated_at::text,
      'Uma vaga de plantão foi publicada em uma das suas unidades.'
    FROM public.doctor_enrollments e WHERE e.organization_id = NEW.organization_id AND e.status = 'approved'
      AND e.auth_user_id IS DISTINCT FROM actor AND public.nv_credentialed_for_shift(e.doctor_id, NEW)
    ON CONFLICT DO NOTHING;
  END IF;

  -- If the allocation no longer exists, keep only its former slot. Never link to its successor.
  IF TG_OP <> 'INSERT' AND OLD.doctor_id IS NOT NULL AND OLD.status <> 'cancelled'
    AND (TG_OP = 'DELETE' OR OLD.doctor_id IS DISTINCT FROM NEW.doctor_id) THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_doctor,former_day)
    SELECT e.auth_user_id,'removed:'||OLD.id||':'||OLD.approval_revision,
      concat('Alocação cancelada em ',u.name,' em ',to_char(OLD.date,'DD/MM/YYYY'),' das ',OLD.start_time,' às ',OLD.end_time,'.'),
      'removed',OLD.organization_id,OLD.doctor_id,OLD.date
    FROM public.doctor_enrollments e JOIN public.units u ON u.organization_id=e.organization_id AND u.id=OLD.unit_id
    WHERE e.organization_id=OLD.organization_id AND e.doctor_id=OLD.doctor_id AND e.status='approved'
      AND e.auth_user_id IS NOT NULL AND e.auth_user_id IS DISTINCT FROM actor
    ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.doctor_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.doctor_id=NEW.doctor_id THEN
    IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
      category:='cancel'; reason:='Plantão cancelado';
    ELSIF NEW.status<>'cancelled' THEN
      reason:=concat_ws(' e ',
        CASE WHEN NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN 'Unidade alterada' END,
        CASE WHEN (NEW.date,NEW.start_time,NEW.end_time) IS DISTINCT FROM (OLD.date,OLD.start_time,OLD.end_time)
          THEN 'Data ou horário alterado' END);
      IF reason<>'' THEN category:='change'; END IF;
    END IF;
  END IF;
  IF category IS NULL AND NEW.status='pending' AND nv_master_private.approval_state(NEW)='pending'
    AND (TG_OP='INSERT' OR NEW.approval_revision<>OLD.approval_revision OR OLD.status<>'pending') THEN
    category:='confirmation'; reason:='Confirme sua alocação';
  END IF;
  IF category IS NOT NULL THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_shift,notice_doctor,notice_revision)
    SELECT e.auth_user_id,'allocation:'||NEW.id||':'||NEW.approval_revision,reason,
      CASE WHEN e.auth_user_id=actor THEN 'silent' ELSE category END,
      NEW.organization_id,NEW.id,NEW.doctor_id,NEW.approval_revision
    FROM public.doctor_enrollments e WHERE e.organization_id=NEW.organization_id AND e.doctor_id=NEW.doctor_id
      AND e.status='approved' AND e.auth_user_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER nv_notify_removed_shift AFTER DELETE ON public.shifts
FOR EACH ROW EXECUTE FUNCTION public.nv_notify_shift_change();

-- Reconcile committed rows on read, including prior assignments and newly authorized reviewers.
-- The unique recipient/event key preserves read state across retries and simultaneous sessions.
CREATE FUNCTION public.nv_action_inbox(org text DEFAULT NULL, mark_read uuid DEFAULT NULL, take_count integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=public.nv_session_actor(); review_allowed boolean:=false;
BEGIN
  IF actor IS NULL THEN RETURN '{"items":[],"unread":0,"total":0}'::jsonb; END IF;
  IF org IS NOT NULL THEN
    review_allowed:=public.nv_org_access(org) AND public.nv_coordinator(org)
      AND EXISTS (SELECT FROM public.organizations o WHERE o.id=org AND o.status='active');
  END IF;
  PERFORM public.nv_refresh_portal_notices(actor);
  IF org IS NULL THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,notice_kind,notice_org,notice_shift,notice_doctor,notice_revision)
    SELECT actor,'allocation:'||s.id||':'||s.approval_revision,'Confirme sua alocação','confirmation',
      s.organization_id,s.id,s.doctor_id,s.approval_revision
    FROM public.doctor_enrollments e JOIN public.shifts s ON (s.organization_id,s.doctor_id)=(e.organization_id,e.doctor_id)
    WHERE e.auth_user_id=actor AND e.status='approved' AND s.status='pending'
      AND nv_master_private.approval_state(s)='pending' AND public.nv_owns_doctor(s.organization_id,s.doctor_id)
    ON CONFLICT DO NOTHING;
  ELSIF review_allowed THEN
    INSERT INTO public.portal_notifications(recipient_id,event_key,message,created_at,notice_kind,notice_org,notice_shift,notice_doctor,notice_request)
    SELECT actor,'review:'||r.id,CASE WHEN r.kind='check_in' THEN 'Revisar entrada' ELSE 'Revisar saída' END,
      r.created_at,'review',org,s.id,s.doctor_id,r.id
    FROM public.attendance_exceptions r JOIN public.shifts s ON s.id=r.shift_id AND s.doctor_id=r.doctor_id
    JOIN public.units u ON u.id=s.unit_id AND u.organization_id=s.organization_id
    WHERE s.organization_id=org AND r.status='pending' AND s.status<>'cancelled'
      AND r.requested_by IS DISTINCT FROM actor
      AND NOT EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=r.doctor_id AND e.auth_user_id=actor)
    ON CONFLICT DO NOTHING;
  END IF;
  IF mark_read IS NOT NULL THEN
    UPDATE public.portal_notifications n SET read_at=now()
    WHERE n.id=mark_read AND n.recipient_id=actor AND n.read_at IS NULL AND
      (n.notice_kind IS NULL OR (n.notice_kind='review' AND review_allowed AND n.notice_org=org)
       OR (org IS NULL AND public.nv_owns_doctor(n.notice_org,n.notice_doctor)));
  END IF;
  RETURN (
    WITH visible AS MATERIALIZED (
      SELECT n.id,n.created_at,n.read_at,n.notice_kind AS kind,
        CASE WHEN n.notice_kind='change' AND s.status='pending' AND nv_master_private.approval_state(s)='pending'
          THEN n.message||'. Confirme sua alocação' ELSE n.message END AS message,
        s.id AS shift_id,s.date,n.former_day,s.start_time,s.end_time,u.name AS unit,s.sector,
        n.notice_request AS request_id,CASE WHEN n.notice_kind='review' THEN d.name END AS doctor
      FROM public.portal_notifications n
      LEFT JOIN public.shifts s ON s.id=n.notice_shift AND s.organization_id=n.notice_org AND s.doctor_id=n.notice_doctor
      LEFT JOIN public.units u ON u.id=s.unit_id AND u.organization_id=n.notice_org
      LEFT JOIN public.doctors d ON d.id=s.doctor_id AND d.organization_id=n.notice_org
      WHERE n.recipient_id=actor AND (
        (n.notice_kind IS NULL AND (n.event_key NOT LIKE 'reminder:%' OR EXISTS (
          SELECT FROM public.shifts sh WHERE sh.status='confirmed' AND public.nv_owns_doctor(sh.organization_id,sh.doctor_id)
            AND sh.date BETWEEN current_date-2 AND current_date+2 AND public.nv_shift_starts(sh)>now()
            AND n.event_key='reminder:'||sh.id||':'||sh.date||':'||sh.start_time
            AND NOT EXISTS (SELECT FROM public.master_schedule_audit a WHERE a.shift_id=sh.id
              AND a.action='shift_approved' AND a.actor_id=actor
              AND a.created_at>=public.nv_shift_starts(sh)-interval '24 hours'))))
        OR (org IS NULL AND n.notice_kind IN ('confirmation','change','cancel','removed')
          AND public.nv_owns_doctor(n.notice_org,n.notice_doctor)
          AND EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.organization_id=n.notice_org
            AND e.doctor_id=n.notice_doctor AND e.auth_user_id=actor AND e.status='approved')
          AND (n.notice_kind='removed' OR (u.id IS NOT NULL AND s.approval_revision=n.notice_revision
            AND CASE n.notice_kind WHEN 'confirmation' THEN s.status='pending' AND nv_master_private.approval_state(s)='pending'
              WHEN 'cancel' THEN s.status='cancelled' ELSE s.status<>'cancelled' END)))
        OR (n.notice_kind='review' AND review_allowed AND n.notice_org=org AND u.id IS NOT NULL AND s.status<>'cancelled'
          AND EXISTS (SELECT FROM public.attendance_exceptions r WHERE r.id=n.notice_request AND r.shift_id=s.id
            AND r.doctor_id=s.doctor_id AND r.status='pending' AND r.requested_by IS DISTINCT FROM actor)
          AND NOT EXISTS (SELECT FROM public.doctor_enrollments e WHERE e.doctor_id=s.doctor_id AND e.auth_user_id=actor))
      )
    )
    SELECT jsonb_build_object('unread',count(*) FILTER (WHERE read_at IS NULL),'total',count(*),
      'items',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb)
        FROM (SELECT * FROM visible ORDER BY created_at DESC,id LIMIT greatest(1,coalesce(take_count,50))) v))
    FROM visible
  );
END $$;
REVOKE ALL ON FUNCTION public.nv_action_inbox(text,uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.nv_action_inbox(text,uuid,integer) TO authenticated;
-- Older clients must also pass the current recipient and assignment checks.
CREATE OR REPLACE FUNCTION public.nv_portal_notifications(mark_read uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.nv_action_inbox(NULL,mark_read,50)->'items'
$$;
COMMIT;
