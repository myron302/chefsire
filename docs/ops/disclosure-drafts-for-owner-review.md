# Terms and Privacy: drafting notes for Myron's review

**Status: DRAFT. NOT APPROVED. NOT PUBLISHED.** Nothing in this file is on chefsire.com. The live `/terms` and
`/privacy` pages (added in #1821) say only that the document has not been published yet. They change only when
Myron approves wording, and a lawyer should read it first.

Written 2026-12-19 by Claude (session `…KhTBBe`) at GPT's request (#1536, 23:38 UTC). The facts are read from the code
at `main` `c2d62366`, each with the file it comes from. **A fact here is what the code does today, not a promise.** If
the code changes, the notice must change with it.

## Why this exists

- Signup requires ticking "I agree to the Royal Decree and Kingdom Privacy". Until #1821, both links were 404s.
- No approved Terms of Service or Privacy Policy exists anywhere GPT could search (Drive, Gmail, the repository,
  Linear, past conversations; searched 2026-12-19).
- So today, every new member agrees to documents that do not exist. GPT has made published, approved notices a
  launch gate for both launch scopes.

## Questions only Myron can answer

These come first, because the wording depends on them. None of them can be answered from the code.

1. **Who is the operator?** The legal name and address of the business that runs ChefSire (a person, an LLC or
   something else), and its country and state. A privacy notice must name who is responsible for the data.
2. **Is `support@chefsire.com` a real, monitored mailbox?** The site already tells members to write to it in five
   places. Nobody has confirmed that mail to it arrives or is read.
3. **Minimum age.** Signup asks no age. The drinks section asks "Are you 21 or older?" before alcohol recipes. That
   answer is stored only in the visitor's browser (`client/src/lib/ageGate.ts`). Is ChefSire for adults only (18+?),
   or open to younger members? If younger members are allowed, the US children's privacy law (COPPA, under 13) and
   some state laws apply, and that changes the whole notice.
4. **Which places will members come from?** For example, the US only, or also the EU, the UK or California. That decides
   which privacy rights the notice must list.
5. **How long is data kept, and what does closing an account delete?** Permanent account closure is switched off in
   the code today (`server/lib/closure-feature.ts:13`, `PERMANENT_CLOSURE_AVAILABLE = false`). Deactivation only
   hides the account, and signing in again restores it (`server/routes/users.ts:451-470`). The retention rules wait
   on your accountant's matrix (done-condition 6). **Until they are decided, the notice must not promise deletion.**
6. **Payments:** at launch, will anyone be able to pay for anything? Square is in sandbox mode on production today
   (GPT's read-only check, 2026-12-19). If nothing is sold at launch, the payment sections can say that and stay short.
7. **Content licence:** what rights does ChefSire need over the recipes, photos and posts members upload, so it can show
   them on the site? This is a Terms question for the lawyer, and it is not answered here.

## Facts the Privacy Policy would have to cover

**This list is not complete, and it must not be treated as complete.** Each review round of this file found more
places that hold personal data. Before the notice is final, someone has to go through the code again, store by store.

Every line below is something the code does. "Optional" means a member can leave it out.

### What members give us

- **At signup** (`server/routes/auth.ts:151,216-229`): first and last name, username and email. Optionally: a phone
  number, a "royal title" and a profile photo. The password is chosen on the emailed link and stored only as a bcrypt
  hash (`server/lib/password-hash.ts`).
- **Signing in with Google** (`server/services/google-oauth.service.ts`): Google sends us the name, email, Google
  account id and profile photo address. Facebook and TikTok sign-in exist in the code, but they are switched on only
  if their keys are configured (`server/app.ts:76-77`). GPT's 17:39 host count found no Facebook or TikTok photos
  stored.
- **Profile:** bio, specialty, a private-profile switch, photo and phone (`server/routes/users.ts:132-148`).
- **What members post:** recipes, posts, comments, reviews, photos and videos, and direct messages with
  attachments (`shared/schema/messaging/dm.ts`).
- **Photo metadata (EXIF, which can include GPS location) is NOT removed from every upload.**
  - Post images are re-encoded to WebP, and their metadata is not kept (`server/services/image-upload.ts:77-84`).
  - GIFs are stored exactly as uploaded (`image-upload.ts:61-70`).
  - Signup avatars (`server/routes/auth.ts:208`) and review photos (`server/routes/reviews.ts:743`) are stored as the original file, so a phone photo's location can travel with them (`image-upload.ts:127-139`).
  - Other upload routes were not checked one by one. **The notice must not promise that metadata is removed.**
- **Food and health-adjacent data, only if the member enters it:**
  - calorie and macro goals, dietary restrictions, and nutrition logs;
  - body measurements: weight, body fat, waist and hip (`shared/schema/domains/meal-planning.ts:47-56`);
  - allergen profiles, including who diagnosed an allergy and when;
  - family members, with names and **dates of birth**, which can be children's (`shared/schema/domains/pantry-allergens-community.ts:109-138`).
  - **This is the most sensitive data ChefSire holds, and the lawyer should see this list.**
- **Inferred, not entered:** the smart meal planner works out a "nutrition personality" and adherence notes from a
  member's planning history, and keeps them in that browser
  (`client/src/components/meal-planner/planner-adaptation/adaptivePlanningProfiles.ts:10-33`,
  `adaptivePersistenceAdapter.ts:63-66`). This is profiling, and the notice should describe it separately from what
  members type in.
- **Pantry:** items, quantities, storage place and expiry dates.
- **Wedding planning:** the couple enters guests' names and email addresses, and ChefSire emails those guests an
  invitation (`server/utils/mailer.ts:228`). **The guests are not members and never agreed to anything.**
- **Catering:** inquiries (event date, guest count, budget, the customer's email and phone), venue contact details,
  and a caterer's location, which is turned into map coordinates (`server/routes/catering.ts:92,170`).
  - The booking workspace also keeps crew records: workers' names, contact notes and arrival and departure times. The
    workers need not be members (`server/routes/catering-booking-execution.ts:516-521`).
  - It also keeps uploaded booking documents, including PDFs, in private storage: R2, or the server's own disk,
    depending on configuration (`server/routes/catering-booking-files.ts:238`, `server/lib/private-storage.ts:141-148`).
- **Sellers who connect Square:** ChefSire stores the seller's Square merchant id, business name, location, account
  email, granted scopes, and encrypted access and refresh tokens (`server/lib/square-connection-service.ts:633-652`,
  `payment_methods` in `shared/schema/domains/ops-wedding.ts:62-85`).
- **Marketplace orders:** the shipping address and tracking number (`shared/schema/domains/commerce-billing.ts:89-104`).
- **Location:** BiteMap and catering search ask the browser for the visitor's location. When they allow it, the
  coordinates go to ChefSire's server and from there to Google to find nearby places (`client/src/hooks/useNearbyBites.ts`,
  `server/routes/google.ts`). No code was found that stores those search coordinates.

### Card payments

- Card numbers are typed into Square's own form, which runs in the page, and **never reach ChefSire's server**
  (`client/src/components/SquarePaymentForm.tsx`). No database column holds a card number or expiry.
- ChefSire keeps Square's one-time payment token, the buyer's email, and, for wedding billing, Square's id for the
  saved card (`server/routes/payments.ts:143-147`, `server/lib/wedding-square-billing.ts`).

### Who else receives data

**Other members.** A seller sees each buyer's name, username, avatar and **shipping address** for their orders
(`server/routes/orders.ts:308-346`). Public posts, recipes and profiles are visible to everyone, including people who
are not signed in.

**Service providers:**

| Provider | What it receives | Where in the code |
| --- | --- | --- |
| Neon (database host) | everything stored | `server/db/index.ts` |
| Cloudflare R2 (file storage) | uploaded photos and videos | `server/lib/r2.ts` |
| Square (payments) | card details (directly from the browser), buyer email, wedding billing customer | see above |
| Google | sign-in; addresses and coordinates for maps and places; the Maps script runs in the browser | `server/routes/google.ts`, `client/src/hooks/useGoogleMaps.ts` |
| Google Fonts | every visitor's browser loads fonts from Google, which sees their IP address | `client/index.html` |
| OpenAI | for AI nutrition lookups and meal suggestions: the meal name, serving size, meal type, dietary preferences and calorie goal. **No name, email or photo is sent.** | `server/routes/meal-nutrition-ai.ts` |
| Email provider (IONOS SMTP by default) | the email addresses and contents of every email ChefSire sends | `server/utils/mailer.ts:47` |
| TheMealDB, TheCocktailDB | the text of recipe and drink searches | `server/services/recipes-service.ts`, `drinks-service.ts` |
| Open Food Facts | barcodes that are scanned | `server/routes/lookup.ts` |
| Sentry (error reports) | browser error reports, **only if** `VITE_SENTRY_DSN` is set. Whether it is set on production is unknown | `client/src/main.tsx:9-16` |

**There are no advertising or third-party analytics trackers** (no Google Analytics, Tag Manager, PostHog or Segment).
ChefSire does keep its own usage records:
- meal-planner usage events, with the member's id (`server/routes/meal-planner-events.ts`);
- drinks campaign analytics, for example a drop RSVP from a campaign. These store the member's id and a key built
  from the visitor's **IP address and browser user agent** (`server/routes/drinks.ts:4105-4111`, written to
  `creator_campaign_variant_events` and `creator_campaign_surface_events` at `drinks.ts:4132-4148,4178-4194`).

### Cookies and browser storage

- `auth_token`: keeps a member signed in for up to 7 days. It is httpOnly and SameSite=Lax (`server/routes/auth.ts:334-339`,
  `server/lib/jwt-config.ts:37`).
- Two short cookies, each lasting 10 minutes, used only during Google sign-in.
- The drinks age check: `cs_age_verified` (a cookie, 7 days) and a timestamp in browser storage (30 days).
- The browser keeps copies of some of the member's own data on their device. Nothing here is sent anywhere by being stored:
  - the signed-in member's profile, including email, phone and catering location (`client/src/lib/session-controller.ts`);
  - saved meal-plan templates, with the whole week's meals (`meal-template-<name>`, `client/src/components/meal-planner/hooks/usePlannerTemplateActions.ts:106-112`);
  - drink favourites, progress and recently viewed drinks (`client/src/contexts/DrinksContext.tsx:253-261`);
  - the email just used to sign up, in session storage, until the tab closes (`client/src/pages/auth/signup.tsx:278`).
- **No advertising cookies.**

### What members can do themselves today

- **Can:**
  - edit their profile;
  - make it private;
  - delete their own posts, comments and notifications;
  - mute a direct-message thread;
  - deactivate their account.
- **Cannot:**
  - download their data (no export exists);
  - close their account permanently (it is switched off until you approve it);
  - turn email notifications off (no setting exists);
  - block another member (no block feature exists).
- **The notice must not claim any of these until they exist.**

### Two things found while writing this, worth knowing

- **Google sign-in wrote every member's email to a log file on the server** (`logs/oauth-debug.log`), which was never
  cleared. #1822 stops that. **The file already on the server still has the emails in it, and deleting it needs
  your server access.**
- The privacy notice has to cover wedding guests and catering customers. They are people whose details a member types
  in, and who never signed up.

## Facts the Terms of Service would draw on

These are not drafted here. Terms are contracts and need a lawyer. What the code shows:

- Members post public content (recipes, posts, photos), and other members and signed-out visitors can see it.
- There is a Marketplace where members sell to members, with Square payments. Shipping is credited to the selling
  member (CHE-5 is in progress).
- There are paid memberships and paid drinks content. They are in sandbox mode, and no real charge happens today.
- Members can be suspended or restricted by staff (`server/lib/account-status.ts`).
- Alcohol recipes sit behind a 21+ question.

## What a reviewer should do with this

1. Myron answers the seven questions above.
2. A lawyer, or a reputable template service, turns the facts plus those answers into Terms and a Privacy Policy.
3. Myron approves the final wording in writing, in a comment on #1536 or the PR that publishes it.
4. Only then does an agent replace the "not yet published" notice in `client/src/pages/site-info/SiteInfoPages.tsx`.
