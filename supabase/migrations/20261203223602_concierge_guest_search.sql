-- G1 draft for Spirit's approval. Apply to the isolated preview only after approval.
BEGIN;

CREATE TYPE public.concierge_prescription_answer AS ENUM ('yes', 'no', 'not_sure');
CREATE TYPE public.concierge_followup_status AS ENUM (
    'not_needed', 'new', 'calling', 'matched', 'fulfilled',
    'no_stock_found', 'unreachable', 'cancelled'
);

CREATE TABLE public.guest_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 160),
    phone_e164 TEXT NOT NULL UNIQUE CHECK (phone_e164 ~ '^\+234[789][01][0-9]{8}$'),
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    email TEXT CHECK (char_length(email) BETWEEN 3 AND 254),
    area TEXT CHECK (char_length(area) BETWEEN 1 AND 160),
    consent_given_at TIMESTAMPTZ NOT NULL,
    consent_text_version TEXT NOT NULL CHECK (char_length(consent_text_version) BETWEEN 1 AND 64),
    user_id UUID REFERENCES public.users(user_id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'web' CHECK (source ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (user_id IS NULL OR phone_verified)
);

CREATE TABLE public.search_requests (
    -- The trusted server may supply a stable UUID when retrying the same consented submission.
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    query_text TEXT NOT NULL CHECK (char_length(btrim(query_text)) BETWEEN 1 AND 1000),
    normalized_drug TEXT CHECK (char_length(normalized_drug) BETWEEN 1 AND 240),
    result_count INTEGER NOT NULL CHECK (result_count >= 0),
    has_prescription public.concierge_prescription_answer NOT NULL,
    guest_contact_id UUID REFERENCES public.guest_contacts(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.users(user_id) ON DELETE CASCADE,
    location TEXT CHECK (char_length(location) BETWEEN 1 AND 160),
    source TEXT NOT NULL DEFAULT 'web' CHECK (source ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
    consent_given_at TIMESTAMPTZ NOT NULL,
    consent_text_version TEXT NOT NULL CHECK (char_length(consent_text_version) BETWEEN 1 AND 64),
    guest_phone_verified BOOLEAN,
    unverified_full_name TEXT CHECK (char_length(btrim(unverified_full_name)) BETWEEN 1 AND 160),
    unverified_email TEXT CHECK (char_length(unverified_email) BETWEEN 3 AND 254),
    guest_claim_digest TEXT CHECK (guest_claim_digest ~ '^[0-9a-f]{64}$'),
    concierge_status public.concierge_followup_status NOT NULL DEFAULT 'not_needed',
    sla_due_at TIMESTAMPTZ,
    queue_version INTEGER NOT NULL DEFAULT 0 CHECK (queue_version >= 0),
    assigned_admin_id UUID REFERENCES public.users(user_id) ON DELETE SET NULL,
    matched_pharmacy_name TEXT CHECK (char_length(matched_pharmacy_name) BETWEEN 1 AND 255),
    matched_pharmacy_phone TEXT CHECK (matched_pharmacy_phone ~ '^\+234[0-9]{7,10}$'),
    matched_pharmacy_id UUID REFERENCES public.pharmacies(id) ON DELETE SET NULL,
    price_quoted NUMERIC(12,2) CHECK (price_quoted >= 0),
    outcome_notes TEXT CHECK (char_length(outcome_notes) <= 4000),
    first_contacted_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (num_nonnulls(guest_contact_id, user_id) = 1),
    CHECK ((guest_contact_id IS NULL) = (guest_phone_verified IS NULL)),
    CHECK (
        (guest_phone_verified IS FALSE AND unverified_full_name IS NOT NULL AND guest_claim_digest IS NOT NULL)
        OR (guest_phone_verified IS DISTINCT FROM FALSE AND unverified_full_name IS NULL
            AND unverified_email IS NULL AND guest_claim_digest IS NULL)
    ),
    CHECK ((concierge_status = 'not_needed') = (sla_due_at IS NULL))
);

CREATE TABLE public.offline_stock_checks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pharmacy_name TEXT NOT NULL CHECK (char_length(btrim(pharmacy_name)) BETWEEN 1 AND 255),
    pharmacy_phone TEXT NOT NULL CHECK (pharmacy_phone ~ '^\+234[0-9]{7,10}$'),
    area TEXT NOT NULL CHECK (char_length(btrim(area)) BETWEEN 1 AND 160),
    drug TEXT NOT NULL CHECK (char_length(btrim(drug)) BETWEEN 1 AND 240),
    has_stock BOOLEAN NOT NULL,
    price NUMERIC(12,2) CHECK (price >= 0),
    checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    checked_by UUID REFERENCES public.users(user_id) ON DELETE SET NULL,
    search_request_id UUID REFERENCES public.search_requests(id) ON DELETE SET NULL
);

CREATE TABLE public.concierge_service_hours (
    iso_weekday SMALLINT PRIMARY KEY CHECK (iso_weekday BETWEEN 1 AND 7),
    is_open BOOLEAN NOT NULL,
    opens_at TIME NOT NULL CHECK (opens_at < TIME '24:00'),
    closes_at TIME NOT NULL,
    next_day_callback_by TIME NOT NULL DEFAULT TIME '10:00',
    CHECK (opens_at < closes_at),
    CHECK (next_day_callback_by >= opens_at AND next_day_callback_by < closes_at)
);

INSERT INTO public.concierge_service_hours (iso_weekday, is_open, opens_at, closes_at)
SELECT day, day <> 7, TIME '08:00', TIME '18:00'
FROM generate_series(1, 7) day;

-- The outbox carries opaque record references only. In-app dispatch resolves a
-- currently authorized ops destination and sanitizes the rendered alert.
CREATE TABLE public.concierge_alert_jobs (
    search_request_id UUID NOT NULL REFERENCES public.search_requests(id) ON DELETE CASCADE,
    queue_version INTEGER NOT NULL CHECK (queue_version > 0),
    kind TEXT NOT NULL CHECK (kind IN ('initial', 'sla_reminder')),
    due_at TIMESTAMPTZ NOT NULL,
    offered_at TIMESTAMPTZ,
    PRIMARY KEY (search_request_id, queue_version, kind)
);

-- Per-key, per-window counters shared by all server instances. The trusted
-- route supplies an HMAC rather than a raw IP address or phone number.
CREATE TABLE public.concierge_rate_windows (
    scope TEXT NOT NULL CHECK (scope IN ('search_ip', 'search_phone', 'code_send_ip', 'code_send_phone',
        'code_verify_ip', 'code_verify_phone')),
    subject_digest TEXT NOT NULL CHECK (subject_digest ~ '^[0-9a-f]{64}$'),
    window_starts_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > window_starts_at),
    attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
    PRIMARY KEY (scope, subject_digest, window_starts_at)
);

CREATE TABLE public.concierge_otp_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose TEXT NOT NULL CHECK (purpose IN ('guest_verify', 'patient_sign_in')),
    phone_digest TEXT NOT NULL CHECK (phone_digest ~ '^[0-9a-f]{64}$'),
    browser_digest TEXT NOT NULL CHECK (browser_digest ~ '^[0-9a-f]{64}$'),
    provider_reference TEXT,
    provider_failed_at TIMESTAMPTZ,
    verified_at TIMESTAMPTZ,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
    CHECK (provider_failed_at IS NULL OR verified_at IS NULL)
);

CREATE INDEX guest_contacts_user_idx ON public.guest_contacts (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX search_requests_time_idx ON public.search_requests (created_at DESC, id);
CREATE INDEX search_requests_status_time_idx ON public.search_requests (concierge_status, created_at DESC);
CREATE INDEX search_requests_guest_idx ON public.search_requests (guest_contact_id, created_at DESC);
CREATE INDEX search_requests_user_idx ON public.search_requests (user_id, created_at DESC);
CREATE INDEX search_requests_source_time_idx ON public.search_requests (source, created_at DESC);
CREATE INDEX search_requests_drug_time_idx ON public.search_requests (lower(normalized_drug), created_at DESC);
CREATE INDEX search_requests_zero_time_idx ON public.search_requests (created_at DESC) WHERE result_count = 0;
CREATE INDEX search_requests_queue_idx ON public.search_requests (sla_due_at, id)
    WHERE concierge_status IN ('new', 'calling');
CREATE INDEX offline_stock_checks_drug_time_idx ON public.offline_stock_checks (lower(drug), checked_at DESC);
CREATE INDEX offline_stock_checks_request_idx ON public.offline_stock_checks (search_request_id);
CREATE INDEX concierge_alert_jobs_due_idx ON public.concierge_alert_jobs (due_at)
    WHERE offered_at IS NULL;
CREATE INDEX concierge_rate_windows_expiry_idx ON public.concierge_rate_windows (expires_at);
CREATE INDEX concierge_otp_challenges_expiry_idx ON public.concierge_otp_challenges (expires_at);

ALTER TABLE public.guest_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.search_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_stock_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concierge_service_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concierge_alert_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concierge_rate_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concierge_otp_challenges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.guest_contacts, public.search_requests, public.offline_stock_checks,
    public.concierge_service_hours, public.concierge_alert_jobs, public.concierge_rate_windows,
    public.concierge_otp_challenges FROM PUBLIC, anon, authenticated, service_role;

-- The server owns writes. Patients keep using the existing owner-only history
-- API. Only the trusted guest-flow and admin/worker routes get service access.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.guest_contacts, public.search_requests,
    public.concierge_alert_jobs, public.concierge_rate_windows, public.concierge_otp_challenges TO service_role;
GRANT SELECT, INSERT ON public.offline_stock_checks TO service_role;
GRANT SELECT, UPDATE ON public.concierge_service_hours TO service_role;
GRANT SELECT ON public.guest_contacts, public.offline_stock_checks, public.concierge_service_hours TO authenticated;
-- Browser-accessible admin reads omit the guest continuity digest.
GRANT SELECT (id, query_text, normalized_drug, result_count, has_prescription, guest_contact_id, user_id,
    location, source, consent_given_at, consent_text_version, guest_phone_verified, unverified_full_name,
    unverified_email, concierge_status, sla_due_at, assigned_admin_id, matched_pharmacy_name,
    matched_pharmacy_phone, matched_pharmacy_id, price_quoted, outcome_notes, first_contacted_at, closed_at,
    created_at) ON public.search_requests TO authenticated;

CREATE POLICY concierge_admin_read_contacts ON public.guest_contacts FOR SELECT TO authenticated
    USING ((SELECT public.authenticated_user_is_admin()));
CREATE POLICY concierge_admin_read_searches ON public.search_requests FOR SELECT TO authenticated
    USING ((SELECT public.authenticated_user_is_admin()));
CREATE POLICY concierge_admin_read_stock_checks ON public.offline_stock_checks FOR SELECT TO authenticated
    USING ((SELECT public.authenticated_user_is_admin()));
CREATE POLICY concierge_admin_read_hours ON public.concierge_service_hours FOR SELECT TO authenticated
    USING ((SELECT public.authenticated_user_is_admin()));

CREATE FUNCTION public.concierge_count_attempt(
    p_scope TEXT,
    p_subject_digest TEXT,
    p_window_seconds INTEGER
)
RETURNS TABLE (attempt_count INTEGER, expires_at TIMESTAMPTZ)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
    WITH period AS (
        SELECT make_interval(secs => p_window_seconds) AS duration
        WHERE p_window_seconds BETWEEN 1 AND 86400
    ), current_window AS (
        SELECT date_bin(duration, statement_timestamp(), TIMESTAMPTZ '2000-01-01 00:00:00+00') AS starts_at,
            duration
        FROM period
    )
    INSERT INTO public.concierge_rate_windows AS counter (scope, subject_digest, window_starts_at, expires_at)
    SELECT p_scope, p_subject_digest, starts_at, starts_at + duration FROM current_window
    ON CONFLICT ON CONSTRAINT concierge_rate_windows_pkey
    DO UPDATE SET attempt_count = counter.attempt_count + 1
    RETURNING counter.attempt_count, counter.expires_at;
$$;

REVOKE ALL ON FUNCTION public.concierge_count_attempt(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.concierge_count_attempt(TEXT, TEXT, INTEGER) TO service_role;

CREATE FUNCTION public.concierge_track_queue_entry()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.concierge_status := CASE WHEN NEW.result_count = 0 THEN 'new' ELSE 'not_needed' END;
        NEW.queue_version := CASE WHEN NEW.concierge_status = 'new' THEN 1 ELSE 0 END;
    ELSE
        NEW.queue_version := OLD.queue_version;
        IF NEW.concierge_status = 'new' AND OLD.concierge_status <> 'new' THEN
            NEW.queue_version := OLD.queue_version + 1;
            NEW.closed_at := NULL;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.concierge_enqueue_alerts()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NEW.concierge_status <> 'new' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.queue_version = OLD.queue_version THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.concierge_alert_jobs (search_request_id, queue_version, kind, due_at)
    VALUES
        (NEW.id, NEW.queue_version, 'initial', now()),
        (NEW.id, NEW.queue_version, 'sla_reminder', greatest(now(), NEW.sla_due_at - INTERVAL '15 minutes'));
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.concierge_track_queue_entry(), public.concierge_enqueue_alerts()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER concierge_normalize_queue_entry BEFORE INSERT OR UPDATE ON public.search_requests
    FOR EACH ROW EXECUTE FUNCTION public.concierge_track_queue_entry();
CREATE TRIGGER concierge_enqueue_queue_entry AFTER INSERT OR UPDATE ON public.search_requests
    FOR EACH ROW EXECUTE FUNCTION public.concierge_enqueue_alerts();

COMMIT;
NOTIFY pgrst, 'reload schema';
