# Sample data

Dummy data for building, demos and UAT rehearsals. **Everyone here is fictional, and none of these email addresses exist.** They work only on a local or staging database with `DEV_SHOW_OTP=true`, where the code is shown on screen instead of emailed.

On a real install, the only account is **`sahil@venxr.tech`** (first super-admin). HR adds everyone else in the app. Loading or clearing the sample never touches Sahil's account. The office pins are placeholders as well. Per the PRD (§11), this data is replaced by real data before go-live.

| File | What it is |
| --- | --- |
| `employees.csv` | A 30-person Venxr with six teams and a real reporting tree, on `@venxr.tech` and `@venanalytics.io` |
| `employees-with-errors.csv` | Upload this in **HR → Employees → Import CSV** to see row-level errors. Good rows still import, and a manager listed lower in the file still links. |
| `employees-1000-loadtest.csv` | 1,000 rows, used to show the 1,000-row import (US2). Use it on a local database only. |

## Load it

```bash
npm run seed:sample -w api         # imports employees.csv and creates about 4 weeks of activity up to today
npm run seed:sample:clear -w api   # removes every sample person and everything linked to them
```

The seed can be run again at any time: it clears the old sample first. All dates are counted from **today**, so the app always looks current. Run it again on the morning of a demo, because yesterday's open check-ins will have turned Incomplete. The script refuses to run when `NODE_ENV=production`.

## Who to log in as

With `DEV_SHOW_OTP=true`, the 6-digit code appears on the login screen.

| Log in as | Role | What you'll see |
| --- | --- | --- |
| `sahil@venxr.tech` | First super-admin (real account) | The admin side on a clean install. With the sample loaded: all approvals in the HR queue, corrections, locations |
| `anjali.deshmukh@venxr.tech` | Super-admin (HR head) | Everything: locations, roles, the HR queue (Omkar has no manager), Rohan's missed check-out, the audit log |
| `sneha.kulkarni@venxr.tech` | HR admin | The HR queue and corrections, but no locations or roles |
| `nikhil.rao@venanalytics.io` | Manager (Engineering) | Siddharth's leave, plus Mahi's WFH, which came to Nikhil because Aditi is on leave today |
| `kavya.pillai@venxr.tech` | Manager (Media Planning) | Dev's 2-day WFH request. Neha's women's health day shows only as "WFH". |
| `neha.agarwal@venxr.tech` | Manager and employee | Aman's 4-day sick leave with an **overdue** medical certificate |
| `karan.singh@venxr.tech` | Manager (Sales) | Yash's pending leave; some sales check-ins at the Mumbai client site |
| `rohan.gupta@venanalytics.io` | Employee | A missed check-out already reported to HR, and a rejected WFH request |
| `arjun.nair@venanalytics.io` | Employee | A +1.5-day HR balance adjustment and past approved leave |
| `lakshmi.krishnan@venanalytics.io` | New intern | First login, which goes into onboarding (status: Invited) |

## Scenarios built in

- **Today** (or the next working day, on weekends and holidays): about 24 people checked in, Sameer on WFH, Neha on women's health WFH, Varun on duty, and Tanvi and Aditi on leave.
- **Approvals:** pending leave, WFH and On duty requests with their managers, a request escalated past a manager on leave, and the shared HR queue.
- **History:** one rejected leave, one rejected WFH, one cancelled leave, and one half-day leave.
- **Missed check-outs:** Rohan's is pending HR review, and Varun's shows "Corrected by HR".
- **Onboarding:** two people are Invited and one is In progress (Zoya), so the HR onboarding counts aren't all "Complete".
- **Locations:** the Pune office and the Mumbai client site are switched on with **sample pins**. Bangalore and Gurgaon stay off. Set the real Pune pin on site in **Settings → Office locations → Use my current position**.

To test GPS check-in on a laptop, override your location in Chrome DevTools (Sensors) to `18.5590, 73.7868`.
