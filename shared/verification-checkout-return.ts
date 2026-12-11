/**
 * Optional navigation only: no identity, payment data or authority to
 * create an order. Accept just the two inputs produced by Marketplace.
 */
export function verificationCheckoutReturn(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 256 || !value.startsWith("/checkout?") || value.includes("#")) return;
  const params = new URLSearchParams(value.slice("/checkout?".length));
  const product = params.getAll("productId");
  const quantities = params.getAll("quantity");
  if ([...params.keys()].some(key => key !== "productId" && key !== "quantity") ||
      product.length !== 1 || quantities.length > 1 ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(product[0])) return;
  const quantity = quantities[0] ?? "1";
  if (!/^(?:[1-9][0-9]?|100)$/.test(quantity)) return;
  return `/checkout?productId=${product[0]}&quantity=${quantity}`;
}
