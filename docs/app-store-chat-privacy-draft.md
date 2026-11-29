# StocMed App Privacy draft for the consent build

App record 6839590124 · iOS bundle com.askstocmed.patient

## Proposed App Privacy answers

Apple's App Privacy questionnaire describes the whole iOS app and its partners.
Optional sharing with Anthropic is covered by the questionnaire. The public
privacy policy and the in-chat control identify Anthropic by name.

| App Privacy data type | Linked to identity | Proposed purposes and evidence |
| --- | --- | --- |
| Name, email address, phone number | Yes | App Functionality for profiles, sign-in, account support, or opted-in service messages. Review Developer's Advertising or Marketing separately for any email or SMS address used for opted-in promotional messages. |
| User ID | Yes | App Functionality for account access, ownership, and user preferences. |
| Coarse location | Yes | App Functionality for patient profile area and saved medicine-search location. |
| Search history | Yes | App Functionality for personal history. Verify the Analytics purpose for the separately aggregated demand pipeline. |
| Other user content | Yes where held under the account | App Functionality for free-form text, PDF attachments, and optional AI replies and safety classification. |
| Health | Yes where held under the account | App Functionality for prescription workflows and health details a person chooses to enter in chat. |
| Photos or videos | Yes where held under the account | App Functionality for prescription images. |

These categories are already selected in the unpublished App Privacy draft.
The code checked for this update does not attach account IDs, prior chat
messages, GPS coordinates, or prescription files to Anthropic requests. The
current free-text message may identify someone if the person includes personal
details. Use the existing linked categories above where StocMed holds the data
under an account. The AI sharing change serves App Functionality. The proposed
tracking answer is No, subject to verification of production service providers'
configuration and any advertising, measurement, or data-broker use.

Check these before publishing the label:

- The app obtains precise coordinates only after a user requests nearby search.
  Coordinates go to the StocMed search endpoint. Its search-history write
  discards the coordinate fields. Check whether hosting, diagnostics, reverse
  geocoding, or other providers retain precise coordinates or full request URLs
  beyond fulfilling the request. If they do, include Precise Location, with
  verified linkage and purposes.
- Confirm provider collection of crash, performance, or other diagnostic data,
  product interactions, or contact data from in-app support. Use Apple's
  definitions and optional disclosure criteria for each purpose. Verify
  analytics, notifications, and marketing separately.
- Confirm the deployed Anthropic API workspace, actual model settings, provider
  terms, processing region or transfer safeguards, retention for text and
  replies, and contractual data-use or training settings. Keep any signed
  agreement and secrets in the owner's vault. The public copy should only
  describe the confirmed arrangement.

## Privacy policy and terms release inputs

- Confirm the exact registered data controller name and CAC registration
  number, registered business address, privacy inbox, monitored support
  email and phone, and the policy effective date. Use the same details in
  the web and iOS copies.
- Confirm the minimum age and the procedure for underage accounts. App Store
  Connect currently shows Apple's calculated 16+ rating. Align the age
  override if the terms set a higher minimum.
- Approve the search-history and chat retention periods and verify when the
  production purge runs. Search history has a 365-day database expiry in git.
  Confirm the actual deletion schedule and any legacy chat records before
  publishing a deadline. Prescription retention remains 1,830 days from
  submission under the existing policy.
- Provide approved language for liability and dispute resolution and confirm
  the pharmacy commercial terms or which document governs them.
- Provide the App Review contact's first and last name, monitored email and
  phone, and confirm whether StocMed has rights to display third-party
  pharmacy content and any catalogue assets used in the submitted app.

## Release order

Deploy the version-aware server gate with the web control before distributing
the updated iOS build. Older clients omit the consent acknowledgement and
will use built-in checks and ordinary medicine results. Check the deployed
web and the new iOS build with fictional text before selecting a review
build. Update and publish the App Privacy label only after its answers and
the public policy have been verified.

## Draft App Review note

In Chat search, the Optional AI replies control is off by default. Send a
medicine search with sharing off to see that search is still available. Tap
Allow sharing with Anthropic to enable sharing for this chat view. Only the
current query may be sent for AI safety checks and replies. Tap Stop sharing
with Anthropic to withdraw consent for later requests, or leave and reopen
chat to return to the default. Use fictional text with the reviewer login.

## References

- [Apple App Review Guidelines §5.1.2(i)](https://developer.apple.com/app-store/review/guidelines/#data-use-and-sharing)
- [Apple App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/)
- [Anthropic commercial API zero-data-retention scope](https://privacy.claude.com/en/articles/8956058-i-have-a-zero-data-retention-agreement-with-anthropic-what-products-does-it-apply-to)
