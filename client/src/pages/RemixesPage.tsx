import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Heart, Search, Filter, TrendingUp, Clock, User, Sparkles,
  ChefHat, Apple, Utensils, Star
} from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { formatDistanceToNow } from "date-fns";
import { recipesListHref } from "@/pages/recipes/lib/recipeSearchApi";

/**
 * One row of GET /api/remixes, as the route answers it (server/routes/remixes.ts): the remix relationship, the recipe it came from,
 * the recipe it produced (whose title is the remix's name), and its maker's public profile. The page once read a flat array of
 * `{ name, parentRecipeName, ... }` that the route never sent, so it showed nothing at all (remixes.contract.postgres.test.tsx).
 */
type RemixRow = {
  remix: {
    id: string;
    remixType: string | null;
    changes: { notes?: string } | null;
    likesCount: number | null;
    savesCount: number | null;
    createdAt: string | null;
  };
  originalRecipe: { id: string; title: string };
  remixedRecipe: { id: string; title: string };
  user: { id: string; username: string; displayName: string | null };
};
type RemixList = { remixes: RemixRow[]; count: number };

/** The longest search the route accepts (server/routes/remixes.ts answers 400 past it); the box stops there. */
export const REMIX_SEARCH_MAX = 100;

/** The list request for a type button and the search box; the route reads `type` and `search` (one of the four kinds, and literal text). */
export function remixListPath(filter: string, search: string): string {
  const params = new URLSearchParams();
  if (search) params.append("search", search);
  if (filter !== "all") params.append("type", filter);
  return `/api/remixes?${params.toString()}`;
}

export default function RemixesPage() {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<string>("all");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["/api/remixes", filter, search],
    queryFn: async () => {
      const response = await fetch(remixListPath(filter, search), {
        credentials: "include",
      });

      if (!response.ok) throw new Error("Failed to fetch remixes");
      return response.json() as Promise<RemixList>;
    },
  });

  const remixes = data?.remixes ?? [];

  const getRemixTypeIcon = (type: string) => {
    switch (type) {
      case "variation":
        return Sparkles;
      case "dietary_conversion":
        return Apple;
      case "portion_adjustment":
        return Utensils;
      case "ingredient_swap":
        return ChefHat;
      default:
        return Star;
    }
  };

  const getRemixTypeLabel = (type: string) => {
    switch (type) {
      case "variation":
        return "Creative Variation";
      case "dietary_conversion":
        return "Dietary Conversion";
      case "portion_adjustment":
        return "Portion Adjusted";
      case "ingredient_swap":
        return "Ingredient Swap";
      default:
        return "Remix";
    }
  };

  const getRemixTypeColor = (type: string) => {
    switch (type) {
      case "variation":
        return "bg-purple-500";
      case "dietary_conversion":
        return "bg-green-500";
      case "portion_adjustment":
        return "bg-blue-500";
      case "ingredient_swap":
        return "bg-orange-500";
      default:
        return "bg-gray-500";
    }
  };

  const handleLikeRemix = async (remixId: string) => {
    if (!user) return;

    try {
      const response = await fetch(`/api/remixes/${remixId}/like`, {
        method: "POST",
        credentials: "include",
      });
      // The count shown is the list's; read it again so the like the member just made is in it.
      if (response.ok) await queryClient.invalidateQueries({ queryKey: ["/api/remixes"] });
    } catch (error) {
      console.error("Failed to like remix:", error);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-orange-50 via-pink-50 to-purple-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center">
            <ChefHat className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
            <h2 className="text-2xl font-bold mb-2">Please Log In</h2>
            <p className="text-muted-foreground mb-4">
              Log in to explore creative recipe remixes from the community!
            </p>
            <Button asChild>
              <a href="/login">Log In</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-pink-50 to-purple-50 p-4 md:p-8">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="bg-gradient-to-r from-orange-500 via-pink-500 to-purple-600 text-white rounded-xl p-8 mb-6 shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h1 className="text-4xl font-bold mb-2 flex items-center gap-3">
                <Sparkles className="h-10 w-10" />
                Recipe Remixes
              </h1>
              <p className="text-white/90 text-lg">
                Discover creative twists on your favorite recipes!
              </p>
            </div>
            <div className="text-center bg-white/20 backdrop-blur rounded-lg p-4">
              <ChefHat className="h-8 w-8 mx-auto mb-1" />
              <div className="text-3xl font-bold">{remixes.length}</div>
              <div className="text-sm text-white/80">Remixes Shown</div>
            </div>
          </div>
        </div>

        {/* Search and Filters */}
        <Card className="mb-6">
          <CardContent className="p-6">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex-1 relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-muted-foreground" />
                <Input
                  placeholder="Search remixes..."
                  aria-label="Search remixes"
                  value={search}
                  maxLength={REMIX_SEARCH_MAX}
                  onChange={(e) => setSearch(e.target.value.slice(0, REMIX_SEARCH_MAX))}
                  className="pl-10"
                />
              </div>

              <div className="flex gap-2 overflow-x-auto pb-2">
                <Button
                  variant={filter === "all" ? "default" : "outline"}
                  onClick={() => setFilter("all")}
                  size="sm"
                >
                  All
                </Button>
                <Button
                  variant={filter === "variation" ? "default" : "outline"}
                  onClick={() => setFilter("variation")}
                  size="sm"
                  className="whitespace-nowrap"
                >
                  <Sparkles className="h-4 w-4 mr-1" />
                  Variations
                </Button>
                <Button
                  variant={filter === "dietary_conversion" ? "default" : "outline"}
                  onClick={() => setFilter("dietary_conversion")}
                  size="sm"
                  className="whitespace-nowrap"
                >
                  <Apple className="h-4 w-4 mr-1" />
                  Dietary
                </Button>
                <Button
                  variant={filter === "portion_adjustment" ? "default" : "outline"}
                  onClick={() => setFilter("portion_adjustment")}
                  size="sm"
                  className="whitespace-nowrap"
                >
                  <Utensils className="h-4 w-4 mr-1" />
                  Portions
                </Button>
                <Button
                  variant={filter === "ingredient_swap" ? "default" : "outline"}
                  onClick={() => setFilter("ingredient_swap")}
                  size="sm"
                  className="whitespace-nowrap"
                >
                  <ChefHat className="h-4 w-4 mr-1" />
                  Swaps
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Loading State */}
        {isLoading && (
          <div className="text-center py-12">
            <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-purple-500 mx-auto mb-4"></div>
            <p className="text-lg text-muted-foreground">Loading remixes...</p>
          </div>
        )}

        {/* A failed request is not an empty list (Greptile, #1916): say it failed, and do not say nothing matched. */}
        {!isLoading && isError && (
          <Card className="p-12 text-center" role="alert">
            <h3 className="text-2xl font-bold mb-2">Couldn't load remixes</h3>
            <p className="text-muted-foreground">Please try again in a moment.</p>
          </Card>
        )}

        {/* Empty State */}
        {!isLoading && !isError && remixes.length === 0 && (
          <Card className="p-12 text-center">
            <Sparkles className="h-20 w-20 mx-auto mb-4 text-muted-foreground opacity-50" />
            <h3 className="text-2xl font-bold mb-2">No Remixes Found</h3>
            <p className="text-muted-foreground mb-4">
              {search.trim() || filter !== "all" ? "No remix matches that search." : "No one has shared a remix yet."}
            </p>
            <Button asChild>
              <a href="/recipes">Browse Recipes</a>
            </Button>
          </Card>
        )}

        {/* Remixes Grid */}
        {!isLoading && !isError && remixes.length > 0 && (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {remixes.map(({ remix, originalRecipe, remixedRecipe, user: maker }) => {
              const remixType = remix.remixType ?? "variation";
              const Icon = getRemixTypeIcon(remixType);
              return (
                <Card key={remix.id} className="hover:shadow-xl transition-shadow overflow-hidden">
                  <div className={`h-2 ${getRemixTypeColor(remixType)}`} />

                  <CardHeader>
                    <div className="flex items-start justify-between mb-2">
                      <Badge className={getRemixTypeColor(remixType)}>
                        <Icon className="h-3 w-3 mr-1" />
                        {getRemixTypeLabel(remixType)}
                      </Badge>
                      <div className="flex items-center gap-1 text-sm text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {remix.createdAt ? formatDistanceToNow(new Date(remix.createdAt), { addSuffix: true }) : null}
                      </div>
                    </div>

                    <CardTitle className="text-xl">{remixedRecipe.title}</CardTitle>

                    <div className="text-sm text-muted-foreground mt-1">
                      Remix of: <span className="font-medium">{originalRecipe.title}</span>
                    </div>
                  </CardHeader>

                  <CardContent>
                    {remix.changes?.notes ? (
                      <p className="text-muted-foreground mb-4 line-clamp-3">
                        {remix.changes.notes}
                      </p>
                    ) : null}

                    {/* Creator Info */}
                    <div className="flex items-center gap-2 mb-4 p-3 bg-muted/50 rounded-lg">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-400 to-pink-500 flex items-center justify-center text-white font-bold">
                        {maker.displayName?.[0] || "U"}
                      </div>
                      <div className="flex-1">
                        <div className="font-medium text-sm">{maker.displayName}</div>
                        <div className="text-xs text-muted-foreground">@{maker.username}</div>
                      </div>
                    </div>

                    {/* Stats */}
                    <div className="flex items-center justify-between">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleLikeRemix(remix.id)}
                        className="flex-1"
                      >
                        <Heart className="h-4 w-4 mr-1" />
                        {remix.likesCount ?? 0} Likes
                      </Button>
                      {/* A count, not a button: it had no action, so a click did nothing. */}
                      <span className="flex-1 inline-flex items-center justify-center text-sm text-muted-foreground">
                        <Star className="h-4 w-4 mr-1" />
                        {remix.savesCount ?? 0} Saves
                      </span>
                    </div>

                    {/* No page opens one recipe from its address (`/recipes/<id>` fell to the catch-all and showed the unfiltered
                        list), so this searches ChefSire's recipes for the remix's own title, as the header's suggestions do (#1904). */}
                    <Button className="w-full mt-4" asChild>
                      <a href={recipesListHref(remixedRecipe.title, "chefsire")}>
                        View Recipe
                      </a>
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
