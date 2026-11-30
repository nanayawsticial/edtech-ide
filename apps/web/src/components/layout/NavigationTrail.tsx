"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { recordVisit } from "@/lib/navigation/inAppHistory";

/** Records each page visited, so Back can return to the previous one. */
export function NavigationTrail() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    recordVisit(`${window.location.pathname}${window.location.search}`);
  }, [pathname]);

  return null;
}
