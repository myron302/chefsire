import React from 'react';
import { ChefHat, CheckCircle2, Image as ImageIcon, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { clientSideNutritionLookup, FOOD_SUGGESTIONS } from '@/components/meal-planner/nutritionMealPlannerUtils';
import { PolicyImg } from "@/components/ui/policy-img";
import { MEDIA_PLACEHOLDER } from "@/lib/image-fallback";

export type MealItemFormRow = {
  id: string;
  name: string;
  quantity: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
  notes: string;
};

type MealForm = {
  name: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
  fiber: string;
  servingSize: string;
  servingQty: number;
  mealItems: MealItemFormRow[];
  sourceRecipeId?: string | number;
  sourceRecipeTitle?: string;
  sourceRecipeImageUrl?: string;
  sourceRecipeServings?: number;
  sourceRecipeUrl?: string;
};

type BaseNutrition = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  servingSize: string;
};


type PlannerRecipeSearchItem = {
  id: string | number;
  title: string;
  image?: string | null;
  imageUrl?: string | null;
  thumbnail?: string | null;
  servings?: number | null;
  calories?: number | string | null;
  protein?: number | string | null;
  carbs?: number | string | null;
  fat?: number | string | null;
  fiber?: number | string | null;
  nutrition?: {
    calories?: number | string | null;
    protein?: number | string | null;
    carbs?: number | string | null;
    fat?: number | string | null;
    fiber?: number | string | null;
  } | null;
  ingredients?: any[] | string | null;
  sourceUrl?: string | null;
  sourceURL?: string | null;
  source_link?: string | null;
  url?: string | null;
  source?: string | null;
};

type RecipeSearchResponse = {
  ok?: boolean;
  items?: PlannerRecipeSearchItem[];
  results?: PlannerRecipeSearchItem[];
};

type MealHistoryItem = {
  id: string | number;
  name: string;
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  fiber?: number;
  isFavorite?: boolean;
};

type AddMealModalProps = {
  open: boolean;
  selectedMealSlot: { day: string; type: string } | null;
  mealForm: MealForm;
  baseNutrition: BaseNutrition | null;
  isLookingUpNutrition: boolean;
  showRecentMeals: boolean;
  mealHistory: MealHistoryItem[];
  onClose: () => void;
  onLookupNutrition: () => void;
  onMealFormChange: React.Dispatch<React.SetStateAction<MealForm>>;
  onSelectedMealTypeChange?: (mealType: string) => void;
  onToggleRecentMeals: () => void;
  onToggleFavorite: (meal: MealHistoryItem) => void;
  onServingQtyChange: (qty: number) => void;
  onAddToPlanner: () => void;
};

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];

const createMealItemRow = (overrides: Partial<MealItemFormRow> = {}): MealItemFormRow => ({
  id: `meal-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  name: '',
  quantity: '',
  calories: '',
  protein: '',
  carbs: '',
  fat: '',
  notes: '',
  ...overrides,
});

const toNumber = (value: string | number | undefined) => Number(value) || 0;

const toOptionalNumber = (value: unknown): number | undefined => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
};

const getRecipeImageUrl = (recipe: PlannerRecipeSearchItem | null) => (
  recipe?.imageUrl || recipe?.image || recipe?.thumbnail || ''
);

const getRecipeUrl = (recipe: PlannerRecipeSearchItem | null) => (
  recipe?.sourceUrl || recipe?.sourceURL || recipe?.source_link || recipe?.url || undefined
);

const getRecipeNutrition = (recipe: PlannerRecipeSearchItem | null) => ({
  calories: toOptionalNumber(recipe?.calories ?? recipe?.nutrition?.calories),
  protein: toOptionalNumber(recipe?.protein ?? recipe?.nutrition?.protein),
  carbs: toOptionalNumber(recipe?.carbs ?? recipe?.nutrition?.carbs),
  fat: toOptionalNumber(recipe?.fat ?? recipe?.nutrition?.fat),
  fiber: toOptionalNumber(recipe?.fiber ?? recipe?.nutrition?.fiber),
});

const getRecipeIngredients = (recipe: PlannerRecipeSearchItem | null): any[] => {
  const ingredients = recipe?.ingredients;
  if (!ingredients) return [];
  if (Array.isArray(ingredients)) return ingredients.filter(Boolean);
  if (typeof ingredients === 'string') {
    return ingredients
      .split(/\n|,/)
      .map((ingredient) => ingredient.trim())
      .filter(Boolean);
  }
  return [];
};

const firstString = (...values: unknown[]) => (
  values.find((value) => typeof value === 'string' && value.trim()) as string | undefined
)?.trim();

const ingredientToMealItem = (ingredient: any): MealItemFormRow => {
  if (typeof ingredient === 'string') {
    return createMealItemRow({ name: ingredient.trim() });
  }

  const name = firstString(ingredient?.name, ingredient?.ingredient, ingredient?.item, ingredient?.food, ingredient?.title) || 'Ingredient';
  const amount = firstString(ingredient?.amount, ingredient?.quantity, ingredient?.qty, ingredient?.measure);
  const unit = firstString(ingredient?.unit, ingredient?.unitName, ingredient?.unitShort);
  const quantity = [amount, unit].filter(Boolean).join(' ').trim();
  const notes = firstString(ingredient?.notes, ingredient?.note, ingredient?.preparation, ingredient?.aisle, ingredient?.original, ingredient?.originalString);

  return createMealItemRow({
    name,
    quantity,
    notes: notes && notes !== name && notes !== quantity ? notes : '',
    calories: String(ingredient?.calories || ''),
    protein: String(ingredient?.protein || ''),
    carbs: String(ingredient?.carbs || ''),
    fat: String(ingredient?.fat || ''),
  });
};

const AddMealModal = ({
  open,
  selectedMealSlot,
  mealForm,
  baseNutrition,
  isLookingUpNutrition,
  showRecentMeals,
  mealHistory,
  onClose,
  onLookupNutrition,
  onMealFormChange,
  onSelectedMealTypeChange,
  onToggleRecentMeals,
  onToggleFavorite,
  onServingQtyChange,
  onAddToPlanner,
}: AddMealModalProps) => {
  const itemRows = mealForm.mealItems?.length ? mealForm.mealItems : [createMealItemRow()];
  const totals = itemRows.reduce((acc, item) => ({
    calories: acc.calories + toNumber(item.calories),
    protein: acc.protein + toNumber(item.protein),
    carbs: acc.carbs + toNumber(item.carbs),
    fat: acc.fat + toNumber(item.fat),
  }), { calories: 0, protein: 0, carbs: 0, fat: 0 });

  const [recipeSearchTerm, setRecipeSearchTerm] = React.useState('');
  const [recipeResults, setRecipeResults] = React.useState<PlannerRecipeSearchItem[]>([]);
  const [selectedRecipe, setSelectedRecipe] = React.useState<PlannerRecipeSearchItem | null>(null);
  const [isSearchingRecipes, setIsSearchingRecipes] = React.useState(false);
  const [recipeSearchError, setRecipeSearchError] = React.useState('');

  // Bulk add
  const [bulkInput, setBulkInput] = React.useState('');
  const [bulkAdding, setBulkAdding] = React.useState(false);

  // Autocomplete
  const [acOpenId, setAcOpenId] = React.useState<string | null>(null);
  const [acQuery, setAcQuery] = React.useState('');
  const acTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const acMatches = React.useMemo(() => {
    if (!acQuery.trim()) return [];
    const q = acQuery.toLowerCase();
    return FOOD_SUGGESTIONS.filter((f) => f.label.includes(q)).slice(0, 8);
  }, [acQuery]);

  const applyItemLookup = (id: string, name: string) => {
    const result = clientSideNutritionLookup(name);
    updateMealItem(id, {
      name,
      calories: String(Math.round(result.calories)),
      protein: String(Math.round(result.protein)),
      carbs: String(Math.round(result.carbs)),
      fat: String(Math.round(result.fat)),
      quantity: result.servingSize || '1 serving',
    });
    setAcOpenId(null);
    setAcQuery('');
  };

  const handleBulkAdd = () => {
    const items = bulkInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!items.length) return;
    setBulkAdding(true);
    const newRows = items.map((name) => {
      const result = clientSideNutritionLookup(name);
      return createMealItemRow({
        name,
        calories: String(Math.round(result.calories)),
        protein: String(Math.round(result.protein)),
        carbs: String(Math.round(result.carbs)),
        fat: String(Math.round(result.fat)),
        quantity: result.servingSize || '1 serving',
      });
    });
    onMealFormChange((prev) => {
      const existing = (prev.mealItems?.length ? prev.mealItems : itemRows).filter(
        (r) => r.name || r.calories,
      );
      return { ...prev, mealItems: [...existing, ...newRows] };
    });
    setBulkInput('');
    setBulkAdding(false);
  };
  const selectedRecipeNutrition = getRecipeNutrition(selectedRecipe);
  const selectedRecipeIngredients = getRecipeIngredients(selectedRecipe);
  const selectedRecipeImageUrl = getRecipeImageUrl(selectedRecipe);
  const linkedRecipeId = mealForm.sourceRecipeId;

  const updateMealItem = (id: string, updates: Partial<MealItemFormRow>) => {
    onMealFormChange((prev) => ({
      ...prev,
      mealItems: (prev.mealItems?.length ? prev.mealItems : itemRows).map((item) => (
        item.id === id ? { ...item, ...updates } : item
      )),
    }));
  };

  const addMealItem = () => {
    onMealFormChange((prev) => ({
      ...prev,
      mealItems: [...(prev.mealItems?.length ? prev.mealItems : itemRows), createMealItemRow()],
    }));
  };

  const removeMealItem = (id: string) => {
    onMealFormChange((prev) => {
      const currentItems = prev.mealItems?.length ? prev.mealItems : itemRows;
      if (currentItems.length <= 1) return prev;
      return { ...prev, mealItems: currentItems.filter((item) => item.id !== id) };
    });
  };

  const fillFromHistory = (meal: MealHistoryItem) => {
    onMealFormChange((prev) => ({
      ...prev,
      name: meal.name,
      calories: String(meal.calories || ''),
      protein: String(meal.protein || ''),
      carbs: String(meal.carbs || ''),
      fat: String(meal.fat || ''),
      fiber: String(meal.fiber || ''),
      mealItems: [createMealItemRow({
        name: meal.name,
        quantity: prev.servingSize || '1 serving',
        calories: String(meal.calories || ''),
        protein: String(meal.protein || ''),
        carbs: String(meal.carbs || ''),
        fat: String(meal.fat || ''),
      })],
    }));
  };

  React.useEffect(() => {
    if (!open) return;
    if (!mealForm.mealItems?.length) {
      onMealFormChange((prev) => ({ ...prev, mealItems: [createMealItemRow()] }));
    }
  }, [open, mealForm.mealItems?.length, onMealFormChange]);

  React.useEffect(() => {
    const firstItem = itemRows[0];
    if (!firstItem) return;

    const firstItemIsEmpty = !firstItem.name && !firstItem.calories && !firstItem.protein && !firstItem.carbs && !firstItem.fat;
    if (firstItemIsEmpty && (mealForm.calories || mealForm.protein || mealForm.carbs || mealForm.fat)) {
      updateMealItem(firstItem.id, {
        name: mealForm.name,
        quantity: mealForm.servingSize || '1 serving',
        calories: mealForm.calories,
        protein: mealForm.protein,
        carbs: mealForm.carbs,
        fat: mealForm.fat,
      });
    }
  }, [mealForm.calories, mealForm.protein, mealForm.carbs, mealForm.fat]);


  React.useEffect(() => {
    if (!open) {
      setRecipeSearchTerm('');
      setRecipeResults([]);
      setSelectedRecipe(null);
      setRecipeSearchError('');
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const trimmed = recipeSearchTerm.trim();
    if (trimmed.length < 2) {
      setRecipeResults([]);
      setRecipeSearchError('');
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setIsSearchingRecipes(true);
      setRecipeSearchError('');
      try {
        const params = new URLSearchParams({ q: trimmed, pageSize: '8', source: 'all' });
        const response = await fetch(`/api/recipes/search?${params.toString()}`, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Recipe search failed');
        const data: RecipeSearchResponse = await response.json();
        setRecipeResults((data.items || data.results || []).filter((recipe) => recipe?.id && recipe?.title));
      } catch (error: any) {
        if (error?.name !== 'AbortError') {
          setRecipeSearchError('Unable to search recipes right now. You can still enter the meal manually.');
          setRecipeResults([]);
        }
      } finally {
        if (!controller.signal.aborted) setIsSearchingRecipes(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [open, recipeSearchTerm]);

  const useSelectedRecipe = () => {
    if (!selectedRecipe) return;
    const nutrition = getRecipeNutrition(selectedRecipe);
    const ingredients = getRecipeIngredients(selectedRecipe);
    const mappedItems = ingredients.map(ingredientToMealItem).filter((item) => item.name.trim());

    onMealFormChange((prev) => ({
      ...prev,
      name: selectedRecipe.title,
      calories: nutrition.calories ? String(nutrition.calories) : '',
      protein: nutrition.protein ? String(nutrition.protein) : '',
      carbs: nutrition.carbs ? String(nutrition.carbs) : '',
      fat: nutrition.fat ? String(nutrition.fat) : '',
      fiber: nutrition.fiber ? String(nutrition.fiber) : '',
      servingSize: selectedRecipe.servings ? `${selectedRecipe.servings} serving${selectedRecipe.servings === 1 ? '' : 's'}` : prev.servingSize,
      servingQty: selectedRecipe.servings || prev.servingQty || 1,
      mealItems: mappedItems.length ? mappedItems : [createMealItemRow({ name: selectedRecipe.title, quantity: selectedRecipe.servings ? `${selectedRecipe.servings} serving${selectedRecipe.servings === 1 ? '' : 's'}` : '1 serving' })],
      sourceRecipeId: selectedRecipe.id,
      sourceRecipeTitle: selectedRecipe.title,
      sourceRecipeImageUrl: getRecipeImageUrl(selectedRecipe) || undefined,
      sourceRecipeServings: selectedRecipe.servings || undefined,
      sourceRecipeUrl: getRecipeUrl(selectedRecipe),
    }));
  };

  const clearLinkedRecipe = () => {
    setSelectedRecipe(null);
    onMealFormChange((prev) => ({
      ...prev,
      sourceRecipeId: undefined,
      sourceRecipeTitle: undefined,
      sourceRecipeImageUrl: undefined,
      sourceRecipeServings: undefined,
      sourceRecipeUrl: undefined,
    }));
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-xl font-bold">
            Add Meal {selectedMealSlot && `— ${selectedMealSlot.day} · ${selectedMealSlot.type}`}
          </h3>
          <Button variant="ghost" size="sm" onClick={onClose}>✕</Button>
        </div>
        <p className="text-xs text-gray-500 mb-5">
          Save one calendar meal with multiple foods/components. Totals update live from the item rows below.
        </p>

        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium mb-2">Meal Title *</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  className="flex-1 border rounded px-3 py-2 text-sm"
                  placeholder="e.g., Chicken Rice Bowl"
                  value={mealForm.name}
                  onChange={e => onMealFormChange(p => ({ ...p, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') onLookupNutrition(); }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0 border-orange-300 text-orange-600 hover:bg-orange-50 hover:border-orange-400"
                  onClick={onLookupNutrition}
                  disabled={isLookingUpNutrition || !mealForm.name.trim()}
                >
                  {isLookingUpNutrition ? (
                    <span className="flex items-center gap-1"><Sparkles className="w-3.5 h-3.5 animate-pulse" />Looking up…</span>
                  ) : (
                    <span className="flex items-center gap-1"><Sparkles className="w-3.5 h-3.5" />✨ AI Lookup</span>
                  )}
                </Button>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Meal Type / Time</label>
              <select
                className="w-full border rounded px-3 py-2 text-sm bg-white capitalize"
                value={selectedMealSlot?.type || 'breakfast'}
                onChange={(e) => onSelectedMealTypeChange?.(e.target.value)}
                disabled={!selectedMealSlot || !onSelectedMealTypeChange}
              >
                {MEAL_TYPES.map((mealType) => (
                  <option key={mealType} value={mealType}>{mealType}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="border rounded-lg p-3">
            <button className="text-sm font-medium flex items-center justify-between w-full" onClick={onToggleRecentMeals}>
              <span>Recent & Favorites</span>
              <span>{showRecentMeals ? '−' : '+'}</span>
            </button>
            {showRecentMeals && (
              <div className="mt-3 overflow-x-auto">
                <div className="flex gap-2 min-w-max">
                  {mealHistory.map((meal) => (
                    <div key={meal.id} className="flex items-center gap-1">
                      <button
                        className="px-3 py-1.5 rounded-full bg-gray-100 hover:bg-orange-100 text-xs"
                        onClick={() => fillFromHistory(meal)}
                      >
                        {meal.isFavorite ? '⭐ ' : ''}{meal.name}
                      </button>
                      <button
                        className="text-yellow-500 text-xs"
                        onClick={() => onToggleFavorite(meal)}
                      >
                        {meal.isFavorite ? '★' : '☆'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>


          <div className="border rounded-lg p-4 bg-gradient-to-r from-amber-50 to-orange-50 border-orange-100">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <h4 className="text-sm font-semibold text-gray-900 flex items-center gap-2"><ChefHat className="w-4 h-4 text-orange-500" /> From recipe <span className="text-xs font-normal text-gray-500">optional</span></h4>
                <p className="text-xs text-gray-500">Search an existing recipe, preview it, then import its ingredients as editable meal items.</p>
              </div>
              {linkedRecipeId && (
                <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={clearLinkedRecipe}>
                  <X className="w-3.5 h-3.5 mr-1" /> Clear link
                </Button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="text"
                className="w-full border rounded px-9 py-2 text-sm bg-white"
                placeholder="Search recipes by title or ingredient…"
                value={recipeSearchTerm}
                onChange={(event) => setRecipeSearchTerm(event.target.value)}
              />
            </div>
            {recipeSearchError && <p className="text-xs text-red-500 mt-2">{recipeSearchError}</p>}

            {recipeSearchTerm.trim().length >= 2 && (
              <div className="mt-2 rounded-lg border bg-white divide-y max-h-48 overflow-y-auto">
                {isSearchingRecipes && <div className="px-3 py-2 text-xs text-gray-500">Searching recipes…</div>}
                {!isSearchingRecipes && recipeResults.length === 0 && <div className="px-3 py-2 text-xs text-gray-500">No recipes found.</div>}
                {!isSearchingRecipes && recipeResults.map((recipe) => (
                  <button
                    key={recipe.id}
                    type="button"
                    className={`w-full text-left px-3 py-2 hover:bg-orange-50 flex items-center gap-3 ${selectedRecipe?.id === recipe.id ? 'bg-orange-50' : ''}`}
                    onClick={() => setSelectedRecipe(recipe)}
                  >
                    {getRecipeImageUrl(recipe) ? (
                      <PolicyImg field="recipe" src={getRecipeImageUrl(recipe)} fallbackSrc={MEDIA_PLACEHOLDER} alt="" className="w-10 h-10 rounded object-cover border" />
                    ) : (
                      <div className="w-10 h-10 rounded border bg-gray-50 flex items-center justify-center"><ImageIcon className="w-4 h-4 text-gray-300" /></div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-gray-900 truncate">{recipe.title}</div>
                      <div className="text-xs text-gray-500">
                        {recipe.servings ? `${recipe.servings} servings · ` : ''}{getRecipeIngredients(recipe).length} ingredients
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {selectedRecipe && (
              <div className="mt-3 rounded-lg border bg-white p-3 flex gap-3">
                {selectedRecipeImageUrl ? (
                  <PolicyImg field="recipe" src={selectedRecipeImageUrl} fallbackSrc={MEDIA_PLACEHOLDER} alt="" className="w-20 h-20 rounded-lg object-cover border shrink-0" />
                ) : (
                  <div className="w-20 h-20 rounded-lg border bg-gray-50 flex items-center justify-center shrink-0"><ImageIcon className="w-6 h-6 text-gray-300" /></div>
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <div className="font-semibold text-gray-900 truncate">{selectedRecipe.title}</div>
                    <div className="text-xs text-gray-500">
                      {selectedRecipe.servings ? `${selectedRecipe.servings} serving${selectedRecipe.servings === 1 ? '' : 's'} · ` : ''}{selectedRecipeIngredients.length} ingredient{selectedRecipeIngredients.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <Badge variant="secondary">{selectedRecipeNutrition.calories ?? 0} cal</Badge>
                    <Badge variant="secondary">P {selectedRecipeNutrition.protein ?? 0}g</Badge>
                    <Badge variant="secondary">C {selectedRecipeNutrition.carbs ?? 0}g</Badge>
                    <Badge variant="secondary">F {selectedRecipeNutrition.fat ?? 0}g</Badge>
                  </div>
                  <Button type="button" size="sm" className="bg-orange-500 hover:bg-orange-600 text-white" onClick={useSelectedRecipe}>
                    Use this recipe
                  </Button>
                </div>
              </div>
            )}

            {linkedRecipeId && (
              <div className="mt-3 text-xs text-orange-700 flex items-center gap-1">
                <ChefHat className="w-3.5 h-3.5" /> Linked to {mealForm.sourceRecipeTitle || 'selected recipe'}; item rows remain editable.
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-2">Default Serving Size</label>
              <input
                type="text"
                className="w-full border rounded px-3 py-2 text-sm"
                placeholder="e.g., 1 bowl, 1 plate"
                value={mealForm.servingSize}
                onChange={e => onMealFormChange(p => ({ ...p, servingSize: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">
                Serving multiplier
                {baseNutrition && (
                  <span className="ml-1 font-normal text-orange-600 text-xs">
                    (× {mealForm.servingQty})
                  </span>
                )}
              </label>
              <select
                className="w-full border rounded px-3 py-2 text-sm bg-white"
                value={mealForm.servingQty}
                onChange={e => onServingQtyChange(Number(e.target.value))}
              >
                {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(q => (
                  <option key={q} value={q}>
                    {q === 0.25 ? '¼ serving' : q === 0.5 ? '½ serving' : q === 0.75 ? '¾ serving' : q === 1 ? '1 serving' : q === 1.25 ? '1¼ servings' : q === 1.5 ? '1½ servings' : `${q} servings`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* ── Meal Items ───────────────────────────────────────────── */}
          <div className="border rounded-xl overflow-hidden">
            {/* Header */}
            <div className="bg-gray-50 px-4 py-3 border-b">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-sm font-semibold text-gray-900">Meal Components</h4>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Nutrition auto-fills when you type a food name. Adjust any value manually.
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={addMealItem}>
                  <Plus className="w-4 h-4 mr-1" /> Add item
                </Button>
              </div>

              {/* Bulk add bar */}
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Sparkles className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-orange-400 pointer-events-none" />
                  <input
                    className="w-full border border-orange-200 rounded-lg pl-8 pr-3 py-2 text-sm bg-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-orange-300"
                    placeholder="Quick add multiple items: pork chop, rice, broccoli, apple juice"
                    value={bulkInput}
                    onChange={e => setBulkInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleBulkAdd(); } }}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={!bulkInput.trim() || bulkAdding}
                  onClick={handleBulkAdd}
                  className="bg-orange-500 hover:bg-orange-600 text-white shrink-0"
                >
                  Add All
                </Button>
              </div>
            </div>

            {/* Item rows */}
            <div className="divide-y">
              {itemRows.map((item, index) => {
                const hasNutrition = !!(item.calories || item.protein || item.carbs || item.fat);
                const isAcOpen = acOpenId === item.id && acMatches.length > 0;
                return (
                  <div key={item.id} className="p-4">
                    {/* Row header */}
                    <div className="flex items-center gap-2 mb-3">
                      <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                        Item {index + 1}
                      </span>
                      {hasNutrition && (
                        <span className="flex items-center gap-1 text-xs text-green-600">
                          <CheckCircle2 className="w-3 h-3" /> Nutrition filled
                        </span>
                      )}
                      <button
                        type="button"
                        className="ml-auto text-xs text-red-400 hover:text-red-600 flex items-center gap-1 disabled:opacity-30"
                        onClick={() => removeMealItem(item.id)}
                        disabled={itemRows.length <= 1}
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </div>

                    {/* Name + quantity row */}
                    <div className="flex gap-2 mb-2">
                      {/* Name with autocomplete */}
                      <div className="relative flex-1">
                        <input
                          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300"
                          placeholder="Food name (e.g. chicken breast)"
                          value={item.name || ''}
                          onChange={e => {
                            updateMealItem(item.id, { name: e.target.value });
                            setAcOpenId(item.id);
                            setAcQuery(e.target.value);
                          }}
                          onFocus={() => { setAcOpenId(item.id); setAcQuery(item.name || ''); }}
                          onBlur={() => {
                            if (acTimeout.current) clearTimeout(acTimeout.current);
                            acTimeout.current = setTimeout(() => {
                              setAcOpenId(null);
                              // auto-fill if nutrition still empty
                              const name = item.name?.trim();
                              if (name && !item.calories && !item.protein) {
                                applyItemLookup(item.id, name);
                              }
                            }, 150);
                          }}
                        />
                        {isAcOpen && (
                          <ul className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                            {acMatches.map((f) => (
                              <li key={f.key}>
                                <button
                                  type="button"
                                  className="w-full text-left px-3 py-2 text-sm hover:bg-orange-50 flex items-center justify-between gap-2"
                                  onMouseDown={e => { e.preventDefault(); applyItemLookup(item.id, f.label); }}
                                >
                                  <span className="capitalize font-medium">{f.label}</span>
                                  <span className="text-xs text-gray-400 shrink-0">{f.calories} cal · {f.servingSize}</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <input
                        className="w-28 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300"
                        placeholder="Qty / size"
                        value={item.quantity || ''}
                        onChange={e => updateMealItem(item.id, { quantity: e.target.value })}
                      />
                    </div>

                    {/* Nutrition row */}
                    <div className="grid grid-cols-4 gap-2 mb-2">
                      {[
                        { label: 'Calories', key: 'calories', placeholder: '0' },
                        { label: 'Protein g', key: 'protein', placeholder: '0' },
                        { label: 'Carbs g', key: 'carbs', placeholder: '0' },
                        { label: 'Fat g', key: 'fat', placeholder: '0' },
                      ].map(({ label, key, placeholder }) => (
                        <div key={key}>
                          <label className="block text-[10px] font-medium text-gray-500 mb-1">{label}</label>
                          <input
                            type="number"
                            className="w-full border rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-orange-300"
                            placeholder={placeholder}
                            value={(item as any)[key] || ''}
                            onChange={e => updateMealItem(item.id, { [key]: e.target.value } as any)}
                          />
                        </div>
                      ))}
                    </div>

                    {/* Notes */}
                    <input
                      className="w-full border rounded-lg px-3 py-1.5 text-sm text-gray-500 placeholder-gray-300 focus:outline-none focus:ring-2 focus:ring-orange-300"
                      placeholder="Notes — e.g. grilled, no oil, sauce on side (optional)"
                      value={item.notes || ''}
                      onChange={e => updateMealItem(item.id, { notes: e.target.value })}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-sm font-semibold text-orange-900">Meal Total</h4>
              <span className="text-xs text-orange-700">{itemRows.length} item{itemRows.length === 1 ? '' : 's'}</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
              <div className="bg-white rounded-lg p-3 border"><div className="text-lg font-bold text-gray-900">{totals.calories}</div><div className="text-xs text-gray-500">Calories</div></div>
              <div className="bg-white rounded-lg p-3 border"><div className="text-lg font-bold text-blue-600">{totals.protein}g</div><div className="text-xs text-gray-500">Protein</div></div>
              <div className="bg-white rounded-lg p-3 border"><div className="text-lg font-bold text-orange-600">{totals.carbs}g</div><div className="text-xs text-gray-500">Carbs</div></div>
              <div className="bg-white rounded-lg p-3 border"><div className="text-lg font-bold text-purple-600">{totals.fat}g</div><div className="text-xs text-gray-500">Fat</div></div>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <Button
              className="flex-1 bg-orange-500 hover:bg-orange-600 text-white"
              onClick={onAddToPlanner}
            >
              Add Meal to Planner
            </Button>
            <Button
              variant="outline"
              onClick={onClose}
            >
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AddMealModal;
