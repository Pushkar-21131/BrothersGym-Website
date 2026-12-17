"use client";

import { useEffect } from "react";

/**
 * Reveal the colour photo on touch screens, where :hover never fires.
 *
 * Tailwind's `hover:` compiles to `@media (hover: hover)`, so the trainer card's
 * `group-hover:grayscale-0` does nothing on a phone — the portrait stayed grey
 * for every member browsing on mobile. A phone's equivalent of "pointer over the
 * card" is "the card is in the middle of the screen", so this adds .is-revealed
 * while a card crosses that band; the colour change itself lives in CSS, so the
 * initial paint is grey and nothing flashes.
 *
 * Desktop is skipped: matchMedia("(hover: hover)") matches there and the mouse
 * already does the job.
 */
export function useRevealOnScroll(selector: string) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(hover: hover)").matches) return;
    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          // Reveal once and stop watching: toggling the class back would flash
          // the photo grey every time it left the band on a scroll up, and a
          // portrait the member has already seen needs no second reveal.
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        }
      },
      // A band across the middle of the viewport, not the whole screen: a card
      // that has only just peeked over the fold should not already be in colour.
      { rootMargin: "-40% 0px -40% 0px" }
    );

    const observe = () => {
      document.querySelectorAll(selector).forEach((el) => observer.observe(el));
    };

    observe();
    // Cards can arrive after this runs (the join steps and trainer tabs swap lists).
    const mutations = new MutationObserver(observe);
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, [selector]);
}
