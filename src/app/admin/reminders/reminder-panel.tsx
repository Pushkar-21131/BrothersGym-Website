"use client";

import { sendSMSReminder } from "@/app/actions/sms";
import { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  MessageCircle,
  Search,
  Smartphone,
} from "lucide-react";
import toast from "react-hot-toast";
import { memberMatches } from "@/lib/member-search";
import { addDaysIso } from "@/lib/utils";
import {
  buildWhatsAppLink,
  formatDateIn,
  generateReminderMessage,
  generateSMSMessage,
  getSMSVariables,
  hasDialablePhone,
  type ReminderTemplateId,
} from "@/lib/whatsapp";

export type Member = {
  id: number;
  gymId: number;
  name: string;
  contactNumber: string;
  feeAmount: number;
  membershipExpiry: string;
  branchId: number;
  branchName: string | null;
};

type ReminderPanelProps = {
  members: Member[];
  today: string;
  showBranches: boolean;
  canSendWhatsApp: boolean;
  canSendSMS: boolean;
  hidePhone: boolean;
};

const EXPIRY_FILTERS = [
  { value: "upcoming", label: "Next 7 days" },
  { value: "recent", label: "Expired in last 30 days" },
  { value: "expired", label: "All expired" },
  { value: "all", label: "All members" },
] as const;

const WHATSAPP_TEMPLATES: { value: ReminderTemplateId; label: string }[] = [
  { value: "friendly", label: "Friendly English" },
  { value: "urgent", label: "Urgent Renewal" },
  { value: "professional", label: "Professional" },
  { value: "hindi", label: "Hindi Personalized" },
];

type ExpiryFilter = (typeof EXPIRY_FILTERS)[number]["value"];
type SortOrder = "expiry" | "oldest" | "name";

const PAGE_SIZE = 20;
const SMS_PRICE = 0.25;
const formatCount = new Intl.NumberFormat("en-IN");
const compareNames = new Intl.Collator("en-IN", { sensitivity: "base" });

function getReminderData(member: Member) {
  return {
    name: member.name,
    gymId: member.gymId,
    expiry: member.membershipExpiry,
    feeAmount: member.feeAmount,
  };
}

function membershipStatus(expiry: string, today: string, weekEnd: string) {
  if (expiry < today) return { tone: "off", label: "Expired" };
  if (expiry === today) return { tone: "warn", label: "Expires today" };
  if (expiry < weekEnd) return { tone: "warn", label: "Expiring soon" };
  return { tone: "ok", label: "Active" };
}

export default function ReminderPanel({
  members,
  today,
  showBranches,
  canSendWhatsApp,
  canSendSMS,
  hidePhone,
}: ReminderPanelProps) {
  const [search, setSearch] = useState("");
  const [expiryFilter, setExpiryFilter] = useState<ExpiryFilter | null>(null);
  const [branchFilter, setBranchFilter] = useState("all");
  const [sort, setSort] = useState<SortOrder>("expiry");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [templateId, setTemplateId] = useState<ReminderTemplateId>("friendly");
  const [customNote, setCustomNote] = useState("");
  const [useCustomOnly, setUseCustomOnly] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const messageSettings = useRef<HTMLDetailsElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  const [smsLoadingId, setSmsLoadingId] = useState<number | null>(null);
  const [bulkSmsProgress, setBulkSmsProgress] = useState<string | null>(null);

  const canWhatsApp = canSendWhatsApp && !hidePhone;
  const canSend = canWhatsApp || canSendSMS;
  const sendingBulk = bulkSmsProgress !== null;
  const sendingSMS = sendingBulk || smsLoadingId !== null;
  const weekEnd = addDaysIso(today, 7);
  const recentStart = addDaysIso(today, -30);
  const query = search.trim().replace(/^#\s*/, "").toLowerCase();

  // Searching starts across all expiry dates until a status is chosen explicitly.
  const activeFilter = expiryFilter ?? (query ? "all" : "upcoming");
  const branches = useMemo(() => {
    const names = new Map<number, string>();
    for (const member of members) {
      if (member.branchName) names.set(member.branchId, member.branchName);
    }
    return [...names].sort((a, b) => compareNames.compare(a[1], b[1]));
  }, [members]);

  const groups = useMemo(() => {
    const matches: Record<ExpiryFilter, Member[]> = {
      upcoming: [],
      recent: [],
      expired: [],
      all: [],
    };

    for (const member of members) {
      if (branchFilter !== "all" && String(member.branchId) !== branchFilter) continue;
      if (query && !memberMatches(member, query, "all", (field) =>
        hidePhone && field === "contactNumber"
      )) continue;

      matches.all.push(member);
      if (member.membershipExpiry < today) {
        matches.expired.push(member);
        if (member.membershipExpiry >= recentStart) matches.recent.push(member);
      } else if (member.membershipExpiry < weekEnd) {
        matches.upcoming.push(member);
      }
    }

    return matches;
  }, [members, branchFilter, query, hidePhone, today, recentStart, weekEnd]);

  const results = useMemo(() => {
    return [...groups[activeFilter]].sort((a, b) => {
      const byNumber = a.gymId - b.gymId || a.id - b.id;
      if (sort === "name") return compareNames.compare(a.name, b.name) || byNumber;

      const byExpiry = a.membershipExpiry.localeCompare(b.membershipExpiry);
      if (sort === "oldest") return byExpiry || byNumber;

      const aExpired = a.membershipExpiry < today;
      const bExpired = b.membershipExpiry < today;
      if (aExpired !== bExpired) return aExpired ? 1 : -1;
      return (aExpired ? -byExpiry : byExpiry) || byNumber;
    });
  }, [groups, activeFilter, sort, today]);

  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageMembers = results.slice(start, start + PAGE_SIZE);

  const reachableIds = useMemo(() => new Set(
    canSend
      ? members.filter((m) => hidePhone || hasDialablePhone(m.contactNumber)).map((m) => m.id)
      : []
  ), [members, canSend, hidePhone]);
  const selectedMembers = members.filter((m) => reachableIds.has(m.id) && selectedIds.has(m.id));
  const reachableResults = results.filter((m) => reachableIds.has(m.id));
  const reachablePage = pageMembers.filter((m) => reachableIds.has(m.id));
  const pageSelected = reachablePage.length > 0 && reachablePage.every((m) => selectedIds.has(m.id));
  const selectedOutsideResults =
    selectedMembers.length - reachableResults.filter((m) => selectedIds.has(m.id)).length;

  const previewMember = results.find((m) => m.id === previewId) ?? pageMembers[0];
  const whatsappPreview = previewMember && canWhatsApp ? whatsappMessage(previewMember) : "";
  const smsPreview = previewMember && canSendSMS
    ? generateSMSMessage("reminder", getReminderData(previewMember))
    : "";
  const hasFilters = search !== "" || expiryFilter !== null || branchFilter !== "all" || sort !== "expiry";

  function clearFilters() {
    setSearch("");
    setExpiryFilter(null);
    setBranchFilter("all");
    setSort("expiry");
    setPage(1);
  }

  function chooseExpiry(next: ExpiryFilter) {
    setExpiryFilter(next);
    setPage(1);
  }

  function changePage(next: number) {
    setPage(next);
    resultsHeading.current?.focus();
  }

  function updateSelection(rows: Member[], checked: boolean) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      for (const member of rows) {
        if (checked) next.add(member.id);
        else next.delete(member.id);
      }
      return next;
    });
  }

  function showPreview(member: Member) {
    setPreviewId(member.id);
    if (messageSettings.current) {
      messageSettings.current.open = true;
      messageSettings.current.querySelector("summary")?.focus();
    }
  }

  function whatsappMessage(member: Member) {
    if (useCustomOnly) {
      return customNote
        .replaceAll("{name}", member.name)
        .replaceAll("{gymId}", String(member.gymId))
        .replaceAll("{expiry}", member.membershipExpiry)
        .replaceAll("{fee}", `₹${member.feeAmount}`);
    }
    return generateReminderMessage(templateId, { ...getReminderData(member), customNote });
  }

  function openWhatsApp(member: Member) {
    const message = whatsappMessage(member);
    if (!message.trim()) {
      toast.error("Write a WhatsApp message first.");
      showPreview(member);
      return;
    }

    window.open(buildWhatsAppLink(member.contactNumber, message), "_blank", "noopener,noreferrer");
  }

  function openSelectedWhatsApp() {
    if (useCustomOnly && !customNote.trim()) {
      toast.error("Write a WhatsApp message first.");
      showPreview(selectedMembers[0]);
      return;
    }
    if (window.confirm(
      `Open WhatsApp for ${selectedMembers.length} selected members?\n\nYour browser may block multiple tabs.`
    )) {
      for (const member of selectedMembers) openWhatsApp(member);
    }
  }

  async function sendOneSMS(member: Member) {
    const data = getReminderData(member);
    const text = generateSMSMessage("reminder", data);
    const recipient = hidePhone ? member.name : `${member.name} (${member.contactNumber})`;
    if (!window.confirm(
      `Send this SMS to ${recipient}?\n\n"${text}"\n\nEstimated cost: ₹${SMS_PRICE.toFixed(2)}`
    )) return;

    setSmsLoadingId(member.id);
    try {
      const result = await sendSMSReminder(member.id, getSMSVariables(data), text);
      if (result.error) toast.error(result.error);
      else toast.success(`SMS sent to ${member.name}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send SMS.");
    } finally {
      setSmsLoadingId(null);
    }
  }

  async function sendSelectedSMS() {
    const recipients = selectedMembers;
    const estimatedCost = (recipients.length * SMS_PRICE).toFixed(2);
    if (!window.confirm(
      `Send SMS reminders to ${recipients.length} selected members?\n\nEstimated cost: ₹${estimatedCost}\n\nMessages will be sent one by one.`
    )) return;

    const sentIds = new Set<number>();
    try {
      for (const [index, member] of recipients.entries()) {
        setBulkSmsProgress(`Sending SMS ${index + 1} of ${recipients.length}`);
        const data = getReminderData(member);
        try {
          const result = await sendSMSReminder(
            member.id, getSMSVariables(data), generateSMSMessage("reminder", data)
          );
          if (!result.error) sentIds.add(member.id);
        } catch {
          // Continue the batch and keep this recipient selected for review.
        }
        if (index < recipients.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }

      const failed = recipients.length - sentIds.size;
      if (sentIds.size) toast.success(`${sentIds.size} SMS sent.`);
      if (failed) toast.error(`${failed} SMS failed. Those members are still selected.`);
    } finally {
      setSelectedIds((previous) => new Set([...previous].filter((id) => !sentIds.has(id))));
      setBulkSmsProgress(null);
    }
  }

  return (
    <div className="adm-pagebody adm-reminders">
      <section className="adm-reminders-filters" aria-label="Find members">
        <div className="adm-reminders-controls">
          <div className="adm-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search members"
              placeholder={hidePhone ? "Search name or M.No" : "Search name, M.No or phone"}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          {showBranches && branches.length > 1 && (
            <select
              className="adm-select"
              aria-label="Filter by branch"
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All branches</option>
              {branches.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <select
            className="adm-select"
            aria-label="Sort members"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as SortOrder);
              setPage(1);
            }}
          >
            <option value="expiry">
              {activeFilter === "expired" || activeFilter === "recent"
                ? "Most recent first" : "Upcoming first"}
            </option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>

        <div className="adm-reminders-filter-row">
          <div className="adm-chips adm-reminders-chips" role="group" aria-label="Filter by expiry">
            {EXPIRY_FILTERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={`adm-chip${activeFilter === value ? " active" : ""}`}
                onClick={() => chooseExpiry(value)}
                aria-pressed={activeFilter === value}
              >
                {label} <span>{formatCount.format(groups[value].length)}</span>
              </button>
            ))}
          </div>
          {hasFilters && (
            <button type="button" className="adm-reminders-text-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      </section>

      {canSend && (
        <details ref={messageSettings} className="adm-reminders-settings">
          <summary>
            <MessageCircle size={17} aria-hidden="true" />
            <span>Message settings</span>
            {canWhatsApp && (
              <small>{useCustomOnly ? "Custom message" : WHATSAPP_TEMPLATES.find((t) => t.value === templateId)?.label}</small>
            )}
            <ChevronDown size={16} aria-hidden="true" className="adm-reminders-chevron" />
          </summary>
          <div className={`adm-reminders-composer${canWhatsApp ? " with-template" : ""}`}>
            {canWhatsApp && (
              <div>
                <div className="adm-field">
                  <label className="adm-label" htmlFor="rm-template">WhatsApp template</label>
                  <select
                    id="rm-template"
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value as ReminderTemplateId)}
                    disabled={useCustomOnly}
                    className="adm-select"
                  >
                    {WHATSAPP_TEMPLATES.map(({ value, label }) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
                <div className="adm-field">
                  <label className="adm-label" htmlFor="rm-note">Personal message or note</label>
                  <textarea
                    id="rm-note"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    rows={3}
                    placeholder="Hi {name}, can you stop by to renew your membership?"
                    className="adm-textarea"
                    aria-describedby="rm-note-variables"
                  />
                  <p className="adm-hint" id="rm-note-variables">
                    Variables {"{name}"} {"{gymId}"} {"{expiry}"} {"{fee}"}
                  </p>
                </div>
                <label className="adm-switch">
                  <span className="adm-switch-text">
                    <span className="adm-switch-title">Use only my message</span>
                    <span className="adm-switch-sub">WhatsApp only</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={useCustomOnly}
                    onChange={(e) => setUseCustomOnly(e.target.checked)}
                  />
                  <span className="adm-switch-track" aria-hidden="true" />
                </label>
              </div>
            )}
            <div className="adm-reminders-preview">
              {previewMember ? (
                <>
                  <h3>Preview for {previewMember.name} <span>#{previewMember.gymId}</span></h3>
                  {canWhatsApp && (
                    <div>
                      <p className="adm-label">WhatsApp</p>
                      <pre className="adm-pre">{whatsappPreview || "Write a WhatsApp message to see a preview."}</pre>
                    </div>
                  )}
                  {canSendSMS && (
                    <div>
                      <p className="adm-label">SMS · Approved template</p>
                      <pre className="adm-pre sms">{smsPreview}</pre>
                    </div>
                  )}
                </>
              ) : (
                <p className="adm-hint">Find a member to preview their reminder.</p>
              )}
            </div>
          </div>
        </details>
      )}

      <section aria-labelledby="reminder-members-title">
        <div className="adm-reminders-list-head">
          <div>
            <h2 id="reminder-members-title" ref={resultsHeading} tabIndex={-1}>Members</h2>
            <p role="status">
              {results.length
                ? `Showing ${formatCount.format(start + 1)}–${formatCount.format(start + pageMembers.length)} of ${formatCount.format(results.length)}`
                : "0 members found"}
            </p>
          </div>
          {reachablePage.length > 0 && (
            <div className="adm-reminders-actions">
              <button
                type="button"
                className="adm-btn sm"
                disabled={sendingBulk}
                onClick={() => updateSelection(reachablePage, !pageSelected)}
              >
                {pageSelected ? "Deselect page" : "Select page"}
              </button>
              {reachableResults.length > reachablePage.length && (
                <button
                  type="button"
                  className="adm-btn sm"
                  disabled={sendingBulk || reachableResults.every((m) => selectedIds.has(m.id))}
                  onClick={() => updateSelection(reachableResults, true)}
                >
                  Select all {formatCount.format(reachableResults.length)}
                  {reachableResults.length < results.length ? " with phones" : " results"}
                </button>
              )}
            </div>
          )}
        </div>

        {selectedMembers.length > 0 && (
          <div className="adm-reminders-selection">
            <div className="adm-reminders-actions">
              <p role="status">
                <strong>{formatCount.format(selectedMembers.length)} selected</strong>
                {selectedOutsideResults > 0 && ` · ${formatCount.format(selectedOutsideResults)} outside these results`}
              </p>
              <button
                type="button"
                className="adm-reminders-text-button"
                disabled={sendingBulk}
                onClick={() => setSelectedIds(new Set())}
              >
                Clear selection
              </button>
            </div>
            <div className="adm-reminders-actions">
              {canWhatsApp && (
                <button type="button" className="adm-btn adm-reminders-whatsapp" onClick={openSelectedWhatsApp}>
                  <MessageCircle size={16} aria-hidden="true" /> WhatsApp selected
                </button>
              )}
              {canSendSMS && (
                <button
                  type="button"
                  className="adm-btn adm-reminders-sms"
                  onClick={sendSelectedSMS}
                  disabled={sendingSMS}
                >
                  <Smartphone size={16} aria-hidden="true" />
                  {bulkSmsProgress ?? `SMS selected · ₹${(selectedMembers.length * SMS_PRICE).toFixed(2)}`}
                </button>
              )}
              {bulkSmsProgress && <p className="sr-only" role="status">{bulkSmsProgress}</p>}
            </div>
          </div>
        )}

        {pageMembers.length > 0 ? (
          <ul className="adm-reminders-list">
            {pageMembers.map((member) => {
              const status = membershipStatus(member.membershipExpiry, today, weekEnd);
              const reachable = reachableIds.has(member.id);
              const selected = reachable && selectedIds.has(member.id);
              const hasNumber = hasDialablePhone(member.contactNumber);
              return (
                <li className={`adm-reminders-row${selected ? " selected" : ""}`} key={member.id}>
                  {reachable && (
                    <label className="adm-tick">
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={sendingBulk}
                        aria-label={`Select ${member.name}, M.No ${member.gymId}${showBranches && member.branchName ? `, ${member.branchName}` : ""}`}
                        onChange={(e) => updateSelection([member], e.target.checked)}
                      />
                    </label>
                  )}
                  <div className="adm-reminders-member">
                    <strong>{member.name}</strong>
                    <div className="adm-reminders-meta">
                      <span>#{member.gymId}</span>
                      {showBranches && member.branchName && <span>{member.branchName}</span>}
                      {!hidePhone && (
                        hasNumber
                          ? <a className="adm-link" href={`tel:${member.contactNumber}`}>{member.contactNumber}</a>
                          : <span>No phone number</span>
                      )}
                    </div>
                  </div>
                  <div className="adm-reminders-expiry">
                    <span className={`adm-tag ${status.tone}`}>{status.label}</span>
                    <time dateTime={member.membershipExpiry}>{formatDateIn(member.membershipExpiry)}</time>
                  </div>
                  {canSend && (
                    <div className="adm-reminders-actions adm-reminders-row-actions">
                      <button
                        type="button"
                        className="adm-btn sm"
                        onClick={() => showPreview(member)}
                        aria-label={`Preview reminder for ${member.name}`}
                      >
                        <Eye size={15} aria-hidden="true" /> Preview
                      </button>
                      {canWhatsApp && hasNumber && (
                        <button
                          type="button"
                          className="adm-btn sm adm-reminders-whatsapp"
                          onClick={() => openWhatsApp(member)}
                          aria-label={`WhatsApp ${member.name}`}
                        >
                          <MessageCircle size={15} aria-hidden="true" /> WhatsApp
                        </button>
                      )}
                      {canSendSMS && reachable && (
                        <button
                          type="button"
                          className="adm-btn sm adm-reminders-sms"
                          onClick={() => sendOneSMS(member)}
                          disabled={sendingSMS}
                          aria-label={`SMS ${member.name}`}
                        >
                          <Smartphone size={15} aria-hidden="true" />
                          {smsLoadingId === member.id ? "Sending…" : `SMS ₹${SMS_PRICE.toFixed(2)}`}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="adm-empty adm-reminders-empty">
            <p className="adm-empty-title">No matching members</p>
            <p className="adm-empty-text">
              {members.length ? "Try another search or change the expiry filter." : "There are no members in this branch view."}
            </p>
            {members.length > 0 && activeFilter !== "all" && (
              <button type="button" className="adm-btn" onClick={() => chooseExpiry("all")}>
                View all members
              </button>
            )}
          </div>
        )}

        {pages > 1 && (
          <nav className="adm-reminders-pagination" aria-label="Member results pages">
            <button
              type="button"
              className="adm-btn"
              disabled={currentPage === 1}
              onClick={() => changePage(currentPage - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" /> Previous
            </button>
            <span>Page {currentPage} of {pages}</span>
            <button
              type="button"
              className="adm-btn"
              disabled={currentPage === pages}
              onClick={() => changePage(currentPage + 1)}
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
