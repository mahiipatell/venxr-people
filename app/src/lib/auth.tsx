// Who is signed in. The profile comes from /me, which the server builds from the
// database on every call, so roles shown in the app always match the server's.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, hasStoredSession, refreshSession, setSession, setSignedOutHandler } from "./api";

export interface Me {
  id: string;
  email: string;
  employeeCode: string;
  isFinance: boolean;
  name: string;
  designation: string;
  department: string;
  role: "superadmin" | "hr" | "employee";
  employmentType: string;
  joiningDate: string;
  probationEndDate: string | null;
  gender: "female" | "male" | "non_binary" | null;
  phone: string | null;
  personalEmail: string | null;
  emergencyName: string | null;
  emergencyRelation: string | null;
  emergencyPhone: string | null;
  photoUrl: string | null;
  onboardingStatus: "invited" | "in_progress" | "complete";
  managerId: string | null;
  managerName: string | null;
  isManager: boolean;
  isHR: boolean;
  isSuperadmin: boolean;
  locationConsent: boolean;
}

interface AuthState {
  status: "loading" | "signed_out" | "signed_in";
  me: Me | undefined;
  signIn: (s: { accessToken: string; refreshToken: string }) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthState["status"]>(hasStoredSession() ? "loading" : "signed_out");

  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/me"),
    enabled: status !== "signed_out",
    staleTime: 60_000,
    retry: (count, err: any) => err?.status !== 401 && count < 2,
  });

  useEffect(() => {
    setSignedOutHandler(() => {
      setSession(null);
      qc.clear();
      setStatus("signed_out");
    });
    if (status === "loading") {
      refreshSession().then((ok) => setStatus(ok ? "signed_in" : hasStoredSession() ? "signed_in" : "signed_out"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn = useCallback(
    (s: { accessToken: string; refreshToken: string }) => {
      setSession(s);
      qc.clear();
      setStatus("signed_in");
    },
    [qc],
  );

  const signOut = useCallback(async () => {
    const rt = (() => {
      try {
        return localStorage.getItem("vp_rt");
      } catch {
        return null;
      }
    })();
    if (rt) await api("/auth/logout", { body: { refreshToken: rt } }).catch(() => {});
    setSession(null);
    qc.clear();
    setStatus("signed_out");
  }, [qc]);

  const effective: AuthState["status"] = status === "signed_in" && meQuery.isPending ? "loading" : status;
  return <AuthContext.Provider value={{ status: effective, me: meQuery.data, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** The signed-in profile. Only use inside signed-in screens. */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error("useMe before sign-in");
  return me;
}
