"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

type GuardState = "checking" | "allowed" | "denied";

const OWNER_ONLY_PATHS = [
  "/admin/owner",
  "/admin/users",
  "/admin/draws",
  "/admin/prize-pool",
  "/admin/owner/manual-special",
  "/admin/owner/special-fallback",
  "/admin/special-fallback/signer",
];

function needsOwner(pathname: string) {
  return OWNER_ONLY_PATHS.some((path) => pathname === path || pathname.startsWith(path + "/"));
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<GuardState>("checking");
  const [checkedPath, setCheckedPath] = useState("");

  useEffect(() => {
    if (!needsOwner(pathname)) {
      setState("allowed");
      setCheckedPath(pathname);
      return;
    }

    let active = true;
    setState("checking");
    setCheckedPath("");
    fetch("/api/v1/admin/manual-special-signer/access", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({})) as { isOwner?: boolean };
      if (!active) return;
      if (response.ok && payload.isOwner === true) {
        setState("allowed");
        setCheckedPath(pathname);
      } else {
        setState("denied");
        setCheckedPath(pathname);
        router.replace("/admin/dashboard");
      }
    }).catch(() => {
      if (!active) return;
      setState("denied");
      setCheckedPath(pathname);
      router.replace("/admin/dashboard");
    });

    return () => { active = false; };
  }, [pathname, router]);

  if (needsOwner(pathname) && (state !== "allowed" || checkedPath !== pathname)) {
    return <main className="admin-shell"><section className="admin-dashboard-panel"><p>正在驗證 Owner 專屬權限…</p></section></main>;
  }
  if (state === "denied" && checkedPath === pathname && needsOwner(pathname)) return null;
  return <>{children}</>;
}
