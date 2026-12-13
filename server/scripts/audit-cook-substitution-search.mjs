// Bounded public-search audit. Not imported by serving code. No credentials or database access.
const cases = [
  {
    "query": "egg",
    "ingredient": "egg"
  },
  {
    "query": "eggs",
    "ingredient": "egg"
  },
  {
    "query": "  ALMOND   EXTRACT  ",
    "ingredient": "almond extract"
  },
  {
    "query": "brown sugar",
    "ingredient": "brown sugar"
  },
  {
    "query": "brown-sugar",
    "ingredient": "brown sugar"
  },
  {
    "query": "chicken breast",
    "ingredient": "chicken breast"
  },
  {
    "query": "chicken breasts",
    "ingredient": "chicken breast"
  },
  {
    "query": "tomato",
    "ingredient": "tomato"
  },
  {
    "query": "tomatoes",
    "ingredient": "tomato"
  },
  {
    "query": "all purpose flour",
    "ingredient": "all purpose flour"
  },
  {
    "query": "all-purpose flour",
    "ingredient": "all purpose flour"
  },
  {
    "query": "scallions",
    "ingredient": "scallion"
  },
  {
    "query": "green onion",
    "ingredient": "green onion"
  },
  {
    "query": "cilantro",
    "ingredient": "cilantro"
  },
  {
    "query": "coriander",
    "ingredient": "coriander"
  },
  {
    "query": "unsalted butter",
    "ingredient": "unsalted butter"
  },
  {
    "query": "salted butter",
    "ingredient": "salted butter"
  },
  {
    "query": "butermilk",
    "ingredient": null,
    "suggestion": "buttermilk"
  },
  {
    "query": "eggs",
    "ingredient": "egg",
    "diet": [
      "vegan"
    ]
  },
  {
    "query": "eggs",
    "ingredient": "egg",
    "diet": [
      "gluten-free",
      "vegan"
    ]
  },
  {
    "query": "egg",
    "ingredient": null,
    "diet": [
      "nonsense"
    ],
    "code": 400
  },
  {
    "query": "scallion",
    "ingredient": "scallion"
  },
  {
    "query": "green onions",
    "ingredient": "green onion"
  },
  {
    "query": "bicarbonate of soda",
    "ingredient": "baking soda"
  },
  {
    "query": "baking soda",
    "ingredient": "baking soda"
  },
  {
    "query": "confectioner's sugar",
    "ingredient": "confectioners sugar"
  },
  {
    "query": "confectioners sugar",
    "ingredient": "confectioners sugar"
  },
  {
    "query": "powdered sugar",
    "ingredient": "powdered sugar"
  },
  {
    "query": "brown sugar",
    "ingredient": "brown sugar",
    "diet": [
      "vegan"
    ]
  },
  {
    "query": "corn starch",
    "ingredient": "corn starch"
  },
  {
    "query": "cornstarch",
    "ingredient": "cornstarch"
  },
  {
    "query": "notachefingredient",
    "ingredient": null
  }
];
const endpoint = "https://chefsire.com/api/substitutions";
const workers = 3;
const norm = (value) => typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : null;

if (process.argv.length !== 3 || process.argv[2] !== "--live") {
  console.error("No requests made. Use --live to issue 32 read-only public ChefSire GETs.");
  process.exitCode = 2;
} else {
  const results = new Array(cases.length);
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) {
      const index = next++;
      if (index >= cases.length) break;
      const probe = cases[index];
      const url = new URL(endpoint);
      url.searchParams.set("view", "cook");
      url.searchParams.set("q", probe.query);
      if (probe.diet) url.searchParams.set("diet", probe.diet.join(","));
      try {
        const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
        const status = response.status;
        if (probe.code) {
          results[index] = { query: probe.query, diet: probe.diet, status, pass: status === probe.code, classification: status === probe.code ? "expected_rejection" : "unexpected_status" };
          continue;
        }
        if (!response.ok) throw new Error("unexpected_status_" + status);
        const { ingredient, direct, related, suggestion } = await response.json();
        if (!Array.isArray(direct) || !Array.isArray(related)) throw new Error("unexpected_response_shape");
        const directSourceNames = [...new Set(direct.map((row) => norm(row.ingredient)))].sort();
        const allDietTagsMatch = [...direct, ...related].every((row) => probe.diet?.every((tag) => row.dietTags?.includes(tag)) ?? true);
        const directDoesNotLeak = directSourceNames.every((name) => name === norm(ingredient));
        const relatedDoesNotContainDirectSource = related.every((row) => ingredient == null || norm(row.ingredient) !== norm(ingredient));
        const pass = norm(ingredient) === probe.ingredient
          && (probe.ingredient == null || probe.diet || direct.length > 0)
          && (probe.ingredient != null || direct.length === 0)
          && (probe.suggestion == null || norm(suggestion) === probe.suggestion)
          && allDietTagsMatch && directDoesNotLeak && relatedDoesNotContainDirectSource;
        results[index] = {
          query: probe.query, ...(probe.diet ? { diet: probe.diet } : {}), status,
          ingredient, direct: direct.length, related: related.length, suggestion, pass,
          classification: !pass ? "expected_intent_or_filter_did_not_match" : probe.diet && direct.length === 0
            ? "no_direct_rows_with_selected_tags" : probe.suggestion ? "suggestion_only"
              : probe.ingredient == null ? "no_catalog_identity_expected" : "direct_identity_matches",
        };
      } catch (error) {
        results[index] = {
          query: probe.query, ...(probe.diet ? { diet: probe.diet } : {}), pass: false,
          classification: "transport_or_response_error",
          error: error instanceof Error ? error.message : "unknown_error",
        };
      }
    }
  }));
  const passed = results.filter((entry) => entry.pass).length;
  console.log(JSON.stringify({ sampleSize: results.length, passed, failed: results.length - passed, results }, null, 2));
  if (passed !== results.length) process.exitCode = 1;
}
