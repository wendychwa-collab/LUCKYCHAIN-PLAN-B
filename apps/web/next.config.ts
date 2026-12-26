import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Wallet and payment providers may use cross-origin popups; preserve opener
  // communication while retaining COOP isolation for unrelated openers.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    // Keep the server-only variable as the preferred setting, but accept the
    // existing PLAN-B project variable so Preview and Production both proxy
    // /api/v1 requests to the already-configured staging API.
    const configured = (
      process.env.ADMIN_API_ORIGIN ||
      process.env.NEXT_PUBLIC_PLAN_B_API_URL ||
      ""
    ).trim();
    if (!configured) return [];
    const api = new URL(configured);
    if (api.username || api.password || api.pathname !== "/" || api.search || api.hash) {
      throw new Error("The PLAN-B API origin must not contain credentials, a path, query, or fragment");
    }
    if (process.env.NODE_ENV === "production" && api.protocol !== "https:") {
      throw new Error("The PLAN-B API origin must use HTTPS in production");
    }
    return [{
      source: "/api/v1/:path*",
      destination: `${api.origin}/api/v1/:path*`,
    }];
  },
};

export default nextConfig;
