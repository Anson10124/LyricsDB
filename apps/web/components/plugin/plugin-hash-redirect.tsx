"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Old /plugin#extension and /plugin#navidrome links now have their own pages */
export function PluginHashRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (window.location.hash === "#extension") {
      router.replace("/plugin/browser");
    } else if (window.location.hash === "#navidrome") {
      router.replace("/plugin/navidrome");
    }
  }, [router]);

  return null;
}
