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
    ["chives", "chive"],
    ["dried cherries", "dried cherry"],
    ["cloudberries", "cloudberry"],
    ["octopus", "octopu"],
    ["punt e mes", "punt è me"],
    ["maggi seasoning", "maggi s seasoning sauce"],
    ["paneer", "panir"],
    ["pont-l'évêque", "pont l evêque"],
    ["bleu d'auvergne", "bleu d auvergne"],
    ["fourme d'ambert", "fourme d ambert"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(alias)), canonical, alias);
  for (const input of [
    "fresh blueberries",
    "dried blueberries",
    "blackberry syrup",
    "frozen boysenberries",
    "gooseberries",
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
    ["Frisée", "frisee"],
    ["Atsu-age", "atsu age"], ["Baker's caramel", "baker s caramel"], ["Açaí", "açai"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(`  ${display.toUpperCase()}  `)), legacy);
    assert.equal(reviewedCookDisplayLabel(legacy), display);
    assert.equal(reviewedCookDisplayLabel(normalizeCookIngredient(display)), null);
  }
  for (const [input, expected] of [
    ["Atsu‑age", "atsu age"], ["Baker’s caramel", "baker s caramel"],
    ["papaw", "pawpaw"], ["shrimp chips", "shrimp chip"], ["Acai", "açai"],
    ["pre-gel starch", "pre gel starch"], ["fuzzy gourd", "fuzzy melon"],
    ["pitaya", "dragon fruit"], ["coulommiers", "coulommier"],
  ]) assert.equal(cookIngredientFallback(normalizeCookIngredient(input)), expected, input);
  for (const input of [
    "molass", "light molasses", "molasses powder", "pomegranate molasses syrup", "molasses sugar", "sorghum syrup",
    "frisee", "friselle", "dried frisée", "frisée salad", "curly endive",
    "papaya", "green papaw", "curry shrimp chips", "dried shrimp", "açaí juice", "acai powder",
    "smoked atsu-age", "caramel sauce", "water chestnut powder",
    "pre-gel starch flour", "fuzzy melon powder", "frozen dragon fruit", "coulommiers rind",
    "coriander", "cilantro", "salted butter", "unsalted butter", "green onion", "scallion", "baking powder",
    "unripe bael fruit", "very ripe bael fruit", "ripe bael fruit pulp",
    "green tomatillos", "lime tortilla chips", "fresh tuna", "canned tuna", "dried jute leaves", "jute leaves powder", "dried amaranth leaves", "amaranth seeds", "fresh apples",
    "corn starch", "cornstarch", "chicken breast cooked", "tomatoes sun dried", "egg whites", "constructor", "__proto__",
  ]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});

test("verified catalog spellings return a bounded fallback without stripping qualifiers", () => {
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


test("exact pantry and fruit inputs do not erase preparation or variety", () => {
  for (const [input, catalogName] of [
    ["double-acting baking powder", "baking powder double acting"],
    ["double acting baking powder", "baking powder double acting"],
    ["sweet onions", "sweet onion"], ["dried currants", "dried currant"],
    ["rice crackers", "rice cracker"], ["potato chips", "potato chip"],
    ["sesame seeds", "sesame seed"], ["kiwi berries", "baby kiwifruit"],
    ["longans", "longan"], ["rambutans", "rambutan"],
  ]) assert.equal(cookIngredientFallback(input), catalogName, input);
  for (const input of [
    "single-acting baking powder", "baking powder", "storage onions", "fresh currants", "frozen currants",
    "barbecue potato chips", "black sesame seeds", "toasted sesame seeds", "green kiwifruit",
    "chopped fresh parsley", "chopped fresh rosemary", "dried longans", "canned rambutans",
  ]) assert.equal(cookIngredientFallback(input), input, input);
  assert.equal(reviewedCookDisplayLabel("baking powder double acting"), "Double-acting baking powder");
});
