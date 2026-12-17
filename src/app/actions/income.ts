"use server";

import { db } from "@/db";
import { incomeEntries } from "@/db/schema";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getBranchScope, isBranchInScope, requireSingleBranch } from "@/lib/branch";
import { sanitizeError } from "@/lib/errors";
import { recordActivity, withActivity } from "@/lib/activity";
import { activityChanges } from "@/lib/activity-history";
import { formatINR } from "@/lib/utils";
import { assertAuthenticated } from "@/lib/auth-check";

/**
 * Income is the owner's own account book, so every action here is owner-only
 * and there is no add-only mode to reason about. A branch owner still only
 * touches their own gym — same rule as everywhere else.
 */
async function assertOwnerInScope() {
  const role = await assertAuthenticated();
  if (role !== "owner") throw new Error("Only the owner can record money received.");
}

async function loadIncomeInScope(id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;

  const rows = await db
    .select()
    .from(incomeEntries)
    .where(eq(incomeEntries.id, id))
    .limit(1);
  if (rows.length === 0) return null;
  if (!(await isBranchInScope(rows[0].branchId))) return null;

  return rows[0];
}

// ===== ADD INCOME =====
export async function addIncomeAction(formData: FormData) {
  try {
    await assertOwnerInScope();
  } catch (e) {
    return { error: sanitizeError(e, "Not authorized to add income") };
  }

  const source = (formData.get("source") as string)?.trim();
  const amount = parseInt(formData.get("amount") as string);
  const date = formData.get("date") as string;
  const formBranchId = formData.get("branchId")
    ? Number(formData.get("branchId"))
    : undefined;

  if (!source || !Number.isInteger(amount) || amount <= 0 || !date) {
    return { error: "Enter a source, a positive amount and a date" };
  }

  try {
    const branch = await requireSingleBranch(formBranchId);

    await withActivity("income.added", `Added ${source} · ${formatINR(amount)} · received ${date}`, {
      branchId: branch.branchId,
    }, async (tx) => tx.insert(incomeEntries).values({
      branchId: branch.branchId,
      source,
      amount,
      date,
    }));

    revalidatePath("/admin/cash-book");
    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    return { error: sanitizeError(error, "Failed to add income") };
  }
}

// ===== UPDATE INCOME =====
export async function updateIncomeAction(id: number, formData: FormData) {
  try {
    await assertOwnerInScope();
  } catch (e) {
    return { error: sanitizeError(e, "Not authorized to edit income") };
  }

  const source = (formData.get("source") as string)?.trim();
  const amount = parseInt(formData.get("amount") as string);
  const date = formData.get("date") as string;

  if (!source || !Number.isInteger(amount) || amount <= 0 || !date) {
    return { error: "Enter a source, a positive amount and a date" };
  }

  try {
    const existing = await loadIncomeInScope(id);
    if (!existing) return { error: "Income entry not found" };

    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(incomeEntries).where(eq(incomeEntries.id, id)).for("update");
      if (!before) throw new Error("Income entry not found");
      const [after] = await tx.update(incomeEntries).set({ source, amount, date }).where(eq(incomeEntries.id, id)).returning();
      const changes = activityChanges(before, after);
      if (changes.length) {
        await recordActivity(tx, "income.updated", `Updated ${source} · income #${id}`, {
          branchId: before.branchId, subjectId: id, changes,
        });
      }
    });

    revalidatePath("/admin/cash-book");
    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    return { error: sanitizeError(error, "Failed to update income") };
  }
}

// ===== DELETE INCOME =====
export async function deleteIncomeAction(id: number) {
  try {
    await assertOwnerInScope();
  } catch (e) {
    return { error: sanitizeError(e, "Not authorized to delete income") };
  }

  try {
    const existing = await loadIncomeInScope(id);
    if (!existing) return { error: "Income entry not found" };

    await withActivity("income.deleted", `Deleted ${existing.source} · ${formatINR(existing.amount)} · received ${existing.date}`, {
      branchId: existing.branchId, subjectId: id,
    }, async (tx) => tx.delete(incomeEntries).where(eq(incomeEntries.id, id)));

    revalidatePath("/admin/cash-book");
    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    return { error: sanitizeError(error, "Failed to delete income") };
  }
}
