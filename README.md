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
The first person to join becomes the owner, who is always an admin, so sign up before you share the address. The app then asks whether you're taking part. Admins who aren't can manage everything but don't appear in the members list, scores or stats. Then open **Members** and create an invite link for each person. You can make someone an admin on their invite, or later with **Manage**.

### 4. Email (needed for password resets and email sign-in links)
Supabase's built-in email only reaches people in your Supabase team. To email members, add a sending service under **Authentication > Emails > SMTP Settings**, then turn **Confirm email** back on.

## Good to know
- `supabase/upgrade-admins.sql` is only for a database created before admins could opt out. New databases don't need it.
- Reviews and scores stay hidden from other members until the day the club meets for that book (UK time). The database enforces this.
- Meet-up photos are in a private store and open through links that expire after an hour. Uploading removes hidden data such as location.
- Uploaded cover pictures are public to anyone who has their web address.
- Book details and covers come from Open Library.
