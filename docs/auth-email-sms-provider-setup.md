# StocMed auth, email, and SMS provider setup

The repository work is complete, but the provider-console and DNS steps below
must be completed by an owner. Do not put any provider secret in a
`NEXT_PUBLIC_` variable.

## 1. Google and Supabase Auth

1. In Google Cloud / Google Auth Platform, configure the OAuth consent screen:
   - App name: `StocMed`
   - Homepage: `https://askstocmed.com`
   - Authorized domain: `askstocmed.com`
   - Square StocMed logo, support email, and developer contact email
   - Scopes only: `openid`, `email`, `profile`
   - Publish to production and submit verification
2. Keep the production Supabase project URL in the application configuration:
   - `NEXT_PUBLIC_SUPABASE_URL=https://iesbktqljjseiryeqbjn.supabase.co`
   - `NEXT_PUBLIC_SITE_URL=https://askstocmed.com`
3. In the Google Web application OAuth client, authorize the production
   Supabase callback `https://iesbktqljjseiryeqbjn.supabase.co/auth/v1/callback`.
4. In Supabase Auth → URL Configuration:
   - Site URL: `https://askstocmed.com`
   - Web redirect URL: `https://askstocmed.com/auth-callback`
5. Enable Google in Supabase Auth with the verified Google client ID and
   secret. Keep automatic identity linking enabled so that verified Google
   identities can link to an existing account with the same email.

## 2. Resend

1. Verify a dedicated sending subdomain in Resend and publish the exact
   DKIM/SPF records Resend supplies. Publish a DMARC record for the parent
   domain and monitor it before moving to a stricter policy.
2. Configure Supabase Auth custom SMTP (or use Resend's Supabase integration):
   - Host: `smtp.resend.com`
   - Port: `465` (implicit TLS) or `587` (STARTTLS)
   - Username: `resend`
   - Password: a restricted Resend API key
   - Sender name: `StocMed`
   - Sender email: an address on the domain verified in Resend
3. Keep Auth templates short and transactional. Use the production Supabase
   Auth configuration for authentication links.
4. For product email, create a separate API key and sender such as
   `StocMed <updates@askstocmed.com>`, then set all `RESEND_*` server variables
   listed in `.env.example`.
5. Register
   `https://askstocmed.com/api/webhooks/resend` for sent, delivered, delayed,
   bounced, complained, suppressed, and failed events. Store its signing secret
   as `RESEND_WEBHOOK_SECRET`.

## 3. Termii

1. Submit the `StocMed` Sender ID in Termii with these use cases:
   transactional reservation confirmations, pharmacy hold alerts, optional
   reservation reminders, and one opt-in daily stock digest.
2. Ask Termii to activate the Nigerian transactional/DND route. The code does
   not use the promotional route for these messages.
3. Copy the account-specific regional base URL from the Termii dashboard.
4. Set the `TERMII_*` variables from `.env.example`. Until the Sender ID and DND
   route are active, leave pharmacy/patient preferences off.
5. Register
   `https://askstocmed.com/api/webhooks/termii` and configure the webhook signing
   secret. Delivery status and cost are written to the notification audit.

## 4. PWA Web Push

1. Generate one VAPID key pair. Set `VAPID_PUBLIC_KEY` (or
   `NEXT_PUBLIC_VAPID_PUBLIC_KEY`), `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in
   the server environment. Only the public key may be exposed to browsers.
2. Apply `20260905000000_email_library_and_web_push.sql` before deploying the
   routes that read `welcome_email_jobs` or `push_subscriptions`.
3. Install the production PWA, enable browser push from patient or pharmacy
   notification settings, and verify the subscription belongs to the signed-in
   user. Email suppression and push consent are deliberately independent.
4. The notification dispatcher must have `CRON_SECRET` and all VAPID variables.
   Expired endpoints are removed on provider responses `404` and `410`.

## 5. Release sequence

1. Apply `20260731000000_oauth_profile_onboarding.sql`.
2. Apply `20260731010000_notification_outbox.sql`.
3. Apply `20260802000000_restrict_google_pharmacy_signup.sql`.
4. Apply `20260802010000_remove_legacy_profile_sync.sql`.
5. Apply the notification foundation, runtime, broadcast, and email/push
   migrations in timestamp order through the backup/diff/apply/pgTAP gate.
6. Deploy server variables and cron configuration.
7. Enable the pharmacy `notifications` feature.
8. Opt in to owner reservation SMS and/or daily stock digest at
   `/pharmacy/settings/notifications`. Nothing sends by default.
9. Patients can opt into product email, reservation reminder SMS, and browser
   push from
   `/settings`. The initial reservation confirmation uses consent specific to
   that reservation.

## 6. Acceptance checks

- Google shows StocMed. Google returns to the Supabase project callback, and
  Supabase redirects web users back to the StocMed site.
- A new Google account is sent to `/complete-profile`; repeated or linked
  sign-in does not create a second `public.users` row.
- A new Google account can complete patient onboarding only. A direct attempt
  to request a pharmacy role is rejected before either a public profile or
  pharmacy row is written, then the user is directed to email/password signup.
- An existing pharmacy account with a linked Google identity retains its
  persisted pharmacy role and signs in normally.
- Supabase Auth email arrives from the configured and verified sender and passes SPF,
  DKIM, and DMARC alignment checks.
- A product-email duplicate with the same idempotency key sends once and every
  product template has a signed unsubscribe path.
- Test Nigerian numbers in `0803…`, `234803…`, and `+234803…` forms; invalid or
  non-mobile values are rejected.
- A reservation remains successful if Termii is unavailable. The outbox shows a
  retry, and the dispatcher later sends it once.
- Owner SMS requires both the `notifications` feature and explicit preference.
  Stock alerts produce one digest per pharmacy/day.
- A new patient and pharmacy each create one durable welcome job and one
  idempotent branded email delivery; provider failure never rolls back signup.
- Search-demand email defaults to one daily, location-scoped digest per
  pharmacy. `SEARCH_DEMAND_DIGEST_FREQUENCY=hourly` is an explicit opt-in.
- An installed PWA can subscribe and unsubscribe one device, receive an admin
  test push through the shared outbox, and open the safe same-origin path when
  the notification is clicked.
- Confirm provider keys are absent from browser bundles and source control.

## 7. Future migration to a custom Supabase Auth domain

A separate migration can introduce `auth.askstocmed.com`. Provision it in
Supabase Custom Domains, verify the supplied DNS records and TLS, and
authorize the new callback in Google while retaining the existing callback
for rollback. After activation and the application URL switch, verify web
and native sign-in, signup, password recovery, and session refresh before
retiring the old callback.

## 8. Apple and Supabase Auth

1. In Apple Developer, enable **Sign in with Apple** on the primary App ID
   `com.askstocmed.patient`. Create a Services ID such as
   `com.askstocmed.patient.web` and associate it with that App ID.
2. In the Services ID's website settings, use
   `iesbktqljjseiryeqbjn.supabase.co` as the domain and
   `https://iesbktqljjseiryeqbjn.supabase.co/auth/v1/callback` as the Return URL.
3. Create a Sign in with Apple key associated with the App ID. Keep the
   downloaded `.p8` in the vault. Use it with the Apple Team ID, Key ID, and
   Services ID to generate the Apple client-secret JWT. Rotate the JWT before
   it expires. Apple permits a maximum validity of six months.
4. In Supabase **Authentication → Providers → Apple**, enter the Services ID
   as the first Client ID and paste the generated JWT into the client secret
   field. Both web and iOS use this hosted provider. Enable it after the
   Apple profile-completion migration passes the production database gate.
5. In Supabase **Authentication → URL Configuration**, allow
   `https://www.askstocmed.com/auth-callback` and
   `com.askstocmed.patient://auth-callback?intent=apple`. Keep the existing
   redirects for Google and other flows.
6. Under **Sign in with Apple for Email Communication** in Apple Developer,
   register the actual sender addresses or domains used by Supabase Auth and
   by StocMed's product email. Verify SPF and DKIM so email can reach Apple
   relay addresses. Patients can use their relay addresses as provided.
7. Test on web and iOS with synthetic accounts. Check a first sign-in with
   Hide My Email, completing the form with a user-entered name, and a repeat
   sign-in that preserves the existing profile. An existing account using a
   different email address is a separate identity.

See [Supabase's Apple OAuth setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple)
and [Apple's private email relay setup](https://developer.apple.com/help/account/capabilities/configure-private-email-relay-service).

## 9. Patient account deletion

- Set the server-only environment variables `APPLE_OAUTH_CLIENT_ID` to the
  existing Apple Services ID and `APPLE_OAUTH_CLIENT_SECRET` to its current
  client-secret JWT. Rotate this server secret when rotating the Supabase
  Apple provider secret. Keep the private key in the vault.
- Set `NEXT_PUBLIC_SITE_URL` to the Supabase Auth Site URL so the hosted deletion
  flow can return through `/auth-callback`. The existing callback forwards the
  iOS result to the app after the server finishes deletion.
- Before release, test deletion with a dedicated Apple account that is safe to
  delete. Verify Apple revocation, account removal, and preservation of an
  unexpired synthetic prescription and its purge deadline.
