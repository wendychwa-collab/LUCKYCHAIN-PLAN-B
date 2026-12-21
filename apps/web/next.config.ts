import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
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
    const configured = process.env.ADMIN_API_ORIGIN?.trim();
    if (!configured) return [];
    const api = new URL(configured);
    if (api.username || api.password || api.pathname !== "/" || api.search || api.hash) {
      throw new Error("ADMIN_API_ORIGIN must be an origin only, without credentials, path, query, or fragment");
    }
    if (process.env.NODE_ENV === "production" && api.protocol !== "https:") {
      throw new Error("Production ADMIN_API_ORIGIN must use HTTPS");
    }
    return [{
      source: "/api/v1/:path*",
      destination: `${api.origin}/api/v1/:path*`,
    }];
  },
};

export default nextConfig;
