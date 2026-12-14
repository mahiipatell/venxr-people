// The public demo build (VITE_DEMO=1): a fictional company, one-click logins, a guided tour.
export const DEMO = import.meta.env.VITE_DEMO === "1";
export const DEMO_COMPANY = "Lumora Labs";
/** The middle of the fictional office, used instead of real GPS in the demo. */
export const DEMO_SPOT = { lat: 18.559, lng: 73.7868, accuracy: 12 };
