import { describe, expect, it } from "vitest";
import { autoOpeningBalance, balanceForYear, countLeaveDays, creditsForYear } from "./leave";
import { distanceMeters } from "./geo";
import { istDateTime, leaveYearOf, toISTDate } from "./dates";

const noHolidays = new Set<string>();

describe("countLeaveDays", () => {
  it("skips weekends: Friday to Monday is 2 days", () => {
    // 11 Dec 2026 is a Friday, 14 Dec a Monday
    expect(countLeaveDays("2026-12-11", "2026-12-14", "none", noHolidays)).toBe(2);
  });
  it("skips public holidays", () => {
    expect(countLeaveDays("2026-12-24", "2026-12-28", "none", new Set(["2026-12-25"]))).toBe(2);
  });
  it("counts a half day as 0.5", () => {
    expect(countLeaveDays("2026-12-14", "2026-12-14", "first", noHolidays)).toBe(0.5);
  });
  it("gives 0 for a half day on a weekend", () => {
    expect(countLeaveDays("2026-12-12", "2026-12-12", "first", noHolidays)).toBe(0);
  });
});

describe("creditsForYear", () => {
  it("joining in May gives 22 days for the full year (HR's example)", () => {
    expect(
      creditsForYear({ joiningDate: "2026-05-20", probationEndDate: null, leaveYear: 2026, asOf: "2027-03-31" }),
    ).toBe(22);
  });
  it("credits 2 at the start of each month (policy: 24 a year, credited 2 per month)", () => {
    expect(creditsForYear({ joiningDate: "2020-01-01", probationEndDate: null, leaveYear: 2026, asOf: "2026-04-01" })).toBe(2);
    expect(creditsForYear({ joiningDate: "2020-01-01", probationEndDate: null, leaveYear: 2026, asOf: "2026-12-10" })).toBe(18);
    expect(creditsForYear({ joiningDate: "2020-01-01", probationEndDate: null, leaveYear: 2026, asOf: "2027-03-31" })).toBe(24);
  });
  it("interns get 1 a month throughout", () => {
    expect(creditsForYear({ joiningDate: "2026-10-01", probationEndDate: null, leaveYear: 2026, asOf: "2026-12-10", intern: true })).toBe(3);
  });
  it("credits 1 a month during probation, then 2", () => {
    // Joined 1 Oct, probation ends 31 Dec: Oct, Nov, Dec at 1; Jan, Feb, Mar at 2
    expect(
      creditsForYear({ joiningDate: "2026-10-01", probationEndDate: "2026-12-31", leaveYear: 2026, asOf: "2027-03-31" }),
    ).toBe(9);
  });
  it("gives 0 before the joining date", () => {
    expect(creditsForYear({ joiningDate: "2027-01-15", probationEndDate: null, leaveYear: 2026, asOf: "2026-12-10" })).toBe(0);
  });
});

describe("balanceForYear", () => {
  it("carries at most 3 days into April (3 + 2 = 5)", () => {
    const r = balanceForYear({
      joiningDate: "2025-04-01",
      probationEndDate: null,
      leaveYear: 2026,
      asOf: "2026-04-10",
      activity: new Map([[2025, { used: 10, adjustments: 0 }]]),
    });
    expect(r.carriedOver).toBe(3);
    expect(r.balance).toBe(5);
  });
  it("subtracts approved leave and adds HR adjustments", () => {
    const r = balanceForYear({
      joiningDate: "2026-04-01",
      probationEndDate: null,
      leaveYear: 2026,
      asOf: "2026-12-10",
      activity: new Map([[2026, { used: 8, adjustments: -1.5 }]]),
    });
    expect(r.balance).toBe(18 - 8 - 1.5);
  });
});

describe("autoOpeningBalance", () => {
  it("is what has been credited so far: a December joiner has 2, an April joiner 18 by December", () => {
    expect(autoOpeningBalance({ joiningDate: "2026-12-11", probationEndDate: null, today: "2026-12-11" })).toMatchObject({ balance: 2, months: 4 });
    expect(autoOpeningBalance({ joiningDate: "2026-04-01", probationEndDate: null, today: "2026-12-11" }).balance).toBe(18);
    expect(autoOpeningBalance({ joiningDate: "2026-12-01", probationEndDate: null, today: "2026-12-11", intern: true }).balance).toBe(1);
  });
  it("someone from an earlier year gets this year's credit so far plus up to 3 carried over", () => {
    expect(autoOpeningBalance({ joiningDate: "2024-06-01", probationEndDate: null, today: "2026-12-11" }).balance).toBe(21);
  });
});

describe("dates and geo", () => {
  it("uses the April leave year", () => {
    expect(leaveYearOf("2027-03-31")).toBe(2026);
    expect(leaveYearOf("2027-04-01")).toBe(2027);
  });
  it("converts IST times both ways", () => {
    const t = istDateTime("2026-12-10", "09:30");
    expect(t.toISOString()).toBe("2026-12-10T04:00:00.000Z");
    expect(toISTDate(new Date("2026-12-10T19:00:00Z"))).toBe("2026-12-11");
  });
  it("measures distance in metres", () => {
    // About 111 m per 0.001 degree of latitude
    const d = distanceMeters(18.5204, 73.8567, 18.5214, 73.8567);
    expect(d).toBeGreaterThan(110);
    expect(d).toBeLessThan(112);
  });
});
