"use client";

import { useEffect } from "react";

export function MobilePageScrollLock() {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      frame = 0;
      const height = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
      root.style.setProperty("--visible-height", `${height}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    // Keep native page scrolling; fixing the body when content fits can reset its position.
    root.classList.remove("mobile-page-fits");
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      root.style.removeProperty("--visible-height");
    };
  }, []);
  return null;
}
