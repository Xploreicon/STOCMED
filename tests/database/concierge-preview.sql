-- Run only against the disposable concierge preview, never production.
-- All fixture writes in this script are rolled back.
BEGIN;

DO $$
DECLARE
  guest_id UUID;
  empty_search_id UUID;
  found_search_id UUID;
  due TIMESTAMPTZ := now() + INTERVAL '1 hour';
  counter INTEGER;
  protected_table TEXT;
BEGIN
  INSERT INTO public.guest_contacts (
    full_name, phone_e164, phone_verified, consent_given_at, consent_text_version, source
  ) VALUES ('Synthetic Concierge Patient', '+2347000000001', TRUE, now(), 'concierge-search-v1', 'luth_opd')
    RETURNING id INTO guest_id;
  INSERT INTO public.search_requests (
    query_text, result_count, has_prescription, guest_contact_id, guest_phone_verified,
    consent_given_at, consent_text_version, source, sla_due_at
  ) VALUES ('Synthetic Medicine', 0, 'not_sure', guest_id, TRUE, now(), 'concierge-search-v1', 'luth_opd', due)
    RETURNING id INTO empty_search_id;

  IF NOT EXISTS (
    SELECT 1 FROM public.search_requests WHERE id = empty_search_id AND concierge_status = 'new'
      AND source = 'luth_opd' AND consent_text_version = 'concierge-search-v1'
  ) THEN RAISE EXCEPTION 'Queue or attribution did not save'; END IF;
  IF (SELECT count(*) FROM public.concierge_alert_jobs WHERE search_request_id = empty_search_id AND kind = 'initial') <> 1 THEN
    RAISE EXCEPTION 'Expected one initial job';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.concierge_alert_jobs
    WHERE search_request_id = empty_search_id AND kind = 'sla_reminder' AND due_at = due - INTERVAL '15 minutes'
  ) THEN RAISE EXCEPTION 'Incorrect reminder due time'; END IF;

  UPDATE public.search_requests SET outcome_notes = 'Synthetic note' WHERE id = empty_search_id;
  IF (SELECT count(*) FROM public.concierge_alert_jobs WHERE search_request_id = empty_search_id) <> 2 THEN
    RAISE EXCEPTION 'Updating notes duplicated the alert jobs';
  END IF;
  UPDATE public.search_requests SET concierge_status = 'calling', first_contacted_at = now() WHERE id = empty_search_id;
  INSERT INTO public.offline_stock_checks (pharmacy_name, pharmacy_phone, area, drug, has_stock, search_request_id)
  VALUES ('Synthetic Pharmacy', '+2347000000002', 'Synthetic Area', 'Synthetic Medicine', FALSE, empty_search_id);

  INSERT INTO public.search_requests (
    query_text, result_count, has_prescription, guest_contact_id, guest_phone_verified, consent_given_at, consent_text_version
  ) VALUES ('Synthetic Found Medicine', 1, 'no', guest_id, TRUE, now(), 'concierge-search-v1')
    RETURNING id INTO found_search_id;
  IF EXISTS (SELECT 1 FROM public.concierge_alert_jobs WHERE search_request_id = found_search_id) THEN
    RAISE EXCEPTION 'In-stock search should not queue an alert';
  END IF;
  IF (SELECT count(*) FROM public.concierge_service_hours WHERE is_open AND opens_at = TIME '08:00' AND closes_at = TIME '18:00') <> 6 THEN
    RAISE EXCEPTION 'Expected six configured service days';
  END IF;

  FOREACH protected_table IN ARRAY ARRAY[
    'guest_contacts', 'search_requests', 'offline_stock_checks', 'concierge_service_hours',
    'concierge_alert_jobs', 'concierge_rate_windows', 'concierge_otp_challenges'
  ] LOOP
    IF has_any_column_privilege('anon', 'public.' || protected_table, 'SELECT,INSERT,UPDATE')
      OR has_table_privilege('anon', 'public.' || protected_table, 'DELETE') THEN
      RAISE EXCEPTION 'Anonymous privilege on %', protected_table;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.concierge_count_attempt(text,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous RPC execution allowed';
  END IF;
  IF has_column_privilege('authenticated', 'public.search_requests', 'guest_claim_digest', 'SELECT') THEN
    RAISE EXCEPTION 'Browser-accessible claim digest';
  END IF;
  FOR i IN 1..3 LOOP
    SELECT attempt_count INTO counter FROM public.concierge_count_attempt('code_send_phone', repeat('a', 64), 600);
    IF counter <> i THEN RAISE EXCEPTION 'Distributed rate counter mismatch'; END IF;
  END LOOP;

  DELETE FROM public.guest_contacts WHERE id = guest_id;
  IF EXISTS (SELECT 1 FROM public.search_requests WHERE id = empty_search_id)
     OR EXISTS (SELECT 1 FROM public.concierge_alert_jobs WHERE search_request_id = empty_search_id)
     OR NOT EXISTS (SELECT 1 FROM public.offline_stock_checks WHERE pharmacy_name = 'Synthetic Pharmacy' AND search_request_id IS NULL) THEN
    RAISE EXCEPTION 'Concierge erasure or stock check detachment failed';
  END IF;
END;
$$;

SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM id FROM public.guest_contacts LIMIT 1;
    RAISE EXCEPTION 'Anonymous read unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.search_requests SET query_text = 'forbidden' WHERE FALSE;
    RAISE EXCEPTION 'Anonymous write unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS' AS preview_sql, 'Queue, alert scheduling and deduplication, source, rate counters, anon denial, erasure' AS checks;
