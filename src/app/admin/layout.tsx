import type { Metadata, Viewport } from "next";
import { ReactNode } from "react";
import {
  Users,
  UserCircle,
  BookOpen,
  LayoutDashboard,
  Briefcase,
  MessageCircle,
  Upload,
  KeyRound,
  Shield,
  Star,
  UserX,
  Tag,
  Building2,
  Inbox,
  ClipboardList,
  History,
} from "lucide-react";
import { db } from "@/db";
import { isHistoryEnabled } from "@/lib/history-release";
import { onlineJoins, enquiries } from "@/db/schema";
import { and, count, eq, inArray, isNotNull, lte } from "drizzle-orm";
import {
  canManageBrandContent,
  getAllBranches,
  getBranchScope,
  isBrandContentBranch,
  isSuperAdmin,
} from "@/lib/branch";
import { hasPermission, hasModulePageAccess, getCurrentUser } from "@/lib/auth-check";
import { istDateString } from "@/lib/utils";
import BranchSwitcher from "./branch-switcher";
import LogoutButton from "./logout-button";
import AdminShell, { AdmNavLink } from "./admin-shell";
import "./admin.css";

export const metadata: Metadata = {
  title: "Admin | Brothers Gym",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * viewport-fit=cover lets the fixed top bar and tab bar paint into the notch
 * and home-indicator areas; the CSS then pads them back with env(safe-area-*).
 * Without it those bars sit inside a letterboxed viewport on an iPhone.
 */
export const viewport: Viewport = {
  themeColor: "#050506",
  viewportFit: "cover",
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  // Default to the LEAST privileged role, never "owner". getCurrentUser()
  // returns null both for "no session" and for "the database call threw"
  // (lib/auth-check.ts), so a transient DB blip must not be what decides to
  // render the owner-only navigation. The pages themselves re-check, so this
  // was never a breach — but the shell should fail closed too.
  const role = user?.role || "staff";
  const name = user?.name || "Admin";
  const isOwner = role === "owner";

  // Whether this account sees BOTH gyms. `isOwner` is not the right question for
  // anything group-wide any more: with the dashboards separated, a branch owner
  // is a full owner who happens to be locked to one gym.
  const superAdmin = await isSuperAdmin();

  const branches = await getAllBranches();

  // The branch indicator and the join badge both read getBranchScope() rather
  // than the admin_branch cookie. For a locked user the cookie is ignored when
  // data is queried, so trusting it here would print "All Branches" above one
  // branch's numbers. A throw (unassigned or deleted branch) is swallowed so the
  // shell still renders — the page inside it reports the real error.
  let currentBranchId: number | "all" = "all";
  try {
    const scope = await getBranchScope();
    if (scope.type === "single") currentBranchId = scope.branchId;
  } catch {
    currentBranchId = "all";
  }

  // 🔒 Permission checks — computed once for the whole navigation.
  // The dashboard is not among them: it is owner-only, so `isOwner` gates it
  // directly. A staff account with dashboard.canView used to reach /admin and
  // hit a runtime error there, so the entry points are gone for everyone but
  // the owner.
  const canSeeMembers = isOwner || (await hasPermission("members", "canView"));
  const canSeeReminders =
    isOwner || (await hasPermission("reminders", "canView"));
  // Enquiries and Equipment can be used add-only, so their links follow the same
  // predicate as their page guards — a link that shows for a page that then
  // redirects is how the redirect loop started.
  const canSeeEnquiries =
    isOwner || (await hasModulePageAccess("enquiries"));
  const canSeeEquipment =
    isOwner || (await hasModulePageAccess("equipment"));
  const canSeeImport = isOwner || (await hasPermission("import", "canView"));
  // Security is the login log. It has no branch column and cannot get one (an
  // attempt is recorded before anyone is authenticated), so it is main-owner
  // only — see the comment in admin/security/page.tsx.
  const canSeeSecurity = superAdmin;
  const canSeeTrainers =
    isOwner || (await hasPermission("trainers", "canView"));
  const canSeeStaff = isOwner || (await hasPermission("staff", "canView"));
  // Homepage testimonials are shared across both gyms, so one account curates
  // them. Matches the gate on the page and on the write actions.
  const canSeeReviews =
    (await canManageBrandContent()) ||
    ((await isBrandContentBranch()) &&
      (await hasPermission("reviews", "canView")));

  // Badge on the owner's "Join Requests" nav: how many online joins still need a
  // human, in the current view. That is people who filled the form without
  // paying (`pending`) plus the legacy screenshot rows still awaiting a ruling
  // (`claimed`). Gateway payments activate themselves and are never counted —
  // the badge is a call list, not a backlog of unread rows.
  // Wrapped so a DB hiccup can never take down the whole admin shell.
  let pendingJoinCount = 0;
  if (isOwner) {
    try {
      const statusFilter = inArray(onlineJoins.status, ["pending", "claimed"]);
      const rows = await db
        .select({ c: count() })
        .from(onlineJoins)
        .where(
          currentBranchId === "all"
            ? statusFilter
            : and(statusFilter, eq(onlineJoins.branchId, currentBranchId))
        );
      pendingJoinCount = Number(rows[0]?.c ?? 0);
    } catch {
      pendingJoinCount = 0;
    }
  }

  // Badge on the Enquiries nav: open enquiries whose follow-up date has come
  // round. A call list, same as the join badge — not a count of everything.
  // Wrapped for the same reason: a DB hiccup must not take the shell down.
  let dueEnquiryCount = 0;
  if (canSeeEnquiries) {
    // An add-only account counts only its own call list — the gym's total is
    // exactly the number it is not allowed to read back. `-1` is not a serial
    // id, so a null id would match nothing rather than everything.
    const ownOnly = !isOwner && !(await hasPermission("enquiries", "canView"));
    try {
      const rows = await db
        .select({ c: count() })
        .from(enquiries)
        .where(
          and(
            inArray(enquiries.status, ["new", "follow_up"]),
            isNotNull(enquiries.followUpDate),
            lte(enquiries.followUpDate, istDateString()),
            currentBranchId === "all"
              ? undefined
              : eq(enquiries.branchId, currentBranchId),
            ownOnly ? eq(enquiries.createdByUserId, user?.id ?? -1) : undefined
          )
        );
      dueEnquiryCount = Number(rows[0]?.c ?? 0);
    } catch {
      dueEnquiryCount = 0;
    }
  }

  const activeBranch =
    currentBranchId === "all"
      ? null
      : branches.find((b) => b.id === currentBranchId);
  const branchLabel = activeBranch ? activeBranch.name : "All Branches";
  // The top bar has to fit the wordmark and the branch indicator on a narrow
  // phone, so the pill shows the branch code ("NR", "SP") rather than the full
  // name. branchLabel still goes on the title attribute, and the drawer's
  // branch switcher spells every name out in full.
  const branchShort = activeBranch ? activeBranch.code : "All";

  const branchOptions = branches.map((b) => ({
    id: b.id,
    code: b.code,
    name: b.name,
  }));

  return (
    <div className="adm">
      <AdminShell
        name={name}
        branchLabel={branchLabel}
        branchShort={branchShort}
        tabs={{
          members: canSeeMembers,
          inactive: canSeeMembers,
          staff: canSeeStaff,
        }}
        footer={<LogoutButton className="adm-logout" iconSize={17} />}
      >
        <div className="adm-sec">{superAdmin ? "Active Branch" : "Your Gym"}</div>
        <BranchSwitcher
          branches={branchOptions}
          currentBranchId={currentBranchId}
          canSwitch={superAdmin}
        />

        <div className="adm-sec">Daily</div>
        {isOwner && (
          <AdmNavLink href="/admin" icon={<LayoutDashboard size={17} />} exact>
            Dashboard
          </AdmNavLink>
        )}
        {isOwner && isHistoryEnabled() && (
          <AdmNavLink href="/admin/history" icon={<History size={17} />}>
            History
          </AdmNavLink>
        )}
        {isOwner && (
          <AdmNavLink
            href="/admin/join-requests"
            icon={<Inbox size={17} />}
            count={pendingJoinCount}
          >
            Join Requests
          </AdmNavLink>
        )}
        {canSeeEnquiries && (
          <AdmNavLink
            href="/admin/enquiries"
            icon={<ClipboardList size={17} />}
            count={dueEnquiryCount}
          >
            Enquiries
          </AdmNavLink>
        )}
        {canSeeMembers && (
          <>
            <AdmNavLink href="/admin/members" icon={<Users size={17} />}>
              Members
            </AdmNavLink>
            <AdmNavLink href="/admin/inactive" icon={<UserX size={17} />}>
              Inactive Members
            </AdmNavLink>
          </>
        )}
        {canSeeReminders && (
          <AdmNavLink href="/admin/reminders" icon={<MessageCircle size={17} />}>
            Reminders
          </AdmNavLink>
        )}
        {canSeeEquipment && (
          <AdmNavLink href="/admin/cash-book" icon={<BookOpen size={17} />}>
            Cash Book
          </AdmNavLink>
        )}
        {canSeeImport && (
          <AdmNavLink href="/admin/import" icon={<Upload size={17} />}>
            Import Excel
          </AdmNavLink>
        )}

        {(canSeeTrainers ||
          canSeeStaff ||
          canSeeReviews ||
          canSeeSecurity ||
          isOwner) && <div className="adm-sec">Management</div>}

        {canSeeStaff && (
          <AdmNavLink href="/admin/staff" icon={<Briefcase size={17} />}>
            Staff
          </AdmNavLink>
        )}
        {canSeeTrainers && (
          <AdmNavLink href="/admin/trainers" icon={<UserCircle size={17} />}>
            Trainers
          </AdmNavLink>
        )}
        {canSeeReviews && (
          <AdmNavLink href="/admin/reviews" icon={<Star size={17} />}>
            Reviews
          </AdmNavLink>
        )}
        {isOwner && (
          <>
            <AdmNavLink href="/admin/plans" icon={<Tag size={17} />}>
              Plans &amp; Pricing
            </AdmNavLink>
            <AdmNavLink href="/admin/branch" icon={<Building2 size={17} />}>
              Branch Info
            </AdmNavLink>
            <AdmNavLink href="/admin/users" icon={<KeyRound size={17} />}>
              Staff Logins
            </AdmNavLink>
          </>
        )}
        {canSeeSecurity && (
          <AdmNavLink href="/admin/security" icon={<Shield size={17} />}>
            Security
          </AdmNavLink>
        )}
      </AdminShell>

      {/* .adm-page is the centred content column. On a phone it does nothing;
          on a laptop it caps the line length so text does not run the full
          width of a 27-inch monitor. */}
      <main className="adm-main">
        <div className="adm-page">{children}</div>
      </main>
    </div>
  );
}
