import { useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SpoonRating } from "@/components/SpoonRating";
import { RecipeReviews } from "@/components/RecipeReviews";
import { Clock, ExternalLink, Users } from "lucide-react";
import { RecipeIngredientLookup } from "./RecipeIngredientLookup";
import type { RecipeItem } from "../lib/recipeList.types";
import { extractInstructions, getImage, getSourceLabel, getSourceUrl } from "../lib/recipeDisplay";
import { PolicyImg } from "@/components/ui/policy-img";
import { MEDIA_PLACEHOLDER } from "@/lib/image-fallback";

export function RecipeModal({ r, isOpen, onClose, returnFocus }: {
  r: RecipeItem | null;
  isOpen: boolean;
  onClose: () => void;
  returnFocus: HTMLButtonElement | null;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  if (!isOpen || !r) return null;
  const fullInstructions = extractInstructions(r);
  const img = getImage(r);
  const sourceHref = getSourceUrl(r);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        aria-describedby={undefined}
        className="block w-[calc(100%_-_2rem)] max-w-4xl max-h-[90vh] overflow-y-auto rounded-lg"
        onOpenAutoFocus={(event) => {
          if (!title.current) return;
          event.preventDefault();
          title.current.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocus?.isConnected) return;
          event.preventDefault();
          returnFocus.focus({ preventScroll: true });
        }}
      >
        <DialogTitle ref={title} tabIndex={-1} className="mb-4 pr-8 text-2xl font-bold">{r.title}</DialogTitle>
        {img && <PolicyImg field="recipe" src={img} fallbackSrc={MEDIA_PLACEHOLDER} alt={r.title} className="w-full h-64 object-cover rounded-lg mb-4" />}
        <div className="flex items-center gap-4 mb-4">
          <SpoonRating value={r.averageRating ?? r.ratingSpoons ?? null} />
          {r.cookTime && (
            <span className="inline-flex items-center gap-1 text-sm text-gray-600">
              <Clock className="w-4 h-4" />
              {r.cookTime} min
            </span>
          )}
          {r.servings && (
            <span className="inline-flex items-center gap-1 text-sm text-gray-600">
              <Users className="w-4 h-4" />
              {r.servings} servings
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2 mb-4">
          {r.cuisine && <Badge variant="secondary">{r.cuisine}</Badge>}
          {r.mealType && <Badge variant="outline">{r.mealType}</Badge>}
          <Badge variant="secondary">{getSourceLabel(r)}</Badge>
          {(r.dietTags || []).map((t) => (
            <Badge key={t} variant="outline" className="capitalize">
              {t}
            </Badge>
          ))}
        </div>
        <RecipeIngredientLookup source={r.source} ingredients={r.ingredients} />
        {fullInstructions && (
          <div className="mb-4">
            <h3 className="font-semibold mb-2">Instructions:</h3>
            <p className="text-gray-700 whitespace-pre-wrap leading-relaxed">{fullInstructions}</p>
          </div>
        )}
        {sourceHref && (
          <a href={sourceHref} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-blue-600 hover:underline">
            View Original Source <ExternalLink className="w-4 h-4" />
          </a>
        )}

        <div className="mt-8 border-t pt-6">
          <RecipeReviews
            recipeId={r.id}
            averageRating={r.averageRating ? Number(r.averageRating) : undefined}
            reviewCount={undefined}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
