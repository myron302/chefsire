import { validateTrigramSearch } from "../lib/search-trigram";
// server/routes/marketplace.ts
import { viewerIdFrom } from "../lib/post-visibility";
import { Router } from "express";
import { storage } from "../storage";
import { optionalAuth, requireAuth } from "../middleware";
import { hasCurrentAdminAuthority } from "../lib/admin-authority";
import { SUBSCRIPTION_TIERS } from "./subscriptions";
import { effectiveMarketplaceTier } from "../lib/subscription-security";
import {
  addDeliveryMethods,
  parseDeliveryMethods,
} from "./marketplace/deliveryMethods";
import { createProductSchema, searchProductsSchema, updateProductSchema } from "./marketplace/schemas";
import { countProductsByCategory } from "./marketplace/utils";
import { serializePublicUser } from "../serializers/public-user";
import { isSampleProduct } from "../../shared/marketplace-sample";
import { isAccountHidden } from "../lib/account-status";
import { hideServerError } from "../lib/server-error";
import { memberMediaUrlRefusal, memberMediaUrlsAllowed } from "../lib/member-media-url";
import { withSellerProductSlot } from "../lib/marketplace-product-slot";
import { products } from "../../shared/schema";
import { eq } from "drizzle-orm";

const r = Router();

/**
 * Storage joins the full `users` row onto every product. Public product responses carry only the seller's public
 * identity (never the password hash, email, payment/OAuth ids or revenue figures on that row), and hide what only the
 * seller may see: the paid download link and the sales/view counters that make up the protected analytics.
 */
const toPublicProduct = (viewerId?: string | null) => (product: any) => {
  const { digitalFileUrl, salesCount, viewsCount, ...rest } = product ?? {};
  const isOwner = Boolean(viewerId) && String(product?.sellerId) === String(viewerId);
  const visible = isOwner ? product : rest;
  const seller = product?.seller ? serializePublicUser(product.seller) : null;
  // Product cards and the product page show `sellerName`; derive it from the seller's public identity.
  const withSeller = seller
    ? { ...visible, seller, sellerName: seller.displayName || seller.username || "" }
    : visible;
  return addDeliveryMethods({ ...withSeller, isSample: isSampleProduct(product) });
};

/**
 * Marketplace CRUD + search + simple analytics
 */

/** The 403 a seller at their tier's product limit is given, for a create or a reactivation. */
const tierLimitAnswer = (tierName: string, tierInfo: { name: string; limits: { maxProducts: number } }, current: number) => ({
  message: `Product limit reached. ${tierInfo.name} tier allows ${tierInfo.limits.maxProducts} products.`,
  error: "tier_limit_reached",
  currentTier: tierName,
  limit: tierInfo.limits.maxProducts,
  current,
  upgradeMessage: "Upgrade your subscription to list more products"
});

// Create product
r.post("/products", requireAuth, async (req, res) => {
  try {
    const sellerId = req.user!.id; // Use authenticated user

    // Check tier limits before allowing product creation
    const seller = await storage.getUser(sellerId);
    if (!seller) {
      return res.status(404).json({ message: "User not found" });
    }

    const tierName = effectiveMarketplaceTier(seller as any);
    const tierInfo = SUBSCRIPTION_TIERS[tierName as keyof typeof SUBSCRIPTION_TIERS];

    const body = createProductSchema.parse(req.body);
    // Product pictures must be ChefSire uploads (lib/member-media-url). The schema used to require an absolute URL,
    // which accepted any outside address and refused the relative `/uploads/...` the upload route returns without R2.
    if (!memberMediaUrlsAllowed(body.images ?? [])) return res.status(400).json(memberMediaUrlRefusal("images"));

    const deliveryData = parseDeliveryMethods(body.deliveryMethods);

    // The tier's product limit: the count and the insert hold one per-seller slot (lib/marketplace-product-slot).
    const slot = await withSellerProductSlot(sellerId, tierInfo.limits.maxProducts, async (tx) => {
      const [created] = await tx.insert(products).values({ ...body, ...deliveryData, sellerId } as any).returning();
      return created;
    });
    if (!slot.ok) return res.status(403).json(tierLimitAnswer(tierName, tierInfo, slot.current));
    const product = slot.value;

    res.status(201).json({
      message: "Product created successfully",
      product: addDeliveryMethods(product),
      tierInfo: {
        name: tierInfo.name,
        productsRemaining: tierInfo.limits.maxProducts === -1 ?
          "unlimited" :
          tierInfo.limits.maxProducts - (slot.activeBefore + 1)
      }
    });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ error: "Invalid product data", details: e.issues });
    console.error("marketplace/create error:", e);
    console.error("Error details:", e.message, e.stack);
    res.status(500).json({ error: hideServerError(req, e, "Failed to create product") });
  }
});

// Read product (with seller)
r.get("/products/:id", optionalAuth, async (req, res) => {
  try {
    const prod = await storage.getProductWithSeller(req.params.id);
    if (!prod) return res.status(404).json({ message: "Product not found" });
    res.json(toPublicProduct(viewerIdFrom(req))(prod));
  } catch (error) {
    console.error("marketplace/get error", error);
    res.status(500).json({ message: "Failed to fetch product" });
  }
});

// Search products
r.get("/products", validateTrigramSearch, optionalAuth, async (req, res) => {
  try {
    const filters = searchProductsSchema.parse(req.query);
    const products = await storage.searchProducts(
      filters.query,
      filters.category,
      filters.location,
      filters.offset,
      filters.limit
    );

    const productsWithDelivery = products.map(toPublicProduct(viewerIdFrom(req)));
    res.json({ products: productsWithDelivery, total: productsWithDelivery.length, filters });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid search parameters", errors: e.issues });
    console.error("marketplace/search error", e);
    res.status(500).json({ message: "Failed to search products" });
  }
});

// Seller's products
r.get("/sellers/:sellerId/products", optionalAuth, async (req, res) => {
  try {
    const parsedOffset = Number(req.query.offset ?? 0);
    const parsedLimit = Number(req.query.limit ?? 20);
    const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
    const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 50) : 20;
    const items = await storage.getUserProducts(req.params.sellerId, offset, limit);
    const itemsWithDelivery = items.map(toPublicProduct(viewerIdFrom(req)));
    res.json({ products: itemsWithDelivery, total: itemsWithDelivery.length, sellerId: req.params.sellerId });
  } catch (error) {
    console.error("marketplace/seller products error", error);
    res.status(500).json({ message: "Failed to fetch seller products" });
  }
});

// Update product
r.put("/products/:id", requireAuth, async (req, res) => {
  try {
    const existingProduct = await storage.getProduct(req.params.id);
    if (!existingProduct) return res.status(404).json({ error: "Product not found" });
    if (existingProduct.sellerId !== req.user!.id) {
      return res.status(403).json({ error: "Not allowed to update this product" });
    }

    const body = updateProductSchema.parse(req.body);
    // Pictures the product already has are kept as they are (seed or older outside addresses); new ones must be uploads.
    if (body.images !== undefined && !memberMediaUrlsAllowed(body.images, Array.isArray(existingProduct.images) ? existingProduct.images : [])) {
      return res.status(400).json(memberMediaUrlRefusal("images"));
    }

    const deliveryData = parseDeliveryMethods(body.deliveryMethods);

    const updates = {
      ...body,
      ...deliveryData
    };

    // Moving a product from inactive to active adds one to the seller's active count, so it takes a slot like a create does
    // (lib/marketplace-product-slot). Before 2026-12-27 it took none: deactivate, create, reactivate held any number of listings.
    // Any other edit, including re-saving an active product as active, is never limited, so a seller above the limit (after a
    // downgrade) can still edit what they have.
    let product;
    if (body.isActive === true) {
      const seller = await storage.getUser(req.user!.id);
      if (!seller) return res.status(404).json({ error: "User not found" });
      const tierName = effectiveMarketplaceTier(seller as any);
      const tierInfo = SUBSCRIPTION_TIERS[tierName as keyof typeof SUBSCRIPTION_TIERS];
      const slot = await withSellerProductSlot(
        req.user!.id,
        tierInfo.limits.maxProducts,
        async (tx) => (await tx.update(products).set(updates as any).where(eq(products.id, req.params.id)).returning())[0],
        async (tx) => {
          const [row] = await tx.select({ isActive: products.isActive }).from(products).where(eq(products.id, req.params.id)).limit(1);
          return row?.isActive !== true;
        },
      );
      if (!slot.ok) return res.status(403).json(tierLimitAnswer(tierName, tierInfo, slot.current));
      product = slot.value;
    } else {
      product = await storage.updateProduct(req.params.id, updates);
    }
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json({ message: "Product updated", product: addDeliveryMethods(product) });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ error: "Invalid update data", details: e.issues });
    console.error("marketplace/update error:", e);
    console.error("Error details:", e.message, e.stack);
    res.status(500).json({ error: hideServerError(req, e, "Failed to update product") });
  }
});

// Deactivate product
r.delete("/products/:id", requireAuth, async (req, res) => {
  try {
    const existingProduct = await storage.getProduct(req.params.id);
    if (!existingProduct) return res.status(404).json({ message: "Product not found" });
    if (existingProduct.sellerId !== req.user!.id) {
      return res.status(403).json({ message: "Not allowed to delete this product" });
    }

    const ok = await storage.deleteProduct(req.params.id);
    if (!ok) return res.status(404).json({ message: "Product not found" });
    res.json({ message: "Product deactivated" });
  } catch (error) {
    console.error("marketplace/delete error", error);
    res.status(500).json({ message: "Failed to delete product" });
  }
});

// Storefront by username
r.get("/storefront/:username", optionalAuth, async (req, res) => {
  try {
    const user = await storage.getUserByUsername(req.params.username);
    if (!user || (await isAccountHidden(user.id))) return res.status(404).json({ message: "Storefront not found" });

    const products = await storage.getUserProducts(user.id, 0, 50);
    res.json({
      storefront: {
        seller: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          bio: user.bio,
          avatar: user.avatar,
          specialty: user.specialty,
          isChef: user.isChef,
          followersCount: user.followersCount,
        },
        products: products.map(toPublicProduct(viewerIdFrom(req))),
        subscriptionTier: effectiveMarketplaceTier(user as any),
      },
    });
  } catch (error) {
    console.error("marketplace/storefront error", error);
    res.status(500).json({ message: "Failed to fetch storefront" });
  }
});

// Categories (simple aggregation)
r.get("/categories", async (_req, res) => {
  try {
    const all = await storage.searchProducts(undefined, undefined, undefined, 0, 1000);
    const counts = countProductsByCategory(all);
    res.json({ categories: counts, totalProducts: all.length });
  } catch (error) {
    console.error("marketplace/categories error", error);
    res.status(500).json({ message: "Failed to fetch categories" });
  }
});

// Simple seller analytics (private: revenue and sales belong to the seller; administrators may also read them)
r.get("/sellers/:sellerId/analytics", requireAuth, async (req, res) => {
  try {
    const actorId = viewerIdFrom(req);
    if (!actorId) return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" }); // unreachable behind requireAuth; fail closed
    const isOwner = String(req.params.sellerId) === actorId;
    // Admin authority is re-read from the database (see lib/admin-authority); the token only names the account.
    if (!isOwner && !(await hasCurrentAdminAuthority(actorId))) {
      // Same answer whether or not the seller exists, so this cannot be used to probe for accounts.
      return res.status(403).json({ message: "Not allowed to view these analytics" });
    }

    const user = await storage.getUser(req.params.sellerId);
    if (!user) return res.status(404).json({ message: "Seller not found" });

    const products = await storage.getUserProducts(req.params.sellerId, 0, 200);
    const analytics = {
      totalProducts: products.length,
      activeProducts: products.filter((p: any) => p.isActive).length,
      // If your schema has viewsCount / salesCount, you can sum them here — otherwise return zeros.
      totalViews: products.reduce((sum: number, p: any) => sum + (p.viewsCount || 0), 0),
      totalSales: products.reduce((sum: number, p: any) => sum + (p.salesCount || 0), 0),
      monthlyRevenue: parseFloat((user as any).monthlyRevenue || "0"),
      subscriptionTier: effectiveMarketplaceTier(user as any),
    };
    res.json(analytics);
  } catch (error) {
    console.error("marketplace/analytics error", error);
    res.status(500).json({ message: "Failed to fetch analytics" });
  }
});

export default r;
