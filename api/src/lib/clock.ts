// The one place the API asks "what time is it?". Tests can stop the clock at a
// fixed moment to check date rules (notice periods, month limits, missed check-outs).
import { toISTDate } from "@venxr/shared";

let fixed: Date | null = null;

export const now = () => (fixed ? new Date(fixed) : new Date());
export const todayIST = () => toISTDate(now());

/** Tests only: freeze the clock at `instant`, or pass null to use real time again. */
export function setNow(instant: Date | null) {
  fixed = instant;
}
