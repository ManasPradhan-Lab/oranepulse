"use server";
// Approve or reject Request Access. Rules: src/lib/permissions.ts canGrant (auth note).
import { revalidatePath } from "next/cache";
import type { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { deciderRole } from "./rules";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { sendMail } from "@/lib/mail";
import { ALL_ROLES, canGrant, isCustomer, ROLE_LABEL } from "@/lib/permissions";
import { syncFromUser } from "@/lib/personSync";

type Side = "ORANE" | "CUSTOMER" | "CONTRACTOR";

export async function decideAccess(form: FormData) {
  const user = await requireUser();
  const id = String(form.get("id") ?? "");
  const decision = form.get("decision") === "APPROVE" ? "APPROVED" : "REJECTED";
  const comment = String(form.get("comment") ?? "").slice(0, 500) || null;
  const req = await db.accessRequest.findUnique({ where: { id }, include: { program: true } });
  if (!req || req.status !== "PENDING") throw new Error("This request was already decided.");

  const granter = deciderRole(user, req.programId);
  const side = req.side as Side;
  const role = (ALL_ROLES.find((r) => r === form.get("role")) ?? req.roleWanted) as Role;
  if (!granter || !canGrant(granter, role, side)) throw new Error("You cannot grant this role.");

  if (decision === "APPROVED") {
    if (!req.program) throw new Error("Link the request to a program first.");
    const existing = await db.user.findUnique({ where: { email: req.email } });
    if (existing && isCustomer(existing.orgRole) !== isCustomer(role)) throw new Error("This email belongs to the other side (customer vs Orane).");
    await db.$transaction(async (tx) => {
      const u = existing ?? (await tx.user.create({
        data: { active: true, email: req.email, name: req.name, orgRole: role, customerId: isCustomer(role) ? req.program!.customerId : null },
      }));
      await tx.membership.upsert({
        where: { userId_programId: { userId: u.id, programId: req.program!.id } },
        update: { role }, create: { userId: u.id, programId: req.program!.id, role },
      });
      // Guard against a double click: only one decision wins.
      const n = await tx.accessRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: decision, roleWanted: role, decidedById: user.id, decidedAt: new Date(), comment } });
      if (n.count !== 1) throw new Error("This request was already decided.");
      await syncFromUser(tx, u.id);
    });
    await sendMail({
      to: req.email,
      subject: `Orane Pulse access approved: ${req.program.code}`,
      text: `You now have access to ${req.program.name} as ${ROLE_LABEL[role]}.\nSign in with your work email; click "Send OTP" and type the 6-digit code. A password is optional; set one any time with "Forgot Password?".`,
    });
  } else {
    const n = await db.accessRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: decision, decidedById: user.id, decidedAt: new Date(), comment } });
    if (n.count !== 1) throw new Error("This request was already decided.");
    await sendMail({ to: req.email, subject: "Orane Pulse access request", text: `Your access request was not approved.${comment ? `\nNote: ${comment}` : ""}` });
  }
  await audit(decision === "APPROVED" ? "ACCESS_APPROVED" : "ACCESS_REJECTED", { userId: user.id, entity: "AccessRequest", entityId: id, detail: { role, email: req.email } });
  revalidatePath("/admin/access");
}
