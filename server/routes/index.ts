import { Router } from "express";

// Core feature routers
import recipesRouter from "./recipes";
import reviewsRouter from "./reviews";
import bitesRouter from "./bites";
import usersRouter from "./users";
import mediaSourcesRouter from "./media-sources";
import followsRouter from "./follows";
import memberRelationsRouter from "./member-relations";
import postsRouter from "./posts";
import pantryRouter from "./pantry";
import marketplaceRouter from "./marketplace";
import substitutionsRouter from "./substitutions";
import drinksRouter from "./drinks";
import petFoodRouter from "./pet-food";
import allergiesRouter from "./allergies";
import searchRouter from "./search";
import nutritionRouter from "./nutrition";
import mealPlansRouter from "./meal-plans";
import mealPlannerAdvancedRouter from "./meal-planner-advanced";
import mealPlannerWeekRouter from "./meal-planner-week";
import nutritionCampaignsRouter from "./nutrition-campaigns";
import mealSocialRouter from "./meal-social";
import dmRouter from "./dm";
import clubsRouter from "./clubs";

// AUTH ROUTES
import authRouter from "./auth";

// Integrations
import lookupRouter from "./lookup";
import exportRouter from "./exportList";
import { googleRouter } from "./google";

// Competitions
import competitionsRouter from "./competitions";

// Stores (user storefronts)
import storeRouter from "./stores-crud";
import storeDropsRouter from "./store-drops";

// Square (subscriptions / checkout links)
import squareRouter from "./square";
import squareConnectionRouter from "./square-connection";

// ⚡ Phase 1: Daily Addiction Features
import notificationsRouter from "./notifications";
import questsRouter from "./quests";
import suggestionsRouter from "./suggestions";
import remixesRouter from "./remixes";
import leaderboardRouter from "./leaderboard";
import achievementsRouter from "./achievements";
import streaksRouter from "./streaks";

// 🎉 Phase 2: Social Explosion Features
import duetsRouter from "./duets";
import eventsRouter from "./events";
import cookTogetherRouter from "./cook-together";

// 📊 Phase 3: Power User Features
import analyticsRouter from "./analytics";

// 💰 Marketplace & Monetization
import subscriptionsRouter from "./subscriptions";
import ordersRouter from "./orders";
import paymentsRouter from "./payments";
import payoutsRouter from "./payouts";

// File uploads
import uploadRouter from "./upload";

// Wedding Planning
import weddingSubscriptionRouter from "./wedding-subscription";
import weddingSquareWebhookRouter from "./wedding-square-webhook";
import weddingSquareSandboxSubmitRouter from "./wedding-square-sandbox-submit";
import weddingSquareSandboxCardSetupRouter from "./wedding-square-sandbox-card-setup";
import weddingSquareSandboxCancelRouter from "./wedding-square-sandbox-cancel";
import weddingSquareCardUpdateRouter from "./wedding-square-card-update";
import weddingSquareBillingStatusRouter from "./wedding-square-billing-status";
import vendorSubscriptionRouter from "./vendor-subscription";
import weddingRsvpRouter from "./wedding-rsvp";
import weddingEventDetailsRouter from "./wedding-event-details";
import weddingCalendarEventsRouter from "./wedding-calendar-events";
import weddingBudgetSettingsRouter from "./wedding-budget-settings";
import weddingPlanningTasksRouter from "./wedding-planning-tasks";
import weddingRegistryLinksRouter from "./wedding-registry-links";
import weddingVendorQuotesRouter from "./wedding-vendor-quotes";
import weddingVendorListingsRouter from "./wedding-vendor-listings";
import weddingVendorClaimsRouter from "./wedding-vendor-claims";
import weddingInsightsRouter from "./wedding-insights";

// Catering marketplace
import cateringRouter from "./catering";
import cateringReviewsRouter from "./catering-reviews";
import cateringBookingsRouter from "./catering-bookings";
import cateringBookingOffersRouter from "./catering-booking-offers";
import cateringBookingAmendmentsRouter from "./catering-booking-amendments";
import cateringBookingWorkspaceRouter from "./catering-booking-workspace";
import cateringBookingCommunicationRouter from "./catering-booking-communication";
import cateringBookingFilesRouter from "./catering-booking-files";
import cateringBookingExecutionRouter from "./catering-booking-execution";
import cateringBookingCloseoutRouter from "./catering-booking-closeout";
import cateringBookingBillingRouter from "./catering-booking-billing";
import cateringSquarePaymentsRouter from "./catering-square-payments";
import cateringBookingAdjustmentsRouter from "./catering-booking-adjustments";

// Recipe imports (Paprika / AnyList / Plan to Eat / URL import)
import importPaprikaRouter from "./import-paprika";
import adaptivePlannerRouter from "./adaptive-planner";

const r = Router();

/**
 * Mounted under `/api` by app.ts:
 *   app.use("/api", routes)
 */

// AUTH - mount auth routes
r.use(authRouter);

// Recipes routes (prefixed)
r.use("/recipes", recipesRouter);
r.use("/recipes", importPaprikaRouter);

// Reviews - prefixed
r.use("/reviews", reviewsRouter);

// Bites (social stories) - prefixed
r.use("/bites", bitesRouter);

// Users - prefixed
r.use("/users", usersRouter);

// The R2 public base for the client's image-source policy (shared/image-source-policy.ts) - public, prefixed
r.use("/media", mediaSourcesRouter);

// Posts - prefixed
r.use("/posts", postsRouter);

// Pantry - prefixed
r.use("/pantry", pantryRouter);

// Marketplace - prefixed
r.use("/marketplace", marketplaceRouter);

// Substitutions - prefixed
r.use("/substitutions", substitutionsRouter);

// Search - prefixed
r.use("/search", searchRouter);

// Drinks - prefixed
r.use("/drinks", drinksRouter);

// Pet Food - prefixed
r.use("/pet-food", petFoodRouter);

// Allergies - prefixed
r.use("/allergies", allergiesRouter);

// Nutrition - prefixed
r.use("/nutrition", nutritionRouter);

// Meal Plans Marketplace - prefixed
r.use(mealPlansRouter);
r.use(mealSocialRouter);

// Advanced Meal Planning Features - prefixed
r.use("/meal-planner", mealPlannerAdvancedRouter);

// Week planning (one-click generator + weekly plan fetch) - prefixed
r.use("/meal-planner", mealPlannerWeekRouter);
r.use("/meal-planner/campaigns", nutritionCampaignsRouter);

// AI nutrition lookup + recipe suggestions
import mealNutritionAiRouter from "./meal-nutrition-ai";
r.use("/meal-planner", mealNutritionAiRouter);

// DM (Direct Messages) - prefixed
r.use("/dm", dmRouter);

// Clubs - prefixed
r.use("/clubs", clubsRouter);

// Integrations with explicit prefixes
r.use("/lookup", lookupRouter);
r.use("/export", exportRouter);

// IMPORTANT: Google router for BiteMap
r.use("/google", googleRouter);

// Competitions
r.use("/competitions", competitionsRouter);

// Stores (public viewer + owner writes)
r.use("/stores", storeRouter);
r.use("/stores", storeDropsRouter);

// Square (payments/subscriptions)
r.use("/square", squareRouter);
r.use("/square-connection", squareConnectionRouter);

// ⚡ Phase 1: Daily Addiction Features
r.use("/notifications", notificationsRouter);
r.use("/quests", questsRouter);
r.use("/suggestions", suggestionsRouter);
r.use("/remixes", remixesRouter);
r.use("/leaderboard", leaderboardRouter);
r.use("/achievements", achievementsRouter);
r.use("/streaks", streaksRouter);

// 🎉 Phase 2: Social Explosion Features
r.use("/duets", duetsRouter);
r.use("/events", eventsRouter);
r.use("/cook-together", cookTogetherRouter);
r.use("/follows", followsRouter);
r.use("/relations", memberRelationsRouter);

// 📊 Phase 3: Power User Features
r.use("/analytics", analyticsRouter);

// 💰 Marketplace & Monetization
r.use("/subscriptions", subscriptionsRouter);
r.use("/orders", ordersRouter);
r.use("/payments", paymentsRouter);
r.use("/payouts", payoutsRouter);
// Back office: staff groups/permissions and the audit log (server/lib/staff-permissions.ts).

// File uploads
r.use("/upload", uploadRouter);

// Catering
r.use("/catering", cateringReviewsRouter);
r.use("/catering", cateringBookingsRouter);
r.use("/catering", cateringBookingOffersRouter);
r.use("/catering", cateringBookingAmendmentsRouter);
r.use("/catering", cateringBookingWorkspaceRouter);
r.use("/catering", cateringBookingCommunicationRouter);
r.use("/catering", cateringBookingFilesRouter);
r.use("/catering", cateringBookingExecutionRouter);
r.use("/catering", cateringBookingCloseoutRouter);
r.use("/catering", cateringBookingBillingRouter);
r.use("/catering", cateringSquarePaymentsRouter);
r.use("/catering", cateringBookingAdjustmentsRouter);
r.use("/catering", cateringRouter);

// Wedding Planning — subscription management (must come before other /wedding mounts so routes resolve)
// Dedicated signed Wedding Square intake; feature flag OFF by default.
r.use("/wedding", weddingSquareWebhookRouter);
// Authenticated sandbox-only enrollment submission; separate operator gate OFF.
r.use("/wedding", weddingSquareSandboxSubmitRouter);
// Owner-only tokenized card setup and one-shot subscription reservation; OFF unless sandbox operator flags enable it.
r.use("/wedding", weddingSquareSandboxCardSetupRouter);
// Owner-initiated end-of-period sandbox cancellation; operator flag OFF.
r.use("/wedding", weddingSquareSandboxCancelRouter);
r.use("/wedding", weddingSquareCardUpdateRouter);
// Read-only owner billing status; no Square identifiers or payment mutations.
r.use("/wedding", weddingSquareBillingStatusRouter);
r.use("/wedding", weddingSubscriptionRouter);
r.use("/vendors", vendorSubscriptionRouter);
r.use("/wedding", weddingRsvpRouter);
r.use("/wedding", weddingEventDetailsRouter);
r.use("/wedding", weddingCalendarEventsRouter);
r.use("/wedding", weddingBudgetSettingsRouter);
r.use("/wedding", weddingPlanningTasksRouter);
r.use("/wedding", weddingRegistryLinksRouter);
r.use("/wedding", weddingVendorQuotesRouter);
r.use("/wedding", weddingVendorListingsRouter);
r.use("/wedding", weddingVendorClaimsRouter);
r.use("/wedding", weddingInsightsRouter);

r.use("/adaptive-planner", adaptivePlannerRouter);

// Optional: dev-only route list
if (process.env.NODE_ENV !== "production") {
  r.get("/_routes", (_req, res) => {
    res.json({
      ok: true,
      mountedAt: "/api",
      endpoints: [
        "/auth/*",
        "/recipes/*",
        "/bites/*",
        "/users/*",
        "/posts/*",
        "/pantry/*",
        "/marketplace/*",
        "/substitutions/*",
        "/drinks/*",
        "/allergies/*",
        "/nutrition/*",
        "/dm/*",
        "/clubs/*",
        "/lookup/*",
        "/export/*",
        "/google/*",
        "/competitions/*",
        "/stores/*",
        "/square/*",
        "/square-connection/*",
        "/notifications/*", // ⚡ Phase 1
        "/quests/*",        // ⚡ Phase 1
        "/suggestions/*",   // ⚡ Phase 1
        "/remixes/*",       // ⚡ Phase 1
        "/leaderboard/*",   // ⚡ Phase 1
        "/achievements/*",  // ⚡ Phase 1
        "/streaks/*",       // ⚡ Phase 1
        "/duets/*",         // 🎉 Phase 2
        "/events/*",        // 🎉 Phase 2
        "/cook-together/*", // 🎉 Phase 2
        "/analytics/*",     // 📊 Phase 3
        "/subscriptions/*", // 💰 Monetization
        "/orders/*",        // 💰 Monetization
        "/payments/*",      // 💰 Square payments
        "/payouts/*",       // 💰 Seller payouts
        "/catering/*",       // 🍽️ Catering marketplace
        "/wedding/*",        // 💍 Wedding Planning + Subscription
        "/vendors/*",       // 🏪 Vendor Subscriptions
      ],
    });
  });
}

export default r;
