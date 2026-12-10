// The Venxr component kit. Every screen is built from these, so a design change
// made here (or in the theme tokens) reaches the whole app at once.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2, X } from "lucide-react";
import { fileUrl } from "../lib/api";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "danger" | "ghost" | "light";

export function Button({
  variant = "primary",
  loading,
  full,
  size = "md",
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; full?: boolean; size?: "sm" | "md" | "lg" }) {
  const styles: Record<Variant, string> = {
    primary: "bg-navy text-white border border-navy active:bg-[#14146a]",
    secondary: "bg-white text-navy border border-periwinkle active:bg-lavender",
    danger: "bg-white text-navy border border-coral active:bg-coral/10",
    ghost: "bg-transparent text-navy border border-transparent active:bg-lavender",
    light: "bg-white text-navy border border-white active:bg-lavender",
  };
  const sizes = { sm: "h-9 px-4 text-sm", md: "h-12 px-6 text-[15px]", lg: "h-14 px-8 text-base" };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-full font-bold transition-colors select-none",
        "disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky",
        styles[variant],
        sizes[size],
        full && "w-full",
        className,
      )}
    >
      {loading && <Loader2 size={18} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      className={cx("block w-full text-left rounded-2xl bg-white border border-lavender p-4", onClick && "active:bg-lavender/50", className)}
    >
      {children}
    </Tag>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  approved: { label: "Approved", cls: "bg-emerald text-navy" },
  pending: { label: "Pending", cls: "bg-amber text-navy" },
  rejected: { label: "Rejected", cls: "bg-coral text-navy" },
  cancelled: { label: "Cancelled", cls: "bg-lavender text-navy" },
  open: { label: "Working", cls: "bg-emerald text-navy" },
  closed: { label: "Done", cls: "bg-lavender text-navy" },
  incomplete: { label: "Incomplete", cls: "bg-coral text-navy" },
  corrected: { label: "Corrected by HR", cls: "bg-periwinkle text-navy" },
};

/** Status is always a colour plus a word, never colour alone. */
export function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "bg-lavender text-navy" };
  return <span className={cx("inline-flex items-center rounded-full px-3 py-0.5 text-xs font-medium", s.cls)}>{s.label}</span>;
}

export function Chip({ children, tone = "lavender" }: { children: ReactNode; tone?: "lavender" | "periwinkle" | "lilac" | "emerald" | "amber" | "coral" | "sky" }) {
  const tones = {
    lavender: "bg-lavender",
    periwinkle: "bg-periwinkle",
    lilac: "bg-lilac",
    emerald: "bg-emerald",
    amber: "bg-amber",
    coral: "bg-coral",
    sky: "bg-sky",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-medium text-navy", tones[tone])}>{children}</span>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-medium text-navy">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-[#b3242f]">{error}</span>}
    </label>
  );
}

const inputCls =
  "w-full rounded-xl border border-periwinkle bg-white px-4 py-3 text-graphite placeholder:text-muted/70 outline-none focus:border-navy focus:ring-2 focus:ring-sky/40 disabled:bg-arctic";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, props.className)} />;
}
export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputCls, "appearance-none", props.className)} />;
}
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={3} {...props} className={cx(inputCls, "resize-none", props.className)} />;
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="flex rounded-full bg-lavender p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx("flex-1 rounded-full py-2 text-sm font-medium", value === o.value ? "bg-navy text-white" : "text-navy")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Bottom sheet: the pattern for every form, so forms never leave the current screen. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy/40" onClick={onClose} role="dialog" aria-modal aria-label={title}>
      <div
        className="animate-sheet safe-bottom max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-arctic px-4 pt-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-navy">{title}</h2>
          <button onClick={onClose} className="rounded-full p-2 text-navy active:bg-lavender" aria-label="Close">
            <X size={22} strokeWidth={2} />
          </button>
        </div>
        <div className="pb-4">{children}</div>
      </div>
    </div>
  );
}

export function Avatar({ name, url, size = 40 }: { name: string; url?: string | null; size?: number }) {
  const initials = name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const src = fileUrl(url ?? null);
  return src ? (
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover bg-lavender" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-periwinkle font-heading font-bold text-navy"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
    >
      {initials}
    </span>
  );
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && <div className="mb-3 text-navy">{icon}</div>}
      <p className="font-heading font-bold text-navy">{title}</p>
      {body && <p className="mt-1 text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-2xl bg-lavender/70", className)} />;
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : "Something went wrong. Try again.";
  return <p className="rounded-xl bg-coral/15 px-4 py-3 text-sm font-medium text-[#8f1c26]">{msg}</p>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between">
      <h2 className="font-heading text-base font-medium text-navy">{children}</h2>
      {action}
    </div>
  );
}

// Toasts --------------------------------------------------------------------

const ToastCtx = createContext<(msg: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4" role="status">
          <div className="rounded-full bg-navy px-5 py-3 text-sm font-medium text-white shadow-lg">{msg}</div>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
