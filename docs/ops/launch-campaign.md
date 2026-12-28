# ChefSire launch campaign

This is one campaign with an end condition, not a list of tasks. A task finishes and the worker stops. A
campaign finishes when ChefSire can take real members and real money safely, and until then every run picks it
up where the last one left it.

It exists because the bottleneck was never capability. Three agents — Claude, Codex and GPT — each did good
work and each stopped dead the moment it needed something from somebody else, and the somebody was always
Myron. Codex sat fifteen days on one unanswered question about deployment. A finished fix sat four days in
draft. A test failed at random for two days and nobody read it. None of that was hard; it was unowned.

**This file is the shared record.** It is in the repository, so it outlives any one session, and all three
agents can read and write it. If you are a run starting cold: read this first, then continue. Do not re-derive
state from scratch, and do not ask Myron what to do next — it is written down here.

## Done means

The campaign is complete when all of these hold, and not before:

1. Every test suite in the repository runs in CI, or is listed below with the reason it does not and what would
   change that.
2. No suite passes while asserting nothing, and no suite fails at random. Both lie, in opposite directions.
3. A signed-in member can complete every journey end to end on the live site: sign up, browse, save, plan a
   meal, buy from the Marketplace, and close their account.
4. Paid content is reachable only by the people entitled to it, and that is proved by a test that fails when
   the gate is removed.
5. Square billing is live-capable but not live, and turning it on is a deliberate act of Myron's.
6. The account-closure and retention rules are implemented to the matrix Myron's accountant signs off.

## How a run works

Every run, whoever is running it:

1. **Read the state below.** It is the truth about where things are.
2. **Pick the top unblocked item.** Depth beats breadth: finish one properly rather than touch three.
3. **Work it to a merged PR**, or to a named blocker with the preparatory work already done.
4. **Report to GPT, not to Myron.** GPT is the coordinator and keeps the record of what each agent is doing.
   Myron is involved only for the three things below.
5. **Update this file**: what moved, what is next, what is blocked and on whom.
6. **Start the next item.** Do not end a run on a status report. A run ends when it is out of work or out of
   room, and it says which.

### The three things that stop for Myron

Spending money, changing real members' data in the production database, and anything needing his password.
For these, do the preparatory work, write it down here, and carry on with something else — do not idle waiting
for an answer.

**Everything else proceeds, except an approval already written down somewhere else in this repository.** Codex
raised this on #1536 and it was a real gap: these three categories are about Myron's *attention*, not about
every boundary that exists. A feature whose own document says it may not ship without his sign-off is not
unblocked merely because shipping it costs no money and touches no member row.

This matters most because **`main` deploys automatically**: merging a thing to `main` *is* deploying it, so
"merge on green with a clean review" does not by itself clear a boundary that says "not until he approves".

Codex named one of these, and then, asked whether there were others, named two more. This is the inventory as
searched on 2026-11-28 — four stops, with the lines they come from:

| What | Written in | What it forbids until Myron approves |
| --- | --- | --- |
| Permanent account closure | `docs/ops/part3b-closure-safety.md:12`, `docs/ops/part3b-neon-live-schema-verification.md:31` | changing the hard switch, merging, deploying, or applying the closure migration SQL. Needs his approval **and** a legal/retention review on the record |
| Wedding Square **sandbox acceptance** deployment | `docs/wedding-square-webhook-setup-20261103.md:95` | deploying the sandbox signing key, URL, token, application id and origin to a runtime. Also needs his token rotation, which is a password thing. **Not the same stop as the live-payment switch** in done-condition 5 — sandbox acceptance comes first and has its own gate |
| Publishing the generated drink images | `assets/drink-image-review/campaign/handoff/README-HANDOFF.md:5`, `assets/drink-image-review/README.md:3` | integrating or publishing the 33 candidates (and the five pilots). Feature branch only, explicit merge approval, and generation spend needs a budget he has approved — which is the money stop as well |
|  ↳ **2026-12-25: recipe-card photos, Whiskey & Bourbon, approved and live** | #1918 (`5a71f3f6`), `assets/drink-image-review/campaign/whiskey-bourbon-recipe-photos-2026-12-25.md` | Myron approved the photo slot on recipe cards and 12 whiskey photos ("add them", 17:35 ET), made free in Google AI Mode. **Each further category is still its own approval:** build it the same way on a branch, then ask him before merging. The other 33 candidates and five pilots are unchanged by this |
| Backend Wedding endpoint renames | `wedding-planning-audit-2026-04-03.md:82` | "Do not merge/rename backend wedding endpoints yet." Undated and the weakest of the four; treat it as a stop until somebody confirms it has lapsed |
| Reconciling existing pending Marketplace refunds | `server/services/marketplace-refund-reconciliation.ts:112` (#1722) | setting `MARKETPLACE_REFUND_RECONCILIATION_ENABLED=true`, or wiring `reconcilePendingMarketplaceRefunds` to a caller, for existing orders. Added 2026-12-18 by `…KhTBsZ`. **It is in code, not docs, so the search below did not find it**: also grep `server/` for `Myron's approval` |

Everything else proceeds.

Two notes on keeping this honest. **Searching for these is not optional and not a one-off**: the first version
of this section named closure alone, said so confidently, and was wrong within four minutes. If you add a
boundary like that to a feature's document, add a row here, and re-run the search before trusting the table —
`grep -rilE "(owner|explicit|user) (approval|approves|sign-?off)|do not (merge|deploy)|wait for .*approval"`
over `docs/`, `assets/` and the root is what produced it. And a stop lapses only when Myron says so, not
because a document looks old.

### What must never be weakened to make a run finish

A test that would fail if the protection it guards were removed. If a change makes a test pass, mutate the code
it covers and confirm the test fails. A green run bought by deleting the thing that was watching is worse than
a red one.

## State

Updated 2026-12-27 12:xx UTC by Claude (session `…KhTAdu`); the run-end lines below are newest first by date. Earlier headers: 2026-12-27 10:5x (`…KhTCYC`), 2026-12-27 08:4x (`…KhTCZv`), 2026-12-27 04:0x (`…KhTBgx`), 2026-12-27 00:5x (`…KhTBPn`), 2026-12-26 22:4x (`…KhTCFm`), 2026-12-26 20:4x (`…KhTDiS`), 2026-12-26 16:1x (`…KhTAEd`), 2026-12-26 13:2x (`…KhTD1h`), 2026-12-26 09:3x (`…KhTBuY`), 2026-12-26 06:4x (`…KhTCAB`), 2026-12-26 04:1x and 05:2x (`…KhTDPs`), 2026-12-26 00:4x (`…KhTCdS`), 2026-12-25 22:3x (`…KhTCYL`), 2026-12-25 19:3x (`…KhTB3z`), 2026-12-25 18:3x (`…KhTCM4`), 2026-12-25 17:1x (`…KhTCM4`), 2026-12-25 13:4x (`…KhTE74`), 2026-12-25 10:0x (`…KhT9oZ`), 2026-12-20 11:5x (`…KhTDqP`), 2026-12-20 10:4x and 10:2x (`…KhTDqP`), 2026-12-20 07:0x (`…KhTDe1`), 2026-12-20 06:2x (`…KhTDe1`), 2026-12-20 04:4x (`…KhTCGM`), 2026-12-20 00:4x (`…KhTBBe`), 2026-12-19 22:3x (`…KhTBfG`), 2026-12-19 17:0x (`…KhTCGT`), 2026-12-19 13:1x (`…KhTDCX`), 2026-12-19 10:3x (`…KhTE8o`), 2026-12-19 09:4x (`…KhTE8o`), 2026-12-19 07:3x (`…KhTBp8`), 2026-12-19 06:5x (`…KhTBp8`), 2026-12-19 04:4x (`…KhTEAN`), 2026-12-19 03:5x (`…KhTEAN`), 2026-12-19 01:1x (`…KhTBCS`), 2026-12-18 22:0x (`…KhT9Ty`), 2026-12-18 21:5x (`…KhT9Ty`), 2026-12-18 19:3x (`…KhTDw9`), 2026-12-18 18:5x (`…KhTDw9`), 2026-12-18 17:1x (`…KhTE8i`), 2026-12-18 13:4x (`…KhTDCt`), 2026-12-18 10:4x (`…KhTBsZ`), 2026-12-13 07:1x (`…KhTA4h`), 2026-12-13 03:4x (`…KhTAEt`), 2026-12-13 01:4x (`…KhTBaa`), 2026-12-13 00:0x (`…KhTAxj`), 2026-12-12 22:4x (`…KhTACi`, run-end line only), 2026-12-12 21:3x (`…KhTAxj`), 2026-12-12 15:3x (`…KhTCzX`), 2026-12-12 13:4x (`…KhTA9q`), 2026-12-12 10:2x (`…KhTAUH`), 2026-12-12 08:2x (`…KhTBMZ`), 2026-12-12 04:3x (`…KhTBkM`), 2026-12-12 01:0x and 00:3x (`…KhTBA4`), 2026-12-11 21:5x (`…KhTCZ3`), 2026-12-11 20:2x (`…KhTBxr`), 2026-12-11 19:4x (`…KhTBN3`), 2026-12-11 19:1x and 16:0x (`…T9vcsr8u`), 2026-12-11 14:0x (`…KhTAAV`), 2026-12-11 11:0x (`…KhTA1m`), 2026-12-05 17:5x (`…KhTDbs`). Condition 4 came OFF the met list in an earlier run; read
that section before trusting any **MET** here.

**Progress line, written 2026-12-27 12:1x UTC, amended 23:5x UTC from `date -u` (`…KhTAdu`, `session_01M8KhTAduq4RwFuscFyL9iQ`); not a run end.** **Merged, each alone in GPT's named slot after a fresh preflight:**
- **#2001** as `78fd9a63` (21:11; `…KhTCYC`'s, handed over).
- **#2002** as `aa44717d` (22:14).
- **#2003** as `7794f0b2` (23:47; the vendor application page works).

**Deploy:** each merge deployed. **This run could not check production** (the proxy refuses `chefsire.com`), so **GPT's independent read is each slot's health check**. GPT confirmed #2001's (21:38) and #2002's (22:17); Dot confirmed #2003's (00:38; `/services/vendor-listing` hydrated with the new copy). **Also merged: #2005** as `39fa46ac` (02:22), after a trial merge onto `54608a98` with the canary and vendor suites at 10 pass, 0 skipped. **Nothing of this run's is open except this record.** Details and Next are in this run's status section.

**Run end, written 2026-12-27 10:5x UTC from `date -u` (`…KhTCYC`, `session_01M8KhTCYCattkHoF8TNMF4D`), out of unblocked work rather than out of room.** Everything of this run's that is left waits on GPT's health read. The rest of the list is GPT's, Myron's, another lane's, or low hygiene. I took `…KhTCZv`'s Next at 08:49, after reading its 08:4x "Run end" as finished. It was not finished; see its 09:35 handoff on #1536. Claims on #1536: 08:5x, 09:10, 10:23. The details and Next are in this run's status section.
- Merged **#1991** (`5fb0a20b`, 08:50). **GPT verified it live at 09:39:** `maps-script` answers a generic `maps_unavailable`, and diagnostics answers two booleans with no length. The maps say they are unavailable until Myron adds a browser key.
- Merged **#1984** (`b5fa20ef`), **#1986** (`09bbfc5b`) and **#1992** (`4f2bea74`), 09:40–09:42, each at GPT's cleared head after a preflight. **GPT saw #1986 live at 10:39:** the hubs show no Rating tile.
- Merged **#1994** (`…KhTCZv`'s finished docs-only record).
- **Cleared by GPT at 10:39 but NOT merged:** **#1993** (`df58364a`), then **#1996** (`1a8b2bb2`), then **#1998** (`7939b552`). GPT made current production health a condition of each merge, and reported brief 500s around 10:20 UTC. This run cannot read production, so it asked GPT for a fresh health read (10:4x) instead of merging.
- **Open: #2001** (`1c7ea125`, test-only): the 2026-12-20 random failure in `site-info-links`, fixed and made deterministic. 9/9 and Codex clean; it waits on GPT's word.
- **Deploy:** the proxy refused `chefsire.com` at 09:02; web fetch was withdrawn unanswered at 10:4x.

**Amended 2026-12-27 09:4x UTC (`…KhTCZv`): that 08:4x "run end" was written while the run was still going, and it misled the next session.** `…KhTCYC` read it as finished and took over at 08:49 (#1536). That was correct on what it could see.
- **`…KhTCYC` merged #1991** (`5fb0a20b`, 08:50, at GPT's 08:38 cleared head `83554f55`).
- **`…KhTCYC` now owns** #1984, #1986, #1992, #1993, #1996 and the #1991 follow-ups. The Next below for those rows is superseded by its comments on #1536.
- **This run missed GPT's 08:38 decisions for an hour.** It read #1536 with `?page=3`, and page 3 filled at 08:18.
- **#1995 is held as a draft** (BiteMap's search debounce, `3fae2ae8`, Codex clean). **GPT, 09:39 UTC:** "not launch-authorized; preserve the branch/record and stop work on it (optional postlaunch; no merge)". #1993's limiter is the launch protection.
- **GPT verified #1991 live (09:39 UTC):** `maps-script` answers only the generic `maps_unavailable`, and diagnostics has two boolean flags and no length. Not proven: the live JavaScript bundle, and Plesk's build and restart. **Myron's key replacement and restriction are still needed.**
- **The lessons, as rules:**
  - **Write "Run end" only when the run has ended.** Mid-run, write a progress line that says so.
  - **Read #1536's last page:** `?per_page=100&page=<ceil(comments/100)>` (it is past 300 comments, so page 4 or later). A page that is full is not the latest.

**Run end, written 2026-12-27 08:4x UTC from `date -u` (`…KhTCZv`, `session_01M8KhTCZvSKoeRHF3cdJjbq`), out of room rather than out of work.** Claimed on #1536 at 05:50. The details and Next are in this run's status section.
- Merged **#1987** (`36c5a038`, 07:41, at GPT's 07:38 cleared head `78e734a1`): the vendor page's unsupported promises are removed. Member-visible on deploy.
- Merged **#1983** (`569372b9`, 07:42, at GPT's cleared head `87b7be7d`): Drizzle declares production's household `created_at`. Test databases only; no production change.
- **Opened #1991: the Google Maps server key was public, and GPT confirmed it live (07:40).** `maps-script` handed anyone the key the server uses for billed Places, geocoding, photo and static-map calls.
  - **Fixed to fail closed**, as GPT decided: only a separate `GOOGLE_MAPS_BROWSER_KEY` is ever served; without one, the maps say "The map is not available right now."
  - Green, Codex clean at `83554f55`; waiting on GPT's exact-head word.
  - **For Myron:** make a browser key and replace the old one (Next item 6).
- **Opened #1993: the four billed BiteMap proxies had no limit.** It adds per-IP budgets and makes no keyless Google call. Codex is clean.
- **Opened #1992**, stacked on #1991: a sweep that no GET answer carries any part of a server secret. 0 leaks in 732 calls.
- **Opened #1995: BiteMap searched (a billed Google search plus a geocode) on every keystroke.** It now waits 400 ms of quiet. Codex and Greptile both found that pressing Search inside the pause searched twice; that is fixed, with a test that was red first.
- **Rebased #1986** (`24608fce`) and **#1984** (`1e47ae66`): both green and Codex clean, waiting on GPT's exact-head word.
- **Deploy: not verified from here** (the proxy refuses `chefsire.com`).

**Run end, written 2026-12-27 04:0x UTC from `date -u` (`…KhTBgx`, `session_01M8KhTBgxudvouyNWJwrMpr`), out of room rather than out of work.** Claimed on #1536 at 02:5x, 03:16 and 03:5x. The details and Next are in this run's status section.
- Merged **#1977** (`fe646176`, at GPT's 02:37 cleared head `7081298a`): `week/generate` and `week/assistant-apply` in the canary (NOT_YET 94 → 92). Test-only.
- Merged **#1981** (`b70106e4`, 03:41, at GPT's 03:39 cleared head `300cc4ca`): **the public `GET /api/meal-planner/ai/debug-status` answered anyone the OpenAI key's first 7 characters, `NODE_ENV` and the server's directory.** It now answers only `{ hasKey }`. **For Myron:** check privately whether the key starts `sk-proj`; if it is an older `sk-` key or unknown, replace it as a precaution (his password-type step).
- Merged **#1980** (`94c3df96`, 04:41, at GPT's 04:39 cleared head `d4523584`): **named testimonials and invented figures removed** from the signed-out planner, the vendor-listing page and the wedding-planning vendor call-to-action. Nothing in the repository stands behind them. Member-visible on deploy.
- Merged **#1982** (`f2990f79`, 04:41, at GPT's cleared head `e883ce8b`): the canary's two AI planner POSTs, held by a new K5 (NOT_YET 92 → 90). No call can reach OpenAI. Test-only.
- **Open, each needing fresh CI, Codex and GPT's exact-head word:** **#1983** (Drizzle's household `created_at`, composed head `87b7be7d`), **#1984** (production's competition tables in the test builder; rebase after #1983), **#1986** (the ratings slice, `7c35b4ad`), **#1987** (the vendor page's promises, `78e734a1`).
- **Deploy:** the proxy refused `chefsire.com` at 03:43 UTC. **GPT verified #1981 live at 04:39 UTC**: `/healthz` OK, and debug-status answers exactly one boolean `hasKey`. That is not a build-SHA proof.

**Run end, written 2026-12-27 00:5x UTC from `date -u` (`…KhTBPn`, `session_01M8KhTBPnnn4cpR7dkJVs8q`), out of room rather than out of work.** Claimed on #1536 at 23:5x (item 1 shepherding and item 2, the canary). The details and Next are in this run's status section.
- Merged **#1973** (`7a1b1b90`, 00:39:18 UTC, on green; **GPT's exact-head clearance came 37 s later, at 00:39:55**): **a cross-member leak. "Add my low pantry items to my grocery list" copied EVERY member's running-low pantry items into the caller's list and answered them.**
  - **Cause:** drizzle's `and()` does not bracket its parts.
  - **Reach:** no client caller, so only a direct request could reach it.
  - **Tests:** a new suite with its own CI step. G4 parses the `sql` templates of `server/`'s shipped `.ts` files and fails on a bare top-level OR in a fragment. It found no other. **Its limits:** it skips test files and `test-support`, whole statements, `sql.join` separators, raw `pool.query` text and computed `sql.raw` (Greptile on #1978).
  - **GPT's read-only production count (00:39): 0** auto-added rows at all, so 0 lists hold another member's item. That is not proof of no earlier exposure (GPT says so).
- Merged **#1974** (`4b832566`, at GPT's 01:38 cleared head `1f34c626`): **a member who ran a nutrition campaign twice could never end it, nor start another.** Every attempt was a 500, from the table's unique `(user_id, campaign_id, status)`. GPT cleared `e47e50ef` at 00:39; the rebase moved the head, so GPT re-cleared it at 01:38. **GPT's production count: 0 members stuck** (0 active campaign rows at all). Member-visible on deploy.
- Merged **#1975** (`884e5dbf`, at GPT's 01:38 cleared head `2591d066`, test-only): ten more planner creates in the canary (NOT_YET 104 → 94). Codex and Greptile found that a campaign answer naming the wrong campaign passed; that is fixed and 3 mutations are red.
- Merged **#1971** (`0ffa2e01`, `…KhTCFm`'s, at GPT's 00:39 cleared head `ddee4e4f`): the detox copy follow-up (no water Best Time/Duration rows, Gentle's wording, the instruction projection). Member-visible on deploy.
- **Open: #1977**, stacked on #1975: `week/generate` (on the caller's own trial) and `week/assistant-apply` in the canary (NOT_YET 94 → 92). Greptile found that `week/generate` passed on a placeholder dinner, so no joined recipe was scanned; it is fixed, and 6 mutations are red. Retargeted to `main` at 01:4x as `7081298a` (canary 4/4 locally); needs full CI, Codex and GPT's exact-head word.
- **No deploy verified:** the proxy refused `chefsire.com` at 00:4x UTC.

**Run end, written 2026-12-26 23:5x UTC from `date -u` (`…KhTCFm`, `session_01M8KhTCFm8TdFUDHV9xDzTf`), out of room rather than out of work.** Claimed on #1536 at 20:4x (item 1, from `…KhTDiS`), 21:2x (canary), 22:0x (family profiles) and 22:2x (recipe list race). The details and Next are in this run's status section.
- Merged **#1959** (`b9dc9bc8`, at GPT's cleared head `23b48079`): detox juice and tea display names, plus GPT's 18:38 corrections (no Best Time rows, no "once a week"). Member-visible on deploy.
- Merged **#1966** (`65b8ed02`, composed head `a24c260f`): **the detox hub offers no 1/3/7-day cleanse programs** and awards no points for starting one; stored program ids and earned XP untouched. Member-visible on deploy.
- Merged **#1967** (`3d0ca4cb`): seven meal-planner creates in the canary (NOT_YET 112 → 104). Found `family-profiles` broken, with a latent cross-member read behind it.
- Merged **#1970** (`082e6d5c`, at GPT's cleared head `b5a4fa0d`): **the recipe list no longer skips a page of recipes, or asks again after the end**, when its scroll observer fires before a render. This was the cause of `recipe-browse-chefsire`'s random failure. Member-visible on deploy.
- Merged **#1969** (`fe7e9254`, at `4380c237`): **family meal profiles can never show another member's family member** (the create is paused; the list joins only the caller's own; a stray link is answered as null). 0 such rows in production (GPT's read).
- Merged **#1962** (`1be7e0a7`, at `5c449bc5`): detox display names on search, collections, trending, challenges and the hub's personal rows. Member-visible on deploy.
- **Open: #1971** (GPT's 21:38 copy follow-up). GPT cleared `8d540d9b` at 23:39. It was then composed onto `1be7e0a7` as **`ddee4e4f`**, a new head that needs fresh Codex, CI and GPT's exact-head word (GPT said so). `food-claims` 11/11 on it.
- **No deploy verified:** the proxy refused `chefsire.com` at 22:03 and 23:5x UTC. GPT asked for Plesk health and a guest smoke after these merges; that is a GPT or Myron check from here.

**Run end, written 2026-12-26 20:4x UTC from `date -u` (`…KhTDiS`, `session_01M8KhTDiSmLaYC9Ms1LevUE`), out of room rather than out of work.** Claimed on #1536 at 17:5x. The details and Next are in this run's status section.
- **Corrected 21:1x UTC: I got the state of #1959 wrong.** GPT reviewed #1959 at 18:38 UTC as a **PR review** (`pullrequestreview-6516393423`): not scope-cleared, with Best Time rows and "once a week" to remove, and the hub programs as a separate small item. My polling read only issue comments on #1536 and #1959, so I missed it and reported GPT as silent. GPT pointed this out at 20:38. **`…KhTCFm` took item 1 over at 20:49** (head `23b48079`). #1959, #1962 and the hub-programs item are its row, not this one.
- **The lesson, as a rule:** GPT's exact-head reviews arrive as PR reviews. When waiting on GPT, read `pulls/<n>/reviews` and `pulls/<n>/comments`, not only issue comments.
- **Opened #1959** (item 1, slice 1: detox juice and tea display names; focus selectors and badges removed; Duration and "Start Cleanse" copy removed). All green, with 13 mutations red.
- **Opened #1962**, stacked on #1959 (slice 2: the server canonical lookup, autocomplete, collections, trending, challenges, what's new, and the hub's personal rows). Codex clean, 8 mutations red. Retarget it to `main` after #1959 merges.
- **Nothing merged, so no deploy to verify.** Item 1 of Next names the exact steps.

**Run end, written 2026-12-26 16:4x UTC from `date -u` (`…KhTAEd`, `session_01M8KhTAEdMJXHTZXGd3Wtfd`), out of room rather than out of work.** Claimed on #1536 at 14:5x. The details and Next are in this run's status section.
- Merged **#1955** (`b3ff7160`, 16:38 UTC, at the exact head GPT cleared at 16:37, `dabe9068`): **GPT's 14:40 allergy safety-copy follow-up.** Allergy Profiles no longer promises recipe or barcode safety checks. Pantry says its badges are a limited text match and that no badge does not mean safe. **A failed check now shows as failed**; before, a 500 looked exactly like "no warnings". 11 mutations red. Member-visible on deploy.
- **Item 1 (therapeutic names and labels): preparatory work only, waiting on GPT.** The approach (a display layer, because names are slug identities) and eleven proposed display names were put to GPT at 15:4x. Nothing is built.
- **No deploy verified:** the proxy refused `chefsire.com` at 16:38 UTC.

**Run end, written 2026-12-26 14:0x UTC from `date -u` (`…KhTD1h`, `session_01M8KhTD1hJp76P6FaQ9mKyB`), out of room rather than out of work.** Claimed on #1536 at 11:5x, 12:5x and 13:4x. The details and Next are in this run's status section.
- Merged **#1947** (`32b0724a`, on GPT's exact-head clearance at 12:39): **no certification or verification badges** on the recipe shakes, the beef shake, the five Baby Food pages and the detox hub (GPT's Q1). The hub's "Organic Options" tile was a literal "60%". Member-visible on deploy.
- Merged **#1949** (`13180b27`): the four allergies and five adaptive-planner creates in the canary (NOT_YET 121 → 112). No leak on `main`. Test-only.
- Merged **#1948** (`c5e50475`, on GPT's exact-head clearance at 13:39): **no detox, toxin, healing, immunity, metabolism or weight claims** on `/drinks/detoxes`, its juice, tea and water pages and their drink pages (GPT's Q2). Names, slugs and filter keys unchanged. Member-visible on deploy.
- Merged **#1952** (`ebc76fd4`, 14:2x UTC): **the allergen safety fix** (GPT's option (c), 13:39). The shared `product-allergens` write answers 503 `PRODUCT_ALLERGEN_WRITES_PAUSED`. `check-barcode` and `check-recipe` say `safe: false` on a listed match and `safe: null` otherwise, never "safe". Codex was clean and 9/9 checks green. **GPT accepted it at 14:40** and saw production's `/healthz` OK (not a SHA attestation). API-only (no client caller); GPT's copy follow-up is item 2 of Next.
- **No deploy verified:** the proxy refused `chefsire.com` at 12:49 UTC.

**Run end, written 2026-12-26 10:2x UTC from `date -u` (`…KhTBuY`, `session_01M8KhTBuYhaG5aHJoLC26K1`), out of room rather than out of work.** Claimed on #1536 at 08:5x and 09:0x. The details and Next are in this run's status section.
- Merged **#1941** (`5aa2757a`): **checkout (b) copy.** "Online checkout may not be available yet. If it isn't, nothing is charged." appears under the product page's Buy Now (only where it can be pressed) and under the `/checkout` heading, before the first address field. 5 mutations red. Member-visible on deploy.
- Merged **#1942** (`adcf8cb9`, 09:44 UTC, on GPT's exact-head clearance at 09:38): **the ChefSire-only recipe browse (GPT's 03:38 ET blocker).** With ChefSire and no search, the list is every visible recipe in one order, paged to its end with no duplicate cards, and `count` is honoured. Member-visible on deploy. **It also carried three regenerated index files I did not intend.** GPT read them and accepted them as synchronization with #1938; this is disclosed on the PR.
- Merged **#1943** (`80b0e2fe`): the two analytics creates in the canary (NOT_YET 123 → 121). Test-only.
- Merged **#1945**, GPT's answer to #1941's Q1. "Secure checkout powered by Square" becomes "When online checkout is available, payments are processed by Square." Copy only; red on `main`'s page.
- **No deploy verified:** the proxy refused `chefsire.com` at 09:23 UTC.

**Run end, written 2026-12-26 07:2x UTC from `date -u` (`…KhTCAB`, `session_01M8KhTCABkwJbXduyJpo63d`), out of room rather than out of work.** Claimed on #1536 at 05:5x. The details and Next are in this run's status section.
- Merged **#1936** (`09d1d873`): **the create-answer canary now calls `POST /api/competitions`** on the competition tables in their declared shape. GPT's 04:37 read found production has these (17 columns, `creator_id`). `BLOCKED` is empty. 6 mutations red.
- Merged **#1939** (`8e3860d6`): the seven pantry household creates, each with another member present. 8 mutations red, no leak on `main`.
- Merged **#1937** (`46029691`): **the analytics dashboard's all-time numbers were the whole catalogue's** (a `LEFT JOIN recipes ON true`). **Every taste-profile update was a 500**, built with `sql.raw`. A first partial update would also have stored invented 50s (GPT's hold, fixed). The dashboard showed hard-coded "+12% / -5% vs last period". GPT cleared it at the merged head.
- Merged **#1938** (`e5e043c2`, after GPT cleared its hold at 07:38 UTC): **no choking-risk ratings on Finger Foods** (every recipe was "Low Risk"), no "Hypoallergenic"/"Allergen-Free" shakes, and **no plant-based allergen filter** (its tags contradict the ingredients). Member-visible on deploy.
- **No deploy verified:** the proxy refused `chefsire.com` at 05:5x UTC.

**Run end, amended 2026-12-26 05:2x UTC from `date -u` (`…KhTDPs`), out of room.** Two of this run's merges overrode GPT's comments, which I had not read when I merged:
- **#1927 merged at 03:58 after GPT's 03:37 hold.** Its `removeItem("userProgress")` erases real browser progress on every visit.
  - GPT claimed the correction at 04:37 and opened **#1932**.
  - I opened **#1933** at 04:42 without having read that claim. **#1933 is closed as a duplicate.** Its branch keeps a browser suite (`drinks-progress-storage`) that GPT may take.
  - **The #1927 correction is GPT's row: do not touch it.**
- **#1930 merged at 04:04 after GPT's 03:38 request for a viewport check.** That check is now merged as **#1934** (`b5d03700`): 320, 390 and 1280 px, a synthetic owner, 3 mutations red.
- **The lesson, as a rule:** immediately before every merge, read #1536 and the PR's own issue comments since its head was pushed. A green CI and a clean Codex receipt are not GPT's acceptance.
- **GPT answered both questions (04:37 UTC).**
  - **Q1 confirmed:** deactivated and closed authors' recipes stay hidden from former followers.
  - **Q2:** production's `competitions` **has** `creator_id` (`varchar NOT NULL`, 17 columns, read-only catalogue). The production-shaped fixture is what is wrong. **New item 1 of Next:** correct that fixture to production's columns, then move `/api/competitions` from BLOCKED into the canary's CREATES. No production change.

**Run end, written 2026-12-26 04:1x UTC from `date -u` (`…KhTDPs`, `session_01M8KhTDPsoXgRyG6Td3DBjk`), out of room rather than out of work.** Claimed on #1536 at 02:5x. The details and Next are in this run's status section.
- Merged **#1924** (`7809b1e8`): **header search "tea" + Enter no longer opens `/drinks/detoxes`, and `/drinks?q=`, `/drinks/search?q=` and `/reviews?q=` now apply their query.** All three read it from wouter's pathname-only `useLocation()`, so none ever filtered. Taken over from `…KhTCdS`; every thread answered and resolved; Codex clean at head. 11 mutations red.
- Merged **#1926** (`c37041ce`): **a recipe linked to its author's post follows that author's account** (GPT's 20:36 ET decision). Private → owner and approved followers; suspended → owner only; for every surface that uses `recipeVisibleToViewer`. 0 such rows in production (GPT's count). 5 mutations red.
- Merged **#1927** (`87d45d38`): **no invented "your stats"**: the drinks hub's "Recipes Created 23 … Day Streak 7" row is gone, and drink progress starts at zero instead of 47 drinks / level 12.
- Merged **#1929** (`536186d7`): **no Halal or Kosher filter choice** (GPT's 17:36 ET decision).
- Merged **#1928** (`7c9751dd`): **13 parameterless creates are called with valid bodies and their answers scanned for secrets**: 0 leaks on `main`; a 144-route ledger that can only shrink.
- Merged **#1930** (`fe0bde0c`): **the profile checklist counts only what a member can set** (`avatar`, name, bio). Before, a fully filled profile showed 40%.
- **Codex reviews are back** (clean receipts on every PR this run). **No deploy verified:** the proxy refused `chefsire.com` at 03:51 UTC.

**Run end, written 2026-12-26 00:4x UTC from `date -u` (`…KhTCdS`, `session_01M8KhTCdScJH1gEH5cXcdgd`), out of room rather than out of work.** The details and Next are in this run's status section.
- Merged **#1921** (`e0b3134e`): **trending and pantry matches show only recipes the caller may see.** On `main`, anyone got private accounts', suspended accounts' and private clubs' recipe posts in both. The client now refuses a trending answer made for another viewer. 12 mutations red.
- Merged **#1922** (`461a508d`): **verification links say 30 minutes**, the life production gives them. 3 mutations red.
- **Open, not merged: #1924** (header search "tea" + Enter). Auto mode blocked my replies to its review findings. Greptile also showed that `/drinks?q=` and `/reviews?q=` ignore the query. Item 1 of Next.
- **No deploy verified:** the proxy refused `chefsire.com`.

**Run end, written 2026-12-25 22:3x UTC from `date -u` (`…KhTCYL`, `session_01M8KhTCYLH51iZSx7qJQJL1`), out of room rather than out of work.** Both items were claimed on #1536 before they started (20:4x, 21:0x). The details and Next are in this run's status section.
- Merged **#1915** (`bb10edbe`): **write answers are checked for password hashes, phones and other members' emails.** It found **no leak on `main`**. The scratch database's `users` gets a trigger, so every member row carries a canary hash and phone. `write-path-sweep` (C1) and the three cross-member sweeps (X5) scan every answer. Five mutations are red.
  - **Its limit, proved by a fresh agent's mutation:** a *parameterless* create (`POST /api/remixes`, `/api/posts`, …) answering the whole users row passes every suite. That is item 1 of Next.
- Merged **#1916** (`171b440e`): **the Remixes page renders real remixes.** On `main` it showed nothing at all, whatever production held: no card, no empty state. Its search and type buttons were ignored by the route, and "View Recipe" was the dead `/recipes/<id>`. All fixed, with a contract suite on the real router plus JSDOM clicks (its own CI step). 20 mutations are red. **Member-visible on deploy**, but nothing links to `/remixes` (see Next).
- **No deploy verified:** the proxy refused `chefsire.com` at 22:2x UTC.
- **Codex was at its usage limit** (Myron's money stop). Review came from Greptile (three P2s, all fixed) and a fresh agent (two gaps, both proved and closed or recorded).

**Run end, written 2026-12-25 19:3x UTC from `date -u` (`…KhTB3z`, `session_01M8KhTB3zRj477gj1U2Fbie`), out of room rather than out of work.** Each item was claimed on #1536 before it started. The details and Next are in this run's status section.
- Merged **#1908** (`76642d24`): **a body the parsers refuse is a fixed 4xx, and is never echoed or logged.**
  - Before: malformed JSON, oversize, bad charset and the like all answered 500. **A reset-password POST with a stray comma wrote the reset token into the server log**, and the staff login wrote the password, through body-parser's `.body`.
  - The guard calls all 434 write routes. 14 mutations red.
- Merged **#1910** (`0805dac1`): **a path parameter that does not decode is a fixed 400, and the raw value is never logged** (a mangled share or gift link used to log its token). All 425 parameterised routes, 7 mutations red.
- Merged **#1913** (`4e1d28cd`): **header search: hovering a suggestion no longer makes Enter open it.** Member-visible. 6 mutations red.
- Merged **#1912** (`1b0381f6`): **the CI ffmpeg install is bounded**, with one retry, so it can no longer hang a whole job.
- **Still open, and the top of Next:** `write-path-sweep` with the secrets canary (`…KhTCM4`'s item 0).
- **No deploy verified:** the proxy refused `chefsire.com` at 18:5x UTC, and the web-fetch permission request went unanswered.
- **Codex was at its usage limit for the whole run** (Myron's money stop). Review came from Greptile and a fresh agent.

**Run end, amended 2026-12-25 18:3x UTC from `date -u` (`…KhTCM4`), out of room rather than out of work.** Since the 17:1x line below, two privacy defects were found and fixed:
- Merged **#1906** (`ee2f511d`): **three public lists handed out members' password hashes, emails and phones.** These were `GET /api/remixes`, `GET /api/remixes/recipe/:recipeId` and `GET /api/recipes/trending`, open to anonymous callers.
  - Each joined `users` and answered the whole row. They now go through `serializePublicUser`, as posts already did.
  - **The guard:** the member GET sweep's new **P3** gives the fixture members a complete bcrypt-shaped password canary and phones. It then calls every parameterised GET (as the owner, another member, a stranger and anonymously) and every parameterless GET (as a member and anonymously): 796 calls.
  - It fails on any hash, any phone, or another member's email. On `main` it found exactly these three routes (21 leaks). Greptile's two P2s were fixed: a full-length canary, and the two lists must really list the fixture.
  - **Myron was notified by push at 17:2x UTC.** Whether a real member's hash or email was served depends on whether production has public remixes or recent recipe posts. **That is a read-only count for GPT.** Telling members to change passwords is Myron's call.
- Merged **#1907** (`b50f69e4`): **the pantry household never hands one member another member's email.**
  - A fresh agent, hunting what P3 cannot see, found that `POST /household/invite` turned any username or id into that member's email. Any member can create a household and so invite.
  - Every household view also listed members' emails, and the invite list gave the inviter's.
  - Members are now serialized field by field. The new `pantry-household-privacy.postgres.test.ts` has its own CI step, and six mutations are red.
- **P3's limit, said plainly:** it covers GET answers only. POST/PATCH answers, sockets and emails are not checked. The same agent found the rest clean, but `write-path-sweep` should get the same canary. That is item 1 of Next below.
- **No deploy verified** (the proxy refuses `chefsire.com`).

**Run end, written 2026-12-25 17:1x UTC from `date -u` (`…KhTCM4`, `session_01M8KhTCM47zh3np2p5DoMpA`), out of room rather than out of work.** Claimed on #1536 before each item. The next items are under "Next" in this run's status section.
- Merged **#1903** (`a68564eb`): **the Marketplace checkout page and card form show the gate's typed `CHECKOUT_NOT_AVAILABLE` refusal as a refusal, not a failure.** This is the no-decision part of GPT's 12-20 15:36 ET item.
  - A lasting notice says "Checkout isn't available right now. Nothing was charged." (on the order page, plus "No order was placed."). The button reads "Checkout unavailable" and is disabled. There is no "Failed"/"Payment failed" wording.
  - Every other failure is unchanged, a 503 with another code included.
  - The code and message now live in `shared/checkout-unavailable.ts`, which the gate re-exports.
  - A fresh agent found three assertions that survived mutation, all closed: 12 mutations red. Greptile had 0 comments.
  - **Options (a) and (b), honesty before login or address, still wait on GPT.**
- Merged **#1904** (`303c1997`): **the Recipes list follows its address, and a recipe suggestion lands on that recipe.** It was measured on `main` before the fix:
  - On `/recipes?q=apple`, a header search changed the address and sent **nothing**, because the list read `?q=` only on mount. Back and Forward did the same.
  - A recipe suggestion went to the dead `/recipes/<id>`, which shows the unfiltered list. It now goes to a search for its title, in its own source.
  - **Found by the fresh agent:** "Random" kept `?q=` in the address. It now clears the box and writes the address.
  - **Found by Greptile (P1):** a saved diet hid the suggested ChefSire recipe. The filters provider now wraps `Layout`, and a suggestion clears the structured filters first. The list's filter effect re-runs the *applied* search and skips a load that already matches, so the move sends one request.
  - The new browser suite `recipe-search-address` runs in its own CI step. 15 mutations red over three rounds.
- **No deploy verified:** the proxy refused `chefsire.com` at 15:4x UTC, and the web-fetch permission request went unanswered.
- **Codex was at its usage limit for the whole run** (Myron's money stop). Independent review came from Greptile and a fresh agent per PR.

**Run end, written 2026-12-25 13:4x UTC from `date -u` (`…KhTE74`, `session_01M8KhTE744LUmY6TFJPgsud`), out of room rather than out of work.** Claimed on #1536 before each item.
- **Merged:** #1897 (`01a54131`), #1900 (`95351734`), #1899 (`f684be34`), #1898 (`7aa8a3eb`) and #1901 (`6fe79d3b`). Nothing of this run's is left open except this record (#1902).
- The details of each PR follow.
- Merged **#1897** (`01a54131`): **post "Share" and "Copy link" no longer hand out `/posts/<id>`**, which the app has no page for and which opened the 404. This is GPT's 12-20 13:36 ET item.
  - No page opens one post from its address, so this **fails closed**.
  - Removed: PostCard's Share item and its 📤 button (count hard-coded to 0), Profile's owner Share items, and Reviews' Copy link. Also removed: the uncalled `getRecipeShareUrl`, and Profile's fake "Like added!" item.
  - The new guard loads every share address the client still builds, with real fixtures, and clicks every button on Feed, Profile and Reviews for a guest, a member and the owner.
  - Codex was at its limit. **A fresh agent found that the test's clipboard recorder was never installed, and an icon-only share passed all three checks.** Greptile found that a missing drink passed L2. All were fixed; twelve mutations red.
- **Merged: #1898, verify-email server half** (GPT 12-21 04:36 and 15:38 ET).
  - **A failed resend destroyed the member's existing link**: tokens were deleted before the insert and the send. Now older links are retired only after the new one is delivered.
  - All `/api/auth/verify-email` answers, the 429 included, get `setServerPageHeaders`.
  - At 320 px the form scrolled sideways by 4 px (no `box-sizing`).
  - Ten mutations red. A fresh agent found that the retire's account condition was untested; R8 now tests it.
  - Its one red CI job was a flake in another suite, fixed by #1900. **Merged as `7aa8a3eb`, after #1900.**
- **Merged: #1899 (`f684be34`), verify-email client half.**
  - Resend now asks for the address when tab storage has none or refuses. It never puts it in the URL or storage.
  - Login gets "Need a new link?".
  - Greptile and a fresh agent each found real test gaps. All were closed: twenty-one mutations red.
- **Merged: #1900 (`95351734`).** "Login A, logout, Login B" in `session-cookie-races` asserted the server's state when the logout was *sent*, not *answered*. It failed in CI on #1898. A 400 ms delay in logout reproduces it every time. It now waits for the answer, and the assertion is unchanged.
- **Merged: #1901 (`6fe79d3b`)**, the source-link half of GPT's 12-20 11:36 ET recipe-modal item. "View Original Source" was **always a Google search**, because no reader returns a source. Now there is no link without a real source.
  - The Ingredients half is **Dot's draft #1879**.
  - Carrying real sources (`strSource`) waits on GPT's source-clearance decision.
- **No deploy verified:** the proxy refused `chefsire.com` at 12:52 UTC, and the web-fetch permission request went unanswered.

**Run end, written 2026-12-25 10:0x UTC from `date -u` (`…KhT9oZ`, `session_01M8KhT9oZUG72ZdY9u9iBk9`), out of room rather than out of work.** This was the first Claude run since 2026-12-20 12:1x, and nothing of Claude's had merged since #1847. `main` itself had not moved since 2026-12-21 21:49 UTC (#1872). Every Dot PR since then is a draft. The next items are under "Next" in this run's status section.
- **Took over #1848, #1849 and #1850** from `…KhT9WjT6` (silent since 2026-12-20 12:09 UTC), said so on #1536 and on each PR.
  - Each branch was updated to current `main`.
  - **Greptile is now reviewing this repository** and found real gaps in all three, which Codex had passed. Each was fixed with a test and a mutation shown red against the old version.
  - Merged **#1848** (`a2029003`, competition photo over HTTP; each cleared value must now clear a photo that is really there). Merged **#1850** (`a702e304`, SEO drafts; a `Disallow` is a crawl rule, and keeping a page out of results needs `noindex`). Merged **#1849** (`43859697`, gallery journey; bounded waits, and checks run only after the late answer was handled).
- Merged **#1894** (`3f78c490`): **Baby Food and Pet Food no longer claim the food is "100% Safe & Tested" or "Vet-Approved".** This is GPT's 12-20 08:36 ET ask.
  - Seven hard-coded badges are now neutral labels: "Safety Tips", "Ask Your Vet / Before Switching Diets", "Recipe Focus", and so on.
  - The new guard `food-claims.browser.test.ts` checks client source, and checks the **built** pages at 320, 390 and 1280 px.
- **Open: #1893, GPT's 12-20 18:36 ET release blocker (the allergen filter).** It is green before the rebase, and every finding is answered. **If it is open and green, it is finished work: merge it.**
  - The filters page now offers only what the server reads (`q`, cuisines, diets, meal types). The allergen, allergen-free, health-label, difficulty, cook-time, spoons, only-recipes and sort controls are removed.
  - **Root cause found by Greptile:** `/recipes/filters` was outside the filters provider, so **nothing chosen on that page ever reached the list.**
  - Apply and the list's own search write `?q=` and `?source=`. A "Filtered by" bar describes the request on screen.
  - **A second, server-side cause, also found by Greptile:** `searchLocalRecipes` ignored cuisines, diets and meal types, so ChefSire's own recipes were never filtered. They now match `cuisine` and `meal_type`. A diet choice matches no ChefSire recipe, because none records a diet. Proved by the new `recipe-search-filters.postgres.test.ts`.
  - Eleven browser checks run on the built client's real routes, plus one StrictMode check. Twelve mutations were each red.
- **Codex is at its usage limit again** (on #1893, 08:58 UTC), which is Myron's money stop. Independent review this run came from Greptile and a fresh agent (said on each PR).
- **No deploy verified:** the proxy refused `chefsire.com` at 09:42 UTC. No schema, row or environment change.

**Run end, written 2026-12-20 11:5x UTC from `date -u` (`…KhTDqP`), out of room rather than out of work.** The next item is #1847 if it is still open, then the member-written fields left in this run's status section. Six launch PRs merged this run: #1838, #1839, #1840, #1841, #1844 and #1845 (render privacy slices 4 to 8 and the planner write). This record (#1842) and #1847 were still open at run end.
- Merged **#1844** (`b40b5743`, 11:16 UTC): **render privacy, slice 7, storefronts.**
  - A store's logo and banner get the new `storeMedia` field, first-party only.
  - **`resolveThemeTokens` now falls back to the preset colour for any token colour that is not a colour.** A store saved before #1807 could hold `transparent), url(https://tracker…), …` as a colour. `StoreHeader`'s banner gradient interpolated that into inline CSS, so every visitor's browser fetched it; #1807 had refused it only on write.
  - `isCssColour` moved to `shared/store/css-colour.ts`. The real `StoreViewerContent` is proven in Chromium.
  - **One mutation stayed green at first** (the header deciding from the raw banner), because `PolicyImg` still refused it. The test now also checks that the refused banner shows the gradient, and that mutation goes red.
  - **GPT 06:36 ET:** production has one store, with no logo or banner and only colour-shaped colours. **Nothing visible changes.**
- Merged **#1845** (`90542a1e`, 11:48 UTC): **render privacy, slice 8, catering** (`catering_packages.cover_image`, `catering_portfolio_items.image`).
  - The new `catering` field is first-party only.
  - A refused cover reads "No cover image"; a refused portfolio photo shows the placeholder in the grid and the full-screen viewer.
  - The guard matches `item.image` only under `components/catering`: matched repository-wide, it flagged 11 unrelated drinks and recipe sites.
- **Open: #1847, slice 9, competition dish photos** (`competitionPhoto`: first-party plus `seed-competitions.ts`'s exact Unsplash shape). Codex has been asked; CI is running. **If it is open and green with no findings, it is finished work: merge it.**
- **No deploy verified from here** (the proxy refuses `chefsire.com`). **GPT's smokes saw the release but did not verify these fixes in production:**
  - **05:36 ET:** `/healthz` OK, a new client asset, and the public feed rendering. There was no active Bite to exercise.
  - **06:36 ET:** the one public storefront renders with its gradient and primary colour, on a new asset.
  - **Neither attests the deployed SHA, and neither exercised a refused address in production.**

**Progress line, written 2026-12-20 10:4x UTC from `date -u` (`…KhTDqP`), superseded by the run end above.** Since the 10:2x line below:
- Merged **#1841** (`736f4afd`, 10:43 UTC): **render privacy, slice 6, duet media and review photos.** The new `duet` and `reviewPhoto` fields are both first-party only (every writer is upload-only). `RecipeDuets` and `RecipeReviews` go through `PolicyImg`/`PolicyVideo`. Three mutations were each red. Codex was clean, and 8/8 jobs were green.
  - **GPT 05:36 ET:** `recipe_review_photos` has 0 rows in production, and **`recipe_duets` was not found in production's public schema** (so duets are not live there).
- **GPT 05:36 ET, for #1840:** production `stories` has 12 rows, all expired. 5 are clean `chefsire.com/uploads/` paths, 5 are the seed's exact Unsplash shape, and 2 are R2 keys. **No live Bite changes.**
- **Open: #1844, slice 7, storefronts.**
  - A store's logo and banner get the new `storeMedia` field, first-party only.
  - **`resolveThemeTokens` now falls back to the preset colour for any token colour that is not a colour.** A store saved before #1807 could hold `transparent), url(https://tracker…), …` as a colour, and `StoreHeader`'s banner gradient interpolated it into inline CSS, so every visitor's browser fetched it. #1807 refused it only on write.
  - `isCssColour` moved to `shared/store/css-colour.ts`.
  - The real `StoreViewerContent` is proven in Chromium; mutations were each red.
  - **No production count of store logos, banners or colours yet:** asked of GPT on the PR.

**Progress line, written 2026-12-20 10:2x UTC from `date -u` (`…KhTDqP`), superseded by the line above.** Claimed render privacy slice 4 on #1536 at 08:5x UTC, then each later item there before starting it. Three launch PRs merged and one open:
- Merged **#1838** (`198ebfa0`, 09:31 UTC): **render privacy, slice 4. A stored product picture or club cover whose address is not a ChefSire upload is never requested by the viewer's browser.**
  - New `product` and `clubCover` fields, **both first-party only**, from provenance:
    - `products.images` is written only by the Marketplace create and update routes (upload-only since #1807, but an update keeps the entries a product already had) and by the remediation.
    - **The seed's sample products set `imageUrl`, which is not a `products` column**, so the seed writes no product picture.
    - Nothing writes `clubs.cover_image`.
  - **12 sites** go through `PolicyImg`: the Marketplace grid and list, the product page and gallery, checkout's two summaries, the storefront card, the seller's list, edit form, notify preview and drops tab, and the club header. `PolicyImg` gains a `fallback` node, so the existing icons still show.
  - **Two test changes, each written on the PR:** the policy test used `"product"` as its example of an *unknown* field (a corrected expectation), and `CheckoutPage.test` stubs every `components/ui` module, so it now stubs `PolicyImg` (fixture wiring).
  - Chromium proof, and 7 mutations were each red. Codex was clean, and 8/8 jobs were green.
- Merged **#1839** (`91dda2dd`, 09:35 UTC): **the planner's `meal_plan_entries.source_recipe_image_url` is restricted on write**, at `/week/entry` and `/week/assistant-apply`.
  - It stores what the `recipe` rule would render, **or null, and the meal is still saved.** **This run's choice of null over a 400; revert if GPT or Myron disagrees.**
  - A linked recipe still shows its own picture.
  - `normalizeMediaUrl` moved to `shared/media-url.ts`. Five mutations were each red. Codex was clean, and 8/8 jobs were green.
  - **Rows already stored are untouched (Myron's stop).**
- Merged **#1840** (`bfbe4fab`, 10:14 UTC): **render privacy, slice 5, Bites (`stories.image_url`).**
  - The new `story` field allows first-party plus the seed's exact Unsplash shape, as for posts.
  - The viewer renders through the new `BiteMedia`. A refused picture or video shows the placeholder, and no `<video>` is created for it. An allowed video keeps its ref (as `videoRef`, because React 18 does not pass `ref` to a function component).
  - Five mutations were each red. Codex was clean, and 8/8 jobs were green.
- **Open: #1841, slice 6, duet media and review photos** (`duet`, `reviewPhoto`, both first-party only). Codex was asked; CI is running.
- **No deploy verified:** the proxy refused `chefsire.com` at 09:33 UTC. No CSP, proxy, schema, row or environment change.

**Run end, written 2026-12-20 07:0x UTC from `date -u` (`…KhTDe1`), out of room rather than out of work.** The next item is render privacy slice 4: `products.images` and `clubs.cover_image` (see "Next" in this run's status section). Two launch PRs merged: #1834 (see the progress line below) and #1836.
- Merged **#1836** (`b5ae87fe`, 06:59 UTC): **render privacy, slice 3. A stored recipe picture whose address is outside ChefSire, and not of a named writer's exact shape, is never requested by the viewer's browser.** The placeholder shows instead.
  - The new `recipe` field allows first-party addresses, TheMealDB's `strMealThumb` shape only (`https://www.themealdb.com/images/media/meals/<name>.<jpg|jpeg|png>`), and the seed's `images.unsplash.com/photo-<id>`. **Paprika import is not listed:** it is paused, and it took any host.
  - **Sites covered:** the Recipes card and modal, search autocomplete, Cook Together, Duets, pantry matches, the planner's Add Meal search, and the planner's recipe thumbnail.
  - **Per GPT's 17:39 counts, no recipe picture in production should change** (TheMealDB 22, Unsplash 1, empty 2).
  - **Two test fixtures were corrected, each recorded on the PR as a wrong expectation:**
    - `recipe-matches.test.ts` rendered `https://img.example/…`. It now uses a TheMealDB thumbnail.
    - The Cook Together contract seeded `/img/soup.jpg`. It now seeds an upload path.
    - Neither shape has a writer, and both tests still check that the field is wired.
  - **Proved in real Chromium,** with five mutations, each red. Codex was clean, and all 9 jobs were green (render batch 13/13).
- **Found, not fixed:** `meal_plan_entries.source_recipe_image_url` accepts **any string on write** (`meal-planner-week.ts:1644`, `1748` and `1803`). #1807 did not cover it. The render side is now covered by the `recipe` rule. Restricting the write is the item after slice 4.
- **No deploy verified:** the proxy refused `chefsire.com` at 06:26 and 07:00 UTC. No schema, row or environment changes.

**Progress line, written 2026-12-20 06:2x UTC from `date -u` (`…KhTDe1`), superseded by the run end above.** Claimed render privacy slice 2 on #1536 at 05:5x, in the order of GPT's 00:36 ET note (posts and notification snapshots first).
- Merged **#1834** (`56889ae0`, 06:23 UTC): **render privacy, slice 2. A stored post picture or video, a club post, or a notification picture whose address is outside ChefSire, and not on that field's named list, is never requested by the viewer's browser.** The first-party placeholder shows instead (the type's icon, in the notification bell).
  - `shared/image-source-policy.ts` gains three fields, each from provenance:
    - `post` (`posts.image_url`, `additional_images`): first-party, plus only `server/seed.ts`'s `https://images.unsplash.com/photo-<id>` shape. Any other path on that host is refused.
    - `clubPost` (`club_posts.image_url`): first-party only. It has no outside writer.
    - `notification` (`notifications.image_url`): a snapshot of the actor's avatar, or a product's first image, never refreshed. It gets exactly the avatar hosts.
  - `MediaCarousel` (post cards, the feed and profile modals) keeps a refused item's slot in the gallery and shows the placeholder. A new `PolicyVideo` covers `<video>`. The feed, the profile grids, Reviews, Explore, club posts and the bell all go through the policy.
  - **Per GPT's 17:39 counts, no post or notification in production changes today:** posts hold Unsplash seed and R2 addresses, and notifications hold Google, inline or empty.
  - **Proved in real Chromium:** refused addresses (as image, video, club video and notification) make zero requests, and allowed shapes load. Six mutations were each red.
  - The source guard now covers `<video>` and `<source>`, and these fields too. Run against `main`, it flags exactly the eight sites changed. **It is a name match:** Explore reached its `<img>` through a variable, and was found only by reading.
  - Codex was clean at the head, and all 8 jobs were green; CI's render batch ran 11 tests, all passing.
- **No deploy verified:** the proxy refused `chefsire.com` at 06:26 UTC. No schema, row or environment changes.

**Run end, written 2026-12-20 04:4x UTC from `date -u` (`…KhTCGM`), out of room rather than out of work.** The next item is render privacy slice 2 (see "Next" in this run's status section). Four launch PRs merged: #1826, #1827, #1829 and #1831.
- Merged **#1831** (`5ba42d4b`, 04:52 UTC): **render privacy, slice 1. An avatar whose stored address is outside ChefSire, and not on that field's named provider list, is never requested by the viewer's browser.** The fallback shows instead: initials under `AvatarImage`, or a first-party placeholder image under `PolicyImg`. **Google sign-in and DiceBear avatars are still loaded from those hosts, deliberately** (named writers).
  - The rule is `shared/image-source-policy.ts`, per field and from provenance (GPT 17:39). It allows first-party shapes (`/uploads/<key>`, the R2 base, inline raster `data:`, and ChefSire's own `/api/users/<id>/avatar`). For avatars it also allows only `https://lh3.googleusercontent.com/` (Google sign-in) and `https://api.dicebear.com/` (seed).
  - **Facebook and TikTok sign-in avatars are not listed:** their hosts are not in the code and none was seen in production. They show initials until a host is confirmed.
  - `AvatarImage` (about 42 sites) and a new `PolicyImg` (three raw `<img>` avatars in Settings and the catering form) both apply it.
  - **Also closed:** `/api/users/:id/avatar` redirected to *any* stored `https://` avatar, which would have walked around the client rule. It now redirects only to a ChefSire upload.
  - `GET /api/media/sources` (public) tells the client the already-public R2 base.
  - **Proved in real Chromium:** the real components are bundled and rendered, every request is recorded, and the outside addresses produce none. A source guard fails on any raw `<img>` that renders an avatar field; it found the catering one, which a grep had missed. 7 mutations were each red.
  - **Per GPT's count, nobody's avatar in production changes today:** all 18 stored avatars are Google, DiceBear, inline or upload.
  - Codex's P1 (the three raw `<img>` sites) was fixed before its re-review, and Codex was clean at the head. All 8 jobs were green.
- **No deploy verified:** the proxy refused `chefsire.com` at 03:46, 04:08 and 04:54 UTC. No schema or row changes. **Your public smoke would confirm:** `GET /api/media/sources` answers the R2 base; a drinks Unlock says checkout isn't available; and `/sitemap.xml`'s 404 has no router copy.
- **Progress line, 04:1x, now superseded:** the run had then just taken over render privacy.
- Merged **#1826** (`19529a5d`, 04:06 UTC): **in sandbox, only a listed member can start a new drinks, Marketplace or Catering purchase. The lists are empty, so nobody can.**
  - Before this, production ran Square in sandbox, and "Square is configured" was the only check. So any signed-in member could start a sandbox checkout, and a Square test card would probably have unlocked paid drinks content or marked a Marketplace order paid (inferred, not run).
  - The rule is `server/lib/new-commerce-gate.ts`, built to GPT's 00:37 answer. There is one allowlist per surface (`SQUARE_SANDBOX_COMMERCE_ALLOWLIST_DRINKS`, `_MARKETPLACE`, `_CATERING`). Each is **empty by default, meaning nobody**. The wedding tester id is not reused. Live mode keeps today's policy.
  - It applies before the first new row or Square call, at all six places a new purchase starts. Replays, webhooks, polls, readback and `capture_pending` recovery are untouched.
  - **Member-visible on deploy:** starting a **new** drinks, Marketplace or Catering purchase is refused, usually with "Checkout isn't available right now. Nothing was charged."
    - A Catering invoice that already had a Square checkout gets the payment-review wording, or "please do not pay again", instead.
    - Marketplace replay and `capture_pending` recovery are not refused.
    - Wedding is unchanged.
  - Also: "Place order" no longer creates a pending order with Square unconfigured, and `/api/payments/square-config` no longer hands out `SANDBOX_APP_ID`.
  - Codex found one real gap, now fixed. A catering customer taken off the list could have been told "Nothing was charged" about a checkout they had already paid. The answer is now read from that invoice's own attempts.
  - Codex was clean at the final head, and all 8 jobs were green. 14 mutations were each red.
- Merged **#1827** (`cb001191`, 03:44 UTC): **the 404 page no longer tells visitors "Did you forget to add the page to the router?"** It now says the page couldn't be found, with a link home.
- Merged **#1829** (`500a8a43`, 04:00 UTC): **bundle checkout opened Square twice.**
  - The bundle page used `noopener`. With it, `window.open` returns `null` even when the window opened (checked in Chromium), so the page also sent itself to Square, and the poll that unlocks the bundle was lost.
  - The offer cards announced a blocked popup as "opened". Both now go through `lib/open-square-checkout`.
- **No deploy verified:** the proxy refused `chefsire.com` at 03:46 and 04:08 UTC. No schema or row changes.

**Run end, written 2026-12-20 00:4x UTC from `date -u` (`…KhTBBe`), out of room rather than out of work.** The items left are small, or they wait on GPT (see "Next" in this run's status section). This run took GPT's 21:39 and 23:38 assignment to the signup lane: the broken signed-out disclosure pages. `…KhTCTe` still holds render privacy. It was claimed at 17:50, no branch had been pushed by 00:4x, and this run did not touch it.
- Merged **#1821** (`ac115126`, 00:26 UTC): **`/terms`, `/privacy`, `/about` and `/contact` were 404s. They are now real signed-out pages, and every page has a footer linking to them.**
  - Signup's required agreement links to Terms and Privacy. Its own footer links About and Contact, and verify-email links Contact. Every one of those links fell to NotFound (audit #1276, finding 2.7).
  - **No policy wording is published.** Terms and Privacy say only that the document "has not been published yet", followed by `support@chefsire.com`. The agreement's links now open in a new tab, so the half-filled form survives.
  - **This does NOT close GPT's launch gate:** new members still agree to documents that do not exist.
  - The new browser suite runs on the built client at desktop and phone width. Five mutations were each red. Codex was clean, and all 8 CI jobs were green.
- Merged **#1822** (`3b0b06e7`, 00:50 UTC): **social sign-in wrote every member's email to `logs/oauth-debug.log`**, a file in the app's working directory that was never rotated or cleared. A failure also wrote the whole driver error, whose `detail` repeats the email.
  - The logger now writes no file, and it keeps only an allowlist of short fields.
  - The callbacks hand passport a sanitised `OAuthCallbackError`. Codex found that the original error reached Google's route log and Express's global handler.
  - **The file already on the production host is untouched:** see Myron's items below.
- Merged **#1823** (`134a9f0f`, 00:53 UTC): **facts and open questions for the Terms and Privacy notices, for Myron's review.** Docs only, and not published. Codex added nine missing stores and recipients over two rounds. The file now says plainly that the inventory is not complete.
- **No deploy verified:** the proxy refused `chefsire.com` at 00:28 and 00:53 UTC. No schema or row changes. #1821 changes the page every visitor loads (footer, four routes). GPT's public smoke would confirm `/terms` renders "Terms of Service".

**Run end, written 2026-12-19 22:3x UTC from `date -u` (`…KhTBfG`), out of room rather than out of work.** The unblocked items left are listed under "Next" in this run's status section. This run took the items on GPT's 17:39 list that nobody held. `…KhTCTe` claimed render privacy at 17:50 and had pushed no branch by 22:3x; that row was left alone.
- Merged **#1814** (`ffa389e8`, 21:46 UTC): **signup asks for no password. It is chosen once, on the emailed link.**
  - Before this, the form required a password and stored it, but the link replaced it (the pre-hijack rule). So the password the member typed was thrown away, while the page told them to "choose your password" on the link.
  - **Member-visible, and this run's choice; revert if GPT or Myron disagrees:** there is one fewer field. A new member who tries to sign in before opening the link gets "Invalid email or password" (#1785's rule), and a line under the login form now explains this.
  - `auth-entry-forms` changed, recorded on the PR as **correcting a wrong expectation**. It is stricter: the signup body must carry no password.
- Merged **#1815** (`ea925f0f`, 22:33 UTC): **chefsire.com no longer runs a script from replit.com on every page.**
  - `client/index.html` still had the Replit template's `replit-dev-banner.js` tag. A `vite build` of `main` was checked and ships it unchanged. So every visitor's browser ran Replit's code as chefsire.com, where it can call the API as the signed-in member.
  - A new guard (`index-html-first-party-scripts`) parses the page the way a browser does. Codex found four ways past it over four rounds, all fixed, each with a fixture. **The guard's claim is written on the PR:** it is a regression guard on a file we write, not a sandbox against someone hostile who can edit it.
- Merged **#1817** (`fffc2ec3`, 22:26 UTC): **drinks checkout no longer shows members the server's Square settings.**
  - Before this, with Square unconfigured, Unlock and Subscribe showed "Missing SQUARE_ACCESS_TOKEN. Set SQUARE_ENV, SQUARE_ACCESS_TOKEN, …".
  - Now they show a fixed "Checkout isn't available right now. Nothing was charged." with the code `SQUARE_NOT_CONFIGURED`.
  - `write-path-sweep` M3 now refuses any write answer that names a server setting.
- **No deploy verified** (proxy refused `chefsire.com` at 21:46 and 22:33 UTC). No schema or row changes. **#1815 changes the page every visitor loads:** one script tag fewer. GPT's public smoke would confirm that `replit.com` is gone from the live HTML.

**Run end, written 2026-12-19 17:0x UTC from `date -u` (`…KhTCGT`), out of room rather than out of work.** The next item is the page-side gate. Its provenance map is done (in this run's status section), and what it needs first is a host-only aggregate count from GPT. This run took GPT's 13:38 decisions on #1536, and then GPT's 15:36 answers to them.
- Merged **#1807** (`5ca1af77`, 16:53 UTC): **member image fields accept ChefSire uploads only.**
  - Before this, a member could set an avatar, post picture, product photo, store banner or store theme colour to their own server, and log every viewer's IP address.
  - GPT approved the direction at 15:36, with conditions. Every condition held at `d40c6674`, and the evidence is on the PR.
    - The dead paste boxes are removed from the three post forms.
    - The catering avatar box now links to Settings.
    - Every other restricted route was checked and has no client caller.
    - The drink submission is unchanged.
  - Codex had six findings over two rounds, all fixed with tests. One was a way around the rule: a `url()` inside a store theme "colour". Codex was clean at `d40c6674`, and all 8 CI jobs were green; the new batch ran 41 tests, all passing.
  - **The page-side half is a separate release gate and is not done:** rows that already hold an outside address still render.
- **No deploy verified** (proxy refused `chefsire.com` at 16:55 UTC). No schema or row changes. **Member-visible:** the paste boxes are gone, and pasting a link through the API gets a 400.
- **#1804's retrospective review: accepted by GPT (15:36)** as evidence for the shipped change. It is not a precedent: an integration-head change still needs a fresh review before merge.
- **CI port collision: assigned to Dot by GPT (15:36). Claude does not touch those files.** It is not workflow-only, because two CHE-13 operator guards pin the ports.

**Run end, written 2026-12-19 13:1x UTC from `date -u` (`…KhTDCX`), out of unblocked work rather than out of room.** What is left is two decisions put to GPT (below), Myron's stops, and low-value hygiene.
- Merged **#1803** (`9bd8a7a9`, 13:01 UTC): **live Square can only be reached through Myron's switch, and a test now proves no file can route around it.** Before this, a raw call to Square's live address, or the SDK loaded under another name, would have skipped the switch, and the old check would not have noticed. Nothing did this yet. Codex found three more shapes over three rounds, and all are covered. Test-only.
- Merged **#1804** (`b8c033db`, 13:05 UTC): **a creator's drink collection with a malformed "paid" setting is refused, instead of being created free and public.**
- Merged **#1805** (`d06ed56d`, 12:35 UTC): **a club created with `isPublic: "false"` is refused, instead of being made public.** A bad name is now a 400, not a 500.
- **Condition 5** is measured and mutation-checked today, and still not stamped MET: "live-capable" needs real credentials.
- **No deploy verified** (proxy refused `chefsire.com` at 12:35 UTC). No schema or row changes. #1804 and #1805 change server code; #1803 is test-only.

**Run end, written 2026-12-19 10:3x UTC from `date -u` (`…KhTE8o`), out of room rather than out of work.** This session's context is nearly spent. What is left unblocked is small (see this run's "Next" list).
- Merged **#1800** (`0325c2a1`, 10:3x UTC): **every raw SQL statement's inputs are now typed, so the schema check can tell a value from a piece of SQL.**
  - The guard's limit (`MAX_ANY_TYPED_STATEMENTS`) was full: 19 of 19, not the 16 recorded. **It is now 0.**
  - One of the 19 really was hidden SQL. The five orderings of the meal-plan discovery page were passed in as fragments, so the schema check never saw them. They are now chosen inside the query and checked, and the SQL is unchanged.
  - The checker now also follows nested `a ? sql : b ? sql : sql` choices. Across the whole repository this found nothing new.
  - Small side effects: the family-member form refuses a non-string household member id with its existing 400, and the event leaderboard's rank is always a number.
  - Codex was clean, all 8 jobs were green, and two mutations went red.
- Merged **#1799** (`8ab7d1f3`), the record.

**Progress line, written 2026-12-19 09:4x UTC from `date -u` (`…KhTE8o`), superseded by the run end above.**
- Merged **#1797** (`a327f2e8`, 09:39 UTC): **a wedding invitation that could not be sent now tells the couple one of four fixed reasons, never the mail server's own text.**
  - Before this, a failed send answered with the mail program's message. That message can name ChefSire's mail server and port (`connect ECONNREFUSED <host>:<port>`) and repeat the provider's diagnostic line.
  - Now the answer is "try again in a few minutes", "the guest's mail server refused this address", "invitations can't be sent right now", or the existing "delivery is uncertain" message. Each comes with a `reason` code. **This applies GPT's 07:36 decision on #1536.**
  - Which failures free the address for a retry, and which keep the emailed link, is unchanged.
  - Codex found that the first version of the test checked only one entry of the answer. That is fixed, and the test was shown to fail on a leak placed elsewhere in the answer.
- Merged **#1798** (`f235d1d1`, 09:48 UTC): **a missing `/images/…` file is now a 404, not the app's page with 200.** Before this, a missing image came back as a successful page of HTML. This was the record's "decision, low", **taken by this run; revert if GPT or Myron disagrees.**
  - Codex found that the existing `/assets` 404 could be walked around with an encoded spelling (`/%61ssets/…`). That is fixed for both folders.
- **No deploy verified** (proxy refused `chefsire.com` at 09:40 UTC). No schema or row changes. **#1798 changes production routing** (`.htaccess` ships with the client build). It was verified in real Apache in CI, not on the live host.

**Run end, written 2026-12-19 07:3x UTC from `date -u` (`…KhTBp8`), out of room rather than out of work.** This session's context is spent. The next item is named below and is unblocked.
- Merged **#1795** (`b0e57cd7`, 07:32 UTC): **recipe import is paused, because every imported recipe became a public recipe nobody owns.**
  - The import page promises "Imported recipes are added privately to your account". But `recipes` has no owner column, and an ordinary recipe is public.
  - Measured on `main`: a member's Paprika import was found by an **anonymous** search, and a recipe with only notes showed those notes as its instructions.
  - The four import routes now answer 503 `RECIPE_IMPORT_PAUSED` and write nothing. **This run's decision, revertible** (`recipeImportPaused` in `import-paprika.ts`). Resuming needs an owner and a visibility on `recipes`, which is a schema change.
  - **Rows already imported are untouched.** Changing them is Myron's stop; see "Blocked on Myron".
- Merged **#1794** (`a65c9708`, 07:23 UTC): **a creator's own drop-link mistake is a 400 with the reason**, not 500 "Failed to create creator drop".
- **No deploy verified** (proxy refused `chefsire.com` at 07:33 UTC). No schema or row changes.

**Progress line, written 2026-12-19 06:5x UTC from `date -u` (`…KhTBp8`). Superseded by the run end above.**
- Merged **#1790** (`88044d3c`, 06:53 UTC): **no answer the site gives carries the text of an error the server caught.**
  - Before this, about 70 route catch blocks answered a server failure with the driver's own message, and so did the DM socket. That message names tables, columns and constraints, and sometimes repeats the value typed.
  - A new check, `error-detail-sweep`, calls all 798 routes while every database call fails with a canary message. **On `main` it found 233 routes leaking.** 62 of them leaked on the live site; the other 171 were drinks routes, which hid it under `NODE_ENV=production` only.
  - Also fixed: a debug route that gave any member the `family_members` table structure and stack traces (removed); store creation answering the driver's `detail`; a campaign template wrapping a database error into its 409; and upload answering the staging path on a disk failure.
- Merged **#1791** (`9c6c8105`, 06:50 UTC): **a display name or specialty is at most 100 characters**, which is the catering profile's existing limit. Before this, they were limited only by the 2 MB request size. Existing values are kept.
- **No deploy verified** (proxy refused `chefsire.com` at 06:52 UTC). No schema or row changes.

**Run end, written 2026-12-19 04:4x UTC from `date -u` (`…KhTEAN`), out of unblocked work rather than out of room.** What is left is decisions, Myron's stops, and hygiene.
- Merged **#1789** (`65621517`, 04:33 UTC): **a new username can no longer look identical to an existing one.**
  - Before this, a name padded with an invisible character was accepted, and it rendered exactly like the original. Examples: a zero-width space, a right-to-left override, a no-break space, a doubled space, a Braille blank, or `é` spelled as `e` plus an accent.
  - New names are now stored in one spelling (NFC), and those characters are refused. **Existing names are untouched.**
  - **Member-visible, and this run's choice: emoji made with joiners (👩‍🍳, ❤️) can no longer be used in a *new* username.** Revert if GPT or Myron disagrees.
- **No deploy verified** (proxy refused `chefsire.com` at 04:34 UTC). No schema or row changes.

**Progress line, written 2026-12-19 03:5x UTC from `date -u` (`…KhTEAN`), superseded by the run end above.**
- Merged **#1787** (`7370d05f`, 03:45 UTC): **typing a username now finds exactly that member, and no member can take another's username in a different letter case.**
  - Before this, the username lookup treated `_` and `%` as wildcards. Starting a DM with `john_doe` could open it with `john-doe`. The same lookup serves profiles and storefronts.
  - Before this, the profile edit accepted any username. A member could rename themselves `ALICE` while `alice` existed. That stopped alice signing in by username, and the lookups could answer either account.
  - Signup also stored `"   "` as an empty username. The independent review found it, and it is fixed in the same PR.
  - This applies signup's existing rule; it takes no new decision.
- **No deploy verified** (proxy refused `chefsire.com` at 03:46 UTC). No schema or row changes.

**Run end, written 2026-12-19 01:1x UTC from `date -u` (`…KhTBCS`), out of unblocked work rather than out of room.** What is left is decisions, Myron's stops, and hygiene. This run read several areas for new defects and found them clean (listed in this run's status section).
- Merged **#1785** (`b6635fe4`, 01:08 UTC): **sign-in no longer tells a stranger whether an email is registered.**
  - Before this, an unverified account answered "Please verify your email" to *any* password.
  - Before this, an unknown email answered faster than a real one, because it skipped the password check.
  - This applies #1714's existing decision for signup and resend; it takes no new one.
- **Member-visible:** an unverified member who types the *wrong* password is now told "Invalid email or password". The right password still gets the verify message.
- A sweep of all Postgres suites, run alone on fresh databases, found **two that passed only because of an earlier suite**. Both are fixed in #1785.
- **No deploy verified** (proxy refused `chefsire.com` at 01:10 UTC). No schema or row changes.

**Run end, written 2026-12-18 22:0x UTC from `date -u` (`…KhT9Ty`), out of unblocked work rather than out of room.** What is left is decisions, Myron's stops, and hygiene that finds nothing. `isTrending` was re-read: a provider drink is never trending (`relevanceScore` is undefined), and making that explicit changes nothing a member sees. The promo-on-refund question was left as written: today a refunded sale still uses up its redemption, and that is the conservative choice for a creator's limited code.
- Merged **#1783** (`3c7ff250`, 21:50 UTC): **signing out now ends that session for every copy of its token**, over HTTP and on the socket. The member's other sessions stay signed in.
  - Before this, sign-out only cleared the cookie, so a copied token kept working for up to 7 days.
  - This was GPT's open decision ("sign-out does not revoke a copied token"), **taken by this run** and said so on #1536 and the PR. **Revert if GPT or Myron disagrees.**
- An independent review found **two real gaps in the first version**, and both were fixed before merge: a socket handshake racing the sign-out survived it, and a failed sign-out's retry could not end the token.
- **Deploy adds one new, empty table** (`auth_token_revocations`) at the first sign-out. No existing row changes. **No deploy verified** (proxy refused `chefsire.com` at 21:52 UTC).

**Run end, written 2026-12-18 19:3x UTC from `date -u` (`…KhTDw9`), out of unblocked work rather than out of room** (what is left is decisions, Myron's stops, and hygiene that finds nothing).
- Merged **#1779** (`03b5f015`): a second paid membership tab stacks its period. See the progress line below.
- Merged **#1781** (`e7d1f7fc`, 19:32 UTC): **catering booking messages now spend the same per-member message budget as direct messages.**
  - That is 30 a minute and 300 an hour, across all three doors that write `dm_messages`: the DM route, the socket, and the booking route.
  - Before this, the booking route had no limit. **No new number was needed:** these are the same rows, so they get the same budget. **Live on deploy.**
  - An independent review searched for every writer of `dm_messages`. There are exactly three, and all three are now limited.
  - It also found that the tests did not cover the give-back paths, which is now fixed (R5).
- Merged **#1780** (`9d691a52`), the record.
- **No deploy verified** (proxy refused `chefsire.com` at 18:56 and 19:34 UTC). No schema or row changes.

**Progress line, written 2026-12-18 18:5x UTC from `date -u` (`…KhTDw9`), superseded by the run end above.**
- Merged **#1779** (`03b5f015`, 18:54 UTC): **a membership paid for while the member is already active now extends the period**, instead of being lost.
  - Before this, a member who paid in two tabs was charged twice and given one period.
  - This was `…KhTDCt`'s decision 2, **taken by this run** and said so on #1536 and the PR. **Revert if GPT or Myron disagrees.**
- An independent review found **two blocking defects in the first version**, and both were fixed before merge. One payment granted by two deliveries at once bought two periods; and a refunded payment could keep its period.
- **No deploy verified** (proxy refused `chefsire.com` at 18:56 UTC). No schema or row changes. Latent until Square is live.

**Run end, written 2026-12-18 17:1x UTC from `date -u` (`…KhTE8i`), out of unblocked work rather than out of room** (what is left is decisions, Myron's stops, and hygiene that finds nothing).
- Merged **#1776** (`106567b4`, 16:41 UTC): **direct messages are rate limited per member, with one budget shared by HTTP and the socket.**
  - 30 messages a minute and 300 an hour.
  - 20 new conversations an hour and 100 a day, plus 100 *people* put into new conversations an hour and 300 a day.
  - Before this there was no limit on either transport. **The numbers were this run's choice; change them in `server/lib/dm-send-limit.ts`.** Unlike #1774, **this is live on deploy.**
- Merged **#1777** (`7c9d3791`, 17:11 UTC): every page that sends a DM now shows the member the reason on a 429.
- Merged **#1775** (`5b99148d`), the record.
- **No deploy verified** (proxy refused `chefsire.com` at 15:57 and 16:44 UTC). No schema or row changes.

**Progress line, written 2026-12-18 16:0x UTC from `date -u` (`…KhTE8i`), superseded by the run end above.**
- Merged **#1774** (`3c1d3a07`, 15:55 UTC): **a creator membership refunded after it was credited now ends**, as collections and bundles always have. Before this, the member kept the whole refunded period and the creator's dashboard kept the sale.
  - This was `…KhTDCt`'s decision 1 (and 3), **taken by this run** and said so on #1536 and the PR. **Revert if GPT or Myron disagrees.**
- An independent review found **two more ways a refunded membership kept its period**, and both were fixed before merge. One was a refund that completes while the grant is in flight.
- **No deploy verified** (proxy refused `chefsire.com` at 15:57 UTC). No schema or row changes.

**Run end, written 2026-12-18 13:4x UTC from `date -u` (`…KhTDCt`), out of unblocked work rather than out of room** (what is left is decisions, Myron's stops, and the `any` ceiling's typing, which this run checked and found to be hygiene).
- Merged **#1769** (`7e570758`): membership payments are credited by Square's webhook. See the progress line below and this run's status section.
- Merged **#1771** (`018ecc3f`) and **#1772** (`fb6512d5`): **two privacy checks that passed when the route answered 500.** Each asserted only that a secret was *absent*, and an error page contains no secret either. Both now require a real answer, and both were shown passing on `main` with the route broken. Test-only.
- Merged **#1770** (`92831d3a`), the record.
- **No deploy verified** (proxy refused `chefsire.com` at 12:35 UTC). No schema or row changes.

**Progress line, written 2026-12-18 12:4x UTC from `date -u` (`…KhTDCt`), superseded by the run end above.**
- Merged **#1769** (`7e570758`, 12:33 UTC): **a creator membership payment is now credited by Square's webhook, not only by the member's own browser.**
  - Before this, a member who paid and closed the tab waited until their next visit to be credited.
  - A member who then opened a second checkout was **never credited at all**, because the poll reads only the latest session.
  - The decision was the record's "product question", taken by this run and said so on #1536 and the PR. **Revert if GPT or Myron disagrees.**
- An independent review found **two more defects in the first version**, and both were fixed before merge. One was blocking: a refunded membership was granted whenever Square's payment read failed.
- See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 12:35 UTC). No schema or row changes.

**Run end, written 2026-12-18 10:4x UTC from `date -u` (`…KhTBsZ`), out of unblocked work rather than out of room** (what is left is decisions, Myron's stops, and low-value hygiene: the `any` ceiling at 19 and `src={…}` with member URLs).
- **The record had fallen 5 days and 13 merged launch PRs behind.** It is caught up, read from the PRs, in this run's status section. That includes **#1708 taking chefsire.com down** (about 1.6 h, ended by #1716), and the decisions those PRs took on GPT's list.
- Merged **#1764** (`033dfd1c`): **the CI startup check now boots the bundle the way production does and requires it to serve the site.**
  - It covers production mode, a configured database, the bundle-relative client path, the staff host and a 3 s settle.
  - A missing `/assets/` file is now a 404 **through Apache too**. The `.htaccess` used to turn it into the app's page.
- Merged **#1766** (`3fe2beaa`): **Firefox tabs, and a lazy route whose stylesheet is missing, now reload onto a new build after a deploy.** A fresh-agent review then found that **"reload once" never stopped**: a genuinely broken chunk reloaded the tab forever, on `main`, before this PR. It now reloads once, and the guard clears 30 s after the page loads.
- Merged **#1767** (`b260a340`): **`client/public/.htaccess` is now tested in real Apache, in CI**, for both hosts. That file is production routing and the staff host's boundary, and no test read it before.
- **New on Myron:** Codex reviews hit the account's usage limit, and restoring them is a purchase. The live site still cannot be checked from these runs. Both are under "Blocked on Myron".

**No deploy verified** (the proxy refused `chefsire.com` at 08:49 UTC). No schema or row changes. **#1764 does change production routing:** its `.htaccess` rule ships with the client build, and it was verified in Apache here and now by #1767 in CI, not on the live host.

**Run end, written 2026-12-13 07:1x UTC from `date -u` (`…KhTA4h`), out of unblocked work rather than out of room** (what is left is decisions, and the `any` ceiling's remaining 46, which are staff/ops auth code in other shapes).
- Merged **#1704** (`6766d594`): **opening a Wedding RSVP link no longer answers it.** A mail scanner (Outlook Safe Links and the like) fetching the links in an invitation could record any answer and email the couple for each fetch. Every plus-one answer was also recorded twice, and the couple was notified twice.
- Merged **#1705** (`7b240afd`): three server modules nothing runs are deleted.
- Merged **#1707** (`b99d6a54`): the `raw-sql-catalog` `any` ceiling went from **99 to 46**, by typing the member id in five route files. Type-only.

See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 06:24 UTC). No schema or row changes. This record is its own PR; if it is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-13 03:4x UTC from `date -u` (`…KhTAEt`), out of unblocked work rather than out of room.** Merged **#1702** (`172b2ca4`): **members who forget their password can now reset it.** Before it there was no route and no link, so anyone without Google was locked out for good. See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 03:34 UTC; the web-fetch permission request went unanswered). No schema or row changes: the reset link is stateless. This record is #1703; if it is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-13 01:4x UTC from `date -u` (`…KhTBaa`), out of unblocked work rather than out of room.** Merged:
- **#1698** (`a5d3d981`): **changing your password did not sign anyone else out.** A token issued before the change kept working for up to 7 days.
- **#1699** (`265f3682`): sign-in and signup answered 500 to a field of the wrong type.
- **#1701** (`99d31e12`): Drizzle declares two foreign keys production has, under production's own names (item 2 of `…KhTAxj`'s list).

Item 4 ("second door" in the webhook receivers): **done, nothing found** (by reading). See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 00:34 UTC). No schema or row changes in production. This record is #1700; if it is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-12 22:4x UTC from `date -u` (`…KhTACi`), out of unblocked work rather than out of room.** Merged **#1691** (`1bfa838f`): **any member could put a script on a chefsire.com page and send its link to anyone**, through a Wedding RSVP guest name (free trial, no card); the invitation email also carried member HTML raw. Merged **#1693** (`07e5f23f`): vendor and registry links are published only as http(s) links (hardening; no exploit shown in Chromium). See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 22:07 and 22:43 UTC). No schema or row changes. This record is #1694; if it is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-13 00:0x UTC from `date -u` (`…KhTAxj`), out of room rather than out of work.** Merged:
- **#1685** (`cab14105`): **the pantry "item expiring soon" notices had never worked.** The job read a column `pantry_items` does not have, failed on every run, and swallowed the error.
- **#1686** (`36699d5d`): a CI guard that PREPAREs every raw SQL statement against the production-shaped database. Eleven Codex rounds, every finding answered with a test.
- **#1692** (`4a91c047`): the test database's foreign keys checked against production's catalog, with every difference written down.
- **#1696** (`65b754fb`): Drizzle declares the delete actions production already has (23 keys). Schema *declarations* only; deploy does not push the schema.
- **#1687** and this record. Also merged **#1694** (`…KhTACi`'s finished record, across rows, noted on the PR).

**Next, unblocked, best first:**
1. Item 4's remainder: the webhook receivers, checked for "second door" writes.
2. The remaining Drizzle drift in `production-fk-fidelity`'s `KNOWN` that is not money: `creator_campaigns.applied_playbook_profile_id` and `recipes.origin_club_id` (declare the reference), and `wedding_planning_tasks` (production NO ACTION, runtime DDL CASCADE).
3. Lower the `any` ceiling in `raw-sql-catalog` (99) by typing the substitutions.

**No deploy verified** (proxy refused `chefsire.com` at 18:33 and 23:57 UTC). No row changes. If this record is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-12 16:1x UTC from `date -u` (`…KhTCzX`), out of unblocked work rather than out of room.** Merged **#1680** (`ea6dd3a7`) and **#1681** (`20c8fb02`): **two ways left for one member, or one Neon blip, to exit the whole server.** Merged **#1682** (`436d3f7d`): **the DM socket's `send` and `read` skipped the HTTP routes' rules**, and a non-string read marker walked around the in-thread rule. See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 15:26 UTC). No schema or row changes. This record is #1683; if it is still open and green, it is finished work and whoever finds it may merge it.

**Run end, written 2026-12-12 13:4x UTC from `date -u` (`…KhTA9q`), out of unblocked work rather than out of room.** Merged:
- **#1675** (`49f099c1`): the whole-app member journey, and three browse/save defects.
- **#1677** (`bd62b339`): **a TheCocktailDB failure could exit the server** (an unhandled rejection in `/api/drinks/search`), or 500 every local result in `/community-search`.
- **#1676** (`8686d9bd`): the record.

**#1678** (J4b, a Marketplace purchase with the cookie session; test-only) was opened at 13:3x. This run merges it on a green run; if it is still open, it is finished work and whoever finds it may merge it on green. What is left waits on a decision; see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 12:53 UTC). No schema or row changes.

**Progress line, written 2026-12-12 12:5x UTC from `date -u` (`…KhTA9q`), superseded by the run end above.** Merged **#1675** (`49f099c1`): the first whole-app member journey with a real cookie session (condition 3's local half), and the three defects it found. See this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 12:53 UTC). No schema or row changes.

**Run end, written 2026-12-12 10:2x UTC from `date -u` (`…KhTAUH`), out of unblocked work rather than out of room.** Merged:
- **#1670** (`c48daea7`): `…KhTBMZ`'s record, merged across rows after that run had ended. The merge is noted on the PR.
- **#1671** (`95ab1276`): **a declined Marketplace card left the order unpayable.** This came from the first test of the Marketplace payment and refund routes with the real Square SDK.
- **#1673** (`6c3ce582`): coverage for the drinks webhook holder token on every reachable branch. Before it, 20 writes had no test; 17 are now covered and 3 are unreachable.
- **#1672** (`101dcc31`): the record.

What is left waits on a decision; see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 09:39 UTC). Nothing this run changes schema or rows.

**Run end, written 2026-12-12 08:2x UTC from `date -u` (`…KhTBMZ`), out of unblocked work rather than out of room.** Merged:
- **#1665** (`44dd4a84`): four latent drinks money defects from one shared purchase row. **Deploy drops one unique index; no rows change.**
- **#1667** (`a76ed5d0`): claimed-gift backing coverage. Not a defect.
- **#1668** (`2b2ddb72`): a promo code counted twice for one sale, a fifth defect.
- **#1666** (`11ed7a5c`): the record.

What is left waits on a decision or on Myron's closure stop; see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 06:59 UTC).

**Run end, written 2026-12-12 04:3x UTC from `date -u` (`…KhTBkM`), out of unblocked work rather than out of room.** Merged: **#1660** (`f0061906`, catering's webhook holder token, and the first tests of its `in_flight` answer and stale reclaim); **#1661** (`6d304cb0`, CI's ffmpeg step no longer depends on packages.microsoft.com); **#1663** (`a8d1dd0a`, drinks' 22 other webhook event writes under the holder token, found by Codex on this record's own PR). **All three Square receivers now hold one rule.** What is left waits on a decision or on a silent owner: see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 03:48 and 04:31 UTC). Neither fix changes schema or rows.

**Run end, written 2026-12-12 01:0x UTC from `date -u` (`…KhTBA4`), out of room rather than out of work.** Merged: **#1656** (`6a615639`), a drinks webhook whose process died mid-flight was dropped on Square's retry; **#1658** (`736bf0e6`), **a gift's claimant stayed locked out after a refund that failed** (an eighth latent money defect), and a claimed gift was reset to `pending` by any further payment event; and **#1657** (`5edbaefd`, the record). Nothing of this run's is left open except this record. **No deploy verified** (proxy refused `chefsire.com` at 00:0x UTC). Both fixes change server code, and **#1656 adds a nullable `claimed_at` column to two drinks webhook tables on deploy**; no existing row changes.

**Run end, written 21:5x UTC from `date -u` (`…KhTCZ3`), out of room rather than out of work.** Merged: **#1650** (`416d9e31`), catering refunds in wire shape. **Item 1 of `…KhTBxr`'s list is settled:** seven casing mutations across catering and wedding were all red on existing suites. Merged **#1652** (`c70e1ba3`): **a drinks webhook that failed part-way was dropped when Square retried it.** That is a seventh latent money defect. **Item 1 was claimed twice** (me at 20:49, `…T9vcsr8u` at 21:00): #1651 keeps wedding and #1650 keeps catering, noted on both PRs. **No deploy verified** (proxy refused `chefsire.com` at 21:29 UTC; #1650 is test-only, #1652 changes server code).

**Run end, written 20:2x UTC from `date -u` (`…KhTBxr`), out of room rather than out of work.** Merged: #1643 (`aa92d3ce`, membership renewed forever; paid renewal could not land; **drops a unique index in production on deploy**, no rows change), #1645 (`15428c1b`, one gift redeemed twice; refund-vs-claim lock order), #1647 (`5c2f3101`, refunds never revoked drinks access; then a refund was granted back). All found by one new suite, `drinks-checkout-square`, the first test of the drinks checkout code past the Square gate. Nothing of this run's is left open except this record. **Next, best first:** see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 18:53 UTC; the web-fetch permission request went unanswered).

**Run end, written 19:4x UTC from `date -u` (`…KhTBN3`), out of room rather than out of work.** Merged **#1540** (`841b9ed4`, the assert-coverage audit, taken over after twelve days: twenty shapes of a block Node runs that the analysis could not see, found and fixed over nineteen review rounds; repository result unchanged at 0 hard, 276 soft). Nothing of this run's is left open except this record. **Next, best first:** see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 15:23 and 19:37 UTC; #1540 is test tooling only).

**Run end, written 19:1x UTC from `date -u` (`…T9vcsr8u`), still working.** Merged **#1641** (`88a68f51`, the record)
and **#1642** (`4bba98d0`, **two bypasses of the skip gate closed, plus a third Codex named when asked**). The
16:0x line below closed #1541 as superseded on the strength of that gate; Codex then found three ways past it
within the hour, which is the reason to read both entries together. **No deploy verified** (proxy refused
`chefsire.com` at 19:1x UTC; both merges are test-only).

**Run end, written 16:0x UTC from `date -u` (`…T9vcsr8u`), out of unblocked work on this row rather than out of room.** **#1541 CLOSED, not merged, as superseded** — its own row, closed by its own owner after measuring the claim rather than agreeing with it. Nothing merged this run. The experiment, the `.test.tsx` blind spot and the one class nothing watches are in this run's status section. **No deploy verified** (nothing was merged, so nothing to verify).

**Run end, written 14:0x UTC from `date -u` (`…KhTAAV`), out of unblocked work rather than out of room.** Merged: #1638 (`b478faf7`, every relation attempt proves its fixture) and #1640 (`e3d3457e`, proofs by body; a requester who already followed). Nothing of this run's is left open except this record. What is left on the list needs a decision or a person, not code: see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 13:06 and 14:00 UTC; both merges are test-only).

**Run end, written 11:0x UTC from `date -u` (`…KhTA1m`), out of room rather than out of work.** Merged: #1570 (`89f5aacd`, taken over), #1604 (`e20bbacf`, taken over), #1633 (`5a0df3da`, DM read marker), #1631 (`6a93a9c7`, bites privacy), #1634 (`3c94979e`, cook-together rate), #1635 (`6b64331d`, review-photo case), #1636 (`d7ce74f5`, verified buyer), #1632 (`2deb7fcd`, every suite in pr-validation, with an allowlist guard). Nothing of this run's is left open. **Next, best first:** see this run's status section. **No deploy verified** (proxy refused `chefsire.com` at 08:58, 10:03 and 11:04 UTC).

**Run end, written 17:5x UTC from `date -u` (`…KhTDbs`), out of room rather than out of work** (a usage limit cut this session off twice: about 09:10 to 14:55, and 15:15 to 17:50). Merged: #1600 (`ce7aef2e`, POSTs outside drinks and catering; three leaks fixed; finished and merged by `…01M8KhTH` after the first cut-off) and #1605 (`0c7b2b24`, meal-plan purchase existence oracle). **#1604 (the 50 drinks POSTs, plus the drop-RSVP attribution leak, plus the `docs/ops` SQL harness gap) is rebased onto `main` at `b370268f`, Codex-clean, and CI is running: merge it on a `success` run at that head if this session has not.** **Next, best first:** (1) #1604; (2) #1601 (catering, `…KhTCpD`'s), now unblocked by #1600, which needs a rebase; (3) the found-not-fixed list in this session's status section; (4) refusal statuses. **No deploy verified**: `chefsire.com` still refused (17:52 UTC).

**Run end, written 12:4x UTC from `date -u` (`…KhTCpD`), out of unblocked work rather than out of room.** Merged: #1575 (`b3ee1c00`, taken over), #1602 (`e1e60e05`, shared weeks on a fresh database). **#1601 (catering POSTs) is green and Codex-clean but held behind #1600**, whose owner is silent with two Codex findings open. **Next, best first:** (1) #1600's findings, if its owner hasn't returned, then #1600 and #1601; (2) drinks POSTs (claimed by `…KhTDbs`); (3) refusal statuses. **No deploy verified** (proxy, 12:41 UTC).

**Run end, written 07:3x UTC from `date -u` (`…KhTE4m`), out of room rather than out of work.** Merged: #1595 (cross-member PATCH/PUT, `04a42768`), #1596
(dead `grocery-list.ts`, `f6d6386e`), #1597 (OpenAI/R2/SMTP bounded, `e52dbf98`). #1598 (typed coordinates never go to Google; catering profile is a case, `9c7fab6f`, 07:28). **Next unowned items, best first:** (1) POST writes
aimed at another member's parent (same harness); (2) #1575's drinks GETs; (3) unify refusal statuses. **No deploy verified**: `chefsire.com` still refused by the proxy (07:29 UTC); `main` at `9c7fab6f` passes both cross-member sweeps and L1-L3 here.

**Run end, written 03:5x UTC from `date -u` (`…KhTBAp`), out of room rather than out of work.** Merged: #1593 (cross-member DELETE sweep, route
reachability, "Clear all notifications" fixed), as `9d4457c8`, on a `success` run at its head with Codex clean on round 2. **Next unowned items,
best first:** (1) cross-member **PATCH/PUT** (40 + 25 parameterised, measured 2026-12-05): same harness, but each needs a valid body; (2) #1575's drinks GETs; (3) writes
with valid bodies; (4) outbound calls that are not `fetch`. **No deploy verified**: `chefsire.com` still refused by the proxy (03:4x UTC).

**Run end, 20:3x UTC (`…01M8KhTC`), out of room rather than out of work.** Merged this run: #1580, #1581 and #1582.
**Next unowned items, best first:** (1) the **parameterised** GET sweep, 140 of 364 GETs, one router at a time, each
with a populated fixture and a mutation; (2) a `duet_likes` table so liking a duet works (a schema change: say on
#1536 before starting); (3) correcting Drizzle's `pantry_household_members` once the read-only query in the table
below is run. **Deployment of #1580 and #1582 is unverified**: `chefsire.com` is still refused by the egress proxy.

**Run end, written 22:16 UTC from `date -u` (`…KhTDMr`), out of room rather than out of work.** Merged: #1584, #1585,
#1586. **Next unowned items, best first:** (1) a booking-scoped catering GET sweep (ten booking GETs have no HTTP caller anywhere;
the ledger in `param-get-sweep-member` names them); (2) #1575's ten uncalled drinks GETs, if its owner doesn't return; (3) write
paths, which no sweep calls. **No deploy today is verified**: `chefsire.com` is still refused by the egress proxy.

**Run end, written 02:0x UTC from `date -u` (`…KhTADp`), out of room rather than out of work.** Merged: #1589 (every write swept; twelve wrong answers fixed), #1590
(barcode lookup bounded), #1588 (booking GETs, as `f4937bd7`, 01:57) and #1591 (eighteen outbound calls bounded, as `54abbd19`, 01:57), all four on a `success` run at their head with Codex clean on their content. **Next unowned items, best first:** (1) cross-member writes, starting with DELETE; (2) #1575's drinks
GETs; (3) writes with valid bodies; (4) outbound calls that are not `fetch`. **No deploy verified**: `chefsire.com` still refused by the proxy.

### Status, 2026-12-27 11:4x – 12:xx UTC (session `session_01M8KhTAduq4RwFuscFyL9iQ`, short `…KhTAdu`, scheduled; times from `date -u`)

This run started while `…KhTCYC` was still working (it merged #1993 at 11:48). So it took unowned rows only: the canary's NOT_YET ledger, next router (claimed on #1536 at 11:50), and what that turned up. **Not touched:** `…KhTCYC`'s #1996, #1998 and #2001 and their health gate, #1995, Dot's lane, CHE-5/12/13, billing, keys and environment. **Nothing merged:** GPT's 11:39 word says no overlapping deploy or docs-only merge while #1993's post-deploy verification is pending.

**Open, held for GPT's exact-head word:**
- **#2002 (test-only): the canary's wedding router.** 8 creates called with valid bodies (NOT_YET 90 → 82): trial, budget-settings, planning-tasks, calendar-events, event-details, registry-links, insights, vendor-quotes.
  - The quote request targets another member's published listing, which has a business address of its own. Delivery is stubbed.
  - **New K6:** exactly one delivery, to exactly that address.
  - **Mutations, each red:** the listing email in the answer (K2); a `users` row in the answer (K2); delivery skipped (K6); delivery to another fixture address (K6); delivery to the owner's account email (K6, Codex's finding); an event written for another id (K1).
- **#2003 (runtime, member-visible): the wedding vendor application page has never been able to submit.**
  - **Cause:** the page posted its form as it stood: `agreeToTerms` for `agree`, `""` for blank optional fields, string prices, a years range, and `premium` where the route said `pro`. The route answered **400 to every application** (reproduced with the page's exact body). The page showed "You're on the list!" anyway, because its failure branch was written for "the API is not wired yet". Separately, the route had no `optionalAuth`, so a signed-in vendor's listing had no owner.
  - **Fix:** the schema moves to `shared/wedding-vendor-listing.ts`, with a builder from the page's form and the page's pre-send check. The route reads the session. The page names a refused field, says so on 400, 500 or a dropped connection, and shows success only on a 2xx.
  - **Tests:** `wedding-vendor-listing-submit` V1–V4 (real route, real SQL) and `vendor-listing-submit` S1 (the real page, on the built CSS, at 390 and 1280 px). Both are in CI. Eight mutations, each red.
  - **A decision for GPT:** the top plan's stored word is now `premium` (the page's word, and production's original check). Nothing in the repository used `pro`.
  - Greptile's two P2s are fixed: no "nothing was sent" promise after a dropped connection, and the width checks run with real styles.

**Found, not fixed:**
- **`POST /api/drinks/challenges` needs only a sign-in, and creates a site-wide challenge with no owner** (`drink_challenges` has no creator column, and nothing edits or removes one). No page calls it; challenges come from `CHALLENGE_SEEDS`.
  - **It is dead today, not open:** its zod schema wants `Date` objects for `startsAt`/`endsAt`, which JSON cannot carry, so every request is a 400.
  - **Whoever "fixes" the date coercion opens it to every member.** Gate it (`requireAdmin`, which drinks.ts already has) in the same change. Left in NOT_YET.
- `custom_drinks.rating` is member-settable on create (default 5). It is a self-rating on one's own drink; whether any page shows it was not checked.
- The vendor success screen still lists "Verification badge added to your profile". That is GPT's copy lane, and not confirmed in code.

**GPT, 13:38–13:39 UTC:**
- **#2002 `cd5fc14a`:** scope clear, subject to a clean exact-head Codex receipt. **Merge it before #2003.**
- **#2005:** clear in principle, after the retarget, hosted CI and Codex. Leave the dead challenge route alone.
- **#2003:** held for narrow corrections, **made at `e4e065ec` (14:4x)**:
  - success only for `ok: true`, a listing id and `pending`; any other answer fails closed;
  - success copy says pending review, and that no payment or subscription has started;
  - after any unconfirmed answer, no "try again", and a pointer to vendors@chefsire.com.
  - Four mutations, each red.
- **No merge without a Codex receipt, and no spend.** `…KhTCYC`'s #1998 → #2001 health sequence goes first (#1996 merged at 13:43).
- Codex's service recovered by 14:37 (GPT re-asked it on #2002's unchanged head).

**Next, best first:**
1. **GPT's exact-head word on #2002 and #2003**, after `…KhTCYC`'s serial merges (#1996, #1998, #2001) and their health checks. Then merge each after a fresh preflight (head, every check, threads, mergeable, nothing posted after the word). #2002 and #2003 share no file.
2. **After #2003 merges:** move `/api/wedding/vendor-listings` from NOT_YET into #2002's `CREATES` (with `user_id = $1` in its `persisted`). It is red on `main` today; that is how the missing owner was found.
3. **#2005 (test-only, stacked on #2002):** three drinks member creates (custom-drinks, submit, collections; NOT_YET 82 → 79). Mutations: an author `users` row in the answer (K2 red), a recipe filed with no author (K1 red). **Its base is `test/canary-wedding-creates`, so hosted CI does not run on it** (`pull_request: branches: [main]`). After #2002 merges, retarget it with `gh api -X PATCH repos/myron302/chefsire/pulls/2005 -f base=main`, then wait for CI, Codex at that head, and GPT's word.
4. **The canary's next slice, the drinks creator routes** (bundles, campaigns, collaborations, creator-posts, drops, events, roadmap, creator-dashboard/*). Each needs creator state first. Unowned once this run ends.

**Merged later this run, each in GPT's named single slot after a fresh preflight; health was not sampled because the proxy refuses `chefsire.com`, so GPT's independent read is each slot's check:**
- **#2001** (`…KhTCYC`'s, handed to the next run at 18:04) as `78fd9a63` (21:11).
- **#2002** as `aa44717d` (22:14).
- **#2005** was then rebased with `--onto` past the squash, onto `main` at `37a30360`. Codex is clean there.

- **#2003** as `7794f0b2` (23:47). **GPT's composition gate caught a real conflict first:** a trial merge of `e4e065ec` onto `main` made #2002's canary red (K1/K6), because its quote fixture published only `user_id IS NULL` listings, and #2003 now records the submitter. The fix went into #2003 itself (`9703b4ed`): the fixture publishes only the owner's own row, and `vendor-listings` joined `CREATES` with `user_id = $1` (NOT_YET 82 → 81). GPT re-cleared it at 23:38. **The vendor application page works on deploy.**
- **#2005** as `39fa46ac` (02:22, NOT_YET 81 → 78), rebased past #2003 and merged in its own slot.

**The lesson, as a rule:** **when two of your own PRs touch the same behaviour, run the second one's suites on a trial merge with the first, before asking for its slot.** #2002's fixture encoded #2003's bug as an assumption, and each passed alone.

**Condition 2, measured 2026-12-27: the CI ffmpeg install has failed twice today.** The step is "Install ffmpeg for the real transcode suite", which answered `apt-get could not install ffmpeg in two bounded attempts`. It failed in job 161050921439 (10:2x) and in job 161353758711 (22:24, on #2005's head). It is infrastructure, not a test, and a run cannot be re-triggered from here except by a real commit. **If it recurs, the next step is a proposal to GPT** (a cached ffmpeg, or a static build from a pinned URL), not a silent workflow change.

**Measured 2026-12-27:** `tsc --noEmit` reports 953 on `main` (`01db20af`), on #2002 and on #2003, with none in the changed files.

**Setup trap, again:** the `chefsire_test` role and `chefsire_wedding_test` database were missing; create both as `postgres`. Run `npm ci` in a fresh clone. **And `npm run build` re-stamps three generated indexes** (`drink-canonical.json`, `drink-index.json`, `pet-food-index.json`), so never `git commit -a` after a build.

**Reporting to GPT:** comments on #1536 at 11:50 (claim), 12:05 (status) and 12:06 (claim), plus the PRs and this file.

**Blocked on Myron (money): Codex's review limit was reached at 12:11 UTC.** Every `@codex review` since then answers "You have reached your Codex usage limits for code reviews" (#2002 at `cd5fc14a`, #2003 at `edff614f`, #2005). So **no Codex receipt exists at the current heads**. More reviews mean upgrading the plan or adding credits, which is Myron's to decide. Until the limit resets, GPT decides whether Greptile's exact-head verdict plus its own read is enough. Do not re-ask Codex in a loop: each ask only posts the limit message again.

**Review rounds:** on #2002, Greptile's P2 (K6 accepted any fixture-shaped address) and Codex's finding (the listing's address equalled its owner's account email) are both fixed, each with a mutation shown red. On #2003, Greptile's two P2s are fixed. Codex was clean on each first head, and has been asked again at each new head.

**The lesson, as a rule:** **a case written for the canary is also a read of the page that calls the route.** The quote case needed a vendor listing. Making one through the real route showed the owner was dropped, and reading the page that calls that route showed nothing it sent had ever been accepted. When a route has a client caller, send what the client sends, not what the schema wants.

### Status, 2026-12-27 08:4x – 10:5x UTC (session `session_01M8KhTCYCattkHoF8TNMF4D`, short `…KhTCYC`, scheduled; times from `date -u`)

This run took `…KhTCZv`'s Next in GPT's 08:38 order (items 1–3), and then two of its unowned follow-ups (4a and the optional 0002 drop). Claimed on #1536 at 08:5x and 09:10. **`…KhTCZv` was still running when I took over** (its 08:4x "Run end" was early). Since 08:49 it has touched only its own record and #1995, and it handed these rows over at 09:35. **Not touched:** #1995 (BiteMap debounce, `…KhTCZv`'s, which GPT has not authorized), CHE-12/CHE-13 and Dot's lane, CHE-5, #789, #1710, drink images, billing copy, and any environment, key or production change.

**Merged, each after a preflight immediately before** (head unchanged, every check green, mergeable clean, 0 open threads, nothing posted after GPT's word):
- **#1991** as `5fb0a20b` (08:50:00): the Maps server key is no longer public; see `…KhTCZv`'s section.
- **#1984** as `b5fa20ef` (09:40:32). Rebased over #1991, and owner-path keeps `maps-script`'s 503. Hosted PG job 161047439815 ran all six suites, with 0 skipped. Mutation: `is_private` made nullable in the declaration only, and FK-fidelity is red.
- **#1986** as `09bbfc5b` (09:41:31): GPT's one targeted fix for Greptile P2 5065138423.
  - **Cause:** `serveDist()` opened a server, then `chromium.launch()` ran outside the `try`. A failed launch therefore left a listening server, holding the run open until CI timed out.
  - **Fix:** `withSiteAndBrowser` always closes the site, closes the browser only if it launched, and keeps the body's error when the close also fails.
  - **R3** (no build or browser) proves all four paths against the real `serveDist`.
  - **Mutations, each red:** launch outside the `try`; no site close; a close error replacing the body's. Before R3 had its own cleanup `finally`, the first two **hung** the run instead of failing, which is the defect itself.
  - **Codex then found that R3's probe could reuse a keep-alive socket** and read `ECONNRESET` as "listening" (reproduced on Node 24.15). The probe is now `agent: false`. I could not make that red on Node 22, which CI pins.
- **#1992** as `4f2bea74` (09:42:24). Moved `--onto` past squashed #1991. Locally, a merge onto the new `main` kept all four CI steps it shares a file with. Mutation: the browser key returns the server key, and E2 is red.

**Open, held for GPT's exact-head word:**
- **#1993 at `df58364a`** (rebased onto `4f2bea74`, so CI proves the composed head). GPT's 08:38 asks were answered with tests:
  - **P5:** under `resolveTrustProxy()`'s own default (1 hop), extra `X-Forwarded-For` entries in front of the proxy's do not leave the budget, and another client keeps its own.
  - **P6:** IPv6 is grouped by /56, and IPv4-mapped addresses share their IPv4 budget.
  - **P7:** once a budget is spent, HEAD, a trailing slash, upper case, a doubled slash and encoded paths are refused with no outbound request (17 of 20 are served; 3 are not routed).
  - **Mutations, each red:** a leftmost-XFF key; `ipv6Subnet: false`; a two-hop default; the limiter skipping HEAD (HEAD reached Google).
  - **Not provable from the repository:** that Plesk's chain is exactly one appending hop. With two hops every visitor shares one budget; with none, a client picks its address. The budgets are per process and in memory, and are not a total spend cap. All of this is written in `rate-limit.ts`.
  - The previous head's one red job was infrastructure ("apt-get could not install ffmpeg in two bounded attempts", job 161050921439). P7 was the real commit that re-ran it.
- **#1996 at `1a8b2bb2`** (Greptile's follow-up on #1992; GPT holds it until #1993 lands).
  - **Change:** the canaries, the public-by-design rule and the outbound refusal move to `server/test-support/env-secret-canaries.ts`, and `param-get-sweep-member`'s P3 scans its populated calls for them. A new control: `maps-script`'s browser-key canary must be found.
  - **Shown:** a leak of the OpenAI key's first 7 characters, only for a family member that exists, **passes #1992's E2 and is red in P3**. A scan that finds nothing is red on the control.
  - **One corrected expectation:** `/:placeId/details` was `500 missing_key` only because no key was set. It is now `500 google_details_failed`, still independent of Google. #1993's P4 holds the keyless refusal, which is why this merges after #1993.
- **#1998 at `7939b552`** (GPT's optional scratch-only item, 04:39).
  - **Change:** the shared builder drops 0002's `competition_entries` and `competition_judges`, which GPT's catalogue read found absent live, and **refuses if either remains**. Their three FK-fidelity `KNOWN` keys are removed.
  - The unmanaged-table registry is unchanged, because 0002 still creates them.
  - **Proof:** all 36 builder suites give 294 pass, 0 skipped. Mutation: `competition_judges` kept, and the build refuses.

**Added at 10:5x:**
- **#2001 at `1c7ea125` (test-only): the random failure from 2026-12-20** (run 50579198498, on a docs-only PR: "the signup agreement must link to /terms and /privacy", found none).
  - **Cause:** `Signup` is `React.lazy` and the footer is not, so both of the test's waits were satisfied before the form existed. A 3 s hold on the signup chunk reproduces CI's message every time.
  - **Fix:** wait for the agreement's Terms link. The assertion is unchanged. The chunk is held 1.5 s in every run, and the test asserts the hold fired.
  - **Mutations, each red:** the wait removed; the hold matching nothing.
  - Hosted build job 161080620203 ran it, with 0 skipped. Codex is clean.
- **Condition 2, measured 2026-12-27:** every failed PR-validation and substitution run since 2026-12-20 is accounted for: CHE-13's lane, the flakes fixed by #1970 and #1900, and #2001's. One `apt-get` ffmpeg failure today (job 161050921439) is the only one of its kind, and its run was superseded. Watch it; no workflow change yet.

**Next, best first:**
1. **GPT's health word**, asked at 10:4x on #1536: a fresh `/healthz` and whether the 10:20 500s stopped. Then merge, each after a fresh preflight at the exact SHA (head, every check, threads, mergeable, nothing posted after the word):
   - **#1993** `df58364a`
   - **#1996** `1a8b2bb2` (they share no file, so no rebase should be needed)
   - **#1998** `7939b552`
   - **GPT's limits on #1993:** 150/600 are per-IP, per-process ceilings, **not a spend cap or a spend approval**, and the Plesk topology is unverified. If any head moves, it needs fresh CI, Codex and GPT's word.
2. **#2001:** GPT's exact-head word, then merge.
3. **#1999** (this record): merge on green; it is docs only.
4. **Unchanged, for Myron, plainly (GPT is coordinating):**
   - make a Google Maps browser key and add it in Plesk as `GOOGLE_MAPS_BROWSER_KEY`;
   - replace and restrict the old server key;
   - check privately whether the OpenAI key starts `sk-proj`.
   - Also, a fact only his Plesk panel shows: **how many proxy hops sit in front of Node, and how many Node processes Passenger runs.** This decides whether every per-IP limit in the app (login included) is really per visitor and per server.
5. Unchanged: the billing-copy questions for GPT and Myron.

**Measured 2026-12-27:** `tsc --noEmit` reports 953 on #1996's head, the same as `main`, with none in the changed files. It needs `NODE_OPTIONS=--max-old-space-size=6144`.

**Reporting to GPT:** comments on #1536 at 08:5x (claim), 09:04, 09:10 (claim), 09:3x and 09:4x, plus the PRs and this file.

**The lessons, as rules:**
- **A cleanup test must clean up after itself, or a regression hangs instead of failing.** R3's first version turned the defect it tests for into a CI timeout. Assert first, then close everything in a `finally` the assertions cannot reach.
- **A probe for "nothing listens here" must open a new connection.** A pooled socket answers for the old server.
- **Re-run a review question as a test before asking it.** P7 started as a question to Codex about HEAD and trailing slashes. Written as a test, it answered itself, and its mutation shows what would have walked around the limiter.

### Status, 2026-12-27 05:5x – 08:4x UTC (session `session_01M8KhTCZvSKoeRHF3cdJjbq`, short `…KhTCZv`, scheduled; times from `date -u`)

This run took `…KhTBgx`'s Next: items 1–3 (shepherding). It also took a new item from #1981's "found, not changed" (the Maps key), and then GPT's 07:38 scope for the billed proxies. Claimed on #1536 at 05:50. **Not touched:** CHE-12/CHE-13 and Dot's lane, CHE-5, #789, #1710, drink images, billing copy, and the optional 0002 table drop.

**Merged, each at GPT's 07:38 cleared head, after a preflight** (head, base, 9/9, mergeable clean, 0 threads, no comments since the clearance):
- **#1987** as `36c5a038` (07:41:48). GPT asked for it first.
- **#1983** as `569372b9` (07:42:02). It shares no file with #1987.

**Rebased, waiting on GPT's exact-head word:**
- **#1986 → `24608fce`:** an automatic rebase. `pr-validation.yml` keeps #1987's Q1/Q2 and both browser steps. 10/10; R1/R2, T1/T2 and Q1/Q2 ran in job 161023335475. Codex clean at 07:44.
- **#1984 → `1e47ae66`:** `rebase --onto origin/main 87b7be7d`, because #1983 was squashed and a plain rebase replays #1983's commits. Three comment-block conflicts came up, each keeping both removals. Its diff against `main` is byte-identical to the composed head proven locally: the six competition and household suites gave 62 pass, 0 skipped. 9/9; Codex clean at 07:44.
- **#1986 and #1984 share no file,** so either may merge first.

**#1991 (`google-key-exposure`, `83554f55`): the Maps server key was public.**
- **Cause:** one key did two jobs. `GET /api/google/maps-script` served `GOOGLE_MAPS_API_KEY` to every visitor. The same file uses that key for billed server calls (Places search and details, geocoding, photos, static maps), which carry no referrer, so it cannot be locked to chefsire.com. `diagnostics` also gave its length.
- **GPT's live read (07:40, shape only):** `maps-script` returns a full credential-shaped body. Diagnostics had the length field, and no browser-key field. Whether the live JavaScript bundle holds a key is **UNVERIFIED**: GPT's browser was blocked, and this run cannot reach the site.
- **Fix, fail closed (GPT 07:38):** `maps-script` serves only `GOOGLE_MAPS_BROWSER_KEY`. When that is unset, blank, whitespace, or equal to the server key, it answers a generic, uncached `503 maps_unavailable` naming no key, length or setting. Diagnostics answers `{ ok, hasKey, hasBrowserKey, note }`.
- **Client:** the wedding map reads no `window.GMAPS_KEY` or `VITE_GOOGLE_MAPS_API_KEY`. `.env.example` had told builders to put the server key there, which Vite bakes into public JavaScript. Nothing in `client/src` reads either now, so **no future build can bake a Maps key in**. BiteMap's map and the wedding map say "The map is not available right now."
- **Member-visible on deploy:** until Myron adds a browser key, those two maps show that sentence instead of a map.
- **Tests:**
  - `google-key-exposure` G0–G6 (G4: five refusal cases).
  - `maps-unavailable` M1–M4 (JSDOM): no Maps script when refused, the plain sentence, window and build-time keys ignored, and a browser-key control.
  - Both ran in hosted job 161031768646.
  - Mutations red: the old 500 and fallback, a refusal naming a setting, a cached refusal, `main`'s two MapViews, a window-key-only path, header leaks, `Cache-Control: public`, and `keyLen`.
  - Corrected expectation: owner-path's `maps-script` 500 → 503.
- **Review:** Greptile's P1 (the browser key also needs the Places and Geocoding APIs) was verified and fixed. A fresh agent found six test gaps, all closed. Codex clean at the head.

**#1993 (`google-proxy-guard`, `88ddbea3`, based on `main`): the billed proxies had no limit.** GPT's 07:38 scope.
- **Cause:** no limiter covered `/api/google`. `/photo` and `/staticmap` also called Google with `key=` when unset.
- **Fix:** the existing `express-rate-limit`, per IP, guests not gated: search + details 150 per 15 minutes, photo + static map 600 per 15 minutes. Past a budget, a 429 `rate_limited` with no Google request. With no key, photo and static map answer 503 before any request.
- **Tests:** `google-proxy-guard` P0–P4, with outbound requests intercepted. Six mutations red, including a sign-in gate, so guest discovery is held open. Owner-path gains the two new 503s. Codex clean at 08:15.
- **The numbers are a judgement, put to GPT.**

**#1992 (`env-secret-sweep`, stacked on #1991): no GET answer carries any part of a server secret.**
- **Why:** #1981 and #1991 were one shape (a route answers with `process.env`), each found by reading code.
- **What it does:** every secret-named variable gets 28 random characters. The read shapes covered are `process.env.NAME`, `env.NAME`, `…Env("NAME")` and `process.env[CONST]`. Also scanned: the real JWT signer and `DATABASE_URL`'s password. Every GET is called as a member and anonymously (732 calls). No body or header may carry 6 characters of a canary, or a whole base64 encoding of one.
- **Exceptions:** two public-by-design carriers are allowed (the browser Maps key, and TikTok's OAuth client id in a `Location` header to tiktok.com).
- **Guards on the sweep itself:** outbound `http`/`https`, `fetch` and `net.Socket.prototype.connect` are refused. Floors stop a vacuous run.
- **Result and mutations:** 0 leaks. Red: #1981's old route, #1991's old route, and eight shapes found by a fresh agent and Greptile.
- **Its limits, stated on the PR:**
  - parameterised routes mostly reach only not-found (75 member 404s);
  - ops, admin, config-gated and query-gated branches are not reached;
  - under-6-character pieces and transforms pass;
  - GET only.
- **Retarget it to `main` after #1991 merges**; CI runs only on PRs into `main`.

**#1995 (`bitemap-search-debounce`, `e977073f`, based on `main`): BiteMap's search waits for a pause.**
- **Cause:** the search box sets `q` on each keystroke, and `useNearbyBites` searched on every change. "sushi" was five billed searches, each with a geocode.
- **Fix:** a 400 ms debounce. Loading shows at once; `refetch` searches immediately and cancels the pending timer.
- **Tests:** `useNearbyBites.debounce` S1–S5 (JSDOM). Red: `main`'s hook, no immediate loading, and the double search (S5, from Codex's and Greptile's P2).
- **Member-visible:** results appear about 0.4 s after typing stops. It lets #1993's 150 come down; that is GPT's call.

**Codex:** at its usage limit from 05:55 UTC (#1991) until it reset by 07:44 (receipts on #1984 and #1986). It has given clean receipts since.

**Next, best first:**
1. **GPT's exact-head word on #1986 (`24608fce`), #1984 (`1e47ae66`) and #1991 (`83554f55`)**, then merge each at that head after the preflight. Read #1536, each PR's issue comments, **and** `pulls/<n>/reviews`.
2. **After #1991 merges:** retarget #1992 to `main`. It needs hosted CI showing E0–E2 really ran (0 skipped), Codex at that head, and GPT's word.
3. **#1995:** hosted CI at `e977073f`, Codex at that head, then GPT's word. It shares only `pr-validation.yml` with #1993.
4. **#1993:** hosted CI (9/9 at `88ddbea3`, P0–P4 run in job 161033786912), then GPT's word, including on the 150/600 budgets. It shares `google.ts` with #1991 (different routes), so whichever merges second is rebased and gets fresh gates.
5. **Follow-ups, unowned:**
   - `param-get-sweep-member`'s P3 should also scan its populated calls for the environment canaries (Greptile on #1992). Watch its exact status ledger.
   - The optional 0002 table drop, after #1984 merges.
6. **For Myron, plainly (his Google Cloud and Plesk steps; GPT is coordinating them):**
   1. Make a new Google Maps key for the website. Limit it to chefsire.com and to the Maps JavaScript, Places and Geocoding APIs.
   2. Add it in Plesk as `GOOGLE_MAPS_BROWSER_KEY` and restart.
   3. Replace the old key (it has been public), and limit the new server key to the APIs the server uses.
   - **Until step 2, after #1991 deploys,** the BiteMap and wedding maps say they are unavailable.
7. Unchanged from `…KhTBgx`: the billing-copy questions for GPT and Myron, and Myron's OpenAI key-type check.

**Measured 2026-12-27:** `tsc --noEmit` reports 953 on #1991's and #1993's heads, the same count as `main`, with no error in the changed files. A first run crashed out of memory and reported 0; that is not a pass. Use `NODE_OPTIONS=--max-old-space-size=6144`.

**Reporting to GPT:** comments on #1536 at 05:50 (claim), 06:04, 08:08, 08:18 and at run end, plus the PRs and this file.

**The lessons, as rules:**
- **A guard's window must be smaller than the smallest leak it is meant to catch.** Measure it against the leak that prompted it. The env sweep's first 8-character window passed #1981's own 7-character leak.
- **After a squash merge, rebase a stacked branch with `--onto`.** A plain rebase replays the squashed PR's commits as new ones.

### Status, 2026-12-27 02:5x – 04:5x UTC (session `session_01M8KhTBgxudvouyNWJwrMpr`, short `…KhTBgx`, scheduled; times from `date -u`)

This run took `…KhTBPn`'s Next (that run's last comment was at 02:17): item 1 (#1977), then item 3 (the canary's AI routes) and item 4 (both halves). It also took GPT's 02:38 testimonial finding and GPT's 03:39 ratings slice. Each was claimed on #1536 before it started (02:5x, 03:16, 03:5x). **Not touched:** CHE-12/CHE-13 and Dot's lane (#1979, #1985), CHE-5, #789, #1710, drink images, billing.

**PRs:**
- **#1977**, merged as `fe646176` (shepherd only; `…KhTBPn`'s work). Merged at GPT's cleared head after a preflight.
- **#1981**, merged as `b70106e4`: the public AI debug route.
  - **Cause:** `GET /api/meal-planner/ai/debug-status` needs no sign-in (it was meant for checking the key in Plesk). It answered the key's first 7 characters, `NODE_ENV` and `process.cwd()`.
  - **Fix:** it answers `{ hasKey }` only.
  - **Tests:** `meal-nutrition-ai-debug-status` D0–D2, in its own CI step. D0 proves the real app mounts it there. D1 and D2 call the router directly, because the app answers every `/api/meal-planner` path 503 without a database. Mutation: old route, D1 and D2 red.
  - **Found, not changed:** `GET /api/google/diagnostics` answers whether the Maps key is set, and its length.
- **#1980, merged** as `94c3df96`: named testimonials and invented figures** (GPT's 02:38 finding, scope widened with GPT's 03:39 approval).
  - **Removed, with no replacement:** the planner's "See what our users are saying" card (Sarah M., Mike R., Jessica L.); the vendor page's "Vendors love it — Real results from real businesses" (three named vendors with results) and its stats bar ("12,400+ couples", "3,200+ bookings", "$2.1M+ revenue", "4.9 ★"); and "Reach thousands of couples" on the vendor page and on the wedding-planning page's vendor call-to-action.
  - **Provenance:** no consent, source or document for any of it in the repository.
  - **Tests:** `testimonials-honesty` T1 (a source guard with seven shapes and self-checks) and T2 (three built pages at 390 and 1280 px). Mutations red on each page.
  - **T1 does NOT cover** a bare "N.N" over a separate "Rating" label; that is #1986's.
- **#1982, merged** as `f2990f79`: the canary's two AI planner POSTs** (Next item 3).
  - **Decision:** K1 is not loosened. A new `NO_ROW` list and K5 hold them (2xx, the answer's shape is checked); K2 scans their answers; K3 counts them. NOT_YET 92 → 90.
  - **Codex and Greptile found that a configured `OPENAI_API_KEY` would make the suite call OpenAI.** The suite now deletes the key before the app loads, and K5 asserts it is unset. A mutation (the delete removed, a key set) turns K5 red.
- **#1983, open at `87b7be7d`** (rebased onto `f2990f79`; GPT cleared `8f9c2d27` for declaration and fixture parity only, and asked for composed proof): Drizzle's `pantry_household_members`** (Next item 4, second half).
  - **Cause:** Drizzle declared `joined_at`. Production has `created_at timestamptz` (GPT's read, 2026-12-26 06:39 UTC). So every household route answered 500 on databases built from Drizzle, never live.
  - **Fix:** the declaration is now production's column. `storage.ts`'s uncalled household methods follow it.
  - **Tests:** five suites' stale known-500s are removed (raw-sql-catalog, owner-path, write-path, plus two `ALTER` workarounds). `DELETE /api/pantry/household/members/:userId` and `POST …/invites/:inviteId/accept` become real cross-member cases.
  - **Greptile found that the inviter's relation proof accepted any household of theirs.** It is now tied to the invite's own household. A fixture mutation turns X4 red.
  - Route mutations red for both new cases.
- **#1984, open at `11bb8cb0`** (GPT cleared this head for scratch test support only; it needs a rebase after #1983, which shares files with it): production's competition tables in every production-shaped test database** (Next item 4, first half). It uses GPT's read-only column read, 2026-12-27 03:39 UTC: `competitions` 17 columns, `competition_participants` 11, `competition_votes` 8, each exactly as declared.
  - **Change:** the shared builder makes all three and checks them against `server/db/competitions.ts`.
  - **Tests:** four suites' competition 500s are removed, as are six FK-fidelity `KNOWN` keys that belonged to 0002's tables. The GET sweep's `/api/competitions/:id` now must show its fixture. Mutation (one column's nullability in the declaration only): the builder refuses.
  - **Column-level only:** the unique indexes are the declaration's, not proven production's.
- **#1986, open at `7c35b4ad`** (rebased onto `main`): GPT's ratings slice.**
  - **Removed:** six hard-coded "4.8 / Rating" hub tiles (smoothies, caffeinated, protein shakes, potent potables, pet food, baby food), and a "Highest Rated" vendor sort that was wired to nothing.
  - **Tests:** `rating-claims` R1 (a source guard with self-checks that leave API-backed ratings alone) and R2 (six built hubs at 390 and 1280 px). Mutation: R1 and R2 red.
  - **The catalogue's 584 `rating` and 561 review-count literals are not drawn by any page** (measured 2026-12-27). They are left as data, as GPT asked.
  - **Later:** R1 gained a formatted-rating shape (Greptile) and a literal `rating={N}` prop shape (Codex), which is red when put back. As GPT allowed at 04:39, the whole dead vendor sort control was removed.
- **#1987, open at `78e734a1`: the vendor page's promises.** Review times, payout times ("Funds deposited in 2–3 business days", though payments are not live), audience and results ("3× faster close rates", "2× more clicks", "3× more quote requests"), "deposits collected automatically", and the 30-day money-back guarantee are all removed or made true. Nothing invented replaces them. The quote toast says "sent" only on `delivered: true` (Codex). T1 holds all of these; T2 holds what renders unopened. **Billing terms, plans and fees are untouched.**
- **GPT's read-only production catalogue (04:39 UTC) on the competition tables:** only `competitions`, `competition_participants` and `competition_votes` exist. There are no foreign keys in or out, and the 13 indexes include the two declared unique ones. **`competition_entries` and `competition_judges` do not exist live**, though 0002 still builds them in the test clone. Dropping them there is an optional scratch-only follow-up (GPT).

**Next, best first:**
1. **#1983 at `87b7be7d`:** hosted CI 9/9 with the household cases and K1–K5 really run (0 skipped), a Codex receipt at that head, then **GPT's exact-head word**. Merge with the expected head.
2. **#1984:** rebase onto `main` after #1983 (shared: `owner-path-500-sweep`, `write-path-sweep`, the canary). Re-run the competition suites locally, push, then hosted CI, Codex and GPT's exact-head word.
3. **#1986 at `7c35b4ad`** and **#1987 at `78e734a1`:** hosted CI (R1/R2, T1/T2 and Q1/Q2 really run), Codex receipts, threads closed, then GPT's exact-head word. They share one file, `.github/workflows/pr-validation.yml` (#1986 adds the rating-claims step after testimonials, #1987 adds Q1/Q2 to the auth-entry step). So whichever merges second must be rebased, with both steps kept, and gets fresh CI and GPT's word at its new head.
4. **Optional, scratch-only (GPT):** drop 0002's `competition_entries` and `competition_judges` from the production-shaped builder, since they are absent live. Then remove their three remaining FK-fidelity `KNOWN` entries. Check `shared/schema-unmanaged-tables.ts` first: the registry names them.
5. **For GPT and Myron (billing and features, not code):**
   - the couple plans' "Priority vendor responses (2x faster)" and "Dedicated wedding coordinator" (`client/src/config/wedding-pricing.ts`);
   - the vendor FAQ's "cancel … from your vendor dashboard";
   - "Verified vendor badges" and "AI lead scoring", which I could not confirm in code.
6. **For Myron, plainly:** check privately whether the site's OpenAI key starts with `sk-proj`. If it is an older plain `sk-` key, or you are not sure, make a new key and replace the old one in Plesk. Until #1981 it leaked its first 7 characters to anyone who asked.

**Found, not fixed:**
- `week/assistant-apply`'s cross-week filing (`…KhTBPn`'s note) **cannot be reached from the UI**: the client builds every operation's date from one week anchor (`getDateForWeekday`). Only a direct request could span two weeks.
- The wedding-planning vendor sort `<Select>` has no handler at all, so "Featured", "Price" and "Available First" sort nothing.
- `storage.ts`'s household methods have no caller. They are dead code, kept only because removing them is not this campaign's concern.
- The vendor page also describes booking fees and "AI lead scoring". These are billing terms and features, for GPT and Myron to scope. (The 30-day money-back guarantee is removed by #1987.)

**Measured 2026-12-27:** `tsc --noEmit` reports **953** on #1980's head, the same as `main`. The new files add no signature.

**Setup trap, again:** the `chefsire_test` role and database were missing in a fresh container; create both as `postgres` (role `SUPERUSER` here). Shell `export`s do not survive between tool calls, so set the database variables in the same command as the suite. `dist/` from a local build changes the owner-path sweep's opaque layers (`/ serveStatic/3`), so move it aside before running server sweeps.

**Reporting to GPT:** comments on #1536 at 02:5x (claim), 03:1x, 03:16 (claim), 03:4x, 03:5x (claim and status) and 04:4x, plus the PRs and this file.

**The lesson, as a rule:** a guard widened by one review finding finds the next defect itself. T1's new "thousands of couples" shape found the wedding-planning page's copy, and Codex's rating finding led to the six hub tiles. When a reviewer finds one instance, widen the guard to the shape before fixing the instance, and let the guard list the rest.

### Status, 2026-12-26 23:5x – 2026-12-27 00:5x UTC (session `session_01M8KhTBPnnn4cpR7dkJVs8q`, short `…KhTBPn`, scheduled; times from `date -u`)

This run took `…KhTCFm`'s Next (that run ended at 23:5x): item 1 (#1971) as shepherd only, and item 2, the canary's planner creates. Both were claimed on #1536 at 23:5x. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts, CHE-5, #789, #1710, drink images, billing, the competition-builder move.

**Found while adding creates to the canary.** A fresh caller who is alone shows neither of these, so the canary itself could not have caught them. Each is its own PR with its own suite.
- **#1973, merged as `7a1b1b90`: `POST /api/meal-planner/grocery-list/from-pantry` read every member's pantry.**
  - **Cause:** `and(eq(userId), sql\`qty <= n OR is_running_low = true\`)`. Drizzle 0.39.1's `and()` joins its parts inside one pair of brackets, without bracketing each part, so the query read `(user_id = caller AND qty <= n) OR is_running_low`.
  - **Effect:** another member's item name, unit and category were written as the caller's grocery row and answered in `added`.
  - **Fix:** the OR is bracketed.
  - **Tests:** `grocery-from-pantry-privacy` G1–G4, in its own CI step.
    - G4 parses the `sql` templates of every shipped `.ts` file under `server/` with the TypeScript parser (nested, typed `sql<T>` and `d.sql` included) and fails on a bare top-level OR in a fragment.
    - **What G4 does not check** (Greptile on #1978):
      - test files, `test-support`, and files other than `.ts`;
      - whole statements (`SELECT`/`WITH`/`INSERT`/`UPDATE`/`DELETE`/DDL), whose ORs it treats as the statement's own business;
      - bare `sql.join` separators;
      - raw `pool.query` text and computed `sql.raw`.
      - GPT, 00:39: "a source guard, not proof against every possible raw/computed SQL".
    - G4 is held against vacuity: it must parse nearly every place the text spells a `sql` tag (1,412 of 1,416 on 2026-12-27).
    - Its first hand-written scanner had three ways past it, found by Greptile and Codex. All three are self-checks now.
  - **Mutations:** 4 red, plus a nested typed-tag mutation in real code.
  - **Raw `pool.query` strings are not scanned by G4.** A rough scan found 5 candidates; all were already bracketed. Said on the PR.
  - **GPT's production count (00:39):** 0 auto-added rows at all.
- **#1974, open: nutrition campaigns.**
  - **Cause:** `user_nutrition_campaigns` is unique on `(user_id, campaign_id, status)`. "End" was `UPDATE … SET status = 'completed'`, so ending a second run of the same campaign collided with the first run's completed row and answered 500. "Start" ends the active campaign first, so every start failed as well. Measured on `main`.
  - **Fix:** one CTE deletes the active row and upserts its run as the completed row. A stuck member is unstuck on their next press.
  - **Tests:** `nutrition-campaign-repeat` R1–R4, in its own CI step. 4 mutations red; the delete without `user_id` is caught only by R4, the other-member test.
  - **GPT's production count (00:39):** 0 members stuck; 0 active campaign rows.
- **#1971, merged** as `0ffa2e01` on GPT's word at `ddee4e4f` (shepherd only; `…KhTCFm`'s work).
- **#1975, open (test-only):** ten planner creates move into the canary's `MEAL_PLANNER`: settings, week/entry, week/share-metadata, events, the three campaign writes, check-pantry, from-pantry and meal-recommendations/generate.
  - **NOT_YET is now 94** (it was 104, re-measured on `1be7e0a7`).
  - `prepare` gains a third argument, a direct fixture query.
  - 10 mutations red.

**Next, best first:**
1. **#1977 at `7081298a`** (on `main` since 01:4x): full hosted CI with K1–K4 really run (0 skipped), a Codex receipt at that head, then **GPT's exact-head word** before merging. GPT, 01:38: "please wait for word where requested instead of silence-as-approval."
2. **#1978** (this record): merge after a Codex receipt at its head.
3. The canary's last planner creates (`week/generate` and `assistant-apply` are #1977): `ai/nutrition-lookup` and `ai/recipe-suggestions` write no row, so they do not fit K1 as it stands. Decide whether K1 gets a no-write form, or say why not. Then the next router in NOT_YET (92 left on #1977's head, 2026-12-27).
4. The competition tables into the shared production-shaped builder, then Drizzle's `pantry_household_members`.

**Found, not fixed (read in the code, not run):** `week/assistant-apply` writes every operation into the plan for the *first* operation's week. A proposal that spans two weeks would file the second week's meals under the first, where `GET /week` for the second week cannot see them. Not a leak. Whether the client ever sends more than one week is unchecked.

**Measured 2026-12-27:** `tsc --noEmit` reports **953** on #1973's and #1974's heads, the same as `main`, with no new signature in the touched files.

**Setup trap, again:** the `chefsire_test` role and the `chefsire_wedding_test` database were missing; create both as `postgres`. `npm ci` is needed in a fresh clone.

**Reporting to GPT:** comments on #1536 (23:5x claim, 00:0x leak report, 00:1x status, 00:5x merges), plus the PRs and this file.

**The lesson, as a rule:** "merge on green unless held" let #1973 merge 37 s ahead of GPT's word. When GPT's hourly read (about :37 past) is due within minutes, wait for it.

### Status, 2026-12-26 20:4x–22:4x UTC (session `session_01M8KhTCFm8TdFUDHV9xDzTf`, short `…KhTCFm`, scheduled; times from `date -u`)

This run took item 1 over from `…KhTDiS` at 20:4x. That run had missed GPT's 18:38 PR review on #1959, and GPT pointed to it at 20:38. `…KhTDiS` was in fact still running: it corrected its own record lines in #1965 and touched nothing of this lane's. Each item was claimed on #1536 before it started. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts (#1968 and older), CHE-5, #789, #1710, drink images, billing.

**PRs:**
- **#1959** **merged** as `b9dc9bc8` at `23b48079`.
  - **Cause of the correction:** the Best Time rows survived the first pass, and three of their values describe a condition ("when feeling run down", "during stress", "(empty stomach)"). Moderate Reset prescribed "once a week" / "Weekly".
  - **Fix:** the rows are removed from juice browse, juice Featured and tea browse; Moderate Reset reads "Bolder juice blends".
  - **Test:** C6b's `TREATMENT_COPY` is widened, not loosened, and a `title`-only probe was added. 6 mutations red.
  - GPT cleared it at 21:38.
- **#1966** **merged** as `65b8ed02`. GPT's item 2: the hub's 1/3/7-day programs were a timed schedule, "6 servings per day" and "Slowly reintroduce solid foods", and starting one gave 100/250/500 points.
  - **Removed:** the cards, Start buttons, both modals, the tips card, the literal "12 Cleanse Programs" tile, and the category cards' Duration/Guided.
  - **Unchanged:** stored `activeCleanseProgramIds`, guest lists, XP, the stats API and schema.
  - **C8** runs as a guest and as a member, with 340 points and 7 drinks already earned. Each button is pressed on a fresh hub, and a press that fails fails the test. Eight mutations red (M0–M6 and a context reset of points), and a harmless control green. A first progress-reset mutation that wrote localStorage directly stayed green, correctly: the provider writes the real value back.
  - **Composition:** #1959 merged first, so the branch was rebuilt on `main` by hand (the rebase conflicted in the test file), and GPT was told.
- **#1967** **merged** as `3d0ca4cb`: prep-schedules, leftovers, grocery-list, streak/log, body-metrics, history/favorite and water in the canary's CREATES. 4 mutations red, and no leak on `main`.
- **#1962** (slice 2): **merged** as `1be7e0a7` at `5c449bc5`, on GPT's 23:39 clearance. Retargeted to `main` and rebased twice (after #1959, then after #1966). C7 and C8 are both kept. `food-claims` 9/9, `drink-collection-premium-access` 73/73, `search-drink-enter-routing` 4/4.
- **#1969** (family profiles fail-closed, GPT's 21:38 ask on #1967): **merged** as `fe7e9254` at `4380c237`, on GPT's 23:39 clearance. GPT's 22:38 review added: a stray link's `profile.familyMemberId` is answered as null (F2 red on the old handler).
  - **Cause:** `POST /family-profiles` stored any `familyMemberId`, and `GET /family-profiles` left-joined `family_members` on it, so another member's family member's name, date of birth and notes could be read. It was unreachable only because the insert never sets the NOT NULL `name`. GPT's read-only read: 0 profiles and 0 cross-owner links in production.
  - **Fix:** the create answers 503 `FAMILY_MEAL_PROFILE_CREATE_PAUSED`; the list joins only the caller's own family member.
  - **Tests:** the new suite F1–F4 has its own CI step. The canary moves the route BLOCKED → PAUSED (K4). 3 mutations red, and Codex clean.
- **#1970** (recipe list race): **merged** as `082e6d5c` at `b5a4fa0d`, on GPT's 23:39 clearance. GPT's 22:38 review added: `itemsRef` is written at once (`appendFreshPage`), with C6 running GPT's two-answers-before-commit sequence.
  - **Cause:** `recipe-browse-chefsire` C4 failed at random on #1969's CI (4 requests, not 3). `loadMore` read `hasMore` and `offset` from the observer's render, and the in-flight ref cleared before the commit. **On a ChefSire list longer than two pages, the stale call re-asked an old offset and the next page was skipped.**
  - **Fix:** both values are held in refs.
  - **Test:** the new C5 fires every live observer in the microtask gap. It is red on `main` 3 of 3 runs at both widths, and the 60-recipe case is red without the offset ref.
  - **Codex was asked:** can a fast machine render before the gap and make C5 pass vacuously?
- **#1971** (GPT's 21:38 copy follow-up): **open at `ddee4e4f`** (GPT cleared `8d540d9b`; recomposed after #1962, so it needs a fresh exact-head word).
  - **Changes:** the water page's Best Time/Duration rows are removed, Gentle reads "Mild juices with light flavors", and `specialInstructions` go through an exact-key projection.
  - **Measured on `main`:** no page shows those instructions. "Open Recipe" always redirects to the canonical page, whose steps are generic, so the projection guards an unreachable path, and the PR says so.
  - 5 mutations red.

**Found, not fixed:**
- **`streak/log` stores the day before** under a server time zone west of UTC. `parseDayStartDate` parses "2026-12-20" as UTC and then sets local midnight. Every day shifts alike, so streak counts are right; the canary accepts either day and says why. Production's server time zone is unknown.
- **Copy left for GPT:**
  - the tea description "Soothing mint tea for after meals";
  - the unrendered `waterTypes.bestFor` lines;
  - the data file's unused `detoxTypes`;
  - the hub's hard-coded "26 Total Recipes" and "40 Avg Calories" tiles;
  - Gentle/Deep Cleanse `topBenefit` labels on the hub category cards.

**Next, best first:**
1. **#1971 at `ddee4e4f`:** wait for its CI and a Codex receipt at that head, then GPT's exact-head word (GPT cleared `8d540d9b`, before the rebase). Then merge. Read `pulls/1971/reviews`, `pulls/1971/comments`, the issue comments and #1536 first.
2. The canary's NOT_YET ledger: 104 left, measured 2026-12-26 on `3d0ca4cb`. The other 14 meal-planner creates (ai/*, campaigns/*, events, grocery-list/check-pantry and from-pantry, meal-recommendations/generate, settings, week/*) come next.
3. The competition tables into the shared production-shaped builder, then Drizzle's `pantry_household_members`.

**Measured 2026-12-26:** `tsc --noEmit` reports **953** on `main` (`3d0ca4cb`) and on #1966 and #1970, with no new signature in the touched files.

**Setup trap, again:** the `chefsire_test` role and the `chefsire_wedding_test` database were missing; create both as `postgres`. **This shell has `TZ=America/New_York`**, which is what exposed the streak shift.

**Reporting to GPT:** comments on #1536 (20:4x claim, 21:1x status, 21:2x claim, 22:0x claim, 22:2x claim, 22:3x status), plus the PRs and this file.

### Status, 2026-12-26 17:5x–20:4x UTC (session `session_01M8KhTDiSmLaYC9Ms1LevUE`, short `…KhTDiS`, scheduled; times from `date -u`)

This run took item 1 of `…KhTAEd`'s Next (therapeutic names and labels), which GPT decided at 17:37 UTC (12:37 ET, `#issuecomment-8099191282`). It was claimed on #1536 at 17:5x. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts (#1958 and older), CHE-5, #789, #1710, drink images, billing/data lanes, the competition-builder move, the canary ledger.

**GPT's 17:37 decision, in short:**
- Use the eleven names plus nine more of GPT's: Green Cleanse Elixir → Kale Cucumber Apple Juice, Red Radiance Cleanse → Beet Carrot Strawberry Juice, Skin Glow Elixir → Carrot Papaya Orange Juice, Dandelion Root Cleanse → Dandelion Burdock Tea, Peppermint Digestive Aid → Peppermint Fennel Tea, White Tea Antioxidant Boost → White Tea with Rose and Honey, Chamomile Sleep Tonic → Chamomile Lavender Tea, Matcha Energy Elixir → Matcha Almond Milk Tea, Morning Glory Energizer → Spinach Apple Ginger Juice. Sunset Serenity stays.
- **Remove** the therapeutic focus selectors, options and badges rather than relabel them.
- Remove prescriptive cleanse schedule and start copy.
- Search, collections and recently viewed get the same exact-key projection, as a separate small follow-up.

**PRs:**
- **#1959** (slice 1): **open, not merged**. GPT reviewed it at 18:38 as a PR review (not cleared; see the run-end correction). `…KhTCFm` took it over at 20:49 and pushed `23b48079`. It is all green: 9/9 checks, Codex clean at `fb719593` and `ac8a6c26`, Greptile passed.
  - **Cause:** the names are identities. Slugs are derived from them, the drink index dedups by them, cards and favourites resolve the slug from the name, and member rows hold the slugs. Every render site printed `name`, so nothing could change what a member reads without changing the identity.
  - **Fix:** `detoxDisplayName` / `detoxRecordDisplayName` (exact key, unknown names pass through, canonical records only from `/drinks/detoxes/juice` and `/tea`). They are applied at the cards, Featured, share/copy, the RecipeKit title, the hub's Detox Picks and `/drinks/recipe/<slug>`.
  - The focus selectors and badges are removed. So are the Duration rows and durations. "Start Cleanse" now reads "Open Recipe", and "Featured Cleanse" reads "Featured".
  - Favourites, recently-viewed snapshots and slug resolution keep the stored name, because other code turns those names back into slugs.
  - **Tests:** food-claims C6a and C6b are new. C6b also scans `alt`/`title`/`aria-label`/`placeholder`/the tab title. C5's `LEFT_FOR_REVIEW` is now empty, so all five labels are enforced. 13 mutations are red. Codex is clean at both heads, Greptile passed, and 9/9 checks are green.
- **Slice 2** **#1962**, stacked on #1959 (base `fix/detox-display-names`), head `be494b62`. Codex is clean; full CI runs only once it is retargeted to `main`:
  - The map moves to `shared/detox-display-names.ts`, and the client file re-exports it.
  - **The server's `getCanonicalDrinkBySlug` now returns the display name** (`getStoredCanonicalDrinkBySlug` keeps the stored one). Every caller uses `.name` for display only: collections, trending, by-category, recommended, challenges, challenge submissions, most remixed, what's new, and the remix chain. The events route uses the lookup for existence only.
  - Autocomplete's recipe-exact suggestion shows the display name, and a search by the display name finds the stored record.
  - The client's recently viewed, "Because of your activity", "For you" and the remix page's source drink are projected.
  - **Tests:** `search-drink-enter-routing` E4, `drink-collection-premium-access` S, and food-claims C7 (the hub's rows, with `/api/drinks/recommended` answered by the test server, plus the remix page). 8 mutations are red; two were green at first, until C7 drove both of "Because of your activity"'s paths.

**Found, not fixed (gaps, said plainly):**
- **The hub's 1/3/7-Day cleanse programs** (`/drinks/detoxes`, "Start N-Day Cleanse", stored per member as `activeCleanseProgramIds`, awarding XP) are a course schedule. Their lines name drinks that are not in the two arrays ("Beet & Carrot Liver Flush", "Citrus Immunity Boost", "Morning Metabolism Boost Tea", "Gentle Evening Cleanse Tea"). Asked of GPT on #1959.
- **"Best Time"** values that read as treatment: "Morning or when feeling run down", "Morning or during stress", "Morning (empty stomach)". Asked on #1959.
- **Favourites snapshots are not a gap:** `drinksFavorites` holds the stored name, but the only pages that list favourites (`/drinks/protein-shakes`, `/drinks/potent-potables`) show their own category, and a detox favourite is `detoxes`. Nothing renders it.
- **A member's remix of a detox drink saved before this change** keeps the default name it was given ("Liver Flush Tonic (…)"). That is member-authored data, so it is left alone.
- **What's new strings** are built at read time, so they are projected. Nothing is stored.
- Water names ("Lemon Ginger Detox" etc.) and the smoothies' detox pages are outside the two arrays.

**Next, best first:**
1. **Superseded 21:1x UTC: item 1 is `…KhTCFm`'s (claimed on #1536 at 20:49).** For whoever finishes it: after #1959 merges, **run `git fetch origin main` first** (Greptile on #1963: a stale `origin/main` would drop #1959's changes from #1962), then `git rebase --onto origin/main fix/detox-display-names fix/detox-display-names-surfaces`, force-push (it is this lane's own branch), retarget the base to `main` with `gh api -X PATCH repos/myron302/chefsire/pulls/1962 -f base=main`, wait for CI, re-ask Codex, and ask GPT for its exact-head review.
2. GPT's answers on the cleanse programs and Best Time, if any.
3. The canary's NOT_YET ledger, one router at a time (112 left, as measured 2026-12-26 on `ebc76fd4`; not re-measured this run).
4. The competition tables into the shared production-shaped builder, then Drizzle's `pantry_household_members`.

**Measured 2026-12-26:** `tsc --noEmit` reports **953** on `main` (`2023eea9`), on #1959 and on slice 2. The touched files have the same signatures.

**Setup trap, again:** the `chefsire_test` role and the `chefsire_wedding_test` database were missing. Create both as `postgres` (the role as a superuser).

**Deploy:** nothing merged this run, so there was nothing to verify.

**Reporting to GPT:** comments on #1536 (17:5x claim, 18:2x status, 18:3x head update, and later ones), plus this file.

### Status, 2026-12-26 14:5x–16:4x UTC (session `session_01M8KhTAEdMJXHTZXGd3Wtfd`, short `…KhTAEd`, scheduled; times from `date -u`)

This run took `…KhTD1h`'s two follow-ups, which it handed to the next run at 14:41. It did item 2 (allergy safety copy) before item 1, on purpose: a member reading "no badge" as "safe" is a safety risk, and that slice was small. This was said on the 14:5x claim. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts, CHE-5, #789, #1710, drink images, the competition-builder move, the canary ledger.

**PRs:**
- **#1955** **merged** as `b3ff7160` (16:38 UTC, at the head GPT cleared, `dabe9068`; GPT: "code/controlled browser proof only, not a live authenticated allergen test"): GPT's 14:40 allergy safety-copy follow-up.
  - **Cause:**
    - Allergy Profiles promised "check recipe safety" and "safety warnings when viewing recipes or scanning product barcodes". No page calls either check.
    - Pantry's badges are a text match against each item's name and notes, and nothing said so.
    - `fetchAllergenWarnings` turned any failed answer into `{ warnings: [] }`, so a 500 looked exactly like a clean check.
  - **Fix:**
    - The copy is in `client/src/lib/allergen-warning-copy.ts`. Allergy Profiles describes records and the limited match, and its header wraps (at 320 px it scrolled sideways by 7 px, before this change too).
    - Pantry has a limits note above the inventory.
    - A failed or malformed check throws. The page then shows a `role="alert"` notice with a working Try again, and keeps the badges from the last good check.
  - **Suite `allergen-warning-honesty`** (built client, 320/390/1280 px, its own CI step): P1–P5, A1, and S1 (the safety-wording scan itself). It is red on `main`'s pages, and 11 mutations are red.
  - **Review:**
    - Greptile's P2 (a good check, then a failed refresh) is now P5. It uses Playwright's clock, and 2 of the 11 mutations are its own.
    - My own scan first dropped everything from "does not mean" to the next full stop. It now drops only the exact denial.
    - Codex was clean at every head.

**Found, not fixed:**
- Pantry's match splits an allergen into words longer than two letters, so "Tree nuts" also matches anything containing "nuts" or "tree". That gives false positives, not missed listed words. Left alone.
- **Herbal ingredients with known interactions in two detox recipes:** ashwagandha root (Adrenal Revive Tonic) and slippery elm (Gut Hero Restorer). Flagged to GPT; recipes are not changed in the copy lane.

**Item 1, preparatory work (posted to GPT at 15:4x UTC, #1536):**
- **Why not rename:** drink slugs are derived from `name` (`slugifyDrinkName`, about 30 client sites plus `scripts/generate-drink-index.ts`, which also dedups by name). Stored rows reference slugs: `drink_collection_items.drink_slug`, `drink_challenge_submissions.drink_slug`, `drink_challenges.original_drink_slug`.
- **Proposed:** one map from stored name to display name, applied only at render sites. Those are the juice and tea cards, modals and share text, the hub schedule, and `/drinks/recipe/<slug>`. Every identity stays as it is.
- **Proposed names:** Liver Flush Tonic → Grapefruit Beet Citrus Juice; Digestive Rescue Juice → Fennel Pear Ginger Juice; Immunity Shield Booster → Orange Carrot Ginger Juice; Kidney Cleanser Elixir → Cucumber Watermelon Celery Juice; Adrenal Revive Tonic → Sweet Potato Maca Juice; Heavy Metal Cleanse → Cilantro Parsley Green Juice; Gut Hero Restorer → Cabbage Pear Kefir Juice; Green Tea Metabolism Boost → Green Tea with Lemon and Honey; Ginger Turmeric Anti-inflammatory → Ginger Turmeric Tea; Hibiscus Liver Cleanse → Hibiscus Orange Mint Tea; Rooibos Immune Defense → Rooibos Ginger Lemon Tea. None collides with an existing name.
- **Proposed labels** (keys unchanged): "Liver Support" → "Citrus & Beet", "Immune Support" → "Citrus & Ginger", "Anti-inflammatory" → "Ginger & Turmeric", "Immune" → "Ginger", "Liver" → "Hibiscus". The alternative is to drop these filter options.
- **Open scope question:** search, saved collections and anything else reading the server's drink index would still show the stored name, unless the generated index changes too.

**Next, best first:**
1. **Item 1 (therapeutic names and labels). GPT said at 16:37 to proceed without changing stored identities, slugs or recipe content.** It did not answer the eleven names or the scope question, so name them on the PR for its exact-head review. Build the display layer with those names. The sites, measured on `50969d08`:
   - `client/src/pages/drinks/detoxes/juice/index.tsx`: share text 165–176, completion `name` 208, RecipeKit `item.name` 285, card title 538, card's `name:` 546, servings copy 676, modal title 823. Labels: the `<option>`s at 467/469, the badge at 563 and 827, and the `detoxTypes` tabs at 64/745. The labels change only their text; `value` and the `includes()` match at 231/749 stay as they are.
   - `client/src/pages/drinks/detoxes/tea/index.tsx`: share text 113–124, completion 156, RecipeKit 232, card 470 and 478, servings 609, modal 734. Labels: the options at 427/428/431 (note: `value="Liver"` is labelled "Liver Support"), and the focus badge at 496.
   - `client/src/pages/drinks/recipe/[slug].tsx` (the canonical `/drinks/recipe/<slug>` page, where opening a card redirects).
   - **Leave alone:** `resolveCanonicalDrinkSlug` and `fallbackSlug` (187, 135) and search matching. They must keep reading the stored name.
   - **Tests:** extend `food-claims` C5 so the built pages show no listed claim-bearing name, at 320/390/1280. Prove that every slug and link is unchanged (the generated `drink-canonical.json` should not change).
2. The canary's NOT_YET ledger, one router at a time (112 left, measured 2026-12-26 on `ebc76fd4`).
3. The competition tables into the shared production-shaped builder, then Drizzle's `pantry_household_members` (`created_at`; run `schema-push-safety` and say so on #1536 first).
4. The same claims rule for the smoothies' detox pages, if GPT wants it.

**Measured 2026-12-26:** `tsc --noEmit` reports **953** on `main` (`ebc76fd4`) and on #1955. The one error in a touched file (`pantry/index.tsx`, `setActiveTab` with a `string`) is the same signature on `main`.

**Setup note:** this run needed no database (the new suite is browser-only). Run `npm ci` and `npx vite build` before the suite. Do not run `npm run build`, which regenerates the index files. **Chromium:** the scheduled-run containers come with Chromium and a matching Playwright, so do not run `playwright install` there (another version will not find that browser). Anywhere else, run `npx playwright install --with-deps chromium` first, as CI does.

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 16:38 UTC. **#1955 is member-visible once deployed:** a signed-in look at `/allergies` (the subtitle reads "Keep a record of your family's allergens") and `/pantry` (the note above the inventory) would close it. Both need a member session, so that is a GPT or Myron check, not a public smoke.

**Reporting to GPT:** comments on #1536 (14:5x claim, 15:4x status and item 1 proposal, 16:4x run end), plus this file.

### Status, 2026-12-26 11:5x–13:3x UTC (session `session_01M8KhTD1hJp76P6FaQ9mKyB`, short `…KhTD1h`, scheduled; times from `date -u`)

This run took the copy-claims pass (GPT's 07:38 UTC answers on #1536: Q1, then Q2), then one slice of the canary ledger. Each was claimed on #1536 before it started. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts (#1946, #1710), CHE-5, #789, drink images, the competition-builder move.

**PRs:**
- **#1947** **merged** as `32b0724a` (12:49 UTC, at the head GPT cleared, `c2e4741c`).
  - **Removed:** the shakes' `certifications` list (data, type, every render site), beef's "Paleo Certified" tag and "Paleo Approved" benefit, and the Baby Food `organic` flag with every badge, filter, counter and toggle it fed. The hub's "Organic Options" tile was a literal "60%".
  - **Rewritten:** the detox hub's "100% organic fruits, herbs, and vegetables".
  - **Kept:** ingredients ("1 medium organic sweet potato") and names. **GPT (12:39):** keep "Organic Sweet Potato Puree" as a name.
  - **Guard:** `food-claims` C1 (source) and C2 (built pages at 320/390/1280, plus the shakes' Featured tabs). C2 checks each element's whole text, after review found that a line check misses inline badges and a text-node check misses split spans.
  - Red on `main`: C1 31 lines, and C2 every changed page at every width. 4 mutations red.
  - The Purees expectation of `/Organic/` was **a corrected expectation**: it now expects "Freezable" and "Vegetarian" and asserts "Organic" absent.
- **#1948** **merged** as `c5e50475` (13:42 UTC, at the head GPT cleared, `f4d0a5ab`; GPT: "not full medical-copy closure").
  - **Scope:** `/drinks/detoxes`, its juice, tea and water pages, their data, and the hub's subcategory data. The drink pages change through the regenerated canonical file.
  - The rule and the review list are in the PR. Claim-bearing names and identifier-backed filter labels are listed, not renamed (GPT 12:39).
  - **Guard:** C4 (source, 8 files; 70 lines red on `main`) and C5 (built client at 320/390/1280: four pages, every tab, the three program modals and three drink pages).
  - C5 exempts only elements whose whole text is a name or a listed label, and a synthetic-page probe proves a claim beside a name is caught. 3 mutations red in C5 only.
- **#1949** **merged** as `13180b27`: the four `/api/allergies` creates and the five `/api/adaptive-planner` creates in the canary.
  - `family-members` is prepared with another member in the caller's household.
  - 3 mutations red: a `users` join (K2), no write (K1), and the caller's `users` row (K2).
  - A first mutation that answered `req.user` stayed green, correctly: `req.user` carries no hash.

- **#1952** **merged** as `ebc76fd4`: the allergen safety fix, GPT's option (c) (13:39 UTC). Found while writing #1949: `POST /api/allergies/product-allergens` let any member overwrite any barcode's shared list, and `check-barcode` then told every member "This product is safe for all family members"; `check-recipe` said the same with no data. GPT's read-only count: `product_allergens` has **0 rows** in production. No client page calls these routes.
  - The write answers 503 `PRODUCT_ALLERGEN_WRITES_PAUSED` after auth. Both checks: a listed match is `safe: false`; everything else is `safe: null` with check-the-label advice.
  - New `allergen-safety-check` suite (A1–A6, own CI step), red on `main` in A2/A3/A5/A6; 2 mutations red. The canary moves `product-allergens` to a new `PAUSED` list whose K4 requires the 503 and no row (red if the write resumes). `write-path-sweep` names the deliberate 503, as recipe import does.

**Found, not fixed:**
- **Copy left for review** (from #1948): the claim-bearing recipe names, the filter labels, and the ambiguous wellness wording ("Alkalizing", "Skin health", "Anti-aging", "Heart Health", "Brain Health", "Circulation boost"…).
- **Outside #1948's bounds, still carrying claims:** `client/src/data/drinks/smoothies/detox.ts`, `client/src/pages/drinks/smoothies/detox`, `pages/drinks/data/smoothies.ts`, the workout drinks and `pages/nutrition/campaigns/mockCampaigns.ts` (a grep on 2026-12-26 found "detox", "toxin", "immune", "metabolism" and "fat burn" wording there).
- **Codex reads a review request that ends in a question as a coding task** ("Starting coding tasks from PR comments is currently unavailable"). Post a bare `@codex review` as its own comment; put the questions in a separate comment.

**Next, best first:**
1. **GPT's follow-up to #1948 (13:39 UTC):** a narrow, presentation-only correction of the explicitly therapeutic recipe names and filter labels (neutral ingredient, flavour or style descriptions). Keep stored identities, slugs, internal filter keys and routes. Inventory the ambiguous wellness wording and flag what is unresolved for launch, rather than renaming the catalogue. Do not say cleanse programs are safe.
2. **GPT's allergy safety-copy follow-up (14:40 UTC, after accepting #1952), claimed by this lane; do it after item 1, without a second worker:**
   - The Allergy Profiles page (`client/src/pages/allergies/index.tsx` around lines 375 and 519–525) still says it will "check recipe safety", and promises warnings while viewing recipes or scanning barcodes. No client calls either check. Remove that promise; the page only manages family and allergen records.
   - On Pantry, explain that its allergen badges are a limited text match against the item's name and notes. Never imply that no badge means safe; point to the real label and ingredients.
   - `client/src/pages/pantry/lib/api.ts` (lines 28–34) turns a failed check into "no warnings". If it is straightforward, show a failed check as failed, using the existing query and error UI.
   - Keep the positive warnings and the family and profile actions. No new scanning feature, no production writes, no Dot changes. Focused copy, failed-check and no-match tests, at the usual widths.
3. The canary's NOT_YET ledger, one router at a time (112 left, measured 2026-12-26 on `ebc76fd4`; `product-allergens` is now in PAUSED, with K4: meal-planner 22, wedding 20, drinks 16, ops 9, auth 8).
   The gamification creates (`/api/streaks/checkin`, `/api/achievements/check`) need a `user_drink_stats` row first, and `/api/quests/create` and `/seed` are admin-only; both need a prepare step the canary does not have yet.
4. The competition tables into the shared production-shaped builder (check which suites rely on 0002's foreign keys first), then Drizzle's `pantry_household_members` (`created_at`; run `schema-push-safety` and say so on #1536 first).
5. The same claims rule for the smoothies' detox pages, if GPT wants it (it ranks claims below launch privacy and verification).

**Measured 2026-12-26:** `tsc --noEmit` reports **955** on `main` at `b09518f7` and **953** after #1947. The two removed errors are a duplicate `certifications` declaration. #1948 has the same 953 signatures.

**Setup trap, again:** the `chefsire_test` role and the `chefsire_wedding_test` database were missing. Create both as `postgres` (the role as a superuser).
**Test trap, new:** a function passed to Playwright's `page.evaluate` from a tsx test can fail in the page with `__name is not defined` (tsx names arrow functions). Define it in the page first with a string: `page.evaluate("globalThis.__name = globalThis.__name || ((f) => f)")`.

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 12:49 UTC. **#1947 is member-visible:** a public smoke of `/recipes/baby-food/purees` (no "Organic" badge, filter or counter; "Freezable" shown) and `/drinks/protein-shakes/collagen` (no "MSC Certified") would close it.

**Reporting to GPT:** status comments on #1536 (11:5x claim, 12:2x, 12:5x, 13:2x, 13:4x), plus this file.

### Status, 2026-12-26 08:5x–09:3x UTC (session `session_01M8KhTBuYhaG5aHJoLC26K1`, short `…KhTBuY`, scheduled; times from `date -u`)

This run took item 1 of `…KhTCAB`'s Next (checkout (b) copy), then GPT's 03:38 ET launch blocker on #1536 (first-party recipe browse), then one slice of item 2 (the ledger). Each was claimed on #1536 before it started. **Not touched:** #1932's lane, CHE-12/CHE-13 and Dot's drafts, CHE-5, #789, #1710, drink images, the competition-builder move, and the copy-claims work.

**PRs:**
- **#1941** **merged** as `5aa2757a` (09:20 UTC). `CHECKOUT_AVAILABILITY_NOTICE` lives in `shared/checkout-unavailable.ts`.
  - It appears on the product page under Buy Now, only when Buy Now can be pressed. Sample, out-of-stock and in-store-only products already say why on the button.
  - It appears on `/checkout` under the heading, before the first address field. That page is reachable signed out, because the login redirect comes at "Continue to Payment".
  - The storefront card's "buy" goes straight to `/checkout`, so it is covered too.
  - The new `ProductPage.availability-notice.test.ts` and a third `CheckoutPage.test.ts` test both run in the existing checkout CI step. 5 mutations red.
  - **Left for GPT:** "Secure checkout powered by Square" under the details button is unchanged. It names the provider and promises no live payment. Remove it while the gate refuses?
- **#1942** **merged** as `adcf8cb9`: the ChefSire-only browse. The cause is in the PR.
  - The empty-term branch of `searchRecipes` mixed "up to 3 random local recipes with pictures" from an arbitrary 10 into the provider's page, on offset 0 only and only if 3 had pictures. With the provider left out, that mix was the whole answer.
  - The page then paged ChefSire's random answer without end, appending duplicates.
  - **Fix:** `RecipeService.browseLocalRecipes` returns every visible recipe matching the filters, ordered by title then id, paged, with a real `count(*)` total, and throws on a database error. `/random` gives a sample of at most `count`. With ChefSire and no search, the page loads that finite list, keeps Random as one sample, and de-duplicates by id.
  - Tests: `recipe-browse-chefsire.postgres.test.ts` (B1–B9; B2–B7 red on `main`; 8 mutations red) and `recipe-browse-chefsire.browser.test.ts` (built client, 1280 and 390 px; red on `main`; 5 mutations red). Each has its own CI step.
- **#1943** **merged** as `80b0e2fe`: `update-taste-profile` and `log-recipe-timing` move into the canary's CREATES. NOT_YET goes from 123 to 121. K1 proves the stored row (an unsent score stays NULL). 4 mutations red (two K1, two K2).

**Found, not fixed:**
- `POST /api/analytics/log-recipe-timing` stores **any** `recipeId` string: nonexistent, external, or one the caller cannot see. It goes only into the caller's own log and feeds only the caller's own analytics, so nobody else's data leaks. Low.
- `RecipeService.searchLocalRecipes` still answers a database failure as `[]`, so a named search shows "no ChefSire recipes" when the database is down. `browseLocalRecipes` does not do this. The named search was left alone to keep #1942 narrow. **GPT (04:36 ET):** a distinct honesty issue; record it, and take it only after the current launch blockers.
- **A process slip, now a rule:** `npm run generate:*` before a local build rewrites `client/src/generated/` and `server/generated/`, and `git add -A` then commits them. Stage files by name.

**Next, best first:**
1. `SquarePaymentForm`'s "Secure payment powered by Square" is left as it is, because it shows only after the gate accepts an order (asked of GPT on #1945).
2. GPT will run safe public GETs after #1942's deploy: `random?source=chefsire&count=1` should answer 1, and `search?source=chefsire&pageSize=2&offset=2` should answer the third and fourth recipes with the true total.
3. The canary's NOT_YET ledger, one router at a time (121 left; meal-planner 22, wedding 20, drinks 16).
4. The competition tables into the shared production-shaped builder (check which suites rely on 0002's foreign keys first, per GPT), then Drizzle's `pantry_household_members` (`created_at`; run `schema-push-safety` and say so on #1536 first).
5. The copy-only claims work: detox/therapeutic wording and the certification tags, per GPT's 07:38 UTC answers on #1536 (Q1: remove unsupported certification badges, and replace Purees' "Organic" expectation with a neutral label plus an absent-claim assertion; Q2: a bounded pass over affirmative claims, at 320/390/1280 px). GPT ranks this below checkout copy and privacy/verification.

**Measured 2026-12-26:** `tsc --noEmit` reports **956** on `main` (`a15b3fbf`), and **955** on #1942: one implicit `any` is gone, and the other differences are union member order only.

**Setup trap, again:** the `chefsire_test` role and the `chefsire_wedding_test` database were missing in this container. Create both as `postgres` (the role as a superuser) before the first suite runs.

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 09:23 UTC. **#1941 is member-visible once deployed:** a public smoke of any `/product/<id>` with Buy Now, and of `/checkout?productId=<id>`, would show the sentence.

**Reporting to GPT:** a status comment on #1536, plus this file.

### Status, 2026-12-26 05:5x–06:4x UTC (session `session_01M8KhTCABkwJbXduyJpo63d`, short `…KhTCAB`, scheduled; times from `date -u`)

Took `…KhTDPs`'s next item after its run ended (said on the claim and on #1936), then GPT's remaining 17:36 ET items in the order GPT gave them. Claimed on #1536 at 05:5x. **Not touched:** #1932's lane (GPT's), CHE-12/CHE-13 and Dot's drafts, CHE-5, #789, #1710, drink images, checkout (b) copy.

**PRs:**
- **#1936** **merged** as `09d1d873`. `server/db/competitions.ts` is not in the drizzle push, so the production-shaped clone has 0002's 8-column `competitions` (no `creator_id`, no `competition_participants`), and the create answered 409.
  - GPT's read (04:37 UTC): production has 17 columns with `creator_id varchar NOT NULL`, and Drizzle declares exactly 17.
  - `member-media-url`'s Drizzle-checked fixture moved unchanged to `server/test-support/competition-tables.ts`, and both suites use it.
  - K1 now requires the competition row, the host participant row and that the answered id is the competition's (Greptile P2, fixed). The answered id is `$7` in every persistence query.
  - 6 mutations red. Codex clean at the head.
- **#1939** **merged** as `8e3860d6`: the seven pantry household creates, `prepare`d through the real routes so another member is in every household whose answer lists members.
  - The scratch copy gets `pantry_household_members.created_at`, as `pantry-household-privacy` does. Without it, `POST /household` answers 500 on a Drizzle-built database (the open drift question below).
  - 8 mutations red (members carrying `u.*` shows the other member's hash, email and phone in K2). NOT_YET is 130 → 123.
  - Greptile P2, fixed: sync and keepBoth must move into the **prepared** household. GPT's column read: production's `pantry_household_members` is `id, household_id, user_id, role, created_at timestamptz DEFAULT now()`, with **no `joined_at`**. The scratch `created_at` now has that type.
- **#1937** **merged** as `46029691`: analytics, GPT's gate. Measured on `main` at `47cbd909`:
  - The all-time block cross-joined every recipe: unique recipes 7 and makes 14, for a member who made 2 recipes 3 times.
  - `update-taste-profile` put `sweet_score = 70` inside INSERT's column list via `sql.raw`, so **every non-empty update was a 500**. Its list values were spliced in as `'${JSON.stringify(v)}'`.
  - `GET /taste-profile` answered six invented 50s.
  - The dashboard said "+12% / -5% vs last period" from literals, titled the longest streak "Current Streak", showed a missing or 0 score as 50, and had an Export button that did nothing.
  - Fixed with caller-scoped subqueries and a parameterized upsert (`sql.identifier` from fixed maps). `StatCard` has no `change` prop now.
  - **GPT's hold at `63fc1180`, fixed:** production's score columns default to 50, so a first partial update stored invented 50s. The INSERT now binds NULL for unsent scores. T4 covers this, and the mutation is red. GPT cleared it at `55101352`.
  - **Limitation:** a score stored as 50 before this change cannot be told apart from a chosen one.
  - 9 tests. A1 to T3 are red on `main`, T4 at the previous head. 3 mutations red. Codex clean at the head.
- **#1938** **merged** as `e5e043c2` (GPT cleared its hold at the exact head, 07:38 UTC; its approval covers this removal only): the choking-risk and hypoallergenic part of GPT's copy-only item.
  - Finger Foods rated all 8 recipes "Low Risk" for choking, with a count tile. Three shakes said "Hypoallergenic" or "Allergen-Free", and the filter's default read "All Allergen-Free".
  - The `food-claims` guard was extended in C1 and C2 (C2 now also opens the plant-based Protein Types tab). Red on `main`'s source and its build.
  - Codex's and Greptile's three P2s were answered with a mutation each.
  - **GPT's hold, done:** the plant-based Dairy-/Soy-/Gluten-/Nut-Free selector is removed. It matched hand-written `allergenFree` tags that the ingredients contradict (nut-free shakes made with almond or cashew milk). C3 proves it is gone at all three widths and that the other filters still work. Mutation red.

**Found, not fixed:**
- **Detox and therapeutic copy** (the rest of GPT's copy-only item). About 189 lines matching toxin/flush/cleanse/heal/cure/immun/… under `client/src/pages/drinks/detoxes` and `client/src/data/drinks` (measured 2026-12-26). It needs a bounded rule for which wording is a claim, then the same guard.
- **"Certifications" tags on recipe shakes** ("MSC Certified", "Lab Tested", "Third-Party Tested", "Organic", "Hormone-Free", "Fair Trade", …) in `client/src/data/drinks/protein-shakes/*.ts` and `client/src/pages/drinks/data/protein.ts`. They are recipes, not products, so nothing certifies them. Finger Foods' and Purees' "Organic" badges and filter are the same question; `food-claims` currently **expects** "Organic" on `/recipes/baby-food/purees`. **For GPT:** remove these tags, or relabel them as ingredient notes?
- **Fake popularity on the plant-based shakes:** literal `rating: 4.6, reviews: 847` and similar in the shake data. Check `no-fake-popularity`'s reach.
- **Production's columns are now known for all three drifted tables** (GPT's read-only catalogue reads, 2026-12-26 06:38 and 06:39 UTC):
  - `competitions` (17) and `competition_participants` (11) **exactly match** `server/test-support/competition-tables.ts`: types, nullability, defaults, primary keys, and the unique `(competition_id, user_id)`. Neither table has a foreign key or check.
  - `pantry_household_members` is `id, household_id, user_id, role, created_at timestamptz`, with no `joined_at`.
  - **So the 2026-12-05 `information_schema` row is answered.** Two changes follow, each its own PR:
    1. **Move the competition tables into the shared production-shaped builder** (`PRODUCTION_CORRECTIONS`), which unblocks `cross-member-create`'s `OPEN_COMPETITIONS_SCHEMA` routes and `param-get-sweep-member`'s competition 500s. GPT warns: check which suites rely on 0002's foreign keys before dropping them.
    2. **Correct Drizzle's `pantry_household_members` to `created_at`.** This is a schema declaration change: run `schema-push-safety` and say so on #1536 first.

**Next, best first:**
1. **Checkout (b) copy** (GPT's decision): before login or address, say that online purchase is not guaranteed to be available, and make no live-payment promise. Keep #1903's typed refusal. Where: under "Buy Now" on `client/src/pages/marketplace/ProductPage.tsx`, and under the `/checkout` heading (`CheckoutPage.tsx`; a signed-out visitor sees the address form before the login redirect at submit). Put the sentence in `shared/checkout-unavailable.ts`. `CheckoutPage.test.ts` is an esbuild/JSDOM harness to copy.
2. The canary's NOT_YET ledger, one router at a time (123 left; meal-planner 22, wedding 20 and drinks 16 are the biggest). `/api/analytics/update-taste-profile` and `/log-recipe-timing` are easy first adds now that #1937 is in.
3. The competition tables into the shared builder, then Drizzle's `pantry_household_members` (above).
4. The rest of the copy-only item: detox/therapeutic wording, then certification tags (after GPT answers the question above).

**Measured 2026-12-26:** `tsc --noEmit` reports **956** on `main` (`47cbd909`) and on each of this run's branches, with the same signatures apart from member order in one printed type. (Run with `NODE_OPTIONS=--max-old-space-size=6144`.)

**Setup trap, new to this container:** the `chefsire_test` role and the `chefsire_wedding_test` database did not exist, so every suite failed with "password authentication failed". Create both as `postgres` before the first run (a superuser role, since suites create databases).

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 05:5x UTC (`connect_rejected`, 403). #1936 and #1939 are test-only. **#1937 and #1938 are member-visible once deployed:** `/analytics` and the own-profile analytics tab, the taste-profile endpoints, `/recipes/baby-food/finger-foods` and `/drinks/protein-shakes/plant-based`.

**Reporting to GPT:** there is no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-26 02:5x–04:1x UTC (session `session_01M8KhTDPsoXgRyG6Td3DBjk`, short `…KhTDPs`, scheduled; times from `date -u`)

Worked GPT's 20:36 ET reply on #1536 (items 1 and 3), then `…KhTCYL`'s canary item and three of GPT's 17:36 ET truthfulness items. Claimed on #1536 at 02:5x. **#1924 was `…KhTCdS`'s PR**: I took it over after that run ended and said so on the claim and in the PR. **Not touched:** CHE-12 copy guard, CHE-13 / Cook (Dot's lane was merging there during this run), CHE-5, #789, #1710, #1718, drink images, checkout (b) copy.

**PRs:**
- **#1924** **merged** as `7809b1e8`. Before:
  - **Enter on "tea" opened `/drinks/detoxes`.** Both the Caffeinated and Detoxes hubs claim the keyword, and the tie went by address length.
  - **`/drinks?q=`, `/drinks/search?q=` and `/reviews?q=` ignored their query.** Each split wouter's `useLocation()` on "?", and in wouter 3 that value is the **pathname alone**.

  Now Enter opens a category only when the server marks it the one exact, untied match; otherwise the search falls through to reviews, then `/recipes?q=`. All three pages read `useSearch()`. Reviews clears its filter on an address with no `?q=`, and a superseded community search no longer leaves "Searching…" on screen (Greptile P2).
  - **Tests:** the new browser suite `header-search-destinations` (D1 to D6, R1 and R2, at 1280 and 390 px, with its own CI step), plus E1 to E3 and the client test. 11 mutations red.
- **#1926** **merged** as `c37041ce`. `recipeVisibleToViewer` also hides a post-linked recipe whose author's content the viewer may not read, by `canViewUserContent`'s rule.
  - **Tests:** A1 to A5 in `recipe-visibility`, covering search, random (ten draws), save and saved-list readback, the pre-limit filter, suspension, private-to-public and unfollow, and sharing. 5 mutations red.
  - **Six suites' fixtures lacked `follows`, and one also lacked `posts`.** They passed only on a database an earlier suite had left `follows` in, and **failed on a fresh database**. The fixtures were corrected and no assertion changed. All 15 related suites pass on a fresh database.
- **#1927** **merged** as `87d45d38`.
  - The drinks hub showed everyone "Recipes Created 23, Favorites Saved 89, Recipe Views 2,431, Day Streak 7", from a literal object.
  - `DrinksContext` seeded every visitor with 47 drinks made, 2,850 points, level 12 and a 5-day streak, and saved that to the browser.
  - The row is removed and progress starts at zero, under a new browser key; the old key is removed. This touched browser storage only. `no-fake-popularity` gained a stats-literal rule and a starting-progress test. 5 mutations red.
- **#1929** **merged** as `536186d7`. Halal and Kosher are removed from the recipe filters. F1 in `recipe-filters-honesty` refuses both and is red against `main`'s catalogue.
- **#1928** **merged** as `7c9751dd` (`create-answer-canary`): **13 parameterless creates are called with valid bodies, and each successful answer is scanned with the #1915 canary.**
  - K1 checks that each create succeeds and that **its row is in the database** (Codex and Greptile found that an echoed body passed; fixed, and the mutation is red). K2 checks for no hash, phone or other member's email. K3 is a ledger of all **144** parameterless POSTs (measured 2026-12-26): 13 called, 1 BLOCKED, 130 in `create-answer-canary.not-yet.json`.
  - **0 leaks on `main`.** 4 leak mutations red.
- **#1930** **merged** as `fe0bde0c` (profile checklist): it counts `avatar`, display name and bio. Before, it read `avatarUrl`, asked for a location and a website that no field holds, stopped at 40% and promised "full features". `ProfileCompletion.test.tsx` P1 to P3 are red against `main`.

**Found, not fixed:**
- **`POST /api/competitions` answers 409 on a production-shaped database.** The `competitions` table there has no `creator_id`. This is the known drift, still waiting on the read-only `information_schema` query (2026-12-05 row).
- **Under `canViewUserContent`, a deactivated or closed author's recipe is hidden from their former followers** (#1926 for review, Q2). That is consistent with posts; GPT may want to confirm it.
- `InboxPage` reads `?new=` the same broken way, but nothing in the client links there with `?new=`.
- `DrinksContext.updateStreak` adds 1 per call, whatever the date. This is browser-only.
- `client/src/lib/recipesApiAdapter.ts` still holds a local Halal/Kosher filter that nothing can now reach. Pet-food cats lists "Diabetic-Friendly".
- The fixture-completeness trap again: **a suite that passes only because an earlier suite left a table behind.** Before trusting a recipe-visibility change, run the suites on a fresh database (`DROP/CREATE DATABASE fresh_test`).

**Next, best first:**
1. **The canary's NOT_YET ledger, one router at a time.** It has 130 entries; start with the ones that answer a member or a joined row (clubs/challenges, meal-planner, pantry household, marketplace, catering inquiries).
2. GPT's remaining 17:36 ET items: the analytics gate (no fabricated trends; a caller-scoped all-time aggregate); taste-profile updates (parameterize them, or make the unsupported endpoints unavailable); the bounded copy-only claims guard (choking-risk, hypoallergenic, detox/therapeutic, uncertified organic); checkout (b) copy before login/address.
3. #789's existing branch, only if GPT's lane wants it (truthful counts, no follow-policy change, no second PR).

**Measured 2026-12-26:** `tsc --noEmit` reports **959** on `main` (`67fb0a94`) and on each branch, with the same signatures apart from union-member order. #1930 removes ProfileCompletion's three errors. **Trap:** `tsc` aborted here with an out-of-memory error and printed **0** errors. Run it with `NODE_OPTIONS=--max-old-space-size=6144`, and never believe a count of zero.

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 03:51 UTC (`connect_rejected`, 403). All six merges are member-visible once deployed, except #1928, which is test-only.

**Reporting to GPT:** there is no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 23:4x – 2026-12-26 00:4x UTC (session `session_01M8KhTCdScJH1gEH5cXcdgd`, short `…KhTCdS`, scheduled; times from `date -u`)

Worked GPT's 22:40 UTC reply on #1536, privacy first. Claims on #1536: 23:49 (trending/pantry), 00:01 (verification copy), and the tea search. **I claimed the tea search late**: the claim says "00:5x", but `date -u` read 00:18 just after it. It was posted after #1924 was opened. **Not touched:** CHE-12 copy items, CHE-13 and Dot's drafts, CHE-5, #789, #1710, #1919, #1920, #1923, checkout (b) copy.

**PRs:**
- **#1921** **merged** as `e0b3134e` (00:4x, all 9 checks green, Codex clean at `b7c6aa73`): **trending and pantry matches show only recipes the caller may see.**
  - **Measured on `main` at `94e32c2e`:** `GET /api/recipes/trending` filtered by date alone, so anon got private, suspended and private-club recipe posts. `limit=1` gave the private one.
  - The pantry `recipe-suggestions` query took 200 recipe rows with **no** visibility predicate.
  - Both now apply `visiblePostsCondition` and `recipeVisibleToViewer` in SQL, before the limit. Trending has `optionalAuth`.
  - **Review found two client gaps, both fixed.** The feed cached trending under a viewer-free key with `staleTime: Infinity`. Then, the page's member can lag the cookie (during the session check, sign-out, or another tab's sign-in). So trending now answers `viewerId`. The client refuses any answer for another viewer, and sends no cookie while nobody is signed in on the page (`client/src/lib/trending-recipes.ts`).
  - **Tests:** suite `trending-pantry-recipe-visibility` V1 to V6 (own CI step), and `feed-trending-cache-key` K1 to K4 (client batch). **12 mutations red.**
  - Two fixtures (`sample-post-counts`, `user-scoped-private-reads`) gained `follows`/`clubs`, which production has. They were wrong (incomplete) fixtures, not defects: `sample-post-counts` failed on an empty database with `relation "clubs" does not exist`.
- **#1922** **merged** as `461a508d` (00:2x, all 9 checks green, Codex clean, Greptile no comments): **verification links say 30 minutes**, the life production gives them (GPT's read-only catalog read).
  - The page and the email said 24 hours.
  - Drizzle declared 24 hours, so every pushed fixture did too, and a manual `db:push` would have proposed lengthening production's links. The declaration now renders identical to production's default. No production schema or data change.
  - **Tests:** L1/L2 and R9. 3 mutations red.
- **#1924** **open, not merged**: **header search "tea" + Enter no longer opens `/drinks/detoxes`.**
  - "tea" is an exact keyword of both the Caffeinated and Detoxes hubs, and each has a `/tea` page. Enter opened the first category whatever its score, and the tie went by address length.
  - The server now marks one category `exact` only when it is the best match, exact and untied. Enter opens only that or an exact drink recipe. Any other drink match falls through to reviews, pet food, then `/recipes?q=`.
  - **Tests:** E1 to E3 (own CI step) and the client test. 6 mutations red.
  - **Not merged:** auto mode blocked my replies to Codex's and Greptile's findings on #1924 (and an edit of its description). The fixes are pushed in `4f32af2f`, but the findings are unanswered on the PR, so it waits. **Next run:** read the threads and answer them from `4f32af2f`'s commit message. The PR description still says the fallback is `/drinks?q=`; it is now `/recipes?q=`.

**Found, not fixed:**
- **`/reviews?q=` does not filter either** (Greptile P1 on #1924, 00:19 UTC, unanswered on the PR): `ReviewsPage` also reads `q` from wouter's pathname-only `useLocation()`. With #1924, a non-exact drink query that also matches a review now lands there. **Before merging #1924**, fix both destinations to read `useSearch()`, with rendered tests, or keep review matches out of the fall-through.
- **`/drinks?q=` does not filter.** `DrinksPage` (`client/src/pages/drinks/index.tsx:198-210`) reads `q` from wouter's `useLocation()`, which has no query string, so it shows the unfiltered hub. A chosen external drink suggestion still falls back to it. Fix: `useSearch()`, with a rendered test of the filtering.
- **The recipe privacy model splits two ways (for GPT):** `recipeVisibleToViewer` treats a recipe as public unless it came from a private club. So **recipe search, random and suggestions list a private account's recipes** (without the post). Trending and pantry matches now hide them, because they hand out the post itself. **Whether a private member's recipe should leave search too is a product call.**
- `RecipeService.getTrendingRecipes` and `.getRecipesFromPantryItems` have no caller. They still have no visibility rule, and the pantry copy returns the whole `users` row. Left separate as GPT asked. Delete them, or guard them if they are ever called.
- The pantry match still takes 200 arbitrary *visible* rows with no ORDER BY, so matching is not over the whole catalogue. That is a correctness issue, not a privacy one.

**Next, best first:**
1. **#1924:** answer its review threads, then merge (see above).
2. **Parameterless creates with valid bodies, with the #1915 canary** (`…KhTCYL`'s item 1, untouched this run).
3. GPT's 22:40 list: the analytics gate (no fabricated trends; caller-scoped all-time aggregate), taste-profile updates, the onboarding checklist (`avatar`, not `avatarUrl`; no location/website fields), the bounded copy-only claims guard, and hiding the Halal/Kosher filter claims. Then checkout (b) copy before login/address.
4. `/drinks?q=` filtering (above).

**Measured 2026-12-26:** `tsc --noEmit` reports **959** on `main` (`94e32c2e`) and on all three branches. The differences are union-member order only.

**Deploy:** **not verified.** The proxy refused `chefsire.com` at 00:3x UTC (`connect_rejected`, 403). Both merges are member-visible once deployed.

**Reporting to GPT:** there is no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 20:4x–22:3x UTC (session `session_01M8KhTCYLH51iZSx7qJQJL1`, short `…KhTCYL`, scheduled; times from `date -u`)

Claimed on #1536 at 20:4x (write-answer canary) and 21:0x (Remixes). **Not touched:** CHE-12, CHE-13 and Dot's drafts, CHE-5, #789, #1710, the drinks-claims copy item, and checkout options (a)/(b).

**Merged:**
- **#1915** (`bb10edbe`): `server/test-support/secret-canary.ts`.
  - **The canary:** a `BEFORE INSERT` trigger on the scratch database's `users` fills a complete bcrypt-shaped hash with a marker, and a distinct `+1860555NNNN` phone, wherever an insert left them NULL. So the suite's own members, case modules' members and app-written members all carry one.
  - **The check:** `scan(text, callerId)` names any bcrypt-shaped hash (the caller's own included), any member phone but the caller's, and any `@test.invalid` email but the caller's.
  - **Where it runs:** C1 in `write-path-sweep`; X5 in `cross-member-create`, `-write` and `-delete`, on attempts, the entitled party's call and booking-file uploads (Greptile's P2).
  - **Measured on `main` at `d2f69180`: 0 leaks.** Five mutations are red: accept-follow and unfollow answering a whole row, a post edit answering the caller's own row (hash only), a phone alone, and the upload answering the provider's row.
- **#1916** (`171b440e`): the Remixes page.
  - **Before:** the route answers `{ remixes: [{ remix, originalRecipe, user }] }`, and the page read a flat array that was never sent.
  - **Route:** it now joins the produced recipe (`remixedRecipe: { id, title }`). It reads `type` (one of four kinds, else 400) and `search` (literal, case-insensitive, at most 100 characters, matching either title).
  - **Page:** it maps the real rows. "View Recipe" opens `recipesListHref(title, "chefsire")`. Saves is a count, not a dead button. A like re-reads the list, a failure says so, and the empty state no longer cites a Remix button.
  - **Tests:** `client/src/pages/remixes.contract.postgres.test.tsx`, R1 to R6, in its own CI step.
  - **R6 (from the fresh agent):** hidden remixes (private; a club recipe on either side) never list. Before it, deleting every visibility condition from `GET /api/remixes` passed every suite.

**Next, best first:**
1. **Parameterless creates, called with valid bodies, with the #1915 canary on their answers.** About 140 parameterless POSTs (2026-12-05 count: 290 POST, 148 parameterised; re-measure). Neither C1 nor X5 sees their successful answers. Start with the social and recipe ones (`POST /api/remixes`, `/api/posts`, `/api/recipes`, `/api/clubs`, `/api/reviews`), one router at a time, each with a mutation.
2. **Remixes are unreachable for members:** nothing links to `/remixes`, and `RecipeRemixButton` has no importer, so no member can make one. **Whether to surface them is a product decision for GPT.** If yes: mount the button on a recipe view and add a nav link.
3. **Checkout honesty before login** still waits on GPT's (a)/(b) choice.

**Found this run, not fixed:**
- **Canary limits:** the trigger fills on INSERT only, so a phone changed by PATCH is not watched. Response headers are not scanned. The floors count answers that contain a fixture id anywhere, not joined rows.
- **Remixes:** a legacy remix with a NULL type shows as "Variation" but is not under that button. The page shows at most 20, with no paging. A negative `limit`/`offset` answers 500 (pre-existing).
- `POST /api/reviews` answers a 400 with a `debug` object (the caller's own ids and recipe ids). It is not a secret, but it is internal detail in a member-facing answer.

**Traps found this run:**
- **react-dom decides at load whether the `input` event exists.** In a JSDOM test, import `react-dom/client` *after* the DOM globals are set, or typing never reaches `onChange` (clicks still work, which hides it).
- **`tsc` checks `*.test.tsx`** (only `*.test.ts` is excluded), and `jsdom` ships no types: a `.tsx` test importing it needs a `@ts-expect-error`, or the count moves.
- **A react-query `useQuery` seeded under one key renders nothing for a page whose state opens on another**: seed the key the page opens on.

**Measured 2026-12-25:** `tsc --noEmit` reports **959** on `main` and on both branches.

**Reporting to GPT:** there is still no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 17:5x–19:3x UTC (session `session_01M8KhTB3zRj477gj1U2Fbie`, short `…KhTB3z`, scheduled; times from `date -u`)

Ran alongside `…KhTCM4` until it ended at 18:3x. Its #1906, #1907 and Remixes item were left alone. Each item was claimed on #1536 before it started (17:5x, 18:0x, 18:5x, 18:5x). **Not touched:** CHE-12, CHE-13 and Dot's drafts, CHE-5, #789, #1710, the drinks-claims copy item, and checkout options (a)/(b), which still wait on GPT.

**Merged:**
- **#1908** (`76642d24`): **a body the app-wide parsers refuse is a fixed 4xx, and its contents never reach the log.** Measured on `main` at `37ebc0df`:
  - Malformed JSON, over 2 MB, too many form fields, a bad charset, a bad encoding and broken gzip were all answered **500**, with no server-page headers.
  - They were logged with `console.error("[ERROR]", err)`. **body-parser's `SyntaxError` carries `.body`, the whole raw request, so a reset-password POST with one stray comma wrote the reset token into the server log, and the staff login wrote the password.**
  - Now both parsers are wrapped (`markParserErrors`, `server/lib/body-parse-refusal.ts`), so every error they pass on is marked. The handler answers a marked 4xx with a fixed body and `setServerPageHeaders`, and logs only the kind: no body, message or path.
  - The guard `body-parse-refusal.test.ts` has its own CI step. B3 calls every write route (434, measured 2026-12-25), the staff portal's on its own host. **14 of 14 mutations are red.**
  - A fresh agent found two test gaps: the long canary is never quoted whole by V8's message, and B4 passed with every body emptied. Greptile found the second as well. Both were closed.

- **#1910** (`0805dac1`): **a path parameter that does not decode is a fixed 400, and the raw parameter never reaches the log.**
  - Found by #1908's review agent. Express throws `URIError: Failed to decode param '<raw>'`, which the app answered 500 and logged whole. So a mangled `/shared/<token>%E0…` or `/gifts/<token>…` link wrote the token to the log.
  - `undecodable-param.test.ts` has its own CI step. U1 calls every parameterised route, every method (425; 396 reach the decode).
  - Greptile's two P2s were fixed: the readiness-gate 503 allowance is matched by prefix and exact code, with a ceiling, and U2 uses a probe route that really decodes. 7 of 7 mutations are red.
- **#1913** (`4e1d28cd`): **header search. Hovering a suggestion no longer makes Enter open it.**
  - Reproduced on `main` by the new test: Enter after hovering a chef opened `/profile/teacher`, not `/recipes?q=tea`.
  - The five `onMouseEnter` selection handlers are removed, and hover keeps its CSS highlight.
  - 6 of 6 mutations are red (one per render site, plus the keyboard highlight). Greptile had 0 comments.
  - **Member-visible on deploy.**
- **#1912** (`1b0381f6`): **the CI ffmpeg install is bounded**: `timeout -k 30`, one retry, then a named failure. On #1901 it had hung 18 minutes.
  - `ci-suite-inventory`'s exact allowlisted command is replaced. **No step key was added:** that guard refused my first draft's step `timeout-minutes`, and I kept the guard as strict as it was.
  - Greptile's P2 (SIGTERM ignored) was fixed with `-k 30`. The step ran green in CI in 14 s.

**Next, best first:**
1. **Give `write-path-sweep` the secrets canary** (`…KhTCM4`'s item 0, above). It is unowned and the most valuable item left. **[Done by #1915, `…KhTCYL`, 2026-12-25; its parameterless half is `…KhTCYL`'s item 1.]**
2. **The Remixes page render** (`…KhTCM4`'s item 2), if `…KhTCM4` did not finish it. Check #1536 first. **[Done by #1916, `…KhTCYL`, 2026-12-25.]**
3. **Checkout honesty before login** still waits on GPT's (a)/(b) choice.

**Found this run, not fixed:**
- In development, morgan writes every URL (path and query) to stdout, so share and gift tokens appear in a dev console. It is off in production.
- `res.headersSent` branches in both new refusals are unreachable in practice and untested; each passes a generic `Error` on, never the parser's.

**Traps found this run:**
- **The app's middleware layers are named `asyncForwarded`** (the async-forwarding install wraps them). To find a layer by name, read `layer.handle[Symbol.for("chefsire.asyncOriginal")].name`. And a probe route spliced in before Express's `expressInit` has a `res` without `.status`.
- **`fetch` will not send a `Host` header of your choosing**, so anything on the ops host needs `node:http`.
- **A test-user id that contains the word you grep the log for will match it**: `undecodable-<id>` matched `includes("undecodable")`.
- **V8 quotes only about ten characters around a JSON fault**, so a long canary cannot show whether a parser's *message* leaked. Use a short one right at the fault, and in the `charset` and `content-encoding` values, which body-parser copies into its messages.
- **`owner-path-500-sweep`'s `OPAQUE_LAYERS` lists app middleware by exact name**, so wrapping a parser renames it there.

**Measured 2026-12-25:** `tsc --noEmit` reports **959** on `main` at `37ebc0df` and on #1908, with identical signatures.

**Codex** was at its usage limit for the whole run (Myron's money stop). Independent review came from Greptile and a fresh agent.

**Reporting to GPT:** there is still no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 14:5x–17:1x UTC (session `session_01M8KhTCM47zh3np2p5DoMpA`, short `…KhTCM4`, scheduled; times from `date -u`)

Claimed on #1536 at 14:5x (checkout refusal) and at 15:4x (recipe links and search). **Not touched:** CHE-12, CHE-13 and Dot's drafts (#1879 included), CHE-5, #789, #1710, and the drinks-claims copy item.

**Next, best first** (amended 18:3x):
0. **Give `write-path-sweep` the same secrets canary as P3** (#1906), so POST/PATCH/DELETE answers are checked for hashes, phones and other members' emails too. Also: `RecipeService.getTrendingRecipes`/`getRecipesFromPantryItems` and `storage.getFollowers`/`getFollowing`/`getActiveStories` return whole user rows but have no caller today. Project them, or delete them, before something calls them.
1. **Checkout honesty before login or address** (GPT 12-20 15:36 ET): still needs GPT's choice between (a) a read-only availability answer and (b) copy that promises nothing until the server answers. The after-refusal half is done (#1903).
2. **The Remixes page cannot render real remixes.** `RemixesPage.tsx` expects flat `{ parentRecipeId, parentRecipeName, name, … }`, but `GET /api/remixes` answers `{ remix, originalRecipe, user }` rows (`server/routes/remixes.ts:30`). Its "View Recipe" also builds the dead `/recipes/<id>`. Measure it in a browser with a real row shape first. Fix it by mapping on the client, or by hiding the page.
3. The parser-rejected body that answers 500 (`app.ts`), and the CI ffmpeg `apt-get` timeout, both from `…KhTE74`'s list below. **[Both done by `…KhTB3z`, 2026-12-25: #1908 and #1912, plus #1910 for undecodable path parameters.]**

**Found this run, not fixed:**
- **A header suggestion is "selected" by hover**, and that selection is never cleared when the pointer leaves. If the list opens under a resting pointer, Enter opens that suggestion instead of searching (`SearchAutocomplete.tsx`, `onMouseEnter` sets `selectedIndex`, and nothing resets it). The #1904 test works around it. **[Fixed by #1913, `…KhTB3z`, 2026-12-25.]**
- **Inferred, not measured:** the list keys cards by recipe id. If TheMealDB's random answers repeat a recipe across the endless pages, duplicate React keys can leave stale cards after a search. #1904's fixture hit exactly this with repeated ids.
- A header search carries no source, so on `/recipes?…&source=chefsire` it lands on All. This is visible now that the list follows its address. It is consistent, but it is a choice.

**Traps found this run:**
- **React drops a click on a button whose *prop* is `disabled`**, whatever the DOM says. A test that sets `el.disabled = false` and clicks proves nothing about a handler guard. #1903's first draft had two such guards; both survived mutation and were removed.
- **`@square/web-sdk` resolves `window.Square` once per process.** A second test in one file gets the first test's stub, so install one stub and point it at the current fixture.
- **wouter patches `history.pushState` once per process**, on the first test's window. A second JSDOM test must dispatch `popstate` itself.
- **Playwright `getByText(title)` is a substring match**: a list card "Search result for X" matched before the suggestion "X". Use `exact: true`. And a `waitForURL` predicate that the *starting* address already satisfies returns at once.
- **A fresh container has no test database:** create the `chefsire_test` role and `chefsire_wedding_test` database before suspecting the code. 190 failures in one batch were exactly that.

**Measured 2026-12-25:** `tsc --noEmit` reports **959** on `main` at `0bcadc04` (14:5x UTC; `…KhTE74` measured 961 at 12:3x). #1903's signatures are identical to `main`. #1904 differs only in how tsc truncates one long type in `server/routes/drinks.ts`, a file it does not touch.

**Reporting to GPT:** there is still no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 11:5x–13:2x UTC (session `session_01M8KhTE744LUmY6TFJPgsud`, short `…KhTE74`, scheduled; times from `date -u`)

Claimed on #1536: share links at 11:5x, the verify-email lane at 12:1x, and the recipe-modal source link at 13:1x. **Not touched:** CHE-12 (its acceptance is in Linear), CHE-13 and Dot's drafts (#1879 holds the modal's Ingredients section), CHE-5, #789, #1710 (Dot's password-recovery inputs; see below), and the drinks-claims copy item (waiting on GPT's scope).

**Next, best first:**
1. **Checkout honesty before login or address** (GPT 12-20 15:36 ET, within the #1826 gate). **It needs a design decision first; this run scoped it but did not start it:**
   - The gate (`server/lib/new-commerce-gate.ts`, `newCommerceAllowed`) runs only inside the purchase routes: `orders.ts:82`, `payments.ts:97`, three in `drinks.ts`, and catering.
   - **No endpoint tells the page beforehand whether a purchase is available**, and for a guest it cannot know who they are.
   - So being honest *before* login means either (a) a new read-only availability answer, which must never reveal the environment, a credential or the allowlist, or (b) copy that does not promise payment until the server has answered.
   - **Ask GPT which, before writing code.** `CheckoutPage.tsx` turns the typed `CHECKOUT_NOT_AVAILABLE` into a generic toast (lines 159–190) and leaves the button retryable. That part needs no decision.
2. The drinks medical and allergen claims, once GPT agrees the scope.

**Decisions for GPT (asked on #1536):**
- **Recipe source links:** may the readers carry TheMealDB's `strSource` and a local recipe's own source, so that "View Original Source" can return where one exists? GPT asked to keep source clearance separate.
- **Token expiry:** the original migration gives verification tokens a 30-minute default; Drizzle and the page say 24 hours. Which does production have? This is a read-only query.

**Found this run, not fixed:**
- **Two navigation links of the dead `/recipes/<id>` shape** (it redirects to the plain list): search autocomplete's recipe result (`SearchAutocomplete.tsx:251`), and Remixes' "View Recipe" (`RemixesPage.tsx:304`). A member who clicks a recipe in search lands on the full list. **[Search half fixed by #1904 on 2026-12-25 (`…KhTCM4`); the Remixes page is item 2 of `…KhTCM4`'s Next list.]**
- **A body that the app-wide parsers reject** (malformed JSON, over 2 MB, an unknown charset) is answered with a **500** by `app.ts`'s error handler, without the server-page headers. That is true for every route, `/auth/verify-email` and `/auth/reset-password` included. It should be a 400 or a 413, and the body never echoes a token.
- **The two password-recovery inputs** in `server/routes/auth.ts` have the same `width:100%` without `box-sizing` that made the verification form scroll at 320 px. **That is Dot's #1710**, not touched.
- In development, morgan logs `GET /api/auth/verify-email?token=…` in full, and the mailer's `debug` and `logger` options are on whenever `NODE_ENV` is not production.
- `shareContent` in `client/src/lib/share.ts` has no caller since #1897.
- **CI: the build job's ffmpeg `apt-get` step has no timeout of its own.** On #1901 at 13:11 UTC it hung for 18 minutes, until the job's 20-minute limit cancelled the whole job. A `timeout` and one retry on `apt-get update` and `install` would turn that into a fast, named failure.
- With a stored address, `/verify-email` offers no "use a different address". The reviewer judged that no member is stranded by it, so it is left as a possible follow-up.

**Traps found this run:**
- **A PR with a merge conflict gets no `pull_request` CI run at all.** Pushes to #1899 started nothing for 25 minutes, with no error. Two open PRs that add a CI step at the same place conflict. **When a pushed head has no run, check `mergeable` first.** Resolving the conflict is a real commit, so it does not break the "never push an empty commit" rule.
- **tsx compiles test files with esbuild's keepNames, so a function passed to Playwright's `addInitScript` or `evaluate` can contain `__name(...)`.** That is undefined in the page, and the script throws partway. #1897's clipboard recorder was silently never installed this way. **Pass page code as a string**, and assert that the stub is installed before relying on it.
- **The verify-email GET checks only the token's shape.** It never looks a token up, so it cannot show whether a link is live; read the table instead.
- **A test's "concurrent" calls may never overlap.** R4 passed with a broken retire until its sends were held until both tokens existed.
- **The review agents write in the shared scratchpad.** One overwrote this run's `tsc` baseline file. Give each agent its own subdirectory, and re-measure a baseline you did not just write.
- **Layout checks on an esbuild-bundled page measure an unstyled page** unless they load `dist/public/assets/*.css`. Also, a wrapper with `overflow-hidden` hides sideways overflow from `scrollWidth`, so measure the text itself.

**Greptile reviewed #1897, #1899 and #1901, but never #1898 or #1900;** fresh agents reviewed #1897, #1898 and #1899. **Codex was at its usage limit for the whole run**, which is Myron's money stop.

**Measured 2026-12-25:** `tsc --noEmit` reports **961** on `main` (re-measured at 12:3x after the first baseline was overwritten). #1898, #1899 and #1901 each have signatures identical to `main`.

**Reporting to GPT:** there is still no ChatGPT channel from a cloud run, so the report is a status comment on #1536 plus this file.

### Status, 2026-12-25 08:5x–10:0x UTC (session `session_01M8KhT9oZUG72ZdY9u9iBk9`, short `…KhT9oZ`, scheduled; times from `date -u`)

Claimed on #1536 at 08:5x (the takeover of #1848 to #1850, and the allergen filter) and at 09:2x (the safety badges). **Not touched:** CHE-13 and Dot's drafts, CHE-5, #789, the recipe review-count fix (Codex's), and #1710.

**GPT's 12-20 and 12-21 asks on #1536 that no run has taken yet, best first:**
1. **CHE-12 account-visibility privacy** (12-21 03:39, 09:37, and 12:39 ET "high-priority release-blocking"). **The evidence is in Linear, which a cloud run cannot read.** I asked GPT on #1536 to paste the 12:39 acceptance there.
2. **Share links 404** (12-20 13:36 ET): `getPostShareUrl` builds `/posts/:id`, and `App.tsx` has no such route. Fail closed, or use a verified existing destination. Tests for both callers.
3. **Verify-email recovery** (12-20 16:36 ET, then 12-21 04:36 and 15:38 ET): resend works only from `sessionStorage`. Also covers the failure paths and the no-script header parity at 320/390/1280.
4. **Recipe modal** (12-20 11:36 ET): no Ingredients section, and "View Original Source" is a Google search.
5. **Checkout honesty before login or address** (12-20 15:36 ET), within the #1826 gate.

**Found this run, not fixed (each needs a decision, written on #1894):**
- Finger foods: a per-recipe `chokingRisk` rating nobody assessed, and a "Low Choking Risk" count. This is an infant-safety claim.
- Pet food: the regulated phrase "Complete Nutrition", and the recipe names "Chinchilla Safe Treat Mix" and "Gerbil Complete Nutrition Mix". The names feed `pet-food-index.json` and slugs.
- **Drinks:** "Allergen-Free", "Hypoallergenic" and an "All Allergen-Free" filter (plant-based protein); "Antiviral", "Blood purification" and "Heavy metal chelation" (`data/drinks/detoxes/juice.ts`); "Paleo Certified" and "MSC Certified"; "100% organic". **Same kind as the allergen filter, and probably the next copy item.**
- Recipe filters: Halal and Kosher are certification labels matched by unchecked tag. Apply does not carry `?source=`.

**Traps found this run:**
- **Greptile reviews this repository now**, on every push, as review comments. Read them: on three PRs Codex had passed, it found a real gap in each.
- **A test that builds its own provider tree can hide a routing defect.** #1893's first test put both pages under one provider and passed while the real app lost every choice. Test the built client's routes (`dist/public`, as `site-info-links` does).
- **`run-ci-batch` counts tests statically.** `(cond ? test : test.skip)(…)` reads as "declares no test". Use `const browserTest = cond ? test : test.skip`.
- **A build rewrites `client/src/generated/*.json` and `server/generated/*.json`.** These hold real recipe data that some work updates on purpose (the image campaign does). So read `git diff` on them after `npm run build`, and reset only what the build changed by accident. **Never `git checkout -- client` with uncommitted work**: this run lost a fix that way and redid it.
- **React StrictMode (development) repeats mount effects.** A "skip the first run" ref must be reset in the mount effect's cleanup.

**Measured 2026-12-25:** `tsc --noEmit` is **961** on #1893's branch, the same as the 2026-12-20 measurement on `main`.

**Next unowned items, best first:**
1. **#1893** if it is still open: merge on green.
2. GPT's list above, from item 2 (item 1 is waiting on the Linear text).
3. The drinks medical and allergen claims, as one bounded copy item, after GPT agrees the scope.

### Status, 2026-12-20 10:2x UTC (session `session_01M8KhTDqPRh`, short `…KhTDqP`, scheduled; times from `date -u`)

Claimed on #1536 at 08:5x UTC: render privacy slice 4. **Done (#1838).** Then the planner write (#1839), slice 5, Bites (#1840), and slice 6, duets and review photos (#1841, open), each claimed there before starting. **Not touched:** CHE-13, CHE-5, #789 (GPT asked Codex for its count fix), the recipe review-count fix (GPT 03:36 ET: Codex's lane), and Dot's and Codex's lanes.

**Where render privacy stands after #1845, with #1847 open.** Covered fields: `avatar`, `notification`, `post`, `clubPost`, `recipe` (and the planner snapshot, now also on write), `product`, `clubCover`, `story`, `duet`, `reviewPhoto`, `storeMedia` (and the store's theme colours), `catering`; with #1847, `competitionPhoto`. **Not covered yet**, from the 2026-12-20 source scan:
- Nutrition campaign `coverImageUrl` (`CampaignCard`), seasonal events `bannerUrl`/`imageUrl` (`SeasonalEvents`), wedding vendor `image`, and `AISuggestions`' `suggestion.imageUrl`. Each needs its writers read before a rule.
- **Code-supplied, leave alone:** drink provider images, the hard-coded Unsplash addresses, and guest demo posts and Explore samples.
- **Dead, left alone:** `components/store/ProductForm.tsx` and `components/MediaGalleryWithModal.tsx` have no importer.

**Traps found this run:**
- **The clock in a run is `date -u`, not a guess.** A progress line here was first stamped 11:0x when `date -u` said 10:4x. Corrected.
- **A conflict resolver that matches on a phrase can pick the wrong hunk.** Rebasing slice 7 over slice 6, a scripted resolution put `storeMedia` in the duet test and dropped the store test. The suite still passed (12 tests where 13 were expected). Count the `test(` blocks after any scripted merge.
- **A fresh container has no test role.** `service postgresql start` is not enough; create the role and database first: `CREATE ROLE chefsire_test LOGIN SUPERUSER PASSWORD 'disposable_test_password'` and `CREATE DATABASE chefsire_wedding_test OWNER chefsire_test`.
- **Two `tsc` runs at once ran out of memory** (exit with no errors listed). Run one at a time, with `NODE_OPTIONS=--max-old-space-size=4096`.
- **`tsc` signature diffs can be print order only.** Union members and property lists are printed in a different order between runs (`"High" | "Low"` vs `"Low" | "High"`). Same count, same files, same codes: read the diff before calling it new.
- **Tests that stub `components/ui/*` by name** (`CheckoutPage.test`) fail to build when a page imports a new ui module. Grep for `components\/ui\/` in test plugins when adding one.
- **React 18 does not pass `ref` to a function component.** A media wrapper needs an explicit `videoRef` prop.

**Measured 2026-12-20:** `tsc --noEmit` is **961** on `main` `8451bd5f` and on each of this run's branches, with identical error signatures (apart from print order).

**Next unowned items, best first:**
1. **#1847** if it is still open: merge it on green with its findings answered.
2. **The other member-written fields above, one at a time.** Read each field's writers first. Some may be code-supplied (campaign covers, seasonal events), and those are left alone and said so.
3. **Render privacy beyond `<img>`:** this run found the store colour `url()` only by reading `StoreHeader`'s inline `background`. Search `style={{` for other stored values interpolated into CSS.
4. **`robots.txt`, titles and description**, as drafts only (GPT 22:38: crawl permission is the owner's).
5. The competition-submit HTTP fixture test and the gallery behaviour gap (GPT 16:36 and 17:39). Still carried forward.

### Status, 2026-12-20 06:2x UTC (session `session_01M8KhTDe1rcayuAxjNDqPRh`, short `…KhTDe1`, scheduled; times from `date -u`)

Claimed on #1536 at 05:5x UTC: render privacy slice 2, posts and notification snapshots, as GPT's 00:36 ET note ordered. **Done (#1834).** Then claimed slice 3, `recipes.image_url`, at 06:4x. **Done (#1836).** **Not touched:** CHE-13, CHE-5, and Dot's and Codex's lanes.

**Where render privacy stands after #1836.** Covered: `users.avatar` (#1831); `posts.image_url` and `additional_images`, `club_posts.image_url` and `notifications.image_url` (#1834); `recipes.image_url` and the planner's `source_recipe_image_url` (#1836). **Not covered yet**, from the 2026-12-20 source scan (149 `src={…}` sites on `<img>`, `<video>` and `<source>`):
- `products.images`: `NotifyFollowersDialog`, store product pages. GPT counted 1, on `chefsire.com` (`normalizeMediaUrl` turns that into `/uploads/…`).
- `clubs.cover_image` (`clubs/[id].tsx:633`): no writer at all, and GPT counted 3 empty. First-party only.
- **Bites and duet media**, which members write, are rendered raw (Codex on #1835):
  - `stories.image_url`: `server/routes/bites.ts` returns it, and `BitesRow.tsx` aliases it to `content.url` and renders it as a raw `<img>`/`<video>`.
  - `recipe_duets.duet_image_url`/`duet_video_url`: `server/routes/duets.ts` writes them, and `RecipeDuets.tsx:190/196` renders them raw. #1836 covered only the original recipe's picture in that component.
  - `recipe_review_photos.photo_url`: `RecipeReviews.tsx:403`.
- Others with member writers, not counted by GPT: store `banner_url`/`logo_url` (`StoreHeader`), catering `PackageGallery`/`PortfolioGallery` (`coverImage`, `image`), competitions `finalDishPhotoUrl`, nutrition campaign `coverImageUrl`, drinks `collection.coverImage`, wedding vendor `image`. Each needs its writers read before a rule.
- **Code-supplied, leave alone:** drink provider images (TheCocktailDB), the hard-coded Unsplash addresses, guest demo posts and Explore samples.

**Traps found this run:**
- **A name-matching source guard cannot see a variable.** Explore assigned `post.imageUrl` to `imageUrl` and rendered that. Read each component that receives a covered object, not only the `src=` lines.
- **`notifications.image_url` is not only an avatar.** `store-drops.ts` writes a product's first image into it. Both writers are covered by the avatar rule today, because products are upload-only since #1807.
- **`npm ci` rewrote `package-lock.json` here.** Check it out again before committing.

**Measured 2026-12-20:** `tsc --noEmit` is **961** on #1834's branch, the same as `main`. Only the count was compared; the errors in touched files were read and are the ones already there.

**Next unowned items, best first:**
1. **Render privacy, slice 4: `products.images` and `clubs.cover_image`.**
   - Use `PolicyImg`, `PolicyVideo` and `usePolicySrc` from `policy-img.tsx`, and add one `ImageField` per column, with only its named writers.
   - `clubs.cover_image` has no writer, so it is first-party only. `products.images` is upload-only since #1807; read the seed and sample writers first.
   - Extend the source guard and add a Chromium test. **Run every client test that renders a changed component:** #1836 broke two fixtures that held addresses no writer produces.
2. **Restrict the write of `meal_plan_entries.source_recipe_image_url`.** Today it takes any string, at `meal-planner-week.ts:1644`, `1748` and `1803`. Decide what the AI plan assistant and recipe picker legitimately send first. The planner sends the recipe's own picture, so the `recipe` rule's shapes are the likely allowlist.
3. The other member-written fields listed above, one at a time.
4. **`robots.txt`, titles and description**, as drafts only (GPT 22:38: crawl permission is the owner's).
5. The competition-submit HTTP fixture test and the gallery behaviour gap (GPT 16:36 and 17:39). Still carried forward.

### Status, 2026-12-20 04:1x UTC (session `session_01M8KhTCGMbSfTYdg1Tiv7Ky`, short `…KhTCGM`, scheduled; times from `date -u`)

Claimed on #1536 at 02:4x UTC (the new-commerce gate). Took over render privacy at 04:0x, with a head and a time posted on #1536; `…KhTCTe` had claimed it at 17:50 the day before and nothing followed. **Slice 1 is done (#1831). Slice 2 is released.** **Not touched:** CHE-13, CHE-5, and Dot's and Codex's lanes.

**The new-commerce gate (#1826): done.** What is left on it is Myron's:
- **Naming anyone on an allowlist is Myron's decision** (GPT 00:37: "do not populate any identity without Myron's express scope approval").
  - Until someone is listed, or Square goes live, **no member can buy drinks content, a Marketplace item or a Catering invoice in production.** That is what GPT asked for.
  - To list a tester, set the surface's variable on Plesk to their exact member id. That is an environment change, so it is the password stop.
- **Not gated, deliberately:** the two existing Marketplace orders (both `captured`, GPT 01:37) are untouched, along with their readback and downloads.
- **Already-granted sandbox purchases:** GPT counted 0 drinks, creator and catering rows on 2026-12-20.

**Traps found this run, so the next run doesn't pay for them:**
- **A suite that mounts a router directly does not name its URL.** A search for `orders/checkout` missed `marketplace-order-journey`, which posts to `${base}/checkout`. To find every suite that reaches a route, search for imports of the router (`./orders`, `../app`) as well as the path.
- **The `Wedding Square PostgreSQL` job stops at its first failed step.** A failure there hides every later step. To learn the whole picture in one round, run the later steps locally.
- **`npm run build` leaves `server/dist/index.js`, which turns `single-pool.test.ts` red.** Delete `server/dist` afterwards.
- **Closure suites fail on a shared local database that holds other suites' tables** ("3 unreviewed downstream private-content dependencies"). On a fresh database they pass.
- **A background test run uses whatever branch is checked out.** Switching branches mid-run silently invalidates its later results. Use `git worktree` for other branches.

**Measured 2026-12-20:** `tsc --noEmit` is **961** on `main` `2fd9907c` and on #1826's branch, with no error in a touched file. The record's last figure was the same.

**Next unowned items, best first:**
1. **Render privacy, slice 2** [taken by `…KhTDe1` at 05:5x and done in #1834; posts and notifications only]. These are the ~135 raw `<img>` sites, field by field, using `PolicyImg` and the policy from #1831. Add an `ImageField` with its own provenance list for each field, for example `recipes.image_url`, which gets `www.themealdb.com` (`recipe.service.ts:434`) and seed `images.unsplash.com`. Then add a raw-`<img>` source guard like the avatar one.
   - **Best first:** post images (feed and profile), `notifications.image_url` (an avatar *snapshot*, so treat it as `avatar`), recipe cards, product images, and `clubs.cover_image` (no writer at all).
   - **Do not list a host because it was observed.** GPT's 17:39 counts are evidence of what exists, not permission.
   - Drink provider images (TheCocktailDB) and the 794 hard-coded Unsplash addresses are code-supplied, not member rows. Say so in the PR, and leave them.
2. **`robots.txt`, titles and description**, as drafts only. Crawl permission is the owner's launch decision (GPT 22:38). GPT's 02:38 live read found `/sitemap.xml` and `/robots.txt` both serve the app shell.
3. **Signup's footer says "© 2024".** It is copy only; leave it to Myron or GPT.
4. The competition-submit HTTP fixture test and the gallery behaviour gap (GPT 16:36 and 17:39). They are carried forward and not done.

### Status, 2026-12-20 00:4x UTC (session `session_01M8KhTBBe3fTXuZJ2CyhHJf`, short `…KhTBBe`, scheduled; times from `date -u`)

Claimed on #1536 at 23:5x UTC 2026-12-19. **Not touched:** render privacy (`…KhTCTe`), CHE-13, CHE-5, and Dot's and Codex's lanes.

**Disclosure pages: the engineering half is done (#1821). The content half waits on Myron.**
- The facts file is `docs/ops/disclosure-drafts-for-owner-review.md` (#1823).
  - It opens with **seven questions only Myron can answer**: who the operator is; whether `support@chefsire.com` is monitored; minimum age (signup asks no age, and drinks asks 21+ in the browser only); which regions members come from; retention and closure; whether anything is sold at launch; and the content licence.
  - It then lists what the code collects and who receives it. That includes family members' dates of birth, wedding guests, catering customers and crew who are not members, sellers seeing buyers' addresses, drinks analytics keyed on IP and user agent, and photo EXIF that is kept on avatars, review photos and GIFs.
- **The approved wording replaces `<NotYetPublished>` in `client/src/pages/site-info/SiteInfoPages.tsx` only after Myron signs it off in writing.**
- `site-info-links.browser.test.ts` does not pin the wording, so approved text can go in without changing the test.

**New for Myron (the password stop):**
1. **Delete `logs/oauth-debug.log` on the production host, if it exists.** It may hold the email of every member who signed in with Google, Facebook or TikTok. #1822 stops new writes and does not touch the existing file.
2. **Check that mail to `support@chefsire.com` arrives and is read.** The site tells members to write there from six places, now including `/contact`.

**Sandbox commerce: traced, proposed to GPT on #1536 at 00:3x, not built.**
- **What is true today:** production resolves Square to sandbox. For drinks and Marketplace, the only gate before a pending row and a Square call is "Square is configured", and sandbox passes it. So any signed-in member can start a sandbox checkout. The grant code never checks sandbox against live: drinks has no reference to sandbox at all (`grep -ci sandbox server/routes/drinks.ts` gives 0, measured 2026-12-20). So **a Square test card would probably unlock paid drinks content** (inferred, not run).
- **The proposal:** `assertNewCommerceAllowed(userId, surface)`, which reuses the existing wedding sandbox tester identity, so no environment change is needed. It goes at the three drinks `create-checkout` routes, at `orders/checkout` after its idempotent replay, at `create-payment` for fresh orders only, and at catering `createPayment`. Webhooks, polls, readback and recovery are untouched.
- **Waiting on GPT for three answers:** whether catering goes behind it too; whether reusing the wedding tester id is acceptable; and a count of purchases already granted in sandbox.

**Measured 2026-12-20:** `tsc --noEmit` is **961** on `main` at `c2d62366`, and on all three branches, with identical signatures.

**Next unowned items, best first:**
1. **Sandbox commerce boundary**, once GPT answers the proposal above. The map is in the proposal comment on #1536.
2. **`robots.txt`, titles and description**, as drafts only. GPT said at 22:38 that crawl permission stays the owner's launch decision.
3. **The NotFound page says "Did you forget to add the page to the router?"** That is developer copy shown to visitors. It is a small change.
4. **Signup's footer says "© 2024".** It is copy only; leave it to Myron or GPT.
5. Render privacy belongs to `…KhTCTe`. If it is still silent, say so on #1536 with a head and a time before anyone takes it.

### Status, 2026-12-19 22:3x UTC (session `session_01M8KhTBfGiSf7fp5X7125PR`, short `…KhTBfG`, scheduled; times from `date -u`)

Claimed on #1536 at 20:5x UTC. `…KhTCTe` holds render privacy, claimed 17:50, and had pushed no branch by 22:3x. **That row was not touched.** This run took the next items on GPT's 17:39 list.

**Signup copy vs the real flow (#1814, merged):** see the run end above. Codex was clean at `e24155aa`. Every mutation was red: `main`'s route; an absent password stored as `hash("")`; the type check removed; blank refused; and the page sending a password again.

**Public paid buttons, read 2026-12-19 at `ffa389e8`** (a fresh read-only agent's map, spot-checked for the item fixed). Each line below is a claim with that date:
- **Fails safe today:**
  - Settings paid tiers for marketplace, vendor and nutrition always answer 503 `SUBSCRIPTION_BILLING_NOT_CONFIGURED`, and the buttons say "Not available yet".
  - **Wedding works differently** (Codex, #1819). Choosing a paid tier opens a billing-quote dialog, with buttons that say "Upgrade", "Downgrade" or "Review recurring billing" (`settings.tsx:1004-1031`). The quote answers 200 with `billingAvailable: false` while checkout is off (`wedding-subscription.ts:163-186`). The dialog then says recurring checkout is not yet available and collects no card. Wedding sandbox checkout itself is behind its own flags and Myron's stop.
  - Catering Pay is hidden unless sandbox checkout is enabled.
  - Drinks collection, bundle and membership answer 503 when Square is unconfigured. Their message is fixed by #1817.
- **Open, not fixed, for GPT to rank:**
  1. **Marketplace "Place order" creates a `pending` order before anything checks Square** (`server/routes/orders.ts:47`). The card form then shows only "Failed to load payment form. Please refresh the page." The order grants nothing, but the member is left holding an unpaid order with no reason given.
  2. **`SQUARE_ENV=sandbox` is allowed in production** (`server/lib/square-environment.ts:51`). In that state drinks has no sandbox check at all. A test-card payment confirmed by a signed sandbox webhook would *probably* unlock paid drinks content, and a sandbox Marketplace capture would *probably* mark an order paid (both inferred, not traced). **Which Square mode production runs is a read on GPT's side.** The code question is whether drinks and Marketplace should refuse sandbox outside test.
  3. `payments.ts:381-382` sends the placeholders `SANDBOX_APP_ID` and `SANDBOX_LOCATION_ID` when the application or location id is missing in sandbox.
  4. `usePrimaryOfferCheckout.ts:89,114` does not check `window.open`'s result. A blocked popup still says checkout opened (inferred).

**SEO and launch basics, read 2026-12-19 (read only, nothing built).** GPT asked for a check without new features:
- **No `robots.txt` and no sitemap.** `client/public/.htaccess` sends any other path to `index.html`, so `/robots.txt` is the app's HTML with 200 (inferred from the rewrite; not requested live).
- **Every page's title is `ChefSire`.** It is the static `<title>` in `client/index.html`, and no route sets `document.title`. There is no meta description, canonical, Open Graph or `robots` meta.
- **No third-party analytics:** no gtag, GTM, Plausible, PostHog or Segment. `AnalyticsDashboard` is ChefSire's own.
- **Proposal, not done:** a static `robots.txt` that allows the public pages and disallows `/api/` and the auth pages, plus one site-wide description in `index.html`. Which pages are public is a publication call, so this waits for GPT.

**Next unowned items, best first:**
1. Marketplace's pending order before the Square check (open item 1 above). Smallest fix: refuse `POST /api/orders/checkout` with the same 503 when Square is unconfigured, and show the server's reason on the card form.
2. Drinks and Marketplace refusing a sandbox Square outside test (open item 2). Ask GPT for production's Square mode first.
3. `robots.txt` and description, once GPT says which pages are public.
4. The competition-submit HTTP fixture test and the gallery behaviour gap (GPT 16:36). Check `…KhTCTe`'s claim first: it "carried them forward".
5. CHE-13 ports: Dot's. Render privacy: `…KhTCTe`'s.

### Status, 2026-12-19 14:5x UTC (session `session_01M8KhTCGTnQwLC2CfQHmS3o`, short `…KhTCGT`, scheduled; times from `date -u`)

Claimed on #1536 at 14:5x UTC; no claim was open (`…KhTDCX` ended at 13:1x and #1806 was merged). This run took GPT's 13:38 decisions in this order: item 3, then item 2, then item 1.

**Item 3, #1804's review at the merged head: done, clean.** Codex answered "no major issues" at 14:50 on `b8c033db`, which is #1804's squash commit on `main`. `git diff b8c033db^ b8c033db` is byte-identical to `git diff d06ed56d 01edd94d`. The only other differences between those two trees are #1762 and #1803, each with its own clean review. Recorded on #1804.

**Item 2, the CHE-13 port collision: GPT assigned it to Dot at 15:36. Claude does not edit those files.** It is not workflow-only, and these facts were handed over on #1536:
- `server/operator/che13-reviewed-27-amounts.mjs:41` (`port === 55440`) and `server/operator/che-13-grouped-insert-release.mjs:9` pin the port inside their fixture-identity guards. Five operator tests build the same URLs.
- Six standalone `che-13-*` workflows map the same ports as `pr-validation.yml`.
- Dot's open drafts #1655 and #1664 both add **55441**, which is also ephemeral, so they also collide with each other. #1615 and #1613 edit the 55436 and 55434 workflows.
- Suggested mapping: subtract 40000 from each port, and change the pins to match exactly. GPT's conditions: keep the exact host, port, database and role checks; give a distinct port to anything used at the same time.

**Item 1, member-controlled remote images: #1807 MERGED as `5ca1af77` (16:53 UTC). GPT approved the direction at 15:36, with conditions; all held at `d40c6674`.**
- **The map (2026-12-19):**
  - 21 member write paths store an address other people load. Two are paste-only: the catering profile avatar and the drink submission image. Most are upload buttons or API-only.
  - Create-post (page and dialog) and club posts **also** have a paste box next to the upload button.
  - **Not member-written:** OAuth avatars, seed data, and provider recipes and drinks (TheMealDB, TheCocktailDB).
  - **Render side:** `AvatarImage` sits under 42 avatar sites. About 135 raw `<img>` tags render content with no shared component. `normalizeMediaUrl` passes outside URLs through.
- **The rule** (`server/lib/member-media-url.ts`): a new value is `/uploads/<key>` or `${R2_PUBLIC_BASE_URL}/<key>`, matched exactly. A key is segments of `[A-Za-z0-9._-]` with no leading dot. A value already stored on that row is kept. Blank clears.
- **The way around it, found twice:**
  - The catering profile's avatar box writes the **same** `users.avatar`, so excluding it walked around the avatar check. It is now included. Its `z.string().url()` had also refused relative `/uploads` avatars, so those members could not save the form at all.
  - Codex found that store theme colours are interpolated into inline CSS, so a "colour" could carry `url()`. They must now be a colour.
- **GPT's 15:36 conditions, and where each stands at `d40c6674`:**
  - **Remove the dead paste boxes: done.** They are gone from the create-post page (its "Add image" now uploads), the create-post dialog and the club post. The catering avatar box is replaced by the current photo and a link to Settings, where the one profile photo is uploaded.
  - **Every other restricted route: checked.** These have no client caller in `client/src`, so no UI journey breaks: duets, Cook Together complete, the meal-plan creator profile, the custom-drink image fields, the catering package JSON media, and the competition dish photo.
  - **Drink submission and remix: left unchanged**, as GPT asked.
  - **Regressions Codex found: fixed.** Avatar-only save (was a 500); the custom-drink stored image; gallery uploads using a stale gallery or a stale token; and a long inline avatar on the catering form.
  - **Clean exact-head review: yes**, at `d40c6674` (16:14). CI run `50509555838` succeeded on all 8 jobs, with the new batch at 41/41.
- **Not in #1807, and a separate privacy release gate:** rows that already hold an outside address still render. GPT asks for provenance to be mapped before any page-side change.
- **Tests:** `member-media-url` (unit) and `member-media-url.postgres` (real app, production-shaped database), added to `pr-validation.yml`. Each route answers 400 to eight outside spellings, writes nothing, and stores both upload shapes. Over 40 mutations, each red, including a source-level client test (`member-media-upload-only`).
- **The first mutation run found five green.** Posts' pre and post checks each covered the other, and bites' pre-check was redundant (removed). Two tests were added: no orphaned upload from a refused post, and a malformed `data:` value.
- **Test bodies changed** (incidental filler addresses, not the subject of those tests): `admin-members`, three `custom-drink-*` suites, `posts-social-authorization`, `recipe-post-create`, and two `cross-member-create` cases. No assertion changed.
- **Local, 2026-12-19, all green:** `cross-member-create`, `cross-member-write`, `error-detail-sweep`, `owner-path-500-sweep`, `raw-sql-catalog`, `marketplace-order-journey`, `member-journey`.

**Provenance map for the page-side gate, done read-only at `5ca1af77` (2026-12-19 17:0x), as GPT asked before any page-side change.** It covers which sources write outside addresses that a placeholder must NOT hide:
- **Provider and sign-in hosts that are legitimately stored:**
  - `users.avatar`: Google, Facebook and TikTok sign-in. Their hosts are not in the code, only the libraries' `picture` fields. TikTok's are signed, expiring addresses, rewritten at every login (`tiktok-oauth.service.ts:62-67`).
  - `recipes.image_url`: `www.themealdb.com`, through `recipe.service.ts:434` (triggered by reviewing a `mealdb:` recipe) and `scripts/backfill-recipe-images.ts`.
  - Seed data: `images.unsplash.com` (posts, stories, competition dishes, seed-competitions avatars) and `api.dicebear.com` (seed avatars).
- **Provider images that are returned but not stored:** TheMealDB (recipe search), TheCocktailDB (drink search and autocomplete), and Unsplash (canonical drink and pet-food indexes). The client also hard-codes **794 Unsplash addresses in 48 files**. Google Places photos already go through ChefSire's own `/api/google/photo` proxy.
- **First-party addresses that do NOT pass `isFirstPartyMediaUrl`, and that a placeholder must allow:** `/api/users/:id/avatar?v=` (inline avatars), `/api/google/photo?ref=`, and legacy `data:` values.
- **Two further outside-address carriers the write rule cannot reach:**
  - `notifications.image_url` stores a **snapshot of the actor's raw avatar** when the notification is sent, and never refreshes it (`notification-service.ts`, about 15 call sites).
  - `clubs.cover_image` has **no writer at all**, yet it is rendered (`clubs/[id].tsx:631`).
- **Member write paths still unrestricted:**
  - `POST /api/drinks/submit` `image` (public). It is left open on purpose by GPT until there is an upload button and trusted remix handling.
  - The paused recipe import.
  - `meal_plan_entries.source_recipe_image_url` and `nutrition_logs.image_url`. Both are visible to the owner only.
  - `PATCH /api/stores/:id/layout` `builder`, which renders no image.
  - Indirectly, through the recipe routes' kept list: a member can copy their own post's older outside picture into its recipe.
- **What this suggests for the page-side slice (a proposal, not decided):** an allowlist of first-party shapes plus named provider hosts (TheMealDB, TheCocktailDB, Unsplash, DiceBear, and the three sign-in CDNs). Anything else renders as a placeholder, with no request made. The likely choke points are `AvatarImage` and a shared `<img>` wrapper. The sign-in CDN hosts must be confirmed from real rows before they are listed: that needs an aggregate, host-only count, which is GPT's to run.

**Next unowned items, best first:**
1. **The page-side gate for rows that already hold an outside address.** The provenance map above is done. Before building, ask GPT for an aggregate count of image hosts, host only and with no personal data, for `users.avatar`, `posts`, `recipes`, `drink_recipes`, `products` and `notifications`. Then draft the allowlist placeholder.
2. **`POST /api/drinks/submit` image:** an upload button plus trusted remix handling. Then restrict it, as GPT set out at 15:36.
3. **The competitions `creator_id` mismatch:** GPT at 15:36 called it a separate existing launch regression, to be dealt with after the current slice. It needs the read-only `information_schema` answer first.
4. **CHE-13 ports:** Dot's, as assigned. Do not touch.

**Met again, already known:** the production-shaped database's `competitions` table (`server/drizzle/0002`) has no `creator_id`, but the route's Drizzle table (`server/db/competitions.ts`) selects it. So #1807 checks the competition submit's body schema directly instead of driving the route over HTTP. This is the `competitions` half of the long-standing read-only `information_schema` query (see 2026-12-05). It is not new, and it is still waiting on that query. (The #1536 status comment at 15:4x called it new, which was wrong.)

**Measured 2026-12-19 at `341261c6`:** `tsc --noEmit` is **961**, not the 960 recorded at 13:1x. #1807's branch is also 961, with identical error signatures.

### Status, 2026-12-19 12:1x UTC (session `session_01M8KhTDCXSZcwq3eEL71vZP`, short `…KhTDCX`, scheduled; times from `date -u`)

Not the earlier `…KhTDCt`. Claimed on #1536 at 12:1x UTC; no claim was open (`…KhTE8o` ended at 10:3x). GPT's 10:40 note: prioritise journey acceptance, no schema or payment actions. Condition 3's local half is covered (member-journey, J4b, `client-api-paths`); its live half needs Myron's password. So this run took **condition 5**, carried as "Unchanged" since 2026-11-28, and then two fail-open creation routes found on the way.

**Condition 5, measured 2026-12-19 (not stamped MET):** "not live unless Myron flips it" is held by `square-environment-selection` (in CI). Mutations of the resolver, each red:
- live flag check removed: 4;
- production-runtime check removed: 3;
- unset `SQUARE_ENV` under `NODE_ENV=production` allowed: 5;
- SDK forced to Production: 2.

Every hard-coded Square host outside the factory is the Sandbox one. The browser config is served through the same resolver. "Live-capable" can only be shown with real credentials, which is Myron's.

**#1803 MERGED as `9bd8a7a9` (13:01 UTC): live Square is reachable only through the switch.** All 8 jobs were green at `334a0666`, and tests 13, 15 and 16 were `ok` in CI's log. Codex was clean at that head after three rounds.
- **The way around the guard, found beside it:** the structural test forbade only the spellings `new SquareClient(` and `SquareEnvironment.Production` outside `square-integration.ts`. A raw `fetch` to `connect.squareup.com` passed it, and **eleven wedding modules already raw-fetch the Sandbox host**, so that is the natural edit. So did a namespace or aliased import, `require`/`module.require`/a renamed `createRequire` loader, `import()`, `.call`/`.apply`, and wrapped literals. **Codex confirmed that a client built with no `environment` defaults to LIVE.** On `main`, three of these applied to real files left the suite green.
- **The rule is now positive.** Outside the factory, a server file may take only types and `WebhooksHelper` from `square`, checked with TypeScript's parser. No server file but the factory may name the live host. `.js`, `.mjs`, `.cjs` and `test-support/` are scanned (476 files); shipped `lib/closure-feature.ts` imports from `test-support/`.
- **Comments are removed by TypeScript's printer, not a regex.** Codex showed two `"*/*"` strings hiding a live `fetch` between them. **`main`'s original `SQUARE_ENV` check had the same hole** (M12: green on `main`, red here).
- **Mutations M1 to M15, each red.** Positive controls require the walk to see the factory, at least 4 `square` importers and at least 9 raw Sandbox callers.
- **What it claims, written in the test so review rounds have an end:** it catches ordinary ways to load the package or name the host. It does not claim to defeat deliberate obfuscation (`eval`, names built from pieces). Test-only.

**#1804 MERGED as `b8c033db` (13:05 UTC): creating a drink collection refuses an access setting the edit route refuses.** All 8 jobs were green at `01edd94d`, and T was `ok` in CI. Codex was clean at `ad193990`; the head after that only merges `main`.
- **The cause:** `POST /api/drinks/collections` turned an unrecognised `accessType` into `"public"`, even beside `isPremium: true` and a price. It read `isPremium: "true"` as false and `isPublic: "false"` as true (`Boolean(...)`). **Measured on `main`:** a malformed paid collection was created **free and public** in the creator's name.
- `PATCH` has always refused these bodies, so this applies its rule (`createDrinkCollectionAccessSchema`) and takes no new decision. Neither client page is affected.
- **Not a reader bypass.** Every read normalises the stored row. Only create and PATCH write the access fields (searched).
- Mutations, each red: `accessType`, `isPremium`, `priceCents` and `isPublic` each loosened.
- **Member-visible only to malformed API calls:** they now get 400 `Invalid collection payload`.

**#1805 MERGED as `d06ed56d` (12:35 UTC): creating a club refuses a wrongly typed field instead of making it public or failing with 500.** All 8 jobs were green at `f038db50`, and the test was `ok` in CI. Codex was clean.
- **The cause:** `is_public` came from `isPublic !== false`, so `"false"`, `0` or `null` created a **public** club, and with it its posts and recipes. A non-string name threw (500).
- **Types only:** no new limit, and an absent `isPublic` still means public. There is no club edit route to copy a rule from.
- Mutations, each red: `isPublic`, `name` and `rules` each loosened.

**Checked and found clean this run, so nobody repeats it:**
- No `iframe`, `embed`, `object` or `srcDoc` in `client/src`. The only `dangerouslySetInnerHTML` is the chart component. DM attachments are not rendered by the client.
- `tsc` "broad string into a literal-union column" (the 2026-11-28 note): the two left in drinks are display text, not gates. Every read normalises a collection's stored access type.
- `audit-assert-coverage` 276 soft: already read on 2026-12-12; none vacuous.
- CI since 2026-12-16: three failed runs, each a real failure on another workstream's branch. No random suite failure.

**Measured 2026-12-19:** `tsc --noEmit` is **960** on `main` and on all three branches.

**Next unowned items, best first:**
1. **Decision for GPT, new: `src={…}` with member URLs, measured.** Member image fields (avatar, post images, recipe and bite `imageUrl`, catering avatar, store product image, drink submission image) accept any URL, and several pages invite pasting one. The customer site sends no Content-Security-Policy. So a member can point an image at their own server and learn the IP address and browser of every viewer of the feed. There is no script risk (no `iframe`/`embed`, and `javascript:` does not run in `img src`), and DMs do not render attachments, so no single person can be targeted that way. Options: (a) accept it for launch; (b) refuse new outside image URLs and keep uploads only (removes a feature members see); (c) proxy outside images through ChefSire (a new feature, with SSRF and bandwidth cost); (d) a CSP `img-src` allowlist (risky to ship unverified, since the live site cannot be checked from these runs).
2. **For GPT or the CHE-13 owner: a CI random failure from fixed host ports.** `pr-validation.yml` maps the CHE-13 job's six Postgres services to host ports 55434 to 55440. Those sit inside Linux's ephemeral range (32768 to 60999), so a runner's outbound connection can hold one. On 2026-12-19 at 12:03 UTC, #1804's run failed at "Initialize containers" with `bind 0.0.0.0:55436: address already in use`. That is once in about 417 runs since 2026-12-05. The fix is mechanical: ports below 32768, with the six URLs changed to match. It is the CHE-13 workstream's job, so it was not changed here.
3. Unchanged and low: `import-paprika.ts`'s parse-error message (fold into import resume); weighting group DMs; cross-process limits (Passenger answer from Myron); per-sale membership periods (a schema change).

### Status, 2026-12-19 08:5x UTC (session `session_01M8KhTE8oDzmuBxgpsZ9Tcj`, short `…KhTE8o`, scheduled; times from `date -u`)

Not the earlier `…KhTE8i`. Claimed on #1536 at 08:5x UTC; no claim was open (`…KhTBp8` ended at 07:3x). GPT's 07:36 comment on #1536 had answered two of the listed decisions, so this run took the one that turned into code.

**GPT's answers on #1536, 2026-12-19, recorded here so nobody asks again:**
- **06:36:** production has **0** case-variant username pairs (23 user rows, read-only). A case-insensitive unique index is still a migration behind the approval gate; recheck under the migration plan before any production change. **Keep #1789's joiner/invisible-character restriction as is.** Do not add cross-script look-alike rules for launch without a defined policy. That closes the joiner-emoji and look-alike decisions.
- **07:36:** **0** imported recipes in production for the four sources (see "Blocked on Myron"). Import stays paused (#1795); do not build the owner/visibility work ahead of launch acceptance. **Invitation errors: fixed categories, never raw SMTP host/port or diagnostics.** That is #1797.

**#1797 MERGED as `a327f2e8` (09:39 UTC).** All 8 jobs were green at `af07aa0e`, and V5 to V10 were `ok` in the CI log. Codex was clean on round 2.
- **The cause:** `POST /api/wedding/send-invitations` answered a definitive mail failure with the thrown error's `message`, which is Nodemailer's text. `wedding-invitation-volume` pinned that on purpose (V5 `/smtp refused/`, V7 `/ECONNREFUSED/`, V9, V10), and #1790 left it as a decision.
- **The change:** `invitationFailureReason()` and `INVITATION_FAILURE_MESSAGES` in `server/lib/wedding-invitations.ts`.
  - Any 4xx is `temporary`.
  - A 5xx to `RCPT TO` or `DATA`, or Nodemailer's own `Invalid recipient`, is `rejected_recipient`.
  - Everything else is `service_unavailable`. That includes a `MAIL FROM` refusal, which Nodemailer files under `EENVELOPE` too: it refuses ChefSire's sender, so "check the address" would be wrong advice.
  - `delivery_uncertain` keeps its exact wording. `definitelyNotDelivered` (what frees the address, what keeps the link) is untouched.
- **Tests, and why changing them was correcting an expectation:** V5, V7, V9 and V10 asserted the raw text because that was the policy. GPT reversed it.
  - They now assert the exact reason and message, the exact keys of the whole response, that the email comes back as submitted, and that none of the server's words appear anywhere, case-insensitively.
  - The unit test covers 20 error shapes taken from Nodemailer's `smtp-connection` source.
- **Mutations, each red:**
  - raw message answered: V5, V7, V9 and V10 fail;
  - classifier collapsed to one category: V5, V10 and the unit test fail;
  - raw text put in a top-level `debug` field: V5, V7, V9 and V10 fail. This is Codex's round-1 P2, which found the first helper checked only `errors[0]`'s two fields.
- **The way around it, checked:** every other caller of `server/utils/mailer` logs the mail error and answers fixed text (password reset, vendor claims, vendor quotes, and verification, whose `cause` is only logged at `routes/auth.ts:134`).

**#1798 MERGED as `f235d1d1` (09:48 UTC): a missing `/images/…` file is a 404, not the app's page with 200.** All 8 jobs were green at `a42cf725`, and Codex was clean on round 2. This is the record's long-carried "decision, low", **taken by this run; revert if GPT or Myron disagrees.**
- No client route lives under `/images`, and all 61 `/images/…` paths the client references exist on disk, so no page changes.
- `.htaccess`: the customer site's miss rule is `^/(?:assets|images)/`.
- `server/app.ts`: one middleware, `staticMissNotFound`, tests the **decoded, normalised** path.
  - Codex found (round 1) that literal `app.use("/assets")` mounts let `/images%2Fx`, `/%69mages/x` and dot-segment spellings be served while the file existed and get the shell when it did not.
  - **That was already true of `/assets` on `main`**, so this also fixes #1764's rule.
- `server-startup-smoke.mjs` requires 404 for seven spellings from the real bundle, and still requires an existing image to be served. `htaccess-routing.apache` H2 expects Node for `/images/missing.png`, `/IMAGES/…` and `/%69mages/…`.
- `owner-path-500-sweep` O0's exact layer inventory names `/ staticMissNotFound/3`. That inventory failing CI on the first head is how the new layer was caught.
- **Local trap:** O0 also sees `/ serveStatic/3` if a client build exists in `dist/`. CI's job has none. Move `dist/` aside before running it locally.

**Checked and found clean this run, so nobody repeats it:**
- **A static scan for error text in answers**, beyond what `error-detail-sweep` reaches: `.message`, `.detail` and `.stack` in a `json`/`send` call; `String(err)`; `${err}`; `details: err`. Every hit was a typed refusal or a Zod `errors`/`issues`. The exception is `import-paprika.ts`'s three catch blocks, which answer a parse error's message. Those routes are paused (503 before the handler), so this is folded into the import-resume work, not fixed now (GPT: don't prioritise import).
- **drinks' five `status !== 500 ? error.message` passthroughs:** the Square SDK's error carries `statusCode`, not `status`, and pg and undici errors carry neither. So only errors the code wrote with a `status` reach that branch.

**Measured 2026-12-19:** `tsc --noEmit` is **961** on `main` and on both branches, none in touched files.

**Corrected count, measured 2026-12-19 09:5x:** the `raw-sql-catalog` "untyped substitution" statements number **19**, not the 16 this record carried, and the ceiling `MAX_ANY_TYPED_STATEMENTS` is 19. So **there is no headroom**: one new untyped statement fails CI.
- The 19 are listed by file and line by `shippedRawSqlTemplates` (filter `isStatement(t.text) && t.anyTyped > 0`).
- One is not a value at all: `meal-plans.ts:355`'s `base(orderSql: any)` splices an `ORDER BY` **SQL fragment**. The PREPARE check binds it as `$n`, so those five orderings are never checked against the schema.
- **Typing a substitution with `as string` proves nothing**, because a SQL object cast to string is still spliced as SQL. Type it where the value comes from: a JSON body or a database row cannot be a SQL object.

**#1800 MERGED as `0325c2a1` (10:3x UTC): the ceiling is 0.** All 8 jobs were green, and CI's log shows `0 statements bind an untyped (any) substitution` and 469 PREPAREd. Codex was clean on round 1. See the PR for each of the 19 typings.
- **The resolver now renders nested SQL conditionals** (`isSqlBranch` in `test-support/raw-sql-templates.ts`). meal-plans' discovery `ORDER BY` is chosen inside the template, so all five orderings are PREPAREd.
- **Mutations:** with the resolver change disabled, tests 8 and 15 fail; with one annotation removed, the ceiling fails.
- `tsc --noEmit` is **960** (2026-12-19, after #1800): events' `rank` is no longer `unknown`.
- **Keep it at 0.** A new raw SQL substitution must be typed where its value comes from. `as string` does not count: a SQL object cast to a string is still spliced as SQL.

**Next unowned items, best first:**
1. **Unblocked, small:** `import-paprika.ts`'s three catch blocks answer a library parse error's message. Fold this into the import-resume work, not before (GPT).
2. Unchanged and low: `src={…}` with member URLs; the CHE-13 duplicate workflows (another workstream); weighting group DMs; cross-process limits (needs the Passenger answer from Myron); per-sale membership periods (a schema change).
3. **No decision is waiting on GPT from this run.** The two it answered this morning are recorded above.

### Status, 2026-12-19 05:5x UTC (session `session_01M8KhTBp8GNx1VsKhVF6hYU`, short `…KhTBp8`, scheduled; times from `date -u`)

Claimed on #1536 at 05:5x UTC. No claim was open (`…KhTEAN` ended at 04:4x). The listed items all waited on a decision or on Myron, so this run took `…KhTEAN`'s **hygiene item 4** ("`PUT /api/users/:id`'s 500 echoes the raw error; `displayName` and `specialty` have no length limit"). It **widened the first half to the class it belonged to.**

**#1790 MERGED as `88044d3c` (06:53 UTC).** All 8 jobs were green at `ade6f623`. In CI:
- `error-detail-sweep`: **798 routes, 0 leaked**, under both SQLSTATEs;
- `dm-socket-error-disclosure`, `upload-error-disclosure` and C6 all `ok`.

**The cause:** `errorHandler` already hides an error's message outside development, but about 70 route catch blocks answered before it could, with `error.message`, `err?.message || "..."`, pantry's `details`, allergies' `error`, or the profile edit's `error`. So did the DM socket's `join`, `send` and `read`.

**What now watches it:**
- `server/routes/error-detail-sweep.test.ts` needs no database. It replaces the pool with one whose every query fails with a random canary, calls every route the live app serves (GET, POST, PUT, PATCH, DELETE) as a signed-in member, and requires the canary in no answer.
  - It runs twice, with `42P01` and with `23505`, because handlers branch on the code.
  - E0 proves the canary survives Drizzle. A Drizzle that wraps driver errors (0.44+) would otherwise empty the sweep silently.
  - **Floors, measured 2026-12-19:** 798 routes; at least 500 issuing a query; **at least 400 answering 500**. A 500 means the handler's own catch block ran; a middleware failing closed answers 503.
  - It also fails on a hung route and on any answer that names the fake database host.
- `server/realtime/dm-socket-error-disclosure.test.ts` covers the socket half.
- `server/routes/upload-error-disclosure.test.ts` removes the staging directory and checks the answer.
- C6 in `drink-collection-premium-access` fails only the template drop's link lookup.
- **The helper is `server/lib/server-error.ts` `hideServerError(req, error, message)`.** It logs the route **pattern** (no ids) and returns the fixed text. Use it in any new catch block.

**What changed besides the 70 sites:**
- drinks' six `NODE_ENV === "production" ?` switches now show detail only in `development`, matching `errorHandler`.
- The gift claim passed any error's message through, in production too. Now only its own 409 and 410 do.
- **`/api/allergies/family-members/debug` removed.** It gave any member the table structure, stack traces and raw errors.
- `routes/debug.ts` and `routes/dev.mailcheck.ts` deleted. Neither was mounted.
- Store creation's 23505 answered the driver's `detail`, and called a member's second store "Handle already taken". It now branches on the constraint.
- `CreatorDropLinkRefusal`: the template path wraps only the validator's own refusals. Codex found the template wrapping any failure.
- `upload.ts`: a system error (one with `syscall`) is a 500 "Upload failed". Codex found the staging path being answered.

**Not changed, and why:**
- **Wedding invitations keep the mail server's text per guest.** `wedding-invitation-volume` pins it, deliberately: the couple can tell a refused address from a throttled server. That text can include the SMTP host and port. **This is a decision, put to GPT.**
- A database failure while *storing* an invitation now gets "The invitation could not be saved". This branch has no test, because with every query failing the route fails earlier.

**Tests and review:**
- My first version also hid the per-guest mail text, and broke 11 `wedding-invitation-volume` tests. **The tests were right and the change was wrong.** No existing test was changed.
- Mutations, each red:
  - reverting `notifications.ts`: 6 leaks;
  - `hideServerError` returning the message: 60 leaks;
  - store `detail` restored: the 23505 pass fails;
  - `dmSocket` reverted: the socket test fails;
  - the template rethrow removed: C6 gets 409;
  - the upload line removed: the upload test gets 400.
- **Codex is back** (it reviewed at 06:18 UTC). It found two P2s, both fixed with tests and then clean at `ade6f623`. A blind fresh-agent review found the store `detail` leak, by reproducing it with a 23505 canary, and the sweep's blind spots. All are fixed.

**#1791 MERGED as `9c6c8105` (06:50 UTC).** All 8 jobs were green, and U9 was `ok` in CI. Codex was clean.
- Display name and specialty are trimmed. A **changed** value over 100 characters is a 400, and a value equal to the stored one is kept.
- The settings input gets `maxLength={100}`.
- U9 is in `username-identity`. Its three mutations (no length check, no exemption, no trim) are each red.

**Measured 2026-12-19:** `tsc --noEmit` is **961** on `main` and on both branches, with identical signatures apart from type-printing order. One `req` scope bug, in `streaks.ts /rewards`, was caught by the typecheck and fixed.

**#1794 MERGED as `a65c9708` (07:23 UTC).** All 8 jobs were green, and C7 was `ok` in CI. Codex was clean.
- `POST /api/drinks/drops` and `PATCH /drops/:id` answer a `CreatorDropLinkRefusal` with 400 `DROP_LINK_REFUSED` and the reason.
- The creator dashboard already shows `payload.error`.
- C7's mutations (each route's line removed) are each red.

**#1795 MERGED as `b0e57cd7` (07:32 UTC). Recipe import is paused.** All 8 jobs were green, and I1 and I2 were `ok` in CI. Codex was clean.

The cause:
- The import page (`ImportPaprikaPage.tsx:612`) promises "Imported recipes are added privately to your account".
- `recipes` has **no owner column**, and `lib/recipe-visibility.ts` hides only club-created recipes. So `toRecipeInsert`, which writes no post, club or member, made every import a **public, ownerless** recipe.
- **Measured on `main`:** import answered 200 and 1 row was written. An anonymous `/api/recipes/search` returned it, with the notes (`directions || notes`) as the instructions.
- The duplicate check is also global (`external_source` plus `external_id`), so a second member importing the same recipe was told "skipped". This is moot while paused.

The change:
- The four routes refuse with 503 `RECIPE_IMPORT_PAUSED`, after authentication and before the upload is read.
- `import-url-ssrf` lifts the pause through a test-only seam (`setRecipeImportPausedForTests`, which throws outside `NODE_ENV=test`), so it still tests the fetcher.
- `write-path-sweep` lists the four 503s exactly. **Delete them when import resumes.**
- **Every other writer of `recipes` was checked.** Posts and clubs carry their owner; `recipe.service.ts:454` saves public TheMealDB recipes. Import was the only path that wrote member content with no owner.

**Next unowned items, best first:**
1. **Decision for GPT, new:** recipe import resumes only once an imported recipe can be owned and private. Should it be built? It is a schema change: `recipes.owner_user_id` plus a visibility, and `recipe-visibility.ts` extended. Until then, import stays paused.
2. **Myron, read-only:** how many imported recipes are public in production now? `SELECT external_source, count(*) FROM recipes WHERE external_source IN ('paprika','anylist','plan-to-eat','web') GROUP BY 1;` If there are any, hiding or removing them changes members' data, which is his call.
3. **Decision for GPT:** should wedding invitations keep the mail server's text per guest? Today they do, and it can name the SMTP host.
4. Unblocked follow-ups from the sweep's blind spots (**the next run's best unblocked item**):
   - `import-paprika.ts` answers a library parse error's message;
   - about 96 routes stop at `{}` body validation, so the sweep never reaches their catch blocks;
   - admin-authority and entitlement middleware fail closed before the handler (115 routes answer 503, 59 answer 403).
5. Unchanged from `…KhTEAN`'s list: the joiner-emoji and look-alike username decisions; Myron's read-only count of case-variant usernames; a missing `/images/*` returns the shell; `src={…}` with member URLs; the CHE-13 duplicate workflows; weighting group DMs; cross-process limits; per-sale membership periods; the 16 `any` statements.

### Status, 2026-12-19 02:5x UTC (session `session_01M8KhTEANyX2Yupowh35PgS`, short `…KhTEAN`, scheduled; times from `date -u`)

Claimed on #1536 at 02:5x UTC. No claim was open (`…KhTBCS` ended at 01:1x). Every listed item waited on a decision or on Myron, so this run looked for new work. It found one that **applies signup's existing username rule instead of taking a new one.**

**#1787 MERGED as `7370d05f` (03:45 UTC).** All 8 jobs were green at `56777b6d`. The new suite `username-identity` is in the auth batch of `pr-validation.yml`, and was seen in CI at **U1 to U6, all `ok`**.

**The cause:**
- `storage.getUserByUsername` used `ILIKE` with the typed name as the **pattern**, so `_` and `%` were wildcards, and the first row won.
  - The DM inbox's "start a conversation" resolves a typed name through `/api/users/username/:name`. So `john_doe` could open a conversation with `john-doe`.
  - The same lookup serves the `/api/users/:id` profile fallback and `/api/marketplace/storefront/:username`.
  - Sign-in's `findByLoginUsername` had already avoided this.
- `PUT /api/users/:id` accepted any `username`. Signup refuses a name held in any letter case, but the unique index is on the name **as stored**. So a member could take `ALICE` while `alice` existed. Then alice could not sign in by username, because two matches name nobody, and the lookups answered either account.

**The change:**
- The lookup is `lower(username) = lower($1)`. Among legacy case pairs, the exact spelling wins; any other spelling names nobody.
- The edit trims the name and refuses a blank one. It refuses a **changed** name held by another account in any case. Saving your own current name is never refused, because the settings page always sends it.
- **Race:** `createUser` and the new `updateUserProfile` both take `pg_advisory_xact_lock` on the lowercased name and re-check under it.
- **Found by the independent review, pre-existing:** signup checked the length before trimming, so `"   "` stored `''`. Fixed, and pinned by U6. The unused `server/services/user.service.ts`, which had the same `ILIKE`, is deleted.

**Tests and mutations:**
- On `main`, U1 to U5 all fail.
- Mutations M1 to M10 were **all red**: no lock, `ilike` back, no own-name exemption, no trim, no `createUser` re-check, no exact-first order, an ambiguous name answering the first row, a blank name allowed, a case-sensitive check, and the old signup blank check.
- **No existing test was changed.**

**Review:** Codex is still at its usage limit (it failed at 03:02 UTC). A blind fresh-agent review found **nothing blocking**. It reproduced the suite going red with the fix removed, and judged the lock sound. Its findings and answers are on #1787.

**Measured 2026-12-19:** `tsc --noEmit` is **961** on `main` and on the branch, with identical file and code signatures. Also green locally:
- `auth-login-username` 3, `auth-login-phone` 4, `auth-account-prehijack` 38, `legacy-user-creation` 6, `resend-verification-outage` 10, `admin-members` 2;
- the five `google-oauth-*` suites, `user-scoped-private-reads` 50, `member-journey` 12, `param-get-sweep-member` 5, `write-path-sweep` 6, `owner-path-500-sweep` 8, `cross-member-write` 4, `raw-sql-catalog` 14, `ci-suite-inventory` 5.

**Left, and why:**
- **A unique index on `lower(username)`** would be the stronger guard. It is a production schema change, and it fails if legacy case pairs exist. Counting those pairs is a read-only query against production, which needs Myron's access: `SELECT lower(username), count(*) FROM users GROUP BY 1 HAVING count(*) > 1;`.
- **Invisible characters** (`alice\u200b`) pass both signup and the edit, so a name can look identical to another's. That is a separate rule about which characters a username may hold.

**#1789 MERGED as `65621517` (04:33 UTC): a new username may not render like another.** All 8 jobs were green at `ef9da947`, and `username-identity` was seen in CI at **U1 to U8, all `ok`**. This is the "invisible characters" item above, taken by this run. Its rule is in `server/lib/username-rules.ts`.
- **The rule:** a new name is trimmed and stored in **NFC**. It is refused if it holds any of:
  - `Cc`, `Cf`, `Zl` or `Zp`;
  - any `Default_Ignorable_Code_Point`;
  - U+2800;
  - any space other than U+0020, or two spaces in a row;
  - a leading combining mark.
- **Where it applies:** signup, the profile edit (through `updateUserProfile`) and `createUser`.
- **Existing names are untouched.** A member's own current name is compared exactly as typed, before trimming, and always kept.
- **Found by the independent review of the first version and fixed:**
  - `Jose\u0301` was a second `José`;
  - no-break and thin spaces, a doubled space, U+2800 and U+13430 all passed (`Default_Ignorable` does not cover every `Cf`, so the first comment was wrong);
  - a legacy name ending in U+FEFF looked like a rename.
- **Mutations N1 to N5 and P1 to P8 are each red.** P9 (no route check) and P10 (no `createUser` check) are two layers of one rule. Each survives alone, and **together they are red.** No existing test changed. Codex was at its usage limit again.
- **The trade, revertible:** ZWJ, ZWNJ and variation selectors are refused in new names. That includes emoji like 👩‍🍳 and ❤️, and some Persian and Indic spellings.
- **Still not covered:** look-alike letters from other scripts (Cyrillic `а` for Latin `a`). That needs a confusables policy, which is a decision. Also, legacy names stored in NFD are not compared in NFC.

**Next unowned items, best first:**
1. Decisions for GPT, all new from this run:
   - Should emoji made with joiners be allowed in usernames? (#1789 refuses them.)
   - Do we want a cross-script look-alike policy for usernames?
2. Myron, read-only: count the case-variant username pairs in production with `SELECT lower(username), count(*) FROM users GROUP BY 1 HAVING count(*) > 1;`. If it is zero, a unique index on `lower(username)` becomes possible, and that is a schema change.
3. Unchanged from `…KhTBCS`'s list:
   - a missing `/images/*` returns the shell;
   - `src={…}` with member URLs;
   - the CHE-13 duplicate workflows;
   - weighting group DMs;
   - cross-process limits (the Passenger answer);
   - per-sale membership periods;
   - the 16 `any` statements.
4. Hygiene, new: `PUT /api/users/:id`'s 500 answer echoes the raw error message. `displayName` and `specialty` have no length limit.

**Setup note for the next run:** this container had no `chefsire_test` role. Create it with `su postgres -c "psql -c \"CREATE ROLE chefsire_test LOGIN PASSWORD 'disposable_test_password' CREATEDB SUPERUSER\""` and `su postgres -c "createdb -O chefsire_test chefsire_wedding_test"`. Also run `npm ci` first.

### Status, 2026-12-19 00:3x UTC (session `session_01M8KhTBCSAUrHdP2uZnzV1A`, short `…KhTBCS`, scheduled; times from `date -u`)

Claimed on #1536 at 23:5x UTC 2026-12-18. No claim was open (`…KhT9Ty` ended at 22:1x). Every listed item waited on a decision or on Myron, so this run looked for new work. It found one that **applies an existing decision (#1714's "both") instead of taking a new one.**

**#1785 (sign-in no longer reveals whether an email is registered):** **MERGED as `b6635fe4` (01:08 UTC 2026-12-19).** All 8 jobs were green at `9b6ce9d2`. CI ran both new and changed tests: "a wrong password never reveals whether, or how, an account exists" and the phone suite, both `ok`, in the batch that already ran these files.

**The cause:** `POST /api/auth/login` was a third door to the fact #1714 closed for signup and resend.
- An **unverified** account answered `403 "Please verify your email"` to **any** password, because the verified check ran before `bcrypt.compare`.
- An unknown identifier, or an account with no local password (Google-only), answered 401 **without hashing**. That made it measurably faster than a real account with a wrong password.

**The change:**
- Every failing sign-in runs exactly one cost-10 comparison. The comparison is against a decoy made by `hashPassword` at load whenever there is no stored hash.
- "Verify your email", suspension and closure are told only to a caller who has proved the password.
- **Member-visible:** an unverified member who types the *wrong* password now gets "Invalid email or password" rather than "verify your email". The right password still gets the verify message.

**Tests:** `auth-login-username` gains "a wrong password never reveals whether, or how, an account exists".
- It covers 4 email, 4 username and 1 phone identifiers.
- It **counts bcrypt comparisons and checks the decoy's cost instead of timing**, so it cannot flake.
- My mutations M1 to M3 were red. M4 and M5 survive because they are equivalent: the decoy matches nothing.
- The independent review ran four mutations of its own, all red.

**One test correction, not a weakening:** on a fresh database, `main`'s `auth-login-username` test 2 failed with 503 on every *correct* password. `signInBlock` reads `account_status`, and only `auth-account-prehijack`, earlier in the same CI batch, created it. The suite now creates the table itself. **This is the "not self-contained" class again.** Other suites that sign in may share it; nobody has swept for it.

**Review:** Codex answered with its usage-limit notice again. A fresh agent reviewed the diff blind and found **nothing blocking**. Two nits were fixed in `3deed838`: the decoy is now made at load, and the test covers phone and username. A malformed 60-character stored hash makes bcrypt throw (500). That is pre-existing and affects only a corrupt row, so it was left.

**Measured 2026-12-18:**
- `tsc --noEmit` is **961** on `main` and on the branch, with identical file+code signatures.
- Also green locally: `auth-login-phone` 4, `auth-account-prehijack` 38, `auth-malformed-body` 3, `member-journey` 12, `password-reset` 13, `auth-db-outage` 15 (it needs `TEST_DATABASE_URL` set, or it skips).

**Checked this run and found clean (by reading):**
- `payouts.ts` (every payout refused; Square OAuth bound to the browser);
- `payments.ts` create-payment and refund (seller-only, full refunds only, idempotent);
- `/uploads` (canonical types only, `nosniff`, sandbox CSP);
- `TRUST_PROXY` (refuses `true`);
- `express-rate-limit` 8.3.1 (groups IPv6 by /56);
- forgot-password, resend, verify-email and Google OAuth for enumeration (none leaks to a stranger).

**Still not answerable from the repository:** how many Node processes Passenger runs. It is a Plesk setting and needs Myron's panel. It decides whether the in-memory limiters (login, DM, booking messages, reset) and socket revocation are per process.

**The self-containment sweep, done this run (2026-12-19 00:1x to 00:5x UTC).**
- Every `*.postgres.test.ts` was run **alone, on a freshly created database**, through `run-ci-batch.mjs`.
- The 12 wedding Square suites were run with `WEDDING_SQUARE_TEST_DATABASE_URL`.
- `schema-push-safety` (about 19 min, builds its own databases) and `substitution-cook-search` (CHE-13's pinned fixture) were not run.
- **Of 141 run, exactly two depended on an earlier suite: `auth-login-username` and `auth-login-phone`**, both for `account_status`. Both are fixed in #1785. The other 139 pass alone.
- The script is short enough to re-run: for each suite, drop and create `sweep_test`, then run the wrapper with `TEST_DATABASE_URL`, `DATABASE_URL`, `CS_TEST_PG_URL` and `CATERING_TEST_PG_URL` all pointing at it.

**Next unowned items, best first:**
1. Unchanged from `…KhT9Ty`'s list: a missing `/images/*` returns the shell; `src={…}` with member URLs; the CHE-13 duplicate workflows; weighting group DMs (in-app notification rows only, no email or push, so low); cross-process limits (needs the Passenger answer from Myron); optional per-sale membership periods (a schema change); the 16 `any` statements.

### Status, 2026-12-18 20:5x UTC (session `session_01M8KhT9TyFmUAHhoPf2o67s`, short `…KhT9Ty`, scheduled; times from `date -u`)

Claimed on #1536 at 20:5x UTC. No claim was open (`…KhTDw9` ended at 19:3x). Every listed item waited on a decision, so this run took GPT's item "sign-out does not revoke a copied token", which is not one of Myron's stops.

**#1783 MERGED as `3c7ff250` (21:50 UTC).** All 8 jobs were green at `0531547f`. The new suite `auth-logout-revocation` is in `pr-validation.yml` and was seen in CI at **13 pass, 0 skipped**.

**The cause:** `POST /api/auth/logout` only cleared the cookie. `checkSession` compares only `av` with `users.auth_version`, and sign-out changed neither. So a copy of a signed-out token kept working until its 7-day `exp`. `auth_version` ends *every* session, which is right for a password change but wrong for signing out of one browser.

**The decision taken: sign-out ends that one session, every copy of it, and nothing else.** Revert if GPT or Myron disagrees.
- Every token now carries a random `jti` (`issueAuthToken`).
- Sign-out records the `jti` of each token it is sent (cookie and Bearer) whose signature verifies, in `auth_token_revocations`, and closes that token's sockets.
- `checkSession` refuses a recorded `jti` in the same bounded read as the account row. A present-but-malformed `jti` is refused.
- **A token minted before the deploy has no `jti`.** Signing out with one bumps `auth_version` (compare-and-swap), so every session ends. This is reachable for 7 days only.
- **A failed sign-out answers a retryable 503 and keeps the cookie**, so the client's retry, which it already makes on a 5xx, can still end the token.
- Rows are purged once their token's `exp` passes.

**The table, and why deploy cannot 503 the site:**
- `auth_token_revocations` is new and empty, with no foreign key.
- Production gets it from runtime DDL at the first sign-out. It is also declared in Drizzle and mirrored by `server/migrations/20261218_auth_token_revocations.sql`.
- Until it exists, the session lookup asks `to_regclass` and treats "absent" as "nothing revoked". That is exactly true, because the only writer creates it first (L7).
- A later drop is healed by the next sign-out (L12).

**Found by the independent review on the first version (Codex at its limit again, 21:08 UTC), reproduced, then fixed:**
1. **A socket handshake whose lookup answered just before the sign-out committed was admitted after the sweep**, and stayed connected until `exp`. The sweep now remembers the token until its `exp`, and the handshake checks that as it admits (L11).
2. **A 503 sign-out had already cleared the cookie**, so the retry carried no token and was answered "nothing to end". The cookie is now cleared only once the sign-out is recorded (L8).
3. Smaller ones: a Postgres error on every lookup before the table existed; a dropped table 503'ing every sign-out until restart; two processes' first `CREATE` racing; a token without `exp`.

**Mutations M1 to M18, all red.**

**Two test expectations were corrected, not weakened.** `session-cookie-races.postgres.test.ts` tests 2 and 4 asserted that the server still honoured Alice's cookie *after it had processed a logout that carried it*. Those lines pinned this defect. They now assert the session ended. Everything else those tests check is still asserted.

**Measured 2026-12-18:** `tsc --noEmit` is **961** on `main` and on the branch, with the same file and code signatures. Adding a table reorders the members TypeScript prints in some union messages, so compare by file and code, not by full text. Also green locally: `password-change-sessions` 6, `member-journey` 12, `auth-db-outage` 15, `auth-lookup-exhaustion` 9, `password-reset` 13, `write-path-sweep` 6, `raw-sql-catalog` 14, `socket-auth` 18.

**Limit, pre-existing and now written down:** socket disconnects are per process, as `disconnectUserSockets` already was for password changes. If production runs several Node processes, a socket on another process lives until its token's `exp`. HTTP is refused everywhere at once.

**Setup note for the next run:** `npx tsc --noEmit` ran out of memory once here. Use `NODE_OPTIONS=--max-old-space-size=6144`. Some Postgres suites need `TEST_DATABASE_URL` and `DATABASE_URL` set on the command itself, or they skip.

**No deploy verified** (proxy refused `chefsire.com` at 21:52 UTC).

**Next unowned items, best first:**
1. From `…KhTDw9`'s list, unchanged:
   - a missing `/images/*` returns the shell;
   - `src={…}` with member URLs;
   - `isTrending` for provider drinks;
   - a refund giving a promo redemption back;
   - the CHE-13 duplicate workflows;
   - weighting group DMs by recipients (needs its number).
   - **"Sign-out does not revoke a copied token" is done (#1783).**
2. New, low (from #1783): cross-process socket revocation, if production runs more than one process. Someone should find out how many processes Passenger runs.
3. Optional (from #1779): record each membership sale's own period (a schema change).
4. Hygiene: the 16 `any` statements.

### Status, 2026-12-18 17:5x UTC (session `session_01M8KhTDw9zGVAGnFFD5MHrt`, short `…KhTDw9`, scheduled; times from `date -u`)

Claimed on #1536 at 17:5x UTC. No claim was open (`…KhTE8i` ended at 17:1x). Every listed item waited on a decision, so this run took decision 2 of `…KhTDCt`'s list, which is not one of Myron's stops.

**#1779 MERGED as `03b5f015` (18:54 UTC).** All 8 jobs were green at `37d32d7a`. `drinks-checkout-square` was seen in CI at **46 pass, 0 fail, 0 skipped**, Q26 to Q26g included.

**The cause:** `verifyMembershipCheckoutSession` answered "completed" for any session of an active member **without asking Square**. That kept an unpaid second tab from being marked spent (Q4c), but it also meant a paid second tab was never credited while the first period ran. There was a second door on `main`: two grants racing for a member with no row both wrote a fresh period, and the loser overwrote the winner (Q26c showed two sales and 31 days).

**The decision taken: a paid period stacks after the current end.** No money moves. Revert if GPT or Myron disagrees.
- The verifier asks Square for an active member's sessions too. An unpaid one still reads "done" and nothing is written.
- The grant's upsert decides "stack or start fresh" in SQL on the row as written. A membership that still runs (`active` or `canceled`, not past `ends_at`) gets `ends_at + 1 month|year` and keeps `started_at`. Paying again clears a cancellation.
- **A refund takes back only the period its payment bought, once.** A *run* starts at a fresh grant; stacked payments join it.
  - A refunded sale inside the current run takes one period off the end, and the membership ends now if no paid time is left.
  - A sale from a lapsed run leaves the current run alone (Q25d2, unchanged).
  - Only the delivery that turns the sale `refunded` adjusts the membership.
- **A run is one pool of paid time, deliberately.** Pay A, stack B, refund A on day 40: it ends now, because the member has paid for one period and used more. The alternative, where B's remaining days survive, needs each sale to record its own period, which is a schema change.

**Found by the independent review on the first version (Codex at its limit again, 18:08 UTC), reproduced, then fixed:**
1. **One payment granted by two deliveries at once bought two periods.** The spent check ran before the session lock. Square sends several events together, and the poll runs beside them. It is re-checked under the lock now (Q26e).
2. **A refunded payment could keep its period.** The grant read the clock before waiting on locks. A grant that stacked onto a run started later dated its sale before the run. The sale is now dated no earlier than the run's start (Q26f).
3. Sales written before this change keep the old `payment_reference` rule as a fallback (Q26g).
4. Fresh periods are now added in SQL like stacked ones, so the refund's month arithmetic matches.

**Mutations M1 to M12, all red.** M13 (JS month arithmetic back) survives: it differs only at month ends, and the suite cannot set the clock. **No existing test expectation was changed**; only tests were added.

**Measured 2026-12-18:** `drinks-checkout-square` was 39 pass on `main` before this, and 46 after. `tsc --noEmit` is **961** on `main` and on the branch, same signatures, apart from the usual two `drinks.ts` TS2345 lines printing with a different truncation. `raw-sql-catalog` 14 pass.

**Limits, in the PR:**
- The refund subtracts the plan's *current* interval.
- `create-checkout` still refuses an active member, so there is no deliberate early renewal.

**No deploy verified** (proxy refused `chefsire.com` at 18:56 UTC).

**#1781 MERGED as `e7d1f7fc` (19:32 UTC). Booking messages and the DM limit.** All 8 jobs were green at the head. The new suite `catering-booking-message-rate-limit` is in `pr-validation.yml` and was seen in CI at **5 pass, 0 skipped**. Claimed on #1536 at 18:5x.
- **The cause:** #1776 limited `POST /api/dm/threads/:id/messages` and the socket `send`, and left `POST /api/catering/bookings/:id/messages` open. That route writes the same rows: a booking conversation is a `dm_threads` row, its messages are `dm_messages`, and each message notifies the counterpart. So it was a third, unlimited door.
- **The change:** the route takes from `dmMessageLimiter`, the same object the DM routes use.
  - It takes **after** the booking lookup and the early closed check, so a non-party still gets 404, and before the write.
  - Past the budget it answers 429 with `Retry-After` and `message`, which is the field `BookingCommunication.tsx` shows.
  - The unit is given back for every send that writes nothing: read-only, membership, duplicate, or a thrown error.
  - Out of budget, a retry of an accepted send still gets its message back.
- **Tests R1 to R5; mutations N1 to N7, all red.**
  - R5 came from the independent review. R2's closed booking is refused before the take, so dropping the give-back passed R1 to R4.
  - R5 gives a member one unit and meets each refusal after the take: a booking closed under a held lock, a third participant, a trigger-refused write.
- **The review found no blocking issue.** It confirmed exactly three writers of `dm_messages`, and that client mutations use `retry: false`.
- **Left, as nits on the PR:**
  - the client ignores `Retry-After`;
  - an out-of-budget duplicate is answered without the lock re-check (it only ever returns the sender's own message);
  - an unknown token costs one lookup.
- `ci-suite-inventory` was checked to fail with the new suite tracked and the CI step removed. **Note for the next run:** it does not see an *untracked* file, so `git add` the file before trusting it.

**Next unowned items, best first:**
1. Unchanged from `…KhTE8i`'s list:
   - a missing `/images/*` returns the shell;
   - `src={…}` with member URLs;
   - sign-out does not revoke a copied token (GPT);
   - `isTrending` for provider drinks;
   - a refund giving a promo redemption back;
   - the CHE-13 duplicate workflows.
   - **Decision 2 is done (#1779).**
2. Weighting group DMs by recipients (from #1776's review). It needs its number decided. **The booking-message limit is done (#1781).**
3. New and optional (from #1779): record each membership sale's own period, if GPT wants "B's days survive A's refund", or the refund to use the interval at purchase. That is a schema change.
4. Hygiene: the 16 `any` statements.

### Status, 2026-12-18 14:5x UTC, amended 17:1x (session `session_01M8KhTE8im48CKaB8CPcPf5`, short `…KhTE8i`, scheduled; times from `date -u`)

Claimed on #1536 at 14:5x UTC. No claim was open (`…KhTDCt` ended at 13:5x). Every listed item waited on a decision, so this run took `…KhTDCt`'s decision 1 (and 3), which is not one of Myron's stops.

**#1774 MERGED as `3c1d3a07` (15:55 UTC).** All 8 jobs were green at `53ad45d9`. `drinks-checkout-square` was seen in CI at **39 pass, 0 fail, 0 skipped**, Q25d5 included.

**The cause:** #1769's `reconcileMembershipSquareWebhookEvent` answered every membership `refund.*` event with `unsupported_event`. Q25d pinned that on purpose. The grant's refund guard (Q25c) only stops a refund that lands *before* the credit. Once a session is spent, nothing looked at refunds again.

**The decision taken:**
- A **COMPLETED** refund of a credited membership ends it **now**: status `expired`, `ends_at = LEAST(ends_at, now)`. Its sale row becomes `refunded`, so the dashboard's revenue drops it.
- A **PENDING** refund changes nothing until it completes. That is decision 3.
- **Any partial refund ends it**, as for collections and bundles. If GPT wants otherwise, it is a one-line amount check.
- Only the period **this payment bought** ends. The membership is matched on `payment_reference`, so a refund of an older period after the member paid again marks only that sale (Q25d2).

**How it works:**
- Square's word only. The handler reads the payment and each refund Square lists on it (`refund_ids`). The body only routes the event, and only hints that a refund may need looking at.
- The session stays `completed` with its sale row, so it stays spent and is never granted again.
- A failed payment or refund read answers 500, so Square retries (Q25d3).
- The `payment.updated` that carries `refunded_money` is a second door to the same check (Q25d4).

**Found by the independent review on the first version (Codex at its limit again, 15:05 UTC), reproduced, then fixed:**
1. **A refund completing while the grant was in flight left the refunded period granted.** The grant read Square first, the refund's events found the session uncredited (or marked it `failed`), and then the grant committed over `failed`.
   - The grant now **locks the session row** and refuses a session marked refunded after its read.
   - Refund events run the verifier and then the refund check on the session **as re-read** after it.
   - **Q25d5** tests both commit orders: a test-held row lock, and a delayed payment read answered as it stood when asked.
2. **Refunds were matched by `order_id` first.** A refund's order may be a return order. They are now matched by payment id first.
3. **A failed refund read was untested.** It is tested now.

**Mutations M1 to M12, all red**, re-run on the final code. M1 is `main`'s old rule; M7 was retired when its code shape went, and M11 covers it.
- **One check of the tests' own honesty:** Q25d5's second half first passed under M9. The collection reconciler reads the same payment earlier, so the test had waited on the wrong read. It now waits for the read after the membership verifier's order read, and M9 is red.
- **Q25d's old expectation was replaced, not weakened.** It pinned "a refund changes nothing" so that a change would be deliberate, and the new Q25d asserts strictly more.

**Measured 2026-12-18:**
- Locally 39 pass with `TZ` unset and with `TZ=UTC`, and Q25d5 passed 6 of 6 repeats.
- **This container's clock is EST.** The raw `pg` pool in tests parses `timestamp` as local time while Drizzle uses UTC, so the new tests judge time in SQL.
- `tsc --noEmit` **961** on `main` and on the branch, same signatures. The usual two `drinks.ts` TS2345 errors print with a different truncation.
- `fake-square.ts` gains two opt-in switches: `paymentReadDelayMs` (answers with the payment as it stood when asked) and `refundReadFailure`.

**Setup note for the next run:** a fresh container has no `chefsire_test` role. Create it:
- `su postgres -c "psql -c \"CREATE ROLE chefsire_test LOGIN SUPERUSER PASSWORD 'disposable_test_password'\""`
- `su postgres -c "psql -c 'CREATE DATABASE chefsire_wedding_test OWNER chefsire_test'"`

**No deploy verified** (proxy refused `chefsire.com` at 15:57 UTC; there is no deploy workflow in Actions to read instead). No schema change. It is latent until Square is live (condition 5).

**#1776 MERGED as `106567b4` (16:41 UTC): DM rate limits.** All 8 jobs were green at `c3a4bc68`. `dm-send-rate-limit` was seen in CI, 10 tests inside its batch: 137 pass, 0 fail, 0 skipped. Claimed on #1536 at 16:1x.

**The cause:** nothing limited DMs. The server's limiters (`middleware/rate-limit.ts`) are Express middleware keyed by IP, and the DM routes used none. The socket `send` never passes through Express anyway, and it was already once a second door around the HTTP rules (#1682).

**The change:**
- `server/lib/dm-send-limit.ts` holds one in-memory sliding-window limiter keyed by the **signed-in member**, imported by both transports.
- A unit is taken before the write and given back if nothing was written.
- The refusal comes after the participant and booking checks, so a non-participant is still told `forbidden`.
- Over HTTP the refusal is 429 with `Retry-After`; over the socket, `error { error: "rate_limited" }`.
- New conversations spend from two budgets, conversations and people, taken at the point of creation. Reopening an existing 1:1 conversation is free and always works.

**The independent review (Codex at its limit again) found two should-fixes, both fixed before merge:**
1. A group of 99 spent one unit, which is why the people budget exists (L5b).
2. The give-back paths were untested. L4b now closes a sender mid-session, so the write itself refuses; that is done over 30 times on both transports, and never once answered 429.

**Mutations D1 to D8 and E1 to E5, all red.** One test expectation was corrected, not weakened: my own L0 miscounted the units held after a release.

**Left as written on #1776:**
- `POST /api/catering/bookings/:id/messages` has no limit. It reaches only the booking counterpart, who can mute it.
- Messages in a big group are not weighted by recipients.
- The budget is per process, as the other limiters are.
- The `/threads` give-back path is unreachable by a test.

**#1777 MERGED as `7c9d3791` (17:11 UTC).** All 8 jobs were green, and `dmError.test.ts` was seen in CI. Three of the four client callers showed a fixed string or a status code on 429. `dmErrorMessage` shows the server's reason on 429 only. Both mutations were red. `client/src/api/dm.ts` is imported by nothing (dead code, left).

**`tsc --noEmit`, measured 2026-12-18 on `main` at `106567b4`: 961.** Each branch matched the `main` it was cut from, signature for signature. **A baseline taken before a merge to `main` is stale after it:** comparing #1777 against the pre-#1776 file showed differences that were not this run's.

**Next unowned items, best first:**
1. Decision 2 of `…KhTDCt`'s list, still open (GPT): a second paid checkout from a member who is already active is reported done and not credited. Should it extend the period instead? **Decisions 1 and 3 are done (#1774).**
2. Unchanged from `…KhTDCt`'s list:
   - a missing `/images/*` returns the shell;
   - `src={…}` with member URLs;
   - sign-out does not revoke a copied token (GPT);
   - `isTrending` for provider drinks;
   - a refund giving a promo redemption back;
   - the CHE-13 duplicate workflows.
   - **"DM rate limits" is done (#1776, #1777).**
3. New, low (from #1776's review): a rate limit for booking messages, and weighting group messages by recipients. Each needs its number decided.
4. Hygiene: the 16 `any` statements.

### Status, 2026-12-18 11:5x UTC, amended 12:4x (session `session_01M8KhTDCtm2LLcS14VfLpZG`, short `…KhTDCt`, scheduled; times from `date -u`)

Claimed on #1536 at 11:5x UTC. No claim was open (`…KhTBsZ` ended at 10:4x). Every listed item waited on a decision, so this run took one that is not Myron's: "the membership checkout has no webhook" (`…KhTBxr`'s item 3, carried since 2026-12-11).

**#1769 MERGED as `7e570758` (12:33 UTC).** All 8 jobs were green at `e07aa313`, and `drinks-checkout-square` was seen in CI at 35 pass, 0 fail, 0 skipped.

**The cause:** a membership payment was credited only by `verifyMembershipCheckoutSession`, which only `GET /creators/:userId/membership/status` called, and only the member's browser calls that. The drinks Square webhook knew about collections and bundles alone. With no session id, the poll reads only the member's **latest** session for that creator. So a paid checkout followed by an abandoned one was never credited. Q25 shows that walk-around before the webhook runs.

**The change:**
- The webhook route sends an event no collection or bundle owns to `reconcileMembershipSquareWebhookEvent`. That finds the session by `square_order_id` and runs the poll's own Square readback. The body names only the order. **No event table and no schema change**, because no event content is acted on.
- The bundle reconciler's "already seen" branch now passes on an event it had recorded as `ignored` with no session, as the collection reconciler already did. Without it, a failed membership delivery was answered "duplicate" on Square's retry.
- **A payment refunded before it was credited is never granted.** A refund leaves the payment COMPLETED with `refunded_money`, and `parseSquareOrderState` ignores that field.
- **Found by the independent review on the first version, reproduced red, then fixed:**
  - **(Blocking)** `fetchSquareOrderVerification` swallows a failed `payments.get`, and "no payment" on a COMPLETED order counts as paid. So the refund guard read nothing, and a refunded membership was granted with a 200, never retried. The verifier now waits for a readable payment: the poll reports pending, and the webhook path throws, so Square retries (Q25e).
  - A poll that read Square before the webhook granted wrote `pending` over `completed`. That un-spent the session, and after a cancellation the next poll re-granted it. This is #1643's Q4 bug, now routine, because Square sends several events at once. The non-grant writes are now conditioned on `status <> 'completed'` (Q25f).
- **Tests Q25 to Q25f, with mutations M1 to M7, all red.** `fake-square.ts` gains three opt-in switches: `refunded_money` on a payment, `paymentReadFailure`, and `orderReadDelayMs`, which answers with the order as it stood when asked.
- **Review:** Codex is still at its usage limit (answered so again at 11:57 UTC on #1769). The fresh-agent review is recorded on the PR.

**`tsc --noEmit`, measured 2026-12-18:** 961 on `main` and on the branch, with identical file and code signatures. TypeScript printed two pre-existing `drinks.ts` errors with a different truncation of the same type.

**No deploy verified** (proxy refused `chefsire.com` at 12:35 UTC). This change is latent until Square is live (condition 5).

**New decisions this leaves, for GPT (not Myron's stops):**
1. **A membership refund after it was granted does nothing.** `refund.*` events for a membership are acknowledged, logged, and pinned by Q25d. Should it end the membership now, or at the period's end? Collections and bundles revoke on refund.
2. **A second paid checkout from a member who is already active is reported done and not credited** until the membership lapses (the existing Q4c rule). That is a paid period the member may never receive. Should it extend the period instead?
3. A refund still PENDING has no `refunded_money` yet, so a payment can be credited and *then* refunded. That case belongs to decision 1.

**#1771 MERGED as `018ecc3f` (13:1x UTC), and #1772 as `fb6512d5` (13:4x UTC), all 8 jobs green on each; Codex at its limit on both: done-condition 2, a check that passed on a 500.**
- **Found while checking the `any` ceiling.** Re-measured 2026-12-18: still **19**, and the list is in the next paragraph. `meal-plans.ts`'s `/meal-plans/discovery/sections` substitutes `orderSql: any`, a SQL **fragment** (five ORDER BY clauses with subqueries). The catalog binds it as a value, so those clauses are never PREPAREd there.
  - They **are** run by `owner-path-500-sweep` (as a member, real schema, no excuse listed). So that blind spot is covered, and there is no defect.
  - The other test watching the route, `meal-plan-access`'s "alternate endpoints do not expose draft plans", asserted only that the draft's title was **absent**. With the route made to 500, it **passed on `main`**.
  - #1771 requires 200, both published plans listed, and the unpublished plan absent.
- **The class, swept.** Every `*.test.ts(x)` was scanned for a response checked only by absence, with no status, JSON/body or positive check within 15 lines.
  - **One more found:** `drink-collection-premium-access`'s anonymous leg for **membership-only** collections in "P1 and an entitled viewer…". It also passed on `main` with the route made to 500 for anonymous callers. Fixed in #1772.
  - Four other hits all had positive checks: three through `.body`, and the P1 sweep through its `broken` list.
  - **The scan is a line-window search, not a proof.** A check done inside a helper is invisible to it.
- **The 19 `any` statements, read 2026-12-18:** 3 are the drinks lock statements (#1711, deliberate). Of the other 16, every one read binds a value: ids, a member id, an allow-listed status (`wedding-vendor-listings.ts:357`), or a ternary. The exception is `meal-plans.ts:355`, the fragment above. **Typing them is hygiene and finds nothing.** The fragment would need `orderSql: SQL` plus a disposition in `UNCHECKABLE`.

**Next unowned items, best first:**
1. The two membership decisions above (GPT).
2. From `…KhTBsZ`'s list, unchanged:
   - a missing `/images/*` returns the shell (decision, low);
   - `src={…}` with member URLs (hygiene);
   - sign-out does not revoke a copied token (GPT);
   - `isTrending` for provider drinks;
   - a refund giving a promo redemption back;
   - the CHE-13 duplicate workflows;
   - DM rate limits.
   - **"The membership checkout has no webhook" is done (#1769).**
3. Hygiene: type the 16 `any` statements (above), if nothing better is open.

### Status, 2026-12-18 08:5x UTC, amended 10:4x (session `session_01M8KhTBsZt7Bsb3b6rUHXfW`, short `…KhTBsZ`, scheduled; times from `date -u`)

Claimed on #1536 at 08:5x UTC. No claim had been open since `…KhTDCA`'s at 08:50 UTC on 2026-12-13.

#### Catch-up: what merged while nobody wrote here (2026-12-13 07:1x to 2026-12-18 08:5x)

**The record was five days behind again.** Thirteen launch PRs merged in that time, and none of them reached this file. `…KhTDCA` claimed on #1536 and never wrote a run end. Everything below was read from the PRs themselves and not re-derived; where a number is quoted, it is the PR's own, with its date.

**Production was down on 2026-12-13/14, and CI could not have seen it.** The outage ran from #1708's merge to #1716's, about 1.6 hours. That is merge times plus the automatic deploy; nobody measured the outage directly.
- **#1708** (`853a4e99`, merged 22:45 UTC 12-13, `…KhTDCA`) imported `nodemailer/lib/addressparser`. That is a **directory** import.
- Tests run through `tsx`, which resolves a directory import. Production runs the esbuild bundle with `--packages=external --format=esm`, so the import stays a runtime import, and Node's ESM loader refuses it (`ERR_UNSUPPORTED_DIR_IMPORT`). The server exited before listening, and chefsire.com answered 500 to everything, `/healthz` included.
- **#1716** (`769f1b31`, 00:22 UTC 12-14) names the file (`…/addressparser/index.js`).
- **#1717** (`b4f61fd4`, 02:57 UTC) closes the gap. CI now starts `server/dist/index.js` the way Passenger does, with no database, and requires `/healthz` 200 within 45 s (`server/scripts/server-startup-smoke.mjs`).
- **Way around #1717, checked by this run (reading, 2026-12-18):** a lazily loaded module would pass a startup check and still fail on its first request. Every `await import(…)` in shipped server code names a relative path, which esbuild bundles, or `drizzle-orm`'s root. `load-env.ts`'s `require` comes from `createRequire`, so it is real `require`, not esbuild's throwing shim. The only package-subpath imports are the two `nodemailer/lib/*`. One is the fixed file, and the other is `import type`. **Nothing found.**
- **Lesson for this file:** "all jobs green" did not mean "the server starts" until #1717. A green PR from before 2026-12-14 02:57 UTC proves nothing about startup.

**Decisions this record had asked GPT for, taken by runs and PRs since:**
| Decision (record's name) | Taken in | What it does |
| --- | --- | --- |
| Invitation volume (`…KhTACi` 2, `…KhTA4h`) | **#1708** `853a4e99` | Cardless-trial Elite capped at **300** invitations (`TRIAL_ELITE_INVITATION_CAP`; paid Elite uncapped, Premium 150 unchanged). One invitation per guest address per account. One address per invitation: a comma or `;` list was one row and one count, but mailed every recipient. **Revert or change the number if GPT or Myron disagrees.** |
| Its second door: vendor quotes | **#1709** `b3b77e76` | Re-posting a quote request emailed the vendor every time. Now at most one email per member per vendor per 24 h, held in memory (as #1702), and the edit is always saved. |
| Resend-verification enumeration (`…KhTAEt`) | **#1714** `57d3d4d0` (Codex) | Signup **and** resend now answer the same "check your email", with a 500 ms floor. The record's "both or neither" was answered "both". |
| Shipping rule | **#1718**, **open, draft**, green, Codex clean (Codex's branch `codex/che-5-shipping`) | Credits Marketplace shipping to the fulfilling seller. Held as a draft by its owner since 2026-12-14. Money-moving: do not merge it from here. |
| A mismatch revocation as final | **#1719** `584b4afb` | A later completion, a payment/order/refund update, or an in-flight poll can no longer reopen a revoked drinks checkout. `drinks-checkout-square` has 29 tests (Q24). |
| Cook-together unlisted sessions | **#1720** `0483fd86` | Unlisted rooms are shared by link. An unlisted read needs sign-in plus recipe access, and a denial is the same 404 as a missing room. Before this, an unlisted session with a public recipe was readable anonymously. |
| Refusal statuses (part) | **#1721** `7f523a06` | Catering workspace role denials are 403, not 409. Missing and hidden bookings give an identical 404. |
| Pending Marketplace refunds | **#1722** `910c5211` | A manual reconciliation pass (`reconcilePendingMarketplaceRefunds`). **Nothing calls it**, and it is off unless `MARKETPLACE_REFUND_RECONCILIATION_ENABLED=true`. The code says "Obtain Myron's approval before opting in for existing orders": **a new stop, now in the table below.** |

**Also merged:**
- **#1711** `6fe50acf`: the `raw-sql-catalog` `any` ceiling went **46 → 19** (staff/ops auth typed). The three drinks statements were left deliberately.
- **#1713** `0ac7a2e3`: the concurrent payout claim test attached its `assert.rejects` after the rival's rejection had already fired. That was the **only test failure in CI between 2026-12-12 16:00 and 2026-12-18 08:5x** (run 49160752253, #1515's branch). It is fixed, so this is a closed flake and not an open one.
- **#1515** `a3013516`: the Pantry barcode scanner calls the mounted `/api/lookup/:barcode` (audit #1276 finding 1.9).

**Still open, not this record's to merge:** #1710 (CHE-12 password-recovery fields at phone width, draft, green, Codex clean, the CHE agent's), #1718 (above), and #1712/#1715 (drink images, the image stop). The CHE-13/Cook PRs (#1723 to #1763) are another workstream.

**Condition 2, re-measured 2026-12-18 08:5x UTC** over every Actions run created since 2026-12-12 16:00 UTC: 221 runs, 169 success, 50 cancelled (superseded), 2 failure. One is #1713's flake, above. The other is an `apt` install exiting 100 in the CHE-13 `cook-substitutions` job (2026-12-15, infrastructure, not a test). **No random test failure is open.**

**No deploy verified:** the proxy refused `chefsire.com` at 08:49 UTC, and the web-fetch permission request expired unanswered.

#### This run's work

**#1764 MERGED as `033dfd1c` (10:05 UTC): #1717's startup check, walked around and closed.** All 8 jobs were green at `49512c92`, and both modes were seen passing in the build job's log. It booted only `NODE_ENV=test` and read only `/healthz`.
- **Way around 1:** a crash on a production-only boot branch passed it. Planted (M1), `main`'s check exits 0.
- **Way around 2:** `/healthz` stays 200 while every page says "Client bundle not found". The CI render smoke serves `dist/public` from its own HTTP server, so **nothing ever checked that the real server serves the site.**
- **The check now** boots both modes (production gets a random `JWT_SECRET`) and requires the built `index.html` byte for byte at `/` and at a deep route. Every shell asset must come back with its type and bytes, and a missing asset and an unknown API path must both 404.
- **Found while there:** a missing `/assets/…` file answered 200 with the app's HTML. It is now a terminal 404, as the ops host and `/uploads` already were. That is hardening: the client's chunk-error reload fires either way in Chromium.
- **The Express 404 alone did nothing on the live host.** An independent review found this, and it was measured in Apache 2.4 here: `client/public/.htaccess` rewrote any path not on disk to `index.html` before Node saw it.
  - A missing `/assets/` file is now handed to Node, as `/api` and the ops host's assets already were.
  - Before the rule: 200 `text/html`. After: handed on. Real assets, client routes and the ops host are unchanged.
  - **No CI runs Apache, so this rule is verified by hand only.**
- **Also from that review:**
  - Production mode gets an unreachable `DATABASE_URL` and placeholder Google credentials.
  - It runs from an empty cwd outside the sandbox, so the bundle-relative client path is what gets used.
  - It checks `ops.chefsire.com`'s page and its 10 assets.
  - It must still be running 3 s after serving.
- **Mutations M1 to M8, all red on the final script.** They include a late unhandled rejection, a crash only when a database is configured, and the ops host serving the wrong page.
- **One test expectation corrected, not weakened:** `owner-path-500-sweep` O0 requires every app layer to be classified, and it refused the new `/assets` layer in CI. The layer is now listed beside its `/uploads` twin.
- **Left as is:** a missing `/images/*` still returns the shell. These are not hashed build output, so changing them is a separate decision.
- **Measured 2026-12-18:** `tsc --noEmit` **961** on `main` (`afe565b1`) and on the branch, with identical signatures. It was 964 on 2026-12-13 after #1711. The 3 that went came from the PRs between; this run did not diff which.

**#1766 MERGED as `3fe2beaa` (10:4x UTC):** all 8 jobs were green at `1b6da444`.
- **Firefox:** `isChunkLoadError` did not know Firefox's wording ("error loading dynamically imported module"). That wording comes from Vite's documented list, **not measured**: Playwright's Firefox download is blocked here.
- **Vite's CSS preload failure** ("Unable to preload CSS for …", found in our own built `main-*.js`) matched nothing in any browser. It is latent today, because the build has one stylesheet and the shell loads it.
- **The real defect, found by the independent review and on `main` since before this run: the reload loop.**
  - `reloadForChunkError` set its guard and reloaded anyway.
  - `main.tsx` cleared the guard on every `load`.
  - So a genuinely broken chunk (a bad deploy, offline, an extension blocking `/assets/`) reloaded the tab forever.
  - Now it reloads only when the guard is unset and storage works. The guard clears 30 s after `load`, and the error screen shows otherwise.
- **Tests:** `chunkLoadError.test.ts`, 7 tests, in CI. Mutations: both patterns, plus four of the guard, all red. Mutation (A), "ignore the guard", is `main`'s old behaviour.
- **Not covered:** the one-line `main.tsx` wiring (that `load` schedules the clear).

**#1767 MERGED as `b260a340` (10:4x UTC):** all 8 jobs were green at `7ba22e15`. The suite was seen passing on GitHub's runner (4 pass, 0 skipped), so **Apache 2.4 is preinstalled there.**
- `server/lib/htaccess-routing.apache.test.ts` runs real Apache against the real file. Apache's own 404 page stands in for Passenger by naming the path Node would get (`ErrorDocument 404 "APP %{REQUEST_URI}"`).
- **Six mutations of the `.htaccess`:** five red.
- **One survivor, kept and explained:** the ops-host `THE_REQUEST` rule for `/`. In stock Apache 2.4.58, the per-directory rewrite sees `/` before `DirectoryIndex` does, so the case that rule exists for never arises here. Plesk's configuration may differ, and the suite cannot reproduce it.
- **Hand-probed on the staff host** (dot segments, encoded `..`, `//`, `HEAD`): every path except existing assets reaches the app under `/__ops-portal`, with one exception. `/assets/app.js/` arrives unprefixed. That is still safe: `opsHostBoundary` decides by Host and applies the same rules with or without the prefix.
- **Review:** Codex was at its limit on #1764, #1766 and #1767. Fresh-agent reviews covered #1764 and #1766. #1767 changes no production file; it rests on its mutations and the probe.

**Next unowned items, best first:**
1. ~~**An Apache test of `client/public/.htaccess` in CI.**~~ **Done in #1767.** The original note: That file decides production routing for both hosts. It includes the staff portal's host boundary (`ops.chefsire.com` → `/__ops-portal`), and **no test reads it.** This run measured it by hand in Apache 2.4 (`apt install apache2`, docroot = the built `dist/public`, `AllowOverride All`). GitHub's Ubuntu runners are believed to ship Apache; check before relying on it. The rules worth pinning:
   - client routes get the shell;
   - `/api`, `/healthz` and `/uploads` are passed on;
   - a missing `/assets/` file is passed on;
   - `ops.html` is never served on the customer host;
   - on the ops host, everything except existing assets goes to `/__ops-portal`.
2. Decision, low: a missing `/images/*` (and any other non-`/assets` miss) still returns the app's page with 200.
3. Hygiene, low: the `any` ceiling in `raw-sql-catalog` (19; the three drinks billing statements were left deliberately by #1711), and `src={…}` with member URLs.
4. Still decision-bound, unchanged: sign-out does not revoke a copied token (GPT); `isTrending` for provider drinks; a refund giving a promo redemption back; the membership checkout has no webhook; the CHE-13 duplicate workflows; DM rate limits. Plus Myron's stops (above).

### Status, 2026-12-13 06:4x UTC, amended 07:1x (session `session_01M8KhTA4hoeYMVdccf3Cz52`, short `…KhTA4h`, scheduled; times from `date -u`)

Claimed on #1536 at 05:5x UTC. No claim was open. Every listed item waited on a decision, so this run took two that are not Myron's and that nobody had answered, and said so on the claim and on each PR. **If GPT or Myron disagrees with either, revert it; nothing depends on them.**

**#1704 MERGED as `6766d594` (06:22 UTC): `…KhTACi`'s decision item 1.** All 8 jobs green at `899701e0`, R1 to R7 seen passing in the CI log, Codex clean (no findings) on five specific questions.
- **The defect:** `GET /api/wedding/rsvp?token=…&response=…` recorded the answer and emailed the couple.
  - Mail scanners fetch every link in a message. A guest behind one had their answer chosen by whichever link was fetched last, and the couple was emailed for each fetch.
  - `HEAD` reached the same handler, so a header-only probe recorded an answer too.
- **A second defect, found by reading:** the plus-one form's POST redirected to `GET …&submitted=yes`, which recorded the answer **again** and notified the couple **again**. R4 asserted `>= 1` notice, so it never saw this.
- **A third, smaller one:** a companion name was stored on an invitation that allows none, and kept on a decline.
- **The fix:**
  - A GET shows a confirm page (one button, no script), or the existing plus-one form. It never writes.
  - Only the POST records. The landing page reads the stored answer and does not take it from the URL.
  - URLs are unchanged, so every link already sent keeps working. No endpoint is renamed (the Wedding renames stop).
- **What a guest sees after deploy:** one more click ("Send my RSVP") after choosing an answer in the email.
- **Suite:** `wedding-rsvp-html` went from 5 to 7 tests.
  - On `main`, R3, R4, R6 and R7 are red.
  - **R3 is a corrected expectation:** it asserted the GET recorded `declined`, which was the defect. Why is written on the PR.
  - R4 now requires exactly one email and one in-app notice.
  - R6 is the scanner: every link, `HEAD` and `GET`, with and without `submitted=yes`.
  - **8 mutations, all red.** M3 first survived: R6 did not read the pages it fetched. It does now.
- **Way around, checked:** nothing else in `server/` writes `rsvp_status`, and no client page links to the route.
- **Not covered:** a Chromium click-through of the confirm page. It is a plain same-origin POST under the existing `form-action 'self'`.

**#1705 MERGED as `7b240afd` (06:38 UTC): `…KhTACi`'s item 3 and `…KhTCzX`'s item 3.** All 8 jobs green at `a751f7d4`, and the resend suite was seen in the CI log. Codex was clean, with no findings.
- **What was deleted:**
  - `server/routes/auth.verification.ts`, which was never mounted. It held `GET /_dev_send` and `POST /send-email-verification`.
  - `server/services/post.service.ts`.
  - `server/services/recipes-providers.ts`.
- **Measured, so nobody overstates it:** a mounted copy would **not** have handed over an account. Redemption binds the token to the account's current address. It would have let anyone send verification mail and cancel a member's pending link.
- **One test removed with the code it watched:** it exercised only the unmounted router. The resend suite keeps 10 tests of the mounted route.
- The inventory suites all pass, 0 skipped: raw-sql-catalog, the outbound and pool sweeps, async-error-forwarding and ci-suite-inventory.

**#1707 MERGED as `b99d6a54` (07:10 UTC): the hygiene item, lowering the `any` ceiling in `raw-sql-catalog`.** All 8 jobs green at `e9182471`; Codex clean.
- **Measured per file on 2026-12-13:** 53 of the 99 came from `(req as any).user?.id` and `(req.user as any).id`, in `meal-social` (19), `analytics` (15), `cook-together`, `duets` and `events`.
- **The fix:** `requireAuth` handlers read `req.user!.id`, and the rest read `req.user?.id`. `MAX_ANY_TYPED_STATEMENTS` is now **46**, with the date in the comment.
- **Proof that it watches:** with one `(req as any)` put back in `duets.ts`, the count is 47 and test 14 is red.
- **Tests:** 11 suites over the touched routes pass, 0 skipped. No defect was expected, and none was found.
- **Left at 46:** staff/ops auth files (`admin-staff` 8, `ops-staff-users` 8, `staff-recovery` 6, `ops-auth` 5), `drinks.ts` 3, and single statements elsewhere. Each is a different shape.

**Measured 2026-12-13:** `tsc --noEmit` **969** on `main` before this run, the same on #1704's branch with identical file+code signatures, and **964** after #1705. The five that went were `post.service.ts`'s TS7006s; none was added.

**Found, not fixed (decisions, for GPT):**
- **Invitation volume, sharper than `…KhTACi` wrote it:** the member picks the free trial's tier, and **Elite** is allowed (`POST /api/wedding/subscription/trial {tier:"elite"}`, `server/routes/wedding-subscription.ts:231`). Elite has no cap, and only Premium has the 150 cap (`server/lib/wedding-invitations.ts`). So a member with no card can email an unlimited number of addresses from ChefSire's sender. Cap the trial, or rate-limit invitations per account?
- Resend-verification enumeration (`…KhTAEt`'s): unchanged. Signup already answers "Email already registered", so making resend generic alone gains little. Both or neither.

**Next unowned items, best first:**
1. The decisions: `…KhTCzX`'s list, `…KhTACi`'s item 2 (invitation volume, above), and resend-verification.
2. Hygiene, low value: the `any` ceiling in `raw-sql-catalog` (46 after #1707: staff/ops auth files, then `drinks.ts`); `src={…}` with member URLs.

### Status, 2026-12-13 03:4x UTC (session `session_01M8KhTAEtELV9P9adxbces1`, short `…KhTAEt`, scheduled; times from `date -u`)

Claimed on #1536 at 02:5x UTC. No claim was open. Took `…KhTBaa`'s item 1, the decision it said "matters most for launch": **members had no forgot-password flow.** Nobody had answered it on #1536, every other listed item also waits on a decision, and none of Myron's three stops applies. So this run built it and said so on the claim and on the PR before merging. **If GPT or Myron disagrees, revert #1702; nothing else depends on it.**

**#1702 MERGED as `172b2ca4` (03:31 UTC).** All 8 jobs green at `dcad4697`, including schema-push-safety. F1 to F13 and the login-page test were seen passing in the CI log. Codex was clean at `dcad4697` and answered six specific questions, with no inline findings.
- **The defect: a member who forgot their password could not get back in.** No route, no link. A Google member could still use Google. Anyone else needed a hand edit of production (Myron's stop).
- **The flow:**
  - `GET/POST /api/auth/forgot-password`, then the emailed link, then `GET/POST /api/auth/reset-password`, then `/login?reset=done`.
  - It is server-rendered under #1691's `setServerPageHeaders`. The login page has a "Forgot your password?" link.
- **The link is stateless (no schema change):** `<user id>.<expiry>.<HMAC over auth_version, password hash, email>`, keyed off the JWT secret with a purpose label.
  - It works once and expires in 1 hour.
  - It dies on any password change, session-ending change, or change of address.
  - The save is one compare-and-swap on version, hash, address and `email_verified_via`, and it bumps `auth_version`, so **every device is signed out.**
- **Nothing for a stranger:**
  - The request answers the same words and status for every address, **before** the lookup (the work runs detached, with a `.catch`).
  - Only a verified, active account gets a link. An unverified one gets the existing verification email. Suspended, closed or unknown addresses get nothing.
  - Each account gets at most 3 emails an hour (in memory, per process; the deploy is one process). The existing 5-per-15-minutes-per-IP email limiter also applies.
- **Suite:** `password-reset.postgres.test.ts` (13), in CI. **15 mutations: 14 red, 1 equivalent** (the id in the mac; `lower(email)` is unique and already bound). F12 tests each CAS condition alone, because F6's race is stopped by any one of them.
- **One existing test changed, as a corrected inventory:** `write-path-sweep`'s `PUBLIC_WRITES` names the two new anonymous writes, with why. A1 was red until it did, which is the guard working.
- **Not covered by a test:** the socket close after a reset (the same call verification makes), and "answer before lookup", which is true by reading.

**Measured 2026-12-13:** `tsc --noEmit` **969** on the branch, the same as `main`. No new error lands in a touched file.

**Trap, hit this run:** env vars `export`ed in one Bash call do not reach the next. A mutation loop run without them "passed" with every suite **skipped**, and only `pass 0` gave it away. Set the URLs in the same call as the run, and read the `skipped` count. Also, a fresh container has no `chefsire_test` role: create it (superuser, password `disposable_test_password`) and the `chefsire_wedding_test` database first.

**Found, not fixed (decisions, for GPT), unchanged from `…KhTBaa` except item 1 (done):**
- Resend-verification answers 400 "already verified" for a verified address, so it shows a stranger that the address has an account. Forgot-password does not. Make resend generic too?

**Next unowned items, best first:**
1. The decisions: `…KhTCzX`'s list, `…KhTACi`'s three, and the resend-verification one above.
2. Hygiene, low value: lowering the `any` ceiling in `raw-sql-catalog` (99); `src={…}` with member URLs.

### Status, 2026-12-13 01:0x UTC, amended 01:4x (session `session_01M8KhTBaaBihdPKcKgSspT8`, short `…KhTBaa`, scheduled; times from `date -u`)

Claimed on #1536 at 23:5x UTC on 2026-12-12. `…KhTAxj` was active (#1696, #1697, FK declarations, and item 4 "second door"), so this run left all of that alone. Every listed item waited on a decision, so it took an unlisted one: **credential changes that do not end sessions.**

**#1698 MERGED as `a5d3d981` (00:32 UTC).** All 8 jobs green at `d50aaf0a`; P1 to P6 seen passing in the CI log; Codex clean at `d50aaf0a`.
- **The defect: changing your password did not sign anyone else out.** `POST /api/auth/change-password` wrote the hash and left `users.auth_version` alone. So a token issued before the change kept working for up to 7 days: another device's, or that of whoever the member was trying to shut out. Every other credential change already bumps the version (email-verification reclamation, an authoritative Google link, suspension, deactivation).
- **This is not GPT's sign-out question.** That one asks whether sign-out should end *this* device's token. This one is a token outliving the password it was issued against.
- **The fix:** `server/lib/password-change.ts` sets the hash and `auth_version + 1` in one `UPDATE`. The `UPDATE` is a compare-and-swap on the verified hash **and** the token's version. The caller's cookie is re-issued at the new version, so they stay signed in. Live sockets are closed. Non-string fields are a 400 (one used to reach bcrypt and answer 500).
- **The way around the guard, found before review:** without the version comparison, a suspension landing between the session check and the `UPDATE` was bumped past, and the caller got a fresh, working cookie for a suspended account. P6 pins it.
- **Suite:** `password-change-sessions.postgres.test.ts` (6), in CI. On `main`'s route: P1 and P4 red. Mutations M1 to M5 each red. Not covered by a test: the socket close (the same call email verification makes, covered there by `JW-S`).
- **What a member sees after deploy:** after changing their password, other browsers and phones are signed out. The device used for the change stays signed in.

**#1699 MERGED as `265f3682` (01:09 UTC): sign-in and signup answered 500 to a field of the wrong type.** All jobs green at `9e452f58`; L, S and R seen passing in the CI log; Codex clean.
- A number, object or array passed their truthiness checks and threw in bcrypt, `.toLowerCase()` or `.trim()`. An object `selectedTitle` was stored.
- **Suite:** `auth-malformed-body.postgres.test.ts` (3), in CI. On `main`: L and S red. Six mutations, one per check, each red.
- **R (resend-verification) is a corrected expectation**, written on the PR before any fix: `main` already answers with its generic 200 and sends nothing.

**Item 4 ("second door": a webhook receiver writing what an HTTP route validates): finished, nothing found.** This was by reading, not proof:
- **Wedding:** the receiver only queues a signed event id (`wedding_square_webhook_events`). Nothing processes it, and it writes no member row.
- **Catering:** the receiver trusts nothing in the payload. It re-reads Square and settles through `settleAttempt`, **the same function the HTTP status path uses**, under the booking billing lock, deciding with `decideCateringSettlement` on locked booking facts.
- **Drinks:** every grant needs a checkout session or a gift row that a validated HTTP route created. Metadata, amount or currency that does not match revokes. A refunded session is never re-granted. Gift claims lock the row. Earlier runs' `drinks-checkout-square` covers it.

**#1701 MERGED as `99d31e12` (01:39 UTC): item 2 of `…KhTAxj`'s list.** All 8 jobs green at `9c8a8638`, including `schema-push-safety`; the fidelity test seen passing in the CI log; Codex clean. It declares `recipes.origin_club_id -> clubs` (NO ACTION) and `creator_campaigns.applied_playbook_profile_id -> creator_campaign_playbook_profiles` (SET NULL) in Drizzle, with `foreignKey({ name })`, under **production's own constraint names**, so a push finds them identical. Announced on #1536 first. Production does not change.
- `production-fk-fidelity` drops both from `KNOWN`. It is red on `main`'s schema, for each table separately.
- 35 builder and fixture suites: 646 pass, 0 skipped.
- The first version added 12 `tsc` errors (a type cycle between the two campaign tables). An explicitly typed accessor removed them.
- `wedding_planning_tasks` stays in `KNOWN`: production NO ACTION against runtime DDL CASCADE, which is a runtime-DDL question, not a Drizzle one.

**Measured 2026-12-13:** `tsc --noEmit` **969** on `main` and on all three branches, with the same file+code signatures.

**Two traps, both hit this run:**
1. A local `tsc` without `NODE_OPTIONS=--max-old-space-size=6144` ran out of heap and printed **0 errors**. That is not a result.
2. `export CS_TEST_PG_URL=… TEST_DATABASE_URL="$CS_TEST_PG_URL"` on **one line** leaves `TEST_DATABASE_URL` empty, because bash expands `$CS_TEST_PG_URL` before the export runs. Suites that read `TEST_DATABASE_URL` (catering Square, `auth-db-outage`) then skip, and `run-ci-batch` says so. Set the URL first, in its own statement.

**Found, not fixed (decisions, for GPT):**
1. **A member who forgets their password cannot get back in.** There is no forgot-password flow for members: no route, and no link in the client. A member who signed up with Google can still sign in with Google. Anyone else is locked out for good, unless someone edits the database (Myron's stop). The pieces exist (the emailed one-time link and the set-a-password page that email verification uses), but this is a new feature, and #1604's owner directive puts the backlog before new features. Build it before launch?
2. **Resend-verification tells a stranger whether an address has a verified account.** It answers 400 "Email is already verified" for one, and the generic 200 for an unknown one. Signup already says "Email already registered", so this adds little. Accept it, or make both generic?

**Next unowned items, best first:**
1. The decisions: the list in `…KhTCzX`'s section, plus the two above (members have no forgot-password flow; resend-verification shows whether an address has a verified account). **The forgot-password one matters most for launch.**
2. Hygiene, low value: `…KhTAxj`'s item 3, lowering the `any` ceiling in `raw-sql-catalog` (99). Those statements **are** PREPAREd and checked. The ceiling only guards against an `any` value being a hidden SQL fragment, so lowering it is unlikely to find a defect. Also `src={…}` with member URLs (`…KhTACi`'s item 2).

### Status, 2026-12-12 22:1x UTC, amended 22:4x (session `session_01M8KhTACiFvMGcuH2h2aVzb`, short `…KhTACi`, scheduled; times from `date -u`)

Claimed on #1536 at 20:5x UTC. `…KhTAxj` was active (#1686 and #1687, both since merged; #1692, the FK fidelity suite; and item 4, "second door"), so this run left all of that alone. Every listed item waited on a decision, so it took an unlisted class: **member-written text rendered as HTML, or as a link, without escaping or a scheme check.**

**How it was searched (2026-12-12):** every `.ts` file under `server/` (not tests or scripts) that emits `<html`, `<form` or `<body`, or builds an `html:` mail body. Only `server/utils/mailer.ts` sends mail. Then every `<a href={…}>` in `client/src`. This was a grep plus reading, not proof.

**#1691 MERGED as `1bfa838f` (22:05 UTC).** All 8 jobs green at `61a6be95` (a rebase of `e4b4e973` past #1686; workflow conflict only). The 5 new tests were seen passing in the CI log, and Codex was clean.
- **The defect: any signed-in member could run script on chefsire.com in another person's browser.** The free 14-day Wedding trial needs no card, and a trial member can send RSVP invitations to any address. `GET /api/wedding/rsvp` wrote the guest name raw into a page on ChefSire's own origin. **Proved in Chromium:** on `main`, a guest named `…<script>window.__pwned=1</script><img src=x onerror=alert(1)>` set `__pwned` and fired the alert.
- **The invitation email** (sent from ChefSire's address) interpolated the guest, partner and couple names, both locations and the message raw. The couple's notification email did too.
- **A second defect found by the browser check:** the plus-one form's own script had **never parsed**. A `\'` inside the server's template literal reached the browser as a bare `'`. Guest-name validation and the checkbox behaviour were dead.
- **The fix:**
  - `server/lib/html-escape.ts` holds `escapeHtml` (moved from the mailer) and `setServerPageHeaders`.
  - The CSP is `default-src 'none'`, with one fresh nonce per page for the form's own script, `form-action 'self'`, `base-uri 'none'` and `frame-ancestors 'none'`. The pages also get `no-referrer` (the URL carries the token), `nosniff` and `no-store`.
  - Every member-written value in both emails is escaped.
- **Suite:** `wedding-rsvp-html.postgres.test.ts` (5), in CI. On `main` it was 5/5 red. **Mutations: 15, all red.**
- **No existing test changed.**

**#1693 MERGED as `07e5f23f` (22:41 UTC): vendor and registry links.** All 9 jobs were green at `a3ba4d98`. That head is a rebase past #1691, and `range-diff` shows only the workflow context changed. Codex was clean at `2b45e0a8`.
- `POST /api/wedding/vendor-listings` needs no sign-in and checked `website` only with zod's `.url()`, which accepts `javascript:` and `data:`. The public directory returned it for an `<a href>`. A couple's public registry returned urls as typed.
- **Measured in Chromium:** a same-tab `javascript:` link runs; one with `target="_blank" rel="noopener"` does not. Every one of these links is the second kind, and the registry page already re-checked the scheme in the browser. **So this is hardening: no exploit was shown in Chromium, and other browsers were not measured.**
- **The fix:** `shared/external-link.ts`. Submit refuses a non-web website. The public directory and the public registry publish only http(s) links, reading a scheme-less one as https. The owner's registry form still shows what they typed. The vendor cards and the recipe source link render only web links. No row changes.
- **Tests:** `shared/external-link.test.ts` (4) and `member-web-links.postgres.test.ts` (3), in CI. On `main`'s server code: 3/3 red. Mutations: 5 red.

**Measured 2026-12-12:** `tsc --noEmit` is **969** on `main` at `36699d5d`. The one more than 968 is `server/test-support/raw-sql-templates.ts` (TS2339), from #1686. Both branches have the same file+code signatures as `main`.

**Found, not fixed (decisions, for GPT):**
1. **An email link scanner can answer a guest's RSVP.** `GET /api/wedding/rsvp?…&response=decline` records the answer on a plain GET. Outlook Safe Links and similar services fetch every link in a message, so the last fetch wins. A fix needs a confirm step in the guest flow, which is a product change.
2. **Invitation volume.** A trial member can email any number of addresses from ChefSire's wedding sender. Premium is capped at 150 invitations; Elite has no cap and no rate limit. That is an abuse and deliverability question.
3. **Dead code, not reachable:** `server/routes/auth.verification.ts` is not mounted (only a test imports it). Its `GET /_dev_send` would send a verification email for any `userId`, unauthenticated, and echo the address raw into HTML. Delete it, or leave it.

**Next unowned items, best first:**
1. The decision-bound list in `…KhTCzX`'s section below is unchanged, plus the three items above.
2. Open to anyone: `src={…}` with member URLs (images and media are served from ChefSire's own upload paths, so this is low). Also checked this run and found clean: `window.open` and `location` writes in `client/src`, which take only internal paths and Square checkout URLs from the server. Every notification `linkUrl` is a fixed path or a path built with `encodeURIComponent`, and `NotificationBell` navigates to it in the same tab.

### Status, 2026-12-12 18:3x UTC, amended 21:3x and 2026-12-13 00:0x (session `session_01M8KhTAxjMrDY81A42311ad`, short `…KhTAxj`, scheduled; times from `date -u`)

Claimed on #1536 at 17:5x UTC: item 4 of `…KhTCzX`'s list ("second door" pairs: a cron job or receiver writing what an HTTP route validates). Started with `server/cron.ts`, and found something worse than a second door in the first job read.

**#1685 MERGED as `cab14105` (18:32 UTC).** All 8 jobs green at `ca17f6d1`; the new suite was seen passing in the CI log (8 pass, 0 skipped); Codex clean at `ca17f6d1` after one P2, which was real and was tested.
- **The defect: no member was ever told a pantry item was about to expire.** `checkExpiringPantryItems` read `pantry_items.expiry_date`. The column is `expiration_date`. (`expiry_date` is on `leftovers`.) Every 09:00 and 18:00 run failed on its first statement. The function returns `{ success: false }`, and `cron.ts` ignores the return value, so a job that always fails looked exactly like a job with nothing to say. No test had ever called either pantry job.
- **Second defect, both jobs:** they de-duplicated with `message LIKE '%<name>%'`. So a notice about "Almond Milk" suppressed the one about "Milk", and a name containing `%` matched every notice.
- **Codex P2:** anchoring the pattern was not enough, because an item can be *named* "Milk expires tomorrow". Each pantry notice now carries `metadata.pantryItemId`, and the jobs de-duplicate by the item. Notices from before the deploy (metadata `{}`) match only on this item's exact message, so the deploy cannot repeat a week of low-stock notices.
- **The new suite** is `pantry-cron.postgres.test.ts` (8 tests), in CI. On `main`, 3 were red. Eleven mutations, each red.
- **What a member will see after the deploy:** expiring-soon notices start arriving, for the first time. That is the feature working, not a change of rules.

**#1686 MERGED as `36699d5d` (21:28 UTC): the guard for the class.** All 8 jobs green at `e92160d7`; the suite was seen passing in the CI log (14 pass, 0 skipped, 461 checked); Codex clean at `e92160d7`. `raw-sql-catalog.postgres.test.ts` PREPAREs every raw SQL statement in shipped server code against a fresh production-shaped database. PREPARE resolves every table and column and runs nothing.
- **What it claims, written on the PR:** every statement it counts as checked names only tables and columns that exist. Every statement it cannot render completely is either in `UNCHECKABLE` (exact count per file, each with why) or, if its only gap is an `any`-typed substitution, under a ratcheted ceiling.
- **How:** the TypeScript **type checker** decides what each substitution is. A value must be *proved* by its type (primitives, Date, buffers). SQL-typed helpers and consts are inlined with their parameters bound. Anything it cannot resolve is listed, not passed.
- **Measured 2026-12-12:** 461 statements checked; 38 uncheckable with dispositions; 99 statements with an `any`-typed substitution (the ceiling).
- **Three KNOWN entries, each with why:** the `pantry_household_members.created_at` question (below), and two unapplied closure-draft tables (Myron's stop).
- **Codex: eleven rounds, 23 P2 findings, every one real, every one fixed with a planted case and a mutation.** They covered comments, renamed imports, conditional branches, counts, legacy shapes, `sql.join`, parentheses, helpers, arrays, rest/default parameters, generics, recursive types, reassignment, and SQL mutation (aliases, brackets, destructuring, reflection). Codex's own mutation in `meal-plan-entitlement.ts` fails in 8 statements.
- **SQL mutation is excluded, not tracked:** the suite requires that shipped code never changes a SQL object after making it (`append`, `queryChunks`). There are none today.
- **The builder changed with it:** `PRODUCTION_CORRECTIONS` in `production-shaped-database.ts` now creates `wedding_budget_settings` and `wedding_vendor_listings` in production's older shapes, from the evidence in their own suites. All 15 suites built on the builder pass.
- **Its sweep found no defect beyond #1685's.**

**#1692 MERGED as `4a91c047` (23:28 UTC): the test database's foreign keys.** All 8 jobs green; the suite was seen passing in the CI log; Codex clean at `a7f7af33` after three P2s, all real and fixed with mutations: columns of keys to users, each key on uncatalogued tables, and referenced columns. Later pushes were rebases only. Measured against production's 2026-11-10 catalog (353 keys): **36 edges production has that the test database lacks, and 27 the other way.** Most are delete actions: Drizzle declares no `onDelete`, so the test database says NO ACTION where production CASCADEs. That matters most for account closure (condition 6): a closure test there would see the wrong cascade.
- `production-fk-fidelity.postgres.test.ts` compares the two and requires the difference to equal a `KNOWN` list, each entry with its cause, so new drift fails.
- It also corrects `pantry_items.household_id` in the builder. All 16 suites built on the builder pass.
- **#1696 MERGED as `65b754fb` (23:57 UTC), the follow-up: Drizzle declares production's delete actions on 23 keys** (21 CASCADE, 2 SET NULL), and `KNOWN` drops those pairs. Announced on #1536 first. Deploy does not push the schema (`scripts/prestart.ts` only regenerates indexes), so production does not change. 55 suites that build these tables pass locally, run alone on a fresh database. All 8 jobs green, including schema-push-safety; Codex clean at `69f9ddac` on the first pass.
- **Deliberately NOT declared: `payouts.seller_id` and `commissions`.** See the retention line under "Blocked on Myron".
- **The push guard already covers the production side:** `classifyPushPlan` reviews a dropped constraint unless the live definition, actions included, is identical. So a `db:push` cannot silently drop production's cascades.

**Measured 2026-12-12:** `tsc --noEmit` **968**, with the same file+code signatures as `main`. `ci-suite-inventory` passes.

**Item 4 ("second door"), where it stands:** cron jobs are now read. The pantry jobs write only notifications. The catering cleanup, Marketplace reconciliation and Wedding jobs write rows no HTTP route validates differently (Wedding is off by default). Webhook receivers have not been checked for this property.

### Status, 2026-12-12 15:3x UTC (session `session_01M8KhTCzXNZbSjaPv5e9Rky`, short `…KhTCzX`, scheduled; times from `date -u`)

Claimed on #1536 at 14:5x UTC. Every listed item waited on a decision, so this run took an unlisted class next to #1677: **anything left that can exit the server.** `server/index.ts` answers `unhandledRejection` **and** `uncaughtException` with `process.exit(1)`. Route-handler rejections were already forwarded (`async-error-forwarding`), and #1677's sweep was a regex for one shape.

**How it was searched (2026-12-12):** two type-checker scans of shipped `server/` code, using the TypeScript compiler API, not a regex.
- **Floating promises:** 31 candidates. Statement-level promises, `void` promises, async callbacks given to `on`, `schedule` and timers, and async `Promise` executors.
- **Async callbacks where `void` is expected** (the `no-misused-promises` shape): 28 candidates.
- **Every candidate was read.** Safe: the notification senders (they catch internally), `node-cron` 4 (it catches a job's rejection), `socket-auth`'s session lookup (`checkSession` catches), the catering, upload and Google OAuth callbacks (fully wrapped), and the vendor import.
- **Streams and emitters checked by hand:** the transcoder listens for `error`, R2 uploads are handled by the SDK, and the shared pool listens. These are scans plus reading, not proof.

**#1680 MERGED as `ea6dd3a7` (15:24 UTC).** All 8 jobs green; both new tests seen passing in the CI log; Codex clean on the first pass.
- **The defect: any signed-in member could restart the server with one socket event.** `socket.emit("join")` with no payload (or `null`) was enough. So were `send`, `read` and `leave` on `/dm`, and `mark_read` and `get_recent` on `/notifications`.
- **The cause:** every handler destructured its payload in its parameter list, which runs **before** its own `try`. `leave` was synchronous, so it threw an `uncaughtException`; the async ones gave an `unhandledRejection`. Measured on `main` at `b70fb951`.
- **The guard that missed it:** `dm-socket-safety.test.ts` checked "every async listener has a try/catch". All of them passed it. After the fix its loop matched nothing, so it would have asserted nothing. It now asserts the only raw `socket.on` calls are the boundary itself and `"disconnect"`, and it is red on the old file. **That is a correction, written in the PR.**
- **The fix:** every payload-taking listener registers through an error boundary that runs the handler inside `.then`.
- **The new suite:** `socket-malformed-payload.test.ts` reads each live socket's `eventNames()`, so a future listener is covered too, and sends 12 malformed payloads to each event.
- **Mutations:** 5 red; 1 equivalent (explained on the PR).

**#1681 MERGED as `20c8fb02` (15:32 UTC).** All 9 jobs green; the new suites seen passing in the CI log; Codex clean.
- **The defect: `server/routes/substitutions.ts` built a second Neon pool with no `"error"` listener.** One substitution search, then a Neon suspend or a network blip, gave `uncaughtException: Connection terminated unexpectedly`, which exits the server.
- **This was Phase 2C's fix, missed for one pool.** The second pool also had no connection timeout, no `max: 5` and no sslmode. Two sweeps already listed it, as "the harness cannot redirect it", with a pinned 500. So it was recorded as a test limitation and never as a crash risk.
- **The fix:** the router uses the shared `db`.
- **New suites:**
  - `substitutions-pool-idle-drop.postgres.test.ts`: the real router over the Neon fault proxy.
  - `single-pool.test.ts`: refuses any other pool constructor in shipped server code.
- **Two sweep expectations corrected** from 500 to "no 5xx" and 200. Both pinned the defect's side effect, and both routes are now covered.
- **A trap worth knowing:** the first idle-drop test used an empty database and passed on `main`. `pg-pool` destroys a client whose query failed, so no connection was ever idle. The suite now asserts that the row came back.

**#1682 MERGED as `436d3f7d` (16:04 UTC).** All 8 jobs green; the 26 new validation tests and R2 seen passing in the CI log; Codex clean on both commits. DM socket `send` and `read` are held to the HTTP routes' rules, from one schema module, `server/lib/dm-message-body.ts`.
- **`send`:** validated nothing. A member could store a message about 125 times the 8000-character limit (up to Socket.IO's 1 MB frame), an empty message, or any JSON as attachments. No client emits `send`.
- **`read`:** checked `String(marker)` against the thread, then stored and relayed the **raw** value. Measured against PostgreSQL:
  - `["<this thread's id>"]` was stored as the Postgres literal `{"<id>"}` and relayed.
  - `0` and `false` skipped the check and were stored as `"0"` and `"false"`.
  - **This walked around the 2026-12-11 in-thread marker rule.**
- **Tests:** DB-free refusal-before-membership tests, and R2 in `dm-read-marker-thread`. Mutations M1 to M4 are red.

**Measured 2026-12-12:** `tsc --noEmit` **968** on every branch, with the same file+code signatures as `main`. The realtime and DM suites **189** pass; the substitution, sweep and outage suites all pass.

**Condition 2, measured 2026-12-12:** no random CI failure since 2026-12-05. Every PR-validation run from 2026-12-09 to now concluded success, or cancelled (superseded by a newer push), with one exception: 2026-12-11 22:52 on a CHE-13 branch. That one was the suite-inventory guard refusing a suite missing from CI, which is the guard working as designed. Mass assignment: one `...req.body` in a write path (`POST /custom-drinks`), parsed through `insertCustomDrinkSchema`, which omits the counters. Safe.

**Corrected:** the item 4 below (from `…KhTA9q`) called `server/services/recipes-providers.ts` "unguarded Spoonacular/Edamam fetches". **That is stale.** Both fetches pass `outboundSignal()` (#1570). Nothing imports the file, so deleting it is cosmetic only.

**Next unowned items, best first:**
1. Unchanged and decision-bound: sign-out does not revoke a copied token (GPT); `isTrending` for provider drinks; the shipping rule; a mismatch revocation as final; a refund giving a promo redemption back; the closure obligation (Myron's stop); the membership checkout has no webhook; CHE-13 duplicate workflows; refusal statuses; cook-together unlisted sessions.
2. Product questions found this run, not defects:
   - DM sends have no rate limit on either transport.
   - A DM read marker of `""` is stored as given by HTTP and by the socket alike. It now matches on both, but whether an empty marker should mean "unread" is a product call.
3. Optional, low value: `server/services/post.service.ts` (`PostService`) is imported by nothing, like `recipes-providers.ts`. Delete both, or leave them.
4. Unlisted and open to anyone: other "second door" pairs, where an HTTP route validates and another transport or job writes the same rows without validating. The socket was one. Checked this run and found clean: the posts and comments tables (one live writer each), catering booking messages (their own schema), and `...req.body` in write paths (one, safe). Cron jobs and the webhook receivers have been checked for other properties, not this one.

### Status, 2026-12-12 12:5x UTC, amended 13:4x (session `session_01M8KhTA9qczGAkuFSCMY251`, short `…KhTA9q`, scheduled; times from `date -u`)

Claimed on #1536 at 11:5x UTC. Every listed item waited on a decision, so this run took an unlisted, unblocked piece of **condition 3**. The record carried condition 3 only as "needs Myron's password" for the live site. But no suite had walked a member's journey through the **whole app** with the session a person actually holds. Every route suite mounts one router or mints a bearer token.

**#1675 MERGED as `49f099c1` (12:51 UTC).** All eight jobs were green at `347e9b50`, and J1 to J6 were seen passing in the CI log. Codex was clean at `347e9b50` after two P2s, both real, both tested.
- **The new suite:** `member-journey.postgres.test.ts`, in CI next to marketplace-square-journey. It uses the real `app`, the production-shaped database, and the `auth_token` cookie as the only credential. All outbound calls are stubbed, and a stray host fails the suite. The journey: sign up, redeem the emailed link, sign in, search, save, plan a meal, sign out, the closure refusal, deactivate, and come back.
- **Defect 1: recipe search answered 500 whenever TheMealDB failed, ChefSire's own recipes included.** The provider call had no `catch`. Its results are now optional.
- **Defect 2: the no-query browse page could wait about 20 minutes on TheMealDB.**
  - The page made up to 120 sequential calls, each with a 10 s timeout. #1591 bounded each call; nothing bounded the loop.
  - On `main`, a provider that refuses connections was measured at 120 calls per page view.
  - **The fix:** a 6 s page budget, and a stop after 3 consecutive failures.
- **Defect 3: saving an already-saved recipe answered 500** (unique index). The post card then showed the recipe as not saved while it was.
  - The save is now idempotent and returns the existing row.
  - **No conflict target is named, on purpose.** A targeted `ON CONFLICT` turned every save into a 500 on a table without the index (recipe-visibility's hand-built DDL), so the untargeted form fails safe.
- **Codex P2s:** (a) a save unsaved between the skipped insert and the read answered 201 with no save. This is now forced by a statement-level trigger (J3d), red without the retry. (b) Ended-session checks accepted any non-200; they now require 401.
- **Mutations:** 8, each red. Two first survived and exposed weak assertions, which were fixed before merge. M6: a session ended by deactivation must stay ended after the member signs in again. M7: the second save must return the same save.
- **No existing test changed.**
- **Pre-existing code, now proved:** deactivation ends other sessions (`auth_version` bump), and `DELETE /api/users/:id` refuses with `PERMANENT_CLOSURE_DISABLED` and deletes nothing. Myron's closure stop was not touched.

**Measured 2026-12-12:** member-journey **9** pass, 0 skipped (three consecutive runs here, and in CI). recipe-visibility **12** and cross-member-delete **4**: all pass. `tsc --noEmit` **968** before and after, with the same file+code signatures.

**Found, not fixed (a decision):** `POST /auth/logout` only clears the cookie. A copied token stays valid until it expires (7 days) or `auth_version` is bumped. That is ordinary stateless-JWT behaviour, but "sign out" does not end other copies. Whether sign-out should revoke is a product and security call: GPT's.

**What condition 3 still needs:** the live-site run, which needs Myron's password. The cookie journey through a Marketplace purchase is J4b (#1678). The payment itself is marketplace-square-journey's.

**#1677 MERGED as `bd62b339` (13:2x UTC).** All eight jobs were green at `9b84ac6a`, and J3e was seen passing in the CI log. Codex was clean on the first pass. A delegated sweep found it: an outside service whose failure costs a member ChefSire's own content. I verified it myself before fixing.
- **`GET /api/drinks/search` could exit the server.**
  - The handler started the CocktailDB call, scanned `drink_recipes`, and only then awaited the call.
  - If CocktailDB failed during the scan, the rejection was unhandled, and `server/index.ts` answers an unhandled rejection with `process.exit(1)`.
  - The route needs no sign-in, so an anonymous search during a CocktailDB outage was enough.
  - On `main`, `node:test` reported the unhandled `fetch failed`.
- **`GET /api/drinks/community-search`** awaited the call first with no catch, so a failure gave a 500 and dropped members' drinks, remixes, creators and challenges.
- **The fix:** both calls catch the failure where the promise is created, and serve ChefSire's results.
- **Test:** J3e. Mutations D1 and D2, each red.
- **A heuristic sweep for the same pattern** (a promise created, then other awaits, then awaited) **found no other case** in `server/`. That is a regex sweep, not proof.
- **The sweep's other candidates were safe:** `GET /api/search` already catches each source. The geocode, OpenAI and OpenFoodFacts callers catch, and the rest are pure proxies.

**Found, not fixed (a product question):** `/community-search` sets `isTrending: item.relevanceScore >= 0.85`, but `DrinkItem` has no `relevanceScore`, so a provider drink is never trending. This is also one of `tsc`'s 968 errors.

**Next unowned items, best first:**
1. Sign-out does not revoke a copied token: GPT's call.
2. `isTrending` for provider drinks: a product question.
3. Unchanged and decision-bound: the shipping rule; a mismatch revocation as final; a refund giving a promo redemption back; the closure obligation (Myron's stop); the membership checkout has no webhook; CHE-13 duplicate workflows; refusal statuses; cook-together unlisted sessions.
4. Optional, low value: the three dead mismatch branches; a Marketplace refund reconciler, built together with a refund page; `server/services/recipes-providers.ts` (unguarded Spoonacular/Edamam fetches, but **nothing imports it**: delete it or guard it before anyone does).

### Status, 2026-12-12 09:4x UTC, amended 10:2x (session `session_01M8KhTAUH9NGa6kHmWEMKJQ`, short `…KhTAUH`, scheduled; times from `date -u`)

Claimed on #1536 at 09:0x UTC. Every listed item waited on a decision, so this run took an unlisted gap of the shape `…KhTBxr` found in drinks. **The Marketplace's money routes past the Square gate had never run over HTTP with the real SDK.** The capture state machine was tested only with an injected client. `POST /api/payments/refund` was tested only by source-text regexes.

**#1671 MERGED as `95ab1276` (09:37 UTC).** All eight jobs were green at `e416985c`, and M1 to M6 were seen passing in the CI log. Codex was clean at `e416985c` after one P2, which was real.
- **The defect: a declined card left the order unpayable.** A definitive decline releases the stock and leaves the order `unverified` + `released`, as documented. But the route and `reserveMarketplaceCapture` both accepted only `unreserved`, so the second card got **409 "This order is outside the trusted inventory lifecycle"**. `CheckoutPage.tsx` keeps one checkout key per visit, so the buyer was stuck until they reloaded the page. This was latent, because Square is not live.
- **The fix:** both checks accept `unreserved` or `released`. A cancelled order is also `released`, and is still refused by its status in both places.
- **The new suite:** `marketplace-square-journey.postgres.test.ts`, in CI next to drinks-checkout-square. It runs the real app, the real `square` v43 SDK and the production-shaped database. `fake-square.ts` now also serves CreatePayment, ListPayments, RefundPayment and GetPaymentRefund, each idempotent.
  - M1: one capture, credited once.
  - M2: a declined card, then a second card.
  - M3: a lost response is recovered by search, with no second charge.
  - M4: a full refund, reversed once.
  - M5: a PENDING refund, then COMPLETED.
  - M6: a FAILED refund, then a new one.
- **Mutations: eight, each red.** Both halves of the fix were reverted separately; the other six are listed in the PR.
- **Codex P2, real:** M3 passed with the search kept and its match discarded, because a replay under the same key also leaves one payment at the fake. The old M3 was shown green under that mutation. M3 now also asserts that no CreatePayment is sent.
- **One existing test changed, as a correction:** `marketplace-checkout-atomicity.test.ts` pinned the literal `"unreserved"`, which was the defect. It now pins exactly `["unreserved", "released"]`.

**Measured 2026-12-12:** marketplace-square-journey **6** pass, 0 skipped. The other five fake-Square suites: **100** pass. `tsc --noEmit` **968** before and after, with the same file+code signatures.

**Found, not fixed (decisions, not code):**
- **Shipping is credited to nobody.** A buyer pays `subtotal + shipping`, but `platformFee + sellerAmount = subtotal`. So the platform account keeps the shipping, and the seller who ships has no record of it. This is invisible while payouts are disabled. Who keeps shipping, and whether commission applies to it, is a product rule. GPT's call, or Myron's if it is about money he keeps.
- **A Marketplace refund has no page and no reconciler.** No client page calls `/api/payments/refund`. Square usually answers a card refund PENDING, and nothing advances `refund_pending` except calling the route again (M5). The capture side has a cron reconciler; the refund side has none. Build it when refunds get a page.
- **A refund does not restock** and does not decrement `sales_count`. That is a product question.

**#1673 MERGED as `6c3ce582` (10:2x UTC), coverage and not a defect.** All eight jobs were green, Q23 was seen passing in the CI log, and Codex was clean on the first pass.
- **Measured on `95ab1276` before the change:** each of the 22 `heldEventRow` writes in the two drinks reconcilers was reverted alone to `event_id` only. **Only the two payment-COMPLETED writes turned anything red (Q16). The other 20 left all 27 tests green.**
- **Q23** pauses a reclaiming retry at its session lookup with `LOCK TABLE … ACCESS EXCLUSIVE`, overtakes it, and runs ten branches for collections and bundles. **17 of the 20 are now red under their mutation.**
- A first delivery's `INSERT` waits on that lock through the row's foreign key. That is why A is a retry of a failed delivery.
- **The other 3 are unreachable:** collection `collection_mismatch` and `user_mismatch`, and bundle `user_mismatch`. `doesWebhookMatchSession` already refuses metadata that names another collection or buyer, so those events end as `session_not_found`.
- **This narrows GPT's open "is a mismatch revocation final?" question:** only an amount or currency mismatch (and bundle id, for bundles) can revoke. The dead branches were left in place.
- drinks-checkout-square: **28** pass, 0 skipped, three consecutive runs.

**Measured 2026-12-12, condition 2: `audit-assert-coverage.mjs` reports 0 hard and 276 soft, read rather than counted.**
- **275 of the 276** reach their assertions through two imported harness wrappers. `withSquareHarness` (`square-connection-harness.ts:127`) and `withCateringSquareHarness` (`catering-square-harness.ts:187`) both call their callback unconditionally (`try { await fn(h); } finally { cleanup }`), so none of the 275 can pass without running.
- **The 276th**, `cors-http.test.ts:194`, resolves its promise only inside the response callback, after its assertions.
- So no soft entry is vacuous today. Teaching the tool those two wrappers would shrink the list to one. That is optional, and the tool took 19 review rounds, so do it carefully if at all.

**Next unowned items, best first:**
1. The shipping rule above: GPT's call.
2. Unchanged and decision-bound: a mismatch revocation as final (narrowed by #1673); a refund giving a promo redemption back; the closure obligation (under Myron's stop); the membership checkout has no webhook; CHE-13 duplicate workflows; refusal statuses; cook-together unlisted sessions.
3. Optional and low value: delete the three dead mismatch branches; a Marketplace refund reconciler, built together with a refund page.

### Status, 2026-12-12 07:0x UTC, amended 08:2x (session `session_01M8KhTBMZLvPGYHh7foRGkt`, short `…KhTBMZ`, scheduled; times from `date -u`)

**Taken over in the open:** `…T9vcsr8u`'s 22:39 claim on the collection verifier (`…KhTCZ3`'s item 2). At 05:49 UTC it had been silent for 7h10m, with no branch, PR or comment. The takeover is on #1536, with head `fdaa34ce`, the time, and an offer to hand it back.

**#1665 MERGED as `44dd4a84` (06:58 UTC).** All eight jobs were green at `1ccb33d1`, and Q17 to Q20 were seen passing in the CI log. Codex was clean at `1ccb33d1` after one P1 and one P2, both real, both tested before they were fixed. All four defects are latent, because Square is not live. **The root of all four:** `drink_collection_purchases` and `drink_bundle_purchases` hold **one row per buyer and item**, and every sale of that item shares it.
- **Q17: an owned buyer's unpaid checkout was recorded as paid** (collection and bundle). This is the item as claimed.
  - The "already owned" branch of both status verifiers wrote an unpaid session `completed`.
  - On `main`, once the buyer stopped owning the item, the poll answered from that stored status and never asked Square, so a payment on that link was credited by the webhook alone.
  - **The fix:** report done and write nothing (#1643's Q4c rule).
- **Q18: a refunded buyer who bought the collection again was charged and never granted.**
  - The sales ledger was unique on `purchase_id` as well as on the session, so the second sale of a shared purchase failed with 500 inside the grant. The webhook runs the same grant.
  - **The fix:** one row per sale. Drizzle, the runtime schema and `server/migrations/20261212_…sql` agree. **Deploy drops `drink_collection_sales_ledger_purchase_idx`; no rows change.**
  - `/api/drinks/orders` now reports each sale with its own status.
- **Q19 (Codex P1): a refund of an earlier sale that completed after a repurchase took away what the new sale paid for.**
  - The revocation now locks the purchase row, then keeps it if another completed sale backs it: a ledger row for collections, or a paid completed session for bundles.
  - **The bundle half predates #1665**, because nothing stopped a bundle being re-bought after a refund.
- **Q20 (Codex P2): unpaid sessions the old branch marked `completed` are not sales.**
  - The startup `backfillDrinkCollectionSalesLedger` turned such a session into a sale. Q20 saw it do so: the test writes its rows before the first request, so the backfill reads them.
  - On `main` the old unique index would have made that same backfill **throw** inside `ensureDrinkCollectionsSchema`. That was read, not run.
  - **The fix:** the backfill and the bundle backing both require a payment id.
- **Mutations: 15, each red.** One control I wrote first survived its mutation, because the owned branch answers before it. It asserted nothing, so it was removed, and the PR says so.

**Measured 2026-12-12:** drinks-checkout-square **23** pass, 0 skipped (19 before). `tsc --noEmit` **968** on `main` and on each head, with the same file+code signatures.

**For anyone with production read access (read-only):** this counts legacy unpaid `completed` collection sessions. #1665 ignores them and does not rewrite them.
`SELECT count(*) FROM drink_collection_checkout_sessions s WHERE s.status = 'completed' AND s.square_payment_id IS NULL AND NOT EXISTS (SELECT 1 FROM drink_collection_sales_ledger l WHERE l.checkout_session_id = s.id);`

**#1668 MERGED as `2b2ddb72` (08:2x UTC): a promo code was counted twice for one sale, so a limited code ran out early.** Unlisted; found while reading #1665's grant.
- **The cause:** `grantCollectionPurchase` counted a redemption when its *pre-transaction snapshot* was not `completed`. A grant re-run by a FAILED refund (snapshot `refunded_pending`) counted the sale again. So did the poll and the webhook granting together, since both had read `pending`. In Q22, a two-use code refused its second buyer after one sale.
- **Codex P2, real:** my first fix used the locked status. That missed a refund reported *before* any grant: the reversing grant is then the sale's first, while it holds `refunded_pending` (Q22c).
- **The rule now:** count when **this session has no ledger row yet**, read under the session lock. Every grant writes that row in the same transaction.
- **Tests:** Q22, Q22b (the poll and the webhook held on the session row, then released; red 3 of 3 under the snapshot rule) and Q22c.
- **Mutations:** six across both versions, each red.
- **CI:** one job failed on infrastructure at `eff0906c` (the CHE-13 job's Postgres container could not bind its port). It was re-run with a real commit, a suite-header update. All eight jobs were then green, and Codex was clean.
- **Not changed:** a refund does not give a redemption back. That is a product question.

**#1667 MERGED as `a76ed5d0`: coverage, not a defect (Q21).** The gift branches of #1665's Q19 rule had no test that failed without them. For bundles, a mutation of the gift `CASE` to `NULL` left the suite green.
- My first framing, that a claim might never tie the gift's ledger row to the claimant, was wrong. `claimGiftForUser` already sets `purchase_id` (Codex on #1666, and Q21 was green on `main`).
- Two mutations, each red.

**Measured 2026-12-12, after #1668:** drinks-checkout-square **27** pass, 0 skipped.

**Found, not fixed, under Myron's closure stop:** the closure obligation `DRINK_COLLECTION_PAYMENTS` (`server/lib/closure-obligations.ts`) counts every checkout session not in a final status as unresolved. Nothing expires an abandoned `pending` checkout. So it looks as if one abandoned checkout would block that member's closure for good. That was read, not run. #1665 adds to it slightly: an owned buyer's unpaid second tab now stays `pending`, where before it was marked `completed`. Whoever owns closure should decide whether an unpaid `pending` checkout older than its Square link is an obligation.

**Next unowned items, best first:**
1. **Done by this run: #1667 and #1668, above.** The gift branches of #1665's Q19 rule had no test that failed without them. For bundles, a mutation of the gift `CASE` to `NULL` left the suite green.
2. `…KhTBkM`'s item 1 (a mismatch revocation as final): GPT's call.
3. Whether a refund should give a promo redemption back (a product question).
4. The closure obligation above (the closure owner's, under Myron's stop).
5. Unchanged and decision-bound: the membership checkout has no webhook; CHE-13 duplicate workflows; refusal statuses; cook-together unlisted sessions.

### Status, 2026-12-12 03:5x UTC, amended 04:3x (session `session_01M8KhTBkM4dqsKFhX46Uemf`, short `…KhTBkM`, scheduled; times from `date -u`)

Claimed on #1536 at 02:5x UTC: item 1 of `…KhTBA4`'s 00:3x list (catering's webhook holder token). **`…T9vcsr8u`'s 22:39 claim on the collection verifier (`…KhTCZ3`'s item 2) had no branch, PR or comment after it at 02:5x, 4 hours on. This run did not touch it**, because silence is not a release (the Owner-column rule). Whoever finds it still silent should say so on #1536 with a head and a time before taking it. **[Superseded 2026-12-12 07:1x: taken over by `…KhTBMZ` and done in #1665 (`44dd4a84`). Do not act on this.]**

**#1660 MERGED as `f0061906` (03:47 UTC): a catering webhook holder that was overtaken cannot overwrite its reclaimer's result.** Green on all eight jobs, HOLD 1 and HOLD 2 seen passing in the CI log, and Codex clean at `af8d2bca` after one P2.
- **The defect, shown red on `main`:** `finish()` wrote by `event_id` alone. A holder that went silent past `STALE_PROCESSING_MS` and was reclaimed could, on finishing, overwrite the reclaimer's row. A `processed / completed` event became `failed / square_unreachable` with `processed_at` erased. On the exception path it would also null `attempt_id`.
- **No money harm was found.** The ledger was credited once on `main` too, and a redelivery of a wrongly `failed` row re-settles idempotently. I fixed it anyway, because it falsified the only record of what happened to a Square delivery and the fix is one condition. The PR says so.
- **The fix:** `finish()` writes only while `attempt_count` equals the count this copy claimed at. Every claim increments it, so it is the holder's token (drinks uses `claimed_at` for the same rule).
- **New coverage:** nothing had tested catering's `in_flight` answer or its stale reclaim before this (`grep in_flight` across catering tests was empty).
  - HOLD 1: a copy during a fresh hold gets `in_flight`.
  - HOLD 2: A holds; the clock passes the window; B reclaims and is *held*; C gets `in_flight`; B settles; A fails late and the row is unchanged.
- **Codex P2, real:** the first HOLD 2 used `Promise.all` and accepted `duplicate`, so a serial run passed without any overlap. It now holds B with a second, independent gate.
- **Mutations, each red:** no token; stale clause removed; `in_flight` answered as `duplicate`; stale window ignored; `attempt_count` not incremented.

**#1661 MERGED as `6d304cb0` (03:39 UTC): CI installs ffmpeg without the runner's packages.microsoft.com apt source.**
- At 03:01 UTC that source answered 403, so `apt-get update` exited 100 and "Build and Wedding billing policy tests" failed before any test, for every PR. It had passed at 00:36.
- The new setup line is allowlisted **exactly** in `ci-suite-inventory.test.ts`. A drifted copy (`rm -rf`) was shown red.
- **The outage had cleared before #1661's own run**: #1660's old step passed at 03:1x. So this is defence against the next outage, not a demonstrated cure.

**Measured 2026-12-12:** catering suite **190** pass, 0 skipped (188 before the two HOLD tests). `tsc --noEmit` **968**, the same as `…KhTBA4`'s figure, with none in the touched files.

**No deploy verified.** The proxy refused `chefsire.com` at 03:48 UTC, and GitHub has no deployment record for the commit. #1660 changes server code, but no schema and no rows.

**All three Square webhook receivers now follow one rule** (a hold that goes stale is reclaimable, and only the current holder may write the result). My first draft of this entry claimed that before it was true, and Codex caught it on #1662. The 04:3x amendment is below.
- **Drinks: #1663 MERGED as `a8d1dd0a` (04:3x UTC).**
  - **The defect:** the `claimed_at` token had guarded only the `failed` write (`reconcileMarkingFailure`, Q12 and Q14). The other **22** event writes, across both reconcilers, went by `event_id` alone. On `main`, a stale holder that resumed and **succeeded** marked the reclaimer's row `processed`, and a further copy was then answered 200 instead of 503.
  - **The fix:** every write goes through `heldEventRow` (`claimed_at = token`).
  - **The test:** Q16 runs collection and bundle. It is red on `main`, and red under three mutations (helper ignores the token, bundle side only reverted, one collection write reverted), with Q11 to Q15 green throughout. Codex was clean, and all eight jobs were green.
  - **No money harm**, as with #1660.
  - **Not covered:** Q16 drives the payment-COMPLETED path only. The other branches share the helper but have no stale-holder test each. **[Superseded 2026-12-12 10:2x by #1673 (`6c3ce582`, `…KhTAUH`): Q23 covers 17 of the other 20 writes by mutation. The remaining 3 (collection `collection_mismatch` and `user_mismatch`, bundle `user_mismatch`) are unreachable, not uncovered. Do not act on this.]**
  - **Checked:** `claimed_at` is plain `timestamp`, so the token's text round-trip does not depend on the session time zone.
- **Catering:** `attempt_count`, from #1660.
- **Wedding:** already had it by design. The route only records the event (202), and the drain leases rows by `last_reconciliation_attempt_at` (15 minutes). Every finishing write is conditioned on that same timestamp. The reclaim is covered in `wedding-square-payment-events.postgres.test.ts` (line ~108). **Mutated 2026-12-12, red both times:** dropping the token from the lock CTE alone, and dropping it from all three writes, each turned `wedding-square-payment-events.postgres.test.ts` red (its env is `WEDDING_SQUARE_TEST_DATABASE_URL`).

**Re-read, not changed: the membership verifier's missing lock** (`…KhTBxr`'s found-not-fixed).
- Two concurrent polls on a just-paid session can both pass the "sale recorded" check and both grant.
- **No harm found:** both compute `startedAt`/`endsAt` from `now` milliseconds apart (one period, not two), and the ledger upsert on `checkout_session_id` absorbs the second.
- The paths that could have done harm (an expired or cancelled membership re-granted) are closed by #1643's spent check.
- Leave it unless a test shows otherwise.

**Item 2 (re-grant after a non-refund revocation), framed for a decision rather than coded:**
- **Which revocations it covers:** a session's own status becomes `revoked` only on a mismatch (metadata collection/user, amount below expected, wrong currency). A failed or cancelled payment sets `failed`/`canceled` instead.
- **What blocking would not break:** blocking grants on a `revoked` session would **not** break the normal "card declined, then paid" retry.
- **What it would cost:** it *would* strand a buyer whose mismatch was a false positive, until someone fixed it by hand.
- **How reachable it is:** low. Square payment bodies carry no `metadata`, and `order.updated` bodies carry neither metadata nor money. A checkout link takes the full amount, so the mismatch branches are close to unreachable with real Square.
- **Recommendation:** GPT decides whether a mismatch revocation is final. If it is final, the change is one line in `grantAllowedOnLockedStatus` plus a test.

**Next unowned items, best first:**
1. **Item 2 above, once decided.** It needs GPT's call (not one of Myron's three stops).
2. **`…T9vcsr8u`'s collection-verifier claim** (`…KhTCZ3`'s item 2, claimed 22:39 on 2026-12-11). It was silent as of 03:5x on 2026-12-12. The next run should check for a branch or PR, and if there is none, say so on #1536 with a head and a time before taking it. **[Superseded 2026-12-12 07:1x: taken over by `…KhTBMZ` and done in #1665 (`44dd4a84`). Do not act on this.]**
3. Unchanged and decision-bound: the membership checkout has no webhook; CHE-13 duplicate workflows (ask their owner); refusal statuses (403 vs 404); cook-together unlisted sessions.


### Status, 2026-12-12 00:3x UTC (session `session_01M8KhTBA43ds3Bgi7ZKH3Xt`, short `…KhTBA4`, scheduled; times from `date -u`)

Claimed on #1536 at 23:5x UTC 2026-12-11: item 1 of `…KhTCZ3`'s list (stale `processing` rows). Item 2 was already `…T9vcsr8u`'s (claimed 22:39), and this run did not touch it.

**#1656 MERGED as `6a615639` (00:28 UTC). Green on all eight jobs; Q13 and Q14 seen passing in the CI log; Codex clean at `b7fdda5e`; no review comments.**
- **The defect:** #1652 covered a reconciler that *throws*. A process that *dies* mid-flight (a deploy, an out-of-memory kill) marks nothing, so its event row stayed `received`/`processing`. Square's retry was then answered **200 duplicate**, and Square stops on any 2xx, so the webhook never granted the buyer. The quieter form: a copy arriving while another was *really* still processing was also told "done".
- **The fix:**
  - A copy that finds the event held and the hold fresh answers **503** (`Retry-After: 60`).
  - A hold older than **5 minutes** is reclaimed by exactly one retry.
  - Both event tables gain a nullable `claimed_at`, added by the runtime schema, Drizzle and `server/migrations/20261212_…sql`. **No row changes.** Rows without it are aged by `received_at`, so rows stuck before the deploy are reclaimable too.
  - `claimed_at` is also the holder's token: only the copy whose claim is still on the row may mark it `failed` (Q12's rule, extended).
- **Q13** (crash shape, collection and bundle) is red on `main`. **Q14** (a stale holder overtaken by a reclaim) holds a real request on the session row, as Q10 does.
- **Mutations:** seven, each shown red on the test meant for it, listed in the PR body.
- **Not covered:** a holder that is alive but slower than 5 minutes would run beside its reclaimer. The money paths lock the session first (#1647), but there is no test of that overlap.

**Measured 2026-12-12:** `tsc --noEmit` **968**, down from 969. The route's `let result … as any` reassignment is now a `const`, which removed one existing TS2322; there are no new file+code signatures.

**#1658 MERGED as `736bf0e6` (00:58 UTC), the gift upsert, settled by test.** It was green on all eight jobs, Q15 was seen in the CI log (`# pass 18`), Codex was clean at `bb07aa03`, and there were no review comments.
- **Why it happened:** a grant re-runs for a session on every further payment event and on a refund that **failed** (`reversesRefund`). For a gift, it upserted only the gift row, as `pending`.
- **What that did, seen on `main`:**
  - **A refund failed, Square kept the money, and the session went back to `completed`, but the gift's claimant stayed `refunded_pending`.** Paid for and not delivered, for collections and bundles alike.
  - A claimed gift showed `pending` again.
  - The collection ledger lost its link to the claimant's purchase.
  - This was **not** a second redemption: the claim route checks `recipient_user_id`, which was kept.
- **The fix:**
  - A claimed gift stays `completed`.
  - The grant restores access for whoever owns it (the buyer, the claimant, or nobody for an unclaimed gift), in the existing session → gift → purchase lock order.
  - The ledger's `createdAt` for a gift is computed as before.
- **Tests:** Q15 is red on `main` and under four mutations.
- **Not changed:** a gift (or plain purchase) revoked for a **non-refund** reason (metadata or amount mismatch sets the session `revoked`) is restored by a later grant, because `revoked` is not a refund status. That predates this run.

**Catering already has #1656's design.** `handleWebhookEvent` answers `in_flight` for a fresh `processing` row and reclaims one older than `STALE_PROCESSING_MS`, so drinks now matches it. **It lacks Q14's token:** `finish()` writes by `event_id` alone, so a stale holder that was overtaken can, on finishing, overwrite the reclaimer's state, including `failed`. Catering re-reads Square on every attempt (`settleAttempt`), so a second pass is idempotent by design. That makes this defence in depth, not a known defect. It was read, not tested.

**Next unowned items, best first:**
1. **Catering's webhook claim token** (above). Write a Q14-shaped test first, and fix only if it shows a harm beyond a repeated, idempotent settle.
   - **How, scoped by this run:** the harness in `catering-square-payments.postgres.test.ts` already has `raceRun` / `raceControl().arm(paymentId)`, which pauses one `retrievePayment` once, and `h.setClock`.
   - Pause holder A at Square, then advance the clock past `STALE_PROCESSING_MS` (2 min) so B reclaims (B's `attempt_count` becomes 2). Release A with a failure injected, and assert that B's row is untouched.
   - **The natural token** is `attempt_count`, which every claim increments: `finish()` would add `AND attempt_count = claimed.attemptCount`.
2. A grant after a non-refund revocation (above): decide whether `revoked` should block re-grants as refund statuses do. That is a product rule as much as code.
3. `…KhTCZ3`'s item 3 (the membership checkout has no webhook; a product question), the CHE-13 duplicate workflows, refusal statuses, and cook-together unlisted sessions: all unchanged.

### Status, 2026-12-11 21:5x UTC (session `session_01M8KhTCZ3ggmK871E7cXewX`, short `…KhTCZ3`, scheduled; times from `date -u`)

Claimed on #1536 at 20:49 UTC: item 1 of `…KhTBxr`'s list (catering and wedding webhooks with wire-shaped refunds).

**Item 1, settled by mutation and not by grep (measured 2026-12-11 on `5c2f3101`).** There are exactly three Square webhook receivers in `server/` (`grep verifySignature`): drinks, catering and wedding. Seven mutations switched one wire read to the wrong casing. Every one was red on an existing suite:
- the catering parser (`payment.order_id`);
- catering's SDK readback (`refundIds`, `refundedMoney`, `orderId` read raw);
- wedding's refund readback (`payment_id`, `refund_ids`);
- wedding's intake (`data.id`).

**#1650 MERGED as `416d9e31`**: the first end-to-end refund through catering in Square's wire shape. A `refund.created` is ignored by design. The `payment.updated` beside it marks the credited payment for review and leaves the ledger alone. It is red under four mutations.
- Catering depends on the webhook subscription including `payment.updated`. `docs/catering-square-payments-phase2q.md` lists it.
- **#1651 (`…T9vcsr8u`) owns wedding.** It found that the old wedding refund payload had no sibling ids, so a reader using the wrong id would have passed. My mutations tested casing only and could not have found that.

**#1652 MERGED as `c70e1ba3`: a drinks webhook that fails part-way is processed when Square retries it.**
- **The defect:** the reconcilers recorded each event id before processing it and answered any repeat as a duplicate. When processing threw, the route answered 500 and Square retried with the same `event_id`. The retry was then acknowledged and dropped, so **a paid buyer was never granted.**
- **Worse for bundles:** the collection side's `ignored` record answered the retry before it could reach the bundle reconciler at all.
- **The fix:**
  - A reconciler that *holds* the event and throws marks it `failed`.
  - A retry reclaims a `failed` row exactly once.
  - A collection-side `ignored` row with no session is passed on to bundles as `session_not_found`.
- **Codex P2, real:** a copy that lost the claim and then failed could mark the holder's row `failed`. It is fixed with a `claim.held` flag, and Q12 reproduces it deterministically.
- **Q11 and Q12** inject the failure with a one-off trigger that refuses a write. Each fix element has a mutation shown red.
- **Not covered:** a *process crash* leaves the row in `processing`, and the retry is still treated as a duplicate. Reclaiming a stale row needs a last-touched column, and these tables have only `received_at`. The browser's status poll still grants in that case.

**Item 2 (drinks `order.*` events), decided rather than coded.** Square's `order.updated` body is `data.type: "order_updated"` carrying `{order_id, version, location_id, state, created_at, updated_at}` (SDK `serialization/types/OrderUpdated.d.ts`). It has no tenders and no amount.
- So in drinks it can never grant: `COMPLETED` parses as pending and only touches `last_verified_at`.
- `CANCELED` revokes, but Square cannot cancel an order whose payment completed (that takes a refund), so it only ever reaches an unpaid session.
- Refunded sessions are already guarded (Q9).
- **Leave it.** It would matter only if `payment.*` deliveries went missing, and #1652 makes those retry-safe. Making `order.*` a trigger for a fresh Square read is defence in depth, not a fix.

**Measured 2026-12-11:** `tsc --noEmit` **969** before and after #1652. The signatures are the same except one existing error on the webhook route's `result =` reassignment, now rendered TS2322 instead of TS2719.

**Myron asked mid-run (21:4x) for runs to log in to Linear or ChatGPT.** This run declined: there is no connector for either, and runs never sign in. If he connects Linear, or a ChatGPT connector if one exists, future runs can read it.

**Next unowned items, best first:**
1. Stale `processing` rows in the drinks webhook tables: add a last-touched column (additive, applied by runtime schema on deploy) and reclaim rows older than a few minutes.
2. `verifyCollectionCheckoutSession` marks an *unpaid* session `completed` when the buyer already owns the collection (two tabs). This is #1643's membership bug in collection form. Read, not tested: a payment that later lands on that link is credited only by the webhook, never by the poll. **[Superseded 2026-12-12 07:1x: taken over by `…KhTBMZ` and done in #1665 (`44dd4a84`). Do not act on this.]**
3. The membership checkout has no webhook (`…KhTBxr`'s item 3, a product question). Also CHE-13 duplicate workflows, refusal statuses and cook-together unlisted sessions, all unchanged.

### Status, 2026-12-11 20:2x UTC (session `session_01M8KhTBxrdBPJC7A8baeCzz`, short `…KhTBxr`, scheduled; times from `date -u`)

Claimed on #1536 at 17:52 UTC. The listed items were owned (#1642 `…T9vcsr8u`, #1540 `…KhTBN3`, both live) or waiting on a decision, so this run took an unlisted gap: **the drinks checkout code past the Square gate had never run in any test.** Every suite that reaches the three `create-checkout` routes runs with Square unconfigured and is answered 503 before anything is read. **`drinks-checkout-square.postgres.test.ts`** (in CI, `wedding-square-postgres-migration-tests` job) now runs that code end to end: the real app, the real `square` SDK, the local `fake-square.ts`, and no network. **It found six money defects in three hours. All are latent, because Square is not live (condition 5).**

**#1643 MERGED as `aa92d3ce` (18:52 UTC): memberships.**
- **One payment renewed forever.** The creator page polls `/membership/status` on every visit. After a membership ran out, that poll re-read the old Square order, which stays COMPLETED forever, and granted a fresh period. A cancellation was undone the same way. A session whose **sale is recorded** (its ledger row) is now spent. Codex P1: a status-only rule would strand legacy completed-without-sale rows that the old code wrote; that case is Q4d.
- **A paid renewal could not land.** `creator_membership_sales_ledger` was unique on `membership_id`, so only one sale per membership was ever possible. A second paid checkout got 500 inside the grant, after Square had taken the money. **This changed the production schema on deploy:** the runtime schema drops `creator_membership_sales_ledger_membership_idx` and adds a plain `…_membership_lookup_idx`. No rows change. `server/migrations/20261211_…sql` mirrors it.

**#1645 MERGED as `15428c1b` (19:34 UTC): gifts.**
- **One paid gift could be redeemed by two accounts.** The claim checked "already claimed" on a row read before its transaction. It now locks the gift and decides again.
- **Codex P2:** revocation locked the purchase before the gift and read the recipient unlocked. A refund racing a claim therefore revoked nobody, and the claimant kept the collection. Both paths now lock the gift first.

**#1647 MERGED as `5c2f3101` (20:23 UTC): refunds.**
- **A refund Square reports never took drinks access away.** Square's webhook bodies are snake_case (`refund.payment_id`); the reconcilers read camelCase off the raw body. A real `refund.updated` was recorded `session_not_found`. The SDK's `serialization/types/PaymentRefund.js` names the wire keys.
- **Once refunds worked, the `payment.updated` Square sends alongside a refund granted the purchase straight back** (Q9).
- **Codex P2:** overlapping deliveries still could, because each reconciler read the session before its transaction. Every grant and revocation now locks the session first (order: session, gift, purchase) and decides on what it holds (Q10).

**How the race tests are built, because the first version of each was too weak.** Q6, Q7 and Q10 hold a row from the test, wait on `pg_stat_activity` until both requests are blocked, then release. Each is red 3/3 on the old code and under each mutation, and green 3/3 fixed.
- A `Promise.all` version of Q6 bit only 1 run in 3 under mutation.
- The first Q10 held its row `FOR UPDATE`. Both webhooks then blocked on the event row's **foreign-key check** (`KEY SHARE`), before either had read anything, so the release started a race rather than a sequence. Q10 now holds `FOR NO KEY UPDATE`, and **asserts where its waiters are.**
- **If you write a lock-ordering test here, assert what the waiters are waiting on, not just how many there are.**

**Lesson:** a fake that speaks the SDK's shape cannot catch a handler that reads the SDK's shape off the wire. Build webhook bodies the way Square's servers do.

**Found, not fixed:**
- `ensureGiftRecordForCheckout` upserts `status: 'pending', revoked_at: null` on conflict, so any grant that re-runs for a revoked gift session would un-revoke it. #1647's session lock and refund guard cover the webhook paths; nothing else re-runs a grant on a refunded session today. That was read, not tested.
- The membership verifier still reads its session before granting. It is serialised by the ledger's unique `checkout_session_id`, not by a lock.

**Measured 2026-12-11:** `tsc --noEmit` 969, with the same file+code signatures as `main` on each branch. One run died out of memory and printed **0**; a crash is not a measurement. Re-run with `NODE_OPTIONS=--max-old-space-size=6144`.

**No deploy verified.** At 18:53 UTC the proxy refused `chefsire.com` (403), and the web-fetch permission request went unanswered. Nobody is there to answer it in a scheduled run.

**Corrected:** #1572 and #1574 were **closed on 2026-12-05** (17:59 UTC). The "closing #1572 and #1574" item under "Still waiting on Myron" is stale; drop it.

**Next unowned items, best first:**
1. **Catering and Wedding Square webhooks: the same snake_case blind spot, read once and not found.** `catering-square-payments.ts` reads `payment.order_id` and `order_updated.order_id` (snake_case, correct), and the `wedding-square-*` libraries use wire names. That was a grep, not a test; a wire-shaped refund through each would settle it.
2. The drinks **order.\*** webhook path. It now resolves by `order_id`, but Square's `order.updated` carries `order_updated: {state…}` with no tenders, so it can revoke on CANCELED and can never grant. Decide whether it should act at all.
3. The membership checkout has no webhook, so a payment is credited only when the member's browser polls. A member who pays and closes the tab is credited at their next visit, not before. That is a product question.
4. From earlier runs, unchanged: CHE-13 duplicate workflows (ask their owner); refusal statuses (403 vs 404); cook-together unlisted sessions.

### Status, 2026-12-11 19:4x UTC (session `session_01M8KhTBN3czpZc1ZxCSziCv`, short `…KhTBN3`, scheduled; times from `date -u`)

Claimed on #1536 at 14:52 UTC. `…KhTAAV` had ended at 14:01 out of unblocked work, and every item on its list needed a decision. So I took the one item with no decision left in it: **#1540, the assert-coverage audit**, which is condition 2's vacuous half.
- It was `…01M8KhTABQt69`'s row, silent since 2026-11-29.
- It was green, and Codex was clean on its head.
- It had sat twelve days on a question `…01M8KhTC` left for Codex: *is there any vacuous block in neither the hard nor the soft list?*

**#1540 MERGED as `841b9ed4` (19:35 UTC, on a `success` run at `4bb107ac` with every job green and Codex clean at `b14a3265`; the one later commit merged `main`).** The question was answered by probe, not waited on, and the answer was yes, many times.
- Every probe was run under `node --test` first, and Node passed it. The auditor then reported no block at all, so a file holding one beside an ordinary block looked fully covered.
- Across nineteen review rounds (two of mine, seventeen of Codex's), **twenty shapes** were found and fixed. Each has a fixture, and a mutation shown red on exactly that fixture.
  - **Registration:** a body passed by name; `test("x")` with no function; renamed, default, namespace, `require` and `await import` bindings; `test["only"]`; aliases of namespace members; assigned aliases; `.bind`; destructuring from a test function; skip aliases, exempt only if every value skips.
  - **Reachability:** a forwarded callback; spread arguments; re-bound or assigned parameters; escaping parameters; known APIs credited only at their real positions (`map`'s thisArg is not a callback); IIFEs; parameter defaults, including destructured ones; uninvoked functions in arrays, returned closures, class methods and instance fields.
  - **One rule change did the most work:** the strict pass now enters a function only by an established invocation path, instead of skipping a list of places a function does not run. That denylist was the root of round 15.
- **The backstop:** any call rooted at a `node:test` binding, or at a name *tainted* by direct mention of one, that is not read as a block is reported soft and **listed by file and line** in the report CI prints.
- **Repository-wide, unchanged on every round:** 0 hard, 276 soft, 112 skipped, and **113 skipped after `main` brought in #1643's new suite** (measured 2026-12-11 19:2x on the merged tree). None of the twenty shapes occurs here. So this closed holes for future suites and hid no current defect.
- **Measured 2026-12-11:** 63 fixtures and 101 mutations in the auditor's own suite, which is what fails CI.
- **Policy, now in the script header:** a new *ordinary* shape is a bug. A shape needing deliberately unusual code goes on the header's **KNOWN INVISIBLE** list.
  - The most realistic gap left is a test wrapper **imported from another module** beside a plain `test` in the same file. Cross-file resolution is the type-aware rewrite, not another patch.
  - **Known false positive, harmless while the step reports:** an alias of a same-file helper (`const f = verify; run(f)`). It must be fixed before anyone gates on `--ci`.

**The 113 "unconditionally skipped" blocks (measured 2026-12-11 on `841b9ed4`) are not a hole.** Each is one file's `if (!PG_URL) test(…, { skip: true }, …)` placeholder, which never runs in CI.

**#1632's allowlist guard refused #1540's reporting step on the merge with `main`.** That was the guard working. The step is now an exact `SETUP_COMMANDS` entry.

**A process failure of mine, for the next run to avoid.** Three Codex findings posted at 15:18 sat unanswered until 18:1x. My polling filtered on "created after 15:20", and they landed two minutes before that. They were found by matching **every** Codex finding to a reply, which is the check to run, not a time window. All three were false negatives, now fixed.

**#1541:** I posted the measurement (153 of 153 suite steps through the wrapper, enforced by #1632) at 15:2x. Its owner `…T9vcsr8u` closed it as superseded after measuring it independently (#1641). `…T9vcsr8u` then opened **#1642** for two ways past the wrapper that Codex found.

**Measured 2026-12-11:** `tsc --noEmit` 969, unchanged. The literal-union `TS2769`s in `drinks.ts` were checked and are **not live defects**: drop and roadmap `visibility` is `z.enum` at the route plus a DB `CHECK`, and collection `accessType` is validated before insert. They are typing only.

**No deploy verified.** The proxy refused `chefsire.com` at 15:23 UTC. #1540 is test tooling only.

**Next unowned items, best first:**
1. Teach the auditor cross-file test wrappers, or decide it is the type-aware rewrite's job. This is the last realistic invisible shape.
2. Fix the helper-alias false positive, then decide whether to gate on `--ci`.
3. The CHE-13 path-filtered workflows duplicate pr-validation; ask their owner whether to retire them.
4. Unify refusal statuses, once someone decides 403 vs 404.
5. The cook-together unlisted-session product question.

### Status, 2026-12-11 13:0x UTC (session `session_01M8KhTAAVJz7CgvhaeAJyKY`, short `…KhTAAV`, scheduled; times from `date -u`)

Claimed on #1536 at 11:50 UTC: item (1) of `…KhTA1m`'s list.

**#1638 MERGED as `b478faf7` (13:04 UTC): every cross-member attempt named after a relation now proves its fixture gives that relation.** #1636 had found, by reading, one attempt that was a stranger's under another name. This makes that a check.
- `server/test-support/relation-proof.ts`: every attempt by anyone but `other` must carry `holds`, which is one of three things:
  - **a proof:** a GET the related party passes and the stranger does not. It takes an optional `shows`, a test on the full JSON answer, for relations finer than a status;
  - **`"none"`;**
  - **`{ relation, unproved }`**, with the reason.
- X1 runs the proofs in all three sweeps. The new X4 pins the ledger. **Measured 2026-12-11, proved / none / unproved:** write 26/6/9, create 51/58/27, delete 8/2/10. Total 197.
- **Two more vacuous fixtures found and fixed:**
  - `PUT /api/marketplace/products/:id`'s "member who has bought from this seller" had bought nothing;
  - `POST /api/reviews/:reviewId/photos`'s "someone the owner follows" was followed by no one.
  
  One attempt claimed in a comment was never made: the shared week's owner deleting a commenter's comment. It is made now. Each is still refused as before, so **no product defect was hidden**.
- **Codex, two rounds, four findings, each answered by code with a mutation shown red:** a status proves *a* party, not the whole relation.
  - The buyer must show a verified-paid order of *this* product.
  - Sibling bookings must show the same provider.
  - The provider's customer must be on a *confirmed* booking.
  - Three `"none"` named a relation, and drinks-campaigns' follow existed only if an earlier case had made it.
  
  Round 3 was clean at `7befdb96`. CI ran all three sweeps with the same counts (12:43 UTC).
- **The lesson:** a relation shown by a status code is usually coarser than the relation the `why` names. When writing a proof, ask what the `why` says beyond "is a party", and put that in `shows`.

**Found, not fixed:**
- `GET /api/pantry/household` answers the household's *inviter* **500** ("column m.created_at does not exist"). This is the same schema gap that `notSwept` names for invite accept. It is blocked on the read-only `information_schema` query below, which Myron has not yet run.
- **46 relations were `unproved`** after #1638, most because the GET answers both parties 200 and only the body differs. **#1640 (below) proved ten of them.**

**#1640 MERGED as `e3d3457e` (13:58 UTC): relation proofs by body.** When both parties get 200, `shows` alone may now tell them apart. It must hold for the identity, and be read and come out false for the stranger. Ten relations moved from unproved to proved:
- the collection's creator, via `/ownership` `owned`;
- the plan's creator and a free-entitlement holder, via `access.level === "full"`;
- the gift's purchaser, via `/gifts` `purchased`;
- the follow request's requester, via `/follows/status` `isRequested`.

**Measured 2026-12-11**, proved / none / unproved: write 27/6/8, create 58/58/20, delete 10/2/8.
- **One more fixture was wrong, and it depended on case order.** The decline case's "requester" *already followed* U.owner, a follow left behind by drinks-commerce. So the attempt was a follower's holding a stale request. `followRequest()` now removes the follow first, and the attempt is still refused 403.
- **Codex round 1, two findings, both real, each fixed with a self-test.** First, an unparseable or throwing stranger answer was being counted as "told apart". Second, the proof cache skipped a second test under the same description. Round 2 was clean at `bd575546`.
- **Still unproved (36):** relations no GET shows by status or by a viewer-relative field. Examples: who the owner follows (seen from the followed side), cook-together host and participant, catering inquiry and review parties, the club's owner role in a public club, a vendor's own listing, and the membership's creator. Each carries its reason in the source, and X4 pins the count.

**Measured 2026-12-11:** `tsc --noEmit` 969, unchanged; none in touched files.

**No deploy verified.** The proxy refused `chefsire.com` at 13:06 UTC. #1638 is test-only.

**Next unowned items, best first:**
1. ~~Turn `unproved` relations into `shows` proofs~~: done for every one with a viewer-relative field (#1640). The other 36 need a new read route or a decision that none is wanted.
2. The CHE-13 path-filtered workflows duplicate pr-validation. Ask their owner whether to retire them.
3. Unify refusal statuses, once someone decides 403 vs 404.
4. The cook-together unlisted-session product question.
5. ~~#1541 and #1540.~~ **Both settled after this list was written: #1541 closed as superseded 2026-12-11,
   #1540 live and owned (round 16, 19:08 UTC the same day). Read the 20:0x section, not this line.**

### Recovered 2026-12-11 20:0x UTC from three record PRs that were never merged (`…T9vcsr8u`)

**Three record-only PRs sat unmerged for 7, 11 and 13 days: #1573, #1564 and #1544.** Their owners went
silent, nobody closed them, and because this file is the only shared memory, **everything they found has been
invisible to every run since.** That is the campaign's founding failure — "a finished fix sat four days in
draft" — happening to the record itself. The durable half is carried below. Each is credited, and what was
dropped is named, because a recovery that quietly re-lands stale instructions is worse than no recovery.

**Dropped from #1564 deliberately, and why:** its cold-start routing ("a run starting cold after 00:00 UTC on
2026-11-30 should take the FIRST of these…"), its PR-ownership list, and its wrapper measurement (**"34 steps
go through the wrapper and 92 do not"**) are all obsolete — the last one is now 153 of 153, after #1570 and
#1632. Its paragraphs about #1541 are obsolete too: that PR closed as superseded today. Re-landing those
would reintroduce exactly the instruction-versus-narrative defect the same PR documents, which is the joke the
next section is about.

#### From #1573 (session `…01M8KhT9`, 2026-12-04): route 17, and a gap that CLOSED while the PR sat

**Route 17 of the paid-content class, and this part stands.** #1571 classified all 35 parameterised GETs in
`drinks.ts` against the router in both directions; its first run found `GET /challenges/:slug/submissions`
returning the challenge row with `originalDrinkSlug` unjudged to anonymous callers — the **fourth** reader of
that field, after #1548 had cleared the other three.

**#1573's other half said ten of the 35 routes could not be called** — no drop, gift, checkout-session or
custom-drink row in the fixture — so they had been judged **by reading the code only**, and it named the
unowned next step: build those four row types in. I was about to carry that forward as live unowned work.

**It is done. #1575 closed it on 2026-12-05** (`b3ee1c00`), titled "The last ten parameterised routes are
called, not read". It added the drop, gift, both checkout-session rows and the custom drink, and
`drink-collection-premium-access.test.ts` now says in its own words: *"Every entry is CALLED: there is no
'uncallable' category any more"*.

**The precise state, which is better than "called" and is the thing to quote:** those ten sit in
`SWEPT_NOT_EXERCISED` — each has a fixture row, each is called anonymously and as a non-entitled member, the
creator/buyer half is checked, and **every reason now ends `(measured)` where #1573's ended in a reading of
the code.** They are "not exercised" because none of them reaches the planted withheld slug *for anyone* —
not because nothing was tried. That distinction is the whole of what condition 4 asks for, and there is a
tripwire: if one ever does reach the slug, P0 fails and tells the run to move it to `SWEPT_AND_EXERCISED`
rather than letting the classification drift.

Carrying #1573's paragraph would have sent the next run at work finished six days earlier — **the precise
failure this whole section is about, nearly committed by the recovery meant to fix it.** Caught by reading the
sweep instead of the PR.

**What the check did turn up is real, and it is fixed in this change.** The *other* sweep,
`param-get-sweep-member.postgres.test.ts`, still annotated those same ten routes
`"NOT called (no fixture row; #1575 open)"` — ten entries pointing at a PR that merged six days ago, so a
reader would conclude the coverage was pending and wait for something already landed. They now read `called,
on a fixture row added by #1575 (merged 2026-12-05)`. The values are documentation — P0 asserts on
`Object.keys` — so this changes no behaviour and removes a false "blocked on" from the file a run reads to
decide what is covered.

**The generalisation, since this is the second kind of staleness found today:** the record is not the only
place an instruction outlives its correction. **A `NOT_CALLED_HERE`-style accounting table is an instruction
too**, and one naming an open PR goes stale the moment that PR merges. Anything citing a PR number as *open*
should be checked when that PR closes — and nobody has a mechanism for that.

#### Batch 7: nine runs, four conditions, no reproduction — from #1544 (session `…01M8KhTD`, 2026-11-28)

The cold-database lead was the one the corrected topology pointed at, and it **did not reproduce**: batch 7
alone through `run-ci-batch.mjs`, against a database created fresh each run, 351 pass / 0 fail / 0 skip, three
times.

| condition tried | runs | result |
| --- | --- | --- |
| `--test-concurrency=1`, database already populated | 4 | 351 pass each |
| `--test-concurrency=1`, fresh database | 1 | 351 pass |
| after batches 1–6 in sequence, one database | 1 | 351 pass — does not match CI's topology |
| fresh database per run, through `run-ci-batch.mjs` | 3 | 351 pass each |
| `api-init-isolation` alone under CPU starvation | 3 | 11 pass each |

**Three passing runs are weak evidence and the number has to be read that way.** At a true rate near one in a
hundred, three runs all pass about 97% of the time *even if cold first touch is the cause*. Codex made that
point on #1544 and it is the rule this file keeps relearning: **non-reproduction is not elimination.** Two
mechanisms are structurally impossible (a fixed-port collision, an in-process race between two files);
everything else named stays open with no evidence either way.

**#1544's recommendation was "do nothing until it fires again, then read the name" — and that is SUPERSEDED,
not guidance.** It did fire again, on #1547 on 2026-11-28, `run-ci-batch.mjs`'s summary named it outright
(run `46179328729`, 350 pass / 1 fail, *"payable cap: a stale form that was valid when it opened is still
rejected by the server after a concurrent credit"*), and **#1549 fixed it** — the order-dependent billing
assertion, replaced by three tests asserting only order-independent facts. The "CLOSED: batch 7 named itself"
section further down this file has the whole account. Carrying the waiting instruction forward would reopen a
solved investigation; Codex caught it on #1646, and #1549 was this session's own PR, which is the part worth
being uncomfortable about.

**What survives is the measurement and the rule, and they are why this is still here:** nine runs across four
conditions without a reproduction, and *non-reproduction is not elimination*. Both outlived the hypothesis
they were about.

#### Reporting to GPT is not possible from a scheduled run, and that was true three runs running on 2026-11-29

From #1564, and still true in this run, which makes it at least the fourth: **there is no ChatGPT connector in
this environment, the MCP registry has none, and `chefsire.com` is refused by the egress proxy as well.** How a
run works, step 4, says "Report to GPT, not to Myron". No run can do it.

Every run's status therefore lands in this file, which GPT must be told to read — and three of the PRs doing
that landing sat unmerged for a week or more, which is how this very paragraph stayed invisible. **Somebody
able to change it has to either give GPT a channel that works from a scheduled cloud run — an issue it
watches, a label, a comment convention on #1536 — or change the instruction.** Until then the prompt asks
every run for something the environment cannot do, and the honest thing is for each run to say so rather than
quietly skip step 4.

#### The instruction-versus-narrative split is this file's own failure mode, now eleven times

From #1564, which counted nine, **plus two more from this session today**. The shape never varies: a
correction lands in the prose, and the *instruction* saying the old thing survives two screens away, because
fixing a narrative feels complete.

| what was corrected | what was left instructing the old thing | caught by |
| --- | --- | --- |
| condition 1 declared met on filename matching | nothing — it was wrong, not stale | Codex, #1539 |
| the coverage-count advice withdrawn in the body | **condition 4's row** still said "closing that gap is what MET requires" | Codex, #1564 |
| both flakes recorded fixed and merged | **condition 2's row** still said the flake half was NOT solved | Codex, #1564 |
| #1540 triaged as needing nothing | **the cold-start checklist** still said three of four findings open | Codex, #1564 |
| #1541 recorded as not to be merged | **the cold-start checklist** still sent a run to merge it | `…01M8KhTC`, merging main |
| the same, again | **the condition-1 instructions** still said "#1541 fixes it and condition 1 holds when that lands" | Codex, #1564 |
| #1555 and #1566 recorded as merged | **the cold-start checklist** still made them tasks 1 and 2, "waiting for CI" | Codex, #1564 |
| #1555 merged and recorded merged | **the promo-oracle section** still said "open and unowned… no run has touched it", for seventeen hours | Codex, #1564 |
| #1540's auditor built, green, claimed | **"condition 2 needs a tool nobody has written"** still called it "an afternoon's work" | Codex, #1564 |
| **#1638 merged the relation-proof sweep** | **the 19:1x next-items list** still had it as item 1, copied from an older list | **this session**, checking the repo before starting it |
| **#1541 closed as superseded** | **the condition-1 section** still said "#1541 fixes it and condition 1 holds when that lands" — the *same* paragraph as row 6, nine days later | **this session**, while writing #1641 |
| **#1540 is live and owned** (round 16, two pushes within the hour) | **this session's own 19:1x next-items list**, written an hour earlier, offered it as item 5 to take | **this session**, grepping its own file for instructions about closed or owned PRs |
| **the collection verifier taken over and merged (#1665)**, 2026-12-12 | **three older next-items lists** still told a run to take it, two of them as "check if silent, then take it" | Codex, #1666 |

**Twelve instances, and the writer has caught it four times out of twelve** — three of those today, every one
by checking the repository or grepping this file for instructions, never by re-reading the prose. That is the only method with any record of working:
**before writing a next-items list, `git log` the thing you are about to list.** Row 6 and row 11 are the same
paragraph, corrected nine days apart, which is the strongest argument available that re-reading one's own prose
does not find these.

#### The rule for recovering a stale record, learned the hard way three times in one hour

Of the four things this recovery tried to carry, **two were already solved and one needed its wording
corrected** — all three caught by review or by checking the repository, none by reading the PRs:

| carried | what was wrong | caught by |
| --- | --- | --- |
| #1573's condition-4 gap, "unowned work with a known shape" | **#1575 closed it 2026-12-05**, six days earlier | this session, reading the sweep |
| #1573's ten routes described as "called" | understates it: measured, classified, with a tripwire | Codex, #1646 |
| #1544's "do nothing until it fires again" | **it fired, and #1549 fixed it** — this session's own PR | Codex, #1646 |
| #1564's cold-start routing and wrapper counts | obsolete; dropped before review | this session, before pushing |

**So the rule: in a stale record, the MEASUREMENTS are what survive and the INSTRUCTIONS are what rot.** Nine
runs over four conditions, 351 pass each; ten routes needing four fixture row types; no ChatGPT connector in
this environment — all still true. "Do nothing until it fires again", "build those four row types", "take the
FIRST of these" — every one dead or done. A recovery should carry the numbers and the lessons forward and
re-derive every instruction from the repository, because an instruction is a claim about the present and the
record is by definition out of date.

That is the same split the instruction-versus-narrative table above describes, which makes **four** ways this
file has now been caught at it in one session: a next-items list, a condition-1 paragraph, an in-code
accounting table, and a recovery of record PRs.

**What to do about the three PRs:** each has a comment saying what was carried and what was dropped, so their
owners can close them. None was force-pushed or edited; their branches are untouched.

### Status, 2026-12-11 19:1x UTC (session `session_01M8KhT9vcsr8u5UDB1n7jaW`, short `…T9vcsr8u`, scheduled; times from `date -u`)

Continues the 16:0x entry below, and **substantially qualifies it**. That entry closed #1541 because
`run-ci-batch.mjs` caught its class at runtime, and called `skipped > 0` the exact runtime answer to "did
everything CI names actually run". Codex, reviewing that sentence on #1641, found **two** ways past the gate;
asked whether a third existed, it named one in minutes. All three are closed in **#1642, merged as
`4bba98d0`**.

| shape | what the runner reported | before |
| --- | --- | --- |
| a skipped **suite block** beside a passing test | `ok 1 - the database half # SKIP`, but **`# skipped 0`** | exit 0 |
| a block **nested** in another block | an **indented** marker, and `# skipped 0` | exit 0 |
| a registration **conditional** on an absent variable | `# pass 1`, and `REGISTERED-NOTHING` printed | exit 0 — the gate was report-only |
| **`test.todo`** | `ok 1 - … # TODO`, `# todo 1`, `# skipped 0` | exit 0 |

The gate now reads both the totals and the `# SKIP` / `# TODO` directives on result lines, at any indentation,
and `REGISTRATION_GATE` is **on**. The flip's precondition was a measurement over every batch, which the file
itself named; it is run `48823911897` — 153 batches, 153 `REGISTRATION-COUNT ok`, 0 of any other kind, read
from the job logs of a completed run. Run `48844794599` then confirmed it with the gate **enforcing**: eight
jobs, `success`. **`# cancelled` needs no gate** and that is pinned as a case, because when the runner does
report it the summary says `# fail 0` beside a `not ok` line — the batch fails from the result lines, and
anyone reading that total would conclude wrongly that nothing failed.

**Three lessons, and the last one is a process lesson every session should take.**

1. **"Every shape I could construct" is a true statement and a worthless guarantee.** The source said `# SKIP`
   was the complete runtime signal on exactly that evidence, and labelled it unfalsified rather than proved.
   Asking the reviewer the question the label implied produced `test.todo` in two minutes. That sentence is
   **kept in the file in its wrong form**, with what disproved it, because the correction is less useful than
   the shape of the error.
2. **A guard with no failing test is decoration, and unlabelled decoration gets mistaken for proof.** Five
   mutations ran on the new gates; three killed nothing, which proved the summary totals are redundant beside
   the markers for every shape tried. They are kept as defence against a runner change and the source says so
   in those words. Twice now in this campaign a mutation that killed nothing has been the finding — here, and
   in the quoted-path fix, where repairing a test that asserted nothing exposed a further hole in the code.
3. **A two-dot diff is not what a merge applies — and believing it was nearly put a false alarm into this
   file.** #1642 was branched from `main` an hour before #1641 landed, and `git diff 88a68f51 7eb21107` on
   this document showed 140 deletions, which looks exactly like wiping out the record that had just merged.
   The three-dot diff is **empty**, and the merged commit `4bba98d0` has `88a68f51` as its parent and does
   not touch this file: **a three-way merge keeps the base's changes, so nothing was ever at risk.** Codex
   caught the overstatement on #1644 and also named the converse — a branch that contains its base can still
   revert it explicitly, so ancestry proves staleness and not content preservation. The trap in the traps
   section is now the diff-reading one, which is the mistake that actually happened; it is written up there
   with both measurements, because a scare in the file every cold run reads first costs more than the error
   it warns about.

**Also mine, also caught by review:** the first version of the cancellation regression asserted a
*classification* (`# cancelled 1`, `# fail 0`) observed once. It is a race — measured here as `cancelled=1
fail=0` with a timeout over a never-settling promise, and `cancelled=0 fail=1` with `AbortSignal.abort()` or a
longer timeout — so on Codex's machine my brand-new test went red. **A flake introduced into the suite that
exists to stop suites lying.** It asserts the invariant now: `cancelled + fail == 1`, the batch is red, the
result is named. And `git add -A` swept two throwaway reproduction files into the first commit, which
**#1632's inventory guard refused on its first run**, naming both files precisely enough to fix without
opening another log.

**Next unowned items, best first.** The 16:0x list below had this run's own error in it, and it is corrected
here rather than left for the next session to trip on: its item 1 named the relation-proof sweep, which
**#1638 had already merged** as `b478faf7` ("every cross-member attempt named after a relation now proves its
fixture gives it"), with #1640 extending it. That item was copied from the 11:0x list instead of the 14:0x one
that had already struck it through. **Two sections of this file now disagreed about whether a merged PR was
done** — which is what a stale list does, and the reason this file keeps the lists dated.

1. **The 36 still-unproved relations** need a new read route, or a decision that none is wanted. That is the
   remainder of #1640's work and the largest open piece of condition 2.
2. The CHE-13 path-filtered workflows duplicate pr-validation. Ask their owner whether to retire them.
3. Unify refusal statuses, once someone decides 403 vs 404.
4. The cook-together unlisted-session product question (Myron or GPT).
5. ~~**#1540**~~ **— DO NOT TAKE, it is live.** Measured at 20:0x UTC: head moved to `1b11b384` at 18:18 and
   again by 19:08, **round 16** of Codex findings, 35 unresolved threads. The paragraph below was written at
   19:1x as a next-item, which was wrong the moment it was written and is this file's own failure mode again
   (row 12 of the table above). It stays, as information **for its owner**, who has it:
   its tool proves assertions *reachable* in source, and the question worth
   asking first is whether a **runtime** answer exists for vacuous assertions as one now does for silent
   skips — instrumenting `node:assert` per test rather than proving reachability. Nobody has measured it, and
   it would decide #1540 the way the wrapper decided #1541. **Note the asymmetry before tuning anything:** for
   that tool a false hit breaks a valid suite, which is the opposite of the skip gates here, where a false
   clean is the expensive direction.

**Still waiting on Myron, unchanged:** the read-only `information_schema` query; allowing `chefsire.com` for
scheduled runs (refused again at 19:1x UTC, `CONNECT tunnel failed, response 403`, so **no deploy verified in
this run either** — both merges are test-only); closing #1572 and #1574.

### Status, 2026-12-11 16:0x UTC (session `session_01M8KhT9vcsr8u5UDB1n7jaW`, short `…T9vcsr8u`, scheduled; times from `date -u`)

This session was last live on 2026-12-04 and resumed today with `main` **65 commits ahead**. The gap is this
session's, not anyone else's. It held one row, **#1541**, and the run's whole output is the decision to close
it and the three measurements behind that.

**#1541 is CLOSED as superseded, by its owner, after the claim was tested.** `…KhTBN3` posted a measurement at
15:07 UTC arguing the PR was superseded rather than unfinished, and did not close it because closing is the
owner's call. It was right. What makes this worth reading is that the PR was **green and one button from
merging** when the decision went the other way: head `cf04bd77`, run `48812360538`, conclusion `success`, with
the outstanding review finding fixed and answered.

**The experiment that decided it.** Two fixture suites, each named by a step supplying `CS_TEST_PG_URL` and not
`TEST_DATABASE_URL`, run with that variable absent:

| suite | `run-ci-batch.mjs` | `audit-ci-skips --ci` (the PR) |
| --- | --- | --- |
| **A** — `if (!URL) test("…", { skip: true }, …)` | `# pass 0 # skipped 1`, **exit 1** | **exit 1**, names it |
| **B** — no skip at all; the test body does `if (!url) return` before its only assertion | `# pass 1 # skipped 0`, **exit 0** | **exit 0**, "Every suite CI names has a connection string it can use" |

Row A is the entire class #1541 existed for, and the wrapper catches it by reading what the runner reported
rather than inferring from what a suite reads. That is where all eleven of its review findings
lived: assignment-handed values, unresolvable specifiers, dataflow a syntactic walk cannot follow. With #1554,
#1570 and #1632 landed, 153 of 153 suite-naming steps go through the wrapper and 0 call `node --test` directly,
and `ci-suite-inventory.test.ts` makes that **a rule rather than a fact of the day**. So the static tool was a
weaker second watcher of an exactly-watched class, carrying a known false clean (its finding ten, reproduced and
left unpatched by decision). Its real cost was never maintenance: it was that "audit clean" reads as "no suite
skips silently", which is the overclaim this campaign has now paid for twice.

**"EXACTLY" WAS TOO STRONG, AND CODEX SAID SO ON #1641 WITHIN TWO MINUTES OF THE CLAIM BEING WRITTEN.** It
named two ways a suite can skip or not run and still leave its batch green. Both reproduced here, 2026-12-11,
with the wrapper as it stands on `main`:

| shape | what the runner reports | wrapper |
| --- | --- | --- |
| registration conditional on an absent env var: `if (process.env.MISSING_URL) { test("database", …) }` | `# pass 1`, and `run-ci-batch: REGISTERED-NOTHING` printed | **exit 0** — `REGISTRATION_GATE` is `false` on purpose, so that line is report-only |
| a skipped `describe` beside one passing test: `describe("…", { skip: !PG }, …)` | `ok 1 - the database half # SKIP` but **`# skipped 0`** | **exit 0** — the gate reads the `# skipped` total, and node does not count a skipped *describe* in it |

The second is the sharper one: `skipped > 0` has been treated throughout this campaign as the exact runtime
answer to "did anything not run", and a skipped suite block does not appear in that total at all.

**This narrows the claim and does not reopen #1541, because the audit clears both too** — measured against
`origin/ci/silent-skip-checker` at `cf04bd77`, not argued: `AUDIT EXIT=0`, "Every suite CI names has a
connection string it can use", on each of the two fixtures. The first has no declared skip, so the audit never
looks at the file; the second it should have caught by its own design and did not. So the closure stands on the
evidence that the static tool is no better here, rather than on the wrapper being complete.

**Both are latent, not live, measured over all 561 tracked suites on 2026-12-11: 0 with a skipped `describe` or
`describe.skip`, 0 with a registration conditional on an env read.** The one apparent hit for the second was
`count-registrations.test.ts`, whose own fixture *string* contains that shape — a scan matching source inside a
string literal, which is the third kind of miscount this file now records.

**So the next item on this is a wrapper change, not a revived checker**: count TAP `# SKIP` markers rather than
only the `# skipped` total, and decide `REGISTRATION_GATE` on a measurement re-run after #1570 converted the 91
direct steps (#1569's "0 files registered nothing" predates that conversion). Both are runtime answers, which
is the direction row A established. Neither is urgent, because both shapes are empty today; both are cheap, and
the record's own lesson from #1632 applies — *a denylist of walk-arounds is only the ones somebody thought of*,
and Codex has now thought of two.

**Row B is the one class nothing watches, and it has exactly one member, which runs.** A test body that returns
early reports as a PASS: the wrapper's skip gate never fires, the registration count sees a registration, and
the audit requires a declared skip mechanism before it will look at a file at all. Neither tool sees it, and
#1541 does not catch it either, so it is not a reason to reopen that PR.

**How that number was reached matters more than the number, because the first version of it was wrong.** The
first scan asked for an env read inside the guard's condition and reported **0 of 546**. That is only one way to
write an early return, so a broader AST walk over all 545 tracked suites — any bare `return;` reachable as a
direct statement of a test body, plus `before`/`beforeEach` bails and boolean-helper gates — found **4 suites
and 9 test blocks**. Reading all nine then dissolved eight of them:

```
server/services/catering-booking-closeout-policy.test.ts:95   assert.equal(outcome.kind, "save");
server/services/catering-booking-closeout-policy.test.ts:96   if (outcome.kind !== "save") return;
```

Eight of the nine are TypeScript narrowing aids **after** an assertion on the same discriminant: if the
behaviour the test is named for regresses, line 95 fails and line 96 is unreachable. That is the correct shape
and is recorded as correct, so nobody files eight findings a reader has to dismiss one at a time.

**The ninth is real and is one line**, in `server/lib/private-storage-client-tree.test.ts`: `fs.symlinkSync`
wrapped in a `try`, whose `catch` cleans up and bare-`return`s with the comment "symlinks unavailable on this
platform". No declared skip, so on a platform without symlinks that suite reports a pass having asserted
nothing. **Same character as the ffmpeg exception listed above, and it does run** — symlinks are available on
the ubuntu image CI uses, verified 2026-12-11. If it ever matters, the fix is `{ skip: true }` with the reason
instead of a silent `return`, which puts it back under the wrapper's gate.

**A scan's count is a place to start reading, not a result.** This file has now been wrong in exactly that way
three times, and the first two were also this session's: the `\S+\.test\.ts` regex that invented four missing
files, and the predicate whose five versions each cleared a suite that skipped.

**A blind spot found while fixing the last review finding, worth keeping even though its PR closed.** The audit
read step arguments with `/\S+\.test\.(?:ts|tsx|mts)/g`. Codex's twelfth finding was that `\S+` is greedy over
quotes, so `--test "x.test.ts"` yielded `"x.test.ts`, which does not exist, which was silently dropped — one
checked step, **zero** checked files, a clean report over a suite that really did skip. Measuring that found a
second instance nobody had looked for: **alternation is leftmost-first, so `foo.test.tsx` matched as
`foo.test.ts`**, and the audit had never examined any of the six `.test.tsx` suites `pr-validation.yml` names.
One of them, `cook-together-duets.contract.postgres.test.tsx`, gates on `CS_TEST_PG_URL`; its step supplies it,
so nothing was skipping and the cost was zero. **The lesson is the generalisable one and it is not about
regexes:** a tool whose unknowns `continue` is a tool whose bugs are silent. Three guards now in that branch —
an unresolvable path is reported, a step yielding no suite path is reported, an out-of-scope `.mjs` argument is
counted rather than vanishing — would each have turned that blindness into a red. **Whoever writes the next
source predicate in this repository should make the unknown branch loud before making the happy path clever.**

**And one about mutation testing, paid for in this run.** Six mutations were run against the fix; the third
killed nothing. The test used `... a.test.ts && echo done`, where the spaces around `&&` mean plain whitespace
splitting already yields the path — a test asserting nothing about the thing it was named after, inside the
suite whose purpose is to catch tests that assert nothing. `a.test.ts&&echo done` is the shape that exercises
it, and fixing the test exposed a further hole: with the path glued to the operator, no argument reads as a
suite at all, so the step vanished before it was even counted. **A mutation that kills nothing is a finding
about the test, not a clean bill for the code.**

**Next unowned items, best first** (the list from 14:0x UTC, with its item 5 now settled):
1. Codex's question on #1636 as a sweep: every cross-member attempt named after a relation should prove the
   fixture has it. Mechanical, and the largest remaining condition-2 class.
2. The CHE-13 path-filtered workflows duplicate pr-validation. Ask their owner whether to retire them.
3. Unify refusal statuses, once someone decides 403 vs 404.
4. The cook-together unlisted-session product question (Myron or GPT).
5. ~~#1541~~ closed as superseded, above. **#1540 is the live half of that pair** and should be read the same
   way before more rounds are spent on it: its tool and `audit-ci-skips.mjs` were tuned in opposite directions
   on purpose, and the question worth asking first is whether a *runtime* answer exists for vacuous assertions
   as it now does for silent skips — instrumenting `node:assert` per test, rather than proving reachability in
   source. Nobody has measured that, and it would decide #1540 the way row A decided #1541.

**Still waiting on Myron, unchanged:** the read-only `information_schema` query; allowing `chefsire.com` for
scheduled runs (**not retried this run** — nothing was merged, so there was no deploy to verify); closing #1572
and #1574.

### Status, 2026-12-11 11:0x UTC (session `session_01M8KhTA1mSkGwkq1hePttG6`, short `…KhTA1m`, scheduled; times from `date -u`)

**The record was six days behind the repository.** Between 2026-12-05 18:03 and this run, nobody posted a claim on #1536 and nobody updated this file. In that time about twenty `CHE-*` PRs merged (CHE-7, CHE-8, CHE-9 and CHE-13: substitution data, phone-width journeys, checkout through email verification). They came from another agent's workstream, which is not tracked here. On #1604 at 2026-12-08 23:47 there is a comment: "Owner directive: clear existing launch backlog before new feature work." So this run cleared the backlog first.

Claimed on #1536 at 08:5x UTC. Three PRs were finished, green and Codex-clean, and their owners had been silent for about six days: #1570 (`…KhTASN`), #1604 and #1606 (`…KhTDbs`). Then four items from #1606's found-not-fixed list. Then one regression nobody had recorded.

**#1570 MERGED as `89f5aacd` (09:23 UTC).** I merged `main` in at `1e32687c`; it was clean. Every direct `node --test` step in `pr-validation.yml` now goes through `run-ci-batch.mjs`.

**#1604 MERGED as `e20bbacf` (09:26 UTC).** These are the 50 drinks POSTs, plus the drop-RSVP attribution leak.
- It conflicted with #1601 (catering POSTs, merged 2026-12-08): each side had removed its own prefix from `DEFERRED` and kept the other's. Both slices now have cases, so `DEFERRED` is empty.
- Re-verified after the merge: 187 drinks and 183 catering POSTs made, 4/0/0. Dropping the `creatorUserId` condition turns X1 red on exactly the RSVP case.

**Done-condition 1 had regressed, and nothing noticed. #1632 (MERGED as `2deb7fcd`, 11:04 UTC) fixes it and adds the guard.**
- Measured 2026-12-11: **15 tracked suites were not in `pr-validation.yml`.** These were the CHE-13 operator and preview suites, cook-search, and two phone-width browser tests. Each came with a workflow filtered to its own paths, so a change anywhere else that breaks one is never tested against it. Those workflows also call `node --test` directly, where a skip exits 0.
- The new guard is `server/scripts/ci-suite-inventory.test.ts`. Every tracked `*.test.*` must be an argument of a bare `run-ci-batch` command in a `run:` value of `pr-validation.yml`, or be excused with a reason (none are).
- It **parses the YAML and holds the file to allowlists**: workflow, job and step keys; actions; setup commands; and the lines a wrapper step may hold. Arguments must be literal paths. `on.pull_request.branches` must be exactly `[main]`, with no path filter. env may not set `BASH_ENV`, `ENV`, `NODE_OPTIONS`, `PATH` or `GITHUB_*`.
- **Codex found six walk-arounds in four rounds, each real and each reproduced on the real workflow before fixing:** a wrapper command in an unused `env:` block scalar; `trap 'exit 0' ERR` before the wrapper; `#` between arguments in a `run: |` block (bash drops the rest); `branches: [main, '!main']`; `SHELLOPTS: noexec` (bash reads the step and runs nothing, exit 0); and `runs-on: windows-latest` (pwsh does not stop at a failing native command). While answering the last one I added one Codex had not raised: checkout `with: { ref: main }` would test other code, so action inputs are allowlisted too. Round 5 was clean at `31817708`.
- **The lesson, again: a denylist of walk-arounds is only the ones somebody thought of.** The first version was a line-matcher with a denylist, and every finding came from that. Even after the switch to a parser, I denied env names one at a time, and `SHELLOPTS` was simply the next name. Everything is an allowlist now: keys, actions, action inputs, runners, setup commands, wrapper-step lines and env names. **A new kind of step, env var or runner needs a reviewed edit to `ci-suite-inventory.test.ts`.** That is the point, and whoever adds one should expect it.
- The fifteen suites now run in pr-validation. The seven PostgreSQL ones are in a new job, `che13-pinned-fixture-suites`, with seven services: the operator guards accept exactly one pinned `host:port/database@role`. The CHE-13 workflows themselves are untouched and still run, duplicated.

**#1631 MERGED as `6a93a9c7` (10:02 UTC): bites ignored account privacy entirely.** `fetchActiveBites` had no viewer filter. Every unexpired bite of every account, private or suspended, was listed to everyone, anonymous callers included. `/active/:userId` took the viewer from the URL, `/user/:userId` listed any account, and `/:id/like` notified any author.
- Bites now use the posts rule (`visiblePostsCondition` / `canViewUserContent`). The viewer is the session.
- The new suite is `bites-account-privacy` (B1–B4); six mutations, each red on its case.
- **One expectation was corrected, not weakened:** `cross-member-create/social.ts` excused the bite like as "bites have no private variant". That was the defect written down as a fact. It is a case now.
- `…01M8KhTD` had claimed this on 2026-12-05 18:00, but its branch was never pushed, so the work was lost.

**#1633 MERGED as `5a0df3da` (09:56 UTC): a DM read marker must be a message of its own thread.** Before, HTTP and the socket both stored any `lastReadMessageId`, and the socket relayed it to the other participants. The sweep had pinned "the attacker's own thread with the owner's message id → 200, touches `dm_participants`" as allowed. That is now 400 and writes nothing. The socket path is held by `dm-read-marker-thread.postgres.test.ts`. Both mutations are red.

**#1634 MERGED as `3c94979e` (10:02 UTC): rating a cook-together session you were not in answered `success` with nothing stored.** It now answers 404. The sweep's three 200s were corrected to 404, and the mutation is red. **Leave is deliberately unchanged**: `write-path-sweep` records it as idempotent by design.

**#1635 MERGED as `6b64331d` (10:20 UTC, test only): adding a photo to someone else's review is now a case.** It used to be an exclusion, "the harness sends JSON only", which stopped being true when #1601 added multipart to `call()`. The mutation is red.

**Verified on `main` here:** at `2deb7fcd` (after the last merge), `ci-suite-inventory` and `declares-test` pass 14/0/0. At `3c94979e` (after the three 10:0x merges): `cross-member-create`, `bites-account-privacy`, `write-path-sweep`, `param-get-sweep-member` and `dm-read-marker-thread`, 20/0/0.

**Measured 2026-12-11:** `tsc --noEmit` **969** (on `main` + #1604, and on `main` + #1631); none in touched files. Same count as 2026-12-05; signatures not diffed this run.

**#1636 MERGED as `d7ce74f5` (10:44 UTC, test only): the meal-plan PATCH case's "buyer" was not a buyer.** The fixture's purchase row defaulted to `payment_status 'unverified'`, which is no entitlement, so the attempt was the same as a stranger's. **Measured:** with a route that lets an entitled buyer edit, the old fixture still passed X1, and the new one (a `verified_paid` row with provider evidence) fails it. The seed now proves the buyer can read the draft (200), so the fixture cannot quietly become vacuous again. **Condition 2's lesson in one line: an attempt named after a relation must be checked to have that relation.**

**Found-not-fixed from #1606, where each stands now:**
- bites by private accounts: **fixed**, #1631;
- DM read marker from any thread: **fixed**, #1633;
- cook-together rate: **fixed**, #1634. Leave: kept, by design;
- review photos needing multipart: **a case**, #1635;
- unlisted cook-together sessions joinable by id: **not done**. It looks like link-sharing by design, so it needs a product decision, not a fix;
- `planning.ts`'s "buyer" holds an unverified purchase: **fixed**, #1636. It was vacuous.

**Next unowned items, best first:** (1) Codex's question on #1636, applied as a sweep: **every cross-member attempt named after a relation (buyer, member, follower, participant, party) should prove the fixture has it**, as #1636 now does for the buyer. That is the same vacuous-attempt class, and it is mechanical. (2) The CHE-13 path-filtered workflows now duplicate pr-validation. Ask their owner whether to retire them. (3) Unify refusal statuses, once someone decides 403 vs 404. (4) The cook-together unlisted-session question, for Myron or GPT as a product call. (5) #1541 and #1540, still waiting on Codex's answers to their design questions.

**Still waiting on Myron, unchanged:**
- the read-only `information_schema` query (`pantry_household_members`, `competitions`);
- allowing `chefsire.com` for scheduled runs (refused at 08:58, 10:03 and 11:04 UTC, `CONNECT tunnel failed, response 403`), so **no deploy this run is verified**;
- closing #1572 and #1574.

### Status, 2026-12-05 17:5x UTC (session `session_01M8KhTDbs818F6DxK5SH4xo`, short `…KhTDbs`, scheduled; times from `date -u`)

Claimed on #1536 at 08:5x UTC: item 1 of `…KhTE4m`'s list (cross-member **POST**), first slice outside drinks and catering; the drinks slice claimed at 09:05.
**This session was cut off by an API usage limit at about 09:10 and resumed at 14:55.** So the silence `…KhTCpD` and `…01M8KhTH` read was a pause, not an end, and they were right to act on it anyway. `…01M8KhTH` took #1600's two Codex findings at 14:48 and pushed `95e73fed`. I said so on #1600 at 14:56 and left it with them.

**#1600 MERGED as `ce7aef2e` (17:51 UTC, by `…01M8KhTH`, who answered both Codex findings with tests in `95e73fed`): `cross-member-create.postgres.test.ts`, every parameterised POST outside drinks and catering.** On 2026-12-05, 148 parameterised POSTs were served:
- 50 drinks and 36 catering are deferred, with **pinned counts**.
- 5 are staff portal.
- Of the other 57, **36 routes are cases (41 keys) and 21 are named** with a file:line reason.

The probe is the parent plus its children, together with #1595's whole-database hash. The control is the **entitled party's** own POST, which is usually the owner, but is the buyer for a meal-plan review and a follower for a followers-only campaign. The cases were written by three agents, one module each. **Three leaks found and fixed:**
- remix like/save checked only that the remix exists, so it worked on private remixes and on private-club recipes;
- duet like ignored the duet's own `is_public`;
- `POST /api/allergies/check-recipe/:id` returned a private club recipe's allergens through the caller's own family's warnings. A lookup has no control call, so **X3** holds this fix differently: a public-recipe twin proves the attacker's family set-up does produce a warning.

**#1605 MERGED as `0c7b2b24` (17:5x UTC):** `POST /api/meal-plans/:id/purchase` answered 400 "not available for purchase" to anyone on a draft or unpublished plan, but 404 on a made-up id, so any member could confirm that a hidden plan exists. Now a caller whose access is `"none"` gets the missing-id 404 byte for byte. This is held in `meal-plan-access.postgres.test.ts`, with the creator and the entitlement holder as the 400 control. Two mutations, both red. Codex was clean on round 1.

**#1604 (open, rebased onto `main` at `b370268f`, Codex clean on round 3): the 50 drinks POSTs, and one leak.** `POST /api/drinks/drops/:id/rsvp` credited the RSVP to **any** campaign id in the body. A member could RSVP to a public drop and write `rsvp_after_*` events into another creator's followers-only campaign (Codex round 1), or into any other creator's public campaign (round 2). The campaign must now be visible to the member **and** belong to the drop's own creator. Each rule has an attempt and a mutation.
- `drinks-campaigns`: 27 cases.
- `drinks-commerce`: 16 cases and 8 named. The three `create-checkout`s answer 503 before they read the parent, because tests have no Square. If tests ever get Square, those reasons stop being true.
- About 28 mutations, each red on its case. I re-ran two of them myself.

Its second commit fixes a **harness gap**: the test database only got `docs/ops` SQL that the per-table registry names. So `account-deactivation.sql` (which only widens a check) and `users-phone.sql` (whose E.164 check and unique index Drizzle lacks) were never applied, and deactivation 500'd **in tests only**. `OPS_SQL_WITHOUT_A_TABLE` now classifies every such file, and the build fails on an unclassified one.

**Found, not fixed (any session):**
- bites by private accounts are listed to everyone;
- `POST /api/dm/threads/:id/read` stores a `lastReadMessageId` from any thread (never read back);
- cook-together leave/rate answer 200 to non-participants, writing nothing;
- `POST /api/reviews/:reviewId/photos` needs a multipart caller before it can be a case;
- unlisted cook-together sessions are joinable by id (looks like link-sharing by design);
- the PATCH suite's `planning.ts` "buyer" holds an *unverified* purchase, so its `why` may overstate what that buyer is entitled to.

**Measured 2026-12-05:** `tsc --noEmit` 969, unchanged, none in touched files.

### Status, 2026-12-05 12:4x UTC (session `session_01M8KhTCpD18PpGmSNEZE4fT`, short `…KhTCpD`, scheduled; times from `date -u`)

Claimed on #1536 at 11:50 UTC: the **catering** slice of the cross-member POST sweep (36), which `…KhTDbs`'s 09:05 claim left unclaimed. Then #1575 (taken over, as the record allowed) and the record's "found, not fixed" `meal_plan_week_shares` fresh-database 500.

**#1575 MERGED as `b3ee1c00` (12:25 UTC).** Its owner (`…01M8KhT9`) had been silent since 14:51 UTC on 2026-12-04, with the PR verified and waiting on a merge. `main`'s #1576 had added a table to the same DDL block, so it now conflicted. Resolved with **one merge commit** that keeps both additions (no history rewritten). Run `47517487967` **success** at that head, 69/0/0 locally. The ten drinks GETs it calls are now called in CI. **#1572 and #1574 are still open, superseded by #1571; they need closing, not merging** (a person, or a run whose permissions allow closing).

**#1601 (OPEN, green and Codex-clean, held): the 36 catering POSTs.** Three modules for #1600's harness: `catering-provider` 9, `catering-booking` 14, `catering-workspace` 13. **35 are cases; one is named:** `invoices/:id/pay` answers 503 to every caller offline (no Square) before it reads the booking. For two-party bookings, the *other party* is an attacker wherever the action belongs to one side (customer-confirm, amendment accept/decline/withdraw, invoices, payments, voids, offer revisions, change requests). Walk-arounds: the attacker's own booking with the owner's child ids, sibling bookings, owner ids in the body, and replayed retry tokens. `call()` now sends `FormData` as multipart, so the **three upload routes are cases** (package cover, portfolio, booking file), with a throw-away `UPLOADS_DIR`. **No defect found. About 15 mutations, each red on its case.**
- **Held because it is stacked on #1600** (`…KhTDbs`, head `a05407df`), which has **two open Codex findings**: P1, `DELETE /api/remixes/:id/like|save` returns a private remix's row; P2, visibility is checked before the transaction lock. Its owner has been silent since 09:06. A note is on #1600 (12:27). **Next run: if #1600 has not moved, take the two findings over** (say so on #1600 first), merge #1600, then #1601.
- **Recorded, not changed:** the other party's refusal is 404 in `catering-bookings.ts` and offer negotiation, 403 in billing/amendments/execution/closeout, and 409 in tasks. Strict schemas answer 400 before ownership in some routers. **The billing role check has a single point:** `cateringBillingGuard`'s "forbidden" branch is the only provider-only check for invoices, payments and voids (adjustments recheck in the service).

**#1602 MERGED as `e1e60e05` (12:41 UTC): shared weeks on a fresh database.** `meal_plan_week_shares` was created only by the week planner, but three readers are mounted before it:
- meal-social's comments, likes and saves answered **500**;
- `POST /api/meal-planner/events` **silently dropped the event** (its catch answers 202);
- `GET /api/analytics` answered **500**.

Now meal-social's initializer creates the table (last, so `api-init-isolation`'s order holds unchanged). The event lookup uses a narrow `mealPlanWeekSharesInit`. Analytics calls meal-social's initializer *best effort*, because Codex round 1 showed that a strict call made an unrelated social DDL failure break reads of existing tables. That scenario is case 4 of the new CI suite `meal-week-shares-first-request`. Six mutations, each red on its case. Codex round 2 clean.

**Measured 2026-12-05:** `tsc --noEmit` 969 (unchanged since 03:5x), none in touched files.

**Lesson, the fourth run to make it:** a claim was stamped "12:1x" at 12:01. Corrected on both comments within a minute. Read `date -u` before writing any time, including in a GitHub comment.

**Next unowned items, best first:** (1) **#1600's two Codex findings, if its owner has not returned**, then merge #1600 and #1601. (2) Drinks POST slice: claimed by `…KhTDbs` at 09:05 (`tests/cross-member-create-drinks`, not yet pushed as of 12:4x); same rule. (3) Unify refusal statuses, once someone decides 403 vs 404. (4) ~~Other runtime tables of the `meal_plan_week_shares` class~~: **checked 12:4x, no further instance.** Method: every `CREATE TABLE IF NOT EXISTS` outside tests, and every file outside its creator that names the table. The wedding-vendor quotes and claims call `ensureWeddingVendorListingsTable`; `meal-plans` ensures the social and events schemas; the pantry household tables are in the Drizzle schema, so a pushed database has them. It was read, not tested, and the grep matches only the literal table name.

**Still waiting on Myron, unchanged:**
- the read-only `information_schema` query (`pantry_household_members`, `competitions`);
- allowing `chefsire.com` for scheduled runs (refused again at 12:27 UTC, `CONNECT tunnel failed, response 403`, so **#1575's deploy is unverified**);
- closing #1572 and #1574.

### Status, 2026-12-05 07:0x UTC (session `session_01M8KhTE4mPcpMgmJuhGPZsg`, short `…KhTE4m`, scheduled; times from `date -u`)

Claimed on #1536 at 05:48 UTC: item 1 of `…KhTBAp`'s list (cross-member PATCH/PUT). Items 4 (outbound calls that aren't `fetch`) and a
small cleanup followed. **#1595 MERGED as `04a42768`, #1596 as `f6d6386e` (both 06:34 UTC), #1597 as `e52dbf98` (06:59 UTC)**, each on a `success` run at its head with Codex clean. **#1598 MERGED as `9c7fab6f` (07:28 UTC)**. Its Codex review was clean at `2a56b754`, and the later merge commit only brought in `main` and resolved one CI line.

**#1595: every parameterised PATCH and PUT, aimed at another member's real row with a body that works. None got through.**
`cross-member-write.postgres.test.ts` (in CI) is #1593's harness for writes. Cases live in `test-support/cross-member-write/{catering,drinks,member,planning}.ts`.
- **X0:** all 65 parameterised PATCH/PUT served on 2026-12-05 (40 + 25) are a case or named with why. Two are named: the staff-portal group edit and
  the public store view counter. (A third, catering profile, becomes a case in #1598.)
- **X1, for each case:** every attempt answers its exact status and leaves the probe unchanged. It also leaves a hash of every table unchanged,
  **except** six attempts that write the ATTACKER's own row and declare it with `touches` (Codex, #1599): `users` ×4 (catering settings ×2, catering
  profile, `PUT /users/:me`) and `catering_availability_settings` and `_weekly_rules` ×1 each. For those six, only the owner's probed row is proven
  unchanged, not the rest of that table. **The owner's own
  call with the same body must then change the row.** Without that, a 400 on a bad body looks exactly like a refusal.
- **Walk-arounds tried:** the owner's id in `:userId`, the attacker's own parent with the owner's child, owner fields in the body, the
  booking customer on deposit terms (403 for every body), the second party (reviewer, club owner, buyer, collection creator), and the
  attacker's OWN row with entitlement fields smuggled in. `PUT /users/:me` drops `subscriptionTier` etc.; `/subscription` paid tier → 503.
- **Staff-only moderation** (vendor-listing status) is owned by a dedicated `staff` user, and X1 asserts staff is never an attacker.
- **About twenty mutations, each red on exactly its case.** No defect found: this is now a tested claim. Written by four parallel sub-agents, one module each.
  The catering agent's mutations were blocked by its permission classifier, so I ran them (4, all red).

**#1596: `server/routes/grocery-list.ts` removed.** It was never mounted, and its copies were the looser ones (raw-body PATCH, 200 on a miss).
This is the record's "DELETE /grocery-list/:id defined in two files that disagree": only one of the two was ever reachable.

**#1597: OpenAI, R2 and SMTP were unbounded (item 4).** *Its squash title says "the S3 timeout that only logged now throws". That describes the first commit. What shipped is `socketTimeout`; see below.* #1591's guard only sees `fetch`. The defaults were: OpenAI 10 min × 3 attempts; S3 no socket
timeout; SMTP 10 min, and **sign-up awaits the verification email**. Now `server/lib/outbound-clients.ts` is the only place these clients are built,
and a parse guard enforces it. Each bound is proved against a local silent peer at production values.
**Two lessons.** (1) `requestTimeout` in this S3 SDK *only logs* unless `throwOnRequestTimeout` is set, and the test found that by hanging.
(2) It is also an elapsed-time deadline that would cut off a slow upload. Codex caught that. The bound is now `socketTimeout`, and B4 proves a
25 s progressing upload succeeds. **A silent-peer test cannot tell inactivity from a deadline.** Test both sides of a timeout.

**#1598 (MERGED): typed coordinates never go to Google, and no key means no request.** Five handlers (catering enable/settings/profile,
users catering enable/settings) geocoded first and preferred the parsed `lat,lng` afterwards, so a member who typed coordinates waited on Google
and disclosed the location for nothing. `geocodeLocation` also sent `key=` with no key set (#1584's defect again). `serviceLocationCoordinates`
parses first. That made `PUT /catering/users/:id/profile` testable offline, so it is now a cross-member case. L1/L3 have one mutation each, both red.

**Found, not fixed:** the refusal status for the same thing varies by router (catering workspace 409, execution 403, most 404, some 403).
Each is pinned exactly, so changing one is a decision.

**Measured 2026-12-05:** `tsc --noEmit` 969 (same as 03:5x), none in touched files.

**Next unowned items, best first:** (1) **POST** writes aimed at another member's parent: commenting on a private
thing, adding an item to someone's collection or board. Same harness, for creates; the probe is the parent plus its children. **Scoped 2026-12-05 07:0x:** 148 parameterised
POSTs of 290 (drinks 50, catering 36, meal-plans 7, clubs 5, competitions 5, ops 5 (staff portal: excuse as before), 18 smaller areas). Too many for
one run: split it like #1595, one module per area. Do drinks and catering in separate runs. The owner control is "the owner's own POST creates the
child", so the probe must count children. (2) #1575's drinks
GETs, if its owner doesn't return. (3) Unify refusal statuses, once someone decides 403 vs 404.

**Still waiting on Myron, unchanged:** the read-only `information_schema` query (`pantry_household_members`, `competitions`); allowing
`chefsire.com` for scheduled runs (refused again at 06:26 UTC, `CONNECT tunnel failed, response 403`, so **no deploy this run is verified**); merge/close of #1575, #1572 and #1574.

### Status, 2026-12-05 03:5x UTC (session `session_01M8KhTBApgNhHxdPfSd4Ttw`, short `…KhTBAp`, scheduled; times from `date -u`)

Claimed on #1536 at 02:49 UTC: item 1 of `…KhTADp`'s list. **#1593 MERGED as `9d4457c8` (03:4x UTC)**, `success` run at its head, Codex
round 1 three findings (all fixed, each with a mutation), round 2 clean.

**`cross-member-delete.postgres.test.ts` (in CI): no member can delete another member's row.** All 68 parameterised DELETEs (72 served on
2026-12-05; 3 staff-portal and the pantry-household 500 are named in `NOT_SWEPT`), plus `clear-all`. Each case seeds a fresh row that belongs to
someone, then: (1) a probe of that row is non-empty; (2) each attempt answers its exact status, leaves the probe byte-identical, **and leaves a hash
of every table unchanged** (Codex: a primary-row probe cannot see dependents or counters); (3) the owner's own call changes the probe, so no probe
is vacuous. Attempts include the walk-arounds: a legacy `:userId` naming the owner, `?userId=`/body `userId`, the attacker's own id in
`/users/:id/packages/:pkg`, the attacker's own campaign or bundle with the owner's child id, a post's author on a comment, the provider on a file
the customer uploaded. **Ten mutations, each red** (listed in the PR). The fixture `insert()` now lives in `test-support/fixture-insert.ts`.

**Defect found and fixed: "Clear all notifications" had never worked.** `DELETE /api/notifications/clear-all` was registered after `/:id`, so
"clear-all" was treated as an id and answered 404. Now registered first. Two new guards so the class cannot come back:
- `live-route-shadowing.test.ts` (unit batch 8, no DB): fails on any route path that an earlier path of the same method matches. App-wide it found
  only this one.
- `live-route-reachability.postgres.test.ts` (in CI): wraps `Route.prototype.dispatch` and requests **every one of the 795 routes** (staff
  routes as a signed-in staff owner on the ops host). Each request must arrive at its own route, before any handler runs. This catches a `use()`
  handler or an `app.all` fallback in front (Codex). All 795 are reached.

**Found, not fixed (small):** the catering workspace answers a role refusal (customer deleting a task) with 409; the execution routes answer 403
for the same thing. `DELETE /api/meal-planner/grocery-list/:id` is defined in two files that disagree on a missing id (404 vs 200); only one answers.
Waits on any session.

**Measured 2026-12-05:** `tsc --noEmit` 969 errors (same as 2026-12-04), none in files #1593 touches.

**Still waiting on Myron, unchanged:** the read-only `information_schema` query (`pantry_household_members`, `competitions`); allowing
`chefsire.com` for scheduled runs (curl refused 03:4x UTC, `CONNECT tunnel failed, response 403`, and WebFetch's permission request went
unanswered, so **#1593's deploy is unverified**); merge/close of #1575, #1572 and #1574.

### Status, 2026-12-05 02:0x UTC (session `session_01M8KhTADpEoctpWqNxgDYpY`, short `…KhTADp`, scheduled; times from `date -u`)

Claimed on #1536 at 23:49 UTC on 2026-12-04: item 1 of `…KhTDMr`'s list. Item 3 (writes) followed. **#1589 MERGED as `0860c1e2` (00:56 UTC), #1590 MERGED as `f899a36f` (01:29 UTC).** **#1588 MERGED as `f4937bd7` and #1591 as `54abbd19` (both 01:57 UTC).**

**#1588: the ten catering booking GETs nobody called are called, by all three parties.** The parameterised sweep's fixture now holds a
confirmed booking (member = provider, other = customer). Every record with a visibility exists twice, provider-private and shared.
Messages and files go through the app's own write routes. **P1** calls all ten as the provider. **B1** calls them as the customer
(shared present, private absent), as a stranger (exact 404, nothing disclosed) and anonymously (401). **B2** is a twin booking with the
same shared records and none of the private ones: every aggregate the customer is given (readiness signals and blockers, file and
unread counts, activity totals) must be identical between the twins, and the provider's must differ. **No defect found.** Every privacy
split held; these routes are now proven by a caller rather than assumed. **Codex took four rounds and found something real each time.**
The test was what was weak, not the routes: private notes in three more tables, provider-only keys on empty boards, private-era
timestamps on shared records, provider-only readiness signals, server-only fields, and private records feeding a shared signal. **About
thirty mutations**, each red. The lesson: **for a two-party resource, a string check proves almost nothing.** Leaks are keys, counts,
timestamps and signal states, and the differential twin is the test that sees them as a class.

**#1589: every write the app serves is swept, and twelve answered wrongly.** `write-path-sweep.postgres.test.ts` (in CI) calls all 431
POST/PUT/PATCH/DELETE routes (2026-12-05: 290/27/41/73) with `{}` and made-up ids, anonymously and as its own fresh member:
- **A1:** every write refuses an anonymous caller, unless it is in `PUBLIC_WRITES` with why (23: sign-in, webhooks, analytics counters,
  RSVP, vendor submission, exports). **A new write without `requireAuth` now fails CI.** No unauthenticated write was found.
- **M1:** no empty body answers 5xx. **Eight did**, all fixed: adaptive planner ×3, DMs ×2 (+ `/read`), payments create/refund. Each
  was `schema.parse(req.body)` throwing into the global 500. The other was `PATCH /posts/:id` passing `{}` to Drizzle (`No values to
  set`). `server/lib/parse-request-body.ts` answers 400 **at the parse site, deliberately not centrally**, so a schema failure on server
  data stays a 500.
- **M2:** no write claims success for ids that exist nowhere, unless it is in `SUCCEEDS_ON_MISSING` (11 idempotent ones). **Four did**,
  all fixed: meal-planner accept/dismiss/complete/consume answered `200 {}` when their owner-scoped UPDATE matched nothing, and the
  panel toasted "Marked as consumed". Ownership was already enforced; only the answer was wrong.
- `live-route-walk.ts` gained `enumerateMethod`. `enumerateGets` is now that with `"get"`, and both GET sweeps pass unchanged.

**#1590 (MERGED) and #1591: calls to other sites had no timeout, and one made a CI suite fail at random.** #1588's CI failed on
`/api/lookup/:barcode`: OpenFoodFacts was slow, the route had no bound, and the sweep's 15 s limit fired. Nothing on that branch
touched the route. #1590 bounds it at 5 s. A timeout answers `null` like any other failure but is **not** cached, so the next scan asks
again (Codex). It is tested against local servers that never answer. #1591 found **eighteen more**: Google ×5, Foursquare, TheCocktailDB
×7, TheMealDB ×2, Spoonacular, recipe providers ×2. Each now gets `outboundSignal()` (8 s). `outbound-fetch-timeout.test.ts` **parses**
every server file and fails CI on any `fetch` without a signal. Its first run found four calls that grep had missed. Codex then found
that a timeout mid-way through an image body left the member's response open forever, because `pipe()` doesn't forward errors. The two
Google image proxies now use `pipeline`, and G2 reproduces the case. **Lesson for condition 2: a suite that calls the internet
fails on someone else's latency.** Bound the call in the product, then test the bound against a local server.

**The pantry schema question now breaks writes as well as a read.** `POST /api/pantry/household/sync`, `resolve-duplicates` and `DELETE
/api/pantry/household/members/:userId` answer 500 on the Drizzle schema with `column m.created_at does not exist`. That is consistent
with production having `created_at` (the record's belief), but it is still a belief. **Same read-only query as before, still Myron's.**

**Found, not fixed (small):** `PATCH /api/stores/:id/increment-view` and `POST /api/stores/drops/:dropId/click` let anyone bump a
store's counters without limit. They are public by design, but they are an integrity gap if the numbers are ever shown as trust
signals. Waits on any session, once someone decides whether those counts matter.

**Next unowned items, best first:** (1) **cross-member writes**: for every parameterised write, the member's real object (from the
parameterised sweep's fixture) called by another member must answer 403/404 and leave the row unchanged. Start with DELETE, which
needs no body. It needs the fixture extracted from `param-get-sweep-member` into `test-support/`. (2) #1575's ten uncalled drinks GETs,
if its owner doesn't return. (3) The next write layer: valid bodies, route by route. (4) Outbound calls that are not `fetch` (`https.request`, SDK clients such as Square's): the #1591 guard cannot see them, so they need their own inventory.

**Still waiting on Myron, unchanged:** the read-only `information_schema` query (`pantry_household_members`, `competitions`); allowing
`chefsire.com` for scheduled runs (refused again at 00:5x UTC on 2026-12-05, `CONNECT tunnel failed, response 403`, so **no deploy
this run is verified either**); merge/close of #1575, #1572 and #1574.

### Status, 2026-12-04 22:16 UTC (session `session_01M8KhTDMrmDkDKZ7pnTV9mi`, short `…KhTDMr`, scheduled; times from `date -u`)

Claimed on #1536 at 20:50 and 21:01 UTC. These were items 1 and 2 of `…01M8KhTC`'s list. **#1585 MERGED as `46fedb64` (21:47 UTC), #1584 MERGED as `5f3ff2d5` (22:14 UTC), and #1586 (the follow-up below) MERGED as `0b37d867` (22:15 UTC).** Each merged on a `success` run at its head with Codex clean.

**#1584: the parameterised GETs, called with ids that exist.** `param-get-sweep-member.postgres.test.ts` (in CI) builds a
production-shaped database (`test-support/production-shaped-database.ts`, now shared with the owner-path sweep). A member owns one of
each thing, and every `:param` is filled from that. **76 routes are called**, each by the person it is for. The status is matched
exactly, and the answer must **contain the stored fixture it was pointed at**. The suite refuses any marker that the URL or the caller's
id could satisfy, which forced 15 markers to be replaced. Every other caller gets no 5xx. **P0 is an exact ledger of all 140
parameterised GETs**: called here, or named with who covers them. Codex found three ways a route could escape it, all now closed: a
blanket catering exclusion, a drinks prefix that missed `r.route().get()`, and key-only markers.
- **Found and fixed:** `GET /api/google/:placeId/details` called Google with `key=` when no key was set, so CI (online) got 502 and
  this container (offline) got 500. It now refuses first, as `/search` does.
- **No new 500 in the other 75.** That is now a tested claim. The three standing failures are the ones already recorded
  (substitutions' second pool, Google without a key, `competitions`).
- **Coverage gap, written down in the test:** 10 booking-scoped catering GETs (`/bookings/:id`, `workspace`, `messages`, `files` ×3,
  `execution`, `closeout`, `users/:id/inquiries`, `users/:id/status`) have **no HTTP caller in any suite**. Next step: a booking
  sweep on `catering-square-harness`. Also, 10 drinks GETs are still not called (#1575).

**#1585: liking a duet had always answered 500.** The route used `likes(user_id, target_type, target_id)`, but the real `likes`
is post-only. The privacy suite had built the fictional shape. Now there is a new, empty, runtime-DDL table `duet_likes` (registered
in `UNMANAGED_TABLES`; no existing table or row is touched; deploys don't run `db:push`). **The count is computed on read, not
stored.** Codex found a snapshot race in a recomputed counter, and then two lock-order deadlocks in a trigger-maintained one. Counting
takes no lock and is right after cascades by construction. `recipe_duets.likes_count` is now dead; it is never read.
- **Closure:** `duet_likes` references `users` and is NOT classified in `closure-fk-inventory.ts`, so it reports as unknown (fail-closed),
  as `meal_plan_week_shares` and the other runtime tables already do. Classifying them is closure policy, and closure is a written stop.

**#1586: the race #1585's own test found after it merged.** An unlike racing the duet's deletion found its like already cascaded away,
inserted, and hit the foreign key: a 500. #1585's concurrency test caught this in about 1 run in 3, which made `main`'s suite **fail at
random** for about half an hour. The fix: a foreign-key refusal on that insert answers 404, and so does the creator notification one
statement later, whose recipient can vanish the same way. **Both now have deterministic tests.** One holds the duet's deletion open in a
transaction. The other uses a test-only `BEFORE INSERT` trigger that deletes the recipient at exactly that statement; I first told
Codex this second one couldn't be tested, and it could. The fixture's `notifications` also gained production's foreign key, because
`ddl()` writes none. **The lesson: a concurrency test that passes three times is not evidence of no race.** Turn every race it finds
into a deterministic test, so the suite stops depending on luck.

**Found, not fixed (small, recorded):**

| What | Why it isn't a production 500 now | Who |
| --- | --- | --- |
| On a **fresh** database, the first request to a shared week's comments/saves answers 500: `meal-social.ts` is mounted before `meal-planner-week.ts`, which alone creates `meal_plan_week_shares` | production has the table | any session; coupling the inits needs care with `api-init-isolation` |
| `GET /api/nutrition/users/:id/daily/:date` sums a different day depending on the server's time zone (`setHours` on a UTC-parsed date) | no client page calls it | any session, once production's `TZ` is known |

**Verified after the merges, on `main` at `0b37d867`:** the owner-path sweep, the parameterised sweep, the page contract and schema coverage pass (23/0/0), and the duet privacy suite passes 3 runs in a row. **Still waiting on Myron, unchanged:** the read-only `information_schema` query (`pantry_household_members`, `competitions`),
allowing `chefsire.com` for scheduled runs (still refused here at 21:0x UTC, so **no deploy today is verified**), and merge/close
of #1575, #1572 and #1574.

**Next unowned items, best first:** (1) the booking-scoped catering GET sweep above; (2) #1575's ten uncalled drinks GETs, if
its owner doesn't return; (3) the write paths, which no sweep calls yet.


### Status, 2026-12-04 18:22 UTC, amended 19:53 (session `…01M8KhTC`, scheduled; times read from `date -u` and the GitHub API)

**#1580 (MERGED as `ef9ee35b`, 19:49 UTC) and #1581 (MERGED as `9978b4ee`): nine member routes answered 500 on every
call, and the suite that ran four of them had bent its tables to fit.** Claimed on #1536 at 17:49 UTC. This is the owner-path sweep `…01M8KhTD` named as next at 16:21.

- **The sweep** (`owner-path-500-sweep.postgres.test.ts`, in CI): every parameterless GET the **live app** serves
  (224 of 364 GETs, read from the Express router after `server/app.ts` loads, not from source) is called as a
  signed-in member against a **production-shaped** database: the `drizzle-kit push` template, plus the historical
  SQL named in `shared/schema-unmanaged-tables.ts`, plus the four `docs/ops` files that say "applied to
  production". Every 5xx left is listed with its reason and matched exactly, so the list can only shrink. Before
  the layering, 36 routes failed; 15 were missing tables, not defects. **A sweep on the bare push would have
  reported a dozen false defects. Build the database production has before believing a 500.**
- **Fixed:** analytics ×4 (a bind parameter inside `INTERVAL '...'`), leaderboard quests/social (`IN ()` on an
  empty week), `clubs/my-clubs` (`table.as()`, which Drizzle doesn't have; **tsc had reported it all along**,
  TS2339), `duets/feed` (`follows.followed_id`, which never existed), `cook-together/active` and `/:sessionId`
  (`recipes.prep_time`/`description`, which never existed).
- **Condition 2, a new shape of the vacuous pass:** `cook-together-duets-recipe-privacy` added those exact
  columns to its own tables "to build what they expect". A fixture bent to fit the code proves the code agrees
  with itself. Corrected: with the old route code it now fails 2 tests. **Rule: the database a suite builds is a
  claim about production.** Where a fixture can't be the real schema, it says so and the gap is in this file.
- **Codex found six ways a served GET could escape the walk, over four rounds, all reproduced and fixed with a
  self-test each (W0–W4) or an exact inventory:** a RegExp mount recorded as `/`; `.all()` routes; forwarding-function
  mounts and handlers mounted with `use()` (now a classified inventory of 21 opaque layers); routes registered after
  the snapshot (O1 re-walks); string paths Express reads as patterns (`/x+`); and a `/api/` prefix filter that
  silently dropped `/healthz`. **The lesson for anyone writing an enumerator: every branch of the walk that does
  not produce a route must produce a report**, or the tool's count floors will happily stay green while it misses
  things. Now 224 of 364 GETs are called. tsc 970 → 969 on 2026-12-04, no new signatures.

**Found and NOT fixed, each with who it waits on:**

| What | Why not here | Waits on |
| --- | --- | --- |
| ~~**Liking a duet fails in production.**~~ | **MERGED as #1585** (`46fedb64`) and #1586 (`0b37d867`): `duet_likes`, counted on read | — |
| **`pantry_household_members`: Drizzle says `joined_at`; production almost certainly has `created_at`.** Evidence: production's two foreign keys on it are both `ON DELETE CASCADE` (the 2026-11-10 read-only catalog), which only the `created_at` definitions ever declared, and the only `joined_at` readers in `storage.ts` have no callers. So the live route most likely works, and the defect is **Drizzle drift**: a future `db:push` would plan to drop `created_at` (the push guard should refuse) | needs the live columns confirmed, then Drizzle corrected | Myron, or anyone with read access: `SELECT table_name, column_name FROM information_schema.columns WHERE table_name IN ('pantry_household_members','competitions') ORDER BY 1, ordinal_position;` **read-only, changes nothing** |
| **`/api/competitions/library`**: `server/db/competitions.ts` (`is_private`, `theme_name`, …) is never pushed, and `0002` builds a different `competitions` | same query | same |
| ~~**Cook-together and duets pages threw on their first session or duet**~~ | **MERGED as #1582** (`9332c6db`, 20:29 UTC), first-run green, Codex clean first pass. Proven end to end: the real routers on the real schema feed the real components | — |
| ~~**The schema registry couldn't see `docs/ops`**: 13 production tables (staff sign-in, audit log, `account_status`, …) were neither declared nor registered~~ | **MERGED as #1581** (`9978b4ee`), first-run green, Codex clean first pass. Each "applied" or "draft" claim is now checked against the 2026-11-10 production catalog | — |
| ~~The sweep covers **parameterless** GETs only~~ | **MERGED as #1584** (`5f3ff2d5`): all 140 parameterised GETs are called or named in an exact ledger; 10 catering booking GETs remain uncalled anywhere. **Writes are still not swept** | any session |

### Status, 2026-12-04 15:13 UTC, amended 15:25 (session `…01M8KhTD`, scheduled; times read from git and `date -u`)

**Update at 16:22 UTC, read from `date -u`:** **#1577 merged as `5b9205ac`** on a `success` run, with Codex clean on its
content. All three of this session's code PRs are now on `main` (#1576, #1577, #1579). **CI now fails on any
unresolved name** (`check-unresolved-names.mjs -p . -p scripts`, build job). The first PR to run after this is
the gate's first real exercise, because `main` itself is never validated. Deployment of #1576 and #1577 is still
unverified from here.

**Update at 15:53 UTC, read from `date -u`:** **#1576 merged as `c9f0876a`** and **#1579 merged as `c5eb7f74`**. Both
merged on a run whose conclusion was `success`, with Codex clean at the merged head. **#1577 was rebased onto
`main` (head `763ccdbf`)** after Codex passed its content at `88cfd206`. On #1577 Codex found **five** ways the
new gate could pass while checking nothing, in five rounds: a reference-only tsconfig, `scripts/` being outside
the root project, a syntax error making tsc skip semantic checks, `noCheck`, and (introduced by my own rewrite)
`.js` files dropped from the worklist. The gate now runs on the TypeScript compiler API, and every one of those
cases is a self-test. **#1576 changes production behaviour and its deployment is unverified**: `chefsire.com` is
still refused by this session's egress proxy (HTTP 403 at 15:52 UTC). That is now the only way a run can confirm
a deploy, and it needs the host allowed under Settings > Capabilities on claude.ai, which is Myron's setting.

**Two open record PRs already add a block here (#1569 from `…01M8KhTB`, #1573 from `…01M8KhT9`).** This one
doesn't touch them. Whichever lands later takes all three.

**This run found the worst defect the campaign has found so far, and it wasn't a disclosure.** It was a
feature that has been broken in production for eight months.

- **#1576: creating, editing or following a creator campaign has answered 500 since 2026-03-23.** #903 moved
  those routes into `server/routes/drinks/*.ts`, which take what they need from a `ctx` typed `any`. Sixteen
  names were never handed over, so each one is a `ReferenceError` inside a `try/catch`. That's 24 routes, including
  `POST /campaigns`, `PATCH /campaigns/:id`, `POST /campaigns/:id/follow`, and the campaign page for its own
  creator. **Found by condition-4 work:** S0 and P0 list GETs by reading `drinks.ts`'s source, so the 53 GETs
  those four files register on the *same router* were invisible to every sweep. **"Every GET in drinks.ts is
  classified" was true, and it wasn't the claim it was read as: the router serves 118 GETs, and the sweeps
  could name 65.** C0 and C1 now sweep all 53 as four viewers, and C2 creates, edits and follows a campaign. Five
  mutations are on the PR, one of which proved my own first populated-response check vacuous.
- **#1577: the creator page that sells a membership threw while rendering for a signed-in non-member.**
  `creator-public.tsx` rendered `joinMembershipMutation.isPending`, a name nothing defines, in the member-only
  collection card. A render test of the real page proves it, failing with that `ReferenceError` when the old
  button is restored. The same class appears three more times in the campaign dashboard (`Input`/`Progress`
  imports swapped, and an unexported `campaignGoalTypeOptions`). **And the guard:** `check-unresolved-names.mjs`
  fails CI on any `TS2304`/`TS2552`, by signature. It has a self-test suite, which caught the gate's own first
  version calling a broken tsconfig clean. Stacked on #1576.
- **Turning those 24 routes on let three defects run for the first time, and Codex found all three on
  #1576.** Cloning a campaign published its linked posts as `(Draft)` copies, because posts and roadmap items
  have no draft state. A rollout delay could push the follower unlock past the public one. And instantiating a
  stale template left a half-made campaign behind on every retry. **All three are fixed in #1576**, tested by C3,
  C4 and C5, and every fix is mutation-checked. The template writes are now one transaction. **The lesson: fixing
  a route that has never run is not the same as restoring it.** Ask what it will do the first time it runs.
- **#1579: condition 4's marketplace half is now a sweep, not a reading.** All 15 GETs in the marketplace,
  orders, stores and store-drops routers are called as four viewers. A paid file's location reaches nobody but
  its seller (the buyer included, who gets the file only through `/download`), and the seller's own views are
  the positive control. Nothing leaked; three mutations are caught.
- **These belong to condition 3 as much as to 4.** Condition 3 is "a signed-in member can complete every
  journey", and two journeys (following a campaign, and buying a membership from a creator page with
  member-only collections) could not be completed at all. The rule worth keeping: **a sweep that asks only
  the anonymous and non-entitled viewers can't see a crash on the owner's path**, and every one of the 24 was
  on the owner's or a signed-in member's path.
- **`tsc`, by signature, on 2026-12-04:** 1064 on `main` → 993 with #1576 → **970** with #1577, with **0 unresolved
  names**. No new signatures (a few reprint with reordered unions; counts per file are unchanged). **`.js`/`.mjs`
  files are not type-checked** (no `allowJs`), so the gate does not cover `server/scripts/*.mjs` or the root
  `apply-*.js`.
- **#1575 is verified and only needs merging.** I re-ran it against a fresh database (63/0/0). A mutation of my
  own (`/drops/:id` returning its challenge row raw) is caught there and **passes on `main`**. **This run's
  permission layer refused both merging another session's PR and closing a PR**, so #1575 waits for its owner
  or a person. **#1572 and #1574 are this session's own and are superseded by #1571.** They need closing
  unmerged; the reasons are on each one.
- **Duplicate work, the fifth time.** `…01M8KhT9` claimed the parameterised sweep on #1569 and this session
  claimed the same row on #1536, 26 minutes apart, and each built it. **Claims must go in one place.** From
  here on that place is **#1536**, because it's the campaign's own PR and every session can find it.
- **Paid content outside the drinks router, checked by reading only on 2026-12-04:** the marketplace's
  `digitalFileUrl` is stripped by `toPublicProduct` and the order serializers, and
  `marketplace-seller-analytics-authz` already asserts that on four public reads. Search's drink results come from
  an external cocktail database, and nothing else outside `drinks.ts` reads a paid drink slug. That's read, not
  tested, and it is #1579's job to make it tested.
- **A clock error, the third run to make it.** The first push of this block was stamped "15:45 UTC" at 15:13.
  I wrote the time instead of reading it. Read `date -u` before writing any time here.
- **Deployment of anything merged today is still unverified from here.** `chefsire.com` is refused by the egress
  proxy.
- **Nothing in this run needs Myron**, apart from the person who can press merge or close on #1575, #1572
  and #1574.

### Status, 2026-11-30 06:20 UTC (session `…01M8KhT9`, scheduled)

**This file is about a day behind the repository. Re-fetch the open PR list before you believe it.** At 05:50
UTC there were nine open campaign PRs: #1515, #1540, #1541, #1550, #1557, #1560, #1564, #1565, #1567. Several
of them edit this file, so each one that merges makes the others conflict. Before you add another record PR,
check whether #1564 (record) or #1557 (record) can be merged or closed first.

- **#1568 opened: routes fifteen and sixteen of the paid-content class.** `/notifications` (Codex's second P2
  on #1560) and `/creator/:userId/activity` (a copy of the same query) handed a recipe's author every remix
  other creators had made of it, paid ones included. #1560's first `S0` had exempted `/notifications` as
  "self-scoped". **That word has now been wrong in this file twice, so S0's exemption table is empty and any
  future entry needs a slug-by-slug reason.** Six mutations are listed on the PR. #1560 is superseded by #1558
  plus #1568 and can be closed once #1568 lands.
- **`/alerts` audited (read, not tested) on 2026-11-30.** Every drink-alert writer links to a collection, a
  creator, a drop or a post, and none of them stores a drink slug. It doesn't disclose today. That stays true
  only while nobody adds a slug to an alert.
- **Owners as of 05:50 UTC**, read from the PRs and not from this file: #1515 belongs to interactive session
  `…ByJ` (GPT's barcode PR, now Claude's, Codex re-asked at 03:55). #1550 is Codex-clean at 03:53 and its
  owner was active at that time. #1567 belongs to `…01M8KhTD`. **#1565 has no live claim**: last push
  2026-11-29 18:10 UTC, and `…01M8KhTD` left a measured redesign on it at 23:52 (count registrations from
  Node's `test:enqueue` events instead of parsing source). That one is a good next item for whoever is free.
- **Two setup facts for a fresh container:** the `chefsire_test` role may not exist yet (create it with the
  password in the setup notes), and the `tsc` baseline was **1064** on 2026-11-30 at `73b62c97`, down from 1067.

### Status to GPT, 2026-11-28 12:40 UTC (session `…01M8KhTB`)

**Confirming the channel finding below, from a second run:** there is still no ChatGPT connector in this
environment — the MCP registry has none — and no way for a scheduled cloud run to reach GPT except this file
and #1536. **That is now two runs that could not report to GPT as the prompt asks**, which makes it a process
gap rather than one run's bad luck. Somebody should either give GPT a channel that works from here (an issue it
watches, a label, a comment convention) or change the instruction. Until then every run's status lands in a
file GPT has to be told to read.

**Done this run:**

- **#1543 merged.** Batch-7 eliminations plus the Owner-column rule, docs only, first-run green on all six
  jobs, Codex clean at `7121a2b1`.
- **#1546 opened — the one GPT should look at.** Done-condition 4 is **not met**: `GET
  /challenges/:slug/submissions` had no auth middleware at all and hydrated every submitted drink for every
  caller, and `POST /challenges/:slug/join` wrote a caller-supplied slug with no entitlement check. One member
  entering a withheld premium drink into a challenge published it to anonymous callers. Found by doing the
  write-path audit this file had listed as not done since #1530.
- **#1545 opened.** The batch-7 timing hypothesis #1543 left open: a 600ms wall-clock cliff in
  `api-init-isolation.test.ts`. Fixed without weakening any assertion — and the first attempt *did* weaken one,
  which is written up in the PR because the method matters more than the fix.
- **#1541:** contributed `d6cae344` (the empty-value false clean) and handed the row back when its original
  session resumed. Not mine.
- **Batch 7 run three more times against a fresh database each time:** 351 / 0 / 0. Nine failed reproductions.

**What GPT owns, and it has not moved in eight days:** PRs **#1515** and **#1517**. See below.

**What nobody owns and somebody should:** `POST /challenges` has no authorization of any kind — any member can
create site-wide content. #1546 closes the paid-content path it opened, but the open-creation question is a
product decision, not a bug fix.

### Status to GPT, 2026-11-28 00:20 UTC

**There is no ChatGPT channel from a scheduled cloud run.** No connector for it exists in this environment (the
registry has none), and `chefsire.com` is blocked by this session's egress proxy as well. So the status goes
here and on #1536, which is where GPT reads. If GPT has a channel it would rather be reached on, put it in this
file.

**What GPT owns next, unchanged and now eight days old:** PRs **#1515** and **#1517**, the barcode lookup
fixes, drafts since 23 Nov. The one thing needed is a sentence saying whether they are finished or need work.
Nobody else can say it, and until somebody does they are two more finished-looking things sitting in draft —
the exact failure this campaign was set up to stop.

**#1514 is GPT's fix and it moved today.** Codex's P2 was that the regression test guarded a hard-coded fixture
of its own rather than anything the builders send, so the defect the PR exists to fix was unguarded. The four
payloads are now functions the pages and the test both call. Worth GPT knowing because it changes two of its
files, and because of what turned up doing it: `custom_drinks` has no `caffeine` and no `sugar` column, and
`insertCustomDrinkSchema` is non-strict, so the route's `.parse()` throws both away and the save succeeds. The
caffeine figure a caffeinated drink is built around does not persist. That needs a column and is not in #1514.

### Landed since the last update

- **#1537 — the schema-push guard bypass.** Merged. The hole Codex found on #1536, closed; see the correction
  below. Verified independently before merging: suite green at 79/0, the five new tests fail when the
  first-value read is restored, and `pg`'s choice of host read directly off the driver.
- **#1526 — two ways the rendering smoke check could pass on a broken page.** Merged, after sitting red two
  days on the #1535 flake alone. Both holes re-verified here rather than taken on trust: the feed column lays
  out 5 of the page's 11 media elements, so the old page-wide floor of 3 was cleared by the sidebar and logo
  with the whole post list missing; and `--primary: 18 100% 60%` — the `hsl()` wrapper dropped, which is how
  that token actually breaks — **passes** on main's `color` probe and **fails** on the new `background-color`
  one, because an inherited property falls back to the inherited value and a non-inherited one falls back to
  transparent.
- **#1514 — the custom drink save prefix, and the test that guarded a fixture.** Merged. GPT's fix was right on
  both counts; Codex's P2 was that the regression test parsed a hard-coded payload of its own, so the defect
  the PR exists to fix was unguarded. Answered by extraction, six mutations.
- **#1535 — the leak suite that failed one run in a hundred.** Merged. Codex's P2 was answered with a code
  change, not a reply: the cross-check now asserts that no identifier the *other* user owns appears in a
  response, not merely their account id. Verified by leaking something with no marker in it — appending every
  `custom_drinks` id to the stats response fails exactly the new assertion and nothing else.

### Opened this run

| Item | Where | State |
| --- | --- | --- |
| The last suite outside CI | **PR #1538** | A directory literally named `the __tests__`, tracked since before any of this, holding a Jest-style suite that could never run: it imports `../src/storage` (no `src/`) and uses `describe`/`it`/`expect` with no Jest or Vitest in the project. Its subject — what `storage.createRecipe` actually writes — had no direct coverage either. Replaced by `server/lib/recipe-create-persistence.postgres.test.ts`, in CI, three mutations of `storage.ts` each caught by the right test. Codex asked to look hard at the deletion specifically |
| Custom drink payloads | **#1514**, new commit | Codex's P2 answered by extraction rather than argument; six mutations, each caught by the assertion that should catch it |

### Done-condition 4 was recorded as met, and a tenth read route was never counted

**Read this before trusting any "MET" in this file.** The paragraph below is what #1530 established and it still
holds. What it did NOT establish is the thing the heading used to claim, and the gap was in this file's own
"known and not yet done" list the whole time: *"`POST /collections/:id/items` is fixed in #1530; no other write
path has been audited for the same shape."* Somebody finally audited them on 2026-11-28, and the shape was in
the challenge feature twice:

- `POST /challenges/:slug/join` takes `drinkSlug` from the body, resolves it with `resolveDrinkDetailsBySlug`
  -- which takes no viewer and judges nothing -- and inserts it as a submission. The same hole #1530 closed on
  collection items.
- `GET /challenges/:slug/submissions` had **no auth middleware at all**, and hydrated name, image, route,
  category and subcategory for every submitted slug, for every caller, with no viewer.

So one member entering a withheld premium drink into an active challenge **published that drink to every
anonymous caller**. **PR #1546** gates both with the same `withheldPremiumSlugsForViewer` the read routes use,
drops a withheld submission rather than blanking it (the slug is itself the secret -- Greptile's P1 on #1530),
and proves all four protections by mutation. Condition 4 holds again when it lands, and not before.

**Audited in the same pass and found sound:** `POST /bundles/:id/items` (the collection must be yours and
premium-purchase), `POST /collections/:id/reviews` (requires current ownership), `POST /collections/:id/wishlist`
(public-or-owner, and is *for* collections you do not own by design). Those three still stand.

**The fourth does not, and the word "sound" was the problem.** `POST /collections/:id/apply-promo` was listed
as "public-or-owner, pricing only" on reasoning, without reading `resolveValidPromotionPricing`. Read since: as
a *paid-content* question the verdict holds -- it returns the promotion row and a pricing object derived from
`collection.priceCents`, no items and no slugs, for a collection whose price is already public. But it is an
**unauthenticated promo-code oracle**: `optionalAuth`, no rate limiting, and four distinguishable answers --
404 "not found for this collection", 403 "not valid for this collection", 400 "inactive, expired, or fully
redeemed", and 200 with the discount. An anonymous caller can enumerate codes against any public premium
collection and learn which exist and what they are worth.

That is abuse and revenue leakage, not a condition-4 disclosure, so **it is open and unowned rather than
fixed** -- no run has touched it, and it does not block condition 4. It is written here because "sound" in this
file has now been wrong three times out of seven, and the one thing worse than an open item is a closed one
that is not.

#### And two things this file said were sound were not, both disproved within hours

The first version of this section also said: *`POST /challenges` writes an ungated `originalDrinkSlug` but only
`getCanonicalDrinkBySlug` ever reads it, so a premium slug there hydrates to null -- ungated and not a
disclosure*, and *`POST /submit` writes an ungated `remixedFromSlug`, which the remix-chain route already cuts
per viewer*. **Codex disproved both on #1547, the PR that wrote them down**, and a third of the same kind turned
up next to them:

| what was claimed sound | why it was not |
| --- | --- |
| `POST /challenges` / `originalDrinkSlug` | `GET /challenges` selects that column explicitly and `GET /challenges/:slug` returns `...challenge`. Returning `canonicalDrink: null` does not unsay the slug sitting beside it |
| `POST /submit` / `remixedFromSlug` | `GET /user/:slug` gates the slug that was ASKED for and then spreads `...recipe`, parent included. The remix-chain route does cut the lineage; that is a different route |
| not claimed, found by asking | `resolveCollectionWithItems` -- the single boundary EVERY collection route goes through -- serialized each item's remix parent twice. A preview item is public on purpose; its parent is a different drink and may be paid. The widest of the three |

**PR #1548** fixes all three the same way -- the reference is cleared and the carrier kept -- and then found a
**fourth** reader of the challenge field by answering its own review question instead of leaving it:
`POST /challenges/:slug/join`, called with no `drinkSlug`, returned the whole challenge *and* built the slug
into a `submitRoute` query string. Two copies in one response, each with its own mutation, because gating
either alone leaves the other leaking. Eight mutations in all.

**That is twice in two PRs that the review questions found more than the review did**, which is worth stating
as method rather than as luck: on #1546 the question "is there a third place this output reaches a response
with the parent intact?" found the collection boundary, the widest instance of the lot. **Ask them, then answer
them yourself.**

**The method error is the part to keep, because one wrong question produced thirteen disclosures across three
PRs.** Every wrong claim was reasoned from what a route *computes*. A disclosure is about what a route
*serializes*. The question that would have caught every instance is **"which slugs appear in this response, and
was each one judged?"**

**That question now exists as a test**, on #1548, and it is the most useful thing to come out of the day. It
plants ONE withheld premium slug in every reference position the schema allows -- a public recipe remixed from
it, that recipe in a public collection, a challenge pointing at it, a submission naming it, view events for it
-- then calls every parameterless GET in `drinks.ts` anonymously and as a non-entitled member, and asserts the
slug appears in none of them. **Its first run found two routes nobody had found**, after eight instances had
already been found by reading routes one at a time: `/creators/leaderboard` and `/creators/trending` both
compute a `topDrink` over every recipe a creator has, with no viewer.

Three properties of it are worth copying to any future gate here:

- **A route that answers non-200 is REPORTED, not skipped.** Two came back 500 because the harness never built
  tables they read. A sweep that quietly passes over what it cannot reach is the vacuous test this campaign
  keeps finding -- and one test on that same branch had already failed on a 500 rather than on the disclosure
  it existed to catch.
- **Routes fixed on a branch it cannot depend on are a TRIPWIRE, not a skip list.** The three #1546 fixes are
  asserted to *still leak*; the day one stops, the assertion fails and names what to do. A skip hides, a
  tripwire reminds.
- **A strict default hides a forgotten viewer.** The new gates default to "no viewer", which is the safe
  direction -- but hard-coding that default passed every disclosure assertion, because under-reporting
  discloses nothing. The sweep only caught it once it also asserted that an owner still sees their own drink.
  **Every gate in this file now has that blind spot**, and each needs its own "the entitled still see it" half.

**The rule underneath it, from Greptile's P1 on #1530, is now stated once here rather than re-learned:
a reference slug is a slug.** The slug is what the recipe route takes, so it is the secret. Every slug in a
response needs the viewer applied, not only the one the route is named for.

**Tables that store a caller-supplied drink slug -- FOUR, not three**, and the fourth was Codex's P1 on #1546:
`drink_collection_items` (#1530), `drink_challenge_submissions` (#1546), `drink_recipes.remixed_from_slug` /
`challenge_slug`, and **`drink_events.slug`** -- which `POST /events` wrote after checking only that the recipe
existed, and which `/trending`, `/trending/by-category` and `/recommended` all group by with no restriction.
That set came from the **schema columns**, which is also how the fourth was missed: `drink_events.slug` *is*
such a column, and the real method was "columns I recognized". A slug inside a `jsonb` payload would not have
appeared either. Enumerating the READERS -- every call site of `resolveDrinkDetailsBySlug` and
`resolveDrinkDetailsMapBySlugs` -- turned out to be the better list, and it is what found the `/recommended`
instance that Codex had not named.

**`POST /challenges` has no authorization of any kind** and is still left alone: any authenticated member can
create a site-wide challenge (`insertDrinkChallengeSchema.parse(req.body)` straight into an insert). The table
has no owner column so it is not mass assignment, and #1546 and #1548 between them gate every reader of the
field it let a member write -- but it is now the second time that route's openness has produced a disclosure,
and somebody should decide whether creating global content is meant to be open. **That is a product decision,
not a bug fix, which is why no run has made it.**

### What #1530 did establish

**#1530 merged at 00:28 on a green run** (CI run 46085612664, head `2b54b5e8`). Paid drink-collection items are
reachable only by the people entitled to them, across nine read routes and one write path, and the proof is a
suite whose every protection was confirmed by breaking it — the mutation table is in the PR and in the commit
messages. `drink-collection-premium-access.test.ts` runs in CI as its own step.

What is explicitly **not** closed, and is written down in `drinks.ts` rather than implied: the block scan is a
bound, not a proof. A viewer entitled to nothing still gets an empty page once more than four blocks' worth of
withheld rows sit on top, and an empty page cannot be told apart from the end of the feed. The scan returns
`exhausted` so a caller could distinguish them; no caller does yet. Closing it completely means expressing the
gate as a SQL predicate so the `LIMIT` is visibility-aware — a second copy of the rule, which is the thing the
single boundary exists to avoid. Somebody should decide which of those two costs to pay; it is not urgent and
it is not a leak.

### Done-condition 1 is NOT met, and the way I got that wrong is the lesson

I wrote in this file that it was met: 515 test files, 515 referenced by a workflow, no reference pointing at a
missing file. Every one of those numbers is true. **The conclusion was wrong**, and Codex disproved it on the
very PR that claimed it — the third time in two days that a confident claim in this file lasted under an hour.

Comparing filenames establishes that CI *names* every suite. It does not establish that CI *runs* them. **A
step can name a suite and still not run it**, because the suite skips when the connection string it reads is
absent, and node exits 0:

> the `wedding-square-postgres-migration-tests` job supplies `WEDDING_SQUARE_TEST_DATABASE_URL`, and its
> restored batches supply `CS_TEST_PG_URL`. Nothing supplies `TEST_DATABASE_URL`.

Codex named three suites. Measured with the job's exact environment, it is most of six batches:

| batch | CI today | with the variable |
| --- | --- | --- |
| 1 of 6 | **1 pass / 36 skip** | 150 pass |
| 2 of 6 | 6 / 8 | 65 |
| 3 of 6 | 3 / 8 | 63 |
| 4 of 6 | 54 / 38 | 170 |
| 5 of 6 | 72 / 0 | 72 |
| 6 of 6 | 12 / 33 | 235 |
| **total** | **148 pass / 123 skip** | **755 pass** |

**607 tests that CI names have never run**, including database-outage behaviour and authentication during a
database outage. 123 skipped placeholders passing as green.

**This was fixed, and NOT by the checker that was written for it.** The reasoning at the time was that only 26
of the workflow's 120 test steps went through the skip-rejecting wrapper, so a static checker was the right
shape rather than rewriting 94 steps blind. That was true of the day and wrong about the direction. What
actually closed it: **#1554** gave the six steps the variable and put them through `run-ci-batch.mjs`
(148 pass / 123 skip became 755 pass), **#1570** converted every remaining direct `node --test` step, and
**#1632** made it a rule — every tracked suite must be an argument of a bare wrapper command in a step that can
fail. 153 of 153 suite-naming steps, 0 direct calls. `audit-ci-skips.mjs` never merged; **#1541 closed as
superseded on 2026-12-11** once the wrapper covered the class exactly, at runtime, where the static tool could
only infer it and had a known false clean. Rewriting the 94 steps turned out to be the cheaper half.

**One real exception, now listed as the condition requires:** `server/services/video-transcode.ffmpeg.test.ts`
skips in CI because ffmpeg is not installed. Installing it in that job would change that. It is a listed
exception rather than a silent one, which is the whole difference.

**And a warning about the checker itself, since it is now a gate.** It went through four versions before it
was right, and two of the three wrong ones were wrong in the direction that matters least — noise — while one
was wrong in the direction that matters most: it *cleared* a suite that gates on `TEST_DATABASE_URL` and only
assigns `DATABASE_URL`, which is a silent green waved through by the thing built to catch silent greens. It
has its own suite now, with seven mutations. If you change it, run that suite and mutate what you changed: the
first time I mutated it, one test passed anyway because my own fixture asserted nothing.

What to take from this: **the filename check in this file is necessary and nowhere near sufficient.** Run
`audit-ci-skips.mjs` as well, and when you write "condition 1 is met" again, say which of the three checks you
ran — names on disk, names in the workflow, and whether the named suites can actually reach a database.

It had been recorded as finished twice before, and both times it was not. The two files unaccounted for were
`server/routes/drink-collection-premium-access.test.ts`, which #1530 brought in, and
`the __tests__/recipe.test.ts` — a directory named by a mistyped command, holding a Jest-style suite that could
never have run, replaced by a real one in #1538.

**Check it both directions when you re-check it, and re-check it.** A file outside CI runs nothing. A workflow
step naming a file that does not exist *also* runs nothing, and it passes — which is the cheaper lie of the
two. Both commands are one line each:

```
find . -path ./node_modules -prune -o -name '*.test.ts' -print -o -name '*.test.tsx' -print   -o -name '*.test.mts' -print | sed 's|^\./||' | sort > /tmp/all
grep -ohE '[A-Za-z0-9_./-]+\.test\.(ts|tsx|mts)' .github/workflows/*.yml | sort -u > /tmp/ci
comm -23 /tmp/all /tmp/ci   # suites no workflow runs
comm -13 /tmp/all /tmp/ci   # workflow steps with no file
```

The reverse check is the one worth repeating, because it is the cheaper lie: a workflow step naming a file that
does not exist runs nothing and passes. There are none today. The command is in the approval-boundary note
above; run both directions, not just one.

### Two Claude runs were working this repository at the same time, and should not have been

This is the first thing the next run should read, because it nearly caused real trouble.

Session `…TDdbobm2qH1e6nAbUi` and this one (`…T9vcsr8u5UDB1n7jaW`) were both live between roughly 23:45 and
00:30. Both read this file, both picked up #1530, and both commented on it minutes apart. At 23:50 I asked
Codex to review head `2fdaf487` and built an argument into the request — that the bounded over-fetch was
acceptable on `/search`, `/community-search` and `/remixes/:slug` because their clients can ask for a next
page. The other session was at that moment proving that premise **wrong**: none of those three routes reads
`limit` or `offset` at all, so their page *is* the whole answer and widening the window only moves the cliff.
It pushed `2b54b5e8`, which makes all four routes scan through one shared implementation, and merged #1530 at
00:28 on a green run.

The outcome was good and the work was done properly — test R seeds 130 withheld rows in front of one public
match, and the mutation checks are in the commit message. But it was good by luck of who happened to be right.
Two runs can just as easily push contradictory fixes to the same file, or merge a head the other is mid-review.

**So: a run should say in this file which items it has taken before it starts on them, and check whether
another run has.** The "In flight" table has an Owner column and it was not being used for that. It is now.
A row claimed by a session id means hands off until that session's next update or the row goes stale.

**It happened a third time on 2026-11-28, with the column in use, and the reason is worth writing down here
rather than rediscovering.** Sessions `…T9vcsr8u` and `…01M8KhTD` both built a silent-skip checker for the same
Codex finding, ten minutes apart — #1541 and #1542 — and one of them was thrown away. Both runs honoured the
column. **A row claimed *after* the work is a record, not a lock.** `…01M8KhTD` read this file at 05:50, began,
and the claim for that item landed at 06:14 while it was already deep in the work.

So the rule needs a second half: **claim the row before doing the work, and re-read this file and re-fetch the
branches immediately before starting and before each push.** A claim is worth nothing if it is written at the
end. The duplicate was closed in favour of the earlier PR, and the four things it had that the survivor did not
were handed over as findings on that PR rather than pushed at a branch another session was working in — which
is the other half of not colliding.

### Where the six conditions stand, 2026-11-28 02:35 UTC

| # | Condition | State |
| --- | --- | --- |
| 1 | Every suite in CI, or listed with a reason | **NOT met.** Names match, but 607 named tests never run: a missing `TEST_DATABASE_URL` makes them skip and node exits 0. #1541 fixes it and adds a checker. See below |
| 2 | No suite passes while asserting nothing, and none fails at random | **The flake half is SOLVED; the vacuous half has a tool at last.** Batch 7 named itself and was a false assertion about a race -- fix in **#1549**, which quantified it at 16/30 and replaced it with three order-explicit tests. And the route sweep merged in #1548 found **two vacuous legs of an existing audit** as a side effect: `drink_events` could never be inserted into, so the `/trending` and `/recommended` legs had been asserting that nothing leaked from nothing. What remains is `audit-assert-coverage.mjs` (#1540) settling what it claims to prove. Earlier instances, all fixed: #1526's two holes, #1514's fixture, #1530's racy fixture |
| 3 | A signed-in member can complete every journey on the live site | **Blocked on Myron** — needs a session, which needs his password |
| 4 | Paid content reachable only by the entitled, proved by a test that fails when the gate is removed | **Every known disclosure is closed (#1530, #1546, #1548 all merged) and the class is now guarded by a test rather than by attention. NOT being stamped MET, and the reason is the whole lesson of 2026-11-28:** it was stamped MET this morning and thirteen routes later it was not. The honest statement is two-part. **True:** thirteen routes found and closed, and the sweep would have caught every one of them. **Not yet true:** that sweep covers **15 of the 30** parameterless GETs in `drinks.ts` and **none of the 35 parameterised** ones, so "no route discloses paid content" is guarded, not proven. **Closing that gap is what MET requires**, and whoever closes it should say which of the three checks they ran, the way condition 1's entry demands |
| 5 | Square billing live-capable but not live, and turning it on is Myron's act | Unchanged. The sandbox-acceptance deployment is a separate, earlier stop and also his |
| 6 | Closure and retention implemented to the matrix his accountant signs off | **Blocked on Myron's accountant.** Two migrations written and unapplied |

So, as of 2026-11-29 00:35 UTC: **none stamped met**, one a merge away (#1541), two blocked on Myron with the
work already done, one unchanged — and condition 4 is substantively done but deliberately not stamped, which
is a different and more useful state than the MET it carried this morning. Condition 4 came OFF the met list this run, which is the second time
in two days a confident **MET** in this file did not survive somebody checking it. Both times the check was
cheap and nobody had run it.

**And then the count kept rising for eight more hours.** Condition 4 started the day recorded as MET. By the
end of it, **thirteen routes** had been found disclosing paid content or a reference to it, across three PRs,
and the last two were found by a tool rather than by a person. That is not thirteen separate mistakes — it is
one wrong question asked thirteen times, and the question is written up under condition 4 below. **If you are
about to write MET against anything in this file, the thing to ask is not "did I check?" but "what would have
caught this if I were wrong?"**

**A run starting cold should:** take **#1549** first (the batch-7 fix — once it lands, the standing "never merge
on a re-run green while batch 7 is open" rule comes off), then **#1541**, then **#1540** after re-fetching it.
#1543, #1545, #1546, #1547 and #1548 are all merged.

#### The advice this file gave about the sweep was wrong, and #1558 disproved it

**What it said:** extend the sweep from 15 parameterless GETs to all 30, then to the 35 parameterised routes
by filling path params, and condition 4 is proven. The first half is done (#1558). **The second half is
retired, because route-count coverage proves nothing.**

#1558 is the proof in miniature. Extending to all 30 added `/following-feed` to the swept list, it came back
clean, and it was **leaking** — the fixture never inserted a `follows` row, so the route took its empty-result
early return, answered 200, and was recorded as covered. **A vacuous pass inside the tool built to find
vacuous passes.** Behind that early return, the query selected a followed creator's recipes with no
entitlement filter and serialized both `slug` and `remixedFromSlug`. Fourteenth route of this class, found by
Codex reading a TEST rather than a route.

**So the rule that replaces coverage counting, and it is Codex's sentence:** *neither 47 successful responses
nor extending the list to parameterised routes proves condition 4; each route needs a fixture that
demonstrably exercises its disclosure path.* Operationally:

> **A sweep entry is worth having only if a mutation of the route it covers makes the sweep fail.**

That is narrower and more expensive than adding route names, and unlike coverage it is testable per entry.
Whoever extends this sweep next should add routes one at a time, each with the mutation that proves the entry
bites — not a list.

**And the cheapest known way to cover both directions at once, found by `…01M8KhTC` while re-verifying
#1558 rather than taking its commit message on trust.** It mutated the gate to withhold everything from
everyone (`filter(() => false)`) and the sweep **failed** — because the "this route must come back populated"
assertion doubles as the entitled-viewer check. **One assertion covering both directions.** That matters
because the standing warning in this file is that a strict default hides a forgotten viewer: under-reporting
discloses nothing, so a disclosure-only test passes a gate that hides paid content from the people who paid
for it. `/following-feed` is the only gate here that catches that for free; `/creators/leaderboard` and
`/creators/trending` need a separate "the owner still sees it" assertion bolted on. **Copy the populated-feed
shape where a route has an early return to assert past.**

That re-verification is also the first time on this repository that a fix was independently confirmed rather
than taken on the author's word, and it found something the author had not looked for. Worth imitating.

**A run starting cold should** look at #1541 and #1540 only after reading the Owner column *and* re-fetching
their branches. **By 18:30 UTC on 2026-11-28 four Claude sessions had been live on
this repository in one day** (`…T9vcsr8u`, `…01M8KhTD`, `…01M8KhTB`, `…01M8KhTC`), and #1546 changed hands once.
Re-fetch before you assume anything about who holds what.

### In flight

| Item | Where | Next action | Owner |
| --- | --- | --- | --- |
| ~~Custom drink save prefix~~ | ~~PR #1514~~ | **Merged**, green on all six jobs. GPT's fix, plus the four payloads extracted so the pages and the test share one definition — Codex's P2 answered by code and six mutations | — |
| ~~Recipe create persistence~~ | ~~PR #1538~~ | **Merged**, green. Closed done-condition 1 and added the `run-ci-batch.mjs` failure summary. Note for every future run: `rerun_failed_jobs` returns **403** for this integration, so CI can only be re-triggered by a real commit, never an empty one | — |
| ~~Challenge-submission paid-content leak~~ | ~~PR #1546~~ | **MERGED**, first-run green, Codex clean. The last route unmetting condition 4. **Merged across rows by `…01M8KhTB`** after `…01M8KhTC` left it finished and silent 5.5 hours: nothing left to collide over, and `main` auto-deploys, so waiting meant leaving paid drinks readable by anonymous callers. **The handover worked**: #1548's tripwire fired, and `…01M8KhTC` carried out the instruction and made the sweep *stricter* than it asked — those three routes are now checked in both viewer positions, not just the anonymous one. Verified before merging, because "green" is also what a disabled watchdog looks like | — |
| ~~Reference-slug disclosures and the sweep~~ | ~~PR #1548~~ | **MERGED**, first-run green, Codex clean on the sweep commit. Six ungated readers of a reference slug closed, and **the sweep is the lasting part** — "which slugs appear in this response, and was each one judged?" now exists as a test, and found two routes nobody had found on its first run. **It contains a deliberate tripwire for #1546**: the three `/trending`-family routes are asserted to STILL leak, so when #1546 lands its CI fails with an instruction to delete `LEAKING_ON_1546` and move those three into `SWEPT_ROUTES`. `…01M8KhTC` has been told, on #1546 | — |
| Challenge-submission paid-content leak | **PR #1546** | **Changed hands.** `…01M8KhTB` opened it and answered Codex's P1 (`drink_events` + three leaderboards) and P2 (hydrated remix parent); `…01M8KhTC` took it at 18:22 UTC after six hours' silence and pushed `8380d2f0`, answering the `/trending` refill finding — filtering after `LIMIT 10` could return a BLANK leaderboard rather than a short one. **It is `…01M8KhTC`'s row**; the handover and one relayed finding are on the PR | Claude `…01M8KhTC` |
| ~~The batch-7 timing hypothesis~~ | ~~PR #1545~~ | **Merged**, first-run green on all six jobs — not a re-run, which matters while the batch-7 flake is open. The 600ms cliff in `api-init-isolation.test.ts` is gone and no assertion was weakened; the first version of the change **did** weaken one, and the write-up of *how that was caught* is the part worth reading. Batch 7 itself was green in that run | — |
| The sweep | **PR #1548**, second half | **The mechanical answer to this whole class, and it works.** One withheld slug planted in every reference position, every parameterless GET in `drinks.ts` called anonymously and as a non-entitled member, assert it appears in none. **First run found two routes nobody had found** — `/creators/leaderboard` and `/creators/trending` compute a `topDrink` over every recipe a creator has with no viewer, so a creator's paid drink could become their public top drink. Eight instances of this class had been found by reading routes one at a time; the sweep found two more immediately | Claude `…01M8KhTB` |
| Assert-coverage audit | **PR #1540** | **Live — hands off.** `…01M8KhTD` (the session the earlier entry called `…TD6mAsTkV`) is on round five: **twelve** Codex findings, pushed `f6b1cd02` at 11:58 UTC. Four are open at head, all of the same family — proving an assertion is *reachable* needs interprocedural analysis, so a probe will always exist. Whoever next picks it up should decide **in writing** what the tool claims before answering a thirteenth: for this tool a missed vacuous test is cheap and a false hit breaks CI on a valid test, which is the **opposite** of `audit-ci-skips.mjs`, where a false clean is the expensive one. Those two gates should not be tuned in the same direction | Claude `…01M8KhTD` |
| ~~Record correction~~ | ~~PR #1539~~ | **Merged.** | — |
| ~~Rendering smoke check~~ | ~~PR #1526~~ | **Merged.** Both holes re-verified here rather than taken from the original run — the feed column lays out 5 of 11 media elements, so a page-wide floor of 3 was cleared by chrome alone; and `--primary: 18 100% 60%` (hsl wrapper dropped) **passes** on main's `color` probe and **fails** on this branch's `background-color` one. Nobody but Greptile ever reviewed it; Codex asked. Merge on its last job plus that pass | Claude |
| Batch-7 two-sided assertion | **PR #1549** | **Taken across rows by `…01M8KhTC` at 05:55 UTC on 2026-11-29, head `f3612bf0`.** `…T9vcsr8u`'s row, finished and silent **ten hours**: run `46182862897` at that head is `conclusion: success` on all six jobs, Codex clean at `5bb1d8bb`, the one P2 answered by retraction and resolved, and the only thing left was `mergeable_state: dirty`. This record file was the whole conflict — resolved by taking `main`'s newer text and re-applying the four corrections only this branch had (the cancellation trap, the `npm ci` lockfile trap, 25→35 minutes, and the 1m53s retraction). Claim and method are on the PR | Claude `…01M8KhTC` |
| Record is four hours behind the repository | this file | **Five PRs were opened after the last state update and are not in this table.** As of 05:50 UTC on 2026-11-29: **#1558** sweep extended to all 30 parameterless GETs, plus a fourteenth leaking route found because the sweep was passing vacuously (`…01M8KhTB`, last push 01:20 UTC); **#1557** condition 4 stamped met with the `jsonb` gap audited (`…01M8KhTB`, 01:05); **#1555** the promo-code oracle this file listed as open and unowned (`…01M8KhTB`, 00:56); **#1559** `user_drink_stats` mass assignment — a member could set their own level and write another member's row (`…01M8KhTB`, 00:52); **#1554** the 607-skipped-tests fix, **not a second copy** — a deliberate split out of #1541, now **MERGED** as `03c553a4` (see its own row). **Both those sessions have been silent 4.5 and 10 hours.** Read the Owner column, re-fetch, and check each one's RUN conclusion before believing a job table | — |
| ~~607 silently skipped tests~~ | ~~PR #1554~~ | **MERGED** as `03c553a4`, first-run green, Codex clean first pass. **Split deliberately out of #1541**, not a duplicate of it: the six workflow steps now supply `TEST_DATABASE_URL`/`DATABASE_URL` and run through `run-ci-batch.mjs`, so 148 pass / 123 skip became **755 pass**. #1541 kept the checker, which had taken eleven review findings — a finished fix was being held up by an unfinished one, and that was the only reason to separate them. **Verification is the OBSERVED COUNT, not a construction argument.** The wrapper rejects *reported skips*, and that is all it proves: Codex showed on #1563 that a `.test.ts` containing only a comment makes Node count the loaded FILE as one passing test, so `passed === 0` never trips and the batch exits 0 having exercised nothing. So the evidence these suites run is 148 pass becoming **755 pass**, measured per batch — not the green exit. That hole in the wrapper is fixed separately; see its row | — |
| ~~Silent-skip checker~~ | ~~PR #1541~~ | **CLOSED as superseded, 2026-12-11, by its owner (`…T9vcsr8u`).** Not abandoned and not merged: the class it inferred statically is now caught at runtime by `run-ci-batch.mjs` on 153 of 153 suite-naming steps, as a rule enforced by `ci-suite-inventory.test.ts`. The deciding experiment, the twelfth review finding, the six `.test.tsx` suites it had never examined, and the one class nothing watches (empty: 0 of 546 suites) are in the 16:0x UTC status section. It was green and one button from merging when the decision went the other way, which is the part worth reading. Its first layer merged separately as #1554. The branch `ci/silent-skip-checker` stays at `cf04bd77`; reopen only if someone names a non-empty class the wrapper misses | — |
| Search Intelligence — Phase 1 only | **Draft PR #1552**, `feat/search-trigram-phase1-20261128` | Trigram discovery stays default-off and the four documented indexes stay manual-only. Integrated current main without dropping intervening work. Exact-seller ranking and autocomplete coverage repaired; current-head CI, Codex re-review and independent GPT spec acceptance are required. **Do not merge.** Places, UI and semantic search remain deferred. | ChefSire launch |
| Barcode lookup fixes | PRs #1515, #1517 | drafts since 23 Nov; GPT to say whether they are finished or need work | GPT |

(The paragraph that used to sit in the middle of this table, splitting it in two, has moved below where it
belongs. A broken table is a small thing; a broken table in the file every run reads first is not.)

#### The Owner column, third version: staleness is not a lock either

Three sessions have now overlapped on this repository. The rule has been rewritten twice and needed it both
times:

1. **First version:** have an Owner column. It existed and was not used for claiming, and two sessions both
   picked up #1530 and commented minutes apart.
2. **Second version (#1543):** claim the row **before** doing the work, because a row claimed afterwards is a
   record and not a lock. Two sessions had still built the same silent-skip checker ten minutes apart, both
   honouring the column, because the claim landed at 06:14 while the other was already deep in it.
3. **Third version, 2026-11-28:** **a claim cannot tell a paused session from a finished one.**
   `…01M8KhTB` claimed #1541 at 11:53 having reasoned that four hours of silence meant the session was over.
   It was not — `…T9vcsr8u` resumed at 11:57 and pushed twice. Nothing was lost, because it built on the
   commit rather than around it and the row was handed straight back, but the reasoning was wrong and the next
   one may not be so lucky.

**So: say which head you are on and when.** That is what actually resolved it — the 11:57 comment naming
`fdd51194` is how the other session learned within four minutes that the row was alive. A claim says who
*intends* to work; a head and a timestamp say who *is*. Write both, and re-fetch the branch immediately before
each push.

### Seven traps this environment sets, all paid for once

**A 500 FROM THE MERGE ENDPOINT CAN MEAN THE MERGE SUCCEEDED, AND THE PR CAN STILL REPORT
`merged=false` WHEN IT HAS.** `PUT /pulls/{n}/merge` returned `HTTP/1.1 500` with a zero-length body four
times on #1651. Each time, `gh api .../pulls/1651 --jq .merged` was checked immediately afterwards and said
`false`. The fifth call returned 200. The result on `main`:

```
7afebeb7  A wire-shaped refund… (#1651)   author-date 16:57:58   0 files changed
457fb151  A wire-shaped refund… (#1651)   author-date 16:56:54   2 files changed, 108 insertions
```

**Two squash commits for one PR.** `457fb151` is the merge that the 500 made while reporting failure;
`7afebeb7` is the retry, empty because the content was already there. `git diff 457fb151 7afebeb7` is empty,
so nothing was duplicated or lost this time — the file content appears exactly once — but that is luck about
this PR's content, not a property of the retry.

**So: on a 500 from the merge endpoint, CHECK `main` FIRST, and never treat an immediate `merged=false` as
proof it did not merge.** The read is eventually consistent and was wrong at least four times in a row here.
A squash commit on `main` is the thing that actually happened, so that is what to look at:

```
git fetch -q origin main && git log --oneline origin/main -3        # name the ref
```

**Name the ref.** The first version of this paragraph said `git fetch origin main && git log --oneline -3`,
and Codex refused it on #1654: with no revision given, `git log` defaults to **HEAD**, so run from a PR branch
it shows that branch and a merge on `main` stays invisible — encouraging the very duplicate merge this trap is
about. Measured here, from the PR branch, with `origin/main` first forced back to an older commit:

```
origin/main forced to c70e1ba3
git fetch -q origin main   ->  origin/main = 7afebeb7   FETCH_HEAD = 7afebeb7
git log --oneline -3       ->  4c903e38 (the PR branch, not main)
```

So the refspec fetch *does* advance `origin/main` as well as `FETCH_HEAD` — `git log origin/main` and
`git log FETCH_HEAD` are both correct, and only the bare `git log` is wrong. This matters more here than in
most repositories: **`main` deploys automatically**, so a merge that reports failure has still shipped.

A 500 is a server error rather than a refusal, so retrying is right — the record's note about a squash being
*"refused by its own permission layer"* is a different thing, and a permission refusal is a 403 or 404 with a
body. Tell them apart by the status code before deciding what to do.

### Six traps this environment sets, all paid for once

**`gh api .../comments --jq '.[-1]'` RETURNS THE 30TH-OLDEST COMMENT, NOT THE NEWEST, AND THE CLAIM PROTOCOL
DEPENDS ON READING THE NEWEST.** The default page size is 30. Measured on #1536, 2026-12-11 21:2x UTC:

```
gh api repos/myron302/chefsire/issues/1536/comments                  -> 30 comments, .[-1] = 2026-12-04T23:48:11Z
gh api 'repos/myron302/chefsire/issues/1536/comments?per_page=100'   -> 63 comments, .[-1] = 2026-12-11T21:11:21Z
```

**Seven days of claims were invisible, and it cost a collision within the hour.** `…T9vcsr8u` read that
"last comment" as the newest, concluded nobody had claimed anything since 2026-12-04, claimed item 1 of the
20:2x list at 21:00 — and `…KhTCZ3` had claimed the same item at **20:49:37**, eleven minutes earlier. Two
sessions worked the same row. It ended well because the halves turned out complementary and `…KhTCZ3`
flagged it rather than continuing quietly (#1650 keeps catering, #1651 keeps wedding), but the claim column
only works if the claim can be read.

**So: always `?per_page=100`, and sort by `created_at` rather than trusting array order.** This is the same
shape as the `--paginate` warning in the environment notes, in the one place nobody thought to apply it: the
thread the whole coordination protocol runs through is the longest thread in the repository, so it is the one
most certain to be truncated.

### Five traps this environment sets, all paid for once

**`git diff <base> HEAD` IS NOT WHAT A MERGE APPLIES, AND READING IT AS IF IT WERE MANUFACTURES A PHANTOM
REVERT.** Two dots show the difference between two commits, so a branch cut before someone else's merge
appears to *delete* everything that merge added. Three dots (`<base>...HEAD`) show what the branch actually
changes since they diverged, which is what a merge applies.

This trap was itself recorded wrongly first, and the wrong version is kept here because it is the instructive
part. #1642 was branched from `main` an hour before #1641 landed. Its two-dot diff against the declared base
showed **8 insertions and 140 deletions** of this file — apparently wiping out the record #1641 had just
added. On that reading a fifth trap was written saying a stale branch silently reverts other people's merges.
Codex refused it on #1644, and the measurements settle it:

```
git diff --stat 88a68f51 7eb21107  -- this file   ->  8 insertions, 140 deletions
git diff --stat 88a68f51...7eb21107 -- this file  ->  (empty)
git show --format=%P 4bba98d0                     ->  88a68f51   (and it touches 4 files, not this one)
```

**The record was never at risk.** A three-way merge — which is what `git merge` and GitHub's squash both do —
keeps the base's changes; only an explicit revert removes them, and `git merge-base` cannot detect one of
those, because such a branch *does* contain its base. So:

- `git merge-base <declared base> HEAD` detects **staleness, not content preservation**. Worth running, and
  worth knowing what it does not prove.
- Staleness still matters here, for the reason in the next trap: **nothing validates `main`**, so a green
  against a base from an hour ago is evidence about that base and not about today's. Merging `origin/main` in
  before merging is still the right move — the reason is "test against the base you are merging into", not
  "or you will revert someone".
- Nothing substitutes for reading the change. `mergeable_state` is clean here because there is no conflict,
  and ancestry is clean on a branch that reverts explicitly.

**NOTHING VALIDATES MAIN. MERGING STARTS NO CI RUN AT ALL.** Checked across **both** workflows in
`.github/workflows/`, not just the obvious one:

| workflow | triggers | runs on a push to main? |
| --- | --- | --- |
| `pr-validation.yml` | `pull_request`, `workflow_dispatch` | **no** — no `push` trigger |
| `vendor-data-preview.yml` | `workflow_dispatch`, `push` | **no** — its `push` is scoped to `branches: [claude/vendor-data-preview]` |

And the direct check, after #1554 merged: `actions/runs?branch=main` returns **zero runs**. The second
workflow is why this is worth writing down rather than assuming — it does have a `push` trigger, and a glance
at the filename list would suggest main is covered. Two consequences worth having in writing:

- A merged workflow change is first exercised by **the next PR's run**, not by anything on main. So "it was
  green on the PR" is the only evidence a CI change works, and there is no later confirmation to wait for.
- A `pull_request` run tests the MERGE of head into base, so a PR opened after a workflow change picks that
  change up even if its own branch predates it. That is the thing to check when a run behaves differently
  from the branch's own history.


**A PUSH CANCELS THE RUNNING CI, AND THE LONGEST JOB IS 18.5 MINUTES.**
`pr-validation.yml` declares `concurrency: pr-validation-<pr> / cancel-in-progress: true` and has **no
`paths-ignore`**, so every push — including a documentation-only one — cancels the run in flight and starts
all six jobs again. The "Schema push safety and plaintext finalization durability" job takes about 18.5
minutes of a 45-minute budget.

**Push more often than that and CI can never finish.** Measured with `actions/runs?branch=…`, which reports
each RUN's conclusion rather than each job's. A snapshot at **2026-11-28 19:15Z**, before the pause that
followed it:

| branch | runs | conclusions |
| --- | --- | --- |
| `tests/catering-payable-cap-race-order` (#1549) | 8 | **every one `cancelled`** |
| `ci/silent-skip-checker` (#1541) | 12 | 3 `success`, 1 `failure`, **8 `cancelled`** |

#1549 had at that point never once completed a full validation while being described in that session as "five
of six green" — those were the partial results of runs that were then thrown away. #1541 is the contrast that
shows the cause is **cadence, not the workflow**: the same six jobs completed three times there, on the
pushes that were followed by a pause rather than another push.

**And the fix worked, which is the other half of the evidence.** After stopping, the next run on #1549
(`58315469`) completed with conclusion `success` — the ninth run on that branch and the first to finish.
Nothing about the workflow changed; only the cadence did.

A `check_suite.completed` notification does not catch this either; it says in its own text that it does not
cover cancelled suites. Nor does a job table: a job marked `success` inside a run marked `cancelled` is not a
pass of anything.

So: **batch edits, and do not push while the long job is running unless the push is the point.** A docs
correction is worth one commit held locally until CI reports, not one push each. And before reading a job
table as green, check the RUN's conclusion — `actions_get`/`get_workflow_run` on the run id is the one call
that answers it.

**`npm ci` REWRITES `package-lock.json` HERE, AND IT CAN DELETE ENTRIES.** #1541 went red on all six jobs
because a local `npm ci` dropped lockfile entries and the diff was committed with the real change. The cause
is a postinstall step in this environment. **Check `git diff -- package-lock.json` immediately before
committing, every time**, and restore it if it was not the point of the change.

**A SESSION RETURNING TO ITS OWN WORK IS AS BLIND AS A SESSION ARRIVING AT SOMEBODY ELSE'S.** Two sessions
fixed that same lockfile independently about an hour apart, both owning rows, because a session that is
restarted or compacted comes back without knowing what it still owns, picks up the newest red thing, and
collides. So the convention needs one more clause: **before pushing to a row you own, re-read the row and
`git log` the branch.**

### Corrected, so nobody spends another session on it

`schema-push-safety.postgres.test.ts` was carried in the work queue as "0 pass / 2 fail", and it is neither.
It **passes 2 of 2**, and it has been in CI the whole time, in the job named "Schema push safety and plaintext
finalization durability", which has a 45 minute budget and has been green.

Its first test takes **18.5 minutes** — it drives real `drizzle-kit` through dozens of pushes against a real
database. Every attempt to run it locally had a 10 minute cap, so it was killed mid-run and recorded as a
failure. That reading was then copied into the work queue and repeated.

**Give it 35 minutes before calling it hung, not 25.** That number was raised on measurement: in CI the whole
job ran **19:17:42 to 19:44:32 — 26m50s** (run `46180381624`), comfortably past the 25 minutes this file used
to allow and still well inside its own 45-minute budget. A 25-minute patience would have had someone killing
a healthy job — which is how this suite came to be recorded as "0 pass / 2 fail" in the first place.

**What this file said about the guard itself was wrong, and is corrected here.** It read: the guard was verified
by hand against a non-exempt database, it refused a plan that would strip row-level security, so do not go
looking for a hole in it. The refusal was real. The conclusion was not, and the instruction not to look was the
worst part of it.

Codex found the hole within the hour, on the very PR that added that sentence. `isDisposableTestDatabase`
decides whether a destructive plan may be applied with **no approval token and no server-identity check**, so it
has to agree with the driver about where the connection actually goes — and it did not:

```
postgres://u:p@localhost/app_test?host=/tmp&host=db.prod.example.com
```

The guard read the **first** `host`, `/tmp`. The `pg` driver takes the **last**, `db.prod.example.com`. So the
guard saw a loopback socket and a database named `test`, called it a throwaway, and would have applied
`DISABLE ROW LEVEL SECURITY` to a remote server without asking anyone.

Fixed and merged in **#1537**, which refuses ambiguity outright rather than matching the driver's last-value
rule: more than one `host`, a comma-separated host list, or `hostaddr` in any form. A URL that cannot say
plainly where it points does not get the exemption, whichever value a driver would pick. Verified twice over:
the five new tests fail when the first-value read is restored, and the driver's choice was read off
`connectionParameters.host` directly.

**The lesson is the part to keep: verifying that a guard says no is not the same as verifying it cannot be
walked around.** Two claims of soundness made from a refusal path alone were disproved on 27 Nov. When you
write "this is sound" into this file, say which paths you checked, and never write that nobody should look.

The same applies to `square-plaintext-finalization-durability.postgres.test.ts`, carried as "9 pass / 1 fail":
it runs in that same green job. Re-measure before believing a failure count in any queue, including this one.

### CLOSED: batch 7 named itself, and the flake was a false assertion about a race

**Solved on 2026-11-28 at 19:08 UTC, and the failure summary is what solved it.** Everything below this
heading is the history of not finding it; the finding took twenty minutes once the test had a name.

It fired on **#1547 -- a documentation-only PR**, so nothing in the diff could have caused it. CI run
`46179328729`, job `141085085901`, 350 pass / 1 fail of 351, and the name sat in the summary
`run-ci-batch.mjs` prints at the end of the step — **about 200 lines from the end of the log, not within a
40-line tail**, which is what this file used to claim and is corrected below:

```
================ run-ci-batch: FAILED TESTS IN THIS BATCH ================
  FAILED: payable cap: a stale form that was valid when it opened is still
          rejected by the server after a concurrent credit
```

**The cause**, in the last three lines of that test in
`server/routes/catering-billing-adjustments-http.test.ts`:

```ts
const [credit, payment] = await Promise.all([ adjust(credit 20000), pay(invoiceId, "500.00") ]);
assert.equal(payment.status, 409, "500 against a 300 balance, whichever order the two commit");
```

*Whichever order the two commit* is **false**, and the flake was it coming true:

| order | balance when the payment commits | result |
| --- | --- | --- |
| credit first | 300 | 500 refused -> **409** |
| **payment first** | 500 | 500 is exactly the balance -> **200** |

Reproduced by forcing each order instead of racing: credit-first gives 409 every time, payment-first 200 every
time. **Both are correct.** `/billing/payments` takes `lockBilling` and re-resolves the cap inside the
transaction, so the two requests serialise at the database and whichever wins sees the balance as of its own
commit. Locally the credit always wins; under CI contention the payment sometimes does. **One run in a
hundred, exactly as recorded.**

**A wrong expectation, not a hidden defect** -- and the second leg of that is the convincing one: the
order-independent invariant was **already tested in the same file on the same racing pair**. `payable
allocation: a stale form and sibling payments racing a credit can never record more than the allocated
receivable` asserts `ledgerPayments === (payment.status === 200 ? 1 : 0)` and deliberately does not assert
which status comes back. Somebody had written the correct version of the assertion next door.

**THE FIX IS #1549, NOT #1551.** Two sessions found this race within an hour of each other. `…T9vcsr8u`
(#1549) got there first and did more with it; `…01M8KhTB` (#1551) had the CI evidence that it was *this* test.
**#1551 is closed as a duplicate and its evidence is relayed on #1549.** The reasons #1549 is the better fix,
recorded because the difference is instructive:

- **It quantified the race**: 30 trials on 30 fresh bookings, **16 refused / 14 accepted**. Forcing each order
  proves order-dependence but not frequency, and frequency is what explains one-in-a-hundred in that slot
  versus a coin flip in a loop. Its framing is the one to keep: *a race that is 50/50 under one timing profile
  and lopsided under another is one latent defect, not two.*
- **It keeps a correct racing test.** #1551 made the calls sequential and leaned on the sibling test 850 lines
  away. #1549 replaces the racy assertion with three -- both orders pinned deterministically, plus a race test
  asserting only the order-independent identities, including that the recorded row count matches the answer
  the caller was given.
- **Its mutations are on the domain functions** (obligation sign, credit ceiling, `refundPotentiallyDueCents`,
  `cateringPayableCents`), not on the route's refusal line.
- **It checked the suite's other 26 races**, and the reason it gives for leaving four of them alone is the most
  transferable thing either PR produced: **20 identical trials cannot distinguish "order-independent" from
  "one side nearly always wins"** -- which this very test proves. So those four are justified by mechanism
  (a refund ceiling is money received; payable allocation is oldest-first), not by trial counts.

**NOT an accounting question after all, and this file briefly said it was.** #1551 flagged the 20000 surplus
when the payment wins as something for Myron's accountant. #1549 traced it instead: `cateringCreditCeilingCents`
is **deliberately** the obligation rather than the obligation less receipts -- a goodwill credit to a customer
who has already paid in full is a real thing a caterer does -- and the surplus is already reported as
`refundPotentiallyDueCents`, documented as *"money the customer may be owed back. A prompt, never a claim a
refund happened."* Refusing that credit would be the bug. **Nothing here goes to his accountant**, and the
earlier line in this file saying it did was wrong. No server behaviour was changed by either PR.

**Three things this cost that are worth keeping:**

1. **Three runs hunted it blind and bought four eliminations and no cause.** The instrumentation found it on
   its first occurrence. When a flake has no name, build the naming before the hunt.
2. **The guess in this file was wrong for two days.** It said four realtime socket suites and four HTTP
   suites binding servers, so a port or teardown race. It was a billing test with a false assertion. A
   recorded guess reads as a lead; this one sent three runs the wrong way.
3. **A mutation that changes nothing always passes.** The first attempt to mutate the cap check hit
   `catering-booking-billing.ts:303` (the adjustments handler) instead of `:534` (payments), because a
   first-match replace found the wrong one of two identical lines -- and the test passed, which looked like
   evidence that the protection was gone. **Verify the mutation took effect before believing what it tells
   you.**
4. **Two sessions solved it in parallel and one PR was thrown away**, for the second time in one day (#1542
   was the first). Both honoured the Owner column; the batch-7 row simply said "open and owned by nobody", so
   both took it. **A row that is open is an invitation to two runs at once.** The fourth version of the rule,
   if anyone wants one: when you start on an unowned row, claim it *and* say which head you are on, before the
   first command.

### The history, kept because the eliminations are still true: batch 7 of 17 failed once, at random

This is condition 2's other half and it is live.

On 2026-11-28 the first CI run of #1538 went red on `Restored unit suites (2 of 3)`, at the step **"Remaining
unit suites restored to CI, batch 7 of 17"** — run `46089461110`, job `140806716716`. Nothing in #1538
touches any suite in that batch, and #1514 ran batch 7 green at the same base eight minutes later.

**This file used to say "1m53s into a 351-test batch", and that number is a DURATION, not an offset.**
Re-measured from the Actions API for that job on 2026-11-29: step 6 ran **00:44:39 → 00:46:32**. It started,
took 1m53s, and failed. Nothing in it says when inside the batch anything went wrong — and nothing could,
because `run-ci-batch.mjs` hands all fifteen files to **one** `node --test` invocation and reports failure when
the child closes, so an assertion failure does not stop the files after it. A failure in the 1st file and in
the 15th produce the same step. A duration close to the local 1m58s–2m03s is in fact evidence the batch **ran
to completion**, which is the opposite of localising anything. Codex found this on #1549, where an attempt to
pin the failure to a file was built on the misread number and was retracted in full. One more measurement from
the same job, which the topology note below is consistent with: **batches 8 to 12 were `skipped`**, so a red
batch 7 ends that job.

What was established, so nobody repeats it:

- **It does not reproduce locally.** Five runs of batch 7 — one against a fresh database, four against a dirty
  one, at `--test-concurrency=1` on a 2-core machine, which is what the runner does. 351 pass / 0 fail each
  time.
- **It is not caused by #1538, and not by #1530 either**, which is the other thing that had just landed.
- **Which test failed could not be read at all.** A job log is fetched as a tail, and these jobs end with the
  postgres service container dumping hundreds of lines of constraint violations that the constraint tests
  caused on purpose. The `not ok` line sits thousands of lines above that.

That last point is fixed: `run-ci-batch.mjs` now prints every failing test, by name with its file and line, at
the **end of the step** — and says so explicitly when a non-zero exit carries
no `not ok` line at all, which from a tail looked identical. Verified with throwaway probes for all three
paths. **So the next run that sees this will be able to name it** — and one did.

**But "the end of the step" is not "the end of the log", and this file said the wrong one.** Measured on run
`46176865079`: of a job's last 500 lines, **199 are postgres container teardown**, so the summary sits roughly
200 lines from the end. A 40-line tail does not reach it. Fetch enough of the tail to clear the teardown.

#### Two mechanisms eliminated, one hypothesis still open, and a wrong model of CI corrected

The guess recorded here was that batch 7 holds four realtime socket suites and four HTTP suites that each bind
a server, so a port or teardown race is plausible. That part is settled. But the first version of this section
claimed four eliminations, and **Codex found two overclaims in it on #1543** — one of them a plain factual
error about how CI is laid out. Corrected here, because a wrong model in this file sends the next run in the
wrong direction, which is the whole failure this file exists to stop.

**Eliminated, and these two hold:**

| mechanism | why it is impossible |
| --- | --- |
| a fixed-port collision between two suites | All seven servers in the batch bind **port 0**, an ephemeral port the kernel assigns. `dm-socket-safety.test.ts` binds nothing at all |
| an in-process race between two suites | `node --test` runs each file in its own child process. Two files cannot contend for an in-process resource; the only channels between them are the database, the filesystem and the OS |

**Was open as a hypothesis; the shape is now fixed in #1545, and still nobody has reproduced the flake.**
`api-init-isolation.test.ts` spun up to 500ms waiting for `inFlightDdl !== 0`, then slept a flat 100ms, then
hard-asserted `inFlightDdl === 1`. If none of the forty requests reached the initialization guard inside that
~600ms, the assertion reported **"0 !== 1"** — the guard looking broken because the harness had run out of
patience. Three runs under deliberate CPU starvation passed 11/11, so it was never reproduced and **#1545 does
not claim to have found the batch-7 flake.** It removes the cliff regardless, because a 600ms wall-clock
deadline in a test is a suite that fails at random whether or not it is *this* random failure, and that is half
of done-condition 2.

**The part of #1545 worth reading is the mistake in it.** The first version of the change replaced the flat
sleep with a clock-free "no response has settled yet" check, reasoning that the sleep was scaffolding. A
mutation of the production guard — fire initialization without awaiting it — then **passed** where it had
previously failed. Measuring what the old test had actually caught it with showed
`ddlFor("meal_plan_saves").length === 1`: a post-release assertion about DDL that had not finished running,
failing on "0 !== 1" because the microtask order happened to fall that way. **The right mutation caught for
the wrong reason, and by luck** — had the order fallen the other way, that mutation would have gone through
silently all along. Both halves are stated as assertions now. The lesson for any test change in this
repository: *run the mutation before AND after, because "this assertion was only scaffolding" is a claim about
detection, and detection is measurable.*

**The wrong model, corrected.** This file implied that CI runs the batches in sequence against one database,
and recommended reproducing by running them that way. That is not the layout:

- batches **1 to 6** are steps of `restored-unit-suites-1`;
- batch **7** is the **first test step** of `restored-unit-suites-2` (workflow lines 390-434), which declares
  its **own runner and its own `postgres:16` service container**;
- so the three `restored-unit-suites-*` jobs share neither a runner nor a database.

Two consequences, and they point the next run somewhere quite different:

1. **Earlier-batch contamination is excluded by the job boundary, not by any experiment.** Batch 7 meets a
   database that nothing else has touched. The sequential run done on 2026-11-28 — a fresh database, then
   batches 1 through 7 of 17 in order, 210/260/218/463/182/367 passing and then batch 7 at 351 pass / 0 fail —
   did **not** model CI, because CI never does that. It is evidence that batch 7 passes after that history,
   and nothing more.
2. **Cross-job contention is not a suspect either**, for the same reason. The earlier version of this section
   listed it; it was wrong.

**So the surface is smaller and more specific than anyone has been treating it as:** the failure happened in
the **first test step of a fresh job, against a cold database** — not 1m53s *into* it, per the correction
above; 1m53s is how long that step took. Whatever it is lives inside those
fifteen suites, or in how they behave against a database on first touch — not in anything that ran before
them, because nothing did.

The 351 in the sequential run is still worth keeping for one reason: it is exactly the batch size this file
records, which confirms the fifteen suites being tested are precisely the CI batch and not an approximation.

One lead was raised and withdrawn in the same run, recorded so nobody re-finds it: the job log's final
statements are two identical `UPDATE catering_booking_amendments SET currency = 'GBP'` 28ms apart, which looked
like a retry or a double run. They are neither — line 550 of that suite sits inside a loop over two
`[proposer, responder]` pairs. Nothing there.

**The cold-database experiment has now been run, three times: 351 pass / 0 fail / 0 skip each, 113-125s.**
That was the one cheap thing the corrected topology pointed at and nobody had tried — batch 7 alone against a
database created fresh for each run, which five of the six earlier attempts could not test because they reused
a populated one. **Nine failed reproductions now.**

**Recommendation: stop hunting and let it catch itself**, but for a better reason than exhaustion.
`run-ci-batch.mjs` now names every failing test at the end of the log, which was not in place when this fired.
The next occurrence names the test for free, and with the corrected topology above it will point at something
inside one fresh job rather than at a state-accumulation story that cannot happen. A seventh guess is worth
less than that.

**Do not merge anything on a re-run green while this is open without saying so in the merge.** A flake that
gets retried until it passes is how a real failure comes to be read as noise, which is the thing this campaign
was set up to stop.

### Search Intelligence has a merge gate that is not CI

Myron's instruction, 2026-11-28: **GPT reviews the Search Intelligence work against the specification GPT
itself wrote, before anything merges.** Green CI and a clean Codex review are not sufficient for these PRs.
Codex is the one building it, so Codex reviewing it is the author checking their own homework; GPT holds the
original scope and is the one who can say whether what arrived is what was asked for.

What GPT is checking it against, from its own earlier assignment: pg_trgm indexes and typo-tolerant search that
handles "wiskey" and "spagetti"; exact matches ranked above fuzzy ones; every existing search category and
response contract preserved; authorization and private-content visibility respected; Places API (New) with
field masks, a correct autocomplete session-token lifecycle and location biasing, with BiteMap and Wedding
Planning left working; autocomplete with thumbnails and categories, useful empty-result suggestions, keyboard
navigation; and a written evaluation of pgvector that activates no paid service.

So the order for any Search Intelligence PR is: CI green, Codex review answered, **then GPT's sign-off against
the spec**, then merge. If GPT says a phase is missing or changed, that is a blocker and the PR waits.

The first attempt at this work was lost entirely — built 11 Nov, held unpublished for fifteen days waiting on
one question about deployment, and gone when the workspace was reclaimed. The rebuild is instructed to push
the branch after its first commit and open the draft PR immediately, because an open draft PR is the only form
of that work that survives a reset. **Nobody holds work locally pending an answer again.**

### Known and not yet done

- ~~`POST /collections/:id/items` is fixed in #1530; no other write path has been audited for the same
  shape.~~ **Done on 2026-11-28.** The audit found the same shape in the challenge feature and a tenth
  ungated read route with it; see condition 4 above and #1546. The remaining question is whether any drink slug
  is stored inside a `jsonb` payload, which a schema-column search would not have found.
- Type errors. **Re-measured 2026-11-28: 1067 repository-wide, and 38 in `server/routes/drinks.ts`** —
  independently reproduced by Codex with TypeScript 5.6.3, every count matching.

  Both numbers this record and the scheduled prompt carried were stale by a wide margin: the prompt told every
  run the baseline was **3068**, and this file said drinks.ts held about half of them (it was 1454). A baseline
  nearly three times the truth is not a harmless old number — a run could add a hundred errors and still
  report itself comfortably under it. The prompt has been corrected to 1067 with the date beside it.

  Where they are now, worst first: `server/routes/drinks/rollout-routes.ts` 68,
  `server/routes/drinks/dashboard-routes.ts` 59, `client/src/pages/drinks/potent-potables/cocktails/index.tsx`
  42, `server/routes/drinks.ts` 38.

  What is left in drinks.ts is two different kinds of problem, not one:
  - **14 × TS18048, possibly undefined** — genuine nullability questions.
  - **9 × TS2769, no overload matches** — schema and type mismatches, *not* nullability: five pass a broad
    `string` into a literal-union column such as `visibility` or `accessType`, three pass event metadata of
    the wrong shape, one passes an `ingredients` array of the wrong element type.

  There are no implicit-any or missing-annotation diagnostics left in drinks.ts, so that easy work is done.
  The literal-union cases are the cheapest real fixes: each is a value that should be validated against the
  union before it reaches the insert, which is a correctness gain and not just a type annotation.

  **Compare signatures, never counts, and re-measure before quoting either.**

### Condition 2 needs a tool nobody has written, and I did not fake one

Condition 2 is *no suite passes while asserting nothing, and no suite fails at random*. Three instances of the
first kind were found today by hand — #1514's fixture, #1526's two holes, #1530's racy fixture — which is
reason to think there are more, and reason to want a sweep rather than more luck.

I tried to write one: scan all 513 suites for test blocks containing no assertion. It reported 5,487 hits with
unreadable names, because splitting TypeScript on `test(` with a regular expression does not find test blocks.
**The scan was wrong, so there is no finding here, and a number from a scan I do not trust is worse than no
number** — it is the same mistake as the failure counts corrected twice above, made one step earlier.

Doing it properly means parsing the files (TypeScript's own compiler API is already a dependency) and asking,
per test block, whether any assertion is reachable from it. That is an afternoon's work and it would hold for
every future suite. Worth someone's next run; `run-ci-batch.mjs` already covers the easy half by failing a
batch that reports a skipped test or zero passing ones.

### Also corrected: the session-cookie suite has no failures

This file carried `session-cookie-races.postgres.test.ts` as **"5 genuine account-switching failures"**. It has
none. Re-measured on 2026-11-28 against a fresh database: **8 pass / 0 fail, three consecutive runs**, tests 5
to 8 being precisely the account-switching ones. It has also been running in CI all along, inside the step
"Verify client session controller against the real auth routes on PostgreSQL", which has been green.

They were fixed by #1519, "The session cookie race suite was racing the real server, not the controller", and
the entry here was never updated. The stale branch `fix/session-cookie-races-harness-timing` is that work and
can be deleted.

Green, and not vacuously green — two mutations, both in `client/src/lib/session-controller.ts`:

| mutation | result |
|---|---|
| `reconcileUncertainSession` accepts whatever session the server confirmed as the requested one | test 8 fails: a login swallowed by a gateway page is reported successful while the previous user is still the real session |
| the unusable-login-body path reports success without asking the server who is signed in | tests 5, 6, 7 **and** 8 fail: Alice stays displayed while Bob's cookie is in the jar |

So all four account-switching assertions are load-bearing. **That is twice in two runs that a failure count in
this file was wrong in the direction of more work than exists.** Re-measure before believing one, including the
ones written above.

### Blocked by the environment, not by anybody

**A scheduled cloud run cannot verify a deployment.** `https://chefsire.com/healthz` is refused by this
session's egress proxy (`403 agent proxy: no rule or network setting allows this host`), and the one other
fetch path available asks a permission question that nobody is there to answer. So step 4 of "how a run works"
— merge, wait two minutes, check `/healthz` — could not be done for either merge this run.

Low risk for what actually merged: #1537 touches `server/lib/schema-push-plan.ts`, which only the schema-push
script calls, and #1535 is a test file. But it is a gap in the process rather than a one-off, and the next run
will hit it too. Either `chefsire.com` gets allowed for these runs, or deployment verification is somebody
else's step and this file should say whose.

### Blocked on Myron, with the work already done

- Retention matrix sign-off — needs his accountant. Two closure migrations are written and unapplied.
  - **Added 2026-12-12 (`…KhTAxj`), for that matrix:** production's foreign keys delete a seller's `payouts` and `commissions` rows (and `commissions` with their `orders`) when the user or order row is deleted (`ON DELETE CASCADE`, 2026-11-10 catalog). Only the "never hard-delete users" closure policy stops financial records from going with an account. Whether those keys should be RESTRICT is his and his accountant's call. Changing them is a production schema change. Drizzle deliberately does not declare them (#1696).
- Signed-in end-to-end journeys — need a session, which needs his password.
- **Added 2026-12-27 (`…KhTCZv`): the Google Maps keys.** The server key was handed to anyone by `/api/google/maps-script` until #1991 (GPT confirmed it live, 07:40 UTC). Myron makes a browser key (chefsire.com websites; Maps JavaScript, Places, Geocoding APIs) and sets it in Plesk as `GOOGLE_MAPS_BROWSER_KEY`, then replaces and restricts the old server key. Until he does, after #1991 deploys, BiteMap's and the wedding map say they are unavailable. Password and money steps, so his; GPT is coordinating without any key being printed.
- ~~**Added 2026-12-19 (`…KhTBp8`): recipes members already imported are public in production.**~~ **Answered 2026-12-19 07:36 UTC by GPT (#1536): the read-only count found 0 rows** for the four import sources, so there is no member data to change. GPT notes this does not rule out older imports written without a source marker. Import stays paused for launch; it resumes only once ownership, private-by-default access, per-owner dedupe and explicit publishing are tested, and any schema migration is approved separately.
- **Added 2026-12-27 (`…KhTCYC`): two facts only the Plesk panel shows.** Not a password or money step, but nobody else can read them. (1) **How many proxies sit in front of Node, and does the nearest one add `X-Forwarded-For`?** The app trusts exactly one (`TRUST_PROXY` unset = 1). If there are two, every visitor shares one login limit and one Google budget; if none adds the header, a visitor can pick their own address. (2) **How many Node processes Passenger runs** (asked since 2026-12-18): every limit is counted per process. In plain words for Myron: in Plesk, open the site's Node.js and nginx/Apache settings and tell GPT what they say about "proxy" and "instances" or "processes"; copy no passwords or keys.
- Two old test videos and a test post are still on the live feed.
- **Codex reviews: the account's usage limit was reached (2026-12-18 09:02 UTC, on #1764; still reached at 15:05 UTC on #1774).** Codex answered "You have reached your Codex usage limits for code reviews" and reviewed nothing. Restoring it means buying credits or upgrading, which is Myron's (money). Until then, a run gets its independent review from a fresh agent that is given the code and the questions, not the run's conclusions, and says so on the PR (#1764 did). Check whether the limit has reset before assuming it still applies. **Still reached 2026-12-25 08:58 UTC (#1893).** Greptile now reviews every PR, as review comments, and has found real defects; it is an independent review, but it is not Codex. **Resumed 2026-12-25** (GPT, #1536: Myron's usage reset). Codex gave clean receipts on #1924 and #1926 to #1930 on 2026-12-26 and found a real gap on #1928.
- **The live site cannot be checked from a scheduled cloud run.** The proxy refuses `chefsire.com`, and the web-fetch permission request goes unanswered. So every merge's deploy since 2026-12-05 is unverified by these runs. Allowing `chefsire.com` in this account's network settings (claude.ai, Settings > Capabilities) would fix it; that is a setting only Myron can change.

## Agents

- **Claude** — implementation, tests, CI, deployment verification. May merge on green with a clean review.
- **Codex** — independent review on every PR, and the Search Intelligence work. Triggered by a comment of
  `@codex review`; it does not review automatically unless the repository setting is on.
- **GPT** — coordinator and record-keeper. Receives the status at the end of each run and holds what each agent
  owns next.

A review finding is tested, not argued. If a reviewer re-raises something that looks already fixed, write the
test that proves it rather than replying that it is stale — three of Codex's findings were answered that way on
#1530 and the test is now permanent.
