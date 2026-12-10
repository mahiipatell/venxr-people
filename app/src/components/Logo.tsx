// Placeholder mark until the mentor shares Venxr's logo files: navy on light, white on dark.
export function Logo({ light = false, size = 36 }: { light?: boolean; size?: number }) {
  const ink = light ? "#ffffff" : "#050545";
  const spokes = [90, 150, 210, 270, 330, 30];
  return (
    <div className="flex items-center gap-2">
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
        {spokes.map((a) => {
          const r = (a * Math.PI) / 180;
          return <line key={a} x1="20" y1="20" x2={20 + 15 * Math.cos(r)} y2={20 - 15 * Math.sin(r)} stroke={light ? "#83C2F8" : ink} strokeWidth="3.5" strokeLinecap="round" />;
        })}
        <circle cx="20" cy="20" r="3.5" fill={ink} />
      </svg>
      <span className="font-heading text-xl font-bold" style={{ color: ink }}>
        venxr
      </span>
    </div>
  );
}
