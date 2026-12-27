# Read Sip Repeat

A private book club app. The site in `docs/` runs on GitHub Pages at **bookclub.mdhconsulting.co.uk**. Logins, data and photos live in Supabase. There is no build step: edit a file, commit, and the site updates.

## Setting up

### 1. Supabase
1. Create a project at supabase.com. Choose the London region.
2. Open **SQL Editor**, paste in all of `supabase/schema.sql`, and press **Run**. Do this once.
3. Open **Authentication > URL Configuration**. Set the Site URL to `https://bookclub.mdhconsulting.co.uk` and add `https://bookclub.mdhconsulting.co.uk/**` to the redirect URLs.
4. Open **Authentication > Sign In / Providers > Email**. Turn **Confirm email** off until you have done step 4 below. Invite links still keep strangers out.
5. Open **Project Settings > API Keys**. Copy the project URL and the **publishable** key into `docs/js/config.js`. That key is meant to be public. Never add a secret or service_role key to this repository.

### 2. GitHub Pages
1. In the repository, open **Settings > Pages**. Choose **Deploy from a branch**, then `main` and `/docs`.
2. Set the custom domain to `bookclub.mdhconsulting.co.uk`.
3. Where your domain's DNS is managed, add a CNAME record: name `bookclub`, value `eholmes-mdh.github.io`.
4. When the check passes, tick **Enforce HTTPS**. DNS can take up to 24 hours.

### 3. Create your account first
The first person to join becomes the owner, who is always an admin, so sign up before you share the address. The app then asks whether you're taking part. Admins who aren't can manage everything but don't appear in the members list, scores or stats. Then open **Members** and create an invite for each person. Add their email to send the link, or copy it and send it yourself. You can make someone an admin on their invite, or later with **Manage**.

### 4. Email: password resets, sign-in links and meet-up reminders
Supabase's built-in email only reaches people in your Supabase team, so use a free Resend account.

1. At resend.com, add the domain `bookclub.mdhconsulting.co.uk`, then add the DNS records it shows you where your domain is managed. Wait until it says verified.
2. In Resend, create an API key with sending access. Keep it private: it never goes in this repository.
3. In Supabase, open **Authentication > Emails > SMTP Settings** and turn on custom SMTP. Sender `hello@bookclub.mdhconsulting.co.uk`, name `Read Sip Repeat`, host `smtp.resend.com`, port `465`, username `resend`, password: the API key.
4. In Supabase, open **Vault** and add a secret named `resend_api_key` holding the same key.
5. In **SQL Editor**, run all of `supabase/email-reminders.sql`. Members are emailed when a meet-up is planned, cancelled, or its date or place changes (after about five minutes, so quick corrections make one email), then at 9am GMT a week before and the day before. The script is safe to run again when it changes.

## Good to know
- `supabase/upgrade-admins.sql` is only for a database created before admins could opt out. New databases don't need it.
- `supabase/upgrade-settings.sql` adds the admin Settings page to a club created before it. New databases don't need it.
- `supabase/upgrade-extras.sql` adds the date poll, notes, questions, bring list, wine and the rest to a club created before them. New databases don't need it.
- Notes stay hidden until a member has read that far. Discussion questions open on the meet-up date. The database enforces both.
- Reviews and scores stay hidden from other members until the day the club meets for that book (UK time). Admins can change when they open, who plans meet-ups and how long invites last in **Settings**. The database enforces all of it.
- Meet-up photos are in a private store and open through links that expire after an hour. Uploading removes hidden data such as location.
- Uploaded cover pictures are public to anyone who has their web address.
- Book details and covers come from Open Library.
