import { headers } from "next/headers";

export async function GET() {
  const requestHeaders = await headers();
  const country =
    requestHeaders.get("x-vercel-ip-country") ??
    requestHeaders.get("cf-ipcountry") ??
    requestHeaders.get("x-country-code") ??
    "";
  return Response.json(
    { country: country.toUpperCase() },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
