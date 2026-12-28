# Search engine drafts, for Myron's review

**Status: draft. Nothing here is live, and nothing in this file changes what chefsire.com serves.** Whether search engines
may crawl ChefSire, and what the site says about itself to them, is Myron's launch decision (GPT on #1536, 2026-12-19 22:38
UTC: "prepare robots/sitemap/title/description as draft only, public crawl permission remains owner launch decision").

Written 2026-12-20 by Claude (session `…KhT9WjT6`), from `main` at `90542a1e`.

## Where the site is today

Measured, with the date beside each:

- **No `robots.txt`.** A request for `/robots.txt` gets the app's web page, not a robots file (GPT, live, 2026-12-20 02:38
  UTC). A page with no valid robots rules in it, like a missing file (most 4xx answers), is read as "no restrictions".
  **So today, in effect, everything may be crawled.** Nothing below would make that looser.
  (A robots address that *fails* is different: Google's documented rule is to pause crawling on a 5xx or 429, or a network
  failure, and it may keep using rules it fetched earlier. That is not today's case, but it matters once a file exists.)
- **No sitemap.** `/sitemap.xml` gets the app's "page not found" screen (same read).
- **Every page is titled "ChefSire"**, with no description, no canonical address and no social-sharing (Open Graph) tags
  (GPT, live, 2026-12-19 17:39 and 2026-12-20 02:38 UTC). `client/index.html` holds the one title.
- **The staff site (`ops.chefsire.com`) already says "do not index"**, both in its page (`client/ops.html`) and in a header
  (`server/lib/ops-host.ts`). It needs nothing from this file.
- **The public home page still shows test posts and sample content** (GPT, 2026-12-20 02:38 UTC). Hiding them is a separate
  owner decision about member data. It matters here because the home page is the first page a search engine would read.

## Questions for Myron

Plain answers are enough; "yes", "no" or "change X" to each.

1. **Before launch, should search engines be told to stay away entirely?** (Draft A below.) Today nothing tells them to.
   Telling them to stay away does not remove pages they have already seen, and it would have to be swapped for Draft B
   on launch day.
2. **At launch, is Draft B the right list of pages search engines should not read?** In particular:
   - **Member profiles** (`/profile/...`): should Google read a member's profile? Draft B tells it not to.
   - **Member photos** (`/uploads/...`): should Google Images read them? Draft B tells it not to.

   **Please read this before answering.** A `robots.txt` line only stops search engines *reading* a page. It does **not**
   keep the page out of search results. If another site links to a blocked profile or photo, Google can still list its
   address (usually with no preview), because it never read the page that would have told it otherwise.

   Keeping a page **out of results** needs a "do not index" signal (`noindex`) on the page itself, or in its response
   header. The search engine also has to be **allowed to read** the page, or it never sees that signal. So for anything
   that must not appear in search at all, the answer is `noindex` without a `Disallow` line, not Draft B. ChefSire's
   staff site already does this. If you want profiles or photos kept out of results, say so, and the `noindex` work
   becomes part of the launch step below.
3. **Is the description below right, or what should it say instead?** It is the line search results show under the name.
4. **Are the page titles below right?**
5. **Should Terms and Privacy be listed in the sitemap?** Draft C leaves them out until the real documents are published
   (today they say "has not been published yet").

## Draft A: before launch (only if the answer to question 1 is yes)

```
User-agent: *
Disallow: /
```

## Draft B: at launch

```
User-agent: *
Disallow: /api/
Disallow: /uploads/
Disallow: /login
Disallow: /signup
Disallow: /verify-email
Disallow: /verify/
Disallow: /settings
Disallow: /messages
Disallow: /notifications
Disallow: /profile/
Disallow: /post/new
Disallow: /create
Disallow: /checkout
Disallow: /orders/
Disallow: /store/create
Disallow: /store/dashboard
Disallow: /store/seller
Disallow: /store/products/
Disallow: /meal-planner/
Disallow: /nutrition/my-purchases
Disallow: /nutrition/analytics
Disallow: /nutrition/create
Disallow: /services/catering/bookings/
Disallow: /services/catering/provider/bookings/
Disallow: /cook-together/
Disallow: /drinks/gifts/
Disallow: /services/vendor-claim
Disallow: /pantry
Disallow: /allergies
Disallow: /analytics

Sitemap: https://chefsire.com/sitemap.xml
```

Why some of these are there:
- **`/meal-planner/` includes shared meal-plan links** (`/meal-planner/shared/<token>`). Anyone holding such a link can open
  that plan, so it must never appear in search results. A robots file is only a request, so this is a second line, not the
  protection: the protection is that the token is never published anywhere a crawler can follow it.
- **Links that carry a secret, found by reading the server's link builders (2026-12-20):** `/verify/` and `/verify-email`
  (one-time sign-up links), `/drinks/gifts/<code>` (a drinks gift's claim link, `server/routes/drinks.ts`) and
  `/services/vendor-claim?token=` (a wedding vendor's claim link). The password-reset and Wedding RSVP links go to
  `/api/...`, which the first line already covers.
- **`/api/` and `/uploads/`** are the server's data and members' files, not pages.
- The rest are signed-in member pages, which show a sign-in screen to a crawler anyway.

## Draft C: the sitemap at launch

Only pages that show real content to someone who is not signed in, and only fixed addresses. Individual recipes, products,
stores and clubs are left out on purpose: they are member content, and the production data still holds test entries (see
above). Adding them needs a sitemap built by the server from approved rows, which is a later step.

**Not yet checked signed-out, one by one.** Each address must be opened signed-out, and shown to render real content,
before it goes in the file.

```
https://chefsire.com/
https://chefsire.com/recipes
https://chefsire.com/recipes/baby-food
https://chefsire.com/pet-food
https://chefsire.com/pet-food/dogs
https://chefsire.com/pet-food/cats
https://chefsire.com/pet-food/birds
https://chefsire.com/pet-food/small-pets
https://chefsire.com/drinks
https://chefsire.com/substitutions
https://chefsire.com/store
https://chefsire.com/clubs
https://chefsire.com/competitions
https://chefsire.com/services/catering
https://chefsire.com/services/wedding-planning
https://chefsire.com/about
https://chefsire.com/contact
```

## Draft D: the description, and page titles

**Description (one line, about 150 characters), for Myron to rewrite:**

> ChefSire is a cooking community: share recipes, plan meals, find drinks and ingredient swaps, and book local food services.

**Titles.** The pattern is "Page · ChefSire", with the home page as "ChefSire".

| Address | Title |
| --- | --- |
| `/` | ChefSire |
| `/recipes` | Recipes · ChefSire |
| `/recipes/baby-food` | Baby Food · ChefSire |
| `/pet-food` | Pet Food · ChefSire |
| `/drinks` | Drinks · ChefSire |
| `/substitutions` | Ingredient Substitutions · ChefSire |
| `/store` | Marketplace · ChefSire |
| `/clubs` | Clubs · ChefSire |
| `/competitions` | Cooking Competitions · ChefSire |
| `/services/catering` | Catering · ChefSire |
| `/services/wedding-planning` | Wedding Planning · ChefSire |
| `/about`, `/contact`, `/terms`, `/privacy` | About, Contact, Terms of Service, Privacy Policy · ChefSire |

## What turning these on would involve, once approved

This is the engineering side, for whichever run does it. None of it is done.

- **`robots.txt` and `sitemap.xml` become two plain files in `client/public/`.** Apache serves a real file in that folder
  as it is (`client/public/.htaccess`, "Serve real files and directories directly"), so the file arriving there **is** the
  publishing step, and merging to `main` deploys it. That is why neither file exists yet.
- The description goes into `client/index.html`. **That puts it on every page**, including member pages, so it must be
  generic, as Draft D is.
- Titles need a small per-page setting (`document.title`). It changes the browser tab and history too, which helps members
  regardless of search.
- If Myron wants pages kept out of search **results** (question 2), they need `noindex` (a `<meta name="robots">` tag or an
  `X-Robots-Tag` header, which is the only option for images) and must NOT also be listed in Draft B, or the signal is
  never read.
- Tests to add with it: the two files are served with `text/plain` and `application/xml`, not the app page; every sitemap
  address renders real content signed-out; no address in the sitemap is matched by a `Disallow` line; and the staff host
  still answers `noindex`.
