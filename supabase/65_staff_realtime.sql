-- Keep staff and doctor subscriptions separate. Only the authorized read models return data.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION nv_master_private.staff_channel_allowed()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.organizations o
    WHERE o.id = substr(realtime.topic(), length('nv-staff:') + 1)
      AND realtime.topic() = 'nv-staff:' || o.id AND o.status = 'active'
      AND public.nv_org_access(o.id)
      AND (public.nv_can_action(o.id, 'dashboard', 'view') OR public.nv_can_action(o.id, 'escala', 'view'))
  );
$$;
REVOKE ALL ON FUNCTION nv_master_private.staff_channel_allowed() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION nv_master_private.staff_channel_allowed() TO authenticated;

DROP POLICY IF EXISTS nv_staff_receive ON realtime.messages;
CREATE POLICY nv_staff_receive ON realtime.messages FOR SELECT TO authenticated
  USING (extension = 'broadcast' AND topic = (SELECT realtime.topic())
    AND (SELECT nv_master_private.staff_channel_allowed()));

CREATE OR REPLACE FUNCTION nv_master_private.notify_staff_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org text;
  area text := TG_ARGV[0];
  marker text := 'nvmed.staff_' || area;
BEGIN
  CASE
    WHEN TG_TABLE_NAME = 'shift_applications' THEN
      SELECT s.organization_id INTO org FROM public.shift_opportunities op
      JOIN public.shifts s ON s.id = op.shift_id
      WHERE op.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.opportunity_id ELSE NEW.opportunity_id END;
    WHEN TG_TABLE_NAME IN ('shift_opportunities','master_coverage_publication','shift_attendance','attendance_exceptions') THEN
      SELECT s.organization_id INTO org FROM public.shifts s
      WHERE s.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.shift_id ELSE NEW.shift_id END;
    ELSE
      org := CASE WHEN TG_OP = 'DELETE' THEN OLD.organization_id ELSE NEW.organization_id END;
  END CASE;
  IF org IS NOT NULL AND current_setting(marker, true) IS DISTINCT FROM org THEN
    PERFORM realtime.send('{}'::jsonb, area, 'nv-staff:' || org, true);
    PERFORM set_config(marker, org, true);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION nv_master_private.notify_staff_change() FROM PUBLIC, anon, authenticated, service_role;

-- An application alone does not require downloading the schedule or the directory again.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('shifts','schedule'), ('master_coverage_publication','schedule'),
    ('master_schedule_rules','schedule'), ('doctor_absences','schedule'),
    ('shift_applications','queue'), ('shift_opportunities','queue'),
    ('shift_attendance','attendance'), ('attendance_exceptions','attendance'),
    ('doctors','directory'), ('units','directory'), ('sectors','directory'),
    ('doctor_enrollments','directory'), ('medical_documents','documents')
  ) AS changes(relation_name, area) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS nv_staff_change ON public.%I', item.relation_name);
    EXECUTE format('CREATE TRIGGER nv_staff_change AFTER INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION nv_master_private.notify_staff_change(%L)', item.relation_name, item.area);
  END LOOP;
END $$;
COMMIT;
