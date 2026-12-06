import { MainLayout } from '@/components/layout/MainLayout';
import { PharmacyFeaturesProvider } from '@/components/providers/PharmacyFeaturesProvider';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic'

export default async function PharmacyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: pharmacy } = user
    ? await (supabase as any)
        .from('pharmacies')
        .select('pharmacy_name,logo_url,pharmacy_features(feature_key,is_enabled,enabled_at,settings)')
        .eq('user_id', user.id)
        .order('is_active', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  const initialPharmacyProfile = pharmacy ? {
    pharmacy_name: pharmacy.pharmacy_name,
    logo_url: pharmacy.logo_url,
  } : null;

  return (
    <PharmacyFeaturesProvider ownerId={user?.id ?? null} initialFeatures={pharmacy?.pharmacy_features}>
      <MainLayout role="pharmacy" initialPharmacyProfile={initialPharmacyProfile}>
        {children}
      </MainLayout>
    </PharmacyFeaturesProvider>
  );
}
