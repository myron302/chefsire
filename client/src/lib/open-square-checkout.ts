/**
 * Opens a Square checkout link for the member: in a popup when the browser allows one, otherwise in this tab. Returns the popup window
 * (so a page can notice it close) or null when it fell back to navigating this tab.
 *
 * Why it exists (2026-12-20). Three drinks pages opened checkout themselves, and each got one of two things wrong:
 *  - The bundle page passed "noopener,noreferrer". With `noopener`, `window.open` ALWAYS returns null, even though the window opened
 *    (checked in Chromium: one call, a new tab, and `null`). The page read null as "blocked" and also sent ITSELF to Square, so every
 *    bundle checkout opened Square twice and the page lost the poll that unlocks it, and its "you closed the checkout" notice never fired.
 *  - The membership and collection offer cards ignored the return value, so a BLOCKED popup still said "Checkout opened in a new window".
 *
 * The opener link is cut by hand instead (`popup.opener = null`): the new window starts as same-origin about:blank, so this works, and the
 * Square page cannot reach back into ChefSire. This file has no imports so its function can run as-is in a real browser test.
 */
export type CheckoutWindowHost = {
  open(url: string, target: string, features: string): Window | null;
  location: { assign(url: string): void };
};

export function openSquareCheckout(url: string, windowName: string, host: CheckoutWindowHost = window): Window | null {
  const popup = host.open(url, windowName, "popup,width=520,height=760");
  if (popup) {
    try {
      popup.opener = null;
    } catch {
      // A browser that refuses the assignment still opened the window; keep it rather than open a second one.
    }
    return popup;
  }
  host.location.assign(url);
  return null;
}
