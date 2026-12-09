import { db } from "@/db";
import { branches, members } from "@/db/schema";
import { asc, eq, inArray, and } from "drizzle-orm";
import { redirect } from "next/navigation";
import ReminderPanel, { type Member } from "./reminder-panel";
import { getBranchScope } from "@/lib/branch";
import { getVerifiedRole, hasPermission, getFirstAllowedAdminPath, getHiddenFields } from "@/lib/auth-check";
import { istDateString } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function RemindersPage() {
  const role = await getVerifiedRole();
  if (!role) redirect("/login");

  if (role !== "owner") {
    const canView = await hasPermission("reminders", "canView");
    if (!canView) redirect(await getFirstAllowedAdminPath());
  }

  // Fine-grained: can this user send WhatsApp / SMS?
  const canSendWhatsApp =
    role === "owner" || (await hasPermission("reminders", "canSendWhatsApp"));
  const canSendSMS =
    role === "owner" || (await hasPermission("reminders", "canSendSMS"));

  const scope = await getBranchScope();

  // Select only the fields used by the reminder list and message templates.
  const allMembers: Member[] = await db
    .select({
      id: members.id,
      gymId: members.gymId,
      name: members.name,
      contactNumber: members.contactNumber,
      feeAmount: members.feeAmount,
      membershipExpiry: members.membershipExpiry,
      branchId: members.branchId,
      branchName: branches.name,
    })
    .from(members)
    .leftJoin(branches, eq(members.branchId, branches.id))
    .where(
      and(
        eq(members.leftGym, false),
        scope.type === "single"
          ? eq(members.branchId, scope.branchId)
          : inArray(members.branchId, scope.branchIds)
      )
    )
    .orderBy(asc(members.branchId), asc(members.gymId));

  // Blank hidden phone numbers before they reach the browser or its search.
  const hiddenFields = role === "owner" ? [] : await getHiddenFields("members");
  const hidePhone = hiddenFields.includes("contactNumber");
  const safeMembers: Member[] = hidePhone
    ? allMembers.map((m) => ({ ...m, contactNumber: "" }))
    : allMembers;

  const scopeLabel = scope.type === "single" ? scope.branchName : "All Branches";

  return (
    <>
      <div className="adm-head">
        <h1 className="adm-h1">Reminders</h1>
        <p className="adm-sub">
          <strong>{scopeLabel}</strong>
        </p>
      </div>

      <ReminderPanel
        key={scope.type === "single" ? scope.branchId : "all"}
        members={safeMembers}
        today={istDateString()}
        showBranches={scope.type === "all" && scope.branchIds.length > 1}
        canSendWhatsApp={canSendWhatsApp}
        canSendSMS={canSendSMS}
        hidePhone={hidePhone}
      />
    </>
  );
}
