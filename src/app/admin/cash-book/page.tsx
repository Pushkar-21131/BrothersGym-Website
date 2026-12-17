import { db } from "@/db";
import { equipmentExpenses, incomeEntries, branches } from "@/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import CashBookList, { type Item, type IncomeItem } from "./cash-book-list";
import { getBranchScope, getAllBranches } from "@/lib/branch";
import {
  getVerifiedRole,
  hasPermission,
  hasModulePageAccess,
  getCurrentUser,
  getFirstAllowedAdminPath,
} from "@/lib/auth-check";

export const dynamic = "force-dynamic";

export default async function CashBookPage() {
  const role = await getVerifiedRole();
  if (!role) redirect("/login");

  // See the note in admin/enquiries/page.tsx: this module can be used add-only,
  // and hasModulePageAccess is the one predicate the nav and the guard share.
  if (!(await hasModulePageAccess("equipment"))) {
    redirect(await getFirstAllowedAdminPath());
  }

  const isOwner = role === "owner";
  const canView = isOwner || (await hasPermission("equipment", "canView"));
  const canAdd = isOwner || (await hasPermission("equipment", "canAdd"));
  const canEdit = isOwner || (await hasPermission("equipment", "canEdit"));
  const canDelete = isOwner || (await hasPermission("equipment", "canDelete"));

  const scope = await getBranchScope();
  const me = await getCurrentUser();
  const ownOnly = !canView;
  const scopeClause =
    scope.type === "single"
      ? eq(equipmentExpenses.branchId, scope.branchId)
      : inArray(equipmentExpenses.branchId, scope.branchIds);
  // `-1` is not a serial id, so a null viewer matches nothing rather than
  // everything — the restrictive direction to fail in.
  const ownClause = ownOnly
    ? eq(equipmentExpenses.createdByUserId, me?.id ?? -1)
    : undefined;

  const allBranches = await getAllBranches();

  const [expenseRows, incomeRows]: [Item[], IncomeItem[]] = await Promise.all([
    db
      .select({
        id: equipmentExpenses.id,
        branchId: equipmentExpenses.branchId,
        equipmentName: equipmentExpenses.equipmentName,
        cost: equipmentExpenses.cost,
        date: equipmentExpenses.date,
        createdByName: equipmentExpenses.createdByName,
        createdAt: equipmentExpenses.createdAt,
        branchCode: branches.code,
        branchName: branches.name,
      })
      .from(equipmentExpenses)
      .leftJoin(branches, eq(equipmentExpenses.branchId, branches.id))
      .where(and(scopeClause, ownClause))
      .orderBy(desc(equipmentExpenses.date)),
    // Money in is the owner's own book, so a staff account never reads it.
    isOwner
      ? db
          .select({
            id: incomeEntries.id,
            branchId: incomeEntries.branchId,
            source: incomeEntries.source,
            amount: incomeEntries.amount,
            date: incomeEntries.date,
            branchCode: branches.code,
            branchName: branches.name,
          })
          .from(incomeEntries)
          .leftJoin(branches, eq(incomeEntries.branchId, branches.id))
          .where(
            scope.type === "single"
              ? eq(incomeEntries.branchId, scope.branchId)
              : inArray(incomeEntries.branchId, scope.branchIds)
          )
          .orderBy(desc(incomeEntries.date))
      : Promise.resolve([]),
  ]);

  const scopeLabel = scope.type === "single" ? scope.branchName : "All Branches";
  const showBranchColumn = scope.type === "all" && allBranches.length > 1;

  return (
    <>
      <div className="adm-head">
        <h1 className="adm-h1">Cash Book</h1>
        <p className="adm-sub">
          {ownOnly ? (
            <>Your entries · {expenseRows.length}</>
          ) : (
            <>
              <strong>{scopeLabel}</strong> · money in and money out
            </>
          )}
        </p>
      </div>
      <CashBookList
        expenses={expenseRows}
        income={incomeRows}
        showBranchColumn={showBranchColumn}
        branches={allBranches.map((b) => ({ id: b.id, code: b.code, name: b.name }))}
        currentBranchId={scope.type === "single" ? scope.branchId : null}
        canAdd={canAdd}
        canEdit={canEdit}
        canDelete={canDelete}
        ownOnly={ownOnly}
        isOwner={isOwner}
      />
    </>
  );
}
