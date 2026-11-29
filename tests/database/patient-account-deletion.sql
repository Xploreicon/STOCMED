-- Use disposable local fixtures and roll the entire test back.
BEGIN;

CREATE TEMP TABLE deletion_fixture (
  patient_id uuid, staff_id uuid, rx_id uuid, deadline timestamptz, other_rx uuid, pharmacy_id uuid, inventory_id uuid, product_id uuid, model_a_rx uuid, expired_rx uuid
) ON COMMIT DROP;
INSERT INTO deletion_fixture VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  now() + interval '1500 days', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
  gen_random_uuid(), gen_random_uuid(), gen_random_uuid());

INSERT INTO auth.users (id,email)
SELECT patient_id,'delete-patient@example.invalid' FROM deletion_fixture
UNION ALL SELECT staff_id,'delete-staff@example.invalid' FROM deletion_fixture;
INSERT INTO public.users (user_id,email,role,full_name)
SELECT patient_id,'delete-patient@example.invalid','patient','Synthetic Patient' FROM deletion_fixture
UNION ALL
SELECT staff_id,'delete-staff@example.invalid','pharmacy','Synthetic Staff' FROM deletion_fixture;
INSERT INTO auth.identities (provider_id,user_id,identity_data,provider)
SELECT 'delete-apple-fixture', patient_id,'{}','apple' FROM deletion_fixture;

INSERT INTO public.rx_submissions (id,user_id,thread_id,product_name,file_url,purge_after)
SELECT rx_id,patient_id,'deletion-thread','Fixture prescription',
  'retained-fixture/original.pdf',deadline FROM deletion_fixture
UNION ALL
SELECT other_rx,staff_id,'other-thread','Other prescription',
  'other-fixture/original.pdf',deadline FROM deletion_fixture
UNION ALL
SELECT expired_rx,patient_id,'expired-thread','Expired prescription',
  'expired-fixture/original.pdf',now() - interval '1 day' FROM deletion_fixture;

INSERT INTO auth.sessions (id,user_id)
SELECT gen_random_uuid(),patient_id FROM deletion_fixture;

-- Seed synthetic pharmacy verification through the local fixture transaction.
UPDATE public.users SET is_licensed_pharmacist=true, pharmacist_license_number='RX123456', pharmacist_license_verified_at=now(),
  pharmacist_license_verification_basis='Synthetic licence verification'
WHERE user_id=(SELECT staff_id FROM deletion_fixture);
INSERT INTO public.pharmacies (id,user_id,pharmacy_name,license_number,address,city,state,phone,is_active)
SELECT pharmacy_id,staff_id,'Deletion test pharmacy','987654321','Test address','Lagos','Lagos','00000000000',true
FROM deletion_fixture;
SELECT set_config('app.pharmacy_verification_transition','on',true);
SELECT set_config('app.pilot_pharmacy_verification','on',true);
SELECT set_config('app.reservation_toggle_rpc','on',true);
UPDATE public.pharmacies SET is_verified=true, verification_status='full',
  pcn_confirmation_status='confirmed', verification_authorized_at=now(),
  verification_authorization_basis='Synthetic verification',
  verification_submitted_at=now(), pcn_standards_accepted_at=now(),
  verification_documents_evidence_basis='Synthetic documents',
  verification_standards_evidence_basis='Synthetic standards', reservations_enabled=true
WHERE id=(SELECT pharmacy_id FROM deletion_fixture);
INSERT INTO public.products (id,generic_name,strength,is_verified,requires_prescription)
SELECT product_id,'Synthetic deletion fixture medicine','10 mg',true,true FROM deletion_fixture;
INSERT INTO public.pharmacy_inventory (id,pharmacy_id,product_id,price,quantity_in_stock,is_listed)
SELECT inventory_id,pharmacy_id,product_id,100,4,true FROM deletion_fixture;
INSERT INTO public.rx_retention_policy (singleton,is_confirmed,retention_days,confirmed_by,confirmed_at,legal_basis)
SELECT true,true,1830,staff_id,now(),'Synthetic retention policy' FROM deletion_fixture
ON CONFLICT (singleton) DO UPDATE SET is_confirmed=true, retention_days=1830,
  confirmed_by=excluded.confirmed_by, confirmed_at=excluded.confirmed_at,legal_basis=excluded.legal_basis;
INSERT INTO public.rx_submissions (id,user_id,thread_id,product_name,file_url,flow_model,destination_pharmacy_id,inventory_id,requested_quantity)
SELECT model_a_rx,patient_id,'model-a-thread','Synthetic request',patient_id::text || '/deletion-fixture.pdf',
  'destination_model_a',pharmacy_id,inventory_id,1 FROM deletion_fixture;

INSERT INTO auth.flow_state (id,user_id,auth_code,code_challenge_method,code_challenge,
                             provider_type,authentication_method,auth_code_issued_at)
SELECT gen_random_uuid(),patient_id,'fixture-auth-code','s256','trusted-challenge',
       'apple','oauth',now() FROM deletion_fixture;

DO $$
DECLARE f deletion_fixture%rowtype;
BEGIN
  SELECT * INTO f FROM deletion_fixture;
  IF has_function_privilege('authenticated','public.delete_my_data()','execute')
     OR has_function_privilege('authenticated','public.erase_patient_account(uuid)','execute')
     OR has_table_privilege('authenticated','public.account_deletion_reauth','select') THEN
    RAISE EXCEPTION 'Deletion can bypass the server reauthentication gate';
  END IF;
  IF NOT public.matches_account_deletion_oauth('fixture-auth-code',f.patient_id,'apple','trusted-challenge')
     OR public.matches_account_deletion_oauth('fixture-auth-code',f.patient_id,'google','trusted-challenge')
     OR public.matches_account_deletion_oauth('fixture-auth-code',f.staff_id,'apple','trusted-challenge')
     OR public.matches_account_deletion_oauth('fixture-auth-code',f.patient_id,'apple','wrong') THEN
    RAISE EXCEPTION 'OAuth provider, account or PKCE challenge binding failed';
  END IF;

  BEGIN
    PERFORM public.erase_patient_account(f.staff_id);
    RAISE EXCEPTION 'Staff deletion was unexpectedly permitted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF public.erase_patient_account(f.patient_id)->>'deleted' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Account deletion did not complete';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE id=f.patient_id)
     OR EXISTS (SELECT 1 FROM auth.identities WHERE user_id=f.patient_id)
     OR EXISTS (SELECT 1 FROM public.users WHERE user_id=f.patient_id)
     OR EXISTS (SELECT 1 FROM auth.sessions WHERE user_id=f.patient_id) THEN
    RAISE EXCEPTION 'Auth account, identity, session or profile remains';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rx_submissions WHERE id=f.rx_id AND user_id IS NULL
      AND thread_id IS NULL AND account_detached_at IS NOT NULL AND purge_after=f.deadline
      AND file_url='retained-fixture/original.pdf')
     OR EXISTS (SELECT 1 FROM public.private_file_deletion_queue WHERE object_path='retained-fixture/original.pdf') THEN
    RAISE EXCEPTION 'Prescription detachment changed the deadline, object key or purge queue';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rx_submissions WHERE id=f.model_a_rx AND user_id IS NULL
      AND status='rejected' AND purge_after=created_at + interval '1830 days'
      AND file_url=f.patient_id::text || '/deletion-fixture.pdf')
     OR NOT EXISTS (SELECT 1 FROM public.rx_audit_records WHERE submission_id=f.model_a_rx AND status='rejected') THEN
    RAISE EXCEPTION 'Pending Model A submission was not closed and retained with its audit record';
  END IF;
  UPDATE public.pharmacies SET reservations_enabled=false WHERE id=f.pharmacy_id;
  IF NOT EXISTS (SELECT 1 FROM public.rx_submissions WHERE id=f.expired_rx AND account_detached_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Expired fixture was erased outside the scheduled purge';
  END IF;
  -- Match the scheduled purge's database predicate after successful Storage deletion.
  DELETE FROM public.rx_submissions
  WHERE id IN (f.expired_rx, f.rx_id, f.model_a_rx) AND purge_after <= now();
  IF EXISTS (SELECT 1 FROM public.rx_submissions WHERE id=f.expired_rx)
     OR (SELECT count(*) FROM public.rx_submissions WHERE id IN (f.rx_id, f.model_a_rx)) <> 2 THEN
    RAISE EXCEPTION 'Purge eligibility changed for detached prescriptions';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rx_submissions WHERE id=f.other_rx AND user_id=f.staff_id) THEN
    RAISE EXCEPTION 'Deletion affected another account';
  END IF;
  BEGIN
    UPDATE public.rx_submissions SET purge_after=now() WHERE id=f.rx_id;
    RAISE EXCEPTION 'A detached prescription deadline could be shortened';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A detached prescription is retained for audit only' THEN RAISE; END IF;
  END;
END $$;

ROLLBACK;
