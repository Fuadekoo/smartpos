"use client";

import { useEffect } from "react";
import { useBranding } from "@/hooks/use-branding";

/** Uses the company logo as the browser tab icon when one is set. */
export function BrandingFavicon() {
  const { logo } = useBranding();

  useEffect(() => {
    const links = [...document.querySelectorAll<HTMLLinkElement>("link[rel~='icon']")];
    if (!logo) {
      document.getElementById("brand-favicon")?.remove();
      links.forEach((l) => l.removeAttribute("media"));
      return;
    }
    // Hide the default icons rather than deleting them, so removing the logo restores them.
    links
      .filter((l) => l.id !== "brand-favicon")
      .forEach((l) => l.setAttribute("media", "not all"));
    let link = document.getElementById("brand-favicon") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "brand-favicon";
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = logo;
  }, [logo]);

  return null;
}
