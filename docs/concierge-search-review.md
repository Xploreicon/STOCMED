# Concierge search migration review

This draft is for Spirit’s G1 approval. It has no production deployment or dependency on StocMed Connect. The Git branch starts at `a4c4d30` on `origin/main`. Database execution and the section 9 checks belong on a fresh Supabase preview with synthetic records.

## Schema and access

[Migration SQL and exact RLS policies](../supabase/migrations/20261203223602_concierge_guest_search.sql)

| Data | Anon | Signed-in patient or pharmacy | Authorised admin | Trusted server |
| --- | --- | --- | --- | --- |
| Guest contacts, search requests, pharmacy stock checks | No privileges | No rows and no writes | Read via the existing persisted admin check. The guest claim digest is excluded. | Route-specific validated access. Admin mutations first recheck admin authorisation. |
| Service hours | No privileges | No rows | Read current hours | Update after admin authorisation |
| OTP challenges, rate windows, alert jobs | No privileges | No privileges | Server-managed | Service-role access only |

Only an authorised service route saves the contact and search. The route must check the consent checkbox before recording the server time and exact consent text version. It should validate and normalize the Nigerian number, keep contact input in the request body, and derive result count from the search itself. New rows with zero results enter the queue and create two alert jobs in the same transaction. Current emergency, restricted-medicine and other safety outcomes keep their existing response and do not count as ordinary no-stock results.

The canonical phone row is unique. A confirmed SMS provider failure can still create an unverified search using the name and optional email entered on that form. That submission cannot change the verified contact details or inherit another searcher's identity. On a later visit, phone sign-in requires a fresh verified OTP and the persisted patient role. Previously verified guest history can then link to that patient. An unverified submission also requires continuity evidence from its original browser before it can link. A provider failure is never a successful sign-in. The first visit does not need an account. The existing Apple and Google flows and native transport are outside this migration.

Admin search results can include older owner-linked history with follow-up status shown as unavailable until an admin explicitly enrolls an eligible search with consent and a callable contact. The legacy analytics stream is deliberately de-identified and cannot be reconstructed as a list of named people. The admin deletion action should erase the contact and linked concierge searches and cancel their queued alerts. Separate pharmacy stock observations can remain with the search pointer removed. They contain pharmacy contact details and stock observations, not patient contact information.

## Admin alerts and clock

Reuse StocMed’s Resend email delivery infrastructure and durable notification queue. I found no dedicated concierge destination in the repo. Use an approved internal mailbox. The immediate alert should be attempted when the request is saved and retried through the existing worker pattern. Each initial and reminder job has a stable key per queue entry. Recheck that the request is still `new` and on the same queue entry before sending the 15-minute reminder. The email should contain a structured medicine name, a validated area, prescription answer, deadline and authenticated admin-record link. Use a generic fallback when safe structured text is unavailable. Never insert a raw free-text query, phone or email into an alert.

Calculate the SLA in Africa/Lagos from admin-configurable service hours, with a default of Monday through Saturday, 08:00 to 18:00. During an open window the deadline is one hour from submission. Outside it, the deadline is 10:00 on the next configured service day, including the same calendar day when the request arrives before opening on a service day. Save the deadline as a timestamp and use it for the queue, alerts and patient copy. Changes to service hours affect new queue entries.

The direct `tel:` and `wa.me` actions inherently put the number in the destination. Please confirm whether those two explicit admin actions are exceptions to the no-phone-in-URLs rule. The alternative is to copy the number and open the dialler or WhatsApp without a recipient in the destination. In either design, StocMed page URLs, alerts and logs exclude the contact details. Prefilled WhatsApp text should be generic. On a callback, confirm the intended recipient before discussing the medicine, especially when the number was recorded during an SMS outage.

## Preview and production gates

- After G1 approval and preview cost confirmation, provision one temporary Micro preview and use synthetic data. Run section 9 in full and report each check as PASS or FAIL. Any change that introduces a native identity or privileged-boundary change requires the separate confirmation in `CONTEXT.md`.
- Keep the preview for the test session. Check dependencies and obtain action-time confirmation before permanent deletion, as required by `CONTEXT.md`.
- Before any separately authorised production migration, take and verify the backup, review the Migra diff and explicitly stage the approved files.

## Preview run on 4 December 2026

Spirit approved the SQL, one temporary Micro preview, `divineajie@askstocmed.com` as the internal Resend destination, and the explicit admin Call and WhatsApp link exceptions. No production database, deployment, or provider configuration was changed. The approved migration was applied to `concierge-search-preview` (`nfggcfhajkyewgydfzxh`) after restoring the existing admin policy helper from `main` on that preview.

The auto-cloned preview recorded July migration versions without several of their schema objects. Exact baseline replay advanced until `20260728010000_production_schema_baseline.sql` rejected `public.users.id` (`uuid` on the preview, `bigint` on the target baseline). The recovery left the preview with its original identity shape. Supabase also denied CLI access to the preview server API key. No hosted web app, Supabase Phone hook or provider credentials were connected to this preview.

The test below uses the preview database and anonymous REST. Other checks use local browser or unit fixtures where noted. No real patient or pharmacy was contacted, and no Resend alert was sent.

| # | Preview acceptance | Evidence |
| --- | --- | --- |
| 1 | FAIL, blocked | Guest form, code screen and in-stock results passed with a local browser fixture. Live Termii and preview app persistence were unavailable. |
| 2 | FAIL, blocked | Local browser verified unchecked consent prevents submission and shows why. Preview app endpoint was unavailable. |
| 3 | FAIL, blocked | Local Lagos clock and both callback messages passed. Preview app rendering was unavailable. |
| 4 | FAIL, blocked | Preview transaction produced one initial job. Local worker fixture verified deduplication. No live Resend delivery. |
| 5 | FAIL, blocked | Preview transaction scheduled the reminder 15 minutes before SLA. Local worker fixture suppressed it after the state advanced. No live reminder delivery. |
| 6 | FAIL, blocked | Local browser reached the history view with a stubbed sign-in response. Live phone Auth and identity parity were unavailable. |
| 7 | PASS | All 28 anonymous REST read/write probes across seven tables returned insufficient privilege. Direct SQL also denied anonymous access. An authenticated ordinary patient could not read the synthetic contact, while a provenance-authorised admin could. |
| 8 | FAIL, blocked | Preview atomic counters and local search/OTP 429 checks passed. Live preview app rate-limit probes were unavailable. |
| 9 | FAIL, blocked | Browser preserved `luth_opd` in the POST payload and preview SQL stored that source. The preview app submission was unavailable. |
| 10 | FAIL, blocked | Preview SQL verified queue state, updates, stock check linkage and deletion. The authenticated admin list, filters and CSV were not exercised against the preview app. |
| 11 | FAIL, blocked | Local browser requests excluded fixture contact details from URLs. Worker fixture verified contact-shaped text was removed from the alert. Full live logs and delivery were not verified. |

The app code stays on the local concierge branch behind `CONCIERGE_ENABLED`. The app requires its own preview-only Supabase credentials, Termii credentials and a preview Auth Send SMS hook for returning users. Set the internal destination via `CONCIERGE_ALERT_EMAIL` and use a preview-only `CONCIERGE_APP_URL`. The concierge results show data sources captured by the new workflow. Previously owner-linked searches are available in People and have no historical concierge SLA. Location prefill uses an existing device-approved area label when available, with manual entry available for guests who have no saved label.

The local production build, TypeScript, and focused lint passed. The unit run finished with 88 passes and 13 skips. A local Chromium fixture covered the guest form, consent refusal, both callback messages, SMS outage, change-number flow, source attribution, URL hygiene and stubbed returning-user navigation. No app deployment was connected to the preview. Synthetic SQL fixtures were rolled back. The preview was paused and verified `INACTIVE`.

## Schema-only repair and retest on 4 December 2026

The archive checksum matched and its table of contents had zero table-data entries. The repair restored the application schemas to the same preview, then replayed the account-deletion and concierge migrations. Supabase-managed Auth and Storage schemas stayed in place. The restore reattached the app's Auth profile trigger and restored `pg_trgm` to the live `public` schema. The old preview schema was retained with access revoked for the API roles. The connector cannot change default grants for the managed `supabase_admin` role in the replacement schema. The restore kept the archived explicit object grants and the defaults set by `postgres`.

The replay restored `public.users.id` as `bigint`. The rollback-only SQL checks passed for initial jobs, reminder timing, deduplication, source attribution, the rate counter, erasure, and ordinary-patient versus authorised-admin visibility. Anonymous REST was denied for all 28 read and write probes. There were zero Auth users, profiles, guest contacts, requests, alert jobs or notification deliveries afterward.

The full unit run passed with 432 passes and 18 skips. TypeScript and the local browser fixture passed. Check 7 passes on the repaired preview. The other ten live checks are blocked. The configured preview URL and public key work, but the local app returned 503 for guest search with its server key unset. Phone Auth is disabled on the preview. Resend lists `askstocmed.com` as verified and displays an unpaid invoice banner. The local sender and Resend key were unset, so no test alert was sent. Production was untouched.

The repaired preview was paused and verified `INACTIVE` again. Supabase still displays `MIGRATIONS_FAILED` for its original automated replay, separate from the manual restore and tests recorded here.

## Credentialed preview run on 4 December 2026

The preview service key authenticated against the repaired database. The local Next.js app used the preview and the Resend sending key. It used `concierge@askstocmed.com` as the sender and the approved internal recipient. The guest OTP transport was a loopback Termii emulator restricted to fixture numbers. It sent no SMS. Two sandbox-only Lagos schedule changes tested the service-hours switch and made the reminder eligible immediately after verifying its original 15-minute offset.

| # | Result | Evidence |
| --- | --- | --- |
| 1 | PASS | Browser completed guest form and OTP and found the synthetic pharmacy's available item in the preview database. |
| 2 | PASS | Browser showed the refusal without submitting. Direct app request with consent false returned 400. |
| 3 | PASS | Browser verified both Lagos callback messages using the normal preview schedule and a temporary test window. |
| 4 | PASS | The out-of-hours no-results request stayed New and created one initial delivery. Resend showed Delivered. |
| 5 | PASS | The queued reminder was 15 minutes before SLA. Cron offered it once when eligible, then zero on rerun. Resend showed Delivered. |
| 6 | FAIL | Hosted returning-code request returned 503. Preview Phone Auth is disabled. The dashboard required Twilio account, token, and message-service credentials even with one fixed test number. No setting was persisted. |
| 7 | PASS | All 28 anonymous REST probes were denied for read, insert, update and delete across the seven private tables. |
| 8 | PASS | The fourth code request for a phone and the 31st search for one IP returned 429. |
| 9 | PASS | The browser submitted `?src=luth_opd` and the preview stored `luth_opd` on the request. |
| 10 | PASS | Authenticated admin exercised list, filters, queue, People, status changes, call logging and CSV. Anonymous CSV returned 401. |
| 11 | PASS | Guest/admin request URLs, local server logs and delivered alert text contained no fixture contact details. Only admin Call and WhatsApp hrefs contained a fixture phone. |

Resend marked three emails Delivered, one initial alert for each of the two distinct no-results fixtures and one SLA reminder. The three provider message bodies had no phone or email. The cleanup returned zero test rows in Auth, profiles, catalogue, stock, contacts, searches, jobs, rate windows, OTP challenges, stock checks and notification deliveries. The six service days were restored. Production was untouched.

After cleanup the preview was paused and verified `INACTIVE`.
