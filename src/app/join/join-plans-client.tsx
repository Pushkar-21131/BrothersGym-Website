"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import Script from "next/script";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, LoaderCircle, MessageCircle, Phone } from "lucide-react";
import toast from "react-hot-toast";
import {
  createOnlineJoinOrder,
  verifyOnlinePayment,
  lookupMemberSecure,
  getPublicPlansForBranch,
  createJoinLead,
} from "@/app/actions/payments";
import { buildWhatsAppLink, formatDateIn } from "@/lib/whatsapp";
import { formatINR, istDateString } from "@/lib/utils";
import { CHECKOUT_LOGO_DATA_URI } from "@/lib/checkout-logo";
import TurnstileWidget from "@/app/components/turnstile-widget";
import { useRevealOnScroll } from "@/app/components/use-reveal-on-scroll";
import { useSiteTheme } from "@/app/components/site-theme-select";
import JoinHeader from "./join-header";

declare global {
  interface Window {
    Razorpay: any;
  }
}

/**
 * Opening hours per branch, shown as the badge on the branch card.
 *
 * There is no hours column in `branches`, and the same two strings are already
 * stated on /contact and in the /plans fee FAQ. A branch code with no entry
 * simply renders no badge, so a new branch is safe.
 */
const BRANCH_HOURS: Record<string, string> = {
  NR: "Full day",
  SP: "Split timings",
};

/**
 * The branch card's photo.
 *
 * Keyed on code rather than stored in the DB: these are each branch's cover
 * photo taken from its own Google listing. A branch with no entry falls back to
 * the homepage still rather than rendering an empty card.
 *
 * Two different photos is the point — the cards previously shared one still,
 * so the picker could not show what either branch actually looks like.
 */
const BRANCH_PHOTO: Record<string, string> = {
  NR: "/images/branch-nangal-raya.jpg",
  SP: "/images/branch-sagar-pur.jpg",
};

function branchPhoto(code: string) {
  return BRANCH_PHOTO[code] ?? "/images/hero-poster.jpg";
}

/** Price per 30 days, so a 3-month and a 12-month row compare like for like. */
function monthlyRate(plan: Pick<Plan, "price" | "durationDays">) {
  return Math.round((plan.price / plan.durationDays) * 30);
}

type Branch = {
  id: number;
  code: string;
  name: string;
  address: string;
  phone: string | null;
};

type Plan = {
  id: number;
  code: string;
  name: string;
  price: number;
  durationDays: number;
  description: string | null;
  includesCardio: boolean;
};

type VerifiedMember = {
  id: number;
  gymId: number;
  branchId: number;
  name: string;
  contactNumber: string;
  currentExpiry: string;
  lastPlan: string | null;
};

// Everything the fallback contact screen needs, returned by createJoinLead.
//
// No UPI fields, no QR, no payable amount to transfer anywhere: on this path the
// member pays the owner directly, off the website entirely. What they get is a
// reference to quote and two ways to reach the gym.
type LeadInfo = {
  joinId: number;
  reference: string;
  amount: number;
  planName: string;
  planDurationDays: number;
  branchName: string;
  branchPhone: string | null;
  branchAddress: string;
  email: string | null;
  isRenewal: boolean;
  phone: string;
  /** Their own name — the owner needs to know who they're calling. */
  memberName: string;
  /**
   * Why they landed here, which is the only thing that changes on the screen:
   *   off        online payment is switched off for the whole site
   *   failed     the gateway couldn't start, or wouldn't open
   *   dismissed  they closed the checkout without paying
   *
   * "dismissed" is the one case where the member chose this, so it must not read
   * like an apology for a broken website.
   */
  reason: "off" | "failed" | "dismissed";
};

/** What the gateway hands back once a payment is captured and verified. */
type PaidInfo = {
  gymId: number;
  expiry: string;
  amount: number;
  memberName: string;
  planName?: string;
  branchName: string;
  isRenewal: boolean;
  /** The address the confirmation went to, or null when none was sent. */
  emailedTo: string | null;
};

export default function JoinPlansClient({
  initialBranches,
  paymentMode = "razorpay",
}: {
  initialBranches: Branch[];
  paymentMode?: "razorpay" | "contact";
}) {
  // Steps 1–3 are the funnel (branch → plan → details). 4 = contact the gym
  // (online payment didn't happen), 5 = paid and confirmed.
  //
  // Only ONE of 4 and 5 is ever reachable for a given attempt, and which one is
  // decided by whether money moved: the gateway's success handler jumps to 5,
  // every way of not paying lands on 4. Step 4 no longer takes any payment, so
  // there is no path from 4 to 5.
  const theme = useSiteTheme();
  // Touch screens never hover; this brings the grey branch photos into colour
  // as they cross the middle of the screen, the phone equivalent of hover.
  useRevealOnScroll(".join-branch-card, .join-branch-summary");
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [selectedBranch, setSelectedBranch] = useState<Branch | null>(null);
  const [memberType, setMemberType] = useState<"new" | "renewal">("new");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [planFilter, setPlanFilter] = useState<"cardio" | "hardcore">("cardio");

  const [searchGymId, setSearchGymId] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [verified, setVerified] = useState<VerifiedMember | null>(null);

  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string>("");
  const [consentChecked, setConsentChecked] = useState(false);

  // Captcha, required before the form will submit.
  //
  // Only createJoinLead verifies the token server-side — it is the action that
  // sends email, and email is the resource worth protecting. But the token is
  // demanded on EVERY submit, including the gateway path, because the gateway
  // path falls back to createJoinLead the moment Razorpay is unreachable. A
  // token gathered only on the fallback would mean asking someone to solve a
  // captcha after their payment already failed, which is the worst possible
  // moment to add a step.
  //
  // captchaKey remounts the widget. Turnstile tokens are single-use, so once a
  // submit has spent one the widget has to be reset before the next attempt or
  // a retry is rejected for a reason the member cannot see.
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaKey, setCaptchaKey] = useState(0);

  // Fallback (contact-the-owner) flow state.
  const [leadInfo, setLeadInfo] = useState<LeadInfo | null>(null);
  // Set when the gateway captured the payment — this is what step 5 renders.
  const [paidInfo, setPaidInfo] = useState<PaidInfo | null>(null);

  const requestIdRef = useRef(0);
  const previousStep = useRef(step);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const verificationHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (previousStep.current !== step) {
      previousStep.current = step;
      stepHeading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    } else if (step === 2 && verified) {
      verificationHeading.current?.focus();
    }
  }, [step, verified]);

  async function loadPlans(branchId: number) {
    const requestId = ++requestIdRef.current;
    setPlans([]);
    setPlansLoading(true);
    setPlansError(false);
    try {
      const branchPlans = await getPublicPlansForBranch(branchId);
      if (requestIdRef.current === requestId) setPlans(branchPlans);
    } catch {
      if (requestIdRef.current === requestId) setPlansError(true);
    } finally {
      if (requestIdRef.current === requestId) setPlansLoading(false);
    }
  }

  function selectBranch(b: Branch) {
    setSelectedBranch(b);
    setSelectedPlan(null);
    setMemberType("new");
    setVerified(null);
    setSearchGymId("");
    setSearchPhone("");
    setLookupError("");
    setPlanFilter("cardio");
    void loadPlans(b.id);
    setStep(2);
  }

  /**
   * Pick a plan without leaving the step.
   *
   * The row is a radio, and the dock below the fold carries the one action
   * that moves on, so a member can compare two durations before committing.
   * The renewal guard stays: the price is hidden until the member is verified,
   * because otherwise a stranger can read any member's plan off this screen.
   */
  function selectPlan(plan: Plan) {
    if (memberType === "renewal" && !verified) {
      document.getElementById("renew-gym-id")?.focus();
      return;
    }

    setSelectedPlan(plan);
  }

  function backToBranch() {
    requestIdRef.current++;
    setSelectedBranch(null);
    setSelectedPlan(null);
    setPlans([]);
    setVerified(null);
    setLookupLoading(false);
    setLookupError("");
    setConsentChecked(false);
    setCaptchaToken("");
    setFormError("");
    setStep(1);
  }

  // Full reset back to the start — used by "start again" on the contact and
  // success screens.
  function resetAll() {
    setSelectedBranch(null);
    setSelectedPlan(null);
    setPlans([]);
    setVerified(null);
    setMemberType("new");
    setSearchGymId("");
    setSearchPhone("");
    setLeadInfo(null);
    setPaidInfo(null);
    setConsentChecked(false);
    setCaptchaToken("");
    setFormError("");
    setStep(1);
  }

  function switchToRenewal() {
    setMemberType("renewal");
    setSelectedPlan(null);
  }

  function switchToNew() {
    setMemberType("new");
    setSelectedPlan(null);
    setVerified(null);
    setSearchGymId("");
    setSearchPhone("");
    setLookupError("");
  }

  async function handleLookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedBranch) return;
    if (!searchGymId.trim()) {
      setLookupError("Enter your Gym ID.");
      return;
    }
    if (searchPhone.trim().length < 10) {
      setLookupError("Enter your registered 10-digit phone number.");
      return;
    }

    const requestId = requestIdRef.current;
    setLookupError("");
    setLookupLoading(true);
    try {
      const result = await lookupMemberSecure(searchGymId, searchPhone, selectedBranch.id);
      if (requestIdRef.current !== requestId) return;
      if (result.error) {
        setLookupError(result.error);
        setVerified(null);
      } else {
        setVerified(result.member as VerifiedMember);
      }
    } catch {
      if (requestIdRef.current === requestId) {
        setLookupError("Couldn’t verify your membership. Try again.");
      }
    } finally {
      if (requestIdRef.current === requestId) setLookupLoading(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Couldn't copy — please select and copy it manually.");
    }
  }

  // Pre-filled WhatsApp message the member sends the gym.
  //
  // The direction matters: the MEMBER sends it, from their own WhatsApp, by
  // tapping a wa.me link. Sending WhatsApp *from* the gym automatically would
  // mean a business API, a dedicated number the owner can't use in the normal
  // app, and a monthly bill — none of which fits a gym on a free tier. Inverting
  // it costs nothing, needs no setup from the owner, and lands in the one app he
  // actually watches.
  //
  // It no longer claims a payment. The old wording — "I've paid ₹X via UPI and
  // uploaded my payment screenshot" — described a flow that no longer exists,
  // and on this path the member has paid nothing at all. Saying otherwise would
  // put the owner in exactly the argument this rewrite exists to prevent.
  function ownerWhatsAppLink(info: LeadInfo): string {
    const msg =
      `Hi Brothers Gym! I've filled the ${info.planName} ` +
      `${info.isRenewal ? "renewal" : "membership"} form on your website` +
      `${info.branchName ? ` for ${info.branchName}` : ""}, but I couldn't pay ` +
      `online.\n\n` +
      `Reference: ${info.reference}\n` +
      `Name: ${info.memberName}\n` +
      `Phone: ${info.phone}\n` +
      `Amount: ₹${info.amount.toLocaleString("en-IN")}\n\n` +
      `Please let me know how to pay. Thank you! 🙏`;
    return buildWhatsAppLink(info.branchPhone || "", msg);
  }

  /**
   * Show the contact-the-owner screen for a join row that ALREADY exists.
   *
   * This is the case where the gateway got far enough to create the row and then
   * stopped — checkout wouldn't open, or the member closed the modal without
   * paying. It deliberately does not call createJoinLead: that would insert a
   * second row and leave the owner two entries to chase for one person.
   *
   * No owner email fires here either, for the same reason — the alert already
   * belongs to whichever write created the row. An abandoned checkout still
   * shows up in the owner's Join Requests queue as `pending`.
   */
  function showContactScreen(info: LeadInfo) {
    setLeadInfo(info);
    setStep(4);
  }

  /**
   * Save the member's details as a lead, then show the contact screen.
   *
   * For the case where NO join row exists yet. Safe to call straight after a
   * failed createOnlineJoinOrder: that action creates the Razorpay order before
   * it inserts the join row (see src/app/actions/payments.ts), so an order
   * failure leaves nothing behind and this writes the one and only row.
   *
   * createJoinLead is what emails the owner, so this is also the point at which
   * they learn someone is waiting for a call.
   */
  async function fallbackToContact(
    formData: FormData,
    reason: LeadInfo["reason"],
    who: { phone: string; memberName: string }
  ) {
    const res = await createJoinLead(formData);

    // The token is spent either way — Turnstile tokens are single-use, and
    // createJoinLead redeems it before it does anything else. Reset the widget
    // now so a retry after an error has a fresh one instead of failing on a
    // captcha the member already solved.
    setCaptchaToken("");
    setCaptchaKey((k) => k + 1);

    if ("error" in res) {
      const msg =
        res.error ||
        "Couldn't save your details. Please call the gym and they'll sign you up.";
      toast.error(msg);
      setFormError(msg);
      return;
    }

    showContactScreen({
      joinId: res.joinId,
      reference: res.reference,
      amount: res.amount,
      planName: res.planName,
      planDurationDays: res.planDurationDays,
      branchName: res.branchName,
      branchPhone: res.branchPhone,
      branchAddress: res.branchAddress,
      email: res.email,
      isRenewal: res.isRenewal,
      phone: who.phone,
      memberName: who.memberName,
      reason,
    });
  }

  async function handleContinue(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");

    if (!selectedBranch || !selectedPlan) {
      setFormError("Please pick a branch and plan first.");
      return;
    }

    if (memberType === "renewal" && !verified) {
      setFormError("Please verify your identity before payment.");
      return;
    }

    if (!consentChecked) {
      setFormError("Please accept the Data & Health Consent to continue.");
      return;
    }

    if (!captchaToken) {
      setFormError("Complete the security check to continue.");
      return;
    }

    const formEl = e.currentTarget;
    const formData = new FormData(formEl);
    formData.set("planCode", selectedPlan.code);
    formData.set("joinType", memberType);
    formData.set("branchId", String(selectedBranch.id));
    formData.set("consentToHealthData", "true");
    formData.set("captchaToken", captchaToken);

    if (memberType === "renewal" && verified) {
      formData.set("existingMemberId", String(verified.id));
    }

    // The two fields the contact screen and its WhatsApp message need, read here
    // because the server's reply carries neither back (the phone number is
    // masked everywhere it is returned, and it is the number the owner has to
    // dial).
    const who = {
      phone: String(formData.get("contactNumber") || "").trim(),
      memberName: String(formData.get("name") || "").trim(),
    };

    // ===== NO GATEWAY AT ALL (PAYMENT_MODE=contact) =====
    // The site-wide kill switch. checkout.js was never loaded and the CSP does
    // not allow Razorpay's hosts, so there is nothing to attempt — straight to
    // the lead queue. This is the mode to deploy on while KYC is pending.
    if (paymentMode === "contact") {
      setLoading(true);
      await fallbackToContact(formData, "off", who);
      setLoading(false);
      return;
    }

    // ===== THE GATEWAY, WITH A LANDING PAD =====
    // Razorpay is the payment method. Three things can still stop a member
    // paying, and none of them may end in a dead end that throws away a filled
    // form:
    //
    //   1. checkout.js never loaded        — blocked, offline, ad-blocker
    //   2. the order call failed           — keys unset, Razorpay down
    //   3. the member closed the modal     — changed their mind, card declined
    //
    // (1) and (2) happen before any join row exists, so they save one via
    // createJoinLead. (3) happens after, so it reuses the row the order already
    // created. That split is the whole reason showContactScreen and
    // fallbackToContact are separate functions.
    if (typeof window.Razorpay !== "function") {
      setLoading(true);
      await fallbackToContact(formData, "failed", who);
      setLoading(false);
      return;
    }

    setLoading(true);
    const order = await createOnlineJoinOrder(formData);

    if (order.error || !order.orderId) {
      await fallbackToContact(formData, "failed", who);
      setLoading(false);
      return;
    }
    setLoading(false);

    // The landing pad for cases (3) and (4-in-practice: Razorpay's own script
    // throwing on open). Built from the order response so it describes the row
    // that already exists rather than creating another.
    const existingRow: LeadInfo = {
      joinId: order.joinId!,
      reference: order.reference!,
      amount: order.planPrice!,
      planName: order.planName || selectedPlan.name,
      planDurationDays: order.planDurationDays ?? selectedPlan.durationDays,
      branchName: order.branchName || selectedBranch.name,
      branchPhone: order.branchPhone ?? selectedBranch.phone,
      branchAddress: order.branchAddress || selectedBranch.address,
      email: order.customer?.email || null,
      isRenewal: Boolean(order.isRenewal),
      phone: who.phone,
      memberName: who.memberName,
      reason: "dismissed",
    };

    try {
      const rzp = new window.Razorpay({
        key: order.key,
        amount: order.amount,
        currency: order.currency,
        name: `Brothers Gym - ${order.branchName}`,
        description: order.planName,
        // Razorpay draws a placeholder tile with the first letter of `name` in
        // it — a bare "B" — whenever it cannot load this image. Checkout runs in
        // an iframe on Razorpay's own HTTPS origin and fetches the image from
        // there, so a URL has to be publicly reachable over HTTPS: on localhost
        // it never is, and an SVG is ignored regardless because the tile is
        // rasterised. An inline base64 PNG sidesteps the network entirely and
        // behaves the same locally, on deploy previews and in production.
        image: CHECKOUT_LOGO_DATA_URI,
        order_id: order.orderId,
        prefill: {
          name: order.customer?.name,
          email: order.customer?.email,
          contact: order.customer?.contact,
        },
        theme: { color: "#F5A623" },
        // Razorpay calls this when the member dismisses the checkout overlay
        // without completing payment. Without it the member is dropped back onto
        // the form they just filled with no idea what happened to it, and the
        // owner has a pending row nobody explains. Note it also fires *after* a
        // successful payment on some flows, so it must not clobber step 5 —
        // hence the paidInfo guard.
        modal: {
          ondismiss: function () {
            setPaidInfo((paid) => {
              if (!paid) showContactScreen(existingRow);
              return paid;
            });
          },
        },
        handler: async function (response: any) {
          const result = await verifyOnlinePayment({
            joinId: order.joinId!,
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
          });

          if (result.success !== true) {
            // The money may well have left their account — the webhook is the
            // safety net that grants the membership regardless of what happened
            // in this browser, so the one thing not to tell them is "pay again".
            toast.error(result.error);
            setFormError(result.error);
            return;
          }

          // ===== ON-SCREEN SUCCESS, NOT A window.confirm =====
          // This used to fire a native confirm() and then window.open() a wa.me
          // link — built from result.contactNumber, which is the MEMBER's own
          // number, so it opened a chat with themselves. It was also inside an
          // async callback, which is precisely what popup blockers eat, and it
          // left no copy of the Gym ID anywhere on the page. Now the Gym ID is
          // rendered on step 5, and the email (when they gave an address) is
          // sent server-side by verifyOnlinePayment.
          setPaidInfo({
            gymId: result.gymId,
            expiry: result.expiry,
            amount: result.amount,
            memberName: result.memberName,
            planName: result.planName,
            branchName: order.branchName || selectedBranch.name,
            isRenewal: memberType === "renewal",
            emailedTo: result.emailedTo ?? null,
          });
          toast.success(`Payment successful! Gym ID #${result.gymId}`);
          setStep(5);
        },
      });

      rzp.open();
    } catch (err) {
      // The script loaded but would not run — a broken build served from their
      // ISP's cache, an extension monkey-patching it, an old WebView. The row is
      // already there, so send them to the contact screen rather than nowhere.
      console.error("[Razorpay] checkout failed to open:", err);
      showContactScreen({ ...existingRow, reason: "failed" });
    }
  }

  const renewalBlocked = memberType === "renewal" && !verified;
  const hasCardio = plans.some((plan) => plan.includesCardio);
  const hasHardcore = plans.some((plan) => !plan.includesCardio);
  const activeTier = hasCardio && hasHardcore ? planFilter : hasCardio ? "cardio" : "hardcore";
  const filteredPlans = plans.filter((plan) => plan.includesCardio === (activeTier === "cardio"));

  return (
    <div className="join-page">
      {paymentMode !== "contact" && (
        <Script src="https://checkout.razorpay.com/v1/checkout.js" />
      )}

      <JoinHeader
        actionHref="/join/status"
        actionLabel="Check join status"
        skipLabel="Skip to membership form"
      />

      <main id="join-main" className="join-shell join-main" tabIndex={-1}>
        {step <= 3 && (
          <ol className="join-progress" aria-label="Membership progress">
            {["Branch", "Plan", "Details"].map((label, index) => (
              <li
                key={label}
                aria-current={step === index + 1 ? "step" : undefined}
                className={step > index + 1 ? "complete" : undefined}
              >
                {step > index + 1 ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <span>{index + 1}</span>
                )}
                {label}
              </li>
            ))}
          </ol>
        )}

        {step === 1 && (
          <section className="join-branch-stage">
            <div>
              <h1 ref={stepHeading} tabIndex={-1}>Join <span translate="no">Brothers Gym</span></h1>
              <p className="join-description join-branch-lede">
                Two branches in West Delhi. Pick yours, then your plan.
              </p>

              {initialBranches.length > 0 ? (
                <ul className="join-branch-list">
                  {initialBranches.map((branch) => (
                    <li key={branch.id}>
                      <button
                        type="button"
                        className="join-branch-card"
                        onClick={() => selectBranch(branch)}
                        aria-label={`View plans for ${branch.name}, ${branch.address}`}
                      >
                        <span
                          className="join-branch-photo"
                          style={{ backgroundImage: `url("${branchPhoto(branch.code)}")` }}
                          aria-hidden="true"
                        />
                        {BRANCH_HOURS[branch.code] && (
                          <span className="join-branch-badge">{BRANCH_HOURS[branch.code]}</span>
                        )}
                        <span className="join-branch-copy">
                          <strong>{branch.name}</strong>
                          <span>{branch.address}</span>
                          {branch.phone && (
                            <span className="join-branch-phone">
                              <Phone size={13} aria-hidden="true" /> {branch.phone}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="join-empty">
                  Branches are unavailable. <Link href="/contact">Contact the gym</Link> to join.
                </p>
              )}
            </div>
          </section>
        )}

        {step === 2 && selectedBranch && (
          <section className="join-plan-stage">
            <header className="join-stage-header">
              <div>
                <h1 ref={stepHeading} tabIndex={-1}>Choose a plan</h1>
                <p className="join-description">{selectedBranch.name}</p>
              </div>
            </header>

            <button
              type="button"
              className="join-branch-summary"
              onClick={backToBranch}
              aria-label={`Change branch — currently ${selectedBranch.name}`}
            >
              <span
                className="join-branch-photo"
                style={{ backgroundImage: `url("${branchPhoto(selectedBranch.code)}")` }}
                aria-hidden="true"
              />
              {BRANCH_HOURS[selectedBranch.code] && (
                <span className="join-branch-badge">{BRANCH_HOURS[selectedBranch.code]}</span>
              )}
              <span className="join-branch-copy">
                <strong>{selectedBranch.name}</strong>
                <span>{selectedBranch.address}</span>
                <span className="join-branch-phone">
                  <Phone size={13} aria-hidden="true" /> {selectedBranch.phone}
                </span>
              </span>
              <span className="join-branch-change">
                Change branch <ChevronRight size={15} aria-hidden="true" />
              </span>
            </button>

            <div className="join-membership-type" role="group" aria-label="Membership type">
              <button
                type="button"
                onClick={switchToNew}
                aria-pressed={memberType === "new"}
                disabled={lookupLoading}
              >
                New membership
              </button>
              <button
                type="button"
                onClick={switchToRenewal}
                aria-pressed={memberType === "renewal"}
                disabled={lookupLoading}
              >
                Renew membership
              </button>
            </div>

            {memberType === "renewal" && (
              <section className="join-verification" aria-labelledby="join-renew-title">
                <h2 id="join-renew-title" ref={verificationHeading} tabIndex={-1}>
                  {verified ? "Membership verified" : "Find your membership"}
                </h2>
                {verified ? (
                  <>
                    <dl className="join-summary-lines">
                      <div><dt>Name</dt><dd>{verified.name}</dd></div>
                      <div><dt>Gym ID</dt><dd>#{verified.gymId}</dd></div>
                      <div><dt>Registered phone</dt><dd>{verified.contactNumber}</dd></div>
                      <div>
                        <dt>Expiry date</dt>
                        <dd>
                          <time dateTime={verified.currentExpiry}>{formatDateIn(verified.currentExpiry)}</time>
                          {verified.currentExpiry < istDateString() && " (expired)"}
                        </dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      className="join-text-button"
                      onClick={() => {
                        setVerified(null);
                        setSearchGymId("");
                        setSearchPhone("");
                      }}
                    >
                      Use a different Gym ID
                    </button>
                  </>
                ) : (
                  <form onSubmit={handleLookup}>
                    <p className="join-description">
                      Use the Gym ID and phone number registered at {selectedBranch.name}.
                    </p>
                    <div className="join-fields">
                      <div className="join-field">
                        <label htmlFor="renew-gym-id">Gym ID</label>
                        <input
                          id="renew-gym-id"
                          name="gymId"
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          value={searchGymId}
                          onChange={(event) => setSearchGymId(event.target.value)}
                          required
                        />
                      </div>
                      <div className="join-field">
                        <label htmlFor="renew-phone">Registered phone</label>
                        <input
                          id="renew-phone"
                          name="phone"
                          type="tel"
                          autoComplete="tel"
                          value={searchPhone}
                          onChange={(event) => setSearchPhone(event.target.value)}
                          maxLength={10}
                          required
                        />
                      </div>
                    </div>
                    {lookupError && <p className="join-error" role="alert">{lookupError}</p>}
                    <button type="submit" className="join-primary" disabled={lookupLoading}>
                      {lookupLoading && <LoaderCircle className="join-spinner" size={17} aria-hidden="true" />}
                      {lookupLoading ? "Checking membership…" : "Verify membership"}
                    </button>
                  </form>
                )}
              </section>
            )}

            <section className="join-plans" aria-label="Available plans">
              {plansLoading ? (
                <p className="join-empty" role="status">Loading plans…</p>
              ) : plansError ? (
                <div className="join-empty">
                  <p role="alert">Plans couldn’t load.</p>
                  <button
                    type="button"
                    className="join-secondary"
                    onClick={() => void loadPlans(selectedBranch.id)}
                    disabled={lookupLoading}
                  >
                    Try again
                  </button>
                </div>
              ) : plans.length === 0 ? (
                <p className="join-empty">
                  For plans at {selectedBranch.name}, <Link href="/contact">contact the gym</Link>.
                </p>
              ) : (
                <>
                  {hasCardio && hasHardcore && (
                    <div className="join-plan-tiers" role="group" aria-label="Training access">
                      <button
                        type="button"
                        aria-pressed={activeTier === "cardio"}
                        onClick={() => setPlanFilter("cardio")}
                      >
                        Cardio
                      </button>
                      <button
                        type="button"
                        aria-pressed={activeTier === "hardcore"}
                        onClick={() => setPlanFilter("hardcore")}
                      >
                        Hardcore
                      </button>
                    </div>
                  )}
                  <p className="join-tier-description">
                    {activeTier === "cardio" ? "Weights and cardio, including the treadmill" : "Weights and strength training"}
                    {renewalBlocked && <span> · Verify your membership to choose a plan.</span>}
                  </p>
                  <ul className="join-plan-list">
                    {filteredPlans.map((plan) => (
                      <li key={plan.id}>
                        <button
                          type="button"
                          className="join-plan-row"
                          onClick={() => selectPlan(plan)}
                          disabled={renewalBlocked}
                          role="radio"
                          aria-checked={selectedPlan?.id === plan.id}
                        >
                          <span className="join-plan-radio" aria-hidden="true" />
                          <span className="join-plan-name">
                            <strong>{plan.name}</strong>
                            <span>{formatINR(monthlyRate(plan))} / month</span>
                          </span>
                          <span className="join-plan-price">
                            <strong>{formatINR(plan.price)}</strong>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </section>
        )}

        {step === 3 && selectedBranch && selectedPlan && (
          <section>
            <header className="join-stage-header">
              <div>
                <h1 ref={stepHeading} tabIndex={-1}>Your details</h1>
                <p className="join-description">{memberType === "renewal" ? "Membership renewal" : "New membership"}</p>
              </div>
            </header>

            <div className="join-checkout">
              <aside className="join-summary" aria-labelledby="join-summary-title">
                <h2 id="join-summary-title">Membership summary</h2>
                <p className="join-summary-plan">
                  <strong>{selectedPlan.name}</strong>
                  <span>{formatINR(selectedPlan.price)}</span>
                </p>
                <dl className="join-summary-lines">
                  <div><dt>Branch</dt><dd>{selectedBranch.name}</dd></div>
                  <div><dt>Valid for</dt><dd>{selectedPlan.durationDays} days</dd></div>
                  <div className="join-summary-total">
                    <dt>{paymentMode === "contact" ? "Pay at the gym" : "Total"}</dt>
                    <dd>{formatINR(selectedPlan.price)}</dd>
                  </div>
                </dl>
                <div className="join-summary-actions">
                  <button type="button" className="join-text-button" onClick={backToBranch} disabled={loading}>
                    Change branch <ChevronRight size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="join-text-button"
                    onClick={() => { setSelectedPlan(null); setStep(2); }}
                    disabled={loading}
                  >
                    Change plan <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </aside>

              <form className="join-details-form" onSubmit={handleContinue}>
                <div className="join-fields">
                  <div className="join-field">
                    <label htmlFor="join-name">Full name</label>
                    <input
                      id="join-name"
                      type="text"
                      name="name"
                      autoComplete="name"
                      defaultValue={memberType === "renewal" ? verified?.name : ""}
                      readOnly={memberType === "renewal" && !!verified}
                      required
                    />
                  </div>
                  <div className="join-field">
                    <label htmlFor="join-phone">Mobile number</label>
                    <input
                      id="join-phone"
                      type="tel"
                      name="contactNumber"
                      autoComplete="tel"
                      defaultValue={memberType === "renewal" ? searchPhone : ""}
                      required
                    />
                  </div>
                  <div className="join-field">
                    <label htmlFor="join-emergency">Emergency contact number</label>
                    <input id="join-emergency" type="tel" name="emergencyContact" autoComplete="off" required />
                  </div>
                  <div className="join-field">
                    <label htmlFor="join-email">Email <span>(optional)</span></label>
                    <input id="join-email" type="email" name="email" autoComplete="email" spellCheck={false} />
                  </div>
                  <div className="join-field">
                    <label htmlFor="join-parent">Parent or guardian name</label>
                    <input id="join-parent" type="text" name="parentName" autoComplete="off" required />
                  </div>
                  {memberType !== "renewal" && (
                    <div className="join-field">
                      <label htmlFor="join-gender">Gender <span>(optional)</span></label>
                      <select id="join-gender" name="gender" defaultValue="" autoComplete="off">
                        <option value="">Prefer not to say</option>
                        <option value="male">Male</option>
                        <option value="female">Female</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                  )}
                  <div className="join-field">
                    <label htmlFor="join-dob">Date of birth <span>(optional)</span></label>
                    <input id="join-dob" type="date" name="dob" autoComplete="bday" />
                  </div>
                  <div className="join-field join-field-wide">
                    <label htmlFor="join-address">Address</label>
                    <input id="join-address" type="text" name="address" autoComplete="street-address" required />
                  </div>
                </div>

                <div className="join-consent">
                  <label htmlFor="join-consent">
                    <input
                      id="join-consent"
                      name="consent"
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(event) => setConsentChecked(event.target.checked)}
                      aria-describedby="join-consent-description"
                      required
                    />
                    <span>Data and health consent</span>
                  </label>
                  <p id="join-consent-description">
                    I agree that Brothers Gym may collect and store my personal information
                    (name, phone, address, emergency contact) and any health-related information
                    for membership management and safety purposes. I have read and accept the{" "}
                    <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link> and{" "}
                    <Link href="/terms" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</Link>. I understand that
                    fees are <strong>non-refundable</strong> once paid.
                  </p>
                </div>

                <div className="join-security" key={captchaKey}>
                  <TurnstileWidget
                    onVerify={(token) => {
                      setCaptchaToken(token);
                      if (token) setFormError("");
                    }}
                    action="join"
                    theme={theme === "system" ? "auto" : theme}
                  />
                </div>
                {formError && <p className="join-error" role="alert">{formError}</p>}

                <button type="submit" className="join-primary join-submit" disabled={loading}>
                  {loading && <LoaderCircle className="join-spinner" size={18} aria-hidden="true" />}
                  {loading
                    ? paymentMode === "contact" ? "Sending your request…" : "Opening checkout…"
                    : paymentMode === "contact"
                      ? memberType === "renewal" ? "Send renewal request" : "Send membership request"
                      : `Pay ${formatINR(selectedPlan.price)}`}
                </button>
                <p className="join-payment-note">
                  {paymentMode === "contact"
                    ? "The branch will call to arrange payment at the gym."
                    : "Pay by UPI, card or net banking through Razorpay."}
                </p>
              </form>
            </div>
          </section>
        )}

        {step === 4 && leadInfo && (
          <section className="join-result">
            <header className="join-stage-header">
              <div>
                <h1 ref={stepHeading} tabIndex={-1}>Finish at the gym</h1>
                <p className="join-description">
                  {leadInfo.reason === "dismissed"
                    ? "Your checkout was closed. The branch has your details."
                    : leadInfo.reason === "failed"
                      ? "Online checkout was unavailable. The branch has your details."
                      : "Your details are saved. The branch will call to arrange payment."}
                </p>
              </div>
            </header>

            <div className="join-reference">
              <div>
                <p>Request reference</p>
                <strong>{leadInfo.reference}</strong>
              </div>
              <button
                type="button"
                className="join-secondary"
                aria-label="Copy request reference"
                onClick={() => copyText(leadInfo.reference, "Reference")}
              >
                Copy
              </button>
            </div>
            <p className="join-description join-reference-note">
              Quote this reference when you contact the gym.
              {leadInfo.email && <> A copy was sent to <strong>{leadInfo.email}</strong>.</>}
            </p>

            <dl className="join-summary-lines">
              <div><dt>Branch</dt><dd>{leadInfo.branchName || "Brothers Gym"}</dd></div>
              <div><dt>Name</dt><dd>{leadInfo.memberName}</dd></div>
              <div><dt>Request</dt><dd>{leadInfo.isRenewal ? "Renewal" : "New membership"}</dd></div>
              <div><dt>Plan</dt><dd>{leadInfo.planName}</dd></div>
              <div><dt>Duration</dt><dd>{leadInfo.planDurationDays} days</dd></div>
              <div><dt>Paid online</dt><dd>{formatINR(0)}</dd></div>
              <div className="join-summary-total"><dt>Pay at the gym</dt><dd>{formatINR(leadInfo.amount)}</dd></div>
            </dl>

            {leadInfo.branchAddress && <p className="join-description join-visit-address">{leadInfo.branchAddress}</p>}
            {leadInfo.branchPhone?.trim() ? (
              <div className="join-result-actions">
                <a className="join-primary" href={`tel:${leadInfo.branchPhone}`}>
                  <Phone size={16} aria-hidden="true" /> Call the gym
                </a>
                <a className="join-secondary" href={ownerWhatsAppLink(leadInfo)} target="_blank" rel="noopener noreferrer">
                  <MessageCircle size={17} aria-hidden="true" /> WhatsApp the gym
                </a>
              </div>
            ) : (
              <p className="join-description">Visit the branch with your reference to arrange payment.</p>
            )}
            <div className="join-result-actions">
              <Link className="join-text-button" href={`/join/status?ref=${encodeURIComponent(leadInfo.reference)}`}>
                Check request status <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
              <button type="button" className="join-text-button" onClick={resetAll}>Start a new request</button>
            </div>
          </section>
        )}

        {step === 5 && paidInfo && (
          <section className="join-result">
            <header className="join-stage-header">
              <div>
                <h1 ref={stepHeading} tabIndex={-1}>{paidInfo.isRenewal ? "Membership renewed" : "Membership active"}</h1>
                <p className="join-description">
                  Payment received{paidInfo.branchName ? ` at ${paidInfo.branchName}` : ""}.
                </p>
              </div>
            </header>

            {paidInfo.gymId > 0 ? (
              <>
                <div className="join-reference">
                  <div>
                    <p>Gym ID</p>
                    <strong>#{paidInfo.gymId}</strong>
                  </div>
                  <button
                    type="button"
                    className="join-secondary"
                    aria-label="Copy Gym ID"
                    onClick={() => copyText(String(paidInfo.gymId), "Gym ID")}
                  >
                    Copy
                  </button>
                </div>
                <p className="join-description join-reference-note">
                  Save your Gym ID for renewals.
                  {paidInfo.emailedTo
                    ? <> A receipt is on its way to <strong>{paidInfo.emailedTo}</strong>.</>
                    : " Take a screenshot for your records."}
                </p>
              </>
            ) : (
              <p className="join-description join-reference-note">Ask the gym for your Gym ID on your next visit.</p>
            )}

            <dl className="join-summary-lines">
              <div><dt>Name</dt><dd>{paidInfo.memberName}</dd></div>
              {paidInfo.planName && <div><dt>Plan</dt><dd>{paidInfo.planName}</dd></div>}
              {paidInfo.expiry && (
                <div>
                  <dt>Valid through</dt>
                  <dd><time dateTime={paidInfo.expiry}>{formatDateIn(paidInfo.expiry)}</time></dd>
                </div>
              )}
              <div className="join-summary-total"><dt>Paid</dt><dd>{formatINR(paidInfo.amount)}</dd></div>
            </dl>
            <div className="join-result-actions">
              <button type="button" className="join-secondary" onClick={resetAll}>Join another membership</button>
            </div>
          </section>
        )}
      </main>

      {/* The selection and its price stay on screen on the plan step, so a
          member who has scrolled to the 12-month row never has to scroll back
          to check what they picked. Only rendered where a plan is choosable. */}
      {step === 2 && selectedBranch && (
        <div className="join-dock">
          <div className="join-shell join-dock-inner">
            <div className="join-dock-selection">
              <span>Selected</span>
              <strong>
                {selectedPlan
                  ? `${selectedPlan.name} · ${formatINR(selectedPlan.price)}`
                  : `Choose a plan at ${selectedBranch.name}`}
              </strong>
            </div>
            <div className="join-dock-action">
              {memberType === "renewal" && !verified ? (
                <a className="join-secondary" href="#join-renew-title">Verify membership</a>
              ) : (
                <button
                  type="button"
                  className="join-primary"
                  disabled={!selectedPlan || renewalBlocked}
                  onClick={() => { setSelectedPlan(selectedPlan); setStep(3); }}
                >
                  {selectedPlan ? "Continue" : "Pick a plan"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
