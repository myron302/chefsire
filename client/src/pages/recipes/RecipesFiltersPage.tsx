import * as React from "react";
import { useLocation, Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ChevronLeft, Filter, X } from "lucide-react";

import { useRecipesFilters } from "./useRecipesFilters";
import {
  CUISINES,
  MEAL_TYPES,
  DIETARY,
  ETHNICITY_REGIONS,
} from "./filters.catalog";
import { recipesListHref } from "./lib/recipeSearchApi";

/** Small selectable chip */
function Chip({
  label,
  selected,
  onToggle,
  className = "",
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={[
        "text-sm px-3 py-1.5 rounded-full border",
        selected
          ? "bg-primary text-primary-foreground border-primary"
          : "bg-muted text-foreground border-border hover:bg-muted/80",
        className,
      ].join(" ")}
      aria-pressed={selected}
    >
      {label}
    </button>
  );
}

/** Section shell */
function Section({
  title,
  children,
  right,
}: {
  title: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
          {title}
        </h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export default function RecipesFiltersPage() {
  const [, setLocation] = useLocation();
  const { state, setState, reset, setQ } = useRecipesFilters();

  // helpers for toggling list selections
  const toggleIn = (key: keyof typeof state, val: string) =>
    setState((s) => {
      const arr = new Set<string>(s[key] as string[]);
      if (arr.has(val)) arr.delete(val);
      else arr.add(val);
      return { ...s, [key]: Array.from(arr) };
    });

  const isSelected = (key: keyof typeof state, val: string) =>
    (state[key] as string[]).includes(val);

  // The list page reads the search from its address, so Apply carries it there. Only the filters the
  // server applies (search, cuisines and ethnicities, dietary, meal types) are offered on this page.
  const applyAndBack = () => {
    setLocation(recipesListHref(state.q));
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-5">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={applyAndBack} className="px-2" aria-label="Back to recipes">
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
            <Filter className="w-5 h-5 text-muted-foreground" />
            Recipe Filters
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={reset}>
            <X className="w-4 h-4 mr-1" />
            Reset
          </Button>
          <Button onClick={applyAndBack}>Apply</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-5">
        {/* Main filter clusters */}
        <div className="space-y-5">
          <Card className="p-4 space-y-5">
            {/* Search (client-side quick search that mirrors list page box) */}
            <Section title="Search">
              <Input
                placeholder="Search recipe titles or keywords…"
                value={state.q}
                onChange={(e) => setQ(e.target.value)}
              />
            </Section>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Cuisines */}
              <Section
                title="Cuisines"
                right={
                  state.cuisines.length > 0 ? (
                    <button
                      className="text-xs underline text-muted-foreground"
                      onClick={() => setState((s) => ({ ...s, cuisines: [] }))}
                    >
                      Clear
                    </button>
                  ) : null
                }
              >
                <div className="flex flex-wrap gap-2">
                  {CUISINES.map((c) => (
                    <Chip
                      key={c}
                      label={c}
                      selected={isSelected("cuisines", c)}
                      onToggle={() => toggleIn("cuisines", c)}
                    />
                  ))}
                </div>
              </Section>

              {/* Meal Types */}
              <Section
                title="Meal Types"
                right={
                  state.mealTypes.length > 0 ? (
                    <button
                      className="text-xs underline text-muted-foreground"
                      onClick={() => setState((s) => ({ ...s, mealTypes: [] }))}
                    >
                      Clear
                    </button>
                  ) : null
                }
              >
                <div className="flex flex-wrap gap-2">
                  {MEAL_TYPES.map((m) => (
                    <Chip
                      key={m}
                      label={m}
                      selected={isSelected("mealTypes", m)}
                      onToggle={() => toggleIn("mealTypes", m)}
                    />
                  ))}
                </div>
              </Section>
            </div>

            {/* Ethnicities grouped by region */}
            <Section
              title="Ethnicities (by Region)"
              right={
                state.ethnicities.length > 0 ? (
                  <button
                    className="text-xs underline text-muted-foreground"
                    onClick={() => setState((s) => ({ ...s, ethnicities: [] }))}
                  >
                    Clear
                  </button>
                ) : null
              }
            >
              <div className="space-y-4">
                {Object.entries(ETHNICITY_REGIONS).map(([region, list]) => (
                  <div key={region} className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground uppercase">
                      {region}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {list.map((eth) => (
                        <Chip
                          key={`${region}:${eth}`}
                          label={eth}
                          selected={isSelected("ethnicities", eth)}
                          onToggle={() => toggleIn("ethnicities", eth)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Section>

            {/* Dietary */}
            <Section
              title="Dietary"
              right={
                state.dietary.length > 0 ? (
                  <button
                    className="text-xs underline text-muted-foreground"
                    onClick={() => setState((s) => ({ ...s, dietary: [] }))}
                  >
                    Clear
                  </button>
                ) : null
              }
            >
              <div className="flex flex-wrap gap-2">
                {DIETARY.map((d) => (
                  <Chip
                    key={d}
                    label={d}
                    selected={isSelected("dietary", d)}
                    onToggle={() => toggleIn("dietary", d)}
                  />
                ))}
              </div>
            </Section>
          </Card>

        </div>

        {/* Sticky summary (desktop) */}
        <div className="lg:sticky lg:top-20 space-y-4">
          <Card className="p-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
              Current Filters
            </h3>
            <div className="space-y-2 text-sm">
              <Row label="Search" value={state.q || "—"} />
              <Row label="Cuisines" value={state.cuisines.join(", ") || "—"} />
              <Row label="Ethnicities" value={state.ethnicities.join(", ") || "—"} />
              <Row label="Dietary" value={state.dietary.join(", ") || "—"} />
              <Row label="Meal Types" value={state.mealTypes.join(", ") || "—"} />
            </div>

            <div className="mt-4 flex items-center gap-2">
              <Button variant="outline" className="w-full" onClick={reset}>
                Reset
              </Button>
              <Button className="w-full" onClick={applyAndBack}>
                Apply
              </Button>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              Tips
            </h3>
            <ul className="text-sm text-muted-foreground list-disc pl-5 space-y-1">
              <li>Pick a cuisine + meal type to tighten results.</li>
              <li>
                Dietary and cuisine labels come from each recipe&apos;s own details. They are not a safety check,
                so always read the ingredient list.
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}
