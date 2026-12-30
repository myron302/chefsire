import assert from "node:assert/strict";
import test from "node:test";
import { dedupeCookRows, escapeCookLike, normalizeCookIngredient, cookIngredientFallback, parseCookDietTags, suggestCookIngredient, reviewedCookDisplayLabel } from "./substitution-cook-search.ts";

test("cook inputs normalize text, keep LIKE metacharacters literal, and validate multi-tag filters", () => {
  assert.equal(normalizeCookIngredient("  Almond   EXTRACT "), "almond extract");
  assert.equal(escapeCookLike("10%_\\milk"), "10\\%\\_\\\\milk");
  assert.deepEqual(parseCookDietTags("vegan,dairy-free,vegan"), ["vegan", "dairy-free"]);
  assert.deepEqual(parseCookDietTags(undefined), []);
  assert.equal(parseCookDietTags(["vegan"]), null);
  assert.equal(parseCookDietTags("vegan,safe"), null);
});

test("reviewed spellings and plurals preserve varieties, forms and product qualifiers", () => {
  for (const [alias, canonical] of [
    ["blueberries", "blueberry"],
    ["blackberries", "blackberry"],
    ["boysenberries", "boysenberry"],
    ["cape gooseberries", "cape gooseberry"],
    ["gooseberries", "gooseberry"],
    ["chives", "chive"],
    ["dried cherries", "dried cherry"],
    ["cloudberries", "cloudberry"],
    ["octopus", "octopu"],
    ["punt e mes", "punt è me"],
    ["maggi seasoning", "maggi s seasoning sauce"],
    ["paneer", "panir"],
    ["pont-l'évêque", "pont l evêque"],
    ["fourme d'ambert", "fourme d ambert"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(alias)), canonical, alias);
  for (const input of [
    "fresh blueberries",
    "dried blueberries",
    "blackberry syrup",
    "frozen boysenberries",
    "fresh gooseberries",
    "dried gooseberries",
    "chopped fresh chives",
    "chopped fresh chervil",
    "sour cherries",
    "fresh cherries",
    "canned octopus",
    "aged paneer",
    "Maggi chicken seasoning",
    "aged Pont-l’Évêque",
  ]) {
    const normalized = normalizeCookIngredient(input);
    assert.equal(cookIngredientFallback(normalized), normalized, input);
  }
  assert.equal(cookIngredientFallback(normalizeCookIngredient("Pont‑l’Évêque")), "pont l evêque");
});

test("six named accent variants keep catalog lookalikes separate", () => {
  for (const [alias, canonical] of [
    ["bearnaise sauce", "béarnaise sauce"],
    ["bechamel", "béchamel"],
    ["acai", "açai"],
    ["açaí", "açai"],
    ["benedictine", "bénédictine"],
    ["carre de l'est", "carré de l est"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), canonical, alias);
  assert.equal(cookIngredientFallback("carre de l’est"), "carré de l est");
  for (const query of ["bernaise sauce", "mornay sauce", "acai powder", "acai juice", "bénédictine and brandy sauce", "bleu de chevre", "cachaca", "carré de l est pasteurized"]) {
    assert.equal(cookIngredientFallback(query), query);
  }
});

test("the two bare mushroom labels do not include dried or different mushroom forms", () => {
  for (const [query, label] of [["porcini mushroom", "porcini"], ["morel mushroom", "morel"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query)), label, query);
  }
  for (const query of ["dried porcini", "dried porcini mushroom", "dried morel", "dried morel mushroom", "king oyster mushroom", "lion’s mane mushroom", "lion's mane mushroom", "fresh porcini", "fresh morel"]) {
    const normalized = normalizeCookIngredient(query);
    assert.equal(cookIngredientFallback(normalized), normalized, query);
  }
});

test("one-edit suggestions are bounded and ambiguous matches are never selected automatically", () => {
  assert.equal(suggestCookIngredient("butermilk", ["buttermilk", "butter"]), "buttermilk");
  assert.equal(suggestCookIngredient("miirn", ["mirin"]), "mirin");
  assert.equal(suggestCookIngredient("salt", ["salty"]), null);
  assert.equal(suggestCookIngredient("flur", ["flour"]), null);
  assert.equal(suggestCookIngredient("butte", ["butter", "buttes"]), null);
  assert.equal(suggestCookIngredient("butermilk", [...Array(100).fill("buttercream"), "buttermilk"]), null);
});

test("visible duplicate identity does not collapse different amounts, preparation, context or safety tags", () => {
  const base = {
    id: "first", ingredient: "Miso", text: "Soy sauce", context: "General", ratio: null,
    components: [{ item: "soy sauce", unit: "tsp" }], method: {},
    dietTags: ["vegetarian", "vegan"], allergenFlags: ["soy"],
  };
  const copy = { ...base, ingredient: "miso", id: "copy", ratio: "", components: [{ unit: "tsp", item: "soy sauce" }], dietTags: ["vegan", "vegetarian"] };
  assert.deepEqual(dedupeCookRows([
    base, copy,
    { ...base, id: "ratio", ratio: "1 tsp per 1 tbsp" },
    { ...base, id: "method", method: { action: "stir" } },
    { ...base, id: "context", context: "Soup" },
    { ...base, id: "tag", allergenFlags: [] },
    { ...base, id: "amount", components: [{ ...base.components[0], amount: 1 }] },
  ]).map((row) => row.id), ["first", "ratio", "method", "context", "tag", "amount"]);
});

test("reviewed cook-input variants are bounded, and protected qualifiers are not stripped", () => {
  assert.equal(cookIngredientFallback("all‑purpose flour"), "all purpose flour");
  assert.equal(cookIngredientFallback("confectioner’s sugar"), "confectioners sugar");
  assert.equal(cookIngredientFallback("bicarbonate of soda"), "baking soda");
  assert.equal(cookIngredientFallback("tomatillos"), "tomatillo");
  assert.equal(cookIngredientFallback(normalizeCookIngredient("  JUTE   LEAVES ")), "jute leaf");
  assert.equal(cookIngredientFallback(normalizeCookIngredient("  Amaranth   Leaves ")), "amaranth leaf");
  assert.equal(cookIngredientFallback("dried apples"), "dried apple");
  assert.equal(cookIngredientFallback("tortilla chips"), "tortilla chip");
  assert.equal(cookIngredientFallback(normalizeCookIngredient(" RIPE  BAEL FRUIT ")), "bael fruit");
  for (const [display, legacy] of [
    ["Molasses", "molass"], ["Blackstrap molasses", "blackstrap molass"],
    ["Pomegranate molasses", "pomegranate molass"], ["Sorghum molasses", "sorghum molass"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(`  ${display.toUpperCase()}  `)), legacy);
    assert.equal(reviewedCookDisplayLabel(legacy), display);
    assert.equal(cookIngredientFallback("sorghum syrup"), "sorghum molass");
    assert.equal(reviewedCookDisplayLabel(normalizeCookIngredient(display)), null);
  }
  for (const input of [
    "molass", "light molasses", "molasses powder", "pomegranate molasses syrup", "molasses sugar",
    "coriander", "cilantro", "salted butter", "unsalted butter", "green onion", "scallion", "baking powder",
    "unripe bael fruit", "very ripe bael fruit", "ripe bael fruit pulp",
    "green tomatillos", "lime tortilla chips", "fresh tuna", "canned tuna", "dried jute leaves", "jute leaves powder", "dried amaranth leaves", "amaranth seeds", "fresh apples",
    "corn starch", "cornstarch", "chicken breast cooked", "tomatoes sun dried", "egg whites", "constructor", "__proto__",
  ]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});

test("verified catalog spellings return a bounded fallback without stripping qualifiers", () => {
  for (const q of ["kiwi berries", "kiwiberries", "kiwiberry", "kiwi berry"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q.toUpperCase())), "baby kiwifruit");
  }
  for (const input of ["kiwi", "gold kiwi", "fuzzy kiwifruit", "dried kiwi berries", "arctic kiwiberry", "single acting baking powder", "raw sesame seeds", "black sesame seeds", "fresh currants", "sweet red onions", "sour cream potato chips", "dried longans", "canned rambutans"]) {
    assert.equal(cookIngredientFallback(input), input);
  }
  for (const [input, canonical] of [
      ["double acting baking powder", "baking powder double acting"],
      ["sweet onions", "sweet onion"],
      ["dried currants", "dried currant"],
      ["rice crackers", "rice cracker"],
      ["potato chips", "potato chip"],
      ["sesame seeds", "sesame seed"],
      ["longans", "longan"],
      ["rambutans", "rambutan"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(input.toUpperCase())), canonical);
  }
  const verified = [
    ["clams", "clam"],
    ["cockles", "cockle"],
    ["corn chips", "corn chip"],
    ["crackers", "cracker"],
    ["cranberries", "cranberry"],
    ["dragees", "dragee"],
    ["dried cranberries", "dried cranberry"],
    ["dublin bay prawns", "dublin bay prawn"],
    ["frankfurters", "frankfurter"],
    ["mahi-mahi", "mahi mahi"],
    ["maroilles", "maroille"],
    ["mussels", "mussel"],
    ["nonpareils", "nonpareil"],
    ["oysters", "oyster"],
    ["peaches", "peach"],
    ["periwinkles", "periwinkle"],
    ["pilchards", "pilchard"],
    ["raisins", "raisin"],
    ["sardines", "sardine"],
  ] as const;
  for (const [input, catalogName] of verified) {
    assert.equal(cookIngredientFallback(input), catalogName, input);
  }
  for (const input of ["canned clams", "smoked oysters", "dried peaches", "fresh cranberries",
    "chocolate corn chips", "canned sardines", "seedless raisins", "mahi fillets"]) {
    assert.equal(cookIngredientFallback(input), input, input);
  }
});


test("five printed-label Cook aliases keep fresh, dried, ground, and cured forms separate", () => {
  const spellings = [
    ["osetra caviar", "ossetra caviar"],
    ["harusame noodle", "harusame"],
    ["dried chile de árbol", "chile de árbol dried"],
    ["dried pequin chile", "pequin pepper dried"],
    ["fresh habanero pepper", "habanero fresh"],
  ] as const;
  for (const [query, label] of spellings) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query)), label, query);
  }
  const untouched = [
    "wild osetra caviar", "smoked osetra caviar", "dried harusame noodle",
    "fresh chile de árbol", "chile de árbol powder", "fresh pequin chile", "dried pequin powder",
    "habanero pepper", "dried habanero pepper", "roasted habanero pepper",
  ];
  for (const raw of untouched) {
    const query = normalizeCookIngredient(raw);
    assert.equal(cookIngredientFallback(query), query, raw);
  }
});


test("black-eyed pea punctuation and plural variants preserve neighboring forms", () => {
  for (const q of ["black-eyed pea", "black eyed peas", "black-eyed peas"]) assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), "black eyed pea", q);
  for (const q of ["cowpea", "yellow eye bean", "canned black-eyed peas", "dried black-eyed pea", "black eyed pea dried"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), q);
  }
});

test("Cook recognizes frisée and macaroons without folding other forms", () => {
  assert.equal(cookIngredientFallback(normalizeCookIngredient(" FRISÉE ")), "frisee");
  assert.equal(cookIngredientFallback(normalizeCookIngredient(" MACAROONS ")), "macaroon");
  for (const q of ["friselle", "fnsee", "curly endive", "fresh frisée", "macaron", "coconut macaroons", "macaron shells"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook recognizes only the reviewed crème fraîche spellings", () => {
  for (const q of [" CRÈME  FRAÎCHE ", "crème fraiche", "creme fraîche", "cre\u0300me frai\u0302che"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), "creme fraiche");
  }
  for (const q of ["cream", "fresh cream", "sour cream", "reduced-fat crème fraîche", "crème fraîche powder", "chocolate creme fraiche"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), q);
  }
});


test("Cook restores four reviewed missing-accent spellings without blanket folding", () => {
  for (const [alias, canonical] of [
    ["beurre manie", "beurre manié"],
    ["jagermeister", "jägermeister"],
    ["pate", "pâté"],
    ["rondele", "rondelé"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), canonical, alias);
    assert.equal(cookIngredientFallback(canonical), canonical, canonical);
  }
  for (const separate of ["compound butter", "jägermeister cold brew", "mushroom pate", "rondele garlic and herbs", "creme brulee"]) {
    assert.equal(cookIngredientFallback(separate), separate, separate);
  }
});


test("Cook recognizes the three reviewed donut spellings without folding product forms", () => {
  for (const q of ["donuts", "doughnut", "doughnuts"]) assert.equal(cookIngredientFallback(q), "donut");
  for (const q of ["donut hole", "doughnut holes", "cake doughnut", "donut batter", "glazed doughnut"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});


test("Cook recognizes only reviewed legume plurals without stripping preparation qualifiers", () => {
  const reviewed = [["refried beans", "refried bean"], ["black beans", "black bean"], ["pinto beans", "pinto bean"], ["navy beans", "navy bean"], ["chickpeas", "chickpea"], ["mung beans", "mung bean"], ["green lentils", "green lentil"], ["adzuki beans", "adzuki bean"]];
  for (const [query, canonical] of reviewed) assert.equal(cookIngredientFallback(query), canonical);
  for (const q of ["split peas", "canned chickpeas", "dried navy beans", "black bean sauce", "refried black beans", "green lentil flour", "mung bean sprouts"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook recognizes only the reviewed Landjäger, aioli and crêpe spellings", () => {
  assert.equal(cookIngredientFallback("aïoli"), "aioli");
  for (const q of ["crêpe", "crêpes", "crepes"]) assert.equal(cookIngredientFallback(q), "crepe");
  for (const q of ["landjäger", "landjaeger", "landjager"]) assert.equal(cookIngredientFallback(q), "landjager");
  for (const q of ["smoked landjäger", "fresh landjaeger", "thüringer", "länderjäger", "garlic aïoli", "buckwheat crêpes"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook accepts four exact plain cheese name variants without stripping qualifiers", () => {
  for (const name of ["sbrinz", "saanen", "emmental", "grana padano"]) {
    assert.equal(cookIngredientFallback(name + " cheese"), name);
  }
  for (const q of ["aged sbrinz cheese", "grated grana padano cheese", "taleggio cheese", "gouda cheese"]) {
    assert.equal(cookIngredientFallback(q), q, q);
  }
});

test("Cook accepts two exact half-and-half spellings without folding cream or fat-free forms", () => {
  for (const q of ["  Half   AND   half ", "Half & half"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), "half-and-half");
  }
  for (const q of ["half and half cream", "fat-free half and half", "fat-free half & half", "double cream"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook resolves four reviewed plurals without folding other fruit or alliums", () => {
  for (const [q, owner] of [["quinces", "quince"], ["granny smith apples", "granny smith apple"],
    ["pippin apples", "pippin apple"], ["ramps", "ramp"]]) {
    assert.equal(cookIngredientFallback(q), owner);
  }
  for (const q of ["quince paste", "cooked quinces", "green apples", "pickled ramps", "wild leeks"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook accepts four exact vegetable and pantry plurals without folding qualifiers", () => {
  for (const [q, owner] of [["parsnips", "parsnip"], ["potatoes", "potato"],
    ["sweet potatoes", "sweet potato"], ["poppy seeds", "poppy seed"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), owner);
  }
  assert.equal(cookIngredientFallback("potato chips"), "potato chip");
  for (const q of ["potato flour", "mashed potatoes", "sweet potato flour",
    "candied sweet potatoes", "white poppy seeds", "pickled parsnips"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook resolves seven exact pantry and produce plurals without conflating variant forms", () => {
  for (const [q, owner] of [["pawpaws", "pawpaw"], ["papayas", "papaya"], ["pine nuts", "pine nut"], ["pumpkin seeds", "pumpkin seed"], ["lupini beans", "lupini bean"], ["cannellini beans", "cannellini bean"], ["pork rinds", "pork rind"]]) {
    assert.equal(cookIngredientFallback(q), owner);
  }
  for (const q of ["papaw", "papaws", "dried lupini beans", "salted pumpkin seeds", "toasted pine nuts",
    "fried pork rinds", "papaya purée"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook accepts twelve exact vegetable plurals and leaves prepared forms separate", () => {
  for (const [q, owner] of [["turnips", "turnip"], ["rutabagas", "rutabaga"], ["beets", "beet"], ["beetroots", "beetroot"], ["daikon radishes", "daikon radish"], ["radishes", "radish"], ["celery roots", "celery root"], ["collard greens", "collard green"], ["mustard greens", "mustard green"], ["water chestnuts", "water chestnut"], ["cucumbers", "cucumber"], ["pickling cucumbers", "pickling cucumber"]]) {
    assert.equal(cookIngredientFallback(q), owner);
  }
  assert.equal(cookIngredientFallback("turnip greens"), "turnip green");
  for (const q of ["pickled beets", "beet greens", "daikon powder", "canned water chestnuts", "water chestnut flour", "english cucumber", "pickled cucumbers"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook recognizes three printed mape names without broadening ordinary chestnuts", () => {
  for (const [q, owner] of [["tahitian chestnut", "mape"], ["polynesian chestnut", "mape"], ["fiji chestnut", "mape"], ["chestnuts", "chestnut"]]) {
    assert.equal(cookIngredientFallback(q), owner);
  }
  assert.equal(cookIngredientFallback("water chestnuts"), "water chestnut");
  for (const q of ["shelled mape", "italian chestnuts", "roasted chestnuts", "tahitian chestnut flour", "masticha"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook keeps collards and literal breadcrumb labels scoped", () => {
  for (const [q, owner] of [["collards", "collard green"], ["breadcrumbs", "breadcrumb"], ["bread crumbs", "bread crumb"], ["dry breadcrumbs", "dry breadcrumb"], ["plain breadcrumbs", "plain breadcrumb"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), owner);
  }
  for (const q of ["fresh collards", "plain dry bread crumbs", "seasoned breadcrumbs", "panko breadcrumbs", "fresh breadcrumbs", "dried breadcrumbs", "dried apricots"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("Cook accepts only three reviewed Mahon query spellings", () => {
  for (const q of ["MAHÓN", "mahon cheese", "  MaHóN   Cheese "]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), "mahon", q);
  }
  for (const q of ["mahón-menorca", "mahon menorca", "mahón artesano", "aged mahón", "mature mahón cheese", "beaufort cheese", "bleu de chèvre"]) assert.equal(cookIngredientFallback(q), q, q);
});

test("Cook accepts four verified produce and pantry plurals without removing qualifiers", () => {
  for (const [q, owner] of [["almonds", "almond"], ["capulin cherries", "capulin cherry"], ["huauzontles", "huauzontle"], ["pink peppercorns", "pink peppercorn"]]) assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), owner, q);
  for (const q of ["capulín cherries", "acerola", "jamaican cherry", "shelled almonds", "almond flour", "budding quinoa greens", "ground pink peppercorns", "green peppercorns", "mixed peppercorns"]) assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), q);
});

test("Cook accepts literal bilberries without replacing other berry names or qualifiers", () => {
  assert.equal(cookIngredientFallback(normalizeCookIngredient("Bilberries")), "bilberry");
  for (const q of ["blaeberry", "whinberry", "whortleberry", "wild bilberry", "dried bilberry", "frozen bilberries", "huckleberry", "blueberry"]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), q);
  }
});

test("ladyfinger spellings and the exact Licor 43 mark preserve product qualifiers", () => {
  for (const [query, expected] of [
    ["Ladyfingers", "ladyfinger"], ["lady finger", "ladyfinger"],
    ["lady fingers", "ladyfinger"], [" LICOR  43® ", "licor 43"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(query)), expected, query);
  for (const input of ["gluten-free ladyfingers", "savory lady fingers", "licor 43 horchata", "licor 43 horchata®", "licor 43 original"]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});

test("Cook accepts the exact hyphenated quick-cooking tapioca name", () => {
  assert.equal(cookIngredientFallback(normalizeCookIngredient(" Quick-Cooking Tapioca ")), "quick cooking tapioca");
  for (const input of ["quick-cooking pearl tapioca", "quick-cooking tapioca flour", "instant tapioca", "tapioca pearls"]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});

test("five reviewed catalog spelling gaps use exact aliases without widening qualifiers", () => {
  for (const [input, expected] of [
    ["dragées", "dragee"],
    ["cornflake crumbs", "cornflake crumb"],
    ["fennel seeds", "fennel seed"],
    ["lima beans", "lima bean"],
    ["lingonberries", "lingonberry"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(input)), expected, input);
  for (const input of ["chocolate dragées", "frosted cornflake crumbs", "ground fennel seeds",
    "fresh lima beans", "dried lima beans", "frozen lingonberries", "lingonberry preserves"]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});

test("reviewed pantry spellings do not collapse ingredient forms or varieties", () => {
  const pairs = [
    ["extra-virgin olive oil", "extra virgin olive oil"],
    ["red-wine vinegar", "red wine vinegar"],
    ["white-wine vinegar", "white wine vinegar"],
    ["apple-cider vinegar", "apple cider vinegar"],
    ["rice-wine vinegar", "rice wine vinegar"],
    ["garbanzo beans", "garbanzo bean"],
    ["chili flakes", "chili flake"],
    ["red pepper flakes", "red pepper flake"],
    ["canned tomatoes", "canned tomato"],
    ["crushed tomatoes", "crushed tomato"],
    ["pears", "pear"],
    ["dried pears", "dried pear"],
    ["dried figs", "dried fig"],
    ["prunes", "prune"],
    ["raspberries", "raspberry"],
  ];
  for (const [q, owner] of pairs) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), owner, q);
    assert.equal(cookIngredientFallback(owner), owner);
    if (q.includes("-")) assert.equal(cookIngredientFallback(q.replace("-", "‑")), owner);
  }
  for (const q of ["olive oil", "virgin olive oil", "light olive oil", "red wine", "white wine",
    "wine vinegar", "seasoned rice vinegar", "balsamic vinegar", "cider vinegar", "dried chickpeas",
    "garbanzo bean flour", "korean chili flakes", "aleppo pepper flakes", "smoked red pepper flakes",
    "tomatoes canned in juice", "fire-roasted crushed tomatoes", "cornflour", "cornstarch",
    "potato starch", "potato flour", "crème de cacao", "creme de cacao", "dried asian pears", "fresh pears", "asian pears", "canned pears", "fresh figs", "pitted prunes", "black raspberries", "frozen raspberries"]) {
    assert.equal(cookIngredientFallback(q), q);
  }
});

test("literal quantity and use phrasing keeps the original qualified owner", () => {
  for (const [query, owner] of [
    ["all-purpose flour for thickening", "all-purpose flour (for thickening)"],
    ["fresh herbs", "herbs (fresh)"],
    ["one clove of garlic", "garlic (1 clove)"],
    ["1 clove garlic", "garlic (1 clove)"],
    ["beef or chicken broth", "broth (beef or chicken)"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(query)), owner);
  for (const query of ["two cloves of garlic", "dried herbs", "all-purpose flour for baking", "chicken broth", "beef broth"]) {
    assert.equal(cookIngredientFallback(query), query);
  }
});

test("literal alternate wording preserves ingredient form and qualifiers", () => {
  for (const [alias, canonical] of [
    ["thyme (fresh)", "fresh thyme"],
    ["thyme (dried)", "dried thyme"],
    ["basil (fresh)", "fresh basil"],
    ["basil (dried)", "dried basil"],
    ["yogurt (plain)", "plain yogurt"],
    ["evaporated milk (skim)", "evaporated skim milk"],
    ["whole-wheat pastry flour", "whole wheat pastry flour"],
    ["gluten-free flour", "gluten free flour"],
  ]) assert.equal(cookIngredientFallback(alias), canonical);
  for (const noAlias of ["basil (canned)", "thyme (ground)", "gluten-free pastry flour", "evaporated milk (whole)"]) {
    assert.equal(cookIngredientFallback(noAlias), noAlias);
  }
});


test("Dutch-process cocoa aliases keep the process qualifier and never claim natural cocoa", () => {
  for (const q of ["Dutch-process cocoa", "Dutch-process cocoa powder", "Dutch process cocoa powder",
    "  DUTCH‑PROCESS   COCOA   POWDER  "]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(q)), "dutch process cocoa");
  }
  for (const q of ["natural cocoa powder", "unsweetened cocoa powder", "cocoa powder",
    "black Dutch-process cocoa powder", "sweetened Dutch-process cocoa powder", "Dutch chocolate powder"]) {
    const normalized = normalizeCookIngredient(q);
    assert.equal(cookIngredientFallback(normalized), normalized, q);
  }
});


test("reviewed noodle phrases recover the same form without broad stemming", () => {
  for (const [alias, owner, qualified] of [
    ["lo mein", "lo mein noodle", "fried lo mein"],
    ["shanghai noodles", "shanghai noodle", "fresh shanghai noodles"],
    ["cellophane noodles", "cellophane noodle", "sweet potato cellophane noodles"],
    ["korean buckwheat noodles", "korean buckwheat noodle", "instant korean buckwheat noodles"],
    ["seaweed noodles", "seaweed noodle", "dried seaweed noodles"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
    assert.equal(cookIngredientFallback(qualified), qualified);
  }
  for (const untouched of ["noodles", "rice noodles", "ramen", "somen"]) {
    assert.equal(cookIngredientFallback(untouched), untouched);
  }
});

test("Cook spellings preserve ingredient qualifiers and only map reviewed inputs", () => {
  for (const [input, owner, qualified] of [
    ["yoghurt", "yogurt", "frozen yoghurt"],
    ["plain yoghurt", "plain yogurt", "dairy-free plain yoghurt"],
    ["greek yoghurt", "greek yogurt", "sweetened greek yoghurt"],
    ["corn meal", "cornmeal", "self-rising corn meal"],
    ["chick peas", "chickpea", "canned chick peas"],
    ["icing sugars", "icing sugar", "coloured icing sugars"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(input.toUpperCase())), owner, input);
    assert.equal(cookIngredientFallback(normalizeCookIngredient(qualified)), qualified);
  }
});


test("eight observed false-empty spellings resolve without generic rewriting", () => {
  for (const [query, owner] of [
    ["crème-fraîche", "creme fraiche"],
    ["gochu jang", "gochujang"],
    ["five-spice powder", "five spice powder"],
    ["creme de cassis", "crème de cassis"],
    ["sambal-oelek", "sambal oelek"],
    ["thai-basil", "thai basil"],
    ["semi-sweet chocolate", "semisweet chocolate"],
    ["sun dried tomatoes", "sun dried tomato"],
  ]) assert.equal(cookIngredientFallback(query), owner, query);
  for (const near of ["dry gochu jang", "low-fat crème-fraîche", "fresh thai-basil", "sambal badjak", "semi-sweet chocolate chips", "sun dried tomatoes in oil", "jalapenos", "5 spice powder", "creme de cacao", "cachaca"]) {
    assert.equal(cookIngredientFallback(near), near);
  }
});


test("reviewed possessives preserve milk species and baking versus brewing yeast", () => {
  for (const [query, owner] of [
    ["goat's milk", "goat s milk"],
    ["goat milk", "goat s milk"],
    ["cow's milk", "cow milk"],
    ["cow s milk", "cow milk"],
    ["baker's yeast", "baker s yeast"],
    ["bakers yeast", "baker s yeast"],
    ["brewer's yeast", "brewer s yeast"],
    ["brewers yeast", "brewer s yeast"],
  ]) assert.equal(cookIngredientFallback(query), owner, query);
  assert.equal(cookIngredientFallback("goat’s milk"), "goat s milk");
  assert.equal(cookIngredientFallback("brewer’s yeast"), "brewer s yeast");
  for (const near of ["goat milk powder", "sheep's milk", "cow's milk yogurt", "active dry baker's yeast", "nutritional brewer's yeast", "farmer's cheese spread", "farmers cheese"]) {
    assert.equal(cookIngredientFallback(near), near);
  }
});

test("Cook accepts exact loganberries and pummelo without folding neighboring fruits or forms", () => {
  for (const [input, canonical] of [["loganberries", "loganberry"], ["pummelo", "pomelo"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(`  ${input.toUpperCase()}  `)), canonical);
  }
  for (const input of ["loganberry jam", "frozen loganberries", "pummelos", "pummelo juice", "pomelo peel", "grapefruit"]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});


test("six exact aliases retain canonical precedence and do not strip preparation qualifiers", () => {
  for (const [alias, canonical] of [
    ["marionberries", "marionberry"],
    ["caraway seeds", "caraway seed"],
    ["cardoons", "cardoon"],
    ["candied cherries", "candied cherry"],
    ["cinnamon sticks", "cinnamon stick"],
    ["kirschwasser", "kirsch"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), canonical, alias);
    assert.equal(cookIngredientFallback(canonical), canonical);
  }
  for (const q of [
    "marionberry jam", "dried marionberries", "ground caraway seeds", "caraway seed oil",
    "chopped cardoons", "fresh candied cherries", "candied cherry peel",
    "ground cinnamon", "ground cinnamon sticks", "kirschwasser extract", "cherry liqueur",
  ]) assert.equal(cookIngredientFallback(q), q, q);
});

test("four literal search variants preserve ingredient form and qualifiers", () => {
  for (const [alias, canonical] of [
    ["spatzle", "spaetzle"],
    ["youngberries", "youngberry"],
    ["cheshire cheese", "cheshire"],
    ["graham crackers", "graham cracker"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), canonical, alias);
    assert.equal(cookIngredientFallback(canonical), canonical);
  }
  for (const q of [
    "fresh spatzle", "dried spaetzle", "youngberry jam", "frozen youngberries",
    "blue cheshire cheese", "cheshire blue", "chocolate graham crackers",
    "graham cracker crumbs", "crushed graham crackers", "whole wheat graham crackers",
  ]) assert.equal(cookIngredientFallback(q), q, q);
});

test("five literal ingredient inputs distinguish fruit and preparation qualifiers", () => {
  for (const [alias, canonical] of [
    ["lemongrass", "lemongras"],
    ["lemon grass", "lemongras"],
    ["pretzels", "pretzel"],
    ["prickly pears", "prickly pear"],
    ["gooseberries", "gooseberry"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), canonical, alias);
    assert.equal(cookIngredientFallback(canonical), canonical);
  }
  for (const q of [
    "lemongrass powder", "dried lemon grass", "lemongrass oil", "lemon balm",
    "hard pretzels", "soft pretzels", "pretzel crumbs", "prickly pear cactus",
    "prickly pear juice", "dried gooseberries",
  ]) assert.equal(cookIngredientFallback(q), q, q);
  assert.equal(cookIngredientFallback("cape gooseberries"), "cape gooseberry");
});

test("literal cheese, sausage and tomato variants preserve qualifiers", () => {
  for (const [query, owner] of [
    ["scamorze", "scamorza"],
    ["soujouk", "sujuk"],
    ["sundried tomato", "sun dried tomato"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of [
    "smoked scamorze", "scamorza affumicata", "soujouk paste",
    "turkish soujouk", "sundried tomato paste", "sundried tomato in oil",
    "sundried tomato powder", "fresh tomato", "yautia",
  ]) assert.equal(cookIngredientFallback(near), near, near);
});

test("five literal names preserve bread, cheese and vegetable qualifiers", () => {
  for (const [query, owner] of [
    ["challa", "challah"], ["hallah", "challah"],
    ["chaource", "chaource cheese"], ["chapatis", "chapati"],
    ["gai lan", "chinese broccoli"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of [
    "whole wheat challa", "vegan hallah", "raisin hallah",
    "aged chaource", "gluten-free chapatis", "chapati flour",
    "baby gai lan", "gai lan stems", "broccoli raab", "chinese celery", "leaf celery",
  ]) assert.equal(cookIngredientFallback(near), near, near);
});

test("literal hock, bread, herb and bean inputs preserve preparation", () => {
  for (const [query, owner] of [
    ["ham hocks", "ham hock"], ["swedish limpa", "limpa bread"],
    ["sawleaf herb", "culantro"], ["yard-long bean", "yard long bean"],
    ["yardlong bean", "yard long bean"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of [
    "smoked ham hocks", "fresh ham hocks", "smoked ham hock",
    "swedish limpa flour", "dried sawleaf herb", "cilantro",
    "yardlong bean pods", "yard-long bean seeds", "green bean",
    "hamburg parsley leaves", "yu choy", "choy sum",
  ]) assert.equal(cookIngredientFallback(near), near, near);
});


test("literal fruit, bread and sausage inputs preserve preparation", () => {
  for (const [query, owner] of [["blood oranges", "blood orange"], ["arepas", "arepa"], ["bialys", "bialy"], ["bolillos", "bolillo"], ["baloney", "bologna"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["blood orange juice", "blood oranges juice", "stuffed arepas", "fried arepas", "onion bialys", "bolillo rolls", "ring baloney", "smoked baloney", "mortadella", "orange extract", "celeriac", "jambon d ardennes"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("literal bread, lettuce and sausage variants preserve named qualifiers", () => {
  for (const [query, owner] of [["croutons", "crouton"], ["croustades", "croustade"], ["looseleaf lettuce", "leaf lettuce"], ["leberkase", "leberkäse"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["garlic croutons", "seasoned croutons", "homemade croutons", "potato croustades", "pastry croustades", "looseleaf lettuce seeds", "red leaf lettuce", "iceberg lettuce", "leberkase spread", "smoked leberkase", "liver cheese", "lebanon bologna", "french bordelaise sauce", "raspberry brandy"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("literal greens, berries, seasoning, bread, fruit and wrappers preserve forms", () => {
  for (const [query, owner] of [["kyona", "mizuna"], ["olallieberries", "olallieberry"], ["old bay", "old bay seasoning"], ["pocket bread", "pita bread"], ["pitaya", "dragon fruit"], ["dried plums", "prune"], ["rice paper wrappers", "rice paper"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["baby kyona", "cooked kyona", "olallieberry jam", "frozen olallieberries", "old bay hot sauce", "old bay garlic herb", "whole wheat pocket bread", "pocket bread chips", "yellow pitaya", "pitaya puree", "fresh plums", "dried plum powder", "spring roll wrappers", "rice paper sheets for crafts", "mochiko", "glutinous rice flour", "sweet rice flour", "rice flour", "myoga shoots", "pizza shell"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("literal aromatic bud, bread and root parsley inputs preserve preparation", () => {
  for (const [query, owner] of [["myoga", "miyoga"], ["scones", "scone"], ["turnip-rooted parsley", "parsley root"], ["hamburg parsley", "parsley root"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(query.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["myoga shoots", "myoga leaves", "wild ginger", "ginger root", "blueberry scones", "cheese scones", "gluten-free scones", "hamburg parsley leaves", "hamburg parsley seeds", "turnip-rooted parsley leaves", "flat leaf parsley", "fresh parsley", "parsley root powder", "turnip", "fresh cranberry beans", "craisins", "tef", "tempe", "rendered chicken fat"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("literal berries, biscuits, dill, cheese and liqueur inputs retain qualifiers", () => {
  for (const [alias, owner] of [["dewberries", "dewberry"], ["digestive biscuits", "digestive biscuit"], ["dill seeds", "dill seed"], ["farmer's cheese", "farmer cheese"], ["creme de cumin", "crème de cumin"], ["creme de fraise", "crème de fraise"], ["creme de framboise", "crème de framboise"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["frozen dewberries", "dewberry jam", "chocolate digestive biscuits", "digestive biscuit crumbs", "dill seed powder", "fresh dill", "dill weed", "dry curd cottage cheese", "goat farmer's cheese", "creme de cumin syrup", "creme de fraise syrup", "creme de framboise syrup", "creme de banane", "cape hake", "hickory nuts", "goldschl\u00e4ger"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("reviewed wrapper, cheese, herb and flatbread names preserve qualified forms", () => {
  for (const [alias, owner] of [["mandarin pancakes", "mandarin pancake"], ["oka cheese", "oka"], ["file powder", "filé powder"], ["papaloquelite", "papalo"], ["parata", "paratha"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["mandarin oranges", "mandarin pancake batter", "mandarin orange pancakes", "oka maple cheese", "oka artisan cheese", "sassafras root powder", "file powder seasoning blend", "dried papaloquelite", "papalo seeds", "stuffed parata", "parata dough", "matzoh meal", "papaw", "wild leek", "wheat meat", "sago flour"]) assert.equal(cookIngredientFallback(near), near, near);
});

test("reviewed tofu, rosette greens and berry names retain qualified forms", () => {
  for (const [alias, owner] of [["abura-age", "abura age"], ["tatsoi", "tat soi"], ["rosette bok choy", "tat soi"], ["tayberries", "tayberry"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const near of ["abura-age strips", "seasoned abura-age", "baby bok choy", "Shanghai bok choy", "baby tatsoi", "rosette bok choy seeds", "tatsoi sprouts", "tayberry jam", "frozen tayberries", "acerola cherry", "acai juice", "blue stilton", "tasso ham", "blood tongue sausage", "tomme d'abondance", "non-alcoholic apple cider"]) assert.equal(cookIngredientFallback(near), near, near);
});

test("reviewed common produce plurals retain preparation qualifiers", () => {
  for (const [alias, owner] of [["green beans", "green bean"], ["plums", "plum"], ["pumpkin leaves", "pumpkin leaf"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  assert.equal(cookIngredientFallback("dried plums in syrup"), "dried plums in syrup");
  assert.equal(cookIngredientFallback("pumpkin seeds"), "pumpkin seed");
  for (const near of ["canned green beans", "frozen green beans", "dried green beans", "green beans in sauce", "green bean sprouts", "dried plum", "plum juice", "plum jam", "ripe plums in syrup", "pumpkin leaves powder", "pumpkin leaf extract", "pumpkin leaf oil"]) assert.equal(cookIngredientFallback(near), near, near);
});


test("reviewed Maytag Blue cheese and garlic scape inputs retain specificity", () => {
  for (const [alias, owner] of [["maytag blue cheese", "maytag blue"], ["garlic scapes", "garlic scape"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())),owner);
    assert.equal(cookIngredientFallback(owner),owner);
  }
  for (const near of ["Maytag Blue cheese dressing","blue cheese","garlic scape powder","garlic scapes in brine","garlic chives","hearts of palm","herbes de provence","peanut butter chips"]) {
    const normalized=normalizeCookIngredient(near);
    assert.equal(cookIngredientFallback(normalized),normalized,near);
  }
});


test("reviewed exact follow-on names preserve qualified preparations", () => {
  for (const [alias, owner] of [["romeritos", "romerito"], ["bryndza cheese", "bryndza"], ["calçot", "calcot"], ["calçots", "calcot"], ["calcots", "calcot"], ["coconut shoots", "coconut shoot"], ["empanada wrappers", "empanada wrapper"], ["butter cookies", "butter cookie"], ["bénédictine and brandy", "b&b"], ["benedictine and brandy", "b&b"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())),owner);
    assert.equal(cookIngredientFallback(owner),owner);
  }
  for (const near of ["rangpur lime juice", "mandarin lime juice", "mandarin orange", "rosemary", "dried romeritos", "aged bryndza cheese", "calçots in brine", "grilled calcots", "coconut shoots in syrup", "empanada wrapper dough", "gluten-free empanada wrappers", "butter cookies with nuts", "Bénédictine liqueur", "Bénédictine", "brandy", "fresh curry leaves", "dried curry leaves", "curry leaf powder", "dried egg noodles", "egg-free noodles", "wide egg noodles", "curry leaves", "egg noodles", "mandarin lime", "rangpur"]) {
    const normalized=normalizeCookIngredient(near);
    assert.equal(cookIngredientFallback(normalized),normalized,near);
  }
});


test("reviewed cheese, chestnut, crumb and chicken variants preserve qualifiers", () => {
  for (const [alias, owner] of [["brillat-savarin", "brillat savarin cheese"], ["brillat savarin", "brillat savarin cheese"], ["brillat-savarin cheese", "brillat savarin cheese"], ["blue castello cheese", "blue castello"], ["cambozola cheese", "cambozola"], ["lappi cheese", "lappi"], ["manouri", "manouri cheese"], ["candied chestnuts", "candied chestnut"], ["cornbread crumbs", "cornbread crumb"], ["silkie chicken", "black chicken"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())),owner);
    assert.equal(cookIngredientFallback(owner),owner);
  }
  for (const near of ["brillat-savarin pasteurized", "brillat savarin cheese spread", "blue castello cheese dressing", "cambozola cheese spread", "lappi cheese sauce", "manouri cheese spread", "candied chestnut puree", "candied chestnuts in syrup", "dried cornbread crumbs", "fresh cornbread crumbs", "seasoned cornbread crumbs", "silkie chicken broth", "black chicken stock", "kiwifruit", "crisphead lettuce", "rangpur", "mandarin lime", "curry leaves", "egg noodles"]) {
    const normalized=normalizeCookIngredient(near);
    assert.equal(cookIngredientFallback(normalized),normalized,near);
  }
  assert.equal(cookIngredientFallback("coriander seeds"),cookIngredientFallback("coriander seed"));
});

test("reviewed exact cheese, fruit and almond literals do not erase qualifiers", () => {
  // Blanched almonds now has a separately verified exact blanched owner.
  assert.equal(cookIngredientFallback("tomme crayeuse"), "tomme crayeuse cheese");
  assert.equal(cookIngredientFallback("tomme de savoie"), "tomme de savoie cheese");
  for (const [alias, owner] of [["coulommiers", "coulommier"], ["morbier", "morbier cheese"], ["lagerkäse", "lagerkaese"], ["saint agur", "saint agur cheese"], ["saint andré", "saint andré cheese"], ["sapodillas", "sapodilla"], ["blanched almonds", "blanched almond"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(alias.toUpperCase())), owner);
    assert.equal(cookIngredientFallback(owner),owner);
  }
  for (const near of ["coulommiers spread", "morbier-style cheese", "lagerkäse spread", "saint agur sauce", "saint andré spread", "white sapote", "mamey sapote", "ground blanched almonds", "whole unblanched almond", "unblanched almonds", "pesto", "wonton skins"]) {
    const normalized=normalizeCookIngredient(near);
    assert.equal(cookIngredientFallback(normalized),normalized,near);
  }
});

test("exact cress spellings and named Lombardia cheese preserve qualified ingredients", () => {
  for (const [alias, owner] of [["cress", "cres"], ["watercress", "watercres"], ["robiola lombardia", "robiola lombardia cheese"]]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient("  " + alias.toUpperCase() + "  ")), owner);
    assert.equal(cookIngredientFallback(owner), owner);
  }
  for (const qualifier of ["garden cress", "land cress", "upland cress", "curly cress", "winter cress", "cress leaves", "watercress leaves", "dried cress", "watercress powder", "garden watercress", "robiola", "robiola piemonte", "robiola piemonte cheese", "fresh robiola lombardia", "robiola lombardia spread", "robiola lombardia rind"]) {
    assert.equal(cookIngredientFallback(qualifier), qualifier);
  }
});
