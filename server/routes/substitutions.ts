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
  // A container and the food being seasoned are not replacements for these taco ingredients.
  {"id":"3c8212ba-4645-43b0-9cbc-bdd97cc3bc39","ingredientId":"4050bbac-3eae-442c-8c4a-97ec5c4c8366","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"bece881a-2307-4e9c-938a-f7399bf1cd26","ingredientId":"c90d9e03-e26e-42de-b4b8-26f860dbfcb4","text":"jar (general)","signature":"taco sauce => jar | context:general","context":"general","components":[{"item":"jar"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"55cb725f","ingredient_processed_id":"f07f4556","substitution_original_id":"1b437865","substitution_processed_id":"5ae8fb03"}]},
  {"id":"b435668d-4840-478e-9067-ba0bcbb97e83","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},
  {"id":"5f22c159-851c-4d2a-8b78-1d85d4b25db6","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"ground turkey (seasoning)","signature":"taco seasoning mix => ground turkey | context:seasoning","context":"seasoning","components":[{"item":"ground turkey"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"26378ad4","substitution_processed_id":"63df5a71"}]},
  {"id":"947365cb-94dd-4f61-bd2a-a9379e3ce92c","ingredientId":"30f6d699-7415-4280-ad15-0b055ad3d0a0","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]},
  {"id":"cc216d65-9274-4740-9d23-a9fa2fb72cfa","ingredientId":"e1f1a495-802d-495b-9146-262c06d559bf","text":"meat (seasoning)","signature":"taco seasoning mix => meat | context:seasoning","context":"seasoning","components":[{"item":"meat"}],"provenance":[{"source":"substitution_pairs.json","ingredient_original_id":"ff2ee9b9","ingredient_processed_id":"538ed060","substitution_original_id":"2aefd547","substitution_processed_id":"f08c8573"}]},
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
