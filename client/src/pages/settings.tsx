import type { WeddingSubscription } from "./services/wedding-planning/weddingSubscription";
import { WeddingSquareSandboxCheckout } from "@/components/wedding/WeddingSquareSandboxCheckout";
import { PolicyImg } from "@/components/ui/policy-img";
import { WeddingSquarePaymentMethod } from "@/components/wedding/WeddingSquarePaymentMethod";
import React, { useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  User,
  Lock,
  Tag,
  Trash2,
  Save,
  Upload,
  Eye,
  EyeOff,
  Building2,
  AlertTriangle,
  Check,
  CreditCard,
  CalendarDays,
  RefreshCw,
  XCircle,
  Loader2,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
} from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useUser } from "@/contexts/UserContext";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { IMAGE_UPLOAD_ACCEPT } from "@shared/media-types";

const FOOD_CATEGORIES = [
  "Italian",
  "Mexican",
  "Chinese",
  "Japanese",
  "Thai",
  "Indian",
  "French",
  "Mediterranean",
  "American",
  "BBQ",
  "Vegan",
  "Vegetarian",
  "Gluten-Free",
  "Keto",
  "Paleo",
  "Desserts",
  "Baking",
  "Seafood",
  "Breakfast",
  "Appetizers",
  "Soups",
  "Salads",
];

function RecipeImportsSection() {
  return (
    <div>
      <h4 className="font-semibold mb-2">Recipe Imports</h4>
      <div className="flex flex-col gap-3 p-4 border rounded-lg bg-white md:flex-row md:items-center md:justify-between">
        <div>
          <div className="font-medium">Import recipes from other apps and websites</div>
          <div className="text-sm text-gray-600">
            Bring in recipes from Paprika, AnyList, Plan to Eat, or paste a public recipe URL.
          </div>
        </div>
        <Button asChild className="bg-orange-500 hover:bg-orange-600">
          <Link href="/recipes/import-paprika">
            <Upload size={16} className="mr-2" />
            Open Recipe Import
          </Link>
        </Button>
      </div>
    </div>
  );
}

function AccountPrivacySection({
  isPrivate,
  onToggle,
  onSave,
  isSaving,
  canSave,
  disabled,
}: {
  isPrivate: boolean | null;
  onToggle: () => void;
  onSave: () => void;
  isSaving: boolean;
  canSave: boolean;
  disabled: boolean;
}) {
  return (
    <div>
      <h4 className="font-semibold mb-2">Account Privacy</h4>
      <div className="flex items-center justify-between p-4 border rounded-lg bg-white">
        <div>
          <div className="font-medium">Private account</div>
          <div className="text-sm text-gray-600">{isPrivate === null ? "Reload to confirm your current account privacy before editing." : "When enabled, people must request to follow you."}</div>
        </div>
        <Button variant={isPrivate ? "default" : "outline"} size="sm" disabled={disabled} onClick={onToggle}>
          {isPrivate === null ? "Unavailable" : isPrivate ? (
            <>
              <EyeOff size={16} className="mr-2" />
              Private
            </>
          ) : (
            <>
              <Eye size={16} className="mr-2" />
              Public
            </>
          )}
        </Button>
      </div>
      <div className="mt-3">
        <Button onClick={onSave} disabled={disabled || !canSave} className="bg-orange-500 hover:bg-orange-600">
          {isSaving ? "Saving..." : "Save privacy"}
        </Button>
      </div>
    </div>
  );
}

// Keep component identity stable across Settings/session updates so checkout
// and Square-hosted card fields remain mounted until the user closes them.
function SubscriptionSettingsPanel() {
  const { user, updateUser } = useUser();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const subscriptionTierOrder = ["free", "starter", "professional", "enterprise", "premium_plus"] as const;

  const titleCase = (value?: string | null) => {
    if (!value) return "—";
    return value
      .replace(/_/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  };

  const formatDateTime = (value?: string | Date | null) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  };

  const formatMoney = (value?: string | number | null) => {
    if (value === null || value === undefined || value === "") return "—";
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isNaN(num)) return "—";
    return `$${num.toFixed(2)}`;
  };

  // ----------------------------
  // Marketplace subscription data
  // ----------------------------
  const subscriptionTiersQuery = useQuery({
    queryKey: ["/api/subscriptions/tiers"],
    enabled: !!user,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/subscriptions/tiers", {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load subscription tiers");
      return data as {
        ok: boolean;
        tiers: Record<
          string,
          {
            name: string;
            price: number;
            commission?: number;
            features?: string[];
            limits?: Record<string, unknown>;
          }
        >;
        paidUpgradesAvailable?: boolean;
      };
    },
  });

  const mySubscriptionQuery = useQuery({
    queryKey: ["/api/subscriptions/my-tier"],
    enabled: !!user,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/subscriptions/my-tier", {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load your subscription");
      return data as {
        ok: boolean;
        currentTier: string;
        tierInfo?: {
          name?: string;
          price?: number;
          commission?: number;
          features?: string[];
        };
        status?: string;
        endsAt?: string | null;
        monthlyRevenue?: number;
      };
    },
  });


  // ----------------------------
  // Marketplace subscription mutations
  // ----------------------------
  const updateSubscriptionMutation = useMutation({
  mutationFn: async (tier: string) => {
    const currentTier = String(
      mySubscriptionQuery.data?.currentTier || "free"
    );
    const currentIdx = subscriptionTierOrder.indexOf(currentTier as (typeof subscriptionTierOrder)[number]);
    const targetIdx = subscriptionTierOrder.indexOf(tier as (typeof subscriptionTierOrder)[number]);

    const endpoint =
      currentIdx !== -1 && targetIdx !== -1 && targetIdx < currentIdx
        ? "/api/subscriptions/downgrade"
        : "/api/subscriptions/upgrade";

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ tier }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as any)?.error || "Failed to update subscription");
    }
    return data as {
      ok: boolean;
      message?: string;
      tier: string;
      endsAt?: string | Date | null;
    };
  },
  onSuccess: (data) => {

      const nextEndsAt = data?.endsAt ? new Date(data.endsAt).toISOString() : user?.subscriptionEndsAt;

      // Deliberately NOT writing subscriptionStatus here. This response carries a tier and an end
      // date but no status, so "active" was the client's invention -- the same assumption that let
      // the store dashboard claim a paid plan before payment. The invalidation below refetches
      // /my-tier, which is the authoritative status.
      updateUser({
        subscriptionTier: data.tier,
        subscription: data.tier,
        subscriptionEndsAt: nextEndsAt || undefined,
        trialEndDate: nextEndsAt || user?.trialEndDate,
      } as any);

      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/my-tier"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/tiers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/history"] });

      toast({
        title: "Subscription updated",
        description: data?.message || "Your subscription was updated successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to update subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const cancelSubscriptionMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/subscriptions/cancel", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to cancel subscription");
      return data as {
        ok: boolean;
        message?: string;
        endsAt?: string | Date | null;
      };
    },
    onSuccess: (data) => {
      const endsAt = data?.endsAt ? new Date(data.endsAt).toISOString() : user?.subscriptionEndsAt;

      updateUser({
        subscriptionStatus: "cancelled",
        subscriptionEndsAt: endsAt || undefined,
        trialEndDate: endsAt || user?.trialEndDate,
      } as any);

      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/my-tier"] });
      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/history"] });

      toast({
        title: "Subscription cancelled",
        description: data?.message || "You'll keep access until the end of your current billing period.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to cancel subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });


  // ---------- Marketplace (Seller) ----------
  const marketplaceTiersMap = (subscriptionTiersQuery.data?.tiers || {}) as Record<
    string,
    { name?: string; price?: number; commission?: number; features?: string[] }
  >;

  const marketplaceCurrentTier =
    mySubscriptionQuery.data?.currentTier || "free";

  /**
   * A paid tier whose status the server did not state is shown as unknown, not as active. The
   * display had the same fallback the mutation handlers did: `data?.status || "active"` told a
   * member their paid plan was live on the strength of an absent field. Free is still shown as
   * inactive, because that is what free means.
   */
  const marketplaceStatus = marketplaceCurrentTier === "free"
    ? "inactive"
    : mySubscriptionQuery.data?.status || "unknown";

  const marketplaceEndsAt = marketplaceCurrentTier === "free"
    ? null
    : mySubscriptionQuery.data?.endsAt || null;

  const marketplaceTierIndex = subscriptionTierOrder.indexOf(
    marketplaceCurrentTier as (typeof subscriptionTierOrder)[number]
  );

  const marketplaceTierEntries = Object.entries(marketplaceTiersMap).sort((a, b) => {
    const aIdx = subscriptionTierOrder.indexOf(a[0] as (typeof subscriptionTierOrder)[number]);
    const bIdx = subscriptionTierOrder.indexOf(b[0] as (typeof subscriptionTierOrder)[number]);
    return (aIdx === -1 ? 999 : aIdx) - (bIdx === -1 ? 999 : bIdx);
  });

  // ---------- Wedding Planner ----------
  const weddingTiersQuery = useQuery({
    queryKey: ["/api/wedding/subscription/tiers"],
    enabled: !!user,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/wedding/subscription/tiers", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load wedding plans");
      return data as {
        ok: boolean;
        tiers: Record<string, { name?: string; price?: number; trialDays?: number; features?: string[] }>;
      };
    },
  });

  const myWeddingSubscriptionQuery = useQuery({
    queryKey: ["/api/wedding/subscription"],
    enabled: !!user,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/wedding/subscription", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load wedding subscription");
      return data as {
        ok: boolean;
        currentTier: "free" | "premium" | "elite";
        status: "active" | "inactive" | "cancelled" | "expired";
        endsAt?: string | null;
        trial?: WeddingSubscription["trial"];
        tierInfo?: { name?: string; price?: number; trialDays?: number; features?: string[] };
      };
    },
  });

  // The server—not the tier card—determines the approved monthly quote and
  // the earliest first-charge date after any remaining cardless trial.
  const [weddingQuoteTier, setWeddingQuoteTier] = useState<"premium" | "elite" | null>(null);
  const weddingBillingQuoteQuery = useQuery({
    queryKey: ["/api/wedding/subscription/billing-quote", user?.id, weddingQuoteTier],
    enabled: !!user?.id && weddingQuoteTier !== null,
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const res = await fetch("/api/wedding/subscription/billing-quote?tier=" + encodeURIComponent(weddingQuoteTier!), {
        credentials: "include", cache: "no-store",
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload.ok !== true || payload.tier !== weddingQuoteTier) {
        throw new Error("We could not verify the Wedding billing quote.");
      }
      return payload as {
        ok: true; billingAvailable: boolean; tier: "premium" | "elite";
        amountCents: number; currency: "USD"; cadence: "MONTHLY"; consentVersion: string;
        automaticRenewal: true; trialExpiresAt: string | null;
        firstChargeStartDate: string | null; firstChargePolicy: string;
        requiresExplicitConsent: true; message: string;
      };
    },
  });

  // Separate, owner-scoped Square billing record. This never derives a next
  // charge date from trial or paid-through entitlement and does not reveal
  // Square card/customer IDs. Key by owner to avoid cross-login cache reuse.
  const weddingBillingStatusQuery = useQuery({
    queryKey: ["/api/wedding/subscription/billing-status", user?.id],
    enabled: !!user?.id,
    retry: false,
    staleTime: 0,
    queryFn: async () => {
      const res = await fetch("/api/wedding/subscription/billing-status", {
        credentials: "include", cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok !== true) throw new Error("Unable to verify Wedding billing status.");
      return data as {
        ok: true;
        billingMode: "disabled" | "sandbox";
        enrollmentStatus: "unavailable" | "not_enrolled" | "needs_reconciliation" | "pending" |
          "active" | "paused" | "cancellation_requested" | "canceled" | "ended";
        billingLive: false;
        tier: "premium" | "elite" | null;
        monthlyAmountCents: number | null;
        currency: "USD" | null;
        requestedFirstChargeDate: string | null;
        cancellationRequestedAt: string | null;
        providerCancellationRecordedAt: string | null;
        lastProviderCheckAt: string | null;
        verifiedPaidAccessThrough: string | null;
      };
    },
  });

  const updateWeddingSubscriptionMutation = useMutation({
    mutationFn: async (tier: "free" | "premium" | "elite") => {
      const res = await fetch("/api/wedding/subscription/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to update wedding subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier: "free" | "premium" | "elite";
        status?: "active" | "inactive" | "cancelled" | "expired";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      // Only the server's own status is written. Where it omits one for a PAID tier, nothing is
      // assumed -- "active" there would be the client granting entitlement the server never
      // stated. A downgrade to free still writes "inactive", because removing access is safe.
      updateUser({
        weddingTier: data.currentTier,
        ...(data.status
          ? { weddingStatus: data.status }
          : data.currentTier === "free"
            ? { weddingStatus: "inactive" as const }
            : {}),
        weddingEndsAt: data.endsAt || null,
      } as any);
      myWeddingSubscriptionQuery.refetch();
      weddingTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Wedding subscription updated",
        description: data?.message || "Your wedding planner subscription was updated successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to update wedding subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const cancelWeddingSubscriptionMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/wedding/subscription/cancel", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to cancel wedding subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier?: "free" | "premium" | "elite";
        status?: "cancelled";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      updateUser({
        weddingStatus: "cancelled",
        weddingEndsAt: data.endsAt || null,
      } as any);
      myWeddingSubscriptionQuery.refetch();
      weddingTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Wedding subscription cancelled",
        description:
          data?.message || "You'll retain access to your wedding plan until the end of the billing period.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to cancel wedding subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  // Sandbox-only provider cancellation. Do not reuse the legacy trial endpoint:
  // it cannot stop an existing recurring provider subscription.
  const cancelWeddingSquareMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/wedding/subscription/sandbox/cancel", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const payload = await res.json().catch(() => ({}));
      if (res.status !== 202 || payload?.ok !== true ||
          payload?.status !== "cancellation_scheduled" ||
          payload?.paidEntitlementChanged !== false) {
        throw new Error("Square cancellation could not be confirmed. Check billing status before taking further action.");
      }
      return payload;
    },
    onSuccess: () => {
      weddingBillingStatusQuery.refetch();
      myWeddingSubscriptionQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({ title: "Square cancellation scheduled",
        description: "Square confirmed the cancellation request. Verified paid coverage remains unchanged until its paid-through date." });
    },
    onError: () => {
      weddingBillingStatusQuery.refetch();
      toast({ title: "Cancellation requires verification",
        description: "We cannot confirm that Square stopped future charges. Check the refreshed billing status or contact support. Do not assume cancellation succeeded.",
        variant: "destructive" });
    },
  });

  const weddingTiersMap = (weddingTiersQuery.data?.tiers || {}) as Record<
    string,
    { name?: string; price?: number; trialDays?: number; features?: string[] }
  >;

  const weddingTierEntries = Object.entries(weddingTiersMap).sort((a, b) => {
    const order = ["free", "premium", "elite"];
    return order.indexOf(a[0]) - order.indexOf(b[0]);
  });

  const weddingCurrentTier =
    myWeddingSubscriptionQuery.data?.currentTier || "free";

  const canUseLegacyWeddingTrialCancel =
    myWeddingSubscriptionQuery.data?.trial?.status === "active" &&
    ["not_enrolled"].includes(
      weddingBillingStatusQuery.data?.enrollmentStatus || ""
    );

  const weddingStatus = weddingCurrentTier === "free"
    ? "inactive"
    : myWeddingSubscriptionQuery.data?.status || "unknown";

  const weddingEndsAt = weddingCurrentTier === "free"
    ? null
    : myWeddingSubscriptionQuery.data?.endsAt || null;
  // Effective access can extend beyond the separate 336-hour cardless trial.
  // Never label that later paid-through date as the trial expiration.
  const weddingTrialEndsAt = myWeddingSubscriptionQuery.data?.trial?.status === "active"
    ? myWeddingSubscriptionQuery.data.trial.expiresAt || null
    : null;
  const weddingDisplayEndsAt = weddingTrialEndsAt || weddingEndsAt;

  // ---------- Vendors (Wedding Vendors plans) ----------
  const vendorTiersQuery = useQuery({
    queryKey: ["/api/vendors/subscription/tiers"],
    enabled: !!user,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/vendors/subscription/tiers", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load vendor plans");
      return data as {
        ok: boolean;
        tiers: Record<string, { name?: string; price?: number; features?: string[] }>;
        paidUpgradesAvailable?: boolean;
      };
    },
  });

  const myVendorSubscriptionQuery = useQuery({
    queryKey: ["/api/vendors/subscription"],
    enabled: !!user,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/vendors/subscription", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load vendor subscription");
      return data as {
        ok: boolean;
        currentTier: "free" | "professional" | "premium";
        status: "active" | "inactive" | "cancelled" | "expired";
        endsAt?: string | null;
        tierInfo?: { name?: string; price?: number; features?: string[] };
      };
    },
  });

  const updateVendorSubscriptionMutation = useMutation({
    mutationFn: async (tier: "free" | "professional" | "premium") => {
      const res = await fetch("/api/vendors/subscription/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to update vendor subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier: "free" | "professional" | "premium";
        status?: "active" | "inactive" | "cancelled" | "expired";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      // Only the server's own status is written. Where it omits one for a PAID tier, nothing is
      // assumed -- "active" there would be the client granting entitlement the server never
      // stated. A downgrade to free still writes "inactive", because removing access is safe.
      updateUser({
        vendorTier: data.currentTier,
        ...(data.status
          ? { vendorStatus: data.status }
          : data.currentTier === "free"
            ? { vendorStatus: "inactive" as const }
            : {}),
        vendorEndsAt: data.endsAt || null,
      } as any);
      myVendorSubscriptionQuery.refetch();
      vendorTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Vendor subscription updated",
        description: data?.message || "Your vendor subscription was updated successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to update vendor subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const cancelVendorSubscriptionMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/vendors/subscription/cancel", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to cancel vendor subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier?: "free" | "professional" | "premium";
        status?: "cancelled";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      updateUser({
        vendorStatus: "cancelled",
        vendorEndsAt: data.endsAt || null,
      } as any);
      myVendorSubscriptionQuery.refetch();
      vendorTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Vendor subscription cancelled",
        description: data?.message || "You'll retain access until the end of the billing period.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to cancel vendor subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const vendorTiersMap = (vendorTiersQuery.data?.tiers || {}) as Record<
    string,
    { name?: string; price?: number; features?: string[] }
  >;

  const vendorTierEntries = Object.entries(vendorTiersMap).sort((a, b) => {
    const order = ["free", "professional", "premium"];
    return order.indexOf(a[0]) - order.indexOf(b[0]);
  });

  const vendorCurrentTier =
    myVendorSubscriptionQuery.data?.currentTier || "free";

  const vendorStatus = vendorCurrentTier === "free"
    ? "inactive"
    : myVendorSubscriptionQuery.data?.status || "unknown";

  const vendorEndsAt = vendorCurrentTier === "free"
    ? null
    : myVendorSubscriptionQuery.data?.endsAt || null;

  // ---------- Nutrition ----------
  const nutritionTiersQuery = useQuery({
    queryKey: ["/api/nutrition/subscription/tiers"],
    enabled: !!user,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/nutrition/subscription/tiers", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load nutrition plans");
      return data as {
        ok: boolean;
        tiers: Record<string, { name?: string; price?: number; features?: string[] }>;
        paidUpgradesAvailable?: boolean;
      };
    },
  });

  const myNutritionSubscriptionQuery = useQuery({
    queryKey: ["/api/nutrition/subscription"],
    enabled: !!user,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/nutrition/subscription", { credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load nutrition subscription");
      return data as {
        ok: boolean;
        currentTier: "free" | "premium";
        status: "active" | "inactive" | "expired" | "cancelled";
        endsAt?: string | null;
        tierInfo?: { name?: string; price?: number; features?: string[] };
        // The one-per-account cardless trial, as the server records it. `eligible` is true only
        // while this account has never started one.
        trial?: {
          eligible?: boolean;
          status?: "eligible" | "active" | "expired" | "cancelled";
          expiresAt?: string | null;
          remainingDays?: number;
        };
      };
    },
  });

  const updateNutritionSubscriptionMutation = useMutation({
    mutationFn: async (tier: "free" | "premium") => {
      const res = await fetch("/api/nutrition/subscription/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to update nutrition subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier: "free" | "premium";
        status?: "active" | "inactive" | "expired" | "cancelled";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      updateUser({
        nutritionPremium: data.currentTier === "premium",
        nutritionTrialEndsAt: data.endsAt || null,
      } as any);
      myNutritionSubscriptionQuery.refetch();
      nutritionTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Nutrition subscription updated",
        description: data?.message || "Your nutrition subscription was updated successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to update nutrition subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const cancelNutritionSubscriptionMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/nutrition/subscription/cancel", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to cancel nutrition subscription");
      return data as {
        ok: boolean;
        message?: string;
        currentTier?: "free";
        status?: "inactive" | "expired" | "cancelled";
        endsAt?: string | null;
      };
    },
    onSuccess: (data) => {
      updateUser({
        nutritionPremium: false,
        nutritionTrialEndsAt: data.endsAt || null,
      } as any);
      myNutritionSubscriptionQuery.refetch();
      nutritionTiersQuery.refetch();
      subscriptionHistoryQuery.refetch();
      toast({
        title: "Nutrition subscription cancelled",
        description: data?.message || "Nutrition subscription has been cancelled.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Unable to cancel nutrition subscription",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const nutritionTiersMap = (nutritionTiersQuery.data?.tiers || {}) as Record<
    string,
    { name?: string; price?: number; features?: string[] }
  >;

  const nutritionTierEntries = Object.entries(nutritionTiersMap).sort((a, b) => {
    const order = ["free", "premium"];
    return order.indexOf(a[0]) - order.indexOf(b[0]);
  });

  const nutritionCurrentTier =
    myNutritionSubscriptionQuery.data?.currentTier || "free";

  const nutritionStatus = nutritionCurrentTier === "free"
    ? "inactive"
    : myNutritionSubscriptionQuery.data?.status || "unknown";

  const nutritionEndsAt = nutritionCurrentTier === "free"
    ? null
    : myNutritionSubscriptionQuery.data?.endsAt || null;

  // ---------- Combined History ----------
  const subscriptionHistoryQuery = useQuery({
    queryKey: ["/api/subscriptions/history"],
    enabled: !!user,
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/subscriptions/history?limit=50", {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as any)?.error || "Failed to load subscription history");
      return data as {
        ok: boolean;
        history: Array<{
          id: string;
          tier: string;
          amount: string | number;
          startDate?: string | null;
          endDate?: string | null;
          status: string;
          paymentMethod?: string | null;
          createdAt?: string | null;
          subscriptionType?: "marketplace" | "nutrition" | "wedding" | "vendor";
        }>;
      };
    },
  });

  const isMarketplaceBusy =
    updateSubscriptionMutation.isPending ||
    cancelSubscriptionMutation.isPending ||
    subscriptionTiersQuery.isLoading ||
    mySubscriptionQuery.isLoading;

  const isWeddingBusy =
    updateWeddingSubscriptionMutation.isPending ||
    cancelWeddingSubscriptionMutation.isPending ||
    cancelWeddingSquareMutation.isPending ||
    weddingTiersQuery.isLoading ||
    myWeddingSubscriptionQuery.isLoading;

  const isVendorBusy =
    updateVendorSubscriptionMutation.isPending ||
    cancelVendorSubscriptionMutation.isPending ||
    vendorTiersQuery.isLoading ||
    myVendorSubscriptionQuery.isLoading;

  const isNutritionBusy =
    updateNutritionSubscriptionMutation.isPending ||
    cancelNutritionSubscriptionMutation.isPending ||
    nutritionTiersQuery.isLoading ||
    myNutritionSubscriptionQuery.isLoading;

  const refreshAllSubscriptionData = () => {
    subscriptionTiersQuery.refetch();
    mySubscriptionQuery.refetch();
    weddingTiersQuery.refetch();
    myWeddingSubscriptionQuery.refetch();
    weddingBillingStatusQuery.refetch();
    vendorTiersQuery.refetch();
    myVendorSubscriptionQuery.refetch();
    nutritionTiersQuery.refetch();
    myNutritionSubscriptionQuery.refetch();
    subscriptionHistoryQuery.refetch();
  };

  const onSelectMarketplaceTier = (tierKey: string) => {
    if (tierKey === "free") {
      if (marketplaceCurrentTier === "free") return;
      cancelSubscriptionMutation.mutate();
      return;
    }
    if (tierKey === marketplaceCurrentTier) return;
    if (!marketplacePaidUpgradesAvailable) return;
    updateSubscriptionMutation.mutate(tierKey);
  };

  const renderMarketplaceActionLabel = (tierKey: string) => {
    if (tierKey === marketplaceCurrentTier) return "Current Plan";
    if (tierKey === "free") return marketplaceCurrentTier === "free" ? "Current Plan" : "Cancel / Free";
    if (!marketplacePaidUpgradesAvailable) return "Not available yet";
    const targetIdx = subscriptionTierOrder.indexOf(tierKey as (typeof subscriptionTierOrder)[number]);
    if (marketplaceTierIndex !== -1 && targetIdx !== -1 && targetIdx < marketplaceTierIndex) return "Downgrade";
    return "Upgrade";
  };

  // Current cardless access is not an existing recurring subscription. Let
  // that owner review the same paid tier without changing the trial clock.
  // The quote and checkout still enforce server-side tester/consent gates.
  const canReviewCurrentWeddingTrial = (tierKey: string) =>
    (tierKey === "premium" || tierKey === "elite") &&
    tierKey === weddingCurrentTier &&
    myWeddingSubscriptionQuery.data?.trial?.status === "active" &&
    weddingBillingStatusQuery.data?.enrollmentStatus === "not_enrolled";

  const onSelectWeddingTier = (tierKey: "free" | "premium" | "elite") => {
    if (tierKey === weddingCurrentTier && !canReviewCurrentWeddingTrial(tierKey)) return;
    if (tierKey === "free") {
      if (!canUseLegacyWeddingTrialCancel) {
        toast({
          title: "Recurring billing requires separate cancellation",
          description: "Verify your Square billing status before changing your cardless trial.",
          variant: "destructive",
        });
        return;
      }
      cancelWeddingSubscriptionMutation.mutate();
      return;
    }
    // Never POST an upgrade to the disabled legacy endpoint. Show a fresh
    // authoritative quote without treating the quote as recurring consent.
    setWeddingQuoteTier(tierKey);
  };

  const renderWeddingActionLabel = (tierKey: "free" | "premium" | "elite") => {
    if (canReviewCurrentWeddingTrial(tierKey)) return "Review recurring billing";
    if (tierKey === weddingCurrentTier) return "Current Plan";
    if (tierKey === "free") return weddingCurrentTier === "free" ? "Current Plan" : "Cancel / Free";
    const order = ["free", "premium", "elite"];
    const cur = order.indexOf(weddingCurrentTier);
    const tgt = order.indexOf(tierKey);
    if (tgt < cur) return "Downgrade";
    return "Upgrade";
  };

  /**
   * Whether a paid plan change can actually succeed, as reported by the server from the same
   * predicate its refusals use. Fail closed while the tiers query is loading or failed: offering an
   * upgrade that is about to be refused hands the member a red error, which reads as broken rather
   * than as not yet available.
   */
  const vendorPaidUpgradesAvailable = vendorTiersQuery.data?.paidUpgradesAvailable === true;
  const marketplacePaidUpgradesAvailable = subscriptionTiersQuery.data?.paidUpgradesAvailable === true;
  const nutritionPaidUpgradesAvailable = nutritionTiersQuery.data?.paidUpgradesAvailable === true;

  const onSelectVendorTier = (tierKey: "free" | "professional" | "premium") => {
    if (tierKey === vendorCurrentTier) return;
    if (tierKey === "free") {
      cancelVendorSubscriptionMutation.mutate();
      return;
    }
    if (!vendorPaidUpgradesAvailable) return;
    updateVendorSubscriptionMutation.mutate(tierKey);
  };

  const renderVendorActionLabel = (tierKey: "free" | "professional" | "premium") => {
    if (tierKey === vendorCurrentTier) return "Current Plan";
    if (tierKey === "free") return vendorCurrentTier === "free" ? "Current Plan" : "Cancel / Free";
    if (!vendorPaidUpgradesAvailable) return "Not available yet";
    const order = ["free", "professional", "premium"];
    const cur = order.indexOf(vendorCurrentTier);
    const tgt = order.indexOf(tierKey);
    if (tgt < cur) return "Downgrade";
    return "Upgrade";
  };

  /**
   * The one Nutrition path that actually works today is the cardless trial, and this account only
   * ever gets one. The server reports whether it is still available, so an eligible member gets
   * offered the trial rather than a purchase that is going to be refused.
   */
  const nutritionTrialEligible = myNutritionSubscriptionQuery.data?.trial?.eligible === true;

  const onSelectNutritionTier = (tierKey: "free" | "premium") => {
    if (tierKey === nutritionCurrentTier) return;
    if (tierKey === "free") {
      cancelNutritionSubscriptionMutation.mutate();
      return;
    }
    if (nutritionTrialEligible) {
      subscriptionTrialMutation.mutate({ module: "nutrition", tier: "premium", days: 30 });
      return;
    }
    if (!nutritionPaidUpgradesAvailable) return;
    updateNutritionSubscriptionMutation.mutate("premium");
  };

  const renderNutritionActionLabel = (tierKey: "free" | "premium") => {
    if (tierKey === nutritionCurrentTier) return "Current Plan";
    if (tierKey === "free") return "Downgrade to Free";
    if (nutritionTrialEligible) return "Start 30-day free trial";
    if (!nutritionPaidUpgradesAvailable) return "Not available yet";
    return nutritionCurrentTier === "free" ? "Upgrade" : "Switch to Premium";
  };

  // -------------------------------
  // B-level UX: unified actions + confirm dialog + overview cards
  // -------------------------------
  const [confirmAction, setConfirmAction] = useState<{
    module: "marketplace" | "wedding" | "vendors" | "nutrition";
    action: "change" | "cancel" | "trial";
    targetTier?: string;
    days?: number;
  } | null>(null);

  const relativeTimeFromNow = (value: string | Date | null | undefined) => {
    if (!value) return "";
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const diffMs = d.getTime() - Date.now();
    const abs = Math.abs(diffMs);
    const minutes = Math.round(abs / 60000);
    const hours = Math.round(abs / 3600000);
    const days = Math.round(abs / 86400000);

    const unit =
      minutes < 60
        ? `${minutes} ${minutes === 1 ? "min" : "mins"}`
        : hours < 48
        ? `${hours} ${hours === 1 ? "hr" : "hrs"}`
        : `${days} ${days === 1 ? "day" : "days"}`;
    return diffMs >= 0 ? `in ${unit}` : `${unit} ago`;
  };

  const subscriptionTrialMutation = useMutation({
    mutationFn: async (vars: { module: "wedding" | "nutrition"; tier: string; days?: number }) => {
      if (!user) throw new Error("Not signed in");
      if (vars.module === "nutrition") {
        const res = await fetch(`/api/nutrition/users/${user.id}/trial`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ days: vars.days ?? 30 }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(
            (data as any)?.error || (data as any)?.message || "Failed to start nutrition trial"
          );
        return data;
      }

      // Wedding trial endpoint (works if you've added it; if not, server will return 404 and we'll show the toast).
      const res = await fetch(`/api/wedding/subscription/trial`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tier: vars.tier, days: vars.days }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          (data as any)?.error || (data as any)?.message || "Failed to start wedding trial"
        );
      return data;
    },
    onSuccess: (_data, vars) => {
      toast({
        title: "Trial started",
        description:
          vars.module === "nutrition"
            ? "Nutrition Premium trial activated."
            : "Wedding Planner trial activated.",
      });

      queryClient.invalidateQueries({ queryKey: ["/api/subscriptions/history"] });
      if (vars.module === "nutrition") {
        queryClient.invalidateQueries({ queryKey: ["/api/nutrition/subscription"] });
        queryClient.invalidateQueries({ queryKey: ["/api/nutrition/subscription/tiers"] });
      } else {
        queryClient.invalidateQueries({ queryKey: ["/api/wedding/subscription"] });
        queryClient.invalidateQueries({ queryKey: ["/api/wedding/subscription/tiers"] });
      }
    },
    onError: (err: any) => {
      toast({
        title: "Trial error",
        description: err?.message || "Could not start trial",
        variant: "destructive",
      });
    },
  });

  const handleConfirmedAction = () => {
    if (!confirmAction) return;

    const { module, action, targetTier, days } = confirmAction;

    if (action === "trial") {
      if (module === "nutrition") {
        subscriptionTrialMutation.mutate({
          module: "nutrition",
          tier: targetTier || "premium",
          days: days ?? 30,
        });
      } else if (module === "wedding") {
        subscriptionTrialMutation.mutate({
          module: "wedding",
          tier: targetTier || "premium",
          days: days ?? 14,
        });
      }
      setConfirmAction(null);
      return;
    }

    if (module === "marketplace") {
      if (action === "cancel") cancelSubscriptionMutation.mutate();
      // Use the marketplace mutation that actually calls /api/subscriptions/upgrade|downgrade.
      // (A previous iteration referenced an older variable name; this fixes "tier doesn't change" issues.)
      if (action === "change" && targetTier) updateSubscriptionMutation.mutate(targetTier as any);
    } else if (module === "wedding") {
      if (action === "cancel") cancelWeddingSubscriptionMutation.mutate();
      if (action === "change" && targetTier) onSelectWeddingTier(targetTier as "free" | "premium" | "elite");
    } else if (module === "vendors") {
      if (action === "cancel") cancelVendorSubscriptionMutation.mutate();
      if (action === "change" && targetTier) updateVendorSubscriptionMutation.mutate(targetTier as any);
    } else if (module === "nutrition") {
      if (action === "cancel") cancelNutritionSubscriptionMutation.mutate();
      if (action === "change" && targetTier) updateNutritionSubscriptionMutation.mutate(targetTier as any);
    }

    setConfirmAction(null);
  };

  const historyRows = subscriptionHistoryQuery.data?.history || [];

  return (
    <div className="space-y-6">
          <Dialog open={weddingQuoteTier !== null} onOpenChange={(open) => { if (!open) setWeddingQuoteTier(null); }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Wedding recurring billing quote</DialogTitle>
                <DialogDescription>
                  Review the verified price and first-charge policy. A quote alone does not enroll you; sandbox card authorization requires your explicit consent below.
                </DialogDescription>
              </DialogHeader>
              {weddingBillingQuoteQuery.isLoading ? (
                <p className="text-sm">Verifying the monthly billing terms…</p>
              ) : weddingBillingQuoteQuery.isError ? (
                <p role="alert" className="text-sm text-red-700">Unable to load a verified billing quote. No payment has been started.</p>
              ) : weddingBillingQuoteQuery.data ? (
                <div className="space-y-3 text-sm">
                  <p><strong>{titleCase(weddingBillingQuoteQuery.data.tier)}</strong> —
                    {" "}${(weddingBillingQuoteQuery.data.amountCents / 100).toFixed(2)} USD per month, with automatic renewal subject to explicit billing consent.</p>
                  {weddingBillingQuoteQuery.data.trialExpiresAt ? (
                    <p>Cardless trial expires: {new Date(weddingBillingQuoteQuery.data.trialExpiresAt).toUTCString()}</p>
                  ) : null}
                  <p>{weddingBillingQuoteQuery.data.firstChargeStartDate
                    ? "Earliest requested Square first-charge date: " + weddingBillingQuoteQuery.data.firstChargeStartDate + " (UTC). This does not confirm a charge."
                    : "First charge would require separate checkout authorization."}</p>
                  <p className="text-amber-800" role="status">
                    {weddingBillingQuoteQuery.data.billingAvailable
                      ? "Checkout availability must still be confirmed before payment."
                      : "Recurring checkout is not yet available. No card or payment is collected."}
                  </p>
                </div>
              ) : null}
              {weddingBillingQuoteQuery.data?.billingAvailable === true ? (
                <WeddingSquareSandboxCheckout
                  quote={weddingBillingQuoteQuery.data}
                  onRefresh={() => {
                    weddingBillingStatusQuery.refetch();
                    myWeddingSubscriptionQuery.refetch();
                    subscriptionHistoryQuery.refetch();
                  }}
                />
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setWeddingQuoteTier(null)}>Close</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
      <Card>
        <CardHeader>
          <CardTitle>My Active Subscriptions</CardTitle>
          <CardDescription>
            Each subscription type is managed separately (Marketplace, Wedding Planner, Vendors, Nutrition).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border p-4 bg-white">
            <div className="text-sm text-gray-500">Marketplace Seller</div>
            <div className="mt-1 font-semibold">{titleCase(marketplaceCurrentTier)}</div>
            <div className="text-sm text-gray-600">{titleCase(marketplaceStatus)}</div>
            {marketplaceEndsAt ? (
              <div className="text-xs text-gray-500 mt-1">
                {String(marketplaceStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                {formatDateTime(marketplaceEndsAt) || "—"}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border p-4 bg-white">
            <div className="text-sm text-gray-500">Wedding Planner</div>
            <div className="mt-1 font-semibold">{titleCase(weddingCurrentTier)}</div>
            <div className="text-sm text-gray-600">{titleCase(weddingStatus)}</div>
            {myWeddingSubscriptionQuery.data?.trial?.status === "active" &&
              ["not_enrolled"].includes(weddingBillingStatusQuery.data?.enrollmentStatus || "") &&
              <p className="text-xs">Cardless trial. No recurring Square enrollment on file.</p>}
            {weddingEndsAt ? (
              <div className="text-xs text-gray-500 mt-1">
                {weddingTrialEndsAt ? "Trial ends" : "Verified access through"}: {" "}
                {formatDateTime(weddingDisplayEndsAt) || "—"}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border p-4 bg-white">
            <div className="text-sm text-gray-500">Wedding Vendors</div>
            <div className="mt-1 font-semibold">{titleCase(vendorCurrentTier)}</div>
            <div className="text-sm text-gray-600">{titleCase(vendorStatus)}</div>
            {vendorEndsAt ? (
              <div className="text-xs text-gray-500 mt-1">
                {String(vendorStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                {formatDateTime(vendorEndsAt) || "—"}
              </div>
            ) : null}
          </div>

          <div className="rounded-lg border p-4 bg-white">
            <div className="text-sm text-gray-500">Nutrition</div>
            <div className="mt-1 font-semibold">{titleCase(nutritionCurrentTier)}</div>
            <div className="text-sm text-gray-600">{titleCase(nutritionStatus)}</div>
            {nutritionEndsAt ? (
              <div className="text-xs text-gray-500 mt-1">Ends: {formatDateTime(nutritionEndsAt) || "—"}</div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={refreshAllSubscriptionData}
          disabled={
            isMarketplaceBusy ||
            isWeddingBusy ||
            isVendorBusy ||
            isNutritionBusy ||
            subscriptionHistoryQuery.isLoading
          }
        >
          <RefreshCw size={16} className="mr-2" />
          Refresh
        </Button>
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 md:grid-cols-6 h-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="marketplace">Marketplace</TabsTrigger>
          <TabsTrigger value="wedding">Wedding Planner</TabsTrigger>
          <TabsTrigger value="vendors">Vendors</TabsTrigger>
          <TabsTrigger value="nutrition">Nutrition</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        {/* Overview */}
        <TabsContent value="overview" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-3 flex-wrap">
                <span>Subscriptions & Plans</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={refreshAllSubscriptionData}
                  disabled={
                    isMarketplaceBusy ||
                    isWeddingBusy ||
                    isVendorBusy ||
                    isNutritionBusy ||
                    subscriptionHistoryQuery.isLoading
                  }
                >
                  <RefreshCw size={16} className="mr-2" />
                  Refresh
                </Button>
              </CardTitle>
              <CardDescription>
                This dashboard shows your current plan, what’s included, and upgrade options for each module. Payments
                are not processed yet (testing mode). When you’re ready, Square can be wired into the same actions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-8">
              {/* Marketplace Overview */}
              <div className="rounded-xl border overflow-hidden bg-white">
                <div className="p-5 bg-gradient-to-r from-orange-50 to-orange-100">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-sm text-gray-600">Marketplace Seller</div>
                      <div className="text-xl font-semibold mt-1">{titleCase(marketplaceCurrentTier)}</div>
                      <div className="text-sm text-gray-700 mt-1">
                        Status: <span className="font-medium">{titleCase(marketplaceStatus)}</span>
                      </div>
                      {marketplaceEndsAt ? (
                        <div className="text-xs text-gray-600 mt-2 flex items-center gap-1">
                          <CalendarDays size={13} />
                          {String(marketplaceStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                          {formatDateTime(marketplaceEndsAt) || "—"}{" "}
                          <span className="text-gray-500">({relativeTimeFromNow(marketplaceEndsAt)})</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-base px-3 py-1 bg-white">
                        {(() => {
                          const tier = marketplaceTiersMap?.[marketplaceCurrentTier] as any;
                          const price = typeof tier?.price === "number" ? tier.price : 0;
                          return `${titleCase(marketplaceCurrentTier)} · ${price > 0 ? `$${price}/mo` : "Free"}`;
                        })()}
                      </Badge>

                      {marketplaceCurrentTier !== "free" ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ module: "marketplace", action: "cancel" })}
                          disabled={isMarketplaceBusy}
                        >
                          <XCircle size={16} className="mr-2" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-6">
                  <div>
                    <div className="font-medium mb-3">What’s included</div>
                    <ul className="space-y-2 text-sm">
                      {(marketplaceTiersMap?.[marketplaceCurrentTier]?.features || []).slice(0, 7).map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <CheckCircle2 size={18} className="mt-0.5 text-green-600 flex-shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Separator />

                  <div>
                    <div className="font-medium mb-3">Upgrade options</div>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      {marketplaceTierEntries
                        .filter(([tierKey]) => {
                          const idx = subscriptionTierOrder.indexOf(tierKey as any);
                          return idx > marketplaceTierIndex;
                        })
                        .map(([tierKey, tier]) => {
                          const price = typeof (tier as any)?.price === "number" ? (tier as any).price : 0;
                          const commission =
                            typeof (tier as any)?.commission === "number" ? (tier as any).commission : null;

                          return (
                            <div
                              key={tierKey}
                              className="rounded-lg border p-4 hover:border-orange-400 transition-colors bg-white"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="font-semibold">{(tier as any)?.name || titleCase(tierKey)}</div>
                                  <div className="text-sm text-gray-600">
                                    {price > 0 ? `$${price}/mo` : "Free"}
                                    {commission !== null ? ` · ${commission}% commission` : ""}
                                  </div>
                                </div>
                                <Badge variant="outline">Next</Badge>
                              </div>

                              <ul className="mt-3 space-y-2 text-sm text-gray-700">
                                {Array.isArray((tier as any)?.features)
                                  ? (tier as any).features.slice(0, 3).map((f: string) => (
                                      <li key={f} className="flex items-start gap-2">
                                        <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                        <span>{f}</span>
                                      </li>
                                    ))
                                  : null}
                              </ul>

                              <Button
                                className="mt-4 w-full bg-orange-500 hover:bg-orange-600"
                                size="sm"
                                onClick={() =>
                                  setConfirmAction({
                                    module: "marketplace",
                                    action: "change",
                                    targetTier: tierKey,
                                  })
                                }
                                disabled={isMarketplaceBusy}
                              >
                                Switch to {(tier as any)?.name || titleCase(tierKey)}{" "}
                                <ArrowUpRight size={16} className="ml-2" />
                              </Button>
                            </div>
                          );
                        })}
                    </div>
                    {marketplaceTierIndex >= subscriptionTierOrder.length - 1 ? (
                      <div className="text-sm text-gray-600">You’re already on the highest Marketplace plan.</div>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Wedding Overview */}
              <div className="rounded-xl border overflow-hidden bg-white">
                <div className="p-5 bg-gradient-to-r from-orange-50 to-orange-100">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-sm text-gray-600">Wedding Planner</div>
                      <div className="text-xl font-semibold mt-1">{titleCase(weddingCurrentTier)}</div>
                      <div className="text-sm text-gray-700 mt-1">
                        Status: <span className="font-medium">{titleCase(weddingStatus)}</span>
                      </div>
                      {weddingEndsAt ? (
                        <div className="text-xs text-gray-600 mt-2 flex items-center gap-1">
                          <CalendarDays size={13} />
                          {weddingTrialEndsAt ? "Trial ends" : "Verified access through"}: {" "}
                          {formatDateTime(weddingDisplayEndsAt) || "—"}{" "}
                          <span className="text-gray-500">({relativeTimeFromNow(weddingDisplayEndsAt)})</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-base px-3 py-1 bg-white">
                        {(() => {
                          const tier = weddingTiersMap?.[weddingCurrentTier] as any;
                          const price = typeof tier?.price === "number" ? tier.price : 0;
                          return `${titleCase(weddingCurrentTier)} · ${price > 0 ? `$${price}/mo` : "Free"}`;
                        })()}
                      </Badge>

                      {weddingCurrentTier !== "free" ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ module: "wedding", action: "cancel" })}
                          disabled={isWeddingBusy}
                        >
                          <XCircle size={16} className="mr-2" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-6">
                  <div>
                    <div className="font-medium mb-3">What’s included</div>
                    <ul className="space-y-2 text-sm">
                      {(weddingTiersMap?.[weddingCurrentTier]?.features || []).slice(0, 7).map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <CheckCircle2 size={18} className="mt-0.5 text-green-600 flex-shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Separator />

                  <div>
                    <div className="font-medium mb-3">Upgrade options</div>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      {weddingTierEntries
                        .filter(([tierKey]) => tierKey !== weddingCurrentTier && tierKey !== "free")
                        .map(([tierKey, tier]) => {
                          const price = typeof (tier as any)?.price === "number" ? (tier as any).price : 0;
                          const trialDays =
                            typeof (tier as any)?.trialDays === "number" ? (tier as any).trialDays : null;
                          const popular = !!(tier as any)?.popular;

                          return (
                            <div
                              key={tierKey}
                              className="rounded-lg border p-4 hover:border-orange-400 transition-colors bg-white"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="font-semibold">{(tier as any)?.name || titleCase(tierKey)}</div>
                                  <div className="text-sm text-gray-600">
                                    {price > 0 ? `$${price}/mo` : "Free"}
                                    {trialDays ? ` · ${trialDays}-day trial` : ""}
                                  </div>
                                </div>
                                {popular ? (
                                  <Badge className="bg-orange-500 hover:bg-orange-600">Most popular</Badge>
                                ) : (
                                  <Badge variant="outline">Upgrade</Badge>
                                )}
                              </div>

                              <ul className="mt-3 space-y-2 text-sm text-gray-700">
                                {Array.isArray((tier as any)?.features)
                                  ? (tier as any).features.slice(0, 3).map((f: string) => (
                                      <li key={f} className="flex items-start gap-2">
                                        <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                        <span>{f}</span>
                                      </li>
                                    ))
                                  : null}
                              </ul>

                              <div className="mt-4 space-y-2">
                                <Button
                                  className="w-full bg-orange-500 hover:bg-orange-600"
                                  size="sm"
                                  onClick={() =>
                                    setConfirmAction({ module: "wedding", action: "change", targetTier: tierKey })
                                  }
                                  disabled={isWeddingBusy}
                                >
                                  Switch to {titleCase(tierKey)} <ArrowUpRight size={16} className="ml-2" />
                                </Button>

                                {weddingCurrentTier === "free" && trialDays ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full"
                                    onClick={() =>
                                      setConfirmAction({
                                        module: "wedding",
                                        action: "trial",
                                        targetTier: tierKey,
                                        days: trialDays,
                                      })
                                    }
                                    disabled={subscriptionTrialMutation.isPending}
                                  >
                                    Start {trialDays}-day trial
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Vendors Overview */}
              <div className="rounded-xl border overflow-hidden bg-white">
                <div className="p-5 bg-gradient-to-r from-orange-50 to-orange-100">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-sm text-gray-600">Wedding Vendors</div>
                      <div className="text-xl font-semibold mt-1">{titleCase(vendorCurrentTier)}</div>
                      <div className="text-sm text-gray-700 mt-1">
                        Status: <span className="font-medium">{titleCase(vendorStatus)}</span>
                      </div>
                      {vendorEndsAt ? (
                        <div className="text-xs text-gray-600 mt-2 flex items-center gap-1">
                          <CalendarDays size={13} />
                          {String(vendorStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                          {formatDateTime(vendorEndsAt) || "—"}{" "}
                          <span className="text-gray-500">({relativeTimeFromNow(vendorEndsAt)})</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-base px-3 py-1 bg-white">
                        {(() => {
                          const tier = vendorTiersMap?.[vendorCurrentTier] as any;
                          const price = typeof tier?.price === "number" ? tier.price : 0;
                          return `${titleCase(vendorCurrentTier)} · ${price > 0 ? `$${price}/mo` : "Free"}`;
                        })()}
                      </Badge>

                      {vendorCurrentTier !== "free" ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ module: "vendors", action: "cancel" })}
                          disabled={isVendorBusy}
                        >
                          <XCircle size={16} className="mr-2" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-6">
                  <div>
                    <div className="font-medium mb-3">What’s included</div>
                    <ul className="space-y-2 text-sm">
                      {(vendorTiersMap?.[vendorCurrentTier]?.features || []).slice(0, 7).map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <CheckCircle2 size={18} className="mt-0.5 text-green-600 flex-shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Separator />

                  <div>
                    <div className="font-medium mb-3">Upgrade options</div>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      {vendorTierEntries
                        .filter(([tierKey]) => tierKey !== vendorCurrentTier && tierKey !== "free")
                        .map(([tierKey, tier]) => {
                          const price = typeof (tier as any)?.price === "number" ? (tier as any).price : 0;

                          return (
                            <div
                              key={tierKey}
                              className="rounded-lg border p-4 hover:border-orange-400 transition-colors bg-white"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="font-semibold">{(tier as any)?.name || titleCase(tierKey)}</div>
                                  <div className="text-sm text-gray-600">{price > 0 ? `$${price}/mo` : "Free"}</div>
                                </div>
                                <Badge variant="outline">Upgrade</Badge>
                              </div>

                              <ul className="mt-3 space-y-2 text-sm text-gray-700">
                                {Array.isArray((tier as any)?.features)
                                  ? (tier as any).features.slice(0, 3).map((f: string) => (
                                      <li key={f} className="flex items-start gap-2">
                                        <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                        <span>{f}</span>
                                      </li>
                                    ))
                                  : null}
                              </ul>

                              <Button
                                className="mt-4 w-full bg-orange-500 hover:bg-orange-600"
                                size="sm"
                                onClick={() =>
                                  setConfirmAction({
                                    module: "vendors",
                                    action: "change",
                                    targetTier: tierKey,
                                  })
                                }
                                disabled={isVendorBusy}
                              >
                                Switch to {titleCase(tierKey)} <ArrowUpRight size={16} className="ml-2" />
                              </Button>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Nutrition Overview */}
              <div className="rounded-xl border overflow-hidden bg-white">
                <div className="p-5 bg-gradient-to-r from-orange-50 to-orange-100">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-sm text-gray-600">Nutrition</div>
                      <div className="text-xl font-semibold mt-1">{titleCase(nutritionCurrentTier)}</div>
                      <div className="text-sm text-gray-700 mt-1">
                        Status: <span className="font-medium">{titleCase(nutritionStatus)}</span>
                      </div>
                      {nutritionEndsAt ? (
                        <div className="text-xs text-gray-600 mt-2 flex items-center gap-1">
                          <CalendarDays size={13} />
                          Ends: {formatDateTime(nutritionEndsAt) || "—"}{" "}
                          <span className="text-gray-500">({relativeTimeFromNow(nutritionEndsAt)})</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-base px-3 py-1 bg-white">
                        {(() => {
                          const tier = nutritionTiersMap?.[nutritionCurrentTier] as any;
                          const price = typeof tier?.price === "number" ? tier.price : 0;
                          return `${titleCase(nutritionCurrentTier)} · ${price > 0 ? `$${price}/mo` : "Free"}`;
                        })()}
                      </Badge>

                      {nutritionCurrentTier !== "free" ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmAction({ module: "nutrition", action: "cancel" })}
                          disabled={isNutritionBusy}
                        >
                          <XCircle size={16} className="mr-2" />
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-6">
                  <div>
                    <div className="font-medium mb-3">What’s included</div>
                    <ul className="space-y-2 text-sm">
                      {(nutritionTiersMap?.[nutritionCurrentTier]?.features || []).slice(0, 7).map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <CheckCircle2 size={18} className="mt-0.5 text-green-600 flex-shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Separator />

                  <div>
                    <div className="font-medium mb-3">Upgrade options</div>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      {nutritionTierEntries
                        .filter(([tierKey]) => tierKey !== nutritionCurrentTier && tierKey !== "free")
                        .map(([tierKey, tier]) => {
                          const price = typeof (tier as any)?.price === "number" ? (tier as any).price : 0;

                          return (
                            <div
                              key={tierKey}
                              className="rounded-lg border p-4 hover:border-orange-400 transition-colors bg-white"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="font-semibold">{(tier as any)?.name || titleCase(tierKey)}</div>
                                  <div className="text-sm text-gray-600">{price > 0 ? `$${price}/mo` : "Free"}</div>
                                </div>
                                <Badge variant="outline">Upgrade</Badge>
                              </div>

                              <ul className="mt-3 space-y-2 text-sm text-gray-700">
                                {Array.isArray((tier as any)?.features)
                                  ? (tier as any).features.slice(0, 3).map((f: string) => (
                                      <li key={f} className="flex items-start gap-2">
                                        <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                        <span>{f}</span>
                                      </li>
                                    ))
                                  : null}
                              </ul>

                              <div className="mt-4 space-y-2">
                                <Button
                                  className="w-full bg-orange-500 hover:bg-orange-600"
                                  size="sm"
                                  onClick={() =>
                                    setConfirmAction({ module: "nutrition", action: "change", targetTier: tierKey })
                                  }
                                  disabled={isNutritionBusy}
                                >
                                  Switch to {titleCase(tierKey)} <ArrowUpRight size={16} className="ml-2" />
                                </Button>

                                {nutritionCurrentTier === "free" ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="w-full"
                                    onClick={() =>
                                      setConfirmAction({
                                        module: "nutrition",
                                        action: "trial",
                                        targetTier: "premium",
                                        days: 30,
                                      })
                                    }
                                    disabled={subscriptionTrialMutation.isPending}
                                  >
                                    Start 30-day trial
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Marketplace */}
        <TabsContent value="marketplace" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Marketplace Seller Subscription</CardTitle>
              <CardDescription>Manage your seller plan, upgrade, downgrade, or cancel billing.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {mySubscriptionQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(mySubscriptionQuery.error as any)?.message || "Could not load your subscription right now."}
                </div>
              ) : null}

              <div className="rounded-lg border bg-white p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <CreditCard size={16} className="text-orange-500" />
                      <div className="font-semibold">Current Marketplace Plan</div>
                    </div>

                    <div className="mt-1 text-sm text-gray-700">
                      <span className="font-medium">{titleCase(marketplaceCurrentTier)}</span> · {titleCase(marketplaceStatus)}
                    </div>

                    {marketplaceEndsAt ? (
                      <div className="mt-1 text-xs text-gray-600 flex items-center gap-1">
                        <CalendarDays size={13} />
                        {String(marketplaceStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                        {formatDateTime(marketplaceEndsAt) || "—"}
                      </div>
                    ) : null}

                    <p className="mt-2 text-xs text-gray-600">
                      {marketplaceCurrentTier === "free"
                        ? "You are currently on the free marketplace tier."
                        : String(marketplaceStatus).toLowerCase() === "cancelled"
                        ? "Your paid plan is cancelled and will remain active until the end of the billing period."
                        : "Your paid marketplace seller subscription is active."}
                    </p>
                  </div>
                </div>
              </div>

              {marketplaceCurrentTier !== "free" ? (
                <Button
                  variant="destructive"
                  onClick={() => cancelSubscriptionMutation.mutate()}
                  disabled={isMarketplaceBusy}
                >
                  <XCircle size={16} className="mr-2" />
                  Cancel Marketplace Subscription
                </Button>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Change Marketplace Plan</CardTitle>
              <CardDescription>
                Upgrade or downgrade your seller subscription. Choosing Free will cancel paid billing and keep access
                until period end.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {subscriptionTiersQuery.isLoading ? (
                <div className="text-sm text-gray-600">Loading plans…</div>
              ) : subscriptionTiersQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(subscriptionTiersQuery.error as any)?.message || "Could not load plans."}
                </div>
              ) : marketplaceTierEntries.length === 0 ? (
                <div className="text-sm text-gray-600">No subscription plans available right now.</div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {marketplaceTierEntries.map(([tierKey, tier]) => {
                    const isCurrent = tierKey === marketplaceCurrentTier;
                    const price =
                      typeof tier?.price === "number"
                        ? tier.price > 0
                          ? `$${tier.price}/mo`
                          : "Free"
                        : tier?.price
                        ? `$${tier.price}/mo`
                        : "—";
                    const commission =
                      typeof tier?.commission === "number" ? `${tier.commission}% commission` : undefined;

                    return (
                      <Card
                        key={tierKey}
                        className={`border ${isCurrent ? "ring-2 ring-orange-500 border-orange-300" : ""}`}
                      >
                        <CardContent className="pt-6 space-y-4">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-semibold text-lg">{tier?.name || titleCase(tierKey)}</h4>
                              {isCurrent ? (
                                <Badge className="bg-orange-500 hover:bg-orange-600">Current</Badge>
                              ) : null}
                            </div>
                            <p className="text-sm text-gray-600 mt-1">{price}</p>
                            {commission ? <p className="text-xs text-gray-500 mt-1">{commission}</p> : null}
                          </div>

                          {Array.isArray(tier?.features) && tier.features.length > 0 ? (
                            <ul className="space-y-2 text-sm">
                              {tier.features.slice(0, 6).map((feature) => (
                                <li key={feature} className="flex items-start gap-2">
                                  <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                  <span>{feature}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-gray-500">No plan details available.</p>
                          )}

                          <Button
                            className={isCurrent || !marketplacePaidUpgradesAvailable ? "" : "bg-orange-500 hover:bg-orange-600"}
                            variant={isCurrent || !marketplacePaidUpgradesAvailable ? "outline" : "default"}
                            disabled={
                              isMarketplaceBusy ||
                              isCurrent ||
                              (tierKey !== "free" && !marketplacePaidUpgradesAvailable)
                            }
                            onClick={() => onSelectMarketplaceTier(tierKey)}
                          >
                            {renderMarketplaceActionLabel(tierKey)}
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Wedding Planner */}
        <TabsContent value="wedding" className="space-y-6">

          <Card>
            <CardHeader>
              <CardTitle>Wedding Planner Subscription</CardTitle>
              <CardDescription>Upgrade, downgrade, or cancel your wedding planner plan.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {myWeddingSubscriptionQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(myWeddingSubscriptionQuery.error as any)?.message || "Could not load your wedding subscription."}
                </div>
              ) : null}

              <div className="rounded-lg border bg-white p-4">
                <div className="flex items-center gap-2">
                  <CreditCard size={16} className="text-orange-500" />
                  <div className="font-semibold">Current Wedding Plan</div>
                </div>
                <div className="mt-1 text-sm text-gray-700">
                  <span className="font-medium">{titleCase(weddingCurrentTier)}</span> · {titleCase(weddingStatus)}
                </div>
                {weddingEndsAt ? (
                  <div className="mt-1 text-xs text-gray-600 flex items-center gap-1">
                    <CalendarDays size={13} />
                    {weddingTrialEndsAt ? "Trial ends" : "Verified access through"}: {" "}
                    {formatDateTime(weddingDisplayEndsAt) || "—"}
                  </div>
                ) : null}

                {weddingCurrentTier !== "free" && canUseLegacyWeddingTrialCancel ? (
                  <div className="mt-3">
                    <Button
                      variant="destructive"
                      onClick={() => cancelWeddingSubscriptionMutation.mutate()}
                      disabled={isWeddingBusy}
                    >
                      <XCircle size={16} className="mr-2" />
                      Cancel Wedding Subscription
                    </Button>
                  </div>
                ) : null}
              </div>

              <div className="rounded-lg border bg-white p-4 space-y-2" aria-label="Wedding Square billing status">
                <div className="font-semibold text-sm">Recurring Billing Status</div>
                {weddingBillingStatusQuery.isLoading ? (
                  <p className="text-sm text-gray-600">Checking your saved billing record…</p>
                ) : weddingBillingStatusQuery.error ? (
                  <p className="text-sm text-red-700" role="alert">
                    Billing verification is temporarily unavailable. We cannot confirm a payment or cancellation.
                  </p>
                ) : weddingBillingStatusQuery.data?.enrollmentStatus === "unavailable" ? (
                  <p className="text-sm text-gray-600">
                    Square recurring billing is not enabled. Your existing cardless trial remains separate.
                  </p>
                ) : weddingBillingStatusQuery.data?.enrollmentStatus === "not_enrolled" ? (
                  <p className="text-sm text-gray-600">
                    No recurring Square subscription is enrolled. Your cardless trial will not automatically charge you.
                  </p>
                ) : weddingBillingStatusQuery.data ? (
                  <>
                    <p className="text-sm">
                      <span className="font-medium">{weddingBillingStatusQuery.data.tier
                        ? titleCase(weddingBillingStatusQuery.data.tier)
                        : "Enrollment verification pending"}</span>
                      {" · "}
                      {titleCase(weddingBillingStatusQuery.data.enrollmentStatus.replaceAll("_", " "))}
                      {typeof weddingBillingStatusQuery.data.monthlyAmountCents === "number"
                        ? " · $" + (weddingBillingStatusQuery.data.monthlyAmountCents / 100).toFixed(2) + "/month"
                        : ""}
                    </p>
                    <p className="text-xs text-gray-500">
                      Sandbox billing record. This is not confirmation of a live charge.
                    </p>
                    {weddingBillingStatusQuery.data.requestedFirstChargeDate ? (
                      <p className="text-xs text-gray-600">
                        Requested first billing date: {weddingBillingStatusQuery.data.requestedFirstChargeDate}
                        {" "}(not a confirmed charge).
                      </p>
                    ) : null}
                    {weddingBillingStatusQuery.data.verifiedPaidAccessThrough ? (
                      <p className="text-xs text-gray-600">
                        Independently verified paid access through: {" "}
                        {formatDateTime(weddingBillingStatusQuery.data.verifiedPaidAccessThrough)}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-600">
                        No independently verified paid coverage is currently available.
                      </p>
                    )}
                    {weddingBillingStatusQuery.data.billingMode === "sandbox" &&
                      ["active","pending"].includes(weddingBillingStatusQuery.data.enrollmentStatus) &&
                      !weddingBillingStatusQuery.data.cancellationRequestedAt ? (
                      <WeddingSquarePaymentMethod onRefresh={() => {void weddingBillingStatusQuery.refetch();}} />
                    ) : null}
                    {weddingBillingStatusQuery.data.billingMode === "sandbox" &&
                      weddingBillingStatusQuery.data.enrollmentStatus === "active" &&
                      !weddingBillingStatusQuery.data.cancellationRequestedAt ? (
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={cancelWeddingSquareMutation.isPending || weddingBillingStatusQuery.isFetching}
                        onClick={() => {
                          if (window.confirm("Request cancellation of your Square sandbox Wedding subscription? Square must confirm before future billing is considered stopped.")) {
                            cancelWeddingSquareMutation.mutate();
                          }
                        }}
                      >
                        {cancelWeddingSquareMutation.isPending ? "Contacting Square…" : "Cancel Square Recurring Billing"}
                      </Button>
                    ) : null}
                    {["pending", "paused"].includes(weddingBillingStatusQuery.data.enrollmentStatus) ? (
                      <p className="text-xs text-amber-700" role="status">
                        Square cancellation is not available in this subscription state. Contact support to resolve billing; do not assume future charges have stopped.
                      </p>
                    ) : null}
                    {weddingBillingStatusQuery.data.cancellationRequestedAt ? (
                      <p className="text-xs text-gray-600">
                        Cancellation request saved: {" "}
                        {formatDateTime(weddingBillingStatusQuery.data.cancellationRequestedAt)}
                        {weddingBillingStatusQuery.data.providerCancellationRecordedAt
                          ? " · Provider cancellation recorded"
                          : " · Awaiting provider reconciliation"}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>

              {weddingTiersQuery.isLoading ? (
                <div className="text-sm text-gray-600">Loading plans…</div>
              ) : weddingTiersQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(weddingTiersQuery.error as any)?.message || "Could not load wedding plans."}
                </div>
              ) : weddingTierEntries.length === 0 ? (
                <div className="text-sm text-gray-600">No wedding plans available right now.</div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {weddingTierEntries.map(([tierKey, tier]) => {
                    const isCurrent = tierKey === weddingCurrentTier;
                    const price =
                      typeof tier?.price === "number"
                        ? tier.price > 0
                          ? `$${tier.price}/mo`
                          : "Free"
                        : tier?.price
                        ? `$${tier.price}/mo`
                        : "—";

                    return (
                      <Card
                        key={tierKey}
                        className={`border ${isCurrent ? "ring-2 ring-orange-500 border-orange-300" : ""}`}
                      >
                        <CardContent className="pt-6 space-y-4">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-semibold text-lg">{tier?.name || titleCase(tierKey)}</h4>
                              {isCurrent ? (
                                <Badge className="bg-orange-500 hover:bg-orange-600">Current</Badge>
                              ) : null}
                            </div>
                            <p className="text-sm text-gray-600 mt-1">{price}</p>
                            {typeof (tier as any)?.trialDays === "number" && tierKey !== "free" ? (
                              <p className="text-xs text-gray-500 mt-1">{(tier as any).trialDays} day trial</p>
                            ) : null}
                          </div>

                          {Array.isArray(tier?.features) && tier.features.length > 0 ? (
                            <ul className="space-y-2 text-sm">
                              {tier.features.slice(0, 6).map((feature) => (
                                <li key={feature} className="flex items-start gap-2">
                                  <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                  <span>{feature}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-gray-500">No plan details available.</p>
                          )}

                          <Button
                            className={isCurrent ? "" : "bg-orange-500 hover:bg-orange-600"}
                            variant={isCurrent ? "outline" : "default"}
                            disabled={isWeddingBusy || (isCurrent && !canReviewCurrentWeddingTrial(tierKey)) ||
                              (tierKey === "free" && !canUseLegacyWeddingTrialCancel)}
                            onClick={() => onSelectWeddingTier(tierKey as any)}
                          >
                            {renderWeddingActionLabel(tierKey as any)}
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Vendors */}
        <TabsContent value="vendors" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Wedding Vendors Subscription</CardTitle>
              <CardDescription>Vendor listing plans (separate from Marketplace + Wedding Planner).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {myVendorSubscriptionQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(myVendorSubscriptionQuery.error as any)?.message || "Could not load your vendor subscription."}
                </div>
              ) : null}

              <div className="rounded-lg border bg-white p-4">
                <div className="flex items-center gap-2">
                  <CreditCard size={16} className="text-orange-500" />
                  <div className="font-semibold">Current Vendor Plan</div>
                </div>
                <div className="mt-1 text-sm text-gray-700">
                  <span className="font-medium">{titleCase(vendorCurrentTier)}</span> · {titleCase(vendorStatus)}
                </div>
                {vendorEndsAt ? (
                  <div className="mt-1 text-xs text-gray-600 flex items-center gap-1">
                    <CalendarDays size={13} />
                    {String(vendorStatus).toLowerCase() === "cancelled" ? "Ends" : "Renews"}: {" "}
                    {formatDateTime(vendorEndsAt) || "—"}
                  </div>
                ) : null}

                {vendorCurrentTier !== "free" ? (
                  <div className="mt-3">
                    <Button
                      variant="destructive"
                      onClick={() => cancelVendorSubscriptionMutation.mutate()}
                      disabled={isVendorBusy}
                    >
                      <XCircle size={16} className="mr-2" />
                      Cancel Vendor Subscription
                    </Button>
                  </div>
                ) : null}
              </div>

              {vendorTiersQuery.isLoading ? (
                <div className="text-sm text-gray-600">Loading plans…</div>
              ) : vendorTiersQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(vendorTiersQuery.error as any)?.message || "Could not load vendor plans."}
                </div>
              ) : vendorTierEntries.length === 0 ? (
                <div className="text-sm text-gray-600">No vendor plans available right now.</div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {vendorTierEntries.map(([tierKey, tier]) => {
                    const isCurrent = tierKey === vendorCurrentTier;
                    const price =
                      typeof tier?.price === "number"
                        ? tier.price > 0
                          ? `$${tier.price}/mo`
                          : "Free"
                        : tier?.price
                        ? `$${tier.price}/mo`
                        : "—";

                    return (
                      <Card
                        key={tierKey}
                        className={`border ${isCurrent ? "ring-2 ring-orange-500 border-orange-300" : ""}`}
                      >
                        <CardContent className="pt-6 space-y-4">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-semibold text-lg">{tier?.name || titleCase(tierKey)}</h4>
                              {isCurrent ? (
                                <Badge className="bg-orange-500 hover:bg-orange-600">Current</Badge>
                              ) : null}
                            </div>
                            <p className="text-sm text-gray-600 mt-1">{price}</p>
                          </div>

                          {Array.isArray(tier?.features) && tier.features.length > 0 ? (
                            <ul className="space-y-2 text-sm">
                              {tier.features.slice(0, 6).map((feature) => (
                                <li key={feature} className="flex items-start gap-2">
                                  <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                  <span>{feature}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-gray-500">No plan details available.</p>
                          )}

                          <Button
                            className={isCurrent || !vendorPaidUpgradesAvailable ? "" : "bg-orange-500 hover:bg-orange-600"}
                            variant={isCurrent || !vendorPaidUpgradesAvailable ? "outline" : "default"}
                            disabled={
                              isVendorBusy ||
                              isCurrent ||
                              (tierKey !== "free" && !vendorPaidUpgradesAvailable)
                            }
                            onClick={() => onSelectVendorTier(tierKey as any)}
                          >
                            {renderVendorActionLabel(tierKey as any)}
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Nutrition */}
        <TabsContent value="nutrition" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Nutrition Premium Subscription</CardTitle>
              <CardDescription>Manage nutrition subscription separately from other plans.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {myNutritionSubscriptionQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(myNutritionSubscriptionQuery.error as any)?.message || "Could not load nutrition subscription."}
                </div>
              ) : null}

              <div className="rounded-lg border bg-white p-4">
                <div className="flex items-center gap-2">
                  <CreditCard size={16} className="text-orange-500" />
                  <div className="font-semibold">Current Nutrition Plan</div>
                </div>

                <div className="mt-1 text-sm text-gray-700">
                  <span className="font-medium">{titleCase(nutritionCurrentTier)}</span> · {titleCase(nutritionStatus)}
                </div>

                {nutritionEndsAt ? (
                  <div className="mt-1 text-xs text-gray-600 flex items-center gap-1">
                    <CalendarDays size={13} />
                    Ends: {formatDateTime(nutritionEndsAt) || "—"}
                  </div>
                ) : null}

                {nutritionCurrentTier !== "free" ? (
                  <div className="mt-3">
                    <Button
                      variant="destructive"
                      onClick={() => cancelNutritionSubscriptionMutation.mutate()}
                      disabled={isNutritionBusy}
                    >
                      <XCircle size={16} className="mr-2" />
                      Cancel Nutrition Subscription
                    </Button>
                  </div>
                ) : null}
              </div>

              {nutritionTiersQuery.isLoading ? (
                <div className="text-sm text-gray-600">Loading plans…</div>
              ) : nutritionTiersQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(nutritionTiersQuery.error as any)?.message || "Could not load nutrition plans."}
                </div>
              ) : nutritionTierEntries.length === 0 ? (
                <div className="text-sm text-gray-600">No nutrition plans available right now.</div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {nutritionTierEntries.map(([tierKey, tier]) => {
                    const isCurrent = tierKey === nutritionCurrentTier;
                    const price =
                      typeof tier?.price === "number"
                        ? tier.price > 0
                          ? `$${tier.price}/mo`
                          : "Free"
                        : "—";

                    return (
                      <Card
                        key={tierKey}
                        className={`border ${isCurrent ? "ring-2 ring-orange-500 border-orange-300" : ""}`}
                      >
                        <CardContent className="pt-6 space-y-4">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-semibold text-lg">{tier?.name || titleCase(tierKey)}</h4>
                              {isCurrent ? (
                                <Badge className="bg-orange-500 hover:bg-orange-600">Current</Badge>
                              ) : null}
                            </div>
                            <p className="text-sm text-gray-600 mt-1">{price}</p>
                          </div>

                          {Array.isArray(tier?.features) && tier.features.length > 0 ? (
                            <ul className="space-y-2 text-sm">
                              {tier.features.slice(0, 6).map((feature) => (
                                <li key={feature} className="flex items-start gap-2">
                                  <Check size={14} className="mt-0.5 text-green-600 flex-shrink-0" />
                                  <span>{feature}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-gray-500">No plan details available.</p>
                          )}

                          <Button
                            className={isCurrent ? "" : "bg-orange-500 hover:bg-orange-600"}
                            variant={isCurrent ? "outline" : "default"}
                            disabled={
                              isNutritionBusy ||
                              isCurrent ||
                              // The cardless trial is a working path, so an eligible member keeps
                              // a live button even while paid upgrades are unavailable.
                              (tierKey !== "free" && !nutritionTrialEligible && !nutritionPaidUpgradesAvailable)
                            }
                            onClick={() => onSelectNutritionTier(tierKey as any)}
                          >
                            {renderNutritionActionLabel(tierKey as any)}
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* History */}
        <TabsContent value="history" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Subscription History</CardTitle>
              <CardDescription>
                Recent subscription events across Marketplace, Wedding Planner, Vendors, and Nutrition.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {subscriptionHistoryQuery.isLoading ? (
                <div className="text-sm text-gray-600">Loading subscription history…</div>
              ) : subscriptionHistoryQuery.error ? (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-700">
                  {(subscriptionHistoryQuery.error as any)?.message || "Could not load subscription history."}
                </div>
              ) : historyRows.length === 0 ? (
                <div className="rounded-lg border bg-white p-4 text-sm text-gray-600">No subscription history yet.</div>
              ) : (
                <div className="space-y-3">
                  {historyRows.map((row) => {
                    const status = String(row.status || "").toLowerCase();
                    const badgeClass =
                      status === "cancelled"
                        ? "border-red-200 text-red-700 bg-red-50"
                        : status === "active" || status === "upgraded" || status === "renewed"
                        ? "border-green-200 text-green-700 bg-green-50"
                        : "border-gray-200 text-gray-700 bg-gray-50";

                    const subscriptionType =
                      (row as any).subscriptionType ||
                      (String(row.tier || "").startsWith("nutrition_") ? "nutrition" : "marketplace");

                    return (
                      <div key={row.id} className="rounded-lg border bg-white p-4">
                        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="font-semibold">{titleCase(row.tier)}</div>
                              <Badge variant="outline" className={badgeClass}>
                                {titleCase(row.status)}
                              </Badge>
                              <Badge variant="outline">
                                {subscriptionType === "wedding"
                                  ? "Wedding"
                                  : subscriptionType === "vendor"
                                  ? "Vendors"
                                  : subscriptionType === "nutrition"
                                  ? "Nutrition"
                                  : "Marketplace"}
                              </Badge>
                            </div>

                            <div className="text-sm text-gray-700">
                              Amount: <span className="font-medium">{formatMoney(row.amount)}</span>
                            </div>

                            <div className="text-xs text-gray-600 space-y-0.5">
                              <div>
                                Start: <span>{formatDateTime(row.startDate) || "—"}</span>
                              </div>
                              <div>
                                End: <span>{formatDateTime(row.endDate) || "—"}</span>
                              </div>
                              <div>
                                Logged: <span>{formatDateTime(row.createdAt) || "—"}</span>
                              </div>
                              {row.paymentMethod ? (
                                <div>
                                  Payment method: <span>{row.paymentMethod}</span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Confirm dialog for overview actions */}
      <Dialog open={!!confirmAction} onOpenChange={(open) => (!open ? setConfirmAction(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {confirmAction?.action === "cancel" ? (
                <>
                  <XCircle className="h-5 w-5 text-red-600" />
                  Cancel subscription?
                </>
              ) : confirmAction?.action === "trial" ? (
                <>
                  <AlertCircle className="h-5 w-5 text-orange-600" />
                  Start free trial?
                </>
              ) : (
                <>
                  <ArrowUpRight className="h-5 w-5 text-orange-600" />
                  Change plan?
                </>
              )}
            </DialogTitle>
            <DialogDescription className="space-y-2">
              {confirmAction?.action === "cancel" ? (
                <span>
                  You’ll keep access until the end of the current period (if applicable). This updates your account
                  status immediately; payments are not processed yet (testing mode).
                </span>
              ) : confirmAction?.action === "trial" ? (
                <span>
                  This will activate a free trial for <span className="font-medium">{confirmAction?.days ?? 0}</span>
                  days (if supported by your backend). If the trial endpoint hasn’t been added yet, you’ll see an error
                  and nothing will change.
                </span>
              ) : (
                <span>
                  You’re about to switch to <span className="font-medium">{titleCase(confirmAction?.targetTier || "")}</span>.
                  Changes take effect immediately in testing mode.
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)}>
              Go back
            </Button>
            <Button
              variant={confirmAction?.action === "cancel" ? "destructive" : "default"}
              onClick={handleConfirmedAction}
              disabled={
                subscriptionTrialMutation.isPending ||
                isMarketplaceBusy ||
                isWeddingBusy ||
                isVendorBusy ||
                isNutritionBusy
              }
              className={confirmAction?.action === "cancel" ? "" : "bg-orange-500 hover:bg-orange-600"}
            >
              {subscriptionTrialMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function SettingsPage() {
  const { user, updateUser, refreshUser, sessionStatus } = useUser();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [profile, setProfile] = useState({
    username: user?.username || "",
    displayName: user?.displayName || "",
    bio: user?.bio || "",
    avatar: user?.avatar || "",
    phone: user?.phone || "",
  });

  const [isSaving, setIsSaving] = useState(false);
  // Only an explicit privacy edit may write isPrivate. The profile form must never
  // echo an old session value and accidentally make a private account public.
  const [privacyDraft, setPrivacyDraft] = useState<{ userId: string; original: boolean; desired: boolean } | null>(null);
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyRefreshBlockedFor, setPrivacyRefreshBlockedFor] = useState<string | null>(null);
  const knownPrivacy = sessionStatus === "authenticated" && typeof user?.isPrivate === "boolean" &&
    privacyRefreshBlockedFor !== user.id ? user.isPrivate : null;
  const activePrivacyDraft = privacyDraft && privacyDraft.userId === user?.id &&
    privacyDraft.original === knownPrivacy ? privacyDraft : null;
  const avatarSelectToken = useRef(0);
  const [avatarPreview, setAvatarPreview] = useState(user?.avatar || "");
  const [isAvatarUploading, setIsAvatarUploading] = useState(false);

  const [accountType, setAccountType] = useState<"personal" | "business">(user?.isChef ? "business" : "personal");

  const [businessInfo, setBusinessInfo] = useState({
    businessName: "",
    businessCategory: "",
  });

  const [password, setPassword] = useState({
    current: "",
    new: "",
    confirm: "",
  });

  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });

  const [notifications, setNotifications] = useState({
    emailLikes: true,
    emailComments: true,
    emailFollows: true,
    emailMessages: true,
    emailNewsletter: false,
    pushEnabled: true,
  });

  const [interests, setInterests] = useState<string[]>([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const [deactivating, setDeactivating] = useState(false);

  const getPasswordStrength = (value: string): { strength: number; label: string; color: string } => {
    let strength = 0;
    if (value.length >= 8) strength++;
    if (value.length >= 12) strength++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) strength++;
    if (/\d/.test(value)) strength++;
    if (/[^a-zA-Z0-9]/.test(value)) strength++;

    if (strength <= 1) return { strength: 20, label: "Weak", color: "bg-red-500" };
    if (strength <= 3) return { strength: 50, label: "Fair", color: "bg-yellow-500" };
    if (strength <= 4) return { strength: 75, label: "Good", color: "bg-blue-500" };
    return { strength: 100, label: "Strong", color: "bg-green-500" };
  };

  function FollowRequestsPanel() {
    const { data, isLoading, error } = useQuery({
      queryKey: ["/api/follows/requests/incoming"],
      enabled: !!user,
      queryFn: async () => {
        const res = await fetch("/api/follows/requests/incoming?limit=50", {
          credentials: "include",
        });
        if (!res.ok) throw new Error("Failed to load follow requests");
        return res.json() as Promise<{
          requests: { id: string; createdAt: string; requester: any }[];
        }>;
      },
      retry: false,
    });

    const accept = useMutation({
      mutationFn: async (requestId: string) => {
        const res = await fetch(`/api/follows/requests/${requestId}/accept`, {
          method: "POST",
          credentials: "include",
        });
        if (!res.ok) throw new Error("Failed to accept request");
        return res.json();
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/follows/requests/incoming"] });
        toast({ title: "Accepted", description: "They can now follow you." });
      },
      onError: () =>
        toast({
          title: "Error",
          description: "Could not accept request",
          variant: "destructive",
        }),
    });

    const decline = useMutation({
      mutationFn: async (requestId: string) => {
        const res = await fetch(`/api/follows/requests/${requestId}/decline`, {
          method: "POST",
          credentials: "include",
        });
        if (!res.ok) throw new Error("Failed to decline request");
        return res.json();
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/follows/requests/incoming"] });
        toast({ title: "Declined", description: "Request declined." });
      },
      onError: () =>
        toast({
          title: "Error",
          description: "Could not decline request",
          variant: "destructive",
        }),
    });

    const requests = data?.requests || [];

    return (
      <div>
        <h4 className="font-semibold mb-2">Follow Requests</h4>
        <div className="border rounded-lg p-4 bg-white">
          {isLoading ? (
            <div className="text-sm text-gray-600">Loading…</div>
          ) : error ? (
            <div className="text-sm text-red-600">Could not load requests.</div>
          ) : requests.length === 0 ? (
            <div className="text-sm text-gray-600">No pending requests.</div>
          ) : (
            <div className="space-y-3">
              {requests.map((r) => (
                <div key={r.id} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <PolicyImg
                      field="avatar"
                      src={r.requester?.avatar}
                      fallbackSrc="/images/placeholder-avatar.svg"
                      alt=""
                      className="w-9 h-9 rounded-full object-cover border"
                    />
                    <div>
                      <div className="font-medium">
                        {r.requester?.displayName || r.requester?.username || "User"}
                      </div>
                      <div className="text-sm text-gray-600">@{r.requester?.username}</div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => accept.mutate(r.id)} disabled={accept.isPending}>
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => decline.mutate(r.id)}
                      disabled={decline.isPending}
                    >
                      Decline
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  function SharedSocialControls({
    includeRecipeImports = false,
  }: {
    includeRecipeImports?: boolean;
  }) {
    return (
      <>
        <AccountPrivacySection
          isPrivate={activePrivacyDraft?.desired ?? knownPrivacy}
          onToggle={() => {
            if (!user?.id || knownPrivacy === null || privacySaving) return;
            const desired = !(activePrivacyDraft?.desired ?? knownPrivacy);
            setPrivacyDraft(desired === knownPrivacy ? null : { userId: user.id, original: knownPrivacy, desired });
          }}
          onSave={handleSavePrivacy}
          isSaving={privacySaving}
          canSave={!!activePrivacyDraft}
          disabled={knownPrivacy === null || privacySaving}
        />
        <FollowRequestsPanel />
        {includeRecipeImports ? <RecipeImportsSection /> : null}
      </>
    );
  }




  const passwordStrength = getPasswordStrength(password.new);

  const toggleInterest = (category: string) => {
    setInterests((prev) => (prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category]));
  };

  const handleSavePrivacy = async () => {
    if (!user?.id || knownPrivacy === null || !activePrivacyDraft || privacySaving) return;
    const { userId, desired } = activePrivacyDraft;
    setPrivacySaving(true);
    try {
      const response = await fetch(`/api/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isPrivate: desired }),
      });
      const data = await response.json();
      if (!response.ok || data?.user?.id !== userId || data.user.isPrivate !== desired) {
        throw new Error("The server did not confirm your privacy change.");
      }
      // Re-read the authoritative user. The generic context updater sends a second PUT.
      try {
        await refreshUser(refreshed => refreshed.id === userId && refreshed.isPrivate === desired);
        toast({ title: "Privacy saved", description: "Your account privacy was updated." });
      } catch {
        setPrivacyRefreshBlockedFor(userId);
        toast({ title: "Privacy saved; refresh required", description: "Reload before making another privacy change." });
      }
      setPrivacyDraft(null);
    } catch (error: any) {
      setPrivacyRefreshBlockedFor(userId);
      setPrivacyDraft(null);
      toast({ title: "Privacy change not confirmed", description: "Reload to check your account privacy before retrying.", variant: "destructive" });
    } finally {
      setPrivacySaving(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!user?.id) {
      toast({
        title: "Error",
        description: "You must be logged in to update your profile",
        variant: "destructive",
      });
      return;
    }

    if (isAvatarUploading) {
      toast({
        title: "Avatar upload in progress",
        description: "Please wait for your profile picture to finish uploading before saving.",
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/users/${user.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          username: profile.username,
          displayName: profile.displayName,
          bio: profile.bio,
          avatar: profile.avatar,
          // Sent only when changed, so saving other fields never touches the phone. Blank removes it.
          ...(profile.phone.trim() !== (user.phone || "") ? { phone: profile.phone.trim() } : {}),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        const errorMsg = (data as any)?.error || (data as any)?.message || "Failed to update profile";
        throw new Error(errorMsg);
      }

      updateUser({
        username: data.user.username,
        displayName: data.user.displayName,
        bio: data.user.bio,
        avatar: data.user.avatar,
        phone: data.user.phone ?? null,
      } as any);
      setProfile((current) => ({ ...current, phone: data.user.phone || "" }));

      toast({
        title: "✓ Profile updated",
        description: "Your profile has been saved successfully",
      });
    } catch (error: any) {
      console.error("Profile update error:", error);
      toast({
        title: "Failed to update profile",
        description: error.message || "An error occurred",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (!password.current || !password.new || !password.confirm) {
      toast({
        title: "Missing fields",
        description: "Please fill in all password fields",
        variant: "destructive",
      });
      return;
    }

    if (password.new !== password.confirm) {
      toast({
        title: "Passwords don't match",
        description: "New password and confirmation password must match",
        variant: "destructive",
      });
      return;
    }

    if (password.new.length < 6) {
      toast({
        title: "Password too short",
        description: "Password must be at least 6 characters long",
        variant: "destructive",
      });
      return;
    }

    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          currentPassword: password.current,
          newPassword: password.new,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error((data as any)?.error || "Failed to change password");
      }

      setPassword({ current: "", new: "", confirm: "" });

      toast({
        title: "✓ Password changed",
        description: "Your password has been updated, and any other device signed in to your account has been signed out.",
      });
    } catch (error: any) {
      console.error("Password change error:", error);
      toast({
        title: "Failed to change password",
        description: error.message || "An error occurred",
        variant: "destructive",
      });
    }
  };

  const handleDeleteAccount = async () => {
    if (!user?.id) {
      toast({
        title: "Error",
        description: "You must be logged in to delete your account",
        variant: "destructive",
      });
      return;
    }

    try {
      const response = await fetch(`/api/users/${user.id}`, {
        method: "DELETE",
        credentials: "include",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error((data as any)?.message || "Failed to delete account");
      }

      toast({
        title: "✓ Account deleted",
        description: "Your account has been permanently deleted",
      });

      setTimeout(() => {
        window.location.href = "/";
      }, 2000);
    } catch (error: any) {
      console.error("Account deletion error:", error);
      toast({
        title: "Your account wasn't deleted",
        description: error.message || "An error occurred",
        variant: "destructive",
      });
    }
  };

  const handleDeactivateAccount = async () => {
    if (!user?.id) return;
    setDeactivating(true);
    try {
      const response = await fetch(`/api/users/${user.id}/deactivate`, { method: "POST", credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((data as any)?.message || "We couldn't deactivate your account right now.");
      toast({ title: "Account deactivated", description: "Sign in any time to reactivate it. Everything will be there." });
      setTimeout(() => { window.location.href = "/"; }, 1500);
    } catch (error: any) {
      toast({ title: "Your account wasn't deactivated", description: error.message, variant: "destructive" });
    } finally {
      setDeactivating(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-4xl mx-auto px-4">
        <div className="mb-8">
          <h1 className="text-3xl font-bold">Settings</h1>
          <p className="text-gray-600 mt-1">Manage your account settings and preferences</p>
        </div>

        <Tabs defaultValue="profile" className="space-y-6">
          <TabsList className="grid w-full grid-cols-2 md:grid-cols-7 h-auto">
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="account">Account</TabsTrigger>
            <TabsTrigger value="subscription">Subscription</TabsTrigger>
            <TabsTrigger value="password">Password</TabsTrigger>
            <TabsTrigger value="privacy">Privacy</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
            <TabsTrigger value="interests">Interests</TabsTrigger>
          </TabsList>

          {/* Profile Tab */}
          <TabsContent value="profile">
            <Card>
              <CardHeader>
                <CardTitle>Profile Settings</CardTitle>
                <CardDescription>Update your profile information and avatar</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls includeRecipeImports />

                {/* Avatar */}
                <div>
                  <Label>Profile Picture</Label>
                  <div className="flex items-center gap-4 mt-2">
                    <div className="w-20 h-20 rounded-full bg-gray-200 flex items-center justify-center overflow-hidden">
                      {avatarPreview || profile.avatar ? (
                        // A data: preview is the member's own picked file, read locally: no request leaves. Anything else is a stored
                        // address and goes through the image-source policy (an older outside avatar shows the placeholder).
                        avatarPreview?.startsWith("data:")
                          ? <img src={avatarPreview} alt="Avatar" className="w-full h-full object-cover" />
                          : <PolicyImg field="avatar" src={avatarPreview || profile.avatar} fallbackSrc="/images/placeholder-avatar.svg" alt="Avatar" className="w-full h-full object-cover" />
                      ) : (
                        <User size={32} className="text-gray-400" />
                      )}
                    </div>
                    <div className="space-x-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => document.getElementById("avatar-upload")?.click()}
                        disabled={isAvatarUploading}
                      >
                        <Upload size={16} className="mr-2" />
                        {isAvatarUploading ? "Uploading..." : "Upload Photo"}
                      </Button>
                      <input
                        id="avatar-upload"
                        type="file"
                        accept={IMAGE_UPLOAD_ACCEPT}
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const token = ++avatarSelectToken.current;
                          const prevAvatar = profile.avatar;
                          setIsAvatarUploading(true);
                          const reader = new FileReader();
                          reader.onloadend = () => {
                            if (avatarSelectToken.current !== token) return;
                            setAvatarPreview(reader.result as string);
                          };
                          reader.readAsDataURL(file);
                          try {
                            const fd = new FormData();
                            fd.append("file", file);
                            const res = await fetch("/api/upload/image", {
                              method: "POST",
                              credentials: "include",
                              body: fd,
                            });
                            if (!res.ok) throw new Error("Upload failed");
                            const data = await res.json();
                            if (avatarSelectToken.current !== token) return;
                            setAvatarPreview(data.url);
                            setProfile((p) => ({ ...p, avatar: data.url }));
                          } catch {
                            if (avatarSelectToken.current !== token) return;
                            setAvatarPreview(prevAvatar);
                            setProfile((p) => ({ ...p, avatar: prevAvatar }));
                          } finally {
                            if (avatarSelectToken.current === token) setIsAvatarUploading(false);
                            e.target.value = "";
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Username */}
                <div>
                  <Label htmlFor="username">Username</Label>
                  <Input
                    id="username"
                    value={profile.username}
                    onChange={(e) => setProfile({ ...profile, username: e.target.value })}
                  />
                </div>

                {/* Display Name */}
                <div>
                  <Label htmlFor="displayName">Display Name</Label>
                  <Input
                    id="displayName"
                    maxLength={100}
                    value={profile.displayName}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                  />
                </div>

                {/* Phone (optional): lets the owner sign in with it; never shown on the profile */}
                <div>
                  <Label htmlFor="phone">Phone (optional)</Label>
                  <Input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={profile.phone}
                    onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    placeholder="(860) 555-1234"
                  />
                  <p className="text-xs text-gray-500 mt-1">Private. Lets you sign in with your phone number instead of your email or username. Leave blank to remove.</p>
                </div>

                {/* Bio */}
                <div>
                  <Label htmlFor="bio">Bio</Label>
                  <Textarea
                    id="bio"
                    value={profile.bio}
                    onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                    rows={4}
                    placeholder="Tell us about yourself..."
                  />
                  <p className="text-xs text-gray-500 mt-1">{profile.bio.length}/500 characters</p>
                </div>

                <Button onClick={handleSaveProfile} className="bg-orange-500 hover:bg-orange-600" disabled={isSaving || isAvatarUploading}>
                  <Save size={16} className="mr-2" />
                  {isAvatarUploading ? "Uploading avatar..." : isSaving ? "Saving..." : "Save Profile"}
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Account Tab */}
          <TabsContent value="account">
            <Card>
              <CardHeader>
                <CardTitle>Account Type</CardTitle>
                <CardDescription>Switch between personal and business account</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls includeRecipeImports />

                {/* Account Type Switcher */}
                <div className="grid grid-cols-2 gap-4">
                  <Card
                    className={`cursor-pointer transition-all ${
                      accountType === "personal" ? "ring-2 ring-orange-500" : ""
                    }`}
                    onClick={() => setAccountType("personal")}
                  >
                    <CardContent className="pt-6">
                      <User className="mb-3 text-blue-500" size={24} />
                      <h3 className="font-semibold mb-2">Personal</h3>
                      <p className="text-sm text-gray-600">For individual food enthusiasts and home cooks</p>
                    </CardContent>
                  </Card>

                  <Card
                    className={`cursor-pointer transition-all ${
                      accountType === "business" ? "ring-2 ring-orange-500" : ""
                    }`}
                    onClick={() => setAccountType("business")}
                  >
                    <CardContent className="pt-6">
                      <Building2 className="mb-3 text-orange-500" size={24} />
                      <h3 className="font-semibold mb-2">Business</h3>
                      <p className="text-sm text-gray-600">For chefs, caterers, and food businesses</p>
                    </CardContent>
                  </Card>
                </div>

                {/* Business Info (conditional) */}
                {accountType === "business" && (
                  <div className="space-y-4 p-4 bg-orange-50 rounded-lg border border-orange-200">
                    <h4 className="font-semibold">Business Information</h4>
                    <div>
                      <Label htmlFor="businessName">Business Name</Label>
                      <Input
                        id="businessName"
                        value={businessInfo.businessName}
                        onChange={(e) => setBusinessInfo({ ...businessInfo, businessName: e.target.value })}
                        placeholder="Your Business Name"
                      />
                    </div>
                    <div>
                      <Label htmlFor="businessCategory">Category</Label>
                      <Input
                        id="businessCategory"
                        value={businessInfo.businessCategory}
                        onChange={(e) => setBusinessInfo({ ...businessInfo, businessCategory: e.target.value })}
                        placeholder="e.g., Catering, Restaurant, Bakery"
                      />
                    </div>
                  </div>
                )}

                {/* Business Benefits */}
                {accountType === "business" && (
                  <Card className="bg-blue-50 border-blue-200">
                    <CardContent className="pt-6">
                      <h4 className="font-semibold mb-3">Business Account Benefits:</h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-start gap-2">
                          <Check size={16} className="text-green-600 mt-0.5 flex-shrink-0" />
                          <span>Create and manage your online store</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check size={16} className="text-green-600 mt-0.5 flex-shrink-0" />
                          <span>Offer catering services to customers</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check size={16} className="text-green-600 mt-0.5 flex-shrink-0" />
                          <span>Access business analytics and insights</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check size={16} className="text-green-600 mt-0.5 flex-shrink-0" />
                          <span>Verified business badge</span>
                        </li>
                      </ul>
                    </CardContent>
                  </Card>
                )}

                <Button className="bg-orange-500 hover:bg-orange-600">
                  <Save size={16} className="mr-2" />
                  Save Account Settings
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Subscription Tab */}
          <TabsContent value="subscription">
            <SubscriptionSettingsPanel key={user?.id || "signed-out"} />
          </TabsContent>

          {/* Password Tab */}
          <TabsContent value="password">
            <Card>
              <CardHeader>
                <CardTitle>Change Password</CardTitle>
                <CardDescription>Update your password to keep your account secure</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls />

                {/* Current Password */}
                <div>
                  <Label htmlFor="currentPassword">Current Password</Label>
                  <div className="relative">
                    <Input
                      id="currentPassword"
                      type={showPasswords.current ? "text" : "password"}
                      value={password.current}
                      onChange={(e) => setPassword({ ...password, current: e.target.value })}
                    />
                    <button
                      type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2"
                      onClick={() =>
                        setShowPasswords({
                          ...showPasswords,
                          current: !showPasswords.current,
                        })
                      }
                    >
                      {showPasswords.current ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {/* New Password */}
                <div>
                  <Label htmlFor="newPassword">New Password</Label>
                  <div className="relative">
                    <Input
                      id="newPassword"
                      type={showPasswords.new ? "text" : "password"}
                      value={password.new}
                      onChange={(e) => setPassword({ ...password, new: e.target.value })}
                    />
                    <button
                      type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2"
                      onClick={() =>
                        setShowPasswords({
                          ...showPasswords,
                          new: !showPasswords.new,
                        })
                      }
                    >
                      {showPasswords.new ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>

                  {/* Password Strength Meter */}
                  {password.new && (
                    <div className="mt-2">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span>Password Strength:</span>
                        <span className="font-semibold">{passwordStrength.label}</span>
                      </div>
                      <div className="w-full bg-gray-200 rounded-full h-2">
                        <div
                          className={`h-2 rounded-full transition-all ${passwordStrength.color}`}
                          style={{ width: `${passwordStrength.strength}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Confirm Password */}
                <div>
                  <Label htmlFor="confirmPassword">Confirm New Password</Label>
                  <div className="relative">
                    <Input
                      id="confirmPassword"
                      type={showPasswords.confirm ? "text" : "password"}
                      value={password.confirm}
                      onChange={(e) => setPassword({ ...password, confirm: e.target.value })}
                    />
                    <button
                      type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2"
                      onClick={() =>
                        setShowPasswords({
                          ...showPasswords,
                          confirm: !showPasswords.confirm,
                        })
                      }
                    >
                      {showPasswords.confirm ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {password.confirm && password.new !== password.confirm && (
                    <p className="text-red-500 text-sm mt-1">Passwords do not match</p>
                  )}
                </div>

                <Button onClick={handleChangePassword} className="bg-orange-500 hover:bg-orange-600">
                  <Lock size={16} className="mr-2" />
                  Change Password
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Privacy Tab */}
          <TabsContent value="privacy">
            <Card>
              <CardHeader>
                <CardTitle>Privacy Settings</CardTitle>
                <CardDescription>Control who can see your information</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls />

                <p className="text-sm text-muted-foreground">
                  Email visibility and direct-message preferences are not available to change here yet.
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Notifications Tab */}
          <TabsContent value="notifications">
            <Card>
              <CardHeader>
                <CardTitle>Notification Preferences</CardTitle>
                <CardDescription>Choose what notifications you want to receive</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls />

                <div>
                  <h4 className="font-semibold mb-4">Email Notifications</h4>
                  <div className="space-y-4">
                    {[
                      { key: "emailLikes", label: "Likes on your posts" },
                      { key: "emailComments", label: "Comments on your posts" },
                      { key: "emailFollows", label: "New followers" },
                      { key: "emailMessages", label: "Direct messages" },
                      { key: "emailNewsletter", label: "Newsletter and updates" },
                    ].map((setting) => (
                      <div key={setting.key} className="flex items-center justify-between p-4 border rounded-lg">
                        <div>{setting.label}</div>
                        <Button
                          variant={notifications[setting.key as keyof typeof notifications] ? "default" : "outline"}
                          size="sm"
                          onClick={() =>
                            setNotifications({
                              ...notifications,
                              [setting.key]: !notifications[setting.key as keyof typeof notifications],
                            })
                          }
                        >
                          {notifications[setting.key as keyof typeof notifications] ? "On" : "Off"}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="font-semibold mb-4">Push Notifications</h4>
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>Enable push notifications</div>
                    <Button
                      variant={notifications.pushEnabled ? "default" : "outline"}
                      size="sm"
                      onClick={() =>
                        setNotifications({
                          ...notifications,
                          pushEnabled: !notifications.pushEnabled,
                        })
                      }
                    >
                      {notifications.pushEnabled ? "Enabled" : "Disabled"}
                    </Button>
                  </div>
                </div>

                <Button className="bg-orange-500 hover:bg-orange-600">
                  <Save size={16} className="mr-2" />
                  Save Notification Settings
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Interests Tab */}
          <TabsContent value="interests">
            <Card>
              <CardHeader>
                <CardTitle>Food Interests</CardTitle>
                <CardDescription>Select your favorite food categories to personalize your experience</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <SharedSocialControls />

                <div className="flex flex-wrap gap-2">
                  {FOOD_CATEGORIES.map((category) => (
                    <Badge
                      key={category}
                      variant={interests.includes(category) ? "default" : "outline"}
                      className={`cursor-pointer px-4 py-2 ${
                        interests.includes(category) ? "bg-orange-500 hover:bg-orange-600" : "hover:bg-gray-100"
                      }`}
                      onClick={() => toggleInterest(category)}
                    >
                      <Tag size={14} className="mr-1" />
                      {category}
                    </Badge>
                  ))}
                </div>

                <div className="p-4 bg-blue-50 rounded-lg border border-blue-200">
                  <p className="text-sm">
                    <strong>Selected:</strong> {interests.length} categories
                  </p>
                  <p className="text-sm text-gray-600 mt-1">We&apos;ll use your interests to recommend relevant content and recipes</p>
                </div>

                <Button className="bg-orange-500 hover:bg-orange-600">
                  <Save size={16} className="mr-2" />
                  Save Interests
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Danger Zone */}
        <Card className="border-red-200 mt-8">
          <CardHeader>
            <CardTitle className="text-red-600">Danger Zone</CardTitle>
            <CardDescription>Irreversible and destructive actions</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="font-semibold">Deactivate Account</div>
                <div className="text-sm text-gray-600">
                  Take a break: your profile, posts and store are hidden and you're signed out everywhere. Nothing is
                  deleted. Sign in any time to come back, and your wedding planner, meal plans, pantry and everything else
                  will be exactly as you left them.
                </div>
              </div>
              <Button variant="outline" onClick={() => setShowDeactivateConfirm(true)}>Deactivate</Button>
            </div>

            {showDeactivateConfirm && (
              <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-4">
                <p className="mb-3 text-sm text-gray-700">
                  Deactivate your account now? You'll be signed out. To come back, just sign in again.
                  Paid plans aren't cancelled by deactivating; manage them on the Subscription tab.
                </p>
                <div className="flex gap-3">
                  <Button onClick={handleDeactivateAccount} disabled={deactivating}>{deactivating ? "Deactivating…" : "Yes, deactivate"}</Button>
                  <Button variant="outline" onClick={() => setShowDeactivateConfirm(false)}>Cancel</Button>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 p-4 border border-red-200 rounded-lg bg-red-50 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="font-semibold text-red-600">Permanently close account</div>
                <div className="text-sm text-gray-600">Temporarily unavailable while privacy and financial-record retention safeguards are finalized. You can deactivate your account now or contact support@chefsire.com about a closure request.</div>
              </div>
              <Button variant="destructive" disabled title="Permanent closure is not available yet">
                <Trash2 size={16} className="mr-2" />
                Delete Account
              </Button>
            </div>

            {showDeleteConfirm && (
              <div className="mt-4 p-4 border-2 border-red-500 rounded-lg bg-red-50">
                <div className="flex items-start gap-3 mb-4">
                  <AlertTriangle className="text-red-600 flex-shrink-0" size={24} />
                  <div>
                    <p className="font-semibold text-red-600 mb-2">Are you absolutely sure?</p>
                    <p className="text-sm text-gray-700">
                      This action cannot be undone. This will permanently delete your account, remove your profile, and
                      delete all your posts and data.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Button variant="destructive" onClick={handleDeleteAccount}>
                    Yes, Delete My Account
                  </Button>
                  <Button variant="outline" onClick={() => setShowDeleteConfirm(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
