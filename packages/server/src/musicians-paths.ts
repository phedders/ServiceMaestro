export type MusiciansPathDecision =
  | { action: "allow" }
  | { action: "redirect"; location: string }
  | { action: "reject" };

const ALLOWED_EXACT = new Set([
  "/musicians",
  "/musicians/",
  "/auth/musicians",
  "/icon.svg",
  "/favicon.ico",
  "/display",
  "/branding/logo",
]);

const ALLOWED_PREFIXES = ["/assets/", "/api/", "/display/"];

/**
 * Route policy for the dedicated musicians listener. It only exposes the
 * musicians SPA (plus the assets, APIs and display frames that page needs).
 * Other control pages are not served from this listener.
 */
export function musiciansPathDecision(pathname: string): MusiciansPathDecision {
  if (pathname === "/" || pathname === "/login" || pathname === "/login/") {
    return { action: "redirect", location: "/musicians" };
  }
  if (ALLOWED_EXACT.has(pathname)) return { action: "allow" };
  if (ALLOWED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return { action: "allow" };
  }
  return { action: "reject" };
}
