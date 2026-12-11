// Deciding for someone else (PRD routing rule 7): a senior manager after 2 working days, HR
// after 3. A reason is required; the employee and the approver both see "decided by X for Y".
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Field, Icon, Sheet, Spinner, useToast } from "./kit";

export type StepInTarget = { kind: "leave" | "day" | "expense"; id: string; userName: string; what: string; approverName: string | null };

export function StepInSheet({ target, onClose, as }: { target: StepInTarget; onClose: () => void; as: "senior" | "hr" }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      target.kind === "expense"
        ? api(`/expenses/${target.id}/${action}`, { body: { comment: reason.trim() } })
        : api(`/approvals/${target.kind}/${target.id}/${action}`, { body: { comment: reason.trim() } }),
    onSuccess: (_d, action) => {
      toast({ text: `${action === "approve" ? "Approved" : "Rejected"} ${target.userName.split(" ")[0]}'s ${target.what}${target.approverName ? ` for ${target.approverName.split(" ")[0]}` : ""}`, wide: true });
      for (const k of ["approvals", "hr-approvals", "expenses"]) qc.invalidateQueries({ queryKey: [k] });
      onClose();
    },
  });
  const ok = reason.trim().length >= 5;
  return (
    <Sheet title={`Decide ${target.userName.split(" ")[0]}'s ${target.what}`} onClose={onClose}>
      <p className="p muted" style={{ marginTop: -8 }}>
        {target.approverName
          ? `This is waiting for ${target.approverName}. ${as === "hr" ? "HR" : "As their senior manager, you"} can decide it on their behalf. ${target.userName.split(" ")[0]} and ${target.approverName.split(" ")[0]} both see your reason.`
          : `No manager above them, so HR decides.`}
      </p>
      <Field label="Reason" required htmlFor="si-why" hint="At least 5 characters.">
        <textarea id="si-why" className="in" autoFocus maxLength={500} placeholder="Waiting 3 days and the dates are close" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {decide.error && <p className="errt" role="alert"><Icon name="warn" size="s" />{decide.error.message}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm no" style={{ flex: 1 }} disabled={(!ok && Boolean(target.approverName)) || decide.isPending} onClick={() => decide.mutate("reject")}><Icon name="x" size="s" />Reject</button>
        <button className="btn sm ok" style={{ flex: 1 }} disabled={(!ok && Boolean(target.approverName)) || decide.isPending} onClick={() => decide.mutate("approve")}>{decide.isPending ? <Spinner /> : <Icon name="check" size="s" />}Approve</button>
      </div>
    </Sheet>
  );
}
