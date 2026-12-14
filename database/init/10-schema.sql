CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION qamar_app;
ALTER SCHEMA pgboss OWNER TO qamar_app;

CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('SUBMITTER', 'SHARIAH', 'COMPLIANCE')),
    region text NOT NULL CHECK (region IN ('UAE', 'UK'))
);

CREATE TABLE IF NOT EXISTS submissions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    region text NOT NULL CHECK (region IN ('UAE', 'UK')),
    created_by_user_id uuid NOT NULL REFERENCES users(id),
    title text NOT NULL,
    channel text NOT NULL CHECK (channel IN ('INSTAGRAM_CAPTION', 'EMAIL', 'BLOG_EXCERPT', 'LANDING_PAGE')),
    content text NOT NULL,
    status text NOT NULL CHECK (status IN ('PENDING', 'SCREENING', 'SCREEN_COMPLETE', 'IN_REVIEW', 'ESCALATED', 'CHANGES_REQUESTED', 'FAILED', 'PASSED', 'REJECTED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS screen_results (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    result text CHECK (result IN ('COMPLETED', 'FAILED')),
    metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS findings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    screen_result_id uuid NOT NULL REFERENCES screen_results(id) ON DELETE CASCADE,
    rule_id text NOT NULL,
    evidence text NOT NULL,
    severity text NOT NULL CHECK (severity IN ('ABSOLUTE', 'ESCALATE', 'FIX')),
    assigned_team text NOT NULL CHECK (assigned_team IN ('SHARIAH', 'COMPLIANCE')),
    rule_snapshot jsonb NOT NULL CHECK (jsonb_typeof(rule_snapshot) = 'object'),
    completed_at timestamptz,
    completed_by_user_id uuid REFERENCES users(id),
    CHECK ((completed_at IS NULL) = (completed_by_user_id IS NULL))
);

CREATE TABLE IF NOT EXISTS status_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    from_status text CHECK (from_status IS NULL OR from_status IN ('PENDING', 'SCREENING', 'SCREEN_COMPLETE', 'IN_REVIEW', 'ESCALATED', 'CHANGES_REQUESTED', 'FAILED', 'PASSED', 'REJECTED')),
    to_status text NOT NULL CHECK (to_status IN ('PENDING', 'SCREENING', 'SCREEN_COMPLETE', 'IN_REVIEW', 'ESCALATED', 'CHANGES_REQUESTED', 'FAILED', 'PASSED', 'REJECTED')),
    changed_by_user_id uuid REFERENCES users(id),
    event text NOT NULL DEFAULT 'Status changed',
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE status_events ADD COLUMN IF NOT EXISTS event text NOT NULL DEFAULT 'Status changed';

CREATE INDEX IF NOT EXISTS screen_results_submission_created_idx ON screen_results (submission_id, created_at DESC);
CREATE INDEX IF NOT EXISTS findings_screen_result_idx ON findings (screen_result_id);
CREATE INDEX IF NOT EXISTS status_events_submission_created_idx ON status_events (submission_id, created_at);

CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_user_role() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.user_role', true), '')
$$;

CREATE OR REPLACE FUNCTION app_region() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.region', true), '')
$$;

CREATE OR REPLACE FUNCTION app_submission_id() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.submission_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_is_automation() RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT coalesce(current_setting('app.actor', true) = 'AUTOMATION', false)
$$;

CREATE OR REPLACE FUNCTION app_auth_username() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.auth_username', true), '')
$$;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE submissions FORCE ROW LEVEL SECURITY;
ALTER TABLE screen_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE screen_results FORCE ROW LEVEL SECURITY;
ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE findings FORCE ROW LEVEL SECURITY;
ALTER TABLE status_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE status_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select_self ON users;
CREATE POLICY users_select_self ON users FOR SELECT USING (id = app_user_id());
DROP POLICY IF EXISTS users_select_auth_lookup ON users;
CREATE POLICY users_select_auth_lookup ON users FOR SELECT USING (
    username = app_auth_username()
);
DROP POLICY IF EXISTS users_select_visible_actors ON users;
CREATE POLICY users_select_visible_actors ON users FOR SELECT USING (
    EXISTS (
        SELECT 1
        FROM status_events e
        JOIN submissions s ON s.id = e.submission_id
        WHERE e.changed_by_user_id = users.id
          AND (
              (s.created_by_user_id = app_user_id() AND app_user_role() = 'SUBMITTER')
              OR (s.region = app_region() AND app_user_role() IN ('SHARIAH', 'COMPLIANCE'))
          )
    )
);

DROP POLICY IF EXISTS submissions_select_scoped ON submissions;
CREATE POLICY submissions_select_scoped ON submissions FOR SELECT USING (
    (created_by_user_id = app_user_id() AND app_user_role() = 'SUBMITTER')
    OR (region = app_region() AND app_user_role() IN ('SHARIAH', 'COMPLIANCE'))
    OR (app_is_automation() AND id = app_submission_id())
);
DROP POLICY IF EXISTS submissions_insert_submitter ON submissions;
CREATE POLICY submissions_insert_submitter ON submissions FOR INSERT WITH CHECK (
    created_by_user_id = app_user_id()
    AND region = app_region()
    AND app_user_role() = 'SUBMITTER'
);
DROP POLICY IF EXISTS submissions_update_scoped ON submissions;
CREATE POLICY submissions_update_scoped ON submissions FOR UPDATE USING (
    (created_by_user_id = app_user_id() AND app_user_role() = 'SUBMITTER')
    OR (region = app_region() AND app_user_role() IN ('SHARIAH', 'COMPLIANCE'))
    OR (app_is_automation() AND id = app_submission_id())
) WITH CHECK (
    (created_by_user_id = app_user_id() AND app_user_role() = 'SUBMITTER')
    OR (region = app_region() AND app_user_role() IN ('SHARIAH', 'COMPLIANCE'))
    OR (app_is_automation() AND id = app_submission_id())
);

DROP POLICY IF EXISTS screen_results_select_scoped ON screen_results;
CREATE POLICY screen_results_select_scoped ON screen_results FOR SELECT USING (
    EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id)
    OR (app_is_automation() AND submission_id = app_submission_id())
);
DROP POLICY IF EXISTS screen_results_insert_automation ON screen_results;
CREATE POLICY screen_results_insert_automation ON screen_results FOR INSERT WITH CHECK (
    app_is_automation() AND submission_id = app_submission_id()
);
DROP POLICY IF EXISTS screen_results_update_reviewer ON screen_results;
CREATE POLICY screen_results_update_reviewer ON screen_results FOR UPDATE USING (
    app_user_role() IN ('SHARIAH', 'COMPLIANCE')
    AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id)
) WITH CHECK (
    app_user_role() IN ('SHARIAH', 'COMPLIANCE')
    AND EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id)
);

DROP POLICY IF EXISTS findings_select_scoped ON findings;
CREATE POLICY findings_select_scoped ON findings FOR SELECT USING (
    (
        app_is_automation()
        AND EXISTS (
            SELECT 1 FROM screen_results sr
            WHERE sr.id = screen_result_id AND sr.submission_id = app_submission_id()
        )
    )
    OR EXISTS (
        SELECT 1 FROM screen_results sr
        JOIN submissions s ON s.id = sr.submission_id
        WHERE sr.id = screen_result_id
          AND s.region = app_region()
          AND (
              (s.created_by_user_id = app_user_id() AND app_user_role() = 'SUBMITTER')
              OR app_user_role() IN ('SHARIAH', 'COMPLIANCE')
          )
    )
);
DROP POLICY IF EXISTS findings_insert_automation ON findings;
CREATE POLICY findings_insert_automation ON findings FOR INSERT WITH CHECK (
    app_is_automation()
    AND EXISTS (
        SELECT 1 FROM screen_results sr
        WHERE sr.id = screen_result_id AND sr.submission_id = app_submission_id()
    )
);
DROP POLICY IF EXISTS findings_update_assigned_reviewer ON findings;
CREATE POLICY findings_update_assigned_reviewer ON findings FOR UPDATE USING (
    EXISTS (
        SELECT 1 FROM screen_results sr
        JOIN submissions s ON s.id = sr.submission_id
        WHERE sr.id = screen_result_id
          AND s.region = app_region()
          AND assigned_team = app_user_role()
          AND app_user_role() IN ('SHARIAH', 'COMPLIANCE')
    )
) WITH CHECK (
    EXISTS (
        SELECT 1 FROM screen_results sr
        JOIN submissions s ON s.id = sr.submission_id
        WHERE sr.id = screen_result_id
          AND s.region = app_region()
          AND assigned_team = app_user_role()
          AND app_user_role() IN ('SHARIAH', 'COMPLIANCE')
    )
);

DROP POLICY IF EXISTS status_events_select_scoped ON status_events;
CREATE POLICY status_events_select_scoped ON status_events FOR SELECT USING (
    EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id)
);
DROP POLICY IF EXISTS status_events_insert_scoped ON status_events;
CREATE POLICY status_events_insert_scoped ON status_events FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM submissions s WHERE s.id = submission_id)
    AND (changed_by_user_id = app_user_id() OR (changed_by_user_id IS NULL AND app_is_automation()))
);

GRANT USAGE ON SCHEMA public TO qamar_app;
GRANT SELECT ON users TO qamar_app;
GRANT SELECT, INSERT, UPDATE ON submissions TO qamar_app;
GRANT SELECT, INSERT ON screen_results TO qamar_app;
GRANT UPDATE (updated_at) ON screen_results TO qamar_app;
GRANT SELECT, INSERT ON findings TO qamar_app;
GRANT UPDATE (completed_at, completed_by_user_id) ON findings TO qamar_app;
GRANT SELECT, INSERT ON status_events TO qamar_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO qamar_app;
GRANT ALL ON SCHEMA pgboss TO qamar_app;
