import React from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { RecipeIngredientLookup } from "../recipes/components/RecipeIngredientLookup";
import SubstitutionsPage from "./SubstitutionsPage";

const mode = new URLSearchParams(window.location.search).get("recipe-fixture");
const source = mode === "external" ? "external" : "chefsire";
const ingredients = mode === "malformed" ? [null, {}, "   "] : ["1½ cups buttermilk, cold", "2 eggs, separated", "¼ cup flour & <not markup>"];

createRoot(document.getElementById("fixture")!).render(mode
  ? React.createElement("div", null,
      React.createElement("h1", null, "Fixture recipe"),
      React.createElement(RecipeIngredientLookup, { source, ingredients }),
      React.createElement("p", null, "Stir and bake."),
    )
  : React.createElement(SubstitutionsPage));
