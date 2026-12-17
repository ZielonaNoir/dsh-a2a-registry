\set ON_ERROR_STOP on
-- Disposable fixture DB only. Run after the integration suite with its test administrator.
BEGIN;
SET LOCAL search_path = pg_catalog, relay;
DO $$
DECLARE chosen uuid[];
BEGIN
  IF current_database()<>'registry_test' THEN RAISE EXCEPTION 'requires registry_test'; END IF;
  SELECT array_agg(id) INTO chosen FROM streams WHERE purge_at > now() AND purged IS NULL;
  IF NOT EXISTS (SELECT 1 FROM documents WHERE stream=ANY(chosen)) OR
     NOT EXISTS (SELECT 1 FROM turns t JOIN branches b ON t.branch=b.id WHERE b.stream=ANY(chosen)) THEN
    RAISE EXCEPTION 'run the full registry integration suite before testing retention';
  END IF;
  PERFORM housekeeping();
  IF NOT EXISTS (SELECT 1 FROM events WHERE stream=ANY(chosen)) THEN
    RAISE EXCEPTION 'premature deletion';
  END IF;
  UPDATE streams SET purge_at=now()-interval '1 second' WHERE id=ANY(chosen);
  PERFORM housekeeping();
  PERFORM housekeeping();
  IF EXISTS(SELECT 1 FROM events WHERE stream=ANY(chosen))
    OR EXISTS(SELECT 1 FROM documents WHERE stream=ANY(chosen))
    OR EXISTS(SELECT 1 FROM turns t JOIN branches b ON t.branch=b.id WHERE b.stream=ANY(chosen))
    OR EXISTS(SELECT 1 FROM streams WHERE id=ANY(chosen) AND (purged IS NULL OR title IS NOT NULL))
    OR EXISTS(SELECT 1 FROM applications WHERE stream=ANY(chosen) AND purpose IS NOT NULL)
    OR (SELECT count(*) FROM audit WHERE action='disclosure.purged' AND object=ANY(chosen))<>cardinality(chosen) THEN
    RAISE EXCEPTION 'retention or audit invariant failed';
  END IF;
  RAISE NOTICE 'PASS retention, cascading attachment and branch cleanup, single audit event per stream';
END $$;
ROLLBACK;
