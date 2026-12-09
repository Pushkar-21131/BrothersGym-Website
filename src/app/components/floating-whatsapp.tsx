"use client";

import { useState, useRef, useEffect } from "react";
import { Building2, MessageCircle, X } from "lucide-react";

// Branch details are passed in by the server component, which reads them from
// the `branches` table. They used to be a hardcoded array here, and it drifted:
// Sagar Pur kept advertising a previous owner and a phone number that had
// already been changed in the admin panel, because nothing connected the two
// copies. This popup is the first thing a prospective member taps, so it is the
// last place on the site that should disagree with the branch cards above it.
export type WhatsAppBranch = {
  code: string;
  name: string;
  // Nullable in the database for a branch nobody has filled in yet, so the
  // greeting and the link both have to cope with a missing value.
  ownerName: string | null;
  phone: string | null;
};

export default function FloatingWhatsApp({ branches }: { branches: WhatsAppBranch[] }) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => popupRef.current?.querySelector<HTMLAnchorElement>("#whatsapp-branches a")?.focus());

    function handleClickOutside(e: Event) {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        toggleRef.current?.focus();
      }
    }

    const timer = setTimeout(() => {
      document.addEventListener("pointerdown", handleClickOutside);
      document.addEventListener("focusin", handleClickOutside);
      document.addEventListener("keydown", handleEscape);
    }, 0);

    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handleClickOutside);
      document.removeEventListener("focusin", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  // A branch with no number stored cannot be chatted with, so it is left out
  // rather than rendered as a link to nowhere. Both branches have one today;
  // this exists so clearing the field in the admin panel degrades quietly.
  const chatBranches = branches.filter(
    (b) => (b.phone ?? "").replace(/\D/g, "").length >= 10
  );

  function buildWhatsAppLink(branch: WhatsAppBranch) {
    // wa.me takes bare digits. The stored number is E.164 ("+919818564742"),
    // and a leading "+" makes the link fail instead of opening the chat.
    const number = (branch.phone ?? "").replace(/\D/g, "");
    const msg = encodeURIComponent(
      `Hi ${branch.ownerName || "Brothers Gym"}! I want to know more about Brothers Gym ${branch.name} membership.`
    );
    return `https://wa.me/${number}?text=${msg}`;
  }

  if (chatBranches.length === 0) return null;

  return (
    <div
      ref={popupRef}
      // This used to carry an inline
      // `bottom: calc(1.25rem + var(--cookie-banner-h, 0px))`, so the button rode
      // above the cookie-consent banner instead of being buried under it — that
      // banner was z-50 and full width and this is z-40, so z-index alone could
      // not win. The banner has since been removed (the site sets only
      // strictly-necessary cookies, so it was never required) and the custom
      // property went with it. `bottom-5` is the 1.25rem it always resolved to.
      className="public-chat fixed right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-end gap-3"
    >
      {/* Popup with branch options */}
      {open && (
        <div id="whatsapp-branches" role="region" aria-label="Choose a branch to chat with" className="bg-site-panel border border-site-control rounded-2xl overflow-hidden w-72 max-w-[calc(100vw-2.5rem)]">
          {/* Header */}
          <div className="bg-green-500 p-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageCircle size={20} className="text-green-950" aria-hidden="true" />
              <div>
                <p className="text-green-950 font-black text-sm">Chat With Us</p>
                <p className="text-green-950 text-xs">Choose a branch</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { setOpen(false); toggleRef.current?.focus(); }}
              className="min-h-11 min-w-11 flex items-center justify-center rounded-lg text-green-950 hover:bg-green-400 transition-colors"
              aria-label="Close WhatsApp chat"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {/* Branch buttons */}
          <div className="p-3 space-y-2">
            {chatBranches.map((branch) => (
              <a
                key={branch.code}
                href={buildWhatsAppLink(branch)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 p-3 rounded-lg bg-site-surface hover:bg-green-500/10 hover:border-green-500 border border-transparent transition-colors group"
              >
                <div className="w-10 h-10 bg-yellow-500/20 border border-yellow-500/30 rounded-lg flex items-center justify-center shrink-0 group-hover:bg-green-500 group-hover:border-green-500 transition-colors">
                  <Building2 size={16} className="text-site-accent group-hover:text-green-950 transition-colors" aria-hidden="true" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-site-ink font-bold text-sm truncate">{branch.name}</p>
                  <p className="text-site-muted text-xs truncate">
                    {branch.ownerName || "Brothers Gym"}
                  </p>
                </div>
                <div className="w-8 h-8 bg-green-500 rounded-full flex items-center justify-center shrink-0">
                  <MessageCircle size={14} className="text-green-950" aria-hidden="true" />
                </div>
              </a>
            ))}
          </div>

          {/* Footer note */}
          <div className="bg-site-bg/50 px-4 py-2 border-t border-site-line">
            <p className="text-xs text-site-muted text-center">
              Replies usually within 1 hour
            </p>
          </div>
        </div>
      )}

      {/* Main WhatsApp Button */}
      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative bg-green-700 hover:bg-green-600 text-white rounded-full p-4 transition-colors"
        aria-label={open ? "Close WhatsApp chat" : "Open WhatsApp chat"}
        aria-expanded={open}
        aria-controls="whatsapp-branches"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="currentColor"
          className="w-7 h-7 relative z-10"
          aria-hidden="true"
        >
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
        </svg>
      </button>
    </div>
  );
}
