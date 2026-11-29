DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schools_hubs_app') THEN
    EXECUTE 'CREATE ROLE schools_hubs_app WITH LOGIN PASSWORD ''local-dev-only'' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT';
  ELSE
    EXECUTE 'ALTER ROLE schools_hubs_app WITH LOGIN PASSWORD ''local-dev-only'' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT';
  END IF;
END
$$;

ALTER DATABASE schools_hubs OWNER TO schools_hubs_app;
GRANT CONNECT ON DATABASE schools_hubs TO schools_hubs_app;
GRANT USAGE, CREATE ON SCHEMA public TO schools_hubs_app;

DO $$
DECLARE
  object_name TEXT;
BEGIN
  FOR object_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO schools_hubs_app', object_name);
  END LOOP;

  FOR object_name IN
    SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO schools_hubs_app', object_name);
  END LOOP;

  FOR object_name IN
    SELECT type.typname
    FROM pg_type AS type
    JOIN pg_namespace AS namespace ON namespace.oid = type.typnamespace
    WHERE namespace.nspname = 'public' AND type.typtype = 'e'
  LOOP
    EXECUTE format('ALTER TYPE public.%I OWNER TO schools_hubs_app', object_name);
  END LOOP;
END
$$;
