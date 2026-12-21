"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const apiBase = "";

export default function AdminLogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setBusy(true); setError("");
    try {
      const response = await fetch(apiBase + "/api/v1/admin/auth/logout", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Accept": "application/json" },
      });
      if (!response.ok) throw new Error("登出請求失敗，請稍後再試。");
      router.replace("/admin/login");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "目前無法安全登出。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-logout-wrap">
      <button type="button" className="admin-logout-button" onClick={() => void logout()} disabled={busy}>
        {busy ? "正在登出…" : "安全登出"}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
