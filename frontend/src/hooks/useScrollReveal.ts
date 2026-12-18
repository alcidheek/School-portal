
import { useEffect } from "react";

export function useScrollReveal(containerSelector = ".admin-dashboard-page", ready = true) {
  useEffect(() => {
    if (!ready) return;
    const container = document.querySelector(
      containerSelector
    );

    if (!container) return;

    const sections = container.querySelectorAll<HTMLElement>(
      ".scroll-reveal"
    );

    const reducedMotion = typeof window.matchMedia !== "function" || window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (
      reducedMotion ||
      !("IntersectionObserver" in window)
    ) {
      sections.forEach((section) => {
        section.classList.add("is-visible");
      });

      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.1,
        rootMargin: "0px 0px -35px 0px",
      }
    );

    sections.forEach((section) => {
      observer.observe(section);
    });

    return () => {
      observer.disconnect();
    };
  }, [containerSelector, ready]);
}
