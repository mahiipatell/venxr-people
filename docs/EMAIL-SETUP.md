# Login-code emails without touching DNS (Gmail API)

Microsoft 365 (venxr.tech and venanalytics.io) drops emails from senders it can't verify.
Sending through the **Gmail API** makes each code a real Gmail message, signed by Google, so
it's accepted without any DNS change or Microsoft admin. It runs over HTTPS, so it works on
Render's free plan. Gmail allows about 500 emails a day, which is plenty.

Takes about 10 minutes. You need only a Gmail account.

1. **Pick the sending Gmail.** A new one like `venxrpeople@gmail.com` looks best in inboxes, but yours works too.
2. Open **console.cloud.google.com** (signed in with that Gmail) → project picker → **New project** → name it `Venxr People` → **Create**.
3. **APIs & Services → Library** → search **Gmail API** → **Enable**.
4. **Google Auth Platform** (or "OAuth consent screen") → **Get started**: app name `Venxr People`, your email as support and contact email, Audience **External** → **Create**.
5. **Data access** → **Add or remove scopes** → paste `https://www.googleapis.com/auth/gmail.send` → **Update** → **Save**.
6. **Audience** → **Publish app** → confirm. (In "Testing", the key below stops working after 7 days.)
7. **Clients** → **Create client** → type **Web application** → under Authorized redirect URIs add
   `https://developers.google.com/oauthplayground` → **Create**. Copy the **Client ID** and **Client secret**.
8. Open **developers.google.com/oauthplayground** → gear icon (top right) → tick **Use your own OAuth credentials** → paste the Client ID and secret.
9. In **Step 1**, type `https://www.googleapis.com/auth/gmail.send` in the box → **Authorize APIs** → sign in with the sending Gmail → "Google hasn't verified this app" → **Advanced** → **Go to Venxr People** → **Continue**.
10. **Step 2** → **Exchange authorization code for tokens** → copy the **Refresh token**.
11. **Render** → `venxr-people-api` → **Environment** → add three variables, then **Save changes** (it redeploys in about 2 minutes):
    - `GMAIL_CLIENT_ID` = the Client ID
    - `GMAIL_CLIENT_SECRET` = the Client secret
    - `GMAIL_REFRESH_TOKEN` = the Refresh token
    - `GMAIL_SENDER` = the sending Gmail address (so emails show "Venxr People" as the sender)
12. **Test:** open the app, enter a @venxr.tech email, tap **Email me a code**. The first one may land in **Junk**: mark it **Not junk** so the rest arrive in the inbox.

Render's log line `Login codes are sent by: gmail-api` confirms it's on. Brevo stays configured but unused.
To switch back, delete the three `GMAIL_` variables.
