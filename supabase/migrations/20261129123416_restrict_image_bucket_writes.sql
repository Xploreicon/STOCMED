BEGIN;

-- Remove legacy write policies from production and from migration replays.
DROP POLICY IF EXISTS "Authenticated Delete" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated Insert" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated Update" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload drug images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated Insert Drug Images" ON storage.objects;
DROP POLICY IF EXISTS "authenticated users can upload gs52vx_0" ON storage.objects;
DROP POLICY IF EXISTS "pharmacy logos upload" ON storage.objects;
DROP POLICY IF EXISTS "pharmacy logos replace" ON storage.objects;

-- Retain one public SELECT policy per bucket. The existing pharmacy logo
-- policies continue to scope writes to the pharmacy identified by the path.
DROP POLICY IF EXISTS "Public Access" ON storage.objects;
DROP POLICY IF EXISTS "Public can view drug images" ON storage.objects;
DROP POLICY IF EXISTS "Public Access Drug Images" ON storage.objects;
CREATE POLICY "Public Access Drug Images" ON storage.objects
  FOR SELECT USING (bucket_id = 'drug-images');

DROP POLICY IF EXISTS "authenticated users can upload gs52vx_1" ON storage.objects;
DROP POLICY IF EXISTS "pharmacy logos read" ON storage.objects;

-- Drug image paths are shared across pharmacies, so the authenticated
-- uploader recorded by Storage is the ownership boundary for each object.
CREATE POLICY drug_images_pharmacy_owner_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'drug-images'
    AND owner_id = (SELECT auth.uid())::text
    AND EXISTS (
      SELECT 1 FROM public.pharmacies AS pharmacy
      WHERE pharmacy.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY drug_images_pharmacy_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'drug-images'
    AND owner_id = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'drug-images'
    AND owner_id = (SELECT auth.uid())::text
  );

CREATE POLICY drug_images_pharmacy_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'drug-images'
    AND owner_id = (SELECT auth.uid())::text
  );

UPDATE storage.buckets
SET file_size_limit = 1048576,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'drug-images';

UPDATE storage.buckets
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'application/pdf']
WHERE id = 'prescriptions';

NOTIFY pgrst, 'reload schema';

COMMIT;
