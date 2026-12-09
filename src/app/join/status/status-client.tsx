"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Phone,
} from "lucide-react";
import { getJoinStatus, pollJoinStatus } from "@/app/actions/payments";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { formatDayIST } from "@/lib/manual-join";
import JoinHeader from "../join-header";

type StatusResult = {
  status: string;
  reference: string;
  memberName: string;
  branchName: string;
  branchPhone: string | null;
  gymId: number | null;
  expiry: string | null;
  hasProof: boolean;
};

/**
 * How often the page re-checks a request that's waiting on the owner, and how
 * long it keeps doing so.
 *
 * 8 seconds is fast enough that a confirmation appears while the member is still
 * looking at the page, and slow enough to stay far inside the poll endpoint's
 * budget (240 per 15 minutes per request — see pollJoinStatus). The 30-minute
 * ceiling is there so a tab left open overnight doesn't poll until the token
 * expires; past that the member gets an explicit refresh button.
 *
 * `pending` gets a slower interval, because what it is waiting for is different
 * in kind. A `claimed` row was waiting on the owner to glance at a screenshot he
 * already had — minutes away, and worth watching at 8s. A pending row is waiting
 * on a phone call that may not happen until tomorrow, so a fast poll spends 225
 * function invocations on an event that will almost certainly land long after the
 * tab is closed. 20s cuts that by ~60% and costs the member nothing they'd
 * notice.
 */
const POLL_INTERVAL_MS = 8000;
const POLL_INTERVAL_PENDING_MS = 20000;
const POLL_MAX_MS = 30 * 60 * 1000;

// Per-status presentation: heading, one-line explanation, and a colour accent.
const STATUS_COPY: Record<
  string,
  { title: string; text: string; tone: "wait" | "good" | "bad" }
> = {
  pending: {
    title: "Payment pending",
    text: "Contact or visit your branch to finish your request. Your Gym ID appears after the gym confirms payment.",
    tone: "wait",
  },
  claimed: {
    // LEGACY. Only reachable by rows created under the old screenshot flow;
    // nothing sets this status now. Left accurate for those rows rather than
    // rewritten, because for them it is still exactly what is happening.
    title: "Payment under review",
    text: "The gym is checking its payment records. Your Gym ID appears once the payment is confirmed.",
    tone: "wait",
  },
  paid: {
    title: "Membership confirmed",
    text: "Show your Gym ID at the front desk.",
    tone: "good",
  },
  rejected: {
    title: "Request cancelled",
    text: "Contact your branch with the reference if you’ve already paid or need help with this request.",
    tone: "bad",
  },
  failed: {
    title: "Request incomplete",
    text: "Start a new request or contact your branch for help.",
    tone: "bad",
  },
};

/**
 * Statuses that can still change on their own, and are therefore worth polling.
 *
 * `pending` is in here now and wasn't before. Under the old flow a pending row
 * was waiting on the *member* to attach a screenshot, so polling it was pointless
 * — nothing would move until they acted. Now a pending row is waiting on the
 * OWNER to take the money and press confirm, which is exactly the kind of change
 * the member wants to watch arrive.
 */
const LIVE_STATUSES = new Set(["pending", "claimed"]);

export default function StatusClient({
  initialRef = "",
}: {
  initialRef?: string;
}) {
  const [reference, setReference] = useState(initialRef);
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<StatusResult | null>(null);
  // Signed, short-lived, and specific to this one request. Exchanged for the
  // reference+phone match below so the polling loop never re-sends either.
  const [pollToken, setPollToken] = useState("");
  const [pollStopped, setPollStopped] = useState(false);
  const activeToken = useRef("");
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const resultReference = result?.reference;

  useEffect(() => {
    if (error) errorMessage.current?.focus();
    else if (resultReference) resultHeading.current?.focus();
  }, [error, resultReference]);

  async function handleCheck(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    setError("");
    setResult(null);
    activeToken.current = "";
    setPollToken("");
    setPollStopped(false);

    if (!reference.trim()) {
      setError("Enter your reference code.");
      return;
    }
    if (phone.replace(/\D/g, "").length < 10) {
      setError("Enter the 10-digit mobile number you registered with.");
      return;
    }

    setLoading(true);
    try {
      const res = await getJoinStatus({ reference: reference.trim(), phone: phone.trim() });
      if ("error" in res) {
        setError(res.error || "Couldn’t check that request. Check both fields and try again.");
        return;
      }

      setResult({
        status: res.status,
        reference: res.reference,
        memberName: res.memberName,
        branchName: res.branchName,
        branchPhone: res.branchPhone,
        gymId: res.gymId,
        expiry: res.expiry,
        hasProof: res.hasProof,
      });
      activeToken.current = res.pollToken;
      setPollToken(res.pollToken);
    } catch {
      setError("Couldn’t check your status. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  const status = result?.status ?? null;

  /**
   * Re-check the request without the member touching anything.
   *
   * Kept in a callback so both the interval and the "check now" button run the
   * exact same path. It merges rather than replaces, because the poll response
   * deliberately carries only what can change — the member's name, amount and
   * branch are already on screen and there's no reason to send them again.
   */
  const refresh = useCallback(async (): Promise<void> => {
    if (!pollToken || activeToken.current !== pollToken) return;
    try {
      const res = await pollJoinStatus({ token: pollToken });
      if (activeToken.current !== pollToken) return;

      if ("error" in res) {
        if (res.error === "expired") {
          activeToken.current = "";
          setPollToken("");
          setPollStopped(true);
        }
        return;
      }

      setResult((prev) => {
        if (!prev || !LIVE_STATUSES.has(prev.status)) return prev;
        const gymId = res.gymId ?? prev.gymId;
        const expiry = res.expiry ?? prev.expiry;
        if (prev.status === res.status && prev.gymId === gymId &&
            prev.expiry === expiry && prev.hasProof === res.hasProof) return prev;
        return { ...prev, status: res.status, gymId, expiry, hasProof: res.hasProof };
      });
    } catch {
      // The next scheduled check can recover from a network failure.
    }
  }, [pollToken]);

  /**
   * Live polling while — and only while — the request is actually waiting on the
   * owner.
   *
   * This is the whole point of the status page. Watching it flip to "confirmed"
   * by itself is what turns "did my money vanish?" into "the gym is on it", and
   * it costs nothing on a free tier. Terminal statuses stop the loop, so a
   * confirmed or cancelled request polls zero times.
   */
  useEffect(() => {
    if (!pollToken || !status || !LIVE_STATUSES.has(status) || pollStopped)
      return;

    const startedAt = Date.now();
    let stop = false;

    const tick = () => {
      if (stop) return;
      // A backgrounded tab is nobody's anxiety. Don't spend polls on it — the
      // visibility handler below catches up the moment it returns.
      if (document.hidden) return;
      if (Date.now() - startedAt > POLL_MAX_MS) {
        setPollStopped(true);
        return;
      }
      void refresh();
    };

    const id = setInterval(
      tick,
      status === "pending" ? POLL_INTERVAL_PENDING_MS : POLL_INTERVAL_MS
    );
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollToken, status, pollStopped, refresh]);

  const copy = result ? STATUS_COPY[result.status] ?? STATUS_COPY.pending : null;
  const isLive =
    Boolean(pollToken) &&
    Boolean(status) &&
    LIVE_STATUSES.has(status as string) &&
    !pollStopped;

  function ownerWhatsAppLink(r: StatusResult): string {
    const msg =
      `Hi Brothers Gym! I'm checking on my membership.\n\n` +
      `Reference: ${r.reference}\n` +
      `Name: ${r.memberName}\n\n` +
      `Could you please let me know the status? Thank you! 🙏`;
    return buildWhatsAppLink(r.branchPhone || "", msg);
  }

  const isPaid = status === "paid";
  const progressIndex = isPaid ? (result?.gymId ? 3 : 2) : 1;
  const StatusIcon = copy?.tone === "good" ? CircleCheck : copy?.tone === "bad" ? CircleAlert : Clock3;

  return (
    <div className="join-page">
      <JoinHeader
        actionHref="/join"
        actionLabel="Join or renew"
        skipLabel="Skip to status lookup"
      />

      <main id="join-main" className="join-shell join-main join-status-main" tabIndex={-1}>
        <div className="join-status-layout">
          <header className="join-status-intro">
            <h1>Membership <span>status</span></h1>
            <p className="join-description">
              Check payment and activation for your new membership or renewal.
            </p>
          </header>

          <div className="join-status-lookup">
            <form className="join-status-panel" onSubmit={handleCheck} aria-label="Membership status lookup">
              <div className="join-status-fields">
                <div className="join-field">
                  <label htmlFor="status-ref">Reference code</label>
                  <input
                    id="status-ref"
                    name="reference"
                    type="text"
                    placeholder="e.g. BG-NR-000123"
                    value={reference}
                    onChange={(e) => {
                      setReference(e.target.value);
                      setError("");
                    }}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    required
                  />
                </div>
                <div className="join-field">
                  <label htmlFor="status-phone">Registered mobile number</label>
                  <input
                    id="status-phone"
                    name="phone"
                    type="tel"
                    inputMode="numeric"
                    placeholder="10-digit mobile number"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setError("");
                    }}
                    autoComplete="tel-national"
                    required
                  />
                </div>
              </div>

              {error && <p className="join-error" role="alert" ref={errorMessage} tabIndex={-1}>{error}</p>}
              <button type="submit" className="join-primary join-submit" disabled={loading}>
                {loading ? <LoaderCircle className="join-spinner" size={18} aria-hidden="true" /> : null}
                {loading ? "Checking status…" : "Check status"}
                {loading ? null : <ArrowRight size={17} aria-hidden="true" />}
              </button>
              <p className="join-status-privacy">
                <LockKeyhole size={15} aria-hidden="true" />
                <span>Details appear after your reference and mobile number match.</span>
              </p>
            </form>

            {result && copy && (
              <section className="join-status-panel join-status-result" data-tone={copy.tone} aria-labelledby="status-result-title">
                <div className="join-status-result-heading">
                  <StatusIcon size={22} aria-hidden="true" />
                  <h2 id="status-result-title" ref={resultHeading} tabIndex={-1}>{copy.title}</h2>
                </div>
                <p className="join-description" role="status">
                  {status === "claimed" && result.hasProof
                    ? "The gym is checking your payment screenshot. Your Gym ID appears once the payment is confirmed."
                    : isPaid && !result.gymId
                      ? "Ask your branch for your Gym ID on your next visit."
                      : copy.text}
                </p>

                {copy.tone !== "bad" && (
                  <ol className="join-progress join-status-progress" aria-label="Request progress">
                    {["Request", "Payment", "Gym ID"].map((label, index) => (
                      <li
                        key={label}
                        className={index < progressIndex ? "complete" : undefined}
                        aria-current={index === progressIndex ? "step" : undefined}
                      >
                        {index < progressIndex ? (
                          <>
                            <Check size={15} aria-hidden="true" />
                            <span className="sr-only">Completed </span>
                          </>
                        ) : <span>{index + 1}</span>}
                        {label}
                      </li>
                    ))}
                  </ol>
                )}

                <dl className="join-summary-lines">
                  <div><dt>Branch</dt><dd>{result.branchName}</dd></div>
                  <div><dt>Reference code</dt><dd translate="no">{result.reference}</dd></div>
                  {isPaid && (
                    <>
                      <div><dt>Member</dt><dd>{result.memberName}</dd></div>
                      {result.gymId ? (
                        <div className="join-status-gym-id"><dt>Gym ID</dt><dd>#{result.gymId}</dd></div>
                      ) : null}
                      {result.expiry && (
                        <div><dt>Valid through</dt><dd>{formatDayIST(result.expiry)}</dd></div>
                      )}
                    </>
                  )}
                </dl>

                {status && LIVE_STATUSES.has(status) && (
                  <div className="join-status-updates">
                    {isLive ? (
                      <p role="status">Updates automatically while this page is open.</p>
                    ) : pollToken ? (
                      <button
                        type="button"
                        className="join-secondary"
                        onClick={() => {
                          setPollStopped(false);
                          void refresh();
                        }}
                      >
                        Check again now
                      </button>
                    ) : (
                      <p>Use <strong>Check status</strong> to resume updates.</p>
                    )}
                  </div>
                )}

                {!isPaid && (
                  <div className="join-result-actions">
                    {result.branchPhone?.trim() ? (
                      <>
                        <a className="join-secondary" href={`tel:${result.branchPhone}`}>
                          <Phone size={16} aria-hidden="true" /> Call the branch
                        </a>
                        <a
                          className="join-secondary"
                          href={ownerWhatsAppLink(result)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <MessageCircle size={16} aria-hidden="true" /> WhatsApp
                        </a>
                      </>
                    ) : (
                      <Link href="/contact" className="join-secondary">Contact the gym</Link>
                    )}
                    {status === "failed" && <Link href="/join" className="join-text-button">Start a new request</Link>}
                  </div>
                )}
              </section>
            )}
          </div>

          <section className="join-status-help" aria-labelledby="status-help-title">
            <h2 id="status-help-title">Where to find your reference</h2>
            <p className="join-description">
              Look on the confirmation screen after submitting your request or in your confirmation email.
              Use the mobile number you entered on the request.
            </p>
            <Link href="/contact" className="join-text-button">
              Get help from the gym <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </section>
        </div>
      </main>
    </div>
  );
}
