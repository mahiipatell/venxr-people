// Company tab (design: E10): the org chart, people, badges and policies in one place.
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { Icon, TopBar, type IconName } from "../components/kit";

function Tile({ to, icon, title, sub, badge, tint }: { to: string; icon: IconName; title: string; sub: string; badge?: string; tint?: string }) {
  return (
    <Link to={to} className="li" style={{ padding: 16, gap: 16 }}>
      <span className={`sq ${tint ?? ""}`}><Icon name={icon} /></span>
      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b">{title}</span><span className="s">{sub}</span></span>
      {badge && <span className="st lil">{badge}</span>}
      <Icon name="next" />
    </Link>
  );
}

export default function Company() {
  const me = useMe();
  const policies = useQuery({ queryKey: ["policies"], queryFn: () => api<{ policies: any[] }>("/policies") });
  const feed = useQuery({ queryKey: ["badges", "feed"], queryFn: () => api<{ items: any[] }>("/badges/feed") });
  const unread = (policies.data?.policies ?? []).filter((p) => !p.acked).length;
  const latest = feed.data?.items?.[0];
  return (
    <>
      <TopBar title="Company" sub="Venxr" />
      <main className="bd pb">
        <div className="list">
          <Tile to="/org" icon="users" title="Org chart" sub="Who reports to whom" />
          <Tile to="/people" icon="search" title="People" sub="Find anyone, see their profile" />
          <Tile to="/badges" icon="star" title="Badges" sub={latest ? `Latest: ${latest.badgeName} to ${latest.userName}` : "Recognition feed, nominate a peer"} tint="lil" />
          <Tile to="/policies" icon="file" title="Policies" sub="Leave, WFH, conduct and more" badge={unread ? `${unread} new` : undefined} />
          <Tile to="/goals" icon="target" title="My goals" sub="Goals, progress and your review" tint="ok" />
          {(me.isManager || me.isHR) && <Tile to="/team/reviews" icon="star" title="Team goals and reviews" sub="Agree goals, rate your reports" tint="wait" />}
        </div>
      </main>
    </>
  );
}

export function HowToStart() {
  return (
    <>
      <TopBar title="How to start" back />
      <main className="bd pb">
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">1. Check in every day</h2>
          <p className="p">On Home, tap <b>Check in</b> inside the office. The first time, allow location: it's read only when you tap Check in or Check out. Tap <b>Check out</b> when you finish; you can check out anywhere.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">2. Wednesdays are WFH</h2>
          <p className="p">Every Wednesday you can check in from anywhere, no request needed. Need to be in office on a Wednesday? Swap it for another day that week under <b>Request WFH → Swap Wed</b>.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">3. Leave</h2>
          <p className="p">You get 2 earned leaves on the 1st of each month (24 a year; 1 a month on probation or as an intern). Leave of 3 or more days needs a week's notice. Half days (10:00–2:30 or 2:30–7:00) are for earned leave only. Tap <b>Apply leave</b> on Home.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">4. Extended WFH and Women Wellness</h2>
          <p className="p"><b>Extended WFH</b> is one stretch, asked a week ahead, approved by your manager (7 working days until 31 March 2027). <b>Women Wellness WFH</b>: up to 2 days a month, on the day itself, no approval; your manager only hears that you're working from home.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">5. Who approves</h2>
          <p className="p">Requests go to your manager. If they're on leave, it goes to whoever covers for them. Track everything under <b>Requests</b>; you'll get a notification when it's decided.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">6. Something wrong?</h2>
          <p className="p">No login code: check Junk. Outside the office radius: step near a window and retry. Forgot to check out: the app asks you the next morning. Anything else: <b>Menu → Report a problem</b>.</p>
        </section>
      </main>
    </>
  );
}
