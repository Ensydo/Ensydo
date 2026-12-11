---
title: Calendar links (ICS)
description: Where Google, Outlook, iCloud, Proton, Fastmail and Nextcloud show a calendar's subscription link, and how to add it to Ensydo.
order: 4.5
---

Ensydo shows your other calendars next to your tasks by their **subscription link**: an address
ending in `.ics` or starting with `webcal://`. Ensydo only reads it (you can't change events from
Ensydo) and fetches it again every hour or two while Ensydo is open.

Most calendar services make that link in their sharing settings. Anyone who has the link can see
the calendar, so keep it to yourself, and pick the least detail you need where the service lets
you choose.

## Adding a link to Ensydo

1. **Copy the link** from your calendar service (below).
2. In Ensydo, open **Settings › Calendars** and choose **Add calendar**.
3. Paste it under **Calendar link (ICS)**. A `webcal://` link works as it is.
4. Fill in **Name** and **Colour** if you like, then **Add calendar**. Ensydo checks the link
   and shows the calendar right away.

In a browser, the link goes through Ensydo's server, which passes the calendar on without keeping
it; the Android and desktop apps fetch it themselves ([Calendar](/guide/calendar/) has the details).
Calendars need an account: they sync to your other devices like your lists.

## Google Calendar

Google gives each of your calendars a private link. On a computer:

1. Open Google Calendar, then **Settings** (the cog at the top right) › **Settings**.
2. On the left, under **Settings for my calendars**, click the calendar.
3. Click **Integrate calendar**.
4. Copy the link under **Secret address in iCal format**.

Google: “Only you should know the secret address.” If someone else got it, **Reset** it there and add
the new link to Ensydo. With a work or school account, the address can be missing when your
administrator doesn't allow sharing.

A calendar you made public also has a **Public address in iCal format** on the same page; it only
works while the calendar is public.

## Outlook and Microsoft 365

Outlook.com, Outlook on the web and the new Outlook publish a calendar like this:

1. In the calendar, open **Settings** › **Calendar** › **Shared calendars**.
2. Under **Publish a calendar**, choose the calendar and how much people may see.
3. Select **Publish**. Two links appear: HTML and ICS.
4. Copy the **ICS** link. (The HTML link only opens the calendar in a browser.)

To take the link back, **Unpublish** the calendar there; publishing it again gives a new link. In
some work accounts publishing is turned off by the administrator.

## Apple iCloud

A calendar gets a link once it's a **public calendar**. On iCloud.com (on a computer or tablet):

1. Open icloud.com/calendar and sign in.
2. Point at the calendar in the sidebar and select the **Calendar Information** button next to it.
3. Turn on **Public Calendar**.
4. Select **Copy**.

On an iPhone or iPad: the Calendar app › **Calendars** › the **Info** button next to the iCloud
calendar › turn on **Public Calendar** › **Share Link**, and send the link to yourself or copy it.

Apple: a public calendar can be viewed by anyone who has the link, not only the people you share it
with. To stop, turn **Public Calendar** off again.

## Proton Calendar

Proton shares a calendar by link in the web app (calendar.proton.me) with a paid plan:

1. Open **Settings** › **All settings** › **Calendars** and select the calendar.
2. Under **Share with anyone**, select **Create link**.
3. Choose **Limited view** (only when you're busy) or **Full view** (titles, descriptions,
   participants, locations).
4. Select **Copy link**.

Proton notes that a link is less private than sharing with Proton users: with Full view, the key to
read the calendar comes with the link. Changes can take up to 8 hours to show in other apps. To take
a link back, open **Actions** › **Delete link** beside it. If a Proton calendar stops updating,
Proton suggests making a new link, adding that one, and deleting the old one.

## Fastmail

1. Open **Settings** › **Calendars** and click the calendar.
2. Under **Publish**, turn on **Full event details** or **Free/busy information** (only when you're
   busy, no details).
3. Copy the link that appears, then **Save**: the link works from then on.

**Reset URL** on the same page gives the calendar a new link; turning publishing off stops it.

## Nextcloud

1. In the Calendar app, open the calendar's **⋯** menu in the sidebar and choose **Edit and share
   calendar**.
2. Click **+** next to **Share link**.
3. In the **⋯** menu next to the link, choose **Copy subscription link**.

Use **Copy subscription link**, not the others: **Copy public link** opens a web page, the
**internal link** needs your Nextcloud login, and **Export** downloads a one-time copy that never
updates. **Delete share link** in the same menu takes the link back.

## Other calendars

Look for “Subscribe”, “Publish”, “Share via link”, “iCal” or “ICS” in the calendar's settings.
Holiday, sports and school calendars often have such a link on their website too. A link that
needs you to sign in won't work: Ensydo can only read links that open without a login.

## If something goes wrong

- **“That link doesn't return a calendar.”** You probably copied a web page's link (Outlook's HTML
  link, Nextcloud's public link). Copy the ICS or subscription link instead.
- **“The calendar's host refused (HTTP 401).”** (or 403) The link needs a login, or it was reset or
  unpublished. Make a new link and add that one.
- **Events don't change:** Ensydo fetches every hour or two while it's open; open the calendar in
  **Settings › Calendars** and choose **Refresh now** to fetch at once. Some services also update
  their links more slowly (Proton up to 8 hours).
