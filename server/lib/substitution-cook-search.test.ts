import assert from "node:assert/strict";
import test from "node:test";
import { dedupeCookRows, escapeCookLike, normalizeCookIngredient, cookIngredientFallback, parseCookDietTags, suggestCookIngredient } from "./substitution-cook-search.ts";

test("cook inputs normalize text, keep LIKE metacharacters literal, and validate multi-tag filters", () => {
  assert.equal(normalizeCookIngredient("  Almond   EXTRACT "), "almond extract");
  assert.equal(escapeCookLike("10%_\\milk"), "10\\%\\_\\\\milk");
  assert.deepEqual(parseCookDietTags("vegan,dairy-free,vegan"), ["vegan", "dairy-free"]);
  assert.deepEqual(parseCookDietTags(undefined), []);
  assert.equal(parseCookDietTags(["vegan"]), null);
  assert.equal(parseCookDietTags("vegan,safe"), null);
});

test("one-edit suggestions are bounded and ambiguous matches are never selected automatically", () => {
  assert.equal(suggestCookIngredient("butermilk", ["buttermilk", "butter"]), "buttermilk");
  assert.equal(suggestCookIngredient("miirn", ["mirin"]), "mirin");
  assert.equal(suggestCookIngredient("salt", ["salty"]), null);
  assert.equal(suggestCookIngredient("flur", ["flour"]), null);
  assert.equal(suggestCookIngredient("butte", ["butter", "buttes"]), null);
  assert.equal(suggestCookIngredient("butermilk", [...Array(100).fill("buttercream"), "buttermilk"]), null);
});

test("cook search resolves reviewed noodle labels and keeps preparation qualifiers exact", () => {
  for (const [entered, canonical] of [
    ["refried beans", "refried bean"],
    ["kumiss", "kumis"],
    ["laksa noodles", "laksa noodle"],
    ["wide rice noodles", "wide rice noodle"],
    ["chow mein", "chow mein noodle"],
    ["fried chow mein noodles", "crispy chow mein noodle"],
    ["chinese egg noodles", "chinese egg noodle"],
    ["chinese wheat noodles", "chinese wheat noodle"],
  ]) {
    assert.equal(cookIngredientFallback(normalizeCookIngredient(entered)), canonical, entered);
  }
  for (const query of ["canned refried beans", "refried black beans", "unfermented kumiss", "chow fun", "fried chow mein", "instant laksa noodles", "dried wide rice noodles", "cooked chinese egg noodles", "chinese wheat-free noodles"]) {
    assert.equal(cookIngredientFallback(query), query);
  }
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
  assert.equal(cookIngredientFallback(normalizeCookIngredient(" RIPE  BAEL FRUIT ")), "bael fruit");
  for (const input of [
    "coriander", "cilantro", "salted butter", "unsalted butter", "green onion", "scallion", "baking powder",
    "unripe bael fruit", "very ripe bael fruit", "ripe bael fruit pulp",
    "corn starch", "cornstarch", "chicken breast cooked", "tomatoes sun dried", "egg whites", "constructor", "__proto__",
  ]) {
    assert.equal(cookIngredientFallback(input), input);
  }
});
