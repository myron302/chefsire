import React from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { RecipeIngredientLookup } from "../recipes/components/RecipeIngredientLookup";
import SubstitutionsPage from "./SubstitutionsPage";
import { RecipeModal } from "../recipes/components/RecipeModal";
import { RecipesResults } from "../recipes/components/RecipesResults";
import type { RecipeItem } from "../recipes/lib/recipeList.types";
import { UserContext } from "@/contexts/UserContext";

function RecipeDialogFixture() {
  const [selected, setSelected] = React.useState<{ recipe: RecipeItem; returnFocus: HTMLButtonElement | null } | null>(null);
  const items: RecipeItem[] = [
    { id: "fixture-chefsire", source: "chefsire", title: "Fixture pancake", ingredients: ["1 cup flour", "2 eggs"], instructions: "Mix the fixture ingredients." },
    { id: "fixture-external", source: "external", title: "External cake", ingredients: ["1 cup cocoa"], instructions: "External fixture." },
  ];
  return (
    <UserContext.Provider value={{
      user: null, loading: false, sessionStatus: "anonymous", login: async () => ({ ok: false }),
      signup: async () => ({ ok: false }), logout: () => {}, updateUser: () => {},
      refreshUser: async () => {}, retrySession: () => {},
    }}>
      <RecipesResults loading={false} err={null} items={items} view="grid" onCardClick={(recipe, returnFocus) => setSelected({ recipe, returnFocus })} />
      <a href="#fixture">Background link</a>
      <RecipeModal r={selected?.recipe ?? null} returnFocus={selected?.returnFocus ?? null} isOpen={!!selected} onClose={() => setSelected(null)} />
    </UserContext.Provider>
  );
}

const mode = new URLSearchParams(window.location.search).get("recipe-fixture");
const source = mode === "external" ? "external" : "chefsire";
const ingredients = mode === "malformed" ? [null, {}, "   "] : ["1½ cups buttermilk, cold", "2 eggs, separated", "¼ cup flour & <not markup>"];

createRoot(document.getElementById("fixture")!).render(mode === "dialog"
  ? React.createElement(RecipeDialogFixture)
  : mode
  ? React.createElement("div", null,
      React.createElement("h1", null, "Fixture recipe"),
      React.createElement(RecipeIngredientLookup, { source, ingredients }),
      React.createElement("p", null, "Stir and bake."),
    )
  : React.createElement(SubstitutionsPage));
