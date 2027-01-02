// server/routes/substitutions.ts
import "../lib/load-env";
import { createHash } from "node:crypto";
import { Router, Request, Response } from "express";

import type { drizzle } from "drizzle-orm/neon-serverless";
import { db as sharedDb } from "../db";
import { and, eq, exists, ilike, notInArray, or, sql } from "drizzle-orm";
import {
  substitutionIngredients,
  substitutions,
} from "../../shared/schema.js";
import {
  rankSubstitutions,
  tierSubstitutions,
} from "../lib/substitution-ranking.js";

import {
  COOK_DIET_TAGS, COOK_QUERY_MAX, COOK_SUGGESTION_CANDIDATES,
  parseCookDietTags, normalizeCookIngredient, cookIngredientFallback, escapeCookLike, suggestCookIngredient, dedupeCookRows, reviewedCookDisplayLabel,
} from "../lib/substitution-cook-search.js";

const router = Router();

// Withhold only these reviewed, unqualified legacy recommendations. This does
// not hide an ingredient's own results or a different, scoped recommendation.
// The underlying catalog remains untouched.
// FDA/EPA differentiates scallops from shark for mercury-sensitive audiences:
// https://www.fda.gov/food/consumers/advice-about-eating-fish
// CFIA advises against consuming hijiki:
// https://inspection.canada.ca/en/food-safety-consumers/fact-sheets/specific-products-and-risks/chemical-hazards/inorganic-arsenic
const HIDDEN_RECOMMENDATION_IDS = [
  // FDA flags bitter almonds and apricot kernels as a cyanogenic food-safety risk.
  // https://www.fda.gov/food/chemical-contaminants-pesticides/natural-toxins-food
  "eb390262-24fd-49e3-9399-224a3b5ee7b5", // legacy apricot-kernel to bitter-almond recommendation
  "4caffa54-57d8-4b3e-aab5-5f8a52114380", // amberjack to shark
  "10630549-5215-44fe-9ed2-d690ca2cb757", // arame to hijiki
  "e678d40c-c443-4d66-9163-0be1c26d218f", // bay scallop to shark
  "95c9d7a9-0e07-49be-a02d-4a48f56fd29b", // bonita to shark
  "b3a13af6-b2af-4399-a5e2-eb629e6c0d29", // calico scallop to shark
  "089b4bad-b486-4414-ab2d-d07d21a3d6df", // cobia to shark
  "45dc9415-9dcb-452a-872f-d8cce0868de4", // dogfish to shark
  "a40af2f6-931e-41a8-88b4-c633cb0847b7", // dulse to hijiki
  "6aae8edb-b5da-4a14-ac67-4ce66a34dce9", // mahi mahi to shark
  "448773f2-a310-4e0b-8038-ea72fa3ee125", // monkfish to shark
  "61263859-0bc4-4d15-aa27-368a62a31e85", // scallop to shark
  "136f90c8-8b6d-4aeb-a1f8-bdc24733daaf", // sea scallop to shark
  "edf6ebc2-d1f5-49a7-99f6-40f18d10b56b", // skate to shark
  "50b53688-e561-44d5-b5fb-0e62abd7ce0f", // swordfish to shark
  "77ec064d-eb34-4e0f-96eb-befc04f9bd40", // swordfish to shark
  "2171799a-010b-46e0-ae60-6db3312d01da", // tuna to shark
  "5caf92e6-3691-4a64-be3b-7d15eb52de69", // tuna to shark
  // These bare legacy cards omit species/preparation for beechnuts and pit
  // handling for chokecherries. Withhold the surveyed IDs, not a food family.
  // https://plants.ces.ncsu.edu/plants/fagus-sylvatica/common-name/european-beech/
  // https://extension.usu.edu/preserve-the-harvest/research/preserving-the-harvest-how-to-preserve-chokecherries
  "7f2bf818-059d-446f-b4d2-fad148660c11", // hazelnut to beechnut
  "fd37135c-3ed0-4e5a-a37a-78bb4cbe829c", // sour cherry to chokecherry
  // Withhold reviewed direct recommendations for bitter seed/kernel material.
  // This does not hide unrelated rows or commercially formulated extracts.
  // https://www.fda.gov/food/chemical-contaminants-pesticides/natural-toxins-food
  "1eb841a6-0fc0-4ccb-947f-991cc6f1939f", // almond extract to bitter almond
  "76f8344b-b761-403d-8d51-7769c1b00e00", // bitter almond to Chinese almond
  "d1829df3-b4e7-478b-9dab-d61a147a67bd", // apricot kernel preparation card
  "865a09b0-3311-4671-8a45-d5b4e5262d78", // apricot kernel to bitter almond
  "17b01595-7921-4b47-b2e6-2878a0e85c16", // mahlab to ground Chinese almond
  // An unidentified essential oil is not a food flavoring recommendation.
  // https://www.poison.org/articles/essential-oils
  "a7748863-ac2f-423e-8e0b-424c69c1b722", // orange extract to generic essential oil
];
// The imported dried-porcini-to-ground-turkey pair has no reviewed culinary
// basis. Withhold only the observed unqualified formulation; leave the source,
// unrelated turkey rows, and any subsequently edited formulation intact.
const UNQUALIFIED_DRIED_PORCINI_PAIR = {"id":"1d8f94ce-c1b2-4d64-b657-3e724ea6fbd7","ingredient_id":"2a591a55-954e-471f-b1ad-9dde76672bbe","text":"ground turkey (general)","signature":"dried porcini mushroom => ground turkey | context:general","provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c2374ab2","ingredient_processed_id":"d270ee92","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]} as const;

// Suppress only reviewed unqualified catalog imports that are not swaps,
// including equipment and unrelated recipe companions. Preserve edited rows.
const REVIEWED_NON_SUBSTITUTE_IMPORTS = [
  // Exact raw food-to-equipment companion artifacts; legitimate wrapper/tool alternatives remain.
  {"id":"bf78e3b7-c9a7-46ba-b899-a7ebd4c1264c","ingredientId":"c435413b-8b95-467d-9981-d6c02d237787","text":"toothpick (general)","context":"general","signature":"bacon => toothpick | context:general","components":[{"item":"toothpick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fabbf585","ingredient_processed_id":"5da77ceb","substitution_original_id":"1a68cbaa","substitution_processed_id":"5ae8fb03"}]},
  {"id":"fae55b72-a771-4c7e-a161-6fd890a01092","ingredientId":"5237d46b-1fec-4f05-8724-1c3f33b6bafa","text":"parchment paper (dairy)","context":"dairy","signature":"butternut squash => parchment paper | context:dairy","components":[{"item":"parchment paper"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0e571174","ingredient_processed_id":"53065461","substitution_original_id":"a66863ca","substitution_processed_id":"69b1c9fe"}]},
  {"id":"3a80fe65-08c1-4b3e-8026-7cb7de52b18c","ingredientId":"a1fc28c3-c541-44a8-9fd8-2286e849e95a","text":"cheesecloth (dairy)","context":"dairy","signature":"cardamom pod => cheesecloth | context:dairy","components":[{"item":"cheesecloth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c9d71020","ingredient_processed_id":"06ca3fae","substitution_original_id":"7c4fbdcb","substitution_processed_id":"ec833447"}]},
  {"id":"a4c9c28b-56dc-42b2-924c-a6882103231b","ingredientId":"f5e51ffc-abe6-46d5-a357-6993a015efdc","text":"parchment paper (general)","context":"general","signature":"chicken wing => parchment paper | context:general","components":[{"item":"parchment paper"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"9a9bbb09","ingredient_processed_id":"7fcf01d7","substitution_original_id":"a66863ca","substitution_processed_id":"69b1c9fe"}]},
  {"id":"00aed87c-0912-413b-8e15-3b57f3aeca4e","ingredientId":"eee4d3fe-3178-466c-8704-d7ddc88de9fa","text":"parchment paper (general)","context":"general","signature":"chocolate chip => parchment paper | context:general","components":[{"item":"parchment paper"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"33a2d9cb","ingredient_processed_id":"920dbc64","substitution_original_id":"a66863ca","substitution_processed_id":"69b1c9fe"}]},
  {"id":"b03d33b0-54e0-4ce0-9e2f-993c9e562da2","ingredientId":"961a0d1c-9774-46cc-bc97-abd12ac244a6","text":"parchment paper (general)","context":"general","signature":"corn flake => parchment paper | context:general","components":[{"item":"parchment paper"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e47380cc","ingredient_processed_id":"420663fc","substitution_original_id":"a66863ca","substitution_processed_id":"69b1c9fe"}]},
  {"id":"c55efef0-b586-4a6f-be35-94a8e31db6d9","ingredientId":"c624a66b-c95e-4215-a6d9-9be0d576c326","text":"paper towel (general)","context":"general","signature":"cucumber => paper towel | context:general","components":[{"item":"paper towel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"11fd421e","ingredient_processed_id":"64099072","substitution_original_id":"472a11e3","substitution_processed_id":"7aebc00a"}]},
  {"id":"b4bd4a9a-223b-426e-b9b6-dfa41340757e","ingredientId":"e7d27650-2cf8-4183-943f-7c14b3ac92e3","text":"cheesecloth (dairy)","context":"dairy","signature":"ground coffee => cheesecloth | context:dairy","components":[{"item":"cheesecloth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55c7b46f","ingredient_processed_id":"4c21a157","substitution_original_id":"7c4fbdcb","substitution_processed_id":"ec833447"}]},
  {"id":"eded0972-1761-40aa-acfc-38fa3a9bb654","ingredientId":"0a6c6632-3fc7-4b55-a40a-daa5a9870686","text":"paper towel (general)","context":"general","signature":"hamburger => paper towel | context:general","components":[{"item":"paper towel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2c4caa8a","ingredient_processed_id":"42b2de5b","substitution_original_id":"472a11e3","substitution_processed_id":"7aebc00a"}]},
  {"id":"510e58a1-9fb6-4c30-9746-210f5a10a2a8","ingredientId":"16d957f1-2a15-4c96-8b2c-eddebcabb2a3","text":"aluminum foil (general)","context":"general","signature":"head of garlic => aluminum foil | context:general","components":[{"item":"aluminum foil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"adcdb588","ingredient_processed_id":"d32e91c3","substitution_original_id":"82df40e0","substitution_processed_id":"5ae8fb03"}]},
  {"id":"c7f3830b-1cf3-4886-9c67-648b7b05c96e","ingredientId":"b87a6ae0-4601-4724-bf09-5efe24040ad5","text":"paper towel (seasoning)","context":"seasoning","signature":"italian sausage => paper towel | context:seasoning","components":[{"item":"paper towel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3499a028","ingredient_processed_id":"63082dab","substitution_original_id":"472a11e3","substitution_processed_id":"7aebc00a"}]},
  {"id":"8a68f729-01db-4f8c-aba0-0157615b14c9","ingredientId":"8f8287d9-00a6-416e-bf16-9b24948495d2","text":"toothpick (dairy)","context":"dairy","signature":"miniature peanut butter cup => toothpick | context:dairy","components":[{"item":"toothpick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"9ab8f755","ingredient_processed_id":"5ae8fb03","substitution_original_id":"1a68cbaa","substitution_processed_id":"5ae8fb03"}]},
  {"id":"b0825c51-2d66-4451-98c4-9e895aed8bb7","ingredientId":"e84724ad-b519-4dd7-907e-9131164c015d","text":"paper towel (general)","context":"general","signature":"new potato => paper towel | context:general","components":[{"item":"paper towel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"69ded008","ingredient_processed_id":"5ae8fb03","substitution_original_id":"472a11e3","substitution_processed_id":"7aebc00a"}]},
  {"id":"54095f7d-d99d-4e87-ba93-8e14222fbc6a","ingredientId":"70e39cd2-33df-450c-a54e-141940e65b7e","text":"wax paper (seasoning)","context":"seasoning","signature":"pumpkin seed => wax paper | context:seasoning","components":[{"item":"wax paper"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3e5817d6","ingredient_processed_id":"fb526823","substitution_original_id":"724ea536","substitution_processed_id":"80069215"}]},
  {"id":"a903efa9-81d3-4c64-bf1f-6d6890bd90bb","ingredientId":"89fda74c-2d9e-444e-81e2-75d40a327219","text":"aluminum foil (baking)","context":"baking","signature":"seasoned bread crumb => aluminum foil | context:baking","components":[{"item":"aluminum foil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a3c6b2a4","ingredient_processed_id":"705f5e1f","substitution_original_id":"82df40e0","substitution_processed_id":"5ae8fb03"}]},
  {"id":"3d7442d7-130b-48bb-bdc3-ffdd34268112","ingredientId":"0077f929-0682-4598-a209-9c627ad89ff6","text":"paper towel (general)","context":"general","signature":"shrimp => paper towel | context:general","components":[{"item":"paper towel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6430d793","ingredient_processed_id":"50533936","substitution_original_id":"472a11e3","substitution_processed_id":"7aebc00a"}]},
  // Exact reviewed unrelated raw-only imports; do not generalize across ingredient labels.
  {"id":"a5e1a107-ae43-46a1-ad04-86243ba1d3d5","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"batter (seasoning)","context":"seasoning","signature":"ground nutmeg => batter | context:seasoning","components":[{"item":"batter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"5f131520","substitution_processed_id":"a2989578"}]},
  {"id":"34de6461-5a51-4499-af72-c32ed346061f","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"chocolate cake mix (seasoning)","context":"seasoning","signature":"ground nutmeg => chocolate cake mix | context:seasoning","components":[{"item":"chocolate cake mix"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"a74cf49a","substitution_processed_id":"c4e7d516"}]},
  {"id":"7c57a772-95bd-499d-84ec-46795254f025","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"vegetable oil (seasoning)","context":"seasoning","signature":"ground nutmeg => vegetable oil | context:seasoning","components":[{"item":"vegetable oil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"013c62af","substitution_processed_id":"dd59b086"}]},
  {"id":"15efed3b-07f6-47d2-aa89-b8f1fac347ca","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"gingerbread (seasoning)","context":"seasoning","signature":"ground nutmeg => gingerbread | context:seasoning","components":[{"item":"gingerbread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"975affbe","substitution_processed_id":"e050639a"}]},
  {"id":"05a488a4-20bc-4abd-ba9d-bde4e9e273e1","ingredientId":"9a37b4e1-f674-4ed2-93b1-18f57ef6657b","text":"extra virgin olive oil (seasoning)","context":"seasoning","signature":"allspice => extra virgin olive oil | context:seasoning","components":[{"item":"extra virgin olive oil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"21370a20","ingredient_processed_id":"f18617f2","substitution_original_id":"d50dde66","substitution_processed_id":"2722bb7d"}]},
  {"id":"620fccff-4b64-4b63-a331-5a2af9992bb2","ingredientId":"9a37b4e1-f674-4ed2-93b1-18f57ef6657b","text":"red miso (seasoning)","context":"seasoning","signature":"allspice => red miso | context:seasoning","components":[{"item":"red miso"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"21370a20","ingredient_processed_id":"f18617f2","substitution_original_id":"362db313","substitution_processed_id":"b1508b6b"}]},
  {"id":"7b317e56-fb8e-4637-aa4a-b1b50f02ffa3","ingredientId":"77d82b19-d8dd-4c15-9f67-858570fbc472","text":"cake (general)","context":"general","signature":"applesauce => cake | context:general","components":[{"item":"cake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"47469491","ingredient_processed_id":"404abc1a","substitution_original_id":"67a38751","substitution_processed_id":"0bf73583"}]},
  {"id":"17211484-995f-407b-bfdc-5cff5c492d8f","ingredientId":"b835e58e-8a75-4f7c-958d-d756e852eeb6","text":"rutabaga (general)","context":"general","signature":"lard => rutabaga | context:general","components":[{"item":"rutabaga"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7dd6f74a","ingredient_processed_id":"5e374376","substitution_original_id":"a7904e6a","substitution_processed_id":"7fd6e6f2"}]},
  {"id":"1711f582-80de-40b3-b30e-db3562248b74","ingredientId":"77d82b19-d8dd-4c15-9f67-858570fbc472","text":"rice (general)","context":"general","signature":"applesauce => rice | context:general","components":[{"item":"rice"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"47469491","ingredient_processed_id":"404abc1a","substitution_original_id":"c973ea82","substitution_processed_id":"0ab9a03c"}]},
  {"id":"74a36998-b63a-4859-8f83-27eaf98300f3","ingredientId":"018e2dd3-ac62-4dd3-b768-3b25a8840204","text":"spinach (general)","context":"general","signature":"mango powder => spinach | context:general","components":[{"item":"spinach"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"bc75f610","ingredient_processed_id":"17d34c2f","substitution_original_id":"758eb5db","substitution_processed_id":"839c2a37"}]},
  {"id":"5efda7cb-f85a-40b4-96b3-7a7b63fcbdf1","ingredientId":"43349aca-b6de-414e-be72-220695ce4e45","text":"serrano ham (general)","context":"general","signature":"arugula => serrano ham | context:general","components":[{"item":"serrano ham"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4745b1e3","ingredient_processed_id":"4efdfe5b","substitution_original_id":"cd99dd12","substitution_processed_id":"1a24f7df"}]},
  {"id":"2877dcf2-4fe0-4088-aa96-2b4715c4c31c","ingredientId":"e397310a-6b56-4018-b798-3967ee0c6843","text":"spray bottle (general)","context":"general","signature":"apple juice => spray bottle | context:general","components":[{"item":"spray bottle"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3ad3929e","ingredient_processed_id":"003f82e1","substitution_original_id":"f171908c","substitution_processed_id":"7256c4cd"}]},
  {"id":"10c41e47-ea5c-4b67-92e3-62502f46aefc","ingredientId":"9a37b4e1-f674-4ed2-93b1-18f57ef6657b","text":"whole wheat flour (baking)","context":"baking","signature":"allspice => whole wheat flour | context:baking","components":[{"item":"whole wheat flour"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"21370a20","ingredient_processed_id":"f18617f2","substitution_original_id":"028a4d39","substitution_processed_id":"34566911"}]},
  // Narrowly reviewed raw-only unrelated suggestions; retain corrected recipes and other IDs.
  {"id":"1fc7ccb7-2c27-4f4e-b6cf-e998f6d51732","ingredientId":"4cfc4c80-95c8-44e9-ad0c-64b40b93f6ab","text":"broccoli (general)","context":"general","signature":"hoisin sauce => broccoli | context:general","components":[{"item":"broccoli"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d67fa8fc","ingredient_processed_id":"bb1fddbc","substitution_original_id":"126ebd21","substitution_processed_id":"c2274c3c"}]},
  {"id":"009b460d-ea08-490d-b4ed-85a0f32c5cbf","ingredientId":"4cfc4c80-95c8-44e9-ad0c-64b40b93f6ab","text":"water (general)","context":"general","signature":"hoisin sauce => water | context:general","components":[{"item":"water"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d67fa8fc","ingredient_processed_id":"bb1fddbc","substitution_original_id":"58033b08","substitution_processed_id":"7f325772"}]},
  {"id":"a6251e50-8e0b-4055-ae6f-e888692eb969","ingredientId":"64c8d34e-f490-432a-bcfe-e1059cae446a","text":"bread (general)","context":"general","signature":"horseradish => bread | context:general","components":[{"item":"bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0392ae7b","ingredient_processed_id":"659e623b","substitution_original_id":"992656ea","substitution_processed_id":"9e27565f"}]},
  {"id":"2113c8bc-8246-4391-a7f9-86ec5cffdacd","ingredientId":"64c8d34e-f490-432a-bcfe-e1059cae446a","text":"crescent roll (general)","context":"general","signature":"horseradish => crescent roll | context:general","components":[{"item":"crescent roll"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0392ae7b","ingredient_processed_id":"659e623b","substitution_original_id":"966c2d01","substitution_processed_id":"8282d9df"}]},
  {"id":"2e46ff9f-7d24-40f7-a20f-1e3aa2b34e74","ingredientId":"64c8d34e-f490-432a-bcfe-e1059cae446a","text":"fat (general)","context":"general","signature":"horseradish => fat | context:general","components":[{"item":"fat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0392ae7b","ingredient_processed_id":"659e623b","substitution_original_id":"4fb4d8f2","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e9b881b2-ba48-4da4-abd7-5d40d36b3c96","ingredientId":"561da82f-e914-409d-9ce7-5f5476f1dfd9","text":"ham (general)","context":"general","signature":"egg noodle => ham | context:general","components":[{"item":"ham"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e011c86b","ingredient_processed_id":"5739b86d","substitution_original_id":"9fd91988","substitution_processed_id":"1a24f7df"}]},
  {"id":"b7729169-e6b9-46c3-ae40-7af10df1ff0a","ingredientId":"561da82f-e914-409d-9ce7-5f5476f1dfd9","text":"broth (general)","context":"general","signature":"egg noodle => broth | context:general","components":[{"item":"broth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e011c86b","ingredient_processed_id":"5739b86d","substitution_original_id":"42830edc","substitution_processed_id":"359472bf"}]},
  {"id":"13ea04cd-3097-4fb2-a2fc-eccd911e8284","ingredientId":"f6f83e7d-b505-412a-aa07-3bbb0f1b28b7","text":"ground round (general)","context":"general","signature":"curry powder => ground round | context:general","components":[{"item":"ground round"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"04c2176b","ingredient_processed_id":"2ce32b4b","substitution_original_id":"63f9bbcf","substitution_processed_id":"e82cc65a"}]},
  {"id":"b66b4d5e-e22f-40f1-890a-90e7f67eaa00","ingredientId":"f6f83e7d-b505-412a-aa07-3bbb0f1b28b7","text":"rice wine (general)","context":"general","signature":"curry powder => rice wine | context:general","components":[{"item":"rice wine"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"04c2176b","ingredient_processed_id":"2ce32b4b","substitution_original_id":"9031f19d","substitution_processed_id":"5691f4ed"}]},
  {"id":"1f6dfd59-1c91-4b6f-892f-7928d818a35c","ingredientId":"f6f83e7d-b505-412a-aa07-3bbb0f1b28b7","text":"chicken (general)","context":"general","signature":"curry powder => chicken | context:general","components":[{"item":"chicken"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"04c2176b","ingredient_processed_id":"2ce32b4b","substitution_original_id":"8444feb4","substitution_processed_id":"52ca0740"}]},
  {"id":"d3b1ad47-d73b-4e32-ae5d-59ba6aec349b","ingredientId":"f6f83e7d-b505-412a-aa07-3bbb0f1b28b7","text":"chicken breast (general)","context":"general","signature":"curry powder => chicken breast | context:general","components":[{"item":"chicken breast"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"04c2176b","ingredient_processed_id":"2ce32b4b","substitution_original_id":"664be391","substitution_processed_id":"2e1472fb"}]},
  {"id":"72c804da-259f-478d-be85-78644db14016","ingredientId":"f6f83e7d-b505-412a-aa07-3bbb0f1b28b7","text":"fish (general)","context":"general","signature":"curry powder => fish | context:general","components":[{"item":"fish"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"04c2176b","ingredient_processed_id":"2ce32b4b","substitution_original_id":"25e739e7","substitution_processed_id":"697a3062"}]},
  {"id":"ffca98d7-4cf4-494f-bfc2-e375c626df66","ingredientId":"561da82f-e914-409d-9ce7-5f5476f1dfd9","text":"chicken thigh (general)","context":"general","signature":"egg noodle => chicken thigh | context:general","components":[{"item":"chicken thigh"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e011c86b","ingredient_processed_id":"5739b86d","substitution_original_id":"4500668e","substitution_processed_id":"408c90ee"}]},
  {"id":"c525fbc6-54c4-433f-8f14-da3fc9abde15","ingredientId":"561da82f-e914-409d-9ce7-5f5476f1dfd9","text":"soya sauce (general)","context":"general","signature":"egg noodle => soya sauce | context:general","components":[{"item":"soya sauce"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e011c86b","ingredient_processed_id":"5739b86d","substitution_original_id":"7ae43a3b","substitution_processed_id":"dab33b61"}]},
  {"id":"cc122e8f-269d-4ae1-bfa6-127fe877fea9","ingredientId":"b9f4ec19-198a-4de0-bf6f-adfd62f8451f","text":"cooking spray (general)","context":"general","signature":"eggplant => cooking spray | context:general","components":[{"item":"cooking spray"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"03248cc4","ingredient_processed_id":"3041aed5","substitution_original_id":"05807066","substitution_processed_id":"1e401571"}]},
  {"id":"c5b79b51-79be-4c0f-aa5f-fc7ddcba87e6","ingredientId":"b9f4ec19-198a-4de0-bf6f-adfd62f8451f","text":"liquid (general)","context":"general","signature":"eggplant => liquid | context:general","components":[{"item":"liquid"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"03248cc4","ingredient_processed_id":"3041aed5","substitution_original_id":"755fbfd1","substitution_processed_id":"dde25e8b"}]},
  {"id":"33b49dff-b00c-4300-b7f9-219194d15392","ingredientId":"b9f4ec19-198a-4de0-bf6f-adfd62f8451f","text":"soup (general)","context":"general","signature":"eggplant => soup | context:general","components":[{"item":"soup"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"03248cc4","ingredient_processed_id":"3041aed5","substitution_original_id":"97753bc5","substitution_processed_id":"c5c66ef1"}]},
  {"id":"286dce71-8abd-4dbb-8962-a10f4ae171a5","ingredientId":"2c5edaa2-42de-40fa-a758-3ad6e0875450","text":"water (general)","context":"general","signature":"curry leaf => water | context:general","components":[{"item":"water"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f4b24775","ingredient_processed_id":"23f9094f","substitution_original_id":"58033b08","substitution_processed_id":"7f325772"}]},
  // Bare color/adjective fragments verified against current Direct rows and raw provenance; no broad text filter.
  {"id":"0068c293-5b0c-495d-91ef-f482563c2e47","ingredientId":"73f89592-b435-4865-bbde-6f54d95bbc07","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"635a8cc6","ingredient_processed_id":"ac993328","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"pasilla chile => green | context:general"},
  {"id":"03e1c472-f344-418d-b5d8-9b60556e2590","ingredientId":"ebc17a65-29d2-4690-bc76-fc830765953a","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0a141496","ingredient_processed_id":"2c412a1f","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"nut => green | context:general"},
  {"id":"04a8f09e-ae48-4f0d-ab73-dc9ed58e84d7","ingredientId":"e4b94d85-cc85-47f8-bf31-2216cc22ad95","text":"snow (seasoning)","context":"seasoning","components":[{"item":"snow"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c6772393","ingredient_processed_id":"2fe6df30","substitution_original_id":"5346d2f3","substitution_processed_id":"45928d22"}],"signature":"thyme => snow | context:seasoning"},
  {"id":"076ebec8-4785-44e3-8d6b-4d5093f6c3ad","ingredientId":"acd6d99d-a330-48e3-9bc9-35df6c550533","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a4875292","ingredient_processed_id":"eb855b01","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"yellow curry paste => green | context:general"},
  {"id":"0aa12944-085e-4529-9760-82e79a3e7018","ingredientId":"f53c548e-77d7-45b0-bafa-5b28e072141b","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"550792d3","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"mushroom => green | context:general"},
  {"id":"111db0f3-2d20-45a1-a902-e7681fd83d87","ingredientId":"a581ec64-dfdb-4359-8a2b-f58f905183ce","text":"snow (general)","context":"general","components":[{"item":"snow"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"dfe98a6a","ingredient_processed_id":"7f79c335","substitution_original_id":"5346d2f3","substitution_processed_id":"45928d22"}],"signature":"steak => snow | context:general"},
  {"id":"1372f694-d081-446e-b16e-ed384dd0f84f","ingredientId":"f2462a91-63d3-43fe-95fc-a4b6140d3803","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6e1fb52c","ingredient_processed_id":"20f32ce8","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"whiskey => green | context:general"},
  {"id":"15a62661-a8b9-43f8-9960-ac2487ed41ab","ingredientId":"ddd34f2c-e44e-4950-a713-e39ff6bfd010","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"796ffc88","ingredient_processed_id":"0b58cb3a","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"ketchup => green | context:general"},
  {"id":"2066e0b6-dcde-4a6f-9ba7-b627e46bc736","ingredientId":"7056f197-af9b-4a06-91ad-c6c90ebb04e5","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"eb5701ff","ingredient_processed_id":"a909f016","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"mussel => green | context:general"},
  {"id":"22fbeba6-e9e5-47fe-8f9a-573b3ebb3874","ingredientId":"7b1a7341-7a23-48a5-8636-743142ef4bef","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"393b9875","ingredient_processed_id":"c97cf4af","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"pea => green | context:general"},
  {"id":"2c222b72-702e-4b33-be6a-01dec4097634","ingredientId":"747059ed-5ca3-4925-9abc-eb51a97e140b","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2326db68","ingredient_processed_id":"401de327","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"zucchini => green | context:general"},
  {"id":"2c934bd1-e2ac-48cc-b291-9650f03ab5b6","ingredientId":"a7cbbab0-377a-4a19-b622-a544f82c6b00","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"66bd1884","ingredient_processed_id":"f12755bc","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"chili sauce => green | context:general"},
  {"id":"2ce88238-6850-4d55-8a18-b8274a2e663d","ingredientId":"ab0af363-c125-4e97-b21e-9dd74cc72d41","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"71fdb123","ingredient_processed_id":"80a31e33","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"yellow squash => green | context:general"},
  {"id":"2d762c15-9b36-4e64-b4b9-5b5b4c8f0d17","ingredientId":"e6907b81-ba81-49a7-8c21-2317556f5755","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"961a602f","ingredient_processed_id":"839c2a37","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"baby spinach => green | context:general"},
  {"id":"2ebc1b76-b3ab-435a-8978-1d274ddbcbb4","ingredientId":"5a524a2b-8aa3-419f-b5cd-e330acb43d03","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"758eb5db","ingredient_processed_id":"839c2a37","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"spinach => green | context:general"},
  {"id":"33e387a7-aec2-4a59-8e42-72648a5d7ce6","ingredientId":"7269fd28-732b-4da0-be73-aad49434f8d6","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"baae3b6d","ingredient_processed_id":"174d61aa","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"white vinegar => green | context:general"},
  {"id":"4540b8b5-c9d8-46da-bdec-110535f0157e","ingredientId":"3002e26d-54da-475a-a45d-20a3608600cc","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2ff63edc","ingredient_processed_id":"c2274c3c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"frozen chopped broccoli => green | context:general"},
  {"id":"49f8510c-4d70-45e3-b025-92fffc5c7566","ingredientId":"a491a61e-11b6-4aef-aa66-5dc0840bdcec","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"126ebd21","ingredient_processed_id":"c2274c3c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"broccoli => green | context:general"},
  {"id":"4f68a000-03ec-4d14-a225-3e9115211115","ingredientId":"704d58b1-617b-4dec-8c69-a54723370da9","text":"green (seasoning)","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b789b240","ingredient_processed_id":"9c32c00e","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"garlic powder with parsley => green | context:seasoning"},
  {"id":"5291b077-4c75-4765-91bd-9cc708fc876f","ingredientId":"e24dd4cd-377a-4366-af76-08f2316be75f","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5baeba92","ingredient_processed_id":"0fc1bea8","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"semi sweet chocolate chip => green | context:general"},
  {"id":"5b93a118-6881-4b7b-b3c0-4c4a80ee3faf","ingredientId":"816d2bea-6ff2-4f17-918d-5a13c5e0f4b9","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"32a5ce43","ingredient_processed_id":"12ce7e42","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"kale leaf => green | context:general"},
  {"id":"5ff5a312-0e32-44fb-b1e3-7a5db445654b","ingredientId":"f54cf883-259d-4701-b7b3-dd31b4c4f465","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"24f1bde2","ingredient_processed_id":"4bd989fa","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"lollipop => green | context:general"},
  {"id":"64279fb1-7e3d-4e43-8df5-801193746fc1","ingredientId":"2d674a65-2848-41e3-9066-28388183fe1b","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4e85af9b","ingredient_processed_id":"b601cd4e","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"prawn => green | context:general"},
  {"id":"751c85d5-d3c4-418b-b38d-a85668a22362","ingredientId":"5b885206-f428-406e-b630-d2b15b0ce7b7","text":"green (seasoning)","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f540dec0","ingredient_processed_id":"81d1954c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"red pepper flake => green | context:seasoning"},
  {"id":"7727fb6b-eee0-4644-b1be-8acedbdbacc2","ingredientId":"a12e88c3-1950-4482-b530-3be0fc1ffc90","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0af6e1a4","ingredient_processed_id":"8e1977d0","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"lettuce => green | context:general"},
  {"id":"79507641-e036-476e-abfc-476fa6110640","ingredientId":"b1febbd5-0140-4097-befd-04e536671bdf","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"593e0fbc","ingredient_processed_id":"99680a33","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"broccoli floret => green | context:general"},
  {"id":"7d652016-8db1-42cd-a9a5-73d789bce2b8","ingredientId":"7e8e5a18-3d61-4f68-9bea-2e9f156ce04c","text":"green (dairy)","context":"dairy","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4d31a31","ingredient_processed_id":"f87e5449","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"parmigiano reggiano cheese => green | context:dairy"},
  {"id":"81e15631-d86f-4028-85a7-06504926d355","ingredientId":"f923b8b9-5dec-4ec3-a57e-fb9b4c18e869","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40c3ffa2","ingredient_processed_id":"b9dd7860","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"tomato => green | context:general"},
  {"id":"98a4d5cc-aa4d-4f97-b29f-ee292b9947ce","ingredientId":"81b9c07c-0ac3-4532-9b0d-7632021bfda8","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"673e982c","ingredient_processed_id":"2ca2cc6b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"pak choi => green | context:general"},
  {"id":"a1ea9eb4-56c2-46d1-bf8f-ab1fad420b2b","ingredientId":"9ed9391f-adba-4a4a-aeda-6f0ac3056aeb","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4d1b98cb","ingredient_processed_id":"2825d602","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"jalapeno jelly => green | context:general"},
  {"id":"a6573c03-0380-40a6-b111-1a78f5bd225c","ingredientId":"69ffc7d0-ad3b-4c9b-8586-1f31a78d6c80","text":"green (seasoning)","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1650fa45","ingredient_processed_id":"2ceb0a3c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"crushed red pepper flake => green | context:seasoning"},
  {"id":"b7a2491f-d3ed-412e-87b1-8e335917625d","ingredientId":"4983b1b6-0dcc-4873-8fb7-8b661779d083","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"54bbcfff","ingredient_processed_id":"7f98ff05","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"celery => green | context:general"},
  {"id":"b9b0e72f-16f5-4d3c-a3ae-bb70019f255f","ingredientId":"ad900a27-42a6-40f3-8865-7f1d34d1cd5a","text":"green (seasoning)","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6d016b32","ingredient_processed_id":"a2cb36e6","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"pepper => green | context:seasoning"},
  {"id":"b9e5975c-d8cf-4d5d-9dba-535d385e4256","ingredientId":"741d24a6-cb5d-4f5f-b304-c76dd72c790d","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"37927676","ingredient_processed_id":"839c2a37","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"baby spinach leaf => green | context:general"},
  {"id":"d5380658-f7ce-437a-9345-321b1dc71660","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"shallot => green | context:general"},
  {"id":"d5551a9c-a31e-43c7-8874-46008cbe035b","ingredientId":"f04aa9fe-90e0-4a27-8752-c96a14ed930f","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0101f0d8","ingredient_processed_id":"6604c9dd","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"jalapeno juice => green | context:general"},
  {"id":"d725956a-e5eb-43b1-9a9e-82770db990c2","ingredientId":"f1dd3f8b-c9cc-4e6c-a37d-63ad98c9cf49","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"cfa5e12b","ingredient_processed_id":"b3456630","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"orange juice => green | context:general"},
  {"id":"d7e48262-b4f5-46a1-ac0a-d81185be5f51","ingredientId":"5cd6d2da-05b6-4a6e-a5d4-3eb5e035d305","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"037fb4c6","ingredient_processed_id":"5ae8fb03","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"rotel => green | context:general"},
  {"id":"ee48c95f-9763-49c8-9486-66431c82f787","ingredientId":"3de17606-342b-46d0-b2b9-ee4306e139db","text":"green (dairy)","context":"dairy","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0d5621e0","ingredient_processed_id":"40ab0bea","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"shredded cheddar cheese => green | context:dairy"},
  {"id":"efe55a83-bdb7-4533-a264-6d30547b82de","ingredientId":"752c5a59-aa3b-49c6-aef5-556f1b277c63","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"df2edd25","ingredient_processed_id":"839c2a37","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"fresh spinach => green | context:general"},
  {"id":"f39e12f9-5527-4a8d-80bf-671a6a61b27a","ingredientId":"75262b5c-2e43-40e6-a4f5-ac26dc80d289","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"9e8b06d6","ingredient_processed_id":"76f3d18c","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"frozen green bean => green | context:general"},
  {"id":"f59fb223-14e2-4530-9fef-fddf9cfc85db","ingredientId":"43349aca-b6de-414e-be72-220695ce4e45","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4745b1e3","ingredient_processed_id":"4efdfe5b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"arugula => green | context:general"},
  {"id":"f637fcd9-8d4e-4b9e-81cc-86c99624789c","ingredientId":"15264bb6-e791-4fe9-9852-1f2b492b975f","text":"green (general)","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5764152a","ingredient_processed_id":"c4d4ac69","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"signature":"romaine lettuce => green | context:general"},
  // Exact unqualified source-import fragments from surveyed Direct cards.
  // These unrelated foods/ingredients are not usable swaps; preserve any edited formulation.
  {"id":"66425ded-22c8-424f-b37b-a8e269115000","ingredientId":"44cf6232-39a9-4d96-8975-d33594027773","text":"cookie (general)","context":"general","signature":"chicken => cookie | context:general","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8444feb4","ingredient_processed_id":"52ca0740","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},
  {"id":"f64030ac-315a-452e-a515-bac082018f6e","ingredientId":"44cf6232-39a9-4d96-8975-d33594027773","text":"garlic (general)","context":"general","signature":"chicken => garlic | context:general","components":[{"item":"garlic"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8444feb4","ingredient_processed_id":"52ca0740","substitution_original_id":"9a028b75","substitution_processed_id":"b047271a"}]},
  {"id":"7429a772-a056-40c3-a690-f4b868b91702","ingredientId":"44cf6232-39a9-4d96-8975-d33594027773","text":"green onion (general)","context":"general","signature":"chicken => green onion | context:general","components":[{"item":"green onion"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8444feb4","ingredient_processed_id":"52ca0740","substitution_original_id":"8e5f81d0","substitution_processed_id":"a7831a82"}]},
  {"id":"f536224b-d884-46dc-8069-bc62f44d6896","ingredientId":"44cf6232-39a9-4d96-8975-d33594027773","text":"walla walla onion (general)","context":"general","signature":"chicken => walla walla onion | context:general","components":[{"item":"walla walla onion"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8444feb4","ingredient_processed_id":"52ca0740","substitution_original_id":"ee8b0021","substitution_processed_id":"e4be9e48"}]},
  {"id":"935783c4-fa64-4c92-8190-7dad5eb428c4","ingredientId":"921a4fbd-70f9-404a-a6c8-f9e4f10fa6f8","text":"evaporated milk (dairy)","context":"dairy","signature":"fresh thyme => evaporated milk | context:dairy","components":[{"item":"evaporated milk"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7e0dcf33","ingredient_processed_id":"2fe6df30","substitution_original_id":"fbd5c1a9","substitution_processed_id":"ebbe30da"}]},
  {"id":"031c57e8-e05f-47b0-b972-9b3aa927a41d","ingredientId":"921a4fbd-70f9-404a-a6c8-f9e4f10fa6f8","text":"sirloin steak (seasoning)","context":"seasoning","signature":"fresh thyme => sirloin steak | context:seasoning","components":[{"item":"sirloin steak"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7e0dcf33","ingredient_processed_id":"2fe6df30","substitution_original_id":"7be24ae4","substitution_processed_id":"fe14e852"}]},
  {"id":"28612310-b23b-4d09-9adf-d280b1450fcc","ingredientId":"921a4fbd-70f9-404a-a6c8-f9e4f10fa6f8","text":"soup (seasoning)","context":"seasoning","signature":"fresh thyme => soup | context:seasoning","components":[{"item":"soup"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7e0dcf33","ingredient_processed_id":"2fe6df30","substitution_original_id":"97753bc5","substitution_processed_id":"c5c66ef1"}]},
  {"id":"45b1e48d-600c-4b25-ba0f-8afde8ab3d09","ingredientId":"b9b6a683-bf15-4e39-ad50-4e652aa531e2","text":"ham (general)","context":"general","signature":"english muffin => ham | context:general","components":[{"item":"ham"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"190c812a","ingredient_processed_id":"6824184c","substitution_original_id":"9fd91988","substitution_processed_id":"1a24f7df"}]},
  {"id":"0ecbf889-eb7b-44cc-adfb-4eddd7a0f373","ingredientId":"b9b6a683-bf15-4e39-ad50-4e652aa531e2","text":"homemade mayonnaise (general)","context":"general","signature":"english muffin => homemade mayonnaise | context:general","components":[{"item":"homemade mayonnaise"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"190c812a","ingredient_processed_id":"6824184c","substitution_original_id":"3f03c69c","substitution_processed_id":"336c3a47"}]},
  {"id":"73eaa1b3-f233-4cd5-a93a-ae15274f6c72","ingredientId":"d9368758-e6d3-4966-a0c7-25e0b539257c","text":"bean (general)","context":"general","signature":"vodka => bean | context:general","components":[{"item":"bean"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f30192ec","ingredient_processed_id":"6c82d0b3","substitution_original_id":"19a8a52b","substitution_processed_id":"3bfb0edb"}]},
  {"id":"621b6a47-350a-482a-b98c-4eefcbcb7e6e","ingredientId":"d9368758-e6d3-4966-a0c7-25e0b539257c","text":"coconut oil (general)","context":"general","signature":"vodka => coconut oil | context:general","components":[{"item":"coconut oil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f30192ec","ingredient_processed_id":"6c82d0b3","substitution_original_id":"a9550ddf","substitution_processed_id":"04c16955"}]},
  {"id":"68d208b3-5c41-4ff5-8806-d48b1bda93c3","ingredientId":"4eddcf97-485c-4968-95af-680c480a737d","text":"goose (general)","context":"general","signature":"vodka => goose | context:general","components":[{"item":"goose"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f30192ec","ingredient_processed_id":"6c82d0b3","substitution_original_id":"16ff1686","substitution_processed_id":"75ad244d"}]},
  {"id":"0f215b12-290f-4819-b11c-c1c6c7414143","ingredientId":"4eddcf97-485c-4968-95af-680c480a737d","text":"potato (general)","context":"general","signature":"vodka => potato | context:general","components":[{"item":"potato"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f30192ec","ingredient_processed_id":"6c82d0b3","substitution_original_id":"a65d28b7","substitution_processed_id":"bf4a783b"}]},
  {"id":"5caa4775-4009-4d46-9040-31ad7c73cd8e","ingredientId":"0c1825ef-4add-4741-a7e9-a206af34742b","text":"egg noodle (dairy)","context":"dairy","signature":"american cheese => egg noodle | context:dairy","components":[{"item":"egg noodle"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"894b5a1b","ingredient_processed_id":"f8c9cdc1","substitution_original_id":"e011c86b","substitution_processed_id":"5739b86d"}]},
  {"id":"af9a0a8c-6bb0-4efb-8298-72b9cd7adbbd","ingredientId":"0c1825ef-4add-4741-a7e9-a206af34742b","text":"yukon gold potato (dairy)","context":"dairy","signature":"american cheese => yukon gold potato | context:dairy","components":[{"item":"yukon gold potato"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"894b5a1b","ingredient_processed_id":"f8c9cdc1","substitution_original_id":"dce5313c","substitution_processed_id":"bf4a783b"}]},
  {"id":"04670cd9-1c1f-454a-82b2-a3558fca73db","ingredientId":"b8e65fbb-2fac-4a7a-a534-50ff7d53265c","text":"flank steak (seasoning)","context":"seasoning","signature":"roasted red pepper => flank steak | context:seasoning","components":[{"item":"flank steak"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"9f74f331","ingredient_processed_id":"5ee1e371","substitution_original_id":"e2a0e3d7","substitution_processed_id":"c0e8bc9b"}]},
  {"id":"30a29dff-ee32-435e-89e7-d59a489b3e92","ingredientId":"b8e65fbb-2fac-4a7a-a534-50ff7d53265c","text":"garlic bread (seasoning)","context":"seasoning","signature":"roasted red pepper => garlic bread | context:seasoning","components":[{"item":"garlic bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"9f74f331","ingredient_processed_id":"5ee1e371","substitution_original_id":"178a488d","substitution_processed_id":"23360044"}]},
  // Exact legacy container fragments observed as standalone cards; preserve named jarred foods.
  // Later-page cards and exact shadow copies from the same reviewed source groups.
  {"id":"adf97565-0f89-4c64-854f-d8207e9b83ca","ingredientId":"7e93fd8b-dcfd-4573-a292-ec2d48b29347","text":"jar (general)","context":"general","signature":"garlic powder => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4973ff6","ingredient_processed_id":"9c32c00e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"2f74f3a0-50ff-4d7f-88e8-eb9db703dc52","ingredientId":"f53c548e-77d7-45b0-bafa-5b28e072141b","text":"jar (general)","context":"general","signature":"mushroom => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"550792d3","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"8a79f871-3e87-444c-982b-8f4b80924662","ingredientId":"14ad1fdf-0b17-4889-b414-9cbeab439179","text":"jar (seasoning)","context":"seasoning","signature":"sweet italian turkey sausage => jar | context:seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ac860e1f","ingredient_processed_id":"b33d6720","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"0d109df9-8de0-4010-b76c-998d1909fce6","ingredientId":"a2d84899-352d-4627-9ea9-5c3cdc01d5b0","text":"jar (general)","context":"general","signature":"tomato => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40c3ffa2","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"22fdadba-0fad-4425-b480-000e9b8e3d8c","ingredientId":"f923b8b9-5dec-4ec3-a57e-fb9b4c18e869","text":"jar (general)","context":"general","signature":"tomato => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40c3ffa2","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"6ec36d34-c36c-4784-acaa-b47a448d63d9","ingredientId":"0a220767-036e-4d46-b7cf-2d7de5ec833f","text":"jar (general)","context":"general","signature":"tomato sauce with onion => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b5ba06f6","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"9cea276f-2fe3-4404-8c8c-41b87d086095","ingredientId":"60e373bc-e4d0-4ca6-b220-2a4e27dc9250","text":"jar (general)","context":"general","signature":"tomato soup => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1a622ad1","ingredient_processed_id":"18183746","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"81b5a8ea-28bd-4a5f-a520-2cab73c6e96b","ingredientId":"7558b120-5b30-448b-96ac-4d1e5466b973","text":"jar (general)","context":"general","signature":"whole mushroom => jar | context:general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"af1a18f7","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"d50a5aac-9837-48d9-a0ef-0fec1f62a0fd","text":"jar (general)","signature":"artichoke bottom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4ecf44bf","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"58931866-2397-418a-a761-b5515923adf5"},
  {"id":"29b86e14-087e-446d-88a7-7931ca67a3e3","text":"jar (general)","signature":"bacon bit => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"767544c8","ingredient_processed_id":"9272cf6f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"072cc950-419c-4500-939a-f25264da1019"},
  {"id":"66be9a48-f503-48f1-854f-b64bf3091208","text":"jar (dairy)","signature":"cream cheese frosting => jar | context:dairy","context":"dairy","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7caa3cfb","ingredient_processed_id":"30ae6837","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"25b3505d-2633-44fc-9fcc-60ef922986b2"},
  {"id":"42c8a248-526d-4949-8e20-e7a9aaa4f088","text":"jar (baking)","signature":"dry active yeast => jar | context:baking","context":"baking","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ae7b2621","ingredient_processed_id":"0ac2f42b","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"ad243727-3b1c-4e69-9b2f-2c3cc2e0d105"},
  {"id":"7a7631fa-e333-41f2-ad6d-c95734e9f9cb","text":"jar (general)","signature":"fudge cake mix => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8be9d04d","ingredient_processed_id":"64226cde","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f9972aa7-6ebd-4638-863a-3ba6a2ad7b80"},
  {"id":"374dc3b8-8251-48aa-a468-5528c7b20609","text":"jar (general)","signature":"giardiniera => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a4f1e586","ingredient_processed_id":"c827e531","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d9685da1-3bc8-4a9e-ad2e-a0c19a7e5b23"},
  {"id":"7671d3c0-1afa-4a6b-8e76-b8c1996dff63","text":"jar (seasoning)","signature":"green chili pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b09534b9","ingredient_processed_id":"189a6b63","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b929f8bd-90a2-4153-8447-663a9043c01d"},
  {"id":"c3c71e03-19e4-43f4-8f54-45d36904df63","text":"jar (general)","signature":"instant coffee crystal => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"616f7db5","ingredient_processed_id":"5ae8fb03","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9e4c2d13-c853-4e21-82f4-06ac309bdd7a"},
  {"id":"2bafe44c-21fb-4575-9bb9-980f3a37e2c2","text":"jar (general)","signature":"marinated artichoke => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"97beeec6","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"deeaabed-5d44-4cce-a5b6-18b71bd1c7fc"},
  {"id":"d6d6620d-6c15-4e44-999c-a714ace55370","text":"jar (general)","signature":"marinated artichoke heart => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0163237f","ingredient_processed_id":"fe0bde27","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f8971d6e-6622-47df-bdc7-0d8e530aa7bf"},
  {"id":"c4a352ff-b1a5-448c-947e-305cbc4e32ae","text":"jar (general)","signature":"mushroom gravy mix => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8ec2f06e","ingredient_processed_id":"b229baca","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"62524135-6914-4e8e-987a-814c224a6fdd"},
  {"id":"640e3568-0a12-4314-b7cd-6bccde43f860","text":"jar (general)","signature":"pasta sauce with mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7619a5c3","ingredient_processed_id":"ef04180a","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d1cfdcc9-d886-48b0-89c3-22ceb669708a"},
  {"id":"7c793455-38d2-4695-b66d-3ddb08888c3b","text":"jar (general)","signature":"plum tomato => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3903ae14","ingredient_processed_id":"22dee12f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"0f379d23-f12e-4c22-ac4f-248ad6cbb13b"},
  {"id":"92ef981e-bd28-4b54-bd9e-eda8f4574d9a","text":"jar (general)","signature":"romaine lettuce heart => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fd155e3f","ingredient_processed_id":"416a67db","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a76739fc-5c17-49e8-820a-36eb5f755487"},
  {"id":"01cc1b8a-ccb2-4692-bde2-6a0ee0777b85","text":"jar (general)","signature":"sliced mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3afb233e","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"3046d6f0-c246-42f8-bef6-14aa114e5d1d"},
  {"id":"5c5305ee-f81f-42c5-864a-4a1d1898c210","text":"jar (seasoning)","signature":"sweet italian turkey sausage => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ac860e1f","ingredient_processed_id":"b33d6720","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9c46bfda-f50c-40ad-8ed7-ace0f81ab42f"},
  {"id":"15639eb2-1d18-411e-873c-59f7073778f9","text":"jar (general)","signature":"tomato sauce with onion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b5ba06f6","ingredient_processed_id":"b9dd7860","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"184e7b0b-a00e-452a-a28e-ae74416b0002"},
  {"id":"5b4b1a3b-1eff-49f3-8d1f-c95cddbd98ac","text":"jar (general)","signature":"whole mushroom => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"af1a18f7","ingredient_processed_id":"6d4cbdf4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"4fbe9bba-03b1-4241-a3ac-4572855163d7"},
  {"id":"42033e71-2014-4e2a-ab0e-52d385b4e470","text":"jar (general)","signature":"chicken broth with roasted garlic => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0a02f498","ingredient_processed_id":"456ff9ab","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f30b7593-d142-4867-ad81-fc2326d1ec05"},
  {"id":"5ba13e3d-7b04-4de0-85df-0ffe5e2c40e6","text":"jar (general)","signature":"garlic salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b1b8042c","ingredient_processed_id":"e4f0f7e8","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f217b8f6-1017-46ae-a032-c5a85ce8a23b"},
  {"id":"da86626d-cc88-49fd-ae12-47647f229ace","text":"jar (seasoning)","signature":"red pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4cbfb80","ingredient_processed_id":"5ee1e371","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a02d144-9388-43bd-8160-1c2e52b0d808"},
  {"id":"0dc7c20f-c1d9-4895-9e27-a23f07d56063","text":"jar (seasoning)","signature":"dried parsley => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4f51a785","ingredient_processed_id":"155448d9","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"9ceda21d-a3a6-498e-88b4-4632ce5bbded"},
  {"id":"81501bb1-126c-40ec-ab20-0e284a262b68","text":"jar (general)","signature":"pickling cucumber => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2e5583b2","ingredient_processed_id":"c88a2c4c","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"e53f4498-99c6-4f35-b674-a24da9394ed1"},
  {"id":"a200da3d-9921-4a20-a213-f2bd97d43da5","text":"jar (general)","signature":"dried beef => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"39fbbe3d","ingredient_processed_id":"e2c4f86e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"10f6966b-6c5b-45ad-88cb-5a5291832f5c"},
  {"id":"dd9a54ee-f568-46bf-a8c2-6b4c9ae2fd4d","ingredientId":"0d72cdb0-da55-42e9-a86a-5d7413e88822","text":"jar (general)","signature":"harissa => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7c8fbc64","ingredient_processed_id":"f8f751ba","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"26e4a5af-1a81-4bd5-86cb-3ca561223ab8","ingredientId":"ecedec91-9de9-44d2-b273-d98780dffb5c","text":"jar (general)","signature":"salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"305e275e","ingredient_processed_id":"31c14cda","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e8a85a36-f2df-498d-a780-5c51894ecad6","ingredientId":"4898c252-c9a8-4169-a08d-f8d12d99837a","text":"jar (baking)","signature":"shortening => jar | context:baking","context":"baking","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"271256ec","ingredient_processed_id":"58a85a76","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"9026c35c-1003-499e-afd5-77101049f761","ingredientId":"a0f37efa-b15e-4d29-aa33-ca10422390cc","text":"jar (general)","signature":"chopped tomato => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c509b7c6","ingredient_processed_id":"76406413","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"09e86828-0c2e-4f87-97ea-73339d07f5ef","ingredientId":"c6401245-4637-41e4-aef5-953981ccf841","text":"jar (seasoning)","signature":"garlic clove => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5d1ee7eb","ingredient_processed_id":"de83450f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"7b94a3d0-f513-4869-a2b3-b61e928f68e5","ingredientId":"ae4ec6fd-b56d-484c-9bae-34f8b1d99f56","text":"jar (general)","signature":"pasta sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c6e7faca","ingredient_processed_id":"4ae37d13","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"df4888f0-1441-4c12-ad30-af7dace4f598","ingredientId":"a97dbeab-5a41-4bf0-93d5-4a620ff2ca50","text":"jar (general)","signature":"spaghetti sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"06a2bfae","ingredient_processed_id":"f106e75f","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"6a440bcd-186b-4f1a-897d-fb3cb103c292","ingredientId":"30016701-49f1-4d82-8291-d11048658b80","text":"jar (general)","signature":"tomato soup => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1a622ad1","ingredient_processed_id":"18183746","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  // Bare color, container, or water without a leavener; measured combinations remain visible.
  {"id":"3fbdd572-3ec3-4e81-b021-b5ba96352800","text":"green (general)","signature":"onion => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8dfa5678","ingredient_processed_id":"e4be9e48","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a5cca26-2ff5-4ab5-b38a-d57bc0b1dfc3"},
  {"id":"7d796b5a-5ded-4f01-b3b1-83c258c8b57a","text":"jar (general)","signature":"onion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8dfa5678","ingredient_processed_id":"e4be9e48","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"8a5cca26-2ff5-4ab5-b38a-d57bc0b1dfc3"},
  {"id":"f5b5c77c-d0db-40b9-a251-15630425c922","text":"green (general)","signature":"egg => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"524d516f","ingredient_processed_id":"2dbf409b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a793d90f-5cba-4d13-a771-479c4a541572"},
  {"id":"ff85621c-9486-402f-a3ac-497e62ee5a21","text":"water (baking)","signature":"baking powder => water | context:baking","context":"baking","components":[{"item":"water"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"38a1fb93","ingredient_processed_id":"d4dd4388","substitution_original_id":"58033b08","substitution_processed_id":"7f325772"}],"ingredientId":"62630a76-e9ad-4a3b-bc95-bd37f46f6123"},
  // Exact legacy pepper/sauce rows with only a color fragment, not a usable substitution.
  {"id":"fc6b34a2-efc8-47d8-9a38-77c8e93c354f","text":"green (general)","signature":"chipotle chile => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"61d03fa8","ingredient_processed_id":"09200457","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"dd6563cf-2dbd-4e6c-92b2-5cb13e1eb56b"},
  {"id":"4ab1e2fe-fce2-4679-900a-9d7899b13206","text":"green (general)","signature":"jalapeno => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"169bf83e","ingredient_processed_id":"2a11033b","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"81ed094a-87cb-4ab4-8c1d-c2ba08fb62e4"},
  {"id":"5439baae-d153-4f31-90b2-1a5db2cd9949","text":"green (general)","signature":"poblano chile => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a4332661","ingredient_processed_id":"6ef07c04","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b34a4af0-5a85-4da2-aef4-afe32e248676"},
  {"id":"ec211c15-b794-4daa-82df-9dac9e127770","text":"green (general)","signature":"chopped pimiento => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"eaf11173","ingredient_processed_id":"f7b449d3","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"1b9e37c0-b41a-46a2-a409-fd9a48155883"},
  {"id":"9cd51670-4837-4e76-8b85-eafe4683c9ce","text":"green (general)","signature":"new mexico chile powder => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1e255692","ingredient_processed_id":"5ae8fb03","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fec1e55d-d34a-4828-b012-1dfc6acca46e"},
  {"id":"e0b22bad-c746-47e9-a122-47828bffdbf4","text":"green (general)","signature":"chipotle chile in adobo => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"92d2c07b","ingredient_processed_id":"4a4a1f60","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"7c591f73-b6d5-44a2-84f8-1315cb004642"},
  {"id":"9dc17b2d-43f3-421e-a647-db3058691ba2","text":"green (general)","signature":"hot sauce => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0281e301","ingredient_processed_id":"7ae1d608","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a3fd9599-7b01-44a6-a7ae-d0c32f1216a7"},
  {"id":"50bae644-9d27-47f4-84ae-e23f55c4675b","text":"green (general)","signature":"salsa => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"286519bb","ingredient_processed_id":"f66601c5","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fd077f75-b37e-46ef-8954-4513110c487a"},
  // Exact standalone jar fragments; leave actual jarred products and authored alternatives alone.
  {"id":"432ba061-a686-4df8-a5df-17ec5edc72b0","text":"jar (general)","signature":"pineapple juice => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f4e1a552","ingredient_processed_id":"38463f5e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"acf05330-d7fc-43e7-9f90-1d9a13ff41e1"},
  {"id":"aee47bd0-10e2-4509-88d1-350341cc14be","text":"jar (general)","signature":"garlic scape => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6092fe74","ingredient_processed_id":"0596c83a","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"38b88d27-97a9-436b-9814-8c88a767d1cf"},
  {"id":"bbeb082f-f21b-4151-8e93-158b2be629f8","text":"jar (general)","signature":"pineapple => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"85926054","ingredient_processed_id":"a38e0aaf","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"f3606812-c2c3-4f74-9a40-5dbc4fc381e9"},
  {"id":"5c62a98b-2e67-49d4-86fb-cd855edcb80f","text":"jar (general)","signature":"ground ginger => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"583b1fb2","ingredient_processed_id":"416e8240","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"d5fd3c9c-0092-49fc-96c0-bfe415799f13"},
  {"id":"53fbd2d1-5706-4d59-90c1-b4abec31ac89","text":"jar (general)","signature":"jalapeno => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"169bf83e","ingredient_processed_id":"2a11033b","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"81ed094a-87cb-4ab4-8c1d-c2ba08fb62e4"},
  {"id":"b1fb3826-ed8f-4d0c-bbba-d0e5ecf91f70","text":"jar (seasoning)","signature":"jalapeno pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ae734565","ingredient_processed_id":"ed3207af","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"b56d77c2-b544-4626-96aa-38e2b3981d59"},
  {"id":"f981cca7-0471-48c5-aa05-3eee2a5f7de0","text":"jar (seasoning)","signature":"canned jalapeno pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6ef81596","ingredient_processed_id":"57f29950","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"c91342dd-7d7b-44f1-a6e3-f2f5d2a6911e"},
  {"id":"df7d0641-aaf1-4216-a8d9-ced5b57fe5ae","text":"jar (general)","signature":"pitted ripe olive => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f8d16826","ingredient_processed_id":"ea9b1a7e","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"88945a98-4873-4091-8d14-af366300810d"},
  {"id":"b7ada633-1a28-447d-ae96-7b0a2e03aa69","text":"jar (general)","signature":"corned beef => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"61da77af","ingredient_processed_id":"e4cf3369","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"cca0a914-83e5-45fc-89ff-d0186d3fc5f3"},
  {"id":"fa4396ce-2835-4964-868e-ea5ec3dfe465","text":"jar (general)","signature":"marshmallow => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8111d742","ingredient_processed_id":"8a93113d","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"e3319ff3-9c3f-44ea-9744-a0009b610f29"},
  {"id":"fb356963-e57f-4bf8-9809-0ab335e31caf","text":"jar (dairy)","signature":"peanut butter chip => jar | context:dairy","context":"dairy","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5ac9fb7c","ingredient_processed_id":"4c9fff9c","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"de238cdf-b4e8-4317-8650-4af56e545169"},
  // Standalone seasonings or spirits are not seasoned vinegar; a jar is not salt.
  {"id":"1f6a9f49-012a-49a9-aa31-c3793059c396","text":"salt (general)","signature":"seasoned rice vinegar => salt | context:general","context":"general","components":[{"item":"salt"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"305e275e","substitution_processed_id":"31c14cda"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},
  {"id":"1f209299-232a-4311-8ba4-b491588c938c","text":"sugar (general)","signature":"seasoned rice vinegar => sugar | context:general","context":"general","components":[{"item":"sugar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"b114aa9f","substitution_processed_id":"1c8db4ed"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},
  {"id":"df5afa66-e387-44fe-9d4b-48f11a885f07","text":"vodka (general)","signature":"seasoned rice vinegar => vodka | context:general","context":"general","components":[{"item":"vodka"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e69a15d0","ingredient_processed_id":"3adb52be","substitution_original_id":"f30192ec","substitution_processed_id":"6c82d0b3"}],"ingredientId":"1f74ff83-5aee-4fd8-9dea-1c5df4197d86"},
  {"id":"5e2d7f44-c2fe-4103-a70f-9918d140d121","text":"jar (general)","signature":"sea salt => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"67f2714a","ingredient_processed_id":"13a7dda3","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"a66e2ea0-0f92-445a-b759-f5590186f95c"},
  // Bare chicken and saffron do not replace Arborio rice.
  {"id":"cb207baa-4727-456a-8415-6e7fc5a69aee","text":"chicken breast tender (general)","signature":"arborio rice => chicken breast tender | context:general","context":"general","components":[{"item":"chicken breast tender"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e5b5d16f","ingredient_processed_id":"a2a56d83","substitution_original_id":"046f5036","substitution_processed_id":"2e1472fb"}],"ingredientId":"f32cc39f-1fc5-4f2b-875b-4d56cb05262d"},
  {"id":"bf981cfa-fbbf-4041-9b97-56c4b79fb3b1","text":"saffron (general)","signature":"arborio rice => saffron | context:general","context":"general","components":[{"item":"saffron"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e5b5d16f","ingredient_processed_id":"a2a56d83","substitution_original_id":"5853fcce","substitution_processed_id":"dd9cb138"}],"ingredientId":"f32cc39f-1fc5-4f2b-875b-4d56cb05262d"},
  // Bare butter, unspecified flavoring and flour do not replace the named noodle.
  {"id":"fcddddf9-3559-4740-b1f8-996a96ab33e3","text":"butter (dairy)","signature":"ramen noodle => butter | context:dairy","context":"dairy","components":[{"item":"butter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80db5759","ingredient_processed_id":"aab27561","substitution_original_id":"db14d15e","substitution_processed_id":"9ccbc9bf"}],"ingredientId":"ac6dd2bd-10d7-4acb-9958-7c4777755f64"},
  {"id":"bd3e5053-e673-48f9-a77c-dc4c0e5a0d3b","text":"flavoring (general)","signature":"ramen noodle => flavoring | context:general","context":"general","components":[{"item":"flavoring"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80db5759","ingredient_processed_id":"aab27561","substitution_original_id":"ca48c045","substitution_processed_id":"5ca14674"}],"ingredientId":"ac6dd2bd-10d7-4acb-9958-7c4777755f64"},
  {"id":"cb05abe2-0292-4a48-b2ba-38b367d0d1c8","text":"flour (baking)","signature":"soba noodle => flour | context:baking","context":"baking","components":[{"item":"flour"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1f621ba6","ingredient_processed_id":"781ec88e","substitution_original_id":"27450ef2","substitution_processed_id":"4cf0bf0f"}],"ingredientId":"4f8c130b-2f62-427f-8291-58eb6d212be1"},
  // A bare finished cookie is not a general noodle substitute.
  {"id":"7d268b6d-e863-4ce3-93b8-85483ac73274","ingredientId":"cc7206fd-b761-4370-a9d9-7d00939455a4","text":"cookie (general)","signature":"chow mein noodle => cookie | context:general","context":"general","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"1d486d14","ingredient_processed_id":"3d0f048f","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},
  // An unspecified liquid is not a usable substitute for cremini mushrooms.
  {"id":"34c25fce-5734-4b1e-861d-482f004521ea","ingredientId":"b33a3545-76a8-4f03-8a37-e339c337bb76","text":"liquid (general)","signature":"cremini mushroom => liquid | context:general","context":"general","components":[{"item":"liquid"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"40263544","ingredient_processed_id":"88f0d304","substitution_original_id":"755fbfd1","substitution_processed_id":"dde25e8b"}]},
  {"id": "7d1e65d2-6e62-4c40-9bcc-5bed41154289", "ingredientId": "1ab41c16-72a9-4792-93ba-24e29f1e3e51", "text": "jar (general)", "signature": "tomato paste => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "3bcf3fad", "ingredient_processed_id": "87f9deb7", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}]},
  {"id": "a42453c1-6844-46fd-bdbb-6e90a1e7df18", "ingredientId": "5bd818c4-6f94-4c4f-b6f0-6ed0742b23cd", "text": "jar (general)", "signature": "tomato sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "4c20c2e5", "ingredient_processed_id": "3f003ee9", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}]},
  {"id": "5e5300ed-fcdf-4703-9e74-43051497a6db", "ingredientId": "61eefa90-640c-47af-a8f4-255b446ffa67", "text": "jar (general)", "signature": "vegetable broth => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}]},
  // Only the exact observed packaging fragments; not a word filter.
  {"id": "ce9a71b8-2709-4678-87ee-1c50d3f62cc9", "text": "jar (dairy)", "signature": "buttermilk => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "a23ea31a", "ingredient_processed_id": "b5e6334b", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "4591edaa-5df9-4b2c-a7f0-26edd2556d54"},
  {"id": "db077b61-e1c0-487d-bb3e-11600c38f95f", "text": "jar (general)", "signature": "alfredo sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "44244c41", "ingredient_processed_id": "8cc1aa13", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ef52cf74-1737-4148-b2d7-ec3f3b2e3e21"},
  {"id": "eaf714f8-0602-4267-aec1-4d763f44ace4", "text": "jar (general)", "signature": "apple jelly => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "4e1e5a5b", "ingredient_processed_id": "fc473e70", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ab2f9eb8-984b-4966-bbdf-c7ea199e4f20"},
  {"id": "e030406f-e0f2-46f4-b05d-af9c954c10eb", "text": "jar (general)", "signature": "bacon => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "fabbf585", "ingredient_processed_id": "5da77ceb", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "c435413b-8b95-467d-9981-d6c02d237787"},
  {"id": "fee7ca05-8a22-4e46-baa1-e85a9be64f13", "text": "jar (general)", "signature": "beef gravy => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "18f3a045", "ingredient_processed_id": "1743bde7", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "444b3233-8919-4eb6-8665-59bc263db53a"},
  {"id": "59ac9713-bb22-44e6-b6ea-e00639564ee9", "text": "jar (general)", "signature": "boiling water => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "09857dfd", "ingredient_processed_id": "7f325772", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "2de3c655-2a4c-4985-8e51-7324ec37732d"},
  {"id": "9aee85bb-d630-4b1d-882c-65e1dfe4dac4", "text": "jar (general)", "signature": "chicken gravy => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "a12ffefd", "ingredient_processed_id": "3a7d310a", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "750eb6a5-0962-4ce2-84d9-9cedab13841c"},
  {"id": "7e5b3846-cbd4-4121-a43e-f085ad4c8d7f", "text": "jar (general)", "signature": "chili sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "66bd1884", "ingredient_processed_id": "f12755bc", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "a7cbbab0-377a-4a19-b622-a544f82c6b00"},
  {"id": "97076642-5701-45e5-90a2-0e0637073988", "text": "jar (dairy)", "signature": "cream cheese => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "ec42e9d4", "ingredient_processed_id": "f8c9cdc1", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "38b77412-aeb5-47cd-8a29-9a8f69c42400"},
  {"id": "50f513a3-45a4-47cf-8be0-f0a47f8a53fc", "text": "jar (general)", "signature": "diced tomato => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "243452ca", "ingredient_processed_id": "b9dd7860", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "d9fcdab6-98e6-4c47-8cfb-880490ee1676"},
  {"id": "f83a7060-c2f2-43bb-b31f-636c47b3ef7c", "text": "jar (seasoning)", "signature": "dried basil => jar | context:seasoning", "context": "seasoning", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "d5380040", "ingredient_processed_id": "74fc2e3e", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "670a563f-1658-42d5-89d6-169f15246311"},
  {"id": "008492f1-60c8-4e7f-b49d-e427f89375ab", "text": "jar (general)", "signature": "fresh mushroom => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": null, "ingredient_processed_id": null, "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "46cc9217-7709-45c3-8f77-9f0333c93b41"},
  {"id": "514a4bff-bacb-400f-b6f7-ea4926c9b585", "text": "jar (general)", "signature": "garlic => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "9a028b75", "ingredient_processed_id": "b047271a", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "52906b44-3142-424d-a307-36b7d7fcb05f"},
  {"id": "f26397d3-814f-4178-8dbd-74ba5daa2c17", "text": "jar (general)", "signature": "green onion => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "8e5f81d0", "ingredient_processed_id": "a7831a82", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "f6190946-9d45-4d85-bfbe-6f0008773f6e"},
  {"id": "46373f11-42e5-49fb-a390-9a649c8bdc0e", "text": "jar (general)", "signature": "instant coffee => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "d5d9db1b", "ingredient_processed_id": "5ae8fb03", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "ffaba55e-3a12-43cf-84e0-60739c39b5aa"},
  {"id": "598a9e46-143b-4f85-a21b-10ce66079215", "text": "jar (dairy)", "signature": "marshmallow cream => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "c78bda35", "ingredient_processed_id": "ef7f9b90", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "5550b2ed-35df-496b-8e41-ce57007b1f45"},
  {"id": "fa66848e-423b-4e87-9b0d-eea30c8d2550", "text": "jar (general)", "signature": "nutella => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "275c86c1", "ingredient_processed_id": "2fda7837", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "df2a9d98-4fc2-4308-8c44-98e35222b684"},
  {"id": "920e471e-1e7c-4f52-8dc5-ada774804c08", "text": "jar (dairy)", "signature": "peanut butter => jar | context:dairy", "context": "dairy", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "9435ef15", "ingredient_processed_id": "1c06a3ba", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "af2824ad-7dc5-46b1-a8f1-2304d7ec09d7"},
  {"id": "a0267910-fd8d-4f4d-b9c6-cf33dcf4acd9", "text": "jar (general)", "signature": "pizza sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "29fe4583", "ingredient_processed_id": "d651df5e", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "40ec6b13-2844-4c10-a1b0-2c49693d30d8"},
  {"id": "a3e3ec9d-1051-4fea-88f0-98a24966b173", "text": "jar (seasoning)", "signature": "roasted red pepper => jar | context:seasoning", "context": "seasoning", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "9f74f331", "ingredient_processed_id": "5ee1e371", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "b8e65fbb-2fac-4a7a-a534-50ff7d53265c"},
  {"id": "d284a723-3e5c-4925-aa9e-7f78f745d131", "text": "jar (general)", "signature": "salsa => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "286519bb", "ingredient_processed_id": "f66601c5", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "fd077f75-b37e-46ef-8954-4513110c487a"},
  {"id": "2a541bf3-4b71-40cf-b9ca-cc6c315ff184", "text": "jar (general)", "signature": "tomato paste => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "3bcf3fad", "ingredient_processed_id": "87f9deb7", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "d81464c4-48f6-4539-ba1c-5c445c24890b"},
  {"id": "5ffc0873-0c78-4f4c-aef6-0f852875964c", "text": "jar (general)", "signature": "tomato sauce => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "4c20c2e5", "ingredient_processed_id": "3f003ee9", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "8ed59aaa-8d6e-4d96-afb8-b38b7f649303"},
  {"id": "2fadb5fd-351a-4575-865d-0bebacd6850d", "text": "jar (general)", "signature": "vegetable broth => jar | context:general", "context": "general", "components": [{"item": "jar"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "substitution_original_id": "1b437865", "substitution_processed_id": "5ae8fb03"}], "ingredientId": "f0affd5f-9908-4ad4-a28b-bf989fd2a9c9"},
  // Regular and instant ClearJel are not general substitutes.
  // https://extension.psu.edu/modified-food-starches
  {"id":"1405ad25-151a-4ae7-8cff-056d0116c864","ingredientId":"503ad447-0fd9-4e95-92f0-f2cb6ddcbc48","text":"instant clearjel (general)","signature":"clearjel => instant clearjel | context:general","context":"general","components":[{"item":"instant clearjel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c0aec959","ingredient_processed_id":"176ab25d","substitution_original_id":"718a9c45","substitution_processed_id":"a8bbc434"}]},
  {"id":"a0fd0841-f50c-4013-bf39-67789ff23dd0","ingredientId":"fc787d2a-3d35-4359-a026-3d54bb6c77bb","text":"clearjel (general)","signature":"instant clearjel => clearjel | context:general","context":"general","components":[{"item":"clearjel"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"718a9c45","ingredient_processed_id":"a8bbc434","substitution_original_id":"c0aec959","substitution_processed_id":"176ab25d"}]},
  // An accompaniment or topping is not an unqualified replacement for these catalog items.
  {"id":"eba3e7fa-538a-4c7d-9bc4-b3258e6e6c09","ingredientId":"37a52fbb-9204-4fa9-8408-f66105cb0451","text":"dinner roll (general)","signature":"onion flake => dinner roll | context:general","context":"general","components":[{"item":"dinner roll"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e88bced1","ingredient_processed_id":"7e131183","substitution_original_id":"6bd05a52","substitution_processed_id":"7a6523db"}]},
  {"id":"e20d1bd1-73d3-4b45-9ee2-a79821fa8ea6","ingredientId":"e8bad132-2c4d-4fe4-9d51-73c702b8609e","text":"strawberry (general)","signature":"pretzel => strawberry | context:general","context":"general","components":[{"item":"strawberry"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"08cd6a97","ingredient_processed_id":"9f6a443a","substitution_original_id":"83aef3b3","substitution_processed_id":"9113d6a0"}]},
  // Finished dishes incorrectly imported as replacements for their ingredients.
  {"id":"f7f971fb-c62f-4040-96ce-28046bac82de","ingredientId":"62630a76-e9ad-4a3b-bc95-bd37f46f6123","text":"biscuit (baking)","signature":"baking powder => biscuit | context:baking","context":"baking","components":[{"item":"biscuit"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"38a1fb93","ingredient_processed_id":"d4dd4388","substitution_original_id":"f75993c5","substitution_processed_id":"993b5875"}]},
  {"id":"90fc58b8-ca9f-409d-b577-a822f84fdbbb","ingredientId":"d3e2778e-6dac-4d46-9359-08615281e8fd","text":"brownie (baking)","signature":"cocoa powder => brownie | context:baking","context":"baking","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"85452010","ingredient_processed_id":"aa3bede4","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"6c32c070-d08b-4517-b640-915f99d69405","ingredientId":"2725ae45-64a3-4cd7-a139-5a2c3e1b6efb","text":"brownie (general)","signature":"vegetable oil => brownie | context:general","context":"general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"013c62af","ingredient_processed_id":"dd59b086","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"915487b1-0bc1-4581-8bb0-825031fb5905","ingredientId":"2de3c655-2a4c-4985-8e51-7324ec37732d","text":"cake (general)","signature":"boiling water => cake | context:general","context":"general","components":[{"item":"cake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"09857dfd","ingredient_processed_id":"7f325772","substitution_original_id":"67a38751","substitution_processed_id":"0bf73583"}]},
  {"id":"88dfd8d3-a350-4aed-905a-d8ef546359b6","ingredientId":"ccd56325-b73c-4130-9200-2080c2d8c94e","text":"cake (general)","signature":"espresso => cake | context:general","context":"general","components":[{"item":"cake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"21b2b158","ingredient_processed_id":"6034a966","substitution_original_id":"67a38751","substitution_processed_id":"0bf73583"}]},
  {"id":"d171d6c4-732f-4e35-9023-1aabe3fd9706","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"banana bread (seasoning)","signature":"ground nutmeg => banana bread | context:seasoning","context":"seasoning","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
  {"id":"cfaca18a-e8e7-4c4f-b256-a954a041e736","ingredientId":"60127d44-6f12-4783-8215-d9d0593fa883","text":"bread pudding (general)","signature":"lemon juice => bread pudding | context:general","context":"general","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"98a14795","ingredient_processed_id":"0b7a0d05","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
  {"id":"71d7dbb5-7b92-4c1a-9030-5f8707f5f99f","ingredientId":"015465ec-ab63-41b9-96c3-1995e26e17f2","text":"muffin (general)","signature":"stevia powder => muffin | context:general","context":"general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5bdeda9d","ingredient_processed_id":"d20c59bc","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id": "896dda9d-b623-4dd4-8080-f6d4652b998d", "ingredientId": "747059ed-5ca3-4925-9abc-eb51a97e140b", "text": "stick (general)", "context": "general", "signature": "zucchini => stick | context:general", "components": [{"item": "stick"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "2326db68", "ingredient_processed_id": "401de327", "substitution_original_id": "a2cdbd8f", "substitution_processed_id": "529c36f9"}]},
  {"id": "b9540738-11cf-4117-bfde-e5b025126da0", "ingredientId": "f0affd5f-9908-4ad4-a28b-bf989fd2a9c9", "text": "stick (general)", "context": "general", "signature": "vegetable broth => stick | context:general", "components": [{"item": "stick"}], "provenance": [{"source": "substitution_pairs.json", "ingredient_original_id": "5b04b984", "ingredient_processed_id": "586f1e59", "substitution_original_id": "a2cdbd8f", "substitution_processed_id": "529c36f9"}]},
  // An isolated onion flake is a seasoning component, not the blend.
  {"id":"29a78281-92a6-469c-a0a7-51bf455c5e78","ingredientId":"b8b3db06-b7d5-415a-81dc-90a29055a50d","text":"onion flake (general)","context":"general","components":[{"item":"onion flake"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"75267cd5","ingredient_processed_id":"a537e0ed","substitution_original_id":"e88bced1","substitution_processed_id":"7e131183"}],"signature":"menudo mix => onion flake | context:general"},
  // Coffee can accompany dessert; this exact import is not a dessert-wine ingredient swap.
  {"id":"1648443d-759b-4796-bdbf-68c6740e44a8","ingredientId":"bfd5a564-3c58-4432-888d-ec797420b22d","text":"coffee (general)","signature":"dessert wine => coffee | context:general","context":"general","components":[{"item":"coffee"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"944a70ee","ingredient_processed_id":"ab2143b4","substitution_original_id":"1308f452","substitution_processed_id":"a0641bf0"}]},
  {"id":"46c9ebd3-f3c7-4888-b45c-8ead2f49a35a","ingredientId":"72bddb72-3100-4126-be3a-c6730721652e","text":"broiler (general)","signature":"olive oil => broiler | context:general","components":[{"item":"broiler"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4a4d754c","ingredient_processed_id":"2722bb7d","substitution_original_id":"b108dcb8","substitution_processed_id":"f868d274"}],"context":"general"},
  {"id":"7640c510-8d42-4821-b41a-37f273f6d710","ingredientId":"72bddb72-3100-4126-be3a-c6730721652e","text":"aluminum foil (general)","signature":"olive oil => aluminum foil | context:general","components":[{"item":"aluminum foil"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4a4d754c","ingredient_processed_id":"2722bb7d","substitution_original_id":"82df40e0","substitution_processed_id":"5ae8fb03"}],"context":"general"},
  {"id":"03020252-a3e3-44a8-86f8-7924e39f8b14","ingredientId":"f2a8a7e5-6ef8-410e-a5dc-bb084e4f255b","text":"jar (seasoning)","signature":"banana pepper => jar | context:seasoning","context":"seasoning","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a5cc07ce","ingredient_processed_id":"24915694","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e7fab6d9-012f-4ddd-99fa-e81195fde653","ingredientId":"037b2061-bbc1-40eb-abad-b9a36a191122","text":"cheesecloth (dairy)","signature":"habanero pepper => cheesecloth | context:dairy","context":"dairy","components":[{"item":"cheesecloth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2e9d886c","ingredient_processed_id":"93a4c486","substitution_original_id":"7c4fbdcb","substitution_processed_id":"ec833447"}]},
  {"id":"a250d6ec-134d-4c1e-8000-218b40152ff8","ingredientId":"f60ae7f3-af8e-4ab7-8504-cf566ec5e6ac","text":"green (general)","signature":"plantain => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f56e42c2","ingredient_processed_id":"51b3c194","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]},
  // A bare chip is not a dried-currant replacement (source p181).
  {"id":"bf59de04-d12f-4a12-8b02-f3c7b8d11840","ingredientId":"6074e1eb-3869-4339-ac9a-ce722002647f","text":"chip (general)","signature":"dried currant => chip | context:general","context":"general","components":[{"item":"chip"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"58356d69","ingredient_processed_id":"0daff422","substitution_original_id":"f066e462","substitution_processed_id":"25122e83"}]},
  // Bare salt does not replace green plantain (source p431); retain any curated change.
  {"id":"a04048d4-b32c-4f3d-94c4-23ff2d7c08f5","ingredientId":"96bb4157-9f74-4fc3-a7bd-e9db72555a69","text":"salt (general)","signature":"green plantain => salt | context:general","context":"general","components":[{"item":"salt"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"57cc410d","ingredient_processed_id":"4f148925","substitution_original_id":"305e275e","substitution_processed_id":"31c14cda"}]},
  {"id":"69ec5eae-710d-487f-9e5d-1cef6985997d","ingredientId":"a456488f-7973-4f24-9ed1-731bca070bdb","text":"stick (seasoning)","signature":"fresh parsley => stick | context:seasoning","context":"seasoning","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"05ce0b22","ingredient_processed_id":"1faff5d2","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  // Seven observed cards expose a bare unit fragment, not an ingredient.
  {"id":"cd521a2c-8a92-4a4d-8658-f08f6dba24fd","ingredientId":"5ab90576-7723-4c4e-ae7a-e04a3a436846","text":"stick (general)","signature":"cranberry => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b415cec4","ingredient_processed_id":"333ce62f","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"fcf042a9-4496-4309-99fa-d814a2b34edb","ingredientId":"b9f4ec19-198a-4de0-bf6f-adfd62f8451f","text":"stick (general)","signature":"eggplant => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"03248cc4","ingredient_processed_id":"3041aed5","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"934e015f-1af8-4863-89eb-b186b09d8d98","ingredientId":"eed59b3e-ba3f-45d5-b682-0a5910af8497","text":"stick (general)","signature":"ground ham => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3a3dac3c","ingredient_processed_id":"64a52b0f","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"391cefd4-b785-4c3e-b02e-d2f6c1e39e07","ingredientId":"f066949c-a610-4b86-9360-1491c2b72e85","text":"stick (general)","signature":"prune => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f0686c51","ingredient_processed_id":"459a1cc3","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"679093c3-a7e6-4826-9e31-9de82b503470","ingredientId":"3540cc85-8cd0-4d5e-aafe-b62dcd3e8946","text":"stick (general)","signature":"rice => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c973ea82","ingredient_processed_id":"0ab9a03c","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"8e6abfc3-489c-450f-9607-1748fe727215","ingredientId":"61eefa90-640c-47af-a8f4-255b446ffa67","text":"stick (general)","signature":"vegetable broth => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5b04b984","ingredient_processed_id":"586f1e59","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  {"id":"5def06f5-cc67-4573-a7bb-bfe45581a83c","ingredientId":"07997bf9-0c24-4e9c-aa1c-361856746fce","text":"stick (general)","signature":"zucchini => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2326db68","ingredient_processed_id":"401de327","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}]},
  // A serving dish and a label fragment are not these directional swaps.
  {"id":"a4235399-b98b-44f8-b0a7-f489dc161c75","ingredientId":"9d275301-72ca-4aa7-83dc-f61c12684dc2","text":"soup (general)","signature":"frankfurter => soup | context:general","context":"general","components":[{"item":"soup"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e975a040","ingredient_processed_id":"8f771f48","substitution_original_id":"97753bc5","substitution_processed_id":"c5c66ef1"}]},
  {"id":"ac2f82a1-3f8d-4d48-b7f4-b242e93a8681","ingredientId":"370150e3-09c2-4965-b61c-0ca6f7a9b666","text":"hand (general)","signature":"maroille => hand | context:general","context":"general","components":[{"item":"hand"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":null,"ingredient_processed_id":"d9905b08","substitution_original_id":"4d676fde","substitution_processed_id":"e778537c"}]},
  {"id":"971208cc-95b4-4707-87af-3b27c5255898","ingredientId":"a456488f-7973-4f24-9ed1-731bca070bdb","text":"green (seasoning)","signature":"fresh parsley => green | context:seasoning","context":"seasoning","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"05ce0b22","ingredient_processed_id":"1faff5d2","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]},
  {"id":"1bc64321-ea1b-4c9a-8c20-ac27a4a76ab3","text":"stick (general)","signature":"semisweet chocolate => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"},
  {"id":"50a45006-1a09-4987-b157-543dced25638","text":"alcohol (general)","signature":"semisweet chocolate => alcohol | context:general","context":"general","components":[{"item":"alcohol"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"7ac6c365","substitution_processed_id":"6b5cad7c"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"},
  {"id":"b5962eba-3776-4f9b-90ec-2a021b005d03","text":"chip (general)","signature":"semisweet chocolate => chip | context:general","context":"general","components":[{"item":"chip"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f1533dc8","ingredient_processed_id":"f1208227","substitution_original_id":"f066e462","substitution_processed_id":"25122e83"}],"ingredientId":"44a9c988-020d-4d0c-8194-9b3b2c7e11e7"},
  {"id":"5d43c441-b00d-4285-80a7-753be11ac5a2","text":"broiler (general)","signature":"unsweetened chocolate => broiler | context:general","context":"general","components":[{"item":"broiler"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f16694d6","ingredient_processed_id":"e8280191","substitution_original_id":"b108dcb8","substitution_processed_id":"f868d274"}],"ingredientId":"5e9826da-2174-4ba5-b2c8-51b02c5a8aa1"},
  {"id":"a2fd7e0a-bc69-4f7d-b40b-d0c84a7953a9","text":"stick (general)","signature":"dark sesame oil => stick | context:general","context":"general","components":[{"item":"stick"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d88de27f","ingredient_processed_id":"662384d3","substitution_original_id":"a2cdbd8f","substitution_processed_id":"529c36f9"}],"ingredientId":"4a7c53df-eed2-4830-9eb7-ecc7984c5ceb"},
  {"id":"85cea361-3957-49a1-8a9a-0cada17d5f37","text":"jar (general)","signature":"scallion => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"65f5c446","ingredient_processed_id":"9c72e8ae","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"3e7183bc-ad8e-4e44-b718-945d82def80b"},
  {"id":"0bc77c73-c667-404a-b885-6523675843ad","text":"jar (general)","signature":"summer savory => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4c26702a","ingredient_processed_id":"c3b91428","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}],"ingredientId":"fd114417-e0e3-425c-bbf6-67ffabd2839d"},
  // This exact courgette import is a color fragment, not a swap.
  {"id":"f0e6729c-21b7-4663-bf4a-d2474c2a0981","ingredientId":"0d7d908a-43f3-460c-bc30-d902c91e2fcf","text":"green (general)","signature":"courgette => green | context:general","context":"general","components":[{"item":"green"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6ba6e787","ingredient_processed_id":"fcd22d52","substitution_original_id":"899b8eea","substitution_processed_id":"5ae8fb03"}]},
  // Exact packaging fragments from the fresh-ginger and gingerroot import owners.
  {"id":"a47e0f83-ab7c-44d9-adab-25f1050c2ea5","ingredientId":"49504164-ec1d-4017-805b-a16ecf41d48a","text":"jar (general)","signature":"fresh ginger => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5df549b7","ingredient_processed_id":"2151e4e0","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e67e5a11-781c-47ee-9893-ed14cb209c21","ingredientId":"743e0a57-78d0-4955-af65-6e6ce4f3589a","text":"jar (general)","signature":"gingerroot => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a2d20f3e","ingredient_processed_id":"ccee1df5","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  // Both reviewed tahini owners imported the same category/taste labels.
  {"id":"1da5265d-7e8c-4ead-bfe6-2953a7b44b12","ingredientId":"d37eb58c-e6fd-4c6e-a64d-6f89a9c3f224","text":"fat (general)","signature":"tahini => fat | context:general","context":"general","components":[{"item":"fat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"4fb4d8f2","substitution_processed_id":"5ae8fb03"}]},
  {"id":"a4655ebe-747e-4e85-b14c-0cc933adbdcc","ingredientId":"c0e8e3b3-7346-4fcb-b276-10831cacbd7d","text":"bitter (general)","signature":"tahini => bitter | context:general","context":"general","components":[{"item":"bitter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"e237579a","substitution_processed_id":"5ae8fb03"}]},
  {"id":"afc664be-e4ee-4709-adc4-db862e15e803","ingredientId":"c0e8e3b3-7346-4fcb-b276-10831cacbd7d","text":"fat (general)","signature":"tahini => fat | context:general","context":"general","components":[{"item":"fat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"4fb4d8f2","substitution_processed_id":"5ae8fb03"}]},
  {"id":"f44aa733-46f5-46e8-b309-fd2a7551f5ee","ingredientId":"d37eb58c-e6fd-4c6e-a64d-6f89a9c3f224","text":"bitter (general)","signature":"tahini => bitter | context:general","context":"general","components":[{"item":"bitter"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f02586dd","ingredient_processed_id":"8d78e990","substitution_original_id":"e237579a","substitution_processed_id":"5ae8fb03"}]},
  // Distinct recipe companions are not interchangeable with shallot.
  {"id":"036e921f-5c15-40b8-964b-3343f9036140","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"steak (general)","signature":"shallot => steak | context:general","context":"general","components":[{"item":"steak"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"dfe98a6a","substitution_processed_id":"7f79c335"}]},
  {"id":"0d434825-f9ad-4ea9-b642-e601bc9e4750","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"marinated artichoke heart (general)","signature":"shallot => marinated artichoke heart | context:general","context":"general","components":[{"item":"marinated artichoke heart"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"0163237f","substitution_processed_id":"fe0bde27"}]},
  {"id":"72f0abbe-82a9-46a9-9269-aff86b460736","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"frozen spinach (general)","signature":"shallot => frozen spinach | context:general","context":"general","components":[{"item":"frozen spinach"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"4212813e","substitution_processed_id":"d833bd6a"}]},
  {"id":"958b2022-5a20-4f60-9639-1cf40761df21","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"button mushroom (general)","signature":"shallot => button mushroom | context:general","context":"general","components":[{"item":"button mushroom"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"a027af5f","substitution_processed_id":"65f935b6"}]},
  {"id":"a0c9f8bc-b63e-42e7-b392-652d1826d774","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"green capsicum (general)","signature":"shallot => green capsicum | context:general","context":"general","components":[{"item":"green capsicum"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"a10b4292","substitution_processed_id":"b669513b"}]},
  {"id":"a22c0473-1f80-4804-a4d4-42cd79970dd1","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"chicken breast (general)","signature":"shallot => chicken breast | context:general","context":"general","components":[{"item":"chicken breast"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"664be391","substitution_processed_id":"2e1472fb"}]},
  {"id":"aea2b219-5ac0-467c-b1e7-2ef4539fd7b3","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"chicken broth (general)","signature":"shallot => chicken broth | context:general","context":"general","components":[{"item":"chicken broth"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"987f0de0","substitution_processed_id":"456ff9ab"}]},
  {"id":"c86b8a44-e0f8-4493-865d-a8c2cf0c14e7","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"parmigiano (general)","signature":"shallot => parmigiano | context:general","context":"general","components":[{"item":"parmigiano"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"cc05b7fe","substitution_processed_id":"c0d5570d"}]},
  {"id":"d3f20584-1fff-4892-91c1-603c5ed209f9","ingredientId":"97023fda-80ce-43ab-96bb-8fb387f0f93a","text":"toast (general)","signature":"shallot => toast | context:general","context":"general","components":[{"item":"toast"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3749318c","ingredient_processed_id":"9546733c","substitution_original_id":"00307402","substitution_processed_id":"ea1ec411"}]},
  // Containers, bare recipe ingredients, and a wax are not these directional replacements.
  {"id":"7ba164e9-729c-4b21-8473-087534f35fdb","ingredientId":"1551196b-2e98-4c1a-ab72-a4d78a447b8d","text":"jar (general)","signature":"dried navy bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"84720025","ingredient_processed_id":"d9ee7339","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"0996fe82-1a92-4f32-baa2-62f8828a5290","ingredientId":"127da04d-8965-4adf-b217-d2c2120f7500","text":"garlic powder (general)","signature":"trout => garlic powder | context:general","context":"general","components":[{"item":"garlic powder"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3fe21b06","ingredient_processed_id":"d1cbab17","substitution_original_id":"c4973ff6","substitution_processed_id":"9c32c00e"}]},
  {"id":"f135999e-5591-4e4c-a9a8-a86e21bf5361","ingredientId":"3af54328-768e-4910-9406-f17da98f0783","text":"garlic powder (general)","signature":"trout => garlic powder | context:general","context":"general","components":[{"item":"garlic powder"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"3fe21b06","ingredient_processed_id":"d1cbab17","substitution_original_id":"c4973ff6","substitution_processed_id":"9c32c00e"}]},
  {"id":"780eda8b-8d31-4f91-9308-0a17edafbc55","ingredientId":"0ff53b66-b0fc-4d8f-975d-4722a3509179","text":"paraffin wax (baking)","signature":"vegetable shortening => paraffin wax | context:baking","context":"baking","components":[{"item":"paraffin wax"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"8b299dd2","substitution_processed_id":"852199b8"}]},
  {"id":"b42aedfb-b131-4b75-a292-8cd16b6d2eb5","ingredientId":"0ff53b66-b0fc-4d8f-975d-4722a3509179","text":"cookie (baking)","signature":"vegetable shortening => cookie | context:baking","context":"baking","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},
  {"id":"24c4f8e7-1deb-4c53-9ba0-ae8bb46fb9c9","ingredientId":"3a235cab-fdb8-4db9-88c3-57f804eeaee4","text":"paraffin wax (baking)","signature":"vegetable shortening => paraffin wax | context:baking","context":"baking","components":[{"item":"paraffin wax"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"8b299dd2","substitution_processed_id":"852199b8"}]},
  {"id":"54dc4782-1e30-4e01-971c-486317bd9f44","ingredientId":"3a235cab-fdb8-4db9-88c3-57f804eeaee4","text":"cookie (baking)","signature":"vegetable shortening => cookie | context:baking","context":"baking","components":[{"item":"cookie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ca354395","ingredient_processed_id":"09298f5a","substitution_original_id":"bb19691e","substitution_processed_id":"ba97095a"}]},
  {"id":"919ae892-a2e3-4b74-b018-51b8adde97f9","ingredientId":"b07bdd0a-d554-41d7-a143-437a6fe7ad39","text":"jar (general)","signature":"white kidney bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fe1fda16","ingredient_processed_id":"1d8676a4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"b9c4b9b9-a7cb-4548-9cd1-3838b64dd527","ingredientId":"f01912c2-3017-49bb-90d5-5392eb30710c","text":"jar (general)","signature":"white kidney bean => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fe1fda16","ingredient_processed_id":"1d8676a4","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  // Exact unqualified dessert outputs and unnamed extracts, not blanket text exclusions.
  {"id":"9ebf9d6d-288c-4e8b-a3f6-8073f401d5e4","ingredientId":"19c9a72f-bca5-4e97-8b40-9e904bdfad50","text":"extract (general)","context":"general","signature":"chocolate syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"16f00e2d","ingredient_processed_id":"7e9d5672","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e6845975-7dda-4ddd-a3da-06e71783afa0","ingredientId":"464452de-ab06-41be-983e-90ec12b28262","text":"extract (general)","context":"general","signature":"extra virgin olive oil => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d50dde66","ingredient_processed_id":"2722bb7d","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"5ec32bda-613a-485e-a9cb-2373cb597356","ingredientId":"8fc853fd-339d-46b2-a496-ff113e724244","text":"extract (general)","context":"general","signature":"fresh lemon juice => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"95cb8ec4","ingredient_processed_id":"0b7a0d05","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"bed4627a-23b6-4b51-a97f-c2c6fb7e33f8","ingredientId":"a7295ce3-8f59-426e-a49b-09b077aa2b6d","text":"extract (general)","context":"general","signature":"fresh lemon rind => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a7bc0b33","ingredient_processed_id":"61d328ae","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"7d43f3b3-ad4f-49b7-aefd-038e5cb17516","ingredientId":"9dd04e76-609c-4080-ad70-5037674e9149","text":"extract (general)","context":"general","signature":"maple flavoring => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5212f736","ingredient_processed_id":"00ca70cf","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"d6da74b9-0dab-44c6-bc9a-12fb75bab74f","ingredientId":"775f8541-b9fc-463c-8123-500b61f30ae0","text":"extract (seasoning)","context":"seasoning","signature":"of fresh mint => extract | context:seasoning","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"80258d7c","ingredient_processed_id":"8f0ce922","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"27b76902-f54e-45bf-8f1b-bd411285e779","ingredientId":"e2c79521-9fa7-413e-9d19-732cfcfe0102","text":"extract (general)","context":"general","signature":"vanilla => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"20baa976","ingredient_processed_id":"231dd675","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"7c9a64d3-ac25-41a5-bd90-fa6aae6bce9f","ingredientId":"82dd72f5-9a9f-4947-b91d-8ae13b53fc97","text":"extract (general)","context":"general","signature":"vanilla => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"20baa976","ingredient_processed_id":"231dd675","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"47f093b8-da0c-4120-93b0-d000e8789bfd","ingredientId":"6efcb9b2-5266-4901-8b29-6f60074fd27a","text":"extract (general)","context":"general","signature":"vanilla flavored syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"408a3245","ingredient_processed_id":"6330438e","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"ebda9779-14e2-4562-8713-a0d640d98f58","ingredientId":"c4716fc2-b486-4548-9e73-5b58afff37aa","text":"extract (general)","context":"general","signature":"vanilla flavored syrup => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"408a3245","ingredient_processed_id":"6330438e","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"e119c5e8-250e-4d34-8811-b1609d3fa9b2","ingredientId":"2dec20b8-58c8-42e8-833a-c59eba0813cc","text":"extract (general)","context":"general","signature":"vanilla sugar => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"02123dad","ingredient_processed_id":"7308387a","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"fec1757f-d5c2-4708-b15e-7d305798ab4e","ingredientId":"c35ed167-b14c-45e4-a43e-bc56c7996cc1","text":"extract (general)","context":"general","signature":"vanilla sugar => extract | context:general","components":[{"item":"extract"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"02123dad","ingredient_processed_id":"7308387a","substitution_original_id":"f43f1351","substitution_processed_id":"5ae8fb03"}]},
  {"id":"124abc15-b728-4f20-8863-223a6acaeaf8","ingredientId":"680bdd9e-f2e5-4d3c-996a-ed68bee72dac","text":"banana bread (general)","context":"general","signature":"banana => banana bread | context:general","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"910f2bc7","ingredient_processed_id":"018de5bd","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
  {"id":"428eb024-ce55-49bf-ac66-97cf3e2dc270","ingredientId":"7518a8fc-b493-4458-8918-00f11dd0bb92","text":"banana bread (general)","context":"general","signature":"strawberry => banana bread | context:general","components":[{"item":"banana bread"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"83aef3b3","ingredient_processed_id":"9113d6a0","substitution_original_id":"fc4baa18","substitution_processed_id":"ec8625a1"}]},
  {"id":"cfbb6272-6675-4360-9825-6b8444e40737","ingredientId":"a4901457-4bed-4eb1-b315-52936b5b600a","text":"bread pudding (dairy)","context":"dairy","signature":"baileys irish cream => bread pudding | context:dairy","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e1ab1ba6","ingredient_processed_id":"89d961ac","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
  {"id":"007653c5-e768-4876-a135-c83802d0f285","ingredientId":"fe61d28c-8072-42b7-93b1-fef7df07961a","text":"bread pudding (dairy)","context":"dairy","signature":"milk chocolate chip => bread pudding | context:dairy","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"90dbf242","ingredient_processed_id":"d937ce13","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
  {"id":"010379c7-037e-4c3d-8cb3-5e40856cf6e2","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"bread pudding (general)","context":"general","signature":"sugar => bread pudding | context:general","components":[{"item":"bread pudding"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"96fd7c3a","substitution_processed_id":"ba5fe318"}]},
  {"id":"8d70be27-f3c5-47f3-9b99-ba3bb3ba7bdc","ingredientId":"e817b516-f1fc-4b22-8053-32b8b690fa70","text":"brownie (dairy)","context":"dairy","signature":"creamy peanut butter => brownie | context:dairy","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"6eb925bb","ingredient_processed_id":"30ddd067","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"2d74c8ce-60bf-46e8-abb8-55a662d59895","ingredientId":"a793d90f-5cba-4d13-a771-479c4a541572","text":"brownie (general)","context":"general","signature":"egg => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"524d516f","ingredient_processed_id":"2dbf409b","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"ad910d0f-3443-47dc-b36a-8d4cf2ef9bb6","ingredientId":"8ba90c01-fb25-40f2-8408-e8553a2c42d4","text":"brownie (baking)","context":"baking","signature":"graham cracker crumb => brownie | context:baking","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f9bd1686","ingredient_processed_id":"5ae8fb03","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"3f8c7939-fbb6-4001-a312-891fcd4858d1","ingredientId":"3d3f65d5-fc07-40f9-8df0-ddce66578fd1","text":"brownie (general)","context":"general","signature":"granulated sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2beb2706","ingredient_processed_id":"d468df24","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"041aab3d-9e54-4eb9-80cf-7913cfa59490","ingredientId":"ebc17a65-29d2-4690-bc76-fc830765953a","text":"brownie (general)","context":"general","signature":"nut => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"0a141496","ingredient_processed_id":"2c412a1f","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"e77ce380-b419-4c4e-b99e-20dff25c230e","ingredientId":"eefe1f33-390f-43a5-92b7-06080d2136be","text":"brownie (general)","context":"general","signature":"oil => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fa0d56d7","ingredient_processed_id":"9b804995","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"0090edb2-9d9e-449e-bf94-0903e31a87a5","ingredientId":"c07e31f2-c687-457a-945f-61f7d8972fdc","text":"brownie (general)","context":"general","signature":"pumpkin puree => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fa132eaa","ingredient_processed_id":"19570822","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"b344eef1-45ad-4f20-9859-2e4c5e2d4565","ingredientId":"b4e24d35-d439-4c3a-ad6d-86a14f16114c","text":"brownie (general)","context":"general","signature":"sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b114aa9f","ingredient_processed_id":"1c8db4ed","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"12e5757e-b930-4210-b237-0dc2dcf4e644","ingredientId":"0e84ae79-eebd-4533-99ff-27b0b0c9edc5","text":"brownie (general)","context":"general","signature":"turbinado sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f72b8161","ingredient_processed_id":"676474e0","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"2716e823-d1d2-49e4-bcca-1146daeac86b","ingredientId":"6f356564-39be-4fe1-a599-bb29124da85b","text":"brownie (general)","context":"general","signature":"turbinado sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"f72b8161","ingredient_processed_id":"676474e0","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"895a69ac-afac-4144-8400-f77060b31eec","ingredientId":"caf29c45-ec90-4be4-94f3-be6290694d8c","text":"brownie (general)","context":"general","signature":"walnut half => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4962b6be","ingredient_processed_id":"78f33f97","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"b009deba-45c1-43ba-a520-abe0897656e5","ingredientId":"3ce8d296-5279-483d-8f8b-8c768b4facd6","text":"brownie (general)","context":"general","signature":"walnut half => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4962b6be","ingredient_processed_id":"78f33f97","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"ee7540dd-a4a3-4ff2-8589-f693301053a6","ingredientId":"296cc645-9e5b-458d-9571-4414afe80475","text":"brownie (general)","context":"general","signature":"white sugar => brownie | context:general","components":[{"item":"brownie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7a18192c","ingredient_processed_id":"a73a24db","substitution_original_id":"a98ed159","substitution_processed_id":"c996bdd3"}]},
  {"id":"0d439f32-c7ea-4992-bfb8-35947a0462a8","ingredientId":"062d737c-0447-405d-a79b-3bfb15775621","text":"pumpkin pie (general)","context":"general","signature":"dried fig => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"bbacf8bf","ingredient_processed_id":"c6f694a1","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
  {"id":"3d693dec-8520-4458-a4ab-fcdece7ed7e1","ingredientId":"4e2f2e5e-5c8a-41d3-b373-b7517b85e361","text":"pumpkin pie (seasoning)","context":"seasoning","signature":"ground cinnamon => pumpkin pie | context:seasoning","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"43b5e1e6","ingredient_processed_id":"f857e7d4","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
  {"id":"8dbed81d-b8da-4f46-bf1b-d26099305701","ingredientId":"eff205de-8bcd-4556-a892-c15a318141d4","text":"pumpkin pie (general)","context":"general","signature":"pumpkin => pumpkin pie | context:general","components":[{"item":"pumpkin pie"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b524da8c","ingredient_processed_id":"f76c54e5","substitution_original_id":"ffa500bf","substitution_processed_id":"c9afcacc"}]},
  // A container and the food being seasoned are not replacements for these taco ingredients.
  {"id":"3c8212ba-4645-43b0-9cbc-bdd97cc3bc39","ingredientId":"4050bbac-3eae-442c-8c4a-97ec5c4c8366","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"bece881a-2307-4e9c-938a-f7399bf1cd26","ingredientId":"c90d9e03-e26e-42de-b4b8-26f860dbfcb4","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"b435668d-4840-478e-9067-ba0bcbb97e83","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},
  {"id":"5f22c159-851c-4d2a-8b78-1d85d4b25db6","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},
  {"id":"947365cb-94dd-4f61-bd2a-a9379e3ce92c","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]},
  {"id":"cc216d65-9274-4740-9d23-a9fa2fb72cfa","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]},
  // Exact imported muffin outputs, not a rule against muffins or baking mixes.
  {"id":"32cfcf43-e47d-4a8c-b60d-b2ff353717f5","ingredientId":"62630a76-e9ad-4a3b-bc95-bd37f46f6123","text":"muffin (baking)","context":"baking","signature":"baking powder => muffin | context:baking","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"38a1fb93","ingredient_processed_id":"d4dd4388","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"3b71e215-9b19-4c4b-87ff-38b72dc16cd0","ingredientId":"7c06cd0e-88f6-4c56-a20c-725cb90f0a8b","text":"muffin (baking)","context":"baking","signature":"cake flour => muffin | context:baking","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ab23c0c9","ingredient_processed_id":"487a6f9c","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"f6573aef-e977-4a8c-8081-99e6c3707957","ingredientId":"5a2b464a-f66b-4358-9317-06415c099ccb","text":"muffin (seasoning)","context":"seasoning","signature":"cinnamon => muffin | context:seasoning","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e2466878","ingredient_processed_id":"91540c2d","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"05445274-3e7a-46d4-92ec-1d43a78dc2b4","ingredientId":"3d3f65d5-fc07-40f9-8df0-ddce66578fd1","text":"muffin (general)","context":"general","signature":"granulated sugar => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2beb2706","ingredient_processed_id":"d468df24","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"3b0574c6-25b5-4e44-b07f-14ffe51af1a0","ingredientId":"e16addd3-22d1-4882-a613-336fbb0caac3","text":"muffin (seasoning)","context":"seasoning","signature":"ground nutmeg => muffin | context:seasoning","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a6b693c8","ingredient_processed_id":"21533c65","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"f16c32e4-63fa-4cf3-b5ee-5c30ea04d8d4","ingredientId":"ad556bf5-8342-4be6-9bad-849ebaba754b","text":"muffin (seasoning)","context":"seasoning","signature":"poppy seed => muffin | context:seasoning","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"c4d119c0","ingredient_processed_id":"474ec93f","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"37911103-85c1-4241-985a-493d44452c09","ingredientId":"5a4c86ec-5fe4-4c49-8d63-d7e2a697450c","text":"muffin (general)","context":"general","signature":"powdered ginger => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"8650d243","ingredient_processed_id":"b7d538ba","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"b3892535-b1be-4ceb-b6a2-92bf4b853d74","ingredientId":"8ed59aaa-8d6e-4d96-afb8-b38b7f649303","text":"muffin (general)","context":"general","signature":"tomato sauce => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4c20c2e5","ingredient_processed_id":"3f003ee9","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"c31c158d-8ac2-4c6c-bcce-0a3fc16600b5","ingredientId":"5bd818c4-6f94-4c4f-b6f0-6ed0742b23cd","text":"muffin (general)","context":"general","signature":"tomato sauce => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"4c20c2e5","ingredient_processed_id":"3f003ee9","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"34c13b9a-e0d6-4c79-9e48-d0f1cf11c4bf","ingredientId":"e14cfb75-2cba-4e0c-b498-b85abbdfe86f","text":"muffin (dairy)","context":"dairy","signature":"unsalted butter => muffin | context:dairy","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"164d5d77","ingredient_processed_id":"9ccbc9bf","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"9d424f10-71c1-481a-a00b-3ba69849105d","ingredientId":"46181db4-9a1a-4448-9aa3-d7df829e0be8","text":"muffin (dairy)","context":"dairy","signature":"unsalted butter => muffin | context:dairy","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"164d5d77","ingredient_processed_id":"9ccbc9bf","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"b4ac0b0f-a01e-43a0-8eff-d034cc760dfd","ingredientId":"296cc645-9e5b-458d-9571-4414afe80475","text":"muffin (general)","context":"general","signature":"white sugar => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7a18192c","ingredient_processed_id":"a73a24db","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"1cac9c77-f296-4306-8515-654def414559","ingredientId":"eceb68f9-3dc5-4ec6-a421-33983d430585","text":"muffin (baking)","context":"baking","signature":"whole wheat flour => muffin | context:baking","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"028a4d39","ingredient_processed_id":"34566911","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"4229122d-301f-496f-a8f0-476598c17f17","ingredientId":"1ad6cb19-75db-42db-8ef5-7ed6f985daaf","text":"muffin (baking)","context":"baking","signature":"whole wheat flour => muffin | context:baking","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"028a4d39","ingredient_processed_id":"34566911","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"0be65081-4ebd-4701-9877-396d0613000f","ingredientId":"30100483-d689-48fa-ba98-511240e5b227","text":"muffin (general)","context":"general","signature":"apple => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"31c1a1cf","ingredient_processed_id":"ce149b64","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"56ceffc5-2e0a-447d-aa76-dcb2184173dc","ingredientId":"77d82b19-d8dd-4c15-9f67-858570fbc472","text":"muffin (general)","context":"general","signature":"applesauce => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"47469491","ingredient_processed_id":"404abc1a","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"cd2efee3-3216-4a6f-8e72-438b64c42fdc","ingredientId":"680bdd9e-f2e5-4d3c-996a-ed68bee72dac","text":"muffin (general)","context":"general","signature":"banana => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"910f2bc7","ingredient_processed_id":"018de5bd","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"12aa7425-ac85-4d84-abf6-db07926346e2","ingredientId":"b1716cc8-16e6-4a2d-b2e9-d8be3c19cbe4","text":"muffin (general)","context":"general","signature":"blackberry jam => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"eb48f5e8","ingredient_processed_id":"8b69173f","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"5f03fba4-8ec2-4bcb-8f1e-2fc9e818cebe","ingredientId":"3881d769-2a7d-4915-b420-baed84e91aeb","text":"muffin (general)","context":"general","signature":"blueberry => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"d6c6055e","ingredient_processed_id":"14ebfb18","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"e05e698e-b180-475b-b342-ba0b089f3882","ingredientId":"ecf6c287-df83-490e-b463-30a0b76b7b05","text":"muffin (general)","context":"general","signature":"cereal => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"5a442247","ingredient_processed_id":"aa6ec0c9","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"3fbcf667-a842-4559-aa8f-5a392dc848fa","ingredientId":"c2ed9ffe-b1c4-4456-9070-412c6a1ba2ed","text":"muffin (general)","context":"general","signature":"dark chocolate => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"a90399df","ingredient_processed_id":"1dc6a573","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"3c9d0023-2a94-4e40-a2c8-67654befcd09","ingredientId":"331299fe-7308-460a-9fde-24ef94ffd5b2","text":"muffin (dairy)","context":"dairy","signature":"emmenthaler cheese => muffin | context:dairy","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"b427fb49","ingredient_processed_id":"3c3249a4","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"81ce77bf-0bcd-4df7-940a-964af24b7f40","ingredientId":"618b61e8-38a8-44c7-b7f9-d3c123155498","text":"muffin (general)","context":"general","signature":"fresh peach => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"7b65c4bd","ingredient_processed_id":"c4fdceca","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"b3ff316a-a543-41e4-b5c4-92dcc4408d24","ingredientId":"dd9182d0-4cd7-41ab-9e0e-8f8d2a723f3e","text":"muffin (general)","context":"general","signature":"fresh strawberry => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e93cabff","ingredient_processed_id":"9113d6a0","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"8aa8f292-60e8-4d07-8b1c-64dca69be03f","ingredientId":"437be7f7-960c-4b7b-a0c3-4d48b2ccbadc","text":"muffin (general)","context":"general","signature":"frozen unsweetened strawberry => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"e2e7f6da","ingredient_processed_id":"9113d6a0","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"2779b331-e6a8-4d95-aae1-1629c661201e","ingredientId":"6614c3a9-132c-4202-9252-1d2203e09631","text":"muffin (general)","context":"general","signature":"papaya => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"18803946","ingredient_processed_id":"e14c3638","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"704168fb-5e14-4940-9dc4-e722270bf4db","ingredientId":"4d8bd79d-da45-4a59-94d3-1ee497a83c75","text":"muffin (general)","context":"general","signature":"pecan => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2cde5b97","ingredient_processed_id":"5893fb57","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"6b98ea7f-71fd-4938-b787-33959de85e9b","ingredientId":"c07e31f2-c687-457a-945f-61f7d8972fdc","text":"muffin (general)","context":"general","signature":"pumpkin puree => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"fa132eaa","ingredient_processed_id":"19570822","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"94779745-ab0a-4287-80dd-3ce878a22724","ingredientId":"6934b4ba-d579-4e67-8eb0-181a742b917f","text":"muffin (general)","context":"general","signature":"sweetened coconut => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"cd3b8d40","ingredient_processed_id":"5c38325a","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"ef009cf3-09bd-4870-8e9c-bec907052b97","ingredientId":"2b5df026-06dd-4719-8ada-d3e857418883","text":"muffin (general)","context":"general","signature":"sweetened coconut => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"cd3b8d40","ingredient_processed_id":"5c38325a","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"738b1321-0b17-4d4c-b7d6-53ce0e166e7e","ingredientId":"747059ed-5ca3-4925-9abc-eb51a97e140b","text":"muffin (general)","context":"general","signature":"zucchini => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2326db68","ingredient_processed_id":"401de327","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
  {"id":"ba5d6453-b211-4ebe-90dd-582a08665fdf","ingredientId":"07997bf9-0c24-4e9c-aa1c-361856746fce","text":"muffin (general)","context":"general","signature":"zucchini => muffin | context:general","components":[{"item":"muffin"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"2326db68","ingredient_processed_id":"401de327","substitution_original_id":"089a5e91","substitution_processed_id":"5dc06239"}]},
] as const;

function visibleRecommendation() {
  const row = UNQUALIFIED_DRIED_PORCINI_PAIR;
  return and(
    notInArray(substitutions.id, HIDDEN_RECOMMENDATION_IDS),
    sql`(
      ${substitutions.id} = ${row.id}
      AND ${substitutions.ingredientId} = ${row.ingredient_id}
      AND ${substitutions.text} = ${row.text}
      AND ${substitutions.signature} = ${row.signature}
      AND ${substitutions.context} = 'general'
      AND ${substitutions.ratio} = ''
      AND ${substitutions.components} = '[{"item":"ground turkey"}]'::jsonb
      AND ${substitutions.method} = '{}'::jsonb
      AND ${substitutions.dietTags} = '[]'::jsonb
      AND ${substitutions.allergenFlags} = '[]'::jsonb
      AND ${substitutions.variants} = '[]'::jsonb
      AND ${substitutions.provenance} = ${JSON.stringify(row.provenance)}::jsonb
    ) IS NOT TRUE`,
    ...REVIEWED_NON_SUBSTITUTE_IMPORTS.map(item => sql`(
      ${substitutions.id} = ${item.id}
      AND ${substitutions.ingredientId} = ${item.ingredientId}
      AND ${substitutions.text} = ${item.text}
      AND ${substitutions.signature} = ${item.signature}
      AND ${substitutions.context} = ${item.context}
      AND ${substitutions.ratio} = ''
      AND ${substitutions.components} = ${JSON.stringify(item.components)}::jsonb
      AND ${substitutions.method} = '{}'::jsonb
      AND ${substitutions.dietTags} = '[]'::jsonb
      AND ${substitutions.allergenFlags} = '[]'::jsonb
      AND ${substitutions.variants} = '[]'::jsonb
      AND ${substitutions.provenance} = ${JSON.stringify(item.provenance)}::jsonb
    ) IS NOT TRUE`),
  );
}

/**
 * These five reviewed imported rows are spelling copies of existing direct
 * recommendations in the same source group. Only suppress a plain copy while
 * the plain keeper still exists. An edited/missing keeper fails open, preserving
 * formulations that could now differ. Legacy and related reads are unchanged.
 */
const REVIEWED_COOK_DIRECT_SHADOWS = [
  ["f4bb5c2c-3cbd-49e2-b512-e2366a7c2ad0","37db30e1-d868-497c-8a3f-d64bd7877307","490614b8-17d4-46ac-8833-209d07122120","roquefort (general)","Roquefort","roquefort"],
  ["b0aaaf21-bf7a-42a5-a3f1-95c27051c517","ccbbdd04-30b7-4ac3-b58e-ef504b5ed907","490614b8-17d4-46ac-8833-209d07122120","fourme d ambert (general)","Fourme d'Ambert","fourme d ambert"],
  ["5c498ca5-5149-4a9c-bed8-5d72a2a665e3","e4ea2822-4032-41ac-9ca2-a87e4e6cfea6","490614b8-17d4-46ac-8833-209d07122120","maytag blue (general)","Maytag Blue","maytag blue"],
  ["a978bb77-dfa2-42a3-aa67-2e5ed61ae539","9443ed06-3ec4-488f-be08-fe75defddabc","62b30037-811e-4c3c-ad6f-62c0022f8eb9","pont l evêque (general)","Pont-l'Évêque","pont l evêque"],
  ["8964c2b0-15af-45a1-b0c8-c9ff94fbaecf","c40de6c5-2827-4f82-8389-69a03c2144bb","04dcb201-1b2e-46b8-9e58-72b725445d3f","abura age (general)","abura-age","abura age"],
] as const;

function visibleCookDirectFormulation() {
  const pairs = sql.join(REVIEWED_COOK_DIRECT_SHADOWS.map(
    ([copy, keeper, id, importedText, canonicalText, ingredient]) =>
      sql`(${copy}::text, ${keeper}::text, ${id}::text, ${importedText}::text, ${canonicalText}::text, ${ingredient}::text)`
  ), sql`, `);
  const safetyHidden = sql.join(HIDDEN_RECOMMENDATION_IDS.map(id => sql`${id}`), sql`, `);
  return sql`NOT EXISTS (
    SELECT 1
    FROM (VALUES ${pairs}) AS reviewed(copy_id, keeper_id, source_id, imported_text, canonical_text, component)
    INNER JOIN ${substitutions} AS keeper ON keeper.id = reviewed.keeper_id
    WHERE ${substitutions.id} = reviewed.copy_id
      AND ${substitutions.ingredientId} = reviewed.source_id
      AND ${substitutions.text} = reviewed.imported_text
      AND ${substitutions.context} = 'general'
      AND ${substitutions.ratio} = ''
      AND ${substitutions.method} = '{}'::jsonb
      AND ${substitutions.components} = jsonb_build_array(jsonb_build_object('item', reviewed.component))
      AND ${substitutions.dietTags} = '[]'::jsonb
      AND ${substitutions.allergenFlags} = '[]'::jsonb
      AND ${substitutions.variants} = '[]'::jsonb
      AND ${substitutions.provenance} @> '[{"source":"substitution_pairs.json"}]'::jsonb
      AND keeper.ingredient_id = reviewed.source_id
      AND keeper.id NOT IN (${safetyHidden})
      AND keeper.text = reviewed.canonical_text
      AND keeper.context = ''
      AND keeper.components = '[]'::jsonb
      AND keeper.method = '{}'::jsonb
      AND keeper.diet_tags = '[]'::jsonb
      AND keeper.allergen_flags = '[]'::jsonb
      AND keeper.variants = '[]'::jsonb
      AND keeper.provenance = '[]'::jsonb
  )`;
}

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SCAN_LIMIT = 500;
const MIN_RANKING_WINDOW = 50;
const INGREDIENT_CACHE_TTL_MS = 60_000;
const INGREDIENT_CACHE_MAX_ENTRIES = 300;

// The shared pool from server/db, never a second one. This router used to construct its own Neon pool from DATABASE_URL,
// which had no "error" listener: an idle connection dropped by Neon or the network emitted "error" with nobody listening,
// Node raised it as an uncaught exception, and server/index.ts exits on those -- so any substitution search followed by
// a Neon suspend restarted the site. It also lacked the shared pool's connection timeout, its `max: 5` and its sslmode,
// and it was a second default-sized pool against Neon's connection limit. server/db/index.ts owns all of that, and
// substitutions-pool-idle-drop.postgres.test.ts proves this router survives an idle drop. Null without DATABASE_URL,
// exactly as before, so every route still answers 503 then.
const db: ReturnType<typeof drizzle> | null = (sharedDb as unknown as ReturnType<typeof drizzle> | null) ?? null;

type IngredientLookupRow = {
  id: string;
  ingredient: string;
  aliases: string[];
};

const ingredientLookupCache = new Map<
  string,
  { expiresAt: number; value: IngredientLookupRow | null }
>();

function normalizeIngredientLookup(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function upsertIngredientCache(
  cacheKey: string,
  value: IngredientLookupRow | null
): IngredientLookupRow | null {
  if (ingredientLookupCache.size >= INGREDIENT_CACHE_MAX_ENTRIES) {
    const oldestKey = ingredientLookupCache.keys().next().value;
    if (oldestKey) ingredientLookupCache.delete(oldestKey);
  }
  ingredientLookupCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + INGREDIENT_CACHE_TTL_MS,
  });
  return value;
}

async function resolveIngredientLookup(
  dbClient: NonNullable<typeof db>,
  ingredientRaw: string | undefined
): Promise<IngredientLookupRow | null> {
  const cacheKey = normalizeIngredientLookup(ingredientRaw);
  if (!cacheKey) return null;

  const cached = ingredientLookupCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (cached) ingredientLookupCache.delete(cacheKey);

  const rows = await dbClient
    .select({
      id: substitutionIngredients.id,
      ingredient: substitutionIngredients.ingredient,
      aliases: substitutionIngredients.aliases,
    })
    .from(substitutionIngredients)
    .where(sql`lower(${substitutionIngredients.ingredient}) = ${cacheKey}`)
    .limit(1);

  return upsertIngredientCache(cacheKey, rows[0] ?? null);
}

const COOK_SECTION_LIMIT = 24;
const COOK_SOURCE_WINDOW = 100;
const COOK_PAGED_SOURCE_CAP = 1024;
const COOK_RELATED_SOURCE_CAP = 240;
const COOK_CURSOR = /^([1-9][0-9]{0,3})\.([a-f0-9]{64})$/;

function cookPageDigest(query: string, diet: string[], displayed: unknown[]) {
  return createHash("sha256").update(JSON.stringify([query, diet, displayed])).digest("hex");
}
let cookDietCache: { expiresAt: number; options: string[] } | undefined;

async function getCookDietOptions(dbClient: NonNullable<typeof db>): Promise<string[]> {
  if (cookDietCache && cookDietCache.expiresAt > Date.now()) return cookDietCache.options;
  const available = await dbClient.execute<{ tag: string }>(sql`
    SELECT candidate.tag FROM (VALUES ${sql.join(COOK_DIET_TAGS.map((tag) => sql`(${tag}::text)`), sql`, `)}) AS candidate(tag)
    WHERE EXISTS (
      SELECT 1 FROM ${substitutions}
      WHERE ${substitutions.dietTags} ? candidate.tag
    )
  `);
  const found = new Set(available.rows.map((row) => row.tag));
  const options = COOK_DIET_TAGS.filter((tag) => found.has(tag));
  cookDietCache = { expiresAt: Date.now() + 60_000, options };
  return options;
}

function cookRowWindow() {
  return {
    id: substitutions.id,
    ingredientId: substitutions.ingredientId,
    ingredient: substitutionIngredients.ingredient,
    aliases: substitutionIngredients.aliases,
    text: substitutions.text,
    components: substitutions.components,
    method: substitutions.method,
    ratio: substitutions.ratio,
    context: substitutions.context,
    dietTags: substitutions.dietTags,
    allergenFlags: substitutions.allergenFlags,
    provenance: substitutions.provenance,
  };
}

// This opt-in response leaves legacy consumers and pagination unchanged.
export async function findCookSwaps(dbClient: NonNullable<typeof db>, req: Request, res: Response) {
  if (typeof req.query.q !== "string" || req.query.q.length > COOK_QUERY_MAX) {
    return res.status(400).json({ error: "Enter an ingredient name up to 80 characters." });
  }
  const query = normalizeCookIngredient(req.query.q);
  if (query.length < 2) return res.status(400).json({ error: "Enter at least two characters." });
  const diet = parseCookDietTags(req.query.diet);
  if (!diet) return res.status(400).json({ error: "Unknown dietary tag." });
  const paged = req.query.directPages === "1";
  let offset = 0;
  let previousDigest: string | undefined;
  if (req.query.directCursor !== undefined) {
    const cursor = paged && typeof req.query.directCursor === "string" && COOK_CURSOR.exec(req.query.directCursor);
    if (!cursor || Number(cursor[1]) >= COOK_PAGED_SOURCE_CAP || Number(cursor[1]) % COOK_SECTION_LIMIT !== 0) {
      return res.status(400).json({ error: "Invalid direct swap page." });
    }
    offset = Number(cursor[1]);
    previousDigest = cursor[2];
  }
  const relatedPaged = req.query.relatedPages === "1";
  let relatedOffset = 0;
  let relatedPreviousDigest: string | undefined;
  if (req.query.relatedCursor !== undefined) {
    const value = req.query.relatedCursor;
    const cursor = relatedPaged && typeof value === "string" && value.startsWith("r.") && COOK_CURSOR.exec(value.slice(2));
    if (previousDigest || !cursor || Number(cursor[1]) >= COOK_RELATED_SOURCE_CAP || Number(cursor[1]) % COOK_SECTION_LIMIT !== 0) {
      return res.status(400).json({ error: "Invalid related swap page." });
    }
    relatedOffset = Number(cursor[1]);
    relatedPreviousDigest = cursor[2];
  }
  const needle = "%" + escapeCookLike(query) + "%";
  const baseName = sql`regexp_replace(lower(btrim(${substitutionIngredients.ingredient})), '[[:space:]]+', ' ', 'g')`;
  // Keep aliases explicit: stemming can conflate distinct cooking ingredients.
  const fallback = cookIngredientFallback(query);
  const tagged = diet.length ? sql`${substitutions.dietTags} @> ${JSON.stringify(diet)}::jsonb` : undefined;
  const hasAmount = sql`(NULLIF(btrim(${substitutions.ratio}), '') IS NOT NULL OR jsonb_path_exists(${substitutions.components}, '$[*] ? (@.amount != null && exists(@.amount))'))`;
  const hasMethod = sql`${substitutions.method} <> '{}'::jsonb`;
  const imported = sql`${substitutions.provenance} @> '[{"source":"substitution_pairs.json"}]'::jsonb`;
  // Courgette's old owner has only a withheld color fragment. Match zucchini
  // when there is no visible exact swap, but keep real exact swaps in charge
  // even when the current dietary filter happens to exclude all of them.
  const useVisibleAliasOwner = fallback === "zucchini" && (query === "courgette" || query === "courgettes");
  const aliasOwnerEligibility = useVisibleAliasOwner
    ? or(sql`${baseName} <> ${query}`, exists(
      dbClient.select({ id: substitutions.id }).from(substitutions)
        .where(and(eq(substitutions.ingredientId, substitutionIngredients.id), visibleRecommendation())),
    ))
    : undefined;
  const group = (await dbClient
    .select({ ingredient: substitutionIngredients.ingredient, normalized: sql<string>`${baseName}` })
    .from(substitutionIngredients)
    .where(and(sql`${baseName} IN (${query}, ${fallback})`, aliasOwnerEligibility))
    .orderBy(sql`CASE WHEN ${baseName} = ${query} THEN 0 ELSE 1 END`, substitutionIngredients.ingredient, substitutionIngredients.id)
    .limit(1))[0];
  const sameSource = sql`${baseName} = ${group?.normalized ?? query}`;
  // The generic catalog group currently has these two reviewed ripe-use options.
  // Do not borrow future options (or broader related results) for this qualifier.
  const reviewedRipeFallback = query === "ripe bael fruit" && group?.normalized === "bael fruit";
  const displayText = sql`lower(btrim(${substitutions.text}))`;
  const direct = reviewedRipeFallback
    ? sql`(${sameSource}
       AND ${displayText} IN ('ripe mangosteen segments', 'ripe peeled litchis')
       AND ${substitutions.signature} = ${displayText}
       AND ${substitutions.context} = ''
       AND ${substitutions.components} = '[]'::jsonb
       AND ${substitutions.method} = '{}'::jsonb)`
    : sameSource;
  const relatedTo = (pattern: string) => sql`(${substitutionIngredients.ingredient} ILIKE ${pattern} OR ${substitutions.text} ILIKE ${pattern})`;
  const directOrRelated = !reviewedRipeFallback && group && group.normalized !== query
    ? sql`(${relatedTo(needle)} OR ${relatedTo("%" + escapeCookLike(group.normalized) + "%")})`
    : relatedTo(needle);
  const priority = sql<number>`CASE WHEN ${hasAmount} THEN 0 WHEN ${hasMethod} THEN 1 ELSE 2 END`;
  const originPriority = sql<number>`CASE WHEN ${imported} THEN 1 ELSE 0 END`;
  // Two imported buttermilk headlines describe the same recipe and differ only
  // in how 1 is printed. Keep all other formulation fields in the DB identity.
  // Static SQL literals keep DISTINCT ON and ORDER BY structurally identical;
  // separately generated bind slots would not compare equal in PostgreSQL.
  const formatOnlyCopy = sql`(${baseName} = 'buttermilk' AND
    ${displayText} = '1.0 cup milk + 1.0 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)')`;
  const sameFormulation = [
    baseName, sql`CASE WHEN ${formatOnlyCopy} THEN
      '1 cup milk + 1 tablespoon lemon juice or white vinegar, stand for 5–10 min (baking)'
      ELSE ${displayText} END`,
    sql`lower(btrim(coalesce(${substitutions.context}, '')))`,
    sql`lower(btrim(coalesce(${substitutions.ratio}, '')))`,
    substitutions.components, substitutions.method,
    sql`ARRAY(SELECT jsonb_array_elements_text(${substitutions.dietTags}) ORDER BY 1)`,
    sql`ARRAY(SELECT jsonb_array_elements_text(${substitutions.allergenFlags}) ORDER BY 1)`,
  ];
  const loadRows = (where: ReturnType<typeof and>, limit = COOK_SOURCE_WINDOW) => {
    const candidates = dbClient.selectDistinctOn(sameFormulation, {
      ...cookRowWindow(),
      sourceSort: baseName.as("cook_source_sort"),
      priority: priority.as("cook_priority"),
      originPriority: originPriority.as("cook_origin_priority"),
    })
      .from(substitutions)
      .innerJoin(substitutionIngredients, eq(substitutions.ingredientId, substitutionIngredients.id))
      .where(and(where, visibleRecommendation()))
      // Collapse copies before the cap. Within identical formulations prefer the curated row.
      .orderBy(...sameFormulation, priority, originPriority, formatOnlyCopy, substitutions.id)
      .as("cook_display_candidates");
    return dbClient.select({
      id: candidates.id, ingredientId: candidates.ingredientId, ingredient: candidates.ingredient,
      aliases: candidates.aliases, text: candidates.text, components: candidates.components,
      method: candidates.method, ratio: candidates.ratio, context: candidates.context,
      dietTags: candidates.dietTags, allergenFlags: candidates.allergenFlags, provenance: candidates.provenance,
    }).from(candidates).orderBy(
      candidates.priority, candidates.originPriority, candidates.sourceSort, candidates.text, candidates.id,
    ).limit(limit);
  };

  async function loadDirectPage() {
    let limit = paged
      ? Math.min(COOK_PAGED_SOURCE_CAP + 1, Math.max(COOK_SOURCE_WINDOW, offset + COOK_SECTION_LIMIT + 1))
      : COOK_SOURCE_WINDOW;
    while (true) {
      const rows = await loadRows(and(direct, tagged, visibleCookDirectFormulation()), limit);
      const scanCapped = rows.length > COOK_PAGED_SOURCE_CAP;
      const distinct = dedupeCookRows(scanCapped ? rows.slice(0, COOK_PAGED_SOURCE_CAP) : rows);
      const end = offset + COOK_SECTION_LIMIT;
      if (!paged || rows.length < limit || distinct.length > end || limit > COOK_PAGED_SOURCE_CAP) {
        if (previousDigest && (distinct.length < offset || previousDigest !== cookPageDigest(query, diet, distinct.slice(0, offset)))) return null;
        const nextCursor = paged && distinct.length > end ? `${end}.${cookPageDigest(query, diet, distinct.slice(0, end))}` : null;
        return {
          direct: distinct.slice(offset, end),
          directPage: { nextCursor, limited: scanCapped && !nextCursor },
        };
      }
      // SQL collapses exact forms first, but JS also handles display-equivalent
      // whitespace and Unicode. Expand only if that second pass hides the lookahead.
      limit = Math.min(COOK_PAGED_SOURCE_CAP + 1, limit * 2);
    }
  }

  const displayLabel = reviewedCookDisplayLabel(group?.normalized);
  const displayPage = (p: NonNullable<Awaited<ReturnType<typeof loadDirectPage>>>) => displayLabel
    ? { ...p, direct: p.direct.map(row => ({ ...row, ingredient: displayLabel })) } : p;

  const relatedFilter = and(sql`NOT (${sameSource})`, directOrRelated, tagged);
  const rankRelatedWords = relatedPaged && /^[a-z]{3,12}$/.test(query);
  const relatedWords = [...new Set([query, group?.normalized])]
    .filter((word): word is string => typeof word === "string" && /^[a-z]{3,12}$/.test(word));
  // No user-supplied regex syntax reaches this branch. Rank the already bounded
  // old candidate set without changing eligibility, cap membership, or direct search.
  const relatedWordPattern = rankRelatedWords
    ? new RegExp("(?:^|[^\\p{L}\\p{M}\\p{N}_])(?:" + relatedWords.join("|") + ")(?=$|[^\\p{L}\\p{M}\\p{N}_])", "iu")
    : null;
  async function loadRelatedPage() {
    const digest = (rows: unknown[]) => cookPageDigest("related:" + query, diet, rows);
    let limit = relatedPaged
      ? Math.min(COOK_RELATED_SOURCE_CAP + 1, Math.max(COOK_SOURCE_WINDOW, relatedOffset + COOK_SECTION_LIMIT + 1))
      : COOK_SOURCE_WINDOW;
    while (true) {
      const rows = await loadRows(relatedFilter, limit);
      const capped = rows.length > COOK_RELATED_SOURCE_CAP;
      const distinct = dedupeCookRows(capped ? rows.slice(0, COOK_RELATED_SOURCE_CAP) : rows);
      const end = relatedOffset + COOK_SECTION_LIMIT;
      if (relatedWordPattern) {
        const priorityFor = (row: (typeof distinct)[number]) =>
          relatedWordPattern.test(row.ingredient) || relatedWordPattern.test(row.text) ? 0 : 1;
        const scores = new Map(distinct.map(row => [row.id, priorityFor(row)]));
        const rankedCount = [...scores.values()].filter(priority => priority === 0).length;
        // The ordered prefix is final once the old-order candidates already
        // include enough whole matches plus lookahead. Otherwise read the full
        // eligible window before allowing weaker rows into the prefix.
        if (rows.length === limit && limit <= COOK_RELATED_SOURCE_CAP && rankedCount <= end) {
          limit = COOK_RELATED_SOURCE_CAP + 1;
          continue;
        }
        distinct.sort((a, b) => scores.get(a.id)! - scores.get(b.id)!);
      }
      if (!relatedPaged || rows.length < limit || distinct.length > end || limit > COOK_RELATED_SOURCE_CAP) {
        if (relatedPreviousDigest && (distinct.length < relatedOffset || relatedPreviousDigest !== digest(distinct.slice(0, relatedOffset)))) return null;
        const nextCursor = relatedPaged && distinct.length > end ? `r.${end}.${digest(distinct.slice(0, end))}` : null;
        return {
          related: distinct.slice(relatedOffset, end),
          relatedPage: { nextCursor, limited: capped && !nextCursor },
        };
      }
      limit = Math.min(COOK_RELATED_SOURCE_CAP + 1, limit * 2);
    }
  }
  if (relatedPreviousDigest) {
    const page = await loadRelatedPage();
    if (!page) return res.status(409).json({ error: "Related matches changed. Restart the search." });
    return res.json(page);
  }
  if (previousDigest) {
    const page = await loadDirectPage();
    if (!page) return res.status(409).json({ error: "Direct swaps changed. Restart the search." });
    return res.json(displayPage(page));
  }

  const [page, relatedPage, supportedDietTags] = await Promise.all([
    loadDirectPage(),
    loadRelatedPage(),
    getCookDietOptions(dbClient),
  ]);
  if (!page || !relatedPage) return res.status(409).json({ error: "Direct swaps changed. Restart the search." });

  let suggestion: string | null = null;
  if (!group && /^[a-z][a-z ]{4,39}$/.test(query)) {
    const candidates = await dbClient.selectDistinct({ ingredient: baseName }).from(substitutionIngredients)
      .where(and(
        sql`${baseName} LIKE ${query.slice(0, 2) + "%"}`,
        sql`char_length(${baseName}) BETWEEN ${query.length - 1} AND ${query.length + 1}`
      ))
      .orderBy(baseName)
      .limit(COOK_SUGGESTION_CANDIDATES + 1);
    if (candidates.length <= COOK_SUGGESTION_CANDIDATES)
      suggestion = suggestCookIngredient(query, candidates.map((row) => String(row.ingredient)));
  }

  return res.json({
    ingredient: reviewedRipeFallback ? "Ripe bael fruit" : displayLabel ?? group?.ingredient ?? null,
    direct: displayPage(page).direct,
    ...(paged ? { directPage: page.directPage } : {}),
    related: relatedPage.related,
    ...(relatedPaged ? { relatedPage: relatedPage.relatedPage } : {}),
    suggestion,
    supportedDietTags,
  });
}

/**
 * GET /api/substitutions
 *
 * Query params:
 *  - q: free text search (ingredient name or substitution text)
 *  - ingredient: exact ingredient filter (e.g. "Buttermilk")
 *  - context: ranking context hint (e.g. "baking", "dairy", "seasoning", "general")
 *  - limit: number (default 10, max 100)
 *  - offset: number (default 0)
 */
export async function findSubstitutions(db: ReturnType<typeof drizzle> | null, req: Request, res: Response) {
  if (!db) {
    return res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message:
        "Substitutions DB not configured. Set DATABASE_URL in server/.env or Plesk → Node.js → Environment Variables.",
    });
  }

  const startedAt = process.hrtime.bigint();
  try {
    if (req.query.view === "cook") return await findCookSwaps(db, req, res);
    const q = (req.query.q as string | undefined)?.trim();
    const ingredientFilter = (req.query.ingredient as string | undefined)?.trim();
    const normalizedIngredientFilter = normalizeIngredientLookup(ingredientFilter);
    const context = (req.query.context as string | undefined)?.trim();
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit ?? String(DEFAULT_LIMIT)), 10) || DEFAULT_LIMIT, 1),
      MAX_LIMIT
    );
    const offset = Math.max(parseInt(String(req.query.offset ?? "0"), 10) || 0, 0);
    const ingredientLookup = normalizedIngredientFilter
      ? await resolveIngredientLookup(db, ingredientFilter)
      : null;

    const search = q
      ? or(ilike(substitutionIngredients.ingredient, "%" + q + "%"), ilike(substitutions.text, "%" + q + "%"))
      : undefined;
    const where =
      ingredientLookup && q
        ? and(
            eq(substitutions.ingredientId, ingredientLookup.id),
            search
          )
        : q
        ? search
        : ingredientLookup
        ? eq(substitutions.ingredientId, ingredientLookup.id)
        : normalizedIngredientFilter
        ? sql`1 = 0`
        : undefined;

    const totalRows = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(substitutions)
      .innerJoin(
        substitutionIngredients,
        eq(substitutions.ingredientId, substitutionIngredients.id)
      )
      .where(and(where, visibleRecommendation()));

    const total = totalRows[0]?.count ?? 0;

    const rows = await db
      .select({
        id: substitutions.id,
        ingredientId: substitutions.ingredientId,
        ingredient: substitutionIngredients.ingredient,
        aliases: substitutionIngredients.aliases,
        text: substitutions.text,
        components: substitutions.components,
        method: substitutions.method,
        ratio: substitutions.ratio,
        context: substitutions.context,
        dietTags: substitutions.dietTags,
        allergenFlags: substitutions.allergenFlags,
        provenance: substitutions.provenance,
      })
      .from(substitutions)
      .innerJoin(
        substitutionIngredients,
        eq(substitutions.ingredientId, substitutionIngredients.id)
      )
      .where(and(where, visibleRecommendation()))
      .limit(Math.min(Math.max(offset + limit, MIN_RANKING_WINDOW), MAX_SCAN_LIMIT));

    const rankedRows = rankSubstitutions(rows, { requestedContext: context });
    const pagedItems = rankedRows.slice(offset, offset + limit);
    const tiers = tierSubstitutions(rankedRows);

    res.json({ items: pagedItems, total, limit, offset, tiers });
  } catch (err: any) {
    console.error("GET /api/substitutions error:", err);
    res.status(500).json({ error: "Failed to fetch substitutions" });
  } finally {
    if (process.env.NODE_ENV === "development") {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      console.info(`[subs] GET /api/substitutions completed in ${elapsedMs.toFixed(1)}ms`);
    }
  }
}

router.get("/", (req, res) => findSubstitutions(db, req, res));

/**
 * GET /api/substitutions/:ingredient
 */
router.get("/:ingredient", async (req: Request, res: Response) => {
  if (!db) {
    return res.status(503).json({
      error: "SERVICE_UNAVAILABLE",
      message:
        "Substitutions DB not configured. Set DATABASE_URL in server/.env or Plesk → Node.js → Environment Variables.",
    });
  }

  const startedAt = process.hrtime.bigint();
  try {
    const name = (req.params.ingredient || "").trim();
    if (!name)
      return res.status(400).json({ error: "ingredient path param is required" });

    const ingredientLookup = await resolveIngredientLookup(db, name);
    if (!ingredientLookup) {
      return res.json({
        items: [],
        total: 0,
        tiers: { best_match: [], good_fallback: [], last_resort: [] },
      });
    }

    const rows = await db
      .select({
        id: substitutions.id,
        ingredientId: substitutions.ingredientId,
        text: substitutions.text,
        components: substitutions.components,
        method: substitutions.method,
        ratio: substitutions.ratio,
        context: substitutions.context,
        dietTags: substitutions.dietTags,
        allergenFlags: substitutions.allergenFlags,
        provenance: substitutions.provenance,
      })
      .from(substitutions)
      .where(and(eq(substitutions.ingredientId, ingredientLookup.id), visibleRecommendation()));

    const rowsWithIngredient = rows.map((row) => ({
      ...row,
      ingredient: ingredientLookup.ingredient,
      aliases: ingredientLookup.aliases,
    }));

    const rankedRows = rankSubstitutions(rowsWithIngredient);
    const tiers = tierSubstitutions(rankedRows);

    res.json({ items: rankedRows, total: rankedRows.length, tiers });
  } catch (err: any) {
    console.error("GET /api/substitutions/:ingredient error:", err);
    res.status(500).json({ error: "Failed to fetch substitutions" });
  } finally {
    if (process.env.NODE_ENV === "development") {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      console.info(`[subs] GET /api/substitutions/:ingredient completed in ${elapsedMs.toFixed(1)}ms`);
    }
  }
});

export default router;
