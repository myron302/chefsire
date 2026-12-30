export const COOK_DIET_TAGS = ["vegan", "vegetarian", "gluten-free", "dairy-free", "keto", "paleo"] as const;
export const COOK_QUERY_MAX = 80;
export const COOK_SUGGESTION_CANDIDATES = 100;

export function parseCookDietTags(value: unknown): string[] | null {
  if (value === undefined || value === "") return [];
  if (typeof value !== "string" || value.length > 100) return null;
  const tags = [...new Set(value.split(","))];
  return tags.every((tag) => (COOK_DIET_TAGS as readonly string[]).includes(tag)) ? tags : null;
}

export function normalizeCookIngredient(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const reviewedMolassesDisplay = new Map([
  ["molass", "Molasses"],
  ["blackstrap molass", "Blackstrap molasses"],
  ["pomegranate molass", "Pomegranate molasses"],
  ["sorghum molass", "Sorghum molasses"],
]);
export function reviewedCookDisplayLabel(name?: string): string | null {
  return name ? reviewedMolassesDisplay.get(name) ?? null : null;
}

// Reviewed alternate spellings/plurals for catalog identities with direct results.
// Keep this list bounded: do not stem or strip qualifiers across ingredients.
const COOK_INPUT_ALIASES = new Map([
  ["cress", "cres"],
  ["watercress", "watercres"],
  ["robiola lombardia", "robiola lombardia cheese"],
  // Exact named cheeses and reviewed whole-input forms; preserve preparations.
  ["coulommiers", "coulommier"],
  ["morbier", "morbier cheese"],
  ["lagerkäse", "lagerkaese"],
  ["saint agur", "saint agur cheese"],
  ["saint andré", "saint andré cheese"],
  ["sapodillas", "sapodilla"],
  ["blanched almonds", "blanched almond"],
  ["brillat-savarin", "brillat savarin cheese"],
  ["brillat savarin", "brillat savarin cheese"],
  ["brillat-savarin cheese", "brillat savarin cheese"],
  ["blue castello cheese", "blue castello"],
  ["cambozola cheese", "cambozola"],
  ["lappi cheese", "lappi"],
  ["manouri", "manouri cheese"],
  ["candied chestnuts", "candied chestnut"],
  ["cornbread crumbs", "cornbread crumb"],
  ["silkie chicken", "black chicken"],
  // Exact whole-input source names; no qualifier or accent stripping.
  ["romeritos", "romerito"],
  ["bryndza cheese", "bryndza"],
  ["calçot", "calcot"],
  ["calçots", "calcot"],
  ["calcots", "calcot"],
  ["coconut shoots", "coconut shoot"],
  ["empanada wrappers", "empanada wrapper"],
  ["butter cookies", "butter cookie"],
  ["bénédictine and brandy", "b&b"],
  ["benedictine and brandy", "b&b"],
  ["maytag blue cheese", "maytag blue"],
  ["garlic scapes", "garlic scape"],
  ["green beans", "green bean"],
  ["plums", "plum"],
  ["pumpkin leaves", "pumpkin leaf"],
  ["abura-age", "abura age"],
  ["tatsoi", "tat soi"],
  ["rosette bok choy", "tat soi"],
  ["tayberries", "tayberry"],
  ["mandarin pancakes", "mandarin pancake"],
  ["oka cheese", "oka"],
  ["file powder", "filé powder"],
  ["papaloquelite", "papalo"],
  ["parata", "paratha"],
  ["dewberries", "dewberry"],
  ["digestive biscuits", "digestive biscuit"],
  ["dill seeds", "dill seed"],
  ["farmer's cheese", "farmer cheese"],
  ["creme de cumin", "crème de cumin"],
  ["creme de fraise", "crème de fraise"],
  ["creme de framboise", "crème de framboise"],
  ["loganberries", "loganberry"],
  ["pummelo", "pomelo"],
  // Exact reviewed input variants; qualified forms remain separate.
  ["marionberries", "marionberry"],
  ["caraway seeds", "caraway seed"],
  ["cardoons", "cardoon"],
  ["candied cherries", "candied cherry"],
  ["cinnamon sticks", "cinnamon stick"],
  ["kirschwasser", "kirsch"],
  // Reviewed literal spellings; preserve exact ingredient ownership and qualifiers.
  ["spatzle", "spaetzle"],
  ["youngberries", "youngberry"],
  ["cheshire cheese", "cheshire"],
  ["graham crackers", "graham cracker"],
  // Exact spelling and plural variants; retain qualified owners.
  ["lemongrass", "lemongras"],
  ["lemon grass", "lemongras"],
  ["pretzels", "pretzel"],
  ["prickly pears", "prickly pear"],
  ["gooseberries", "gooseberry"],
  // Literal spellings and plural; preserve prepared and qualified ingredients.
  ["scamorze", "scamorza"],
  ["soujouk", "sujuk"],
  ["sundried tomato", "sun dried tomato"],
  // Literal and established ingredient names, not preparation or diet equivalence.
  ["challa", "challah"],
  ["hallah", "challah"],
  ["chaource", "chaource cheese"],
  ["chapatis", "chapati"],
  ["gai lan", "chinese broccoli"],
  // Exact whole-input variants; keep smoked, leaf and bean forms separate.
  ["ham hocks", "ham hock"],
  ["swedish limpa", "limpa bread"],
  ["sawleaf herb", "culantro"],
  ["yard-long bean", "yard long bean"],
  ["yardlong bean", "yard long bean"],
  ["blood oranges", "blood orange"],
  ["arepas", "arepa"],
  ["bialys", "bialy"],
  ["bolillos", "bolillo"],
  ["baloney", "bologna"],
  ["croutons", "crouton"],
  ["croustades", "croustade"],
  ["looseleaf lettuce", "leaf lettuce"],
  ["leberkase", "leberkäse"],
  ["kyona", "mizuna"],
  ["olallieberries", "olallieberry"],
  ["old bay", "old bay seasoning"],
  ["pocket bread", "pita bread"],
  ["pitaya", "dragon fruit"],
  ["dried plums", "prune"],
  ["rice paper wrappers", "rice paper"],
  ["myoga", "miyoga"],
  ["scones", "scone"],
  ["turnip-rooted parsley", "parsley root"],
  ["hamburg parsley", "parsley root"],
  // Reviewed possessive spellings; keep milk species and yeast uses distinct.
  ["goat's milk", "goat s milk"],
  ["goat milk", "goat s milk"],
  ["cow's milk", "cow milk"],
  ["cow s milk", "cow milk"],
  ["baker's yeast", "baker s yeast"],
  ["bakers yeast", "baker s yeast"],
  ["brewer's yeast", "brewer s yeast"],
  ["brewers yeast", "brewer s yeast"],
  // Exact spelling variants with verified live direct results for the target.
  ["crème-fraîche", "creme fraiche"],
  ["gochu jang", "gochujang"],
  ["five-spice powder", "five spice powder"],
  ["creme de cassis", "crème de cassis"],
  ["sambal-oelek", "sambal oelek"],
  ["thai-basil", "thai basil"],
  ["semi-sweet chocolate", "semisweet chocolate"],
  ["sun dried tomatoes", "sun dried tomato"],
  ["yoghurt", "yogurt"],
  ["plain yoghurt", "plain yogurt"],
  ["greek yoghurt", "greek yogurt"],
  ["corn meal", "cornmeal"],
  ["chick peas", "chickpea"],
  ["icing sugars", "icing sugar"],
  // Exact plural and hyphen variants with a verified existing direct owner.
  ["almond flours", "almond flour"],
  ["coconut flours", "coconut flour"],
  ["whole eggs", "whole egg"],
  ["egg yolks", "egg yolk"],
  ["cherry tomatoes", "cherry tomato"],
  ["sun-dried tomato", "sun dried tomato"],
  ["rice vinegars", "rice vinegar"],
  ["cider vinegars", "cider vinegar"],
  ["tomato pastes", "tomato paste"],
  ["potato starches", "potato starch"],
  ["red bell peppers", "red bell pepper"],
  // Qualified wording variants: keep the preparation or flour type exact.
  ["thyme (fresh)", "fresh thyme"],
  ["thyme (dried)", "dried thyme"],
  ["basil (fresh)", "fresh basil"],
  ["basil (dried)", "dried basil"],
  ["yogurt (plain)", "plain yogurt"],
  ["evaporated milk (skim)", "evaporated skim milk"],
  ["whole-wheat pastry flour", "whole wheat pastry flour"],
  ["gluten-free flour", "gluten free flour"],
  // Reviewed alternate wording that preserves quantity and preparation qualifiers.
  ["all-purpose flour for thickening", "all-purpose flour (for thickening)"],
  ["fresh herbs", "herbs (fresh)"],
  ["one clove of garlic", "garlic (1 clove)"],
  ["1 clove garlic", "garlic (1 clove)"],
  ["beef or chicken broth", "broth (beef or chicken)"],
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
  ["eggs", "egg"],
  ["ripe bael fruit", "bael fruit"],
  ["brown-sugar", "brown sugar"],
  ["all-purpose flour", "all purpose flour"],
  ["chicken breasts", "chicken breast"],
  ["tomatoes", "tomato"],
  ["tomatillos", "tomatillo"],
  ["jute leaves", "jute leaf"],
  ["amaranth leaves", "amaranth leaf"],
  ["dried apples", "dried apple"],
  ["tortilla chips", "tortilla chip"],
  ["scallions", "scallion"],
  ["scallops", "scallop"],
  ["anaheim chile", "anaheim chili"],
  ["anaheim pepper", "anaheim chili"],
  ["porcini mushroom", "porcini"],
  ["morel mushroom", "morel"],
  ["bleu d'auvergne", "bleu d auvergne"],
  ["carré de l'est", "carré de l est"],
  ["atsu-age", "atsu age"],
  ["green onions", "green onion"],
  ["bicarbonate of soda", "baking soda"],
  ["dutch-process cocoa", "dutch process cocoa"],
  ["dutch-process cocoa powder", "dutch process cocoa"],
  ["dutch process cocoa powder", "dutch process cocoa"],
  ["confectioner's sugar", "confectioners sugar"],
  ["confectioners' sugar", "confectioners sugar"],
  ["mustard seeds", "mustard seed"],
  ["coriander seeds", "coriander seed"],
  ["red lentils", "red lentil"],
  ["flaxseed", "flax seed"],
  ["ground flaxseed", "ground flax seed"],
  ["old-fashioned rolled oats", "old fashioned oat"],
  ["old fashioned rolled oats", "old fashioned oat"],
  ["oat groats", "oat groat"],
  ["ladyfingers", "ladyfinger"],
  ["lady finger", "ladyfinger"],
  ["lady fingers", "ladyfinger"],
  ["licor 43®", "licor 43"],
  ["quick-cooking tapioca", "quick cooking tapioca"],
  ["rolled oats", "rolled oat"],
  ["steel-cut oats", "steel cut oat"],
  ["osetra caviar", "ossetra caviar"],
  ["harusame noodle", "harusame"],
  ["dried chile de árbol", "chile de árbol dried"],
  ["dried pequin chile", "pequin pepper dried"],
  ["fresh habanero pepper", "habanero fresh"],
  ["black-eyed pea", "black eyed pea"],
  ["black eyed peas", "black eyed pea"],
  ["black-eyed peas", "black eyed pea"],
  ["blueberries", "blueberry"],
  ["bilberries", "bilberry"],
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
  ["fourme d'ambert", "fourme d ambert"],
  ["clams", "clam"],
  ["cockles", "cockle"],
  ["corn chips", "corn chip"],
  ["shrimp chips", "shrimp chip"],
  ["shropshire blue", "shropshire blue cheese"],
  ["silverwasser", "silberwasser"],
  ["bearnaise sauce", "béarnaise sauce"],
  ["bechamel", "béchamel"],
  ["acai", "açai"],
  ["açaí", "açai"],
  ["benedictine", "bénédictine"],
  ["carre de l'est", "carré de l est"],
  ["molasses", "molass"],
  ["blackstrap molasses", "blackstrap molass"],
  ["pomegranate molasses", "pomegranate molass"],
  ["sorghum molasses", "sorghum molass"],
  ["sorghum syrup", "sorghum molass"],
  ["strawberries", "strawberry"],
  ["strawberry preserves", "strawberry preserve"],
  ["stilton", "stilton cheese"],
  ["sunflower seeds", "sunflower seed"],
  ["sunflower sprouts", "sunflower sprout"],
  ["sunchoke", "jerusalem artichoke"],
  ["sunchokes", "jerusalem artichoke"],
  ["baker's caramel", "baker s caramel"],
  ["betel leaves", "betel leaf"],
  ["pate de foie gras", "pâté de foie gras"],
  ["plantains", "plantain"],
  ["sun-dried tomatoes", "sun dried tomato"],
  ["sundried tomatoes", "sun dried tomato"],
  ["sweet-and-sour sauce", "sweet and sour sauce"],
  ["tomme crayeuse", "tomme crayeuse cheese"],
  ["tomme de savoie", "tomme de savoie cheese"],
  ["corn tortillas", "corn tortilla"],
  ["flour tortillas", "flour tortilla"],
  ["turnip greens", "turnip green"],
  ["crackers", "cracker"],
  ["cranberries", "cranberry"],
  ["dragees", "dragee"],
  ["dragées", "dragee"],
  ["cornflake crumbs", "cornflake crumb"],
  ["fennel seeds", "fennel seed"],
  ["lima beans", "lima bean"],
  ["lingonberries", "lingonberry"],
  ["dried cranberries", "dried cranberry"],
  ["dublin bay prawns", "dublin bay prawn"],
  ["dandelion greens", "dandelion"],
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
  ["double acting baking powder", "baking powder double acting"],
  ["sweet onions", "sweet onion"],
  ["dried currants", "dried currant"],
  ["refried beans", "refried bean"],
  ["black beans", "black bean"],
  ["pinto beans", "pinto bean"],
  ["navy beans", "navy bean"],
  ["chickpeas", "chickpea"],
  ["mung beans", "mung bean"],
  ["green lentils", "green lentil"],
  ["adzuki beans", "adzuki bean"],
  // Exact plain names only; never strip cheese or preparation qualifiers globally.
  ["sbrinz cheese", "sbrinz"],
  ["half and half", "half-and-half"],
  ["half & half", "half-and-half"],
  ["quinces", "quince"],
  ["granny smith apples", "granny smith apple"],
  ["pippin apples", "pippin apple"],
  ["parsnips", "parsnip"],
  ["potatoes", "potato"],
  ["sweet potatoes", "sweet potato"],
  ["poppy seeds", "poppy seed"],
  ["pawpaws", "pawpaw"],
  ["papayas", "papaya"],
  ["pine nuts", "pine nut"],
  ["pumpkin seeds", "pumpkin seed"],
  ["lupini beans", "lupini bean"],
  ["cannellini beans", "cannellini bean"],
  ["pork rinds", "pork rind"],
  ["turnips", "turnip"],
  ["rutabagas", "rutabaga"],
  ["beets", "beet"],
  ["beetroots", "beetroot"],
  ["daikon radishes", "daikon radish"],
  ["radishes", "radish"],
  ["celery roots", "celery root"],
  ["collard greens", "collard green"],
  ["collards", "collard green"],
  ["breadcrumbs", "breadcrumb"],
  ["bread crumbs", "bread crumb"],
  ["dry breadcrumbs", "dry breadcrumb"],
  ["plain breadcrumbs", "plain breadcrumb"],
  ["mahón", "mahon"],
  ["mahon cheese", "mahon"],
  ["mahón cheese", "mahon"],
  ["almonds", "almond"],
  ["capulin cherries", "capulin cherry"],
  ["huauzontles", "huauzontle"],
  ["pink peppercorns", "pink peppercorn"],
  ["mustard greens", "mustard green"],
  ["water chestnuts", "water chestnut"],
  ["cucumbers", "cucumber"],
  ["pickling cucumbers", "pickling cucumber"],
  ["tahitian chestnut", "mape"],
  ["polynesian chestnut", "mape"],
  ["fiji chestnut", "mape"],
  ["chestnuts", "chestnut"],
  ["ramps", "ramp"],
  ["saanen cheese", "saanen"],
  ["emmental cheese", "emmental"],
  ["grana padano cheese", "grana padano"],
  ["aïoli", "aioli"],
  ["crêpe", "crepe"],
  ["crêpes", "crepe"],
  ["crepes", "crepe"],
  ["landjäger", "landjager"],
  ["landjaeger", "landjager"],
  ["donuts", "donut"],
  ["doughnut", "donut"],
  ["doughnuts", "donut"],
  ["rice crackers", "rice cracker"],
  ["potato chips", "potato chip"],
  ["sesame seeds", "sesame seed"],
  ["longans", "longan"],
  ["rambutans", "rambutan"],
  ["kiwi berries", "baby kiwifruit"],
  ["kiwiberries", "baby kiwifruit"],
  ["kiwiberry", "baby kiwifruit"],
  ["kiwi berry", "baby kiwifruit"],
  ["sardines", "sardine"],
  ["beurre manie", "beurre manié"],
  ["jagermeister", "jägermeister"],
  ["pate", "pâté"],
  ["rondele", "rondelé"],
  ["frisée", "frisee"],
  ["macaroons", "macaroon"],
  ["courgette", "zucchini"],
  ["courgettes", "zucchini"],
  // Literal regional spellings: retain ingredient-specific qualifiers.
  ["low-fat crème fraîche", "low fat creme fraiche"],
  ["crimini mushroom", "cremini mushroom"],
  ["castor sugar", "caster sugar"],
  ["golden castor sugar", "golden caster sugar"],
  ["poblano chili", "poblano chile"],
  ["jalapeño chile", "jalapeno chile"],
  ["thai chilli", "thai chile"],
  ["dried ancho chili powder", "dried ancho chile powder"],
  ["white crème de cacao", "white creme de cacao"],
  ["dark crème de cacao", "dark creme de cacao"],
  ["white crème de menthe", "white creme de menthe"],
  ["triple creme cheese", "triple crème cheese"],
  ["ground chipotle chili pepper", "ground chipotle chile pepper"],
  ["toasted sesame seeds", "toasted sesame seed"],
  ["dried garbanzo beans", "dried garbanzo bean"],
  // Exact reviewed noodle labels only; never fold preparation or grain qualifiers.
  ["lo mein", "lo mein noodle"],
  ["shanghai noodles", "shanghai noodle"],
  ["cellophane noodles", "cellophane noodle"],
  ["korean buckwheat noodles", "korean buckwheat noodle"],
  ["seaweed noodles", "seaweed noodle"],
  // Literal culinary names and plurals only; preparation and species qualifiers stay distinct.
  ["uni", "sea urchin roe"],
  ["jalapeños", "jalapeno"],
  ["poblano peppers", "poblano pepper"],
  ["fettuccine noodles", "fettuccine"],
  ["pappardelle noodles", "pappardelle"],
  ["chayotes", "chayote"],
  ["serrano peppers", "serrano pepper"],
  ["habaneros", "habanero"],
  ["creme de violette", "crème de violette"],
  ["cracked-wheat", "cracked wheat"],
  ["bulghur", "bulgur"],
  ["bulgar wheat", "bulgur wheat"],
  ["fenugreek seeds", "fenugreek seed"],
  ["porcini mushrooms", "porcini"],
  ["enoki mushrooms", "enoki mushroom"],
]);

const CREME_FRAICHE_ALTERNATE_SPELLINGS = new Set(["crème fraîche", "crème fraiche", "creme fraîche"]);

export function cookIngredientFallback(normalizedQuery: string): string {
  // Compose Unicode only for this reviewed phrase; exact labels still use the original query.
  if (CREME_FRAICHE_ALTERNATE_SPELLINGS.has(normalizedQuery.normalize("NFC"))) return "creme fraiche";
  // Bound punctuation folding to reviewed aliases; exact catalog lookup uses the original query.
  const spelling = normalizedQuery.replace(/[\u2010\u2011]/g, "-").replace(/\u2019/g, "'");
  return COOK_INPUT_ALIASES.get(spelling) ?? normalizedQuery;
}

export function escapeCookLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function isOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  const i = [...a].findIndex((char, pos) => char !== b[pos]);
  const first = i < 0 ? Math.min(a.length, b.length) : i;
  if (a.length < b.length) return a.slice(first) === b.slice(first + 1);
  if (a.length > b.length) return a.slice(first + 1) === b.slice(first);
  return a.slice(first + 1) === b.slice(first + 1)
    || (a[first] === b[first + 1] && a[first + 1] === b[first] && a.slice(first + 2) === b.slice(first + 2));
}

export function suggestCookIngredient(query: string, candidates: readonly string[]): string | null {
  if (!/^[a-z][a-z ]{4,39}$/.test(query)) return null;
  const matches = new Set(candidates.slice(0, COOK_SUGGESTION_CANDIDATES)
    .map(normalizeCookIngredient)
    .filter((candidate) => candidate.startsWith(query.slice(0, 2)) && isOneEdit(query, candidate)));
  return matches.size === 1 ? [...matches][0] : null;
}

type DisplayCookRow = {
  ingredient: string;
  text: string;
  context: string | null;
  ratio: string | null;
  components: unknown;
  method: unknown;
  dietTags: string[];
  allergenFlags: string[];
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, canonical(val)]));
  return value;
}

// Tags, amounts, component order/notes, methods and contexts are deliberately part of the identity.
export function cookDisplayKey(row: DisplayCookRow): string {
  return JSON.stringify([
    normalizeCookIngredient(row.ingredient), normalizeCookIngredient(row.text),
    normalizeCookIngredient(row.context ?? ""), normalizeCookIngredient(row.ratio ?? ""),
    canonical(row.components), canonical(row.method),
    [...row.dietTags].sort(), [...row.allergenFlags].sort(),
  ]);
}

export function dedupeCookRows<T extends DisplayCookRow>(candidates: readonly T[]): T[] {
  const seen = new Set<string>();
  return candidates.filter((row) => {
    const key = cookDisplayKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
