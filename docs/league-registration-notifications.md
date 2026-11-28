# Oz League registration notifications

New `league_registrations` inserts create a private organiser notification to
**flywithcruza@gmail.com**. A transition to approved creates a separate welcome
email for the competitor's confirmed Auth email address. The
`oz-league-registration-email` cron job dispatches one due email each minute via
Resend. No browser changes are needed. Existing approvals are not backfilled.
Repeated approval clicks do not send duplicates: one welcome per registration.

## Activate

1. In Resend, create a **Sending access** API key for Oz League notifications.
2. In this Supabase project's **Vault**, save the key as a secret named
   `oz_league_resend_api_key`. Never put it in source, a `VITE_` variable or chat.
3. Check the cron job, then send a clearly labelled test notification and inspect
   Resend's delivery status. Provider acceptance alone does not prove inbox delivery.

The initial sender is `Oz League <onboarding@resend.dev>`, which Resend restricts
to the Resend account owner's email. This matches the requested sole recipient.
For a branded sender or other recipients, verify a domain in Resend first and
update the private approval sender configuration. The competitor's address is
read from the confirmed Auth account, not the registration form.

## Enable competitor approval emails

Approval delivery starts **disabled** while waiting for sender verification.
The welcome copy encourages the first upload, explains the open round dates and
review process, and offers optional remote coaching at **A$20 per track**.
Replies go to flywithcruza@gmail.com. No payment or app access is granted.

1. Add flywithcruza.com (or a sending subdomain) in Resend Domains and add the
   supplied sending-verification DNS records. Website HTTPS does not verify email.
   Leave unrelated website and existing email records intact.
2. Once Resend shows the sender domain Verified, configure a sender on that domain
   in `league_private.registration_email_settings` and enable approvals.
3. For queued welcome rows that have **never been attempted**, update only their
   payload's `from` field to that verified sender if it differs from the default.
   Never change a payload after an attempt: Resend idempotency requires stability.
4. Send a clearly labelled preview to the organiser and confirm delivery. Test
   the approval queue using rollback tests before enabling real recipients.

Example configuration after verifying flywithcruza.com:

```sql
begin;
update league_private.registration_email_settings
set approval_sender='Oz League <ozleague@flywithcruza.com>', approvals_enabled=true
where singleton;
update league_private.registration_notifications
set payload=jsonb_set(payload,'{from}',to_jsonb('Oz League <ozleague@flywithcruza.com>'::text))
where kind='competitor_approved' and attempts=0 and accepted_at is null;
commit;
```

Approval emails queued while disabled consume no delivery attempts. The worker
checks that registration is still approved before sending a welcome. A revoked
approval is stopped for review. Re-approval does not create another welcome.

## Delivery and security

- Registration commits without calling an external service. A missing key leaves
  requests queued without consuming attempts. Rejected provider credentials or
  invalid configuration stop the affected email for operator review.
- Temporary failures retry with backoff, up to eight attempts. Each email has an
  immutable payload and a stable Resend idempotency key. Ambiguous deliveries
  stop after 23 hours, inside Resend's 24-hour idempotency window, to avoid duplicates.
- The queue and functions have no anonymous, authenticated or service-role grants.
  The narrowly scoped insert trigger runs with owner privileges; delivery runs
  as postgres through Cron. Queue contents are not part of the public API.
- Delivery uses the HTTP extension in the cron worker, with a 10-second timeout.
  No sending credential is placed in pg_net's transport queue. The intermediate
  pg_net implementation was replaced before any key or real email was used;
  its default extension-owned grants could not be revoked by the project role.
- Organiser notifications include name, state council, request time and review
  link. Welcome emails address the approved competitor by name and provide an
  upload link. GPS data, private review notes and other competitors are excluded.
- `accepted_at` means Resend accepted the request, not that Gmail delivered it.
  Check delivery/bounce status in Resend. Keep notifications separate from approval.

Inspect status without reading credentials or message bodies:

```sql
select id, created_at, attempts, accepted_at, last_status, failure
from league_private.registration_notifications
order by created_at desc;
```

Run `tests/leagueRegistrationNotifications.sql` as postgres. It temporarily stubs
the private HTTP transport and rolls back fixtures, placeholder key and stub, so
no test email leaves. Real transport needs a separately labelled test email.
`tests/leagueApprovalEmails.sql` checks the approval RPC, confirmed recipient,
pricing/content, sender gate, deduplication and revocation without sending mail.
The matching local suit-name migration was renamed to its deployed timestamp
after confirming normalized contents were identical; no database history repair.
