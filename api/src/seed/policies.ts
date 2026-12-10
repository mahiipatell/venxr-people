// Generalised HR policies, seeded so the policy centre isn't empty on day one.
// Each is marked as a template for Venxr HR to review and replace.

const NOTE = "> **Template.** Venxr HR will review and confirm this policy.\n\n";

export const POLICIES: { slug: string; title: string; category: string; body: string }[] = [
  {
    slug: "leave-policy",
    title: "Leave policy",
    category: "Time off",
    body:
      NOTE +
      `## Your leave balance
- Casual and sick leave share **one balance**.
- You earn **2 days on the 1st of every month**, or **1 day a month during probation**.
- The leave year runs from **1 April to 31 March**.
- Unused days keep adding up through the year. On 1 April, up to **3 unused days** carry into the new year; the rest lapse.
- If you join mid-year, you start earning from your joining month. Joining in May gives 22 days for that year.

## Applying
- Apply in Venxr People. Your direct manager approves; if they're on leave, their manager does, then HR.
- **Casual leave** needs **7 calendar days' notice** and can be at most 3 days in one request.
- **Sick leave** needs no notice and can be applied for up to 3 days after you return.
- Sick leave of **more than 3 days in a row** needs a medical certificate, uploaded in the app within 2 days.
- Half days are allowed for casual and sick leave and count as 0.5.
- Saturdays, Sundays and public holidays inside your leave are not deducted.
- Your balance drops only when leave is approved. Pending leave is held so it can't be spent twice.
- You can cancel a pending request at any time, or an approved one before it starts.`,
  },
  {
    slug: "wfh-policy",
    title: "Work from home, women's health days and On duty",
    category: "Time off",
    body:
      NOTE +
      `## Work from home
- Up to **2 WFH days per calendar month**, approved by your manager.
- Request in the app with a short reason. Same-day requests are allowed.
- On an approved day, check in and out from home in the app as usual.

## Women's health days
- Employees whose gender is set to Female get **2 extra WFH days a month** for menstrual health.
- They are **approved automatically**. No reason is needed and your manager is not asked.
- Your manager and team see only "WFH". Only you and HR can see the reason.
- Unused days expire at the end of each month.

## On duty
- For travel or client meetings away from any office. Your manager approves.
- On an approved day, you can check in from wherever you are.

Only one request per day: leave, WFH or On duty.`,
  },
  {
    slug: "attendance-policy",
    title: "Attendance and working hours",
    category: "Attendance",
    body:
      NOTE +
      `## Checking in and out
- Check in when you start work and check out when you finish, in Venxr People.
- At the office or a client site, check-in works within about 100 m of the location.
- Check-out works from anywhere. Several check-ins in one day add up.
- Working days are Monday to Friday, excluding public holidays.

## Missed check-outs
- If you forget to check out, the day becomes **Incomplete** 16 hours after check-in and counts 0 minutes.
- The app asks you for your real check-out time the next time you open it. Report it **within 3 days**.
- HR reviews it and the day shows "Corrected by HR".`,
  },
  {
    slug: "location-privacy",
    title: "Location privacy notice",
    category: "Privacy",
    body:
      NOTE +
      `## What we collect
- Your location (latitude, longitude and GPS accuracy) **only at the moment you tap Check in or Check out**.
- Never in the background, and never between check-in and check-out.

## Who can see it
- You, your managers in your reporting line, and HR.

## Why
- To confirm attendance at the office or a client site, and to count your working hours.

## Your choice
- You give consent once, in the app, before your first check-in. If you turn location off on your phone, check-in is not possible; contact HR if you can't use location.`,
  },
  {
    slug: "code-of-conduct",
    title: "Code of conduct",
    category: "Conduct",
    body:
      NOTE +
      `- Treat colleagues, clients and partners with respect. Harassment and discrimination are not tolerated.
- Keep client and company information confidential, during and after your time at Venxr.
- Declare any conflict of interest to your manager or HR.
- Use company devices, accounts and data only for work, and keep passwords private.
- Report concerns to your manager or HR. No one will face retaliation for raising a concern in good faith.`,
  },
  {
    slug: "posh-policy",
    title: "Prevention of sexual harassment (POSH)",
    category: "Conduct",
    body:
      NOTE +
      `- Venxr is committed to a workplace free of sexual harassment, in line with the Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013.
- An **Internal Committee (IC)** receives and investigates complaints. HR will publish the members' names and contacts.
- A complaint can be made in writing to any IC member, ideally within 3 months of the incident.
- Complaints are handled confidentially, and retaliation against anyone who complains or helps an inquiry is itself misconduct.`,
  },
  {
    slug: "expense-policy",
    title: "Expense reimbursement",
    category: "Money",
    body:
      NOTE +
      `- Eligible: work travel, client meetings, and approved small purchases.
- Keep a receipt for every claim.
- Submit claims within **30 days** of spending.
- Your manager approves, then Finance pays.
- Expense claims will move into Venxr People in a later release; until then, follow HR's current process.`,
  },
];
