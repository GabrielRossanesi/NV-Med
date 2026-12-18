-- Private, receive-only invalidation. The Portal still reads every row through its RPCs.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION nv_master_private.portal_channel_allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.doctor_enrollments e
    JOIN public.doctors d ON d.id = e.doctor_id AND d.organization_id = e.organization_id
    JOIN public.organizations o ON o.id = e.organization_id
    WHERE e.auth_user_id = (SELECT public.nv_session_actor())
      AND e.status = 'approved' AND d.status = 'active' AND o.status = 'active'
      AND 'nv-portal:' || e.organization_id = realtime.topic()
  );
$$;
REVOKE ALL ON FUNCTION nv_master_private.portal_channel_allowed() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION nv_master_private.portal_channel_allowed() TO authenticated;

DROP POLICY IF EXISTS nv_portal_receive ON realtime.messages;
CREATE POLICY nv_portal_receive ON realtime.messages FOR SELECT TO authenticated
  USING (extension = 'broadcast' AND topic = (SELECT realtime.topic())
    AND (SELECT nv_master_private.portal_channel_allowed()));

CREATE OR REPLACE FUNCTION nv_master_private.notify_portal_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org text;
  channel_name text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'shifts' THEN
      org := CASE WHEN TG_OP = 'DELETE' THEN OLD.organization_id ELSE NEW.organization_id END;
    WHEN 'shift_applications' THEN
      SELECT s.organization_id INTO org FROM public.shift_opportunities op
      JOIN public.shifts s ON s.id = op.shift_id
      WHERE op.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.opportunity_id ELSE NEW.opportunity_id END;
    ELSE
      SELECT s.organization_id INTO org FROM public.shifts s
      WHERE s.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.shift_id ELSE NEW.shift_id END;
  END CASE;
  IF org IS NULL THEN RETURN NULL; END IF;
  channel_name := 'nv-portal:' || org;
  -- One approval can change a shift, its opportunity and several applications.
  -- Broadcast is delivered after commit. Avoid repeating the same signal in a batch.
  IF current_setting('nvmed.last_portal_channel', true) IS DISTINCT FROM channel_name THEN
    PERFORM realtime.send('{}'::jsonb, 'changed', channel_name, true);
    PERFORM set_config('nvmed.last_portal_channel', channel_name, true);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION nv_master_private.notify_portal_change() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS nv_portal_change ON public.shifts;
CREATE TRIGGER nv_portal_change AFTER INSERT OR UPDATE OR DELETE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION nv_master_private.notify_portal_change();
DROP TRIGGER IF EXISTS nv_portal_change ON public.shift_opportunities;
CREATE TRIGGER nv_portal_change AFTER INSERT OR UPDATE OR DELETE ON public.shift_opportunities
  FOR EACH ROW EXECUTE FUNCTION nv_master_private.notify_portal_change();
DROP TRIGGER IF EXISTS nv_portal_change ON public.shift_applications;
CREATE TRIGGER nv_portal_change AFTER INSERT OR UPDATE OR DELETE ON public.shift_applications
  FOR EACH ROW EXECUTE FUNCTION nv_master_private.notify_portal_change();
DROP TRIGGER IF EXISTS nv_portal_change ON public.master_coverage_publication;
CREATE TRIGGER nv_portal_change AFTER INSERT OR UPDATE OR DELETE ON public.master_coverage_publication
  FOR EACH ROW EXECUTE FUNCTION nv_master_private.notify_portal_change();
COMMIT;
