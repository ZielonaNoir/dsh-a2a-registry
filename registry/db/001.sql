\set ON_ERROR_STOP on
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS relay;
SET LOCAL search_path = relay, pg_catalog;
CREATE TABLE IF NOT EXISTS people (
 id uuid PRIMARY KEY, display_name text NOT NULL, workhash text NOT NULL,
 blocked boolean NOT NULL DEFAULT false
);
ALTER TABLE people ADD COLUMN IF NOT EXISTS can_share boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS orgs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, owner uuid NOT NULL REFERENCES people,
 created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS members (
 org uuid NOT NULL REFERENCES orgs, uid uuid NOT NULL REFERENCES people, role text NOT NULL CHECK (role IN ('owner','admin','member','guest')),
 PRIMARY KEY(org,uid)
);
CREATE TABLE IF NOT EXISTS teams (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org uuid NOT NULL REFERENCES orgs,
 name text NOT NULL, UNIQUE(org,id), UNIQUE(org,name)
);
CREATE TABLE IF NOT EXISTS seats (
 org uuid NOT NULL, team uuid NOT NULL, uid uuid NOT NULL,
 FOREIGN KEY(org,team) REFERENCES teams(org,id) ON DELETE CASCADE,
 FOREIGN KEY(org,uid) REFERENCES members(org,uid) ON DELETE CASCADE, PRIMARY KEY(team,uid)
);
CREATE TABLE IF NOT EXISTS invites (
 digest text PRIMARY KEY, org uuid NOT NULL REFERENCES orgs, issuer uuid NOT NULL REFERENCES people, role text NOT NULL,
 expires timestamptz NOT NULL, recipient uuid
);
CREATE TABLE IF NOT EXISTS pending (
 digest text PRIMARY KEY, device uuid NOT NULL, instance uuid NOT NULL UNIQUE, pub text NOT NULL,
 expected uuid, card jsonb NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES people, pub text UNIQUE NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), revoked timestamptz
);
CREATE TABLE IF NOT EXISTS instances (
 id uuid PRIMARY KEY, device uuid NOT NULL REFERENCES devices, card jsonb NOT NULL,
 allow_requests boolean NOT NULL DEFAULT true, revoked timestamptz, last_seen timestamptz,
 online boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS streams (
 id uuid PRIMARY KEY, org uuid NOT NULL REFERENCES orgs, owner uuid NOT NULL REFERENCES people,
 instance uuid NOT NULL REFERENCES instances, reference uuid NOT NULL, title bytea,
 phase text NOT NULL DEFAULT 'syncing' CHECK(phase IN ('syncing','active','paused','revoked','expired')),
 expires timestamptz NOT NULL, attachments boolean NOT NULL DEFAULT false, answer boolean NOT NULL DEFAULT false,
 cursor int NOT NULL DEFAULT 0, head text NOT NULL DEFAULT '', pending_cursor int NOT NULL DEFAULT 0,
 pending_head text NOT NULL DEFAULT '', ticket text, ticket_until timestamptz,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now(),
 purge_at timestamptz, purged timestamptz,
 UNIQUE(instance,reference)
);
ALTER TABLE streams ADD COLUMN IF NOT EXISTS stored_bytes int NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS rights (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), stream uuid REFERENCES streams NOT NULL,
 kind text NOT NULL CHECK(kind IN ('member','team','organization')), subject uuid NOT NULL,
 caps text[] NOT NULL CHECK(caps <@ ARRAY['conversation.read','branch.create','attachment.download','action.request'] AND 'conversation.read'=ANY(caps)),
 first_seq int NOT NULL DEFAULT 1 CHECK(first_seq>=1),
 expires timestamptz NOT NULL, revoked timestamptz, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rights_stream ON rights(stream,subject) WHERE revoked IS NULL;
CREATE TABLE IF NOT EXISTS events (
 stream uuid NOT NULL REFERENCES streams, seq int NOT NULL CHECK(seq>0),
 event_key uuid NOT NULL, digest text NOT NULL, chain text NOT NULL, payload bytea NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(stream,seq), UNIQUE(stream,event_key)
);
CREATE TABLE IF NOT EXISTS documents (
 stream uuid NOT NULL, seq int NOT NULL, payload bytea NOT NULL,
 PRIMARY KEY(stream,seq), FOREIGN KEY(stream,seq) REFERENCES events(stream,seq) ON DELETE CASCADE
);
UPDATE streams s SET stored_bytes=coalesce((SELECT sum(octet_length(e.payload)+coalesce(octet_length(d.payload),0)) FROM events e LEFT JOIN documents d USING(stream,seq) WHERE e.stream=s.id),0)
 WHERE s.pending_cursor>0 AND s.stored_bytes=0 AND purged IS NULL;
CREATE TABLE IF NOT EXISTS applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org uuid NOT NULL REFERENCES orgs,
 issuer uuid NOT NULL REFERENCES people, owner uuid NOT NULL REFERENCES people,
 dsh uuid NOT NULL REFERENCES instances, target uuid NOT NULL REFERENCES instances, stream uuid REFERENCES streams,
 caps text[] NOT NULL, purpose bytea, expires timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending',
 created timestamptz NOT NULL DEFAULT now(), grant_id uuid REFERENCES rights
);
ALTER TABLE applications ADD COLUMN IF NOT EXISTS hint uuid;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS action_only boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS branches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), stream uuid NOT NULL REFERENCES streams, requester uuid NOT NULL REFERENCES people,
 mode text NOT NULL CHECK(mode IN ('own','source')), target uuid NOT NULL REFERENCES instances, through int NOT NULL, first_seq int NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), frozen timestamptz
);
ALTER TABLE branches ADD COLUMN IF NOT EXISTS org uuid REFERENCES orgs;
UPDATE branches b SET org=s.org FROM streams s WHERE s.id=b.stream AND b.org IS NULL;
ALTER TABLE branches ALTER COLUMN org SET NOT NULL;
CREATE INDEX IF NOT EXISTS branch_stream ON branches(stream);
CREATE TABLE IF NOT EXISTS turns (
 branch uuid NOT NULL REFERENCES branches, seq int NOT NULL, event_key uuid NOT NULL, kind text NOT NULL,
 payload bytea NOT NULL, digest text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(branch,seq), UNIQUE(branch,event_key)
);
CREATE TABLE IF NOT EXISTS jobs (
 id uuid PRIMARY KEY, branch uuid NOT NULL REFERENCES branches, target uuid NOT NULL REFERENCES instances,
 requester uuid NOT NULL REFERENCES people, state text NOT NULL DEFAULT 'queued', error text,
 created timestamptz NOT NULL DEFAULT now(), updated timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS job_active ON jobs(branch) WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS queue_lookup ON jobs(target,created) WHERE state='queued';
CREATE TABLE IF NOT EXISTS audit (
 n bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor uuid, action text NOT NULL, object uuid,
 org uuid, owner uuid, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_owner ON audit(owner,at DESC);
CREATE INDEX IF NOT EXISTS streams_org ON streams(org);
CREATE OR REPLACE FUNCTION actor() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('relay.uid',true),'')::uuid
$$;
-- Only return the first allowed sequence. Never return another user's grant or plaintext.
CREATE OR REPLACE FUNCTION scope_for(sid uuid, who uuid, cap text) RETURNS int
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT CASE WHEN s.owner=who THEN 1 ELSE (
   SELECT min(r.first_seq) FROM rights r WHERE r.stream=s.id AND r.revoked IS NULL AND r.expires>statement_timestamp()
   AND cap=ANY(r.caps) AND (r.kind='member' AND r.subject=who OR r.kind='organization' AND r.subject=s.org OR
       r.kind='team' AND EXISTS(SELECT 1 FROM seats st WHERE st.org=s.org AND st.uid=who AND st.team=r.subject))
   ) END
 FROM streams s JOIN members m ON m.org=s.org AND m.uid=who
 JOIN people p ON p.id=m.uid AND NOT p.blocked JOIN people o ON o.id=s.owner AND NOT o.blocked AND o.can_share
 JOIN instances i ON i.id=s.instance AND i.revoked IS NULL JOIN devices d ON d.id=i.device AND d.owner=s.owner AND d.revoked IS NULL
 WHERE s.id=sid AND s.phase='active' AND s.expires>statement_timestamp()
 AND EXISTS (SELECT 1 FROM members mo WHERE mo.org=s.org AND mo.uid=s.owner AND mo.role<>'guest')
 AND EXISTS (SELECT 1 FROM rights r WHERE r.stream=s.id AND r.revoked IS NULL AND r.expires>statement_timestamp())
$$;
CREATE OR REPLACE FUNCTION own_stream(sid uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT EXISTS(SELECT 1 FROM streams WHERE id=sid AND owner=actor())
$$;
CREATE OR REPLACE FUNCTION scope(sid uuid,cap text) RETURNS int
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT scope_for(sid,actor(),cap)
$$;
CREATE OR REPLACE FUNCTION can_read_event(sid uuid,n int) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT EXISTS(SELECT 1 FROM streams WHERE id=sid AND n BETWEEN scope(sid,'conversation.read') AND cursor)
$$;
CREATE OR REPLACE FUNCTION branch_ok(bid uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT EXISTS(SELECT 1 FROM branches b WHERE b.id=bid AND b.requester=actor() AND b.frozen IS NULL
  AND b.first_seq>=scope(b.stream,'branch.create') AND EXISTS (
   SELECT 1 FROM instances i JOIN devices d ON d.id=i.device WHERE i.id=b.target AND i.revoked IS NULL AND d.revoked IS NULL))
$$;
ALTER TABLE streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE rights ENABLE ROW LEVEL SECURITY;
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS download_allowed ON documents;
CREATE POLICY download_allowed ON documents FOR SELECT USING (can_read_event(stream,seq) AND seq>=scope(stream,'attachment.download'));
DROP POLICY IF EXISTS document_owner ON documents;
CREATE POLICY document_owner ON documents FOR INSERT WITH CHECK (own_stream(stream) AND EXISTS (
 SELECT 1 FROM streams WHERE id=stream AND phase IN ('active','syncing') AND attachments AND expires>now() AND ticket_until>now()));
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stream_owner ON streams;
CREATE POLICY stream_owner ON streams USING (owner=actor()) WITH CHECK (owner=actor());
DROP POLICY IF EXISTS stream_read ON streams;
CREATE POLICY stream_read ON streams FOR SELECT USING (scope(id,'conversation.read') IS NOT NULL);
DROP POLICY IF EXISTS grants_owner ON rights;
CREATE POLICY grants_owner ON rights USING (own_stream(stream)) WITH CHECK (own_stream(stream));
DROP POLICY IF EXISTS read_event ON events;
CREATE POLICY read_event ON events FOR SELECT USING (can_read_event(stream,seq));
DROP POLICY IF EXISTS append_event ON events;
CREATE POLICY append_event ON events FOR INSERT WITH CHECK (own_stream(stream) AND EXISTS (
 SELECT 1 FROM streams WHERE id=stream AND phase IN ('active','syncing') AND expires>now() AND ticket_until>now()));
DROP POLICY IF EXISTS branch_access ON branches;
CREATE POLICY branch_access ON branches USING (requester=actor() AND (frozen IS NOT NULL OR first_seq>=scope(stream,'branch.create')))
 WITH CHECK (requester=actor() AND first_seq>=scope(stream,'branch.create') AND through<=(SELECT cursor FROM streams WHERE id=stream));
DROP POLICY IF EXISTS branch_messages ON turns;
CREATE POLICY branch_messages ON turns USING (branch_ok(branch)) WITH CHECK (branch_ok(branch));
DROP POLICY IF EXISTS request_actors ON applications;
CREATE POLICY request_actors ON applications USING (actor() IN (owner,issuer)) WITH CHECK (actor() IN (owner,issuer));
DROP POLICY IF EXISTS audit_parties ON audit;
CREATE POLICY audit_parties ON audit FOR SELECT USING (actor=relay.actor() OR owner=relay.actor() OR EXISTS (
 SELECT 1 FROM members m WHERE m.org=audit.org AND m.uid=relay.actor() AND m.role IN ('owner','admin')));
DROP POLICY IF EXISTS audit_actor ON audit;
CREATE POLICY audit_actor ON audit FOR INSERT WITH CHECK (actor=relay.actor());
-- Lifecycle cleanup is the only privileged mutation of the append-only log.
-- The application cannot choose which rows are deleted or shorten retention.
CREATE OR REPLACE FUNCTION housekeeping() RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
BEGIN
 DELETE FROM pending WHERE expires<=now();
 WITH gone AS (UPDATE rights r SET revoked=now() FROM streams s WHERE s.id=r.stream AND r.revoked IS NULL AND (
 (r.kind='member' AND NOT EXISTS (SELECT 1 FROM members m WHERE m.org=s.org AND m.uid=r.subject)) OR
 (r.kind='team' AND NOT EXISTS (SELECT 1 FROM teams tm WHERE tm.org=s.org AND tm.id=r.subject))) RETURNING r.id,s.owner,s.org)
 INSERT INTO audit(action,object,owner,org) SELECT 'grant.revoked',id,owner,org FROM gone;
 DELETE FROM invites WHERE expires<=now();
 WITH gone AS (UPDATE applications SET status='expired',purpose=NULL WHERE status='pending' AND expires<=now() RETURNING *)
 INSERT INTO audit(action,object,owner,org,actor) SELECT 'request.expired',id,owner,org,issuer FROM gone;
 UPDATE applications SET purpose=NULL WHERE expires<=now() AND purpose IS NOT NULL;
 -- Loss of the requester, source or an action capability also invalidates outstanding approvals.
 WITH gone AS (UPDATE applications a SET status='revoked',purpose=NULL WHERE status='pending' AND (
  NOT EXISTS (SELECT 1 FROM members m JOIN instances i ON i.id=a.dsh JOIN devices d ON d.id=i.device
      WHERE m.org=a.org AND m.uid=a.issuer AND d.owner=a.issuer AND d.revoked IS NULL AND i.revoked IS NULL)
  OR NOT EXISTS (SELECT 1 FROM members m JOIN instances i ON i.id=a.target JOIN devices d ON d.id=i.device
      WHERE m.org=a.org AND m.uid=a.owner AND d.owner=a.owner AND d.revoked IS NULL AND i.revoked IS NULL)
  OR (a.action_only AND scope_for(a.hint,a.issuer,'action.request') IS NULL))
  RETURNING *)
 INSERT INTO audit(action,object,owner,org,actor) SELECT 'request.revoked',id,owner,org,issuer FROM gone;
 WITH gone AS (UPDATE rights SET revoked=now() WHERE revoked IS NULL AND expires<=now() RETURNING *)
 INSERT INTO audit(action,object,owner,org) SELECT 'grant.expired',r.id,s.owner,s.org FROM gone r JOIN streams s ON s.id=r.stream;
 WITH gone AS (UPDATE streams s SET phase='expired',ticket=NULL,ticket_until=NULL,purge_at=now()+interval '24 hours'
  WHERE phase IN ('active','syncing','paused') AND (expires<=now() OR NOT EXISTS (
    SELECT 1 FROM rights r WHERE r.stream=s.id AND r.revoked IS NULL AND r.expires>now())
    OR NOT EXISTS (SELECT 1 FROM instances i JOIN devices d ON d.id=i.device WHERE i.id=s.instance AND i.revoked IS NULL AND d.revoked IS NULL)
    OR NOT EXISTS (SELECT 1 FROM members m WHERE m.uid=s.owner AND m.org=s.org AND m.role<>'guest'))
  RETURNING *)
 INSERT INTO audit(action,object,owner,org) SELECT 'disclosure.expired',id,owner,org FROM gone;
 WITH gone AS (UPDATE rights r SET revoked=now() FROM streams s
  WHERE r.stream=s.id AND s.phase IN ('expired','revoked') AND r.revoked IS NULL RETURNING r.id,s.owner,s.org)
 INSERT INTO audit(action,object,owner,org) SELECT 'grant.revoked',id,owner,org FROM gone;
 WITH gone AS (UPDATE applications a SET status=CASE WHEN r.expires<=now() THEN 'expired' ELSE 'revoked' END,purpose=NULL
   FROM rights r WHERE a.grant_id=r.id AND r.revoked IS NOT NULL AND a.status='approved' RETURNING a.*)
 INSERT INTO audit(action,object,owner,org,actor) SELECT 'request.'||status,id,owner,org,issuer FROM gone;
 UPDATE branches b SET frozen=now() WHERE b.frozen IS NULL AND (
  NOT COALESCE(scope_for(b.stream,b.requester,'branch.create')<=b.first_seq,false)
  OR NOT EXISTS (SELECT 1 FROM instances i JOIN devices d ON d.id=i.device WHERE i.id=b.target AND i.revoked IS NULL AND d.revoked IS NULL));
 UPDATE jobs j SET state='cancelled',updated=now() FROM branches b WHERE j.branch=b.id AND b.frozen IS NOT NULL AND j.state IN ('queued','running');
 -- Never blindly replay an in-flight paid model call after a restart.
 UPDATE jobs SET state='failed',error='timeout',updated=now() WHERE state='running' AND updated<now()-interval '3 minutes';
 DELETE FROM turns t USING branches b,streams s WHERE t.branch=b.id AND b.stream=s.id AND s.purge_at<=now() AND s.purged IS NULL;
 DELETE FROM events e USING streams s WHERE e.stream=s.id AND s.purge_at<=now() AND s.purged IS NULL;
 UPDATE applications a SET purpose=NULL FROM streams s WHERE a.stream=s.id AND s.purge_at<=now();
 WITH gone AS (UPDATE streams SET title=NULL,purged=now() WHERE purge_at<=now() AND purged IS NULL RETURNING *)
 INSERT INTO audit(action,object,owner,org) SELECT 'disclosure.purged',id,owner,org FROM gone;
END $$;
CREATE OR REPLACE FUNCTION action_allowed(sid uuid,uid uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT own_stream(sid) AND scope_for(sid,uid,'action.request') IS NOT NULL
$$;
CREATE OR REPLACE FUNCTION event_matches(s uuid,n int,k uuid,h text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,relay AS $$
 SELECT own_stream(s) AND EXISTS(SELECT 1 FROM events WHERE stream=s AND seq=n AND event_key=k AND digest=h)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA relay FROM PUBLIC;
REVOKE ALL ON SCHEMA relay FROM PUBLIC;
GRANT USAGE ON SCHEMA relay TO dshreg;
GRANT SELECT, INSERT, UPDATE, DELETE ON people, orgs, members, teams, seats, pending, invites, devices, instances, applications, jobs TO dshreg;
GRANT SELECT, INSERT, UPDATE ON streams,rights,branches TO dshreg;
GRANT SELECT, INSERT ON events,documents,turns,audit TO dshreg;
GRANT EXECUTE ON FUNCTION action_allowed(uuid,uuid),event_matches(uuid,int,uuid,text),actor(),scope(uuid,text),own_stream(uuid),can_read_event(uuid,int),branch_ok(uuid),housekeeping() TO dshreg;
COMMIT;
