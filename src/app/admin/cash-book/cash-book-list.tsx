"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  Plus,
  Download,
  FileSpreadsheet,
  Edit,
  Trash2,
  Wrench,
  Banknote,
  Search,
} from "lucide-react";
import {
  addEquipmentAction,
  updateEquipmentAction,
  deleteEquipmentAction,
} from "@/app/actions/equipment";
import {
  addIncomeAction,
  updateIncomeAction,
  deleteIncomeAction,
} from "@/app/actions/income";
import { formatINR, istDateString } from "@/lib/utils";
import { Sheet } from "../sheet";

/** One expense row as `admin/cash-book/page.tsx` selects it. Exported so that
 *  page can annotate its query instead of casting the prop to `any`. */
export type Item = {
  id: number;
  branchId: number;
  branchCode: string | null;
  branchName: string | null;
  equipmentName: string;
  cost: number;
  date: string;
  /** Who logged it. Null on rows filed before the column existed. */
  createdByName: string | null;
};

/** One money-in row. Owner-only, so there is no author to show. */
export type IncomeItem = {
  id: number;
  branchId: number;
  branchCode: string | null;
  branchName: string | null;
  source: string;
  amount: number;
  date: string;
};

type Branch = { id: number; code: string; name: string };

type Props = {
  expenses: Item[];
  income: IncomeItem[];
  showBranchColumn: boolean;
  branches: Branch[];
  currentBranchId: number | null;
  canAdd?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  /** Add-only: every expense row here is the viewer's own, so the creator is not shown. */
  ownOnly?: boolean;
  /** Owners see both sides of the book; staff only ever see expenses. */
  isOwner: boolean;
};

type Tab = "out" | "in";

export default function CashBookList({
  expenses,
  income,
  showBranchColumn,
  branches,
  currentBranchId,
  canAdd = true,
  canEdit = true,
  canDelete = true,
  ownOnly = false,
  isOwner,
}: Props) {
  const [tab, setTab] = useState<Tab>("out");
  const [showAdd, setShowAdd] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Item | null>(null);
  const [editingIncome, setEditingIncome] = useState<IncomeItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [creator, setCreator] = useState<string | null>(null);
  const router = useRouter();

  const needsBranchPick = currentBranchId === null;
  const today = istDateString();
  const viewingIn = isOwner && tab === "in";

  // Switching tabs starts a new list, not a re-filter of the old one.
  function switchTab(next: Tab) {
    if (next === tab) return;
    setTab(next);
    setSearch("");
    setCreator(null);
  }

  const totals = useMemo(() => {
    // "This year" resets in January, which is how the owner thinks about his
    // books — not a rolling 365 days.
    const yearStart = `${new Date().getFullYear()}-01-01`;
    const sum = (rows: { amount: number; date: string }[]) => ({
      all: rows.reduce((s, r) => s + (Number(r.amount) || 0), 0),
      thisYear: rows
        .filter((r) => r.date >= yearStart)
        .reduce((s, r) => s + (Number(r.amount) || 0), 0),
    });
    const out = sum(expenses.map((e) => ({ amount: e.cost, date: e.date })));
    const inflow = sum(income);
    return { out, in: inflow, net: inflow.all - out.all, netThisYear: inflow.thisYear - out.thisYear };
  }, [expenses, income]);

  // Built from the rows already loaded — no extra query, and worth a row of
  // chips only once more than one person has actually logged something.
  const creatorNames = useMemo(() => {
    const seen = new Set<string>();
    for (const i of expenses) {
      if (i.createdByName) seen.add(i.createdByName);
    }
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    const q = search.toLowerCase().trim();
    const byCreator = creator
      ? expenses.filter((i) => i.createdByName === creator)
      : expenses;
    if (!q) return byCreator;
    return byCreator.filter(
      (i) =>
        i.equipmentName.toLowerCase().includes(q) ||
        i.date.includes(q) ||
        (i.branchName && i.branchName.toLowerCase().includes(q))
    );
  }, [expenses, search, creator]);

  const filteredIncome = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return income;
    return income.filter(
      (i) =>
        i.source.toLowerCase().includes(q) ||
        i.date.includes(q) ||
        (i.branchName && i.branchName.toLowerCase().includes(q))
    );
  }, [income, search]);

  const shownCount = viewingIn ? filteredIncome.length : filteredExpenses.length;

  async function handleAdd(formData: FormData) {
    setLoading(true);
    const r = viewingIn ? await addIncomeAction(formData) : await addEquipmentAction(formData);
    setLoading(false);
    if (r.error) toast.error(r.error);
    else {
      toast.success(viewingIn ? "Money added!" : "Equipment added!");
      setShowAdd(false);
      router.refresh();
    }
  }

  async function handleUpdateExpense(id: number, formData: FormData) {
    setLoading(true);
    const r = await updateEquipmentAction(id, formData);
    setLoading(false);
    if (r.error) toast.error(r.error);
    else {
      toast.success("Updated!");
      setEditingExpense(null);
      router.refresh();
    }
  }

  async function handleUpdateIncome(id: number, formData: FormData) {
    setLoading(true);
    const r = await updateIncomeAction(id, formData);
    setLoading(false);
    if (r.error) toast.error(r.error);
    else {
      toast.success("Updated!");
      setEditingIncome(null);
      router.refresh();
    }
  }

  async function handleDelete(kind: Tab, id: number) {
    if (!confirm(kind === "in" ? "Delete this money received entry?" : "Delete this equipment entry?")) return;
    setDeletingId(`${kind}-${id}`);
    const r = kind === "in" ? await deleteIncomeAction(id) : await deleteEquipmentAction(id);
    setDeletingId(null);
    if (r.error) toast.error(r.error);
    else {
      toast.success("Deleted!");
      router.refresh();
    }
  }

  async function exportExcel() {
    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(viewingIn ? "Money In" : "Money Out");

    sheet.addRow(viewingIn ? ["Branch", "Source", "Amount", "Date"] : ["Branch", "Item", "Cost", "Date"]);
    sheet.getRow(1).font = { bold: true };

    if (viewingIn) {
      filteredIncome.forEach((i) => {
        sheet.addRow([i.branchName || "", i.source, `₹${i.amount.toLocaleString("en-IN")}`, i.date]);
      });
    } else {
      filteredExpenses.forEach((i) => {
        sheet.addRow([i.branchName || "", i.equipmentName, `₹${i.cost.toLocaleString("en-IN")}`, i.date]);
      });
    }

    sheet.columns.forEach((col) => (col.width = 20));

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = viewingIn ? "BrothersGym_MoneyIn.xlsx" : "BrothersGym_MoneyOut.xlsx";
    link.click();
    URL.revokeObjectURL(url);

    toast.success("Excel downloaded!");
  }

  async function exportPDF() {
    const { default: jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = new jsPDF();
    doc.text(viewingIn ? "Brothers Gym - Money In" : "Brothers Gym - Money Out", 14, 15);
    autoTable(doc, {
      head: [["Branch", viewingIn ? "Source" : "Item", "Date", "Amount"]],
      body: viewingIn
        ? filteredIncome.map((i) => [i.branchCode || "-", i.source, i.date, `₹${i.amount.toLocaleString("en-IN")}`])
        : filteredExpenses.map((i) => [i.branchCode || "-", i.equipmentName, i.date, `₹${i.cost.toLocaleString("en-IN")}`]),
      startY: 20,
    });
    doc.save(viewingIn ? "BrothersGym_MoneyIn.pdf" : "BrothersGym_MoneyOut.pdf");
    toast.success("PDF downloaded!");
  }

  return (
    <div className="adm-pagebody">
      {isOwner ? (
        <section className="adm-hero">
          <div className="adm-hero-label">Net Balance · All Time</div>
          <div className="adm-hero-value" style={{ color: totals.net < 0 ? "var(--red2)" : "var(--green2)" }}>
            {formatINR(totals.net)}
          </div>
          <div className="adm-hero-meta">
            <div>
              <div className="adm-hero-meta-k">Money In</div>
              <div className="adm-hero-meta-v" style={{ color: "var(--green2)" }}>
                +{formatINR(totals.in.all)}
              </div>
            </div>
            <div>
              <div className="adm-hero-meta-k">Money Out</div>
              <div className="adm-hero-meta-v" style={{ color: "var(--red2)" }}>
                −{formatINR(totals.out.all)}
              </div>
            </div>
            <div>
              <div className="adm-hero-meta-k">This Year</div>
              <div className="adm-hero-meta-v" style={{ color: totals.netThisYear < 0 ? "var(--red2)" : undefined }}>
                {formatINR(totals.netThisYear)}
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="adm-hero">
          <div className="adm-hero-label">
            {ownOnly ? "Total Spent · Your Entries" : "Total Spent · All Time"}
          </div>
          <div className="adm-hero-value" style={{ color: "var(--red2)" }}>
            {formatINR(totals.out.all)}
          </div>
          <div className="adm-hero-meta">
            <div>
              <div className="adm-hero-meta-k">This Year</div>
              <div className="adm-hero-meta-v" style={{ color: "var(--orange)" }}>
                {formatINR(totals.out.thisYear)}
              </div>
            </div>
            <div>
              <div className="adm-hero-meta-k">Entries</div>
              <div className="adm-hero-meta-v">{expenses.length}</div>
            </div>
            <div>
              <div className="adm-hero-meta-k">Avg / Item</div>
              <div className="adm-hero-meta-v">
                {formatINR(expenses.length ? Math.round(totals.out.all / expenses.length) : 0)}
              </div>
            </div>
          </div>
        </section>
      )}

      {isOwner && (
        <div className="adm-chips" role="tablist" aria-label="Cash book side" style={{ marginTop: 14 }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "out"}
            onClick={() => switchTab("out")}
            className={`adm-chip${tab === "out" ? " active" : ""}`}
          >
            Money Out · {expenses.length}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "in"}
            onClick={() => switchTab("in")}
            className={`adm-chip${tab === "in" ? " active" : ""}`}
          >
            Money In · {income.length}
          </button>
        </div>
      )}

      <div className="adm-search" style={{ marginTop: isOwner ? 10 : 14 }}>
        <Search size={16} />
        <input
          type="search"
          inputMode="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={viewingIn ? "Search source or date…" : "Search item or date…"}
          aria-label={viewingIn ? "Search money received" : "Search expenses"}
        />
      </div>

      {/* Only for an account that sees the whole expense list, and only once
          there is more than one author to tell apart. Income has no author. */}
      {!viewingIn && !ownOnly && creatorNames.length > 1 && (
        <div className="adm-chips" style={{ marginTop: 10 }}>
          <button
            type="button"
            onClick={() => setCreator(null)}
            className={`adm-chip${creator === null ? " active" : ""}`}
          >
            Everyone
          </button>
          {creatorNames.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setCreator(n)}
              className={`adm-chip${creator === n ? " active" : ""}`}
            >
              {n}
            </button>
          ))}
        </div>
      )}

      <div className="adm-toolbar">
        {/* Desktop's stand-in for the FAB, on the same row as the exports so
            the page's actions are all in one place. display:none on a phone. */}
        {(viewingIn || canAdd) && (
          <button
            type="button"
            className="adm-btn primary adm-desk-only"
            onClick={() => setShowAdd(true)}
          >
            <Plus size={16} /> {viewingIn ? "Add Money" : "Log Cost"}
          </button>
        )}
        <button onClick={exportExcel} className="adm-btn" type="button">
          <FileSpreadsheet size={15} /> Excel
        </button>
        <button onClick={exportPDF} className="adm-btn" type="button">
          <Download size={15} /> PDF
        </button>
        <span className="adm-toolbar-count">{shownCount} shown</span>
      </div>

      {shownCount === 0 ? (
        <div className="adm-empty">
          <div className="adm-empty-icon">
            {viewingIn ? <Banknote size={22} /> : <Wrench size={22} />}
          </div>
          <p className="adm-empty-title">{viewingIn ? "No money received" : "Nothing logged"}</p>
          <p className="adm-empty-text">
            {search
              ? "No entry matches that search."
              : viewingIn
                ? "Add the first sale, rent or deposit with the + button."
                : "Log your first purchase or repair with the + button."}
          </p>
        </div>
      ) : (
        <section className="adm-card" style={{ padding: "4px 15px" }}>
          {viewingIn
            ? filteredIncome.map((i) => (
                <div key={`in-${i.id}`} className="adm-feed-row" style={{ alignItems: "center" }}>
                  <span className="adm-feed-icon tone-green">
                    <Banknote size={15} />
                  </span>

                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="adm-feed-title" style={{ display: "block" }}>
                      {i.source}
                    </span>
                    <span className="adm-feed-sub" style={{ display: "block" }}>
                      {i.date}
                      {showBranchColumn && i.branchCode && ` · ${i.branchCode}`}
                    </span>
                  </span>

                  <span className="adm-feed-amt" style={{ color: "var(--green2)" }}>
                    +{formatINR(i.amount)}
                  </span>

                  <span style={{ display: "flex", gap: 5, marginLeft: 8 }}>
                    <button
                      type="button"
                      onClick={() => setEditingIncome(i)}
                      className="adm-act icon"
                      aria-label={`Edit ${i.source}`}
                    >
                      <Edit size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete("in", i.id)}
                      disabled={deletingId === `in-${i.id}`}
                      className="adm-act icon red"
                      aria-label={`Delete ${i.source}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </div>
              ))
            : filteredExpenses.map((i) => (
                <div key={`out-${i.id}`} className="adm-feed-row" style={{ alignItems: "center" }}>
                  <span className="adm-feed-icon tone-red">
                    <Wrench size={15} />
                  </span>

                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="adm-feed-title" style={{ display: "block" }}>
                      {i.equipmentName}
                    </span>
                    <span className="adm-feed-sub" style={{ display: "block" }}>
                      {i.date}
                      {showBranchColumn && i.branchCode && ` · ${i.branchCode}`}
                      {!ownOnly && i.createdByName && ` · by ${i.createdByName}`}
                    </span>
                  </span>

                  <span className="adm-feed-amt" style={{ color: "var(--red2)" }}>
                    −{formatINR(i.cost)}
                  </span>

                  {(canEdit || canDelete) && (
                    <span style={{ display: "flex", gap: 5, marginLeft: 8 }}>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setEditingExpense(i)}
                          className="adm-act icon"
                          aria-label={`Edit ${i.equipmentName}`}
                        >
                          <Edit size={14} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDelete("out", i.id)}
                          disabled={deletingId === `out-${i.id}`}
                          className="adm-act icon red"
                          aria-label={`Delete ${i.equipmentName}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </span>
                  )}
                </div>
              ))}
        </section>
      )}

      {(viewingIn || canAdd) && (
        <button
          type="button"
          className="adm-fab"
          onClick={() => setShowAdd(true)}
          aria-label={viewingIn ? "Add money received" : "Log equipment cost"}
        >
          <Plus size={18} /> {viewingIn ? "Add Money" : "Log Cost"}
        </button>
      )}

      {showAdd && (viewingIn || canAdd) && (
        <Sheet
          onClose={() => setShowAdd(false)}
          title={viewingIn ? "Add Money Received" : "Log Equipment Cost"}
        >
          <EntryForm
            kind={viewingIn ? "in" : "out"}
            onSubmit={handleAdd}
            onCancel={() => setShowAdd(false)}
            loading={loading}
            needsBranchPick={needsBranchPick}
            branches={branches}
            today={today}
          />
        </Sheet>
      )}

      {editingExpense && canEdit && (
        <Sheet onClose={() => setEditingExpense(null)} title="Edit Equipment">
          <EntryForm
            kind="out"
            onSubmit={(fd) => handleUpdateExpense(editingExpense.id, fd)}
            onCancel={() => setEditingExpense(null)}
            loading={loading}
            branches={branches}
            today={today}
            item={editingExpense}
          />
        </Sheet>
      )}

      {editingIncome && (
        <Sheet onClose={() => setEditingIncome(null)} title="Edit Money Received">
          <EntryForm
            kind="in"
            onSubmit={(fd) => handleUpdateIncome(editingIncome.id, fd)}
            onCancel={() => setEditingIncome(null)}
            loading={loading}
            branches={branches}
            today={today}
            income={editingIncome}
          />
        </Sheet>
      )}
    </div>
  );
}

/** One form for both sides of the book: the fields differ only in name and
 *  wording, and the two sheets would otherwise be near-identical copies. */
function EntryForm({
  kind,
  onSubmit,
  onCancel,
  loading,
  item,
  income,
  needsBranchPick = false,
  branches,
  today,
}: {
  kind: Tab;
  onSubmit: (fd: FormData) => void;
  onCancel: () => void;
  loading: boolean;
  item?: Item;
  income?: IncomeItem;
  needsBranchPick?: boolean;
  branches: Branch[];
  today: string;
}) {
  const isIn = kind === "in";
  const submitLabel = isIn
    ? income
      ? "Update"
      : "Save Money"
    : item
      ? "Update"
      : "Save Equipment";

  return (
    <form action={onSubmit}>
      {/* Editing never moves a row between branches, so the picker is add-only. */}
      {needsBranchPick && !item && !income && (
        <div className="adm-field">
          <label className="adm-label" htmlFor="cb-branch">
            Branch *
          </label>
          <select id="cb-branch" name="branchId" required className="adm-select">
            <option value="">-- Select branch --</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="adm-field">
        <label className="adm-label" htmlFor="cb-name">
          {isIn ? "Source *" : "Equipment Name *"}
        </label>
        <input
          id="cb-name"
          name={isIn ? "source" : "equipmentName"}
          required
          maxLength={200}
          defaultValue={isIn ? income?.source : item?.equipmentName}
          placeholder={isIn ? "e.g. Sold old treadmill, shop rent" : "e.g. Treadmill belt replacement"}
          className="adm-input"
        />
      </div>

      <div className="adm-form-grid">
        <div className="adm-field">
          <label className="adm-label" htmlFor="cb-amount">
            {isIn ? "Amount (₹) *" : "Cost (₹) *"}
          </label>
          <input
            id="cb-amount"
            name={isIn ? "amount" : "cost"}
            type="number"
            required
            min={1}
            step={1}
            defaultValue={isIn ? income?.amount : item?.cost}
            className="adm-input"
          />
        </div>
        <div className="adm-field">
          <label className="adm-label" htmlFor="cb-date">
            Date *
          </label>
          <input
            id="cb-date"
            name="date"
            type="date"
            defaultValue={(isIn ? income?.date : item?.date) || today}
            required
            className="adm-input"
          />
        </div>
      </div>

      <div style={{ display: "flex", gap: 9, marginTop: 8 }}>
        <button type="button" onClick={onCancel} className="adm-btn" style={{ flex: 1 }}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={loading}
          className="adm-btn primary"
          style={{ flex: 2 }}
        >
          {loading ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
