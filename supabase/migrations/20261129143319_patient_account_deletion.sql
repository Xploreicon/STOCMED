-- The HTTPS handler verifies fresh credentials before calling the service-only erasure RPC.
BEGIN;

CREATE TABLE public.account_deletion_reauth (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('apple', 'google')),
  pkce_verifier text NOT NULL,
  native boolean NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '10 minutes')
);
CREATE INDEX account_deletion_reauth_expiry_idx ON public.account_deletion_reauth (expires_at);
CREATE INDEX account_deletion_reauth_user_idx ON public.account_deletion_reauth (user_id);
ALTER TABLE public.account_deletion_reauth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_reauth FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.account_deletion_reauth TO service_role;

-- GoTrue's one-time PKCE record binds the code to the provider that issued it.
-- A user with linked identities must not be able to send another provider's token to Apple.
CREATE FUNCTION public.matches_account_deletion_oauth(
  p_auth_code text, p_user_id uuid, p_provider text, p_challenge text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.flow_state AS flow
    WHERE flow.auth_code = p_auth_code AND flow.user_id = p_user_id
      AND flow.provider_type = p_provider AND flow.code_challenge = p_challenge
      AND flow.code_challenge_method = 's256' AND flow.auth_code_issued_at IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.matches_account_deletion_oauth(text,uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.matches_account_deletion_oauth(text,uuid,text,text) TO service_role;

ALTER TABLE public.rx_submissions
  ADD COLUMN account_detached_at timestamptz,
  DROP CONSTRAINT rx_submissions_model_a_complete_check,
  ADD CONSTRAINT rx_submissions_model_a_complete_check CHECK (
    flow_model <> 'destination_model_a' OR (
      (user_id IS NOT NULL OR account_detached_at IS NOT NULL)
      AND destination_pharmacy_id IS NOT NULL AND inventory_id IS NOT NULL
      AND requested_quantity BETWEEN 1 AND 10 AND purge_after IS NOT NULL
    )
  ),
  ADD CONSTRAINT rx_submissions_detached_check CHECK (
    account_detached_at IS NULL OR (
      user_id IS NULL AND thread_id IS NULL AND purge_after IS NOT NULL
    )
  );

-- Preserve the audit trail and prevent detached records from reentering a
-- dispensing workflow or having their retention clocks rewritten.
CREATE FUNCTION public.protect_detached_prescription()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.account_detached_at IS DISTINCT FROM OLD.account_detached_at
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.file_url IS DISTINCT FROM OLD.file_url
     OR NEW.purge_after IS DISTINCT FROM OLD.purge_after
     OR (NEW.reservation_id IS NOT NULL AND NEW.reservation_id IS DISTINCT FROM OLD.reservation_id) THEN
    RAISE EXCEPTION 'A detached prescription is retained for audit only';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_detached_prescription() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER protect_detached_prescription
BEFORE UPDATE ON public.rx_submissions
FOR EACH ROW WHEN (OLD.account_detached_at IS NOT NULL)
EXECUTE FUNCTION public.protect_detached_prescription();

-- Revoke the legacy direct RPC so clients cannot erase data without reauth.
REVOKE ALL ON FUNCTION public.delete_my_data() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.erase_patient_account(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_detached bigint;
  v_queued bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_user_id::text));
  PERFORM 1 FROM auth.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('deleted', true);
  END IF;

  PERFORM 1 FROM public.users WHERE user_id = p_user_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.user_id = p_user_id
      AND (u.role IS DISTINCT FROM 'patient' OR u.is_admin OR u.is_stocmed_sp OR u.is_licensed_pharmacist)
  ) OR EXISTS (
    SELECT 1 FROM public.pharmacies WHERE user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'This account requires assisted deletion' USING ERRCODE = '42501';
  END IF;

  UPDATE public.rx_submissions
  SET user_id = NULL, thread_id = NULL, account_detached_at = now(),
      purge_after = coalesce(purge_after, created_at + interval '1830 days'),
      status = CASE WHEN status IN ('submitted', 'under_review') THEN 'rejected' ELSE status END,
      review_notes = CASE WHEN status IN ('submitted', 'under_review')
        THEN concat_ws(E'\n', nullif(review_notes, ''), 'Digital request closed because the patient deleted their account.')
        ELSE review_notes END,
      updated_at = now()
  WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_detached = ROW_COUNT;

  INSERT INTO public.private_file_deletion_queue (bucket, object_path, requested_by)
  SELECT 'prescriptions', si.photo_url, p_user_id
  FROM public.symptom_intakes si
  WHERE si.user_id = p_user_id AND nullif(btrim(si.photo_url), '') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.rx_submissions rx WHERE rx.file_url = si.photo_url)
  ON CONFLICT (bucket, object_path) DO NOTHING;
  GET DIAGNOSTICS v_queued = ROW_COUNT;

  UPDATE public.reservations SET
    status = CASE WHEN status = 'active' THEN 'cancelled'::public.reservation_status ELSE status END,
    cancelled_at = CASE WHEN status = 'active' THEN now() ELSE cancelled_at END,
    cancellation_reason = CASE WHEN status = 'active' THEN 'Patient account deleted' ELSE cancellation_reason END,
    session_id = 'erased:' || encode(extensions.digest(id::text, 'sha256'), 'hex'),
    patient_id = NULL, patient_phone = NULL
  WHERE patient_id = p_user_id;

  DELETE FROM public.chat_messages anonymous_copy
  WHERE anonymous_copy.source_message_id IN (
    SELECT owned.id FROM public.chat_messages owned WHERE owned.user_id = p_user_id
  );
  DELETE FROM public.chat_messages WHERE user_id = p_user_id;
  DELETE FROM public.searches WHERE user_id = p_user_id;
  DELETE FROM public.thread_locks WHERE user_id = p_user_id;
  DELETE FROM public.symptom_intakes WHERE user_id = p_user_id;
  DELETE FROM public.notification_deliveries WHERE user_id = p_user_id;
  UPDATE public.triage_logs SET user_id = NULL, thread_id = NULL WHERE user_id = p_user_id;

  -- Keep account, profile, identities, sessions and FK cascades in the same
  -- transaction as detachment. The existing workers handle private files.
  DELETE FROM auth.users WHERE id = p_user_id;
  RETURN jsonb_build_object('deleted', true, 'prescriptions_retained', v_detached, 'private_files_queued', v_queued);
END;
$$;

REVOKE ALL ON FUNCTION public.erase_patient_account(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.erase_patient_account(uuid) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
