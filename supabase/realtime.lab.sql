-- Supabase Realtime interfaces, local PostgreSQL only.
CREATE SCHEMA realtime;
CREATE TABLE realtime.messages(extension text,topic text);
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
