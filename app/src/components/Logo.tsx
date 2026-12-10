// The Venxr mark (six spokes). Navy on light backgrounds, white with sky spokes on navy.
export function LogoMark({ size = 72, light = false }: { size?: number; light?: boolean }) {
  const ink = light ? "#ffffff" : "#050545";
  const spokes = [90, 150, 210, 270, 330, 30];
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      {spokes.map((a) => {
        const r = (a * Math.PI) / 180;
        return (
          <line key={a} x1="20" y1="20" x2={20 + 15 * Math.cos(r)} y2={20 - 15 * Math.sin(r)} stroke={light ? "#83C2F8" : ink} strokeWidth="3.5" strokeLinecap="round" />
        );
      })}
      <circle cx="20" cy="20" r="3.5" fill={ink} />
    </svg>
  );
}

export function Logo({ light = false, size = 32 }: { light?: boolean; size?: number }) {
  return (
    <span className="r8" style={{ color: light ? "#fff" : "#050545", font: "700 20px/24px var(--jakarta)" }}>
      <LogoMark size={size} light={light} />
      venxr
    </span>
  );
}
