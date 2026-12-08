# Copperline Business Suite — Supabase-connected package

This package contains the Copperline frontend and a Supabase backend foundation for authenticated cloud sync, private client photos, expiring client portal links, and server-side email delivery.

## What is included

- Existing Copperline dashboard, clients, projects, quotes/payments, tasks, calendar, contracts and settings UI.
- Email delivery through a Supabase Edge Function and Resend (server-side secret only).
- Supabase Auth sign-in and account creation. Each new account receives its own private business workspace.
- Cloud persistence of the existing Copperline data model (`business_state.payload`) with organization-level RLS.
- Private `client-photos` Storage bucket and client-photo metadata table. Client gallery uploads use authenticated private storage and signed URLs.
- Secure customer portal links using 256-bit random tokens; only SHA-256 token hashes are stored. Links expire, can be revoked, and return a limited read-only snapshot.
- Portal access audit log.
- Local JSON backup/restore retained.

## Important: create the Supabase project first

You must create the project in your own Supabase account. This ZIP cannot create a project or accept your private credentials on your behalf.

1. Go to https://supabase.com/dashboard and create a new project.
2. Save the database password somewhere private. Do not put it in this repository.
3. In **Project Settings → API**, copy the Project URL and the **anon/publishable** key.
4. Open `config.js` and `portal-config.js` in this package. Replace the two placeholders in each file:
   - `https://YOUR-PROJECT.supabase.co`
   - `YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY`
5. Do not put the `service_role` key in either browser file. It is secret and must only be configured as an Edge Function secret.

The public anon/publishable key is expected to be visible in a browser. The database is protected by Row Level Security policies in the included migration.

## Apply the database migration

In the Supabase Dashboard, open **SQL Editor → New query**. Copy and run the complete file:

`supabase/migrations/202612080001_copperline_core.sql`

This creates the organization tables, cloud state, photo metadata, portal-link records, access logs, RLS policies, and private Storage bucket. The auth trigger creates a separate organization when a user signs up.

In **Authentication → Providers → Email**, enable Email. For the simplest first-time setup, you may turn off email confirmation while testing; for production, keep confirmation enabled and configure your email templates/SMTP. Do not disable password security.

## Deploy the Edge Functions

Install the Supabase CLI and sign in:

```bash
npm install --global supabase
supabase login
```

From this extracted package folder, link the project (replace the placeholder with your Supabase project reference):

```bash
supabase link --project-ref YOUR_PROJECT_REF
```

Set the function secrets. Use the URL and anon key from Project Settings → API. The service-role key is available in the same API settings area; keep it secret. `PORTAL_BASE_URL` must be the exact public URL of your deployed `portal.html` page, including the repository path:

```bash
supabase secrets set \
  SUPABASE_URL="https://YOUR-PROJECT.supabase.co" \
  SUPABASE_ANON_KEY="YOUR_ANON_OR_PUBLISHABLE_KEY" \
  SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY" \
  ALLOWED_ORIGIN="https://YOUR-USERNAME.github.io" \
  PORTAL_BASE_URL="https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/portal.html"
```

Deploy the functions:

```bash
supabase functions deploy issue-client-link
supabase functions deploy read-client-portal
supabase functions deploy revoke-client-link
supabase functions deploy send-email
```

`issue-client-link`, `revoke-client-link`, and `send-email` require a signed-in user. `read-client-portal` is public by design but only accepts a high-entropy, expiring, non-revoked token.

## Configure email delivery (optional)

1. Create a Resend account and verify a sending domain/address.
2. Add these secrets:

```bash
supabase secrets set RESEND_API_KEY="re_your_key" VERIFIED_FROM_EMAIL="Copperline <billing@your-verified-domain.com>"
```

3. Redeploy the email function:

```bash
supabase functions deploy send-email
```

Email sending will not work until the Resend key and verified sender are configured. The app logs the message after the function accepts it; provider acceptance is not a guarantee that the recipient opened or read it.

## Publish the website with GitHub Pages

Upload the package contents to the root of your existing Copperline repository. Keep the `supabase/` folder in the repository for deployment and source control. The root must contain at least:

- `index.html`
- `app.js`
- `styles.css`
- `config.js`
- `cloud.js`
- `portal.html`
- `portal-config.js`

Then open **GitHub → Repository Settings → Pages**, select the `main` branch and `/ (root)`, and save. Wait for GitHub Pages to publish the site.

## First sign-in and moving existing local data

1. Open the deployed Copperline site.
2. Create your account using **Create account**. The database trigger creates your private workspace.
3. Confirm your email if confirmation is enabled, then sign in.
4. The app will upload existing local Copperline records to the new cloud workspace if that workspace is empty. If cloud data already exists, cloud data is loaded instead.
5. Check your clients, projects, quotes and settings before continuing to work. Keep a JSON backup in case you need to restore.

The current data layer syncs the existing Copperline records as one organization-scoped JSON payload. It is suitable for this single-business application and keeps compatibility with the existing backup shape. If multiple staff members edit the same records at the same time, the most recent save may replace an earlier save; a future version should move to per-record tables and conflict-aware synchronization before heavy team use.

## Client photos and privacy

When signed in, new gallery uploads are compressed in the browser and stored in the private Supabase Storage bucket. The browser receives short-lived signed URLs for viewing. Storage paths are organization-scoped and access is checked against organization membership. Photo metadata is stored in `client_photos`.

The current JSON backup export still captures photos stored locally in the browser's legacy IndexedDB store. Cloud-stored photos are retained in Supabase and are not embedded into the JSON export. Do not delete the Supabase project or the `client-photos` bucket if you need those cloud photos.

## Client portal behavior

The admin portal page can create links for a client overview or a selected project, choose 1/7/14/30-day expiry, list links, and revoke active links. The public portal displays only the snapshot returned by the validation function. The link is a bearer credential: anyone who receives it can view the published snapshot until expiry or revocation. Only publish information appropriate for the customer. The current snapshot deliberately excludes internal notes and financial records.

The portal currently publishes project title/status/progress and customer appointments. Milestones/latest update are supported by the Edge Function payload but are not yet exposed as editable publishing controls in the UI.

## Security checklist before real customer use

- Use a strong unique password and enable email confirmation.
- Configure a verified email sender and production SMTP for Supabase Auth.
- Restrict `ALLOWED_ORIGIN` to your actual GitHub Pages origin.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, Resend API key and database password out of GitHub and all browser files.
- Use HTTPS only; GitHub Pages provides HTTPS by default.
- Test a second account and confirm it cannot see the first account's business state or photos.
- Keep periodic backups. Protect exported JSON files because they contain customer information.
- Consider adding MFA, account recovery, invitation-based staff membership, payment-provider integration, rate limiting and retention controls before expanding to a team or processing regulated/highly sensitive information.

## Troubleshooting

- **Sign-in screen never accepts credentials:** check Email provider settings and whether email confirmation is pending.
- **Cloud sync errors:** verify `config.js`, the migration, and that the signed-in user has an `organization_members` row.
- **Photo upload denied:** verify the migration created the private `client-photos` bucket and storage policies, and that the browser is signed in.
- **Portal link cannot be generated:** verify the three portal functions are deployed, `PORTAL_BASE_URL` is exact, and the account is an owner/admin.
- **Portal page says not configured:** verify `portal-config.js` has the same public project URL and anon/publishable key as `config.js`.
- **Email send fails:** verify Resend sender/domain and `RESEND_API_KEY` / `VERIFIED_FROM_EMAIL` secrets.

This is a deployable starter backend package, not a hosted service. The project still needs to be created and configured in your Supabase account using the steps above.
