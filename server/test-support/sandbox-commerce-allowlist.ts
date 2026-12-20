import { NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV, type NewCommerceSurface } from "../lib/new-commerce-gate";

/**
 * Names members as sandbox purchase testers for one surface, exactly as an operator would on the host: by appending their exact ids to
 * that surface's allowlist variable. Suites that drive a sandbox checkout as a member use this for the members who buy, because since the
 * new-commerce gate (lib/new-commerce-gate) an unlisted member is refused before any row or Square call. It changes no code path: the
 * production gate reads the same variable, and `new-commerce-gate.test.ts` proves an unlisted member is refused on every surface.
 */
export function allowSandboxCommerce(surface: NewCommerceSurface, ...memberIds: string[]): void {
  const name = NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV[surface];
  const current = (process.env[name] ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  process.env[name] = [...new Set([...current, ...memberIds])].join(",");
}

/**
 * Square platform settings for a suite that places Marketplace orders but never reaches Square, set only where unset. Placing an order
 * now needs Square configured (lib/new-commerce-gate): before the gate, `POST /api/orders/checkout` checked nothing and created a pending
 * order that could never be paid. The values are obviously fake and are not placeholders the gate refuses.
 */
export function configureSandboxMarketplaceSettings(): void {
  process.env.SQUARE_ENV ||= "sandbox";
  process.env.SQUARE_ACCESS_TOKEN ||= "test-only-marketplace-access-token";
  process.env.SQUARE_LOCATION_ID ||= "test-only-marketplace-location";
  process.env.SQUARE_APPLICATION_ID ||= "test-only-marketplace-application";
}
