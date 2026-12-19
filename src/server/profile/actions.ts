"use server";
// My Profile: anyone changes their own photo and phone; Admin may change them for anyone. Email is never changed here
// (it is the sign-in; Admin changes it in Admin › Resource Contacts). Every change is logged.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { deleteFile, putFile } from "@/lib/storage";
import { cleanPhone, phoneProblem } from "@/lib/contacts";
import { PHOTO_MAX_BYTES, photoType } from "@/lib/photo";
import { getOptions } from "@/server/masters/options";
import { setAttendance } from "@/server/people/actions";
import { SELF_CODES, isAttCode } from "@/lib/people";
import { todayIso } from "@/server/people/context";

export async function saveProfile(form: FormData) {
  const me = await requireUser();
  const target = String(form.get("userId") || me.id);
  if (target !== me.id && me.orgRole !== "ADMIN") throw new Error("Only Admin can change someone else's profile.");
  const back = (q: string): never => redirect(`/profile?${target !== me.id ? `u=${encodeURIComponent(target)}&` : ""}${q}`);
  const u = await db.user.findUnique({ where: { id: target }, include: { resource: true } });
  if (!u) back("e=" + encodeURIComponent("User not found."));
  const changed: string[] = [];

  if (form.has("phone")) {
    const phone = cleanPhone(String(form.get("phone") ?? ""));
    const bad = phoneProblem(phone);
    if (bad) back("e=" + encodeURIComponent(bad));
    if ((u!.resource?.phone ?? "") !== phone) {
      if (!u!.resource) back("e=" + encodeURIComponent("There is no resource record for this account, so the phone can't be stored. Ask HR to add one."));
      await db.resource.update({ where: { id: u!.resource!.id }, data: { phone: phone || null } });
      changed.push("phone");
    }
  }

  if (form.has("location")) {
    const loc = String(form.get("location") ?? "").trim();
    if ((u!.resource?.location ?? "") !== loc) {
      if (!u!.resource) back("e=" + encodeURIComponent("There is no resource record for this account. Ask HR to add one."));
      if (loc && loc !== u!.resource!.location && !(await getOptions("location")).includes(loc)) back("e=" + encodeURIComponent("Pick a location from the list."));
      await db.resource.update({ where: { id: u!.resource!.id }, data: { location: loc || null } });
      changed.push("location");
    }
  }

  const file = form.get("photo");
  const remove = form.get("removePhoto") === "on";
  if (file instanceof File && file.size > 0) {
    if (file.size > PHOTO_MAX_BYTES) back("e=" + encodeURIComponent("The photo must be under 2 MB."));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const t = photoType(bytes);
    if (!t) back("e=" + encodeURIComponent("Use a PNG, JPG or WebP photo."));
    const stored = await putFile(`avatars/${u!.id}`, `photo.${t!.ext}`, bytes);
    await db.user.update({ where: { id: u!.id }, data: { photoKey: stored.key } });
    if (u!.photoKey) await deleteFile(u!.photoKey).catch(() => null);
    changed.push("photo");
  } else if (remove && u!.photoKey) {
    await db.user.update({ where: { id: u!.id }, data: { photoKey: null } });
    await deleteFile(u!.photoKey).catch(() => null);
    changed.push("photo removed");
  }

  if (!changed.length) back("ok=" + encodeURIComponent("Nothing changed."));
  await audit("PROFILE_UPDATED", { userId: me.id, entity: "User", entityId: u!.id, detail: { changed, by: target === me.id ? "self" : "admin" } });
  if (u!.resource) await db.staffLog.create({ data: { resourceId: u!.resource.id, byId: me.id, what: `Profile: ${changed.join(", ")} changed` } });
  revalidatePath("/", "layout");
  back("ok=" + encodeURIComponent("Profile saved."));
}

/** Today's status from My Profile (WFO, WFH, Client Site). Same rules and log as the register: the person for today, or
 *  someone allowed to change their attendance. Leave goes through a leave request. */
export async function setTodayStatus(form: FormData) {
  const me = await requireUser();
  const target = String(form.get("userId") || me.id);
  const code = String(form.get("code") ?? "");
  const q = target !== me.id ? `u=${encodeURIComponent(target)}&` : "";
  const u = await db.user.findUnique({ where: { id: target }, include: { resource: true } });
  if (!u?.resource || !u.resource.attendanceApplicable || !isAttCode(code) || !SELF_CODES.includes(code)) redirect(`/profile?${q}e=` + encodeURIComponent("That status can't be set here."));
  try {
    await setAttendance(u!.resource!.id, todayIso(), code);
  } catch (e) {
    redirect(`/profile?${q}e=` + encodeURIComponent(e instanceof Error ? e.message : "Not allowed"));
  }
  redirect(`/profile?${q}ok=` + encodeURIComponent("Today's status saved. The register and Team show it now."));
}
