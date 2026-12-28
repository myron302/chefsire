export function RecipeIngredientLookup({ source, ingredients }: { source: unknown; ingredients: unknown }) {
  if (source !== "chefsire" || !Array.isArray(ingredients)) return null;
  const ingredientLines = ingredients.flatMap((line) => typeof line === "string" && line.trim() ? [line.trim()] : []);
  if (!ingredientLines.length) return null;
  return (
    <section className="mb-4 [overflow-wrap:anywhere]" aria-label="Ingredients">
      <h3 className="font-semibold mb-2">Ingredients</h3>
      <ul className="list-disc space-y-1 pl-5">
        {ingredientLines.map((line, index) => <li key={index}>{line}</li>)}
      </ul>
      <a
        href="/substitutions"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-block rounded px-2 py-2 font-medium text-blue-700 underline"
      >
        Find ingredient substitutions (opens in a new tab)
      </a>
      <p className="text-sm text-gray-600">Search by ingredient name, without the recipe amount.</p>
    </section>
  );
}
