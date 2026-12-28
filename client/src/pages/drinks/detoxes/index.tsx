// client/src/pages/drinks/detoxes/index.tsx
import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Link } from 'wouter';
import {
  Droplets, Leaf, Sparkles, Clock, Users, Trophy,
  Star, Flame, Target, TrendingUp, Activity, Zap,
  ArrowLeft, Apple, Sun, Moon, Wind, Coffee,
  GlassWater, Dumbbell, IceCream, ArrowRight, Wine, Home
} from 'lucide-react';
import { useDrinks } from '@/contexts/DrinksContext';
import { otherDrinkHubs, detoxSubcategories } from '../data/detoxes';
import UniversalSearch from '@/components/UniversalSearch';
import { sortByName } from '@/lib/sort-by-name';
import { detoxDisplayName } from '@/data/drinks/detoxes/display-names';

const sortedDetoxSubcategories = sortByName(detoxSubcategories);

export default function DetoxesHub() {
  const { userProgress, addToRecentlyViewed } = useDrinks();
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);

  const popularDetoxes = [
    { name: 'Lemon Ginger Detox', type: 'Water', time: '5 min', rating: 4.9, route: '/drinks/recipe/lemon-ginger-detox' },
    { name: 'Green Cleanse Elixir', type: 'Juice', time: '10 min', rating: 4.8, route: '/drinks/recipe/green-cleanse-elixir' },
    { name: 'Cucumber Mint Refresher', type: 'Water', time: '2 min', rating: 4.9, route: '/drinks/recipe/cucumber-mint-refresher' },
    { name: 'Dandelion Root Cleanse', type: 'Tea', time: '8 min', rating: 4.7, route: '/drinks/recipe/dandelion-root-cleanse' }
  ];

  const cleanseBenefits = [
    { icon: Droplets, title: 'Hydration', description: 'Infused waters and juices for everyday sipping' },
    { icon: Leaf, title: 'Simple Ingredients', description: 'Made from fruits, herbs, and vegetables' },
    { icon: Zap, title: 'Energy Boost', description: 'Feel revitalized and refreshed' },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 via-white to-blue-50">

      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">

        {/* UNIFORM HERO SECTION */}
        <div className="bg-gradient-to-r from-green-600 via-teal-600 to-blue-600 text-white py-12 px-6 rounded-xl shadow-2xl">
          <div className="max-w-7xl mx-auto">
            <Link href="/drinks">
              <Button variant="ghost" className="text-white mb-4 hover:bg-white/20">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Drinks Hub
              </Button>
            </Link>
            
            <div className="flex items-center gap-4 mb-6">
              <div className="p-4 bg-white/20 rounded-2xl backdrop-blur">
                <Sparkles className="h-12 w-12" />
              </div>
              <div>
                <h1 className="text-4xl md:text-5xl font-bold mb-2">Detox Hub</h1>
                <p className="text-xl text-green-100">Cleanse, Refresh, Revitalize</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card className="bg-white/10 backdrop-blur border-white/20 hover:bg-white/20 transition-all">
                <CardContent className="p-4 text-center">
                  <Trophy className="h-8 w-8 mx-auto mb-2 text-yellow-400" />
                  <div className="text-2xl font-bold">26</div>
                  <div className="text-sm text-green-100">Total Recipes</div>
                </CardContent>
              </Card>

              <Card className="bg-white/10 backdrop-blur border-white/20 hover:bg-white/20 transition-all">
                <CardContent className="p-4 text-center">
                  <Droplets className="h-8 w-8 mx-auto mb-2 text-blue-300" />
                  <div className="text-2xl font-bold">40</div>
                  <div className="text-sm text-green-100">Avg Calories</div>
                </CardContent>
              </Card>

              <Card className="bg-white/10 backdrop-blur border-white/20 hover:bg-white/20 transition-all">
                <CardContent className="p-4 text-center">
                  <Star className="h-8 w-8 mx-auto mb-2 text-purple-300" />
                  <div className="text-2xl font-bold">{userProgress.totalDrinksMade}</div>
                  <div className="text-sm text-green-100">Detoxes Made</div>
                </CardContent>
              </Card>

            </div>
          </div>
        </div>

        {/* Cross-Hub Navigation */}
        <Card className="bg-gradient-to-r from-purple-50 to-blue-50 border-purple-200">
          <CardContent className="p-6">
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2">
              <GlassWater className="h-6 w-6 text-purple-600" />
              Explore Other Drink Categories
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {[...otherDrinkHubs].filter((hub) => hub.id !== 'detoxes').sort((a,b) => a.name.localeCompare(b.name)).map((hub) => {
                const Icon = hub.icon;
                return (
                  <Link key={hub.id} href={hub.route}>
                    <Button
                      variant="outline"
                      className="w-full h-auto p-4 flex flex-col items-start gap-2 hover:bg-white hover:shadow-lg transition-all overflow-hidden"
                    >
                      <div className="flex items-center gap-3 w-full min-w-0">
                        <div className={`p-2 ${hub.color} rounded-lg`}>
                          <Icon className="h-5 w-5 text-white" />
                        </div>
                        <div className="flex-1 text-left min-w-0">
                          <div className="font-bold text-base truncate">{hub.name}</div>
                          <div className="text-xs text-gray-600 line-clamp-2">{hub.description}</div>
                        </div>
                        <ArrowRight className="h-4 w-4 text-gray-400 flex-shrink-0" />
                      </div>
                      <div className="text-xs text-gray-500 ml-11">{hub.count}</div>
                    </Button>
                  </Link>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Universal Search */}
        <div className="max-w-2xl mx-auto">
          <UniversalSearch
            onSelectDrink={(drink) => {
              console.log('Selected drink from universal search:', drink);
              addToRecentlyViewed(drink);
            }}
            placeholder="Search all drinks or find detox inspiration..."
            className="w-full"
          />
        </div>

        {/* Subcategory Navigation */}
        <div className="mb-8">
          <h2 className="text-2xl font-bold mb-4 flex items-center gap-2">
            <Target className="h-6 w-6 text-green-600" />
            Browse Detox Types
          </h2>
          <div className="grid md:grid-cols-3 gap-6">
            {sortedDetoxSubcategories.map((category) => (
              <Link key={category.id} href={category.path}>
                <Card 
                  className={`cursor-pointer transition-all duration-300 hover:shadow-2xl hover:-translate-y-1 ${category.borderColor} overflow-hidden`}
                  onMouseEnter={() => setHoveredCard(category.id)}
                  onMouseLeave={() => setHoveredCard(null)}
                >
                  <div className={`relative h-48 overflow-hidden bg-gradient-to-br ${category.bgColor === 'bg-orange-50' ? 'from-orange-200 via-orange-300 to-amber-400' : category.bgColor === 'bg-green-50' ? 'from-green-200 via-emerald-300 to-teal-400' : 'from-blue-200 via-cyan-300 to-sky-400'}`}>
                    {/* Decorative pattern */}
                    <div className="absolute inset-0 opacity-20" style={{
                      backgroundImage: 'radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 80%, white 1px, transparent 1px)',
                      backgroundSize: '50px 50px'
                    }} />
                    {/* Large centered icon */}
                    <div className="absolute inset-0 flex items-center justify-center">
                      <category.icon className="w-24 h-24 text-white opacity-40" />
                    </div>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                    <div className="absolute top-3 left-3 flex gap-2">
                      {category.featured && (
                        <Badge className="bg-yellow-500 text-white text-xs">
                          <Star className="h-3 w-3 mr-1" />
                          Featured
                        </Badge>
                      )}
                    </div>
                    <div className="absolute bottom-3 right-3">
                      <div className={`p-3 rounded-full ${category.bgColor} border ${category.borderColor}`}>
                        <category.icon className={`h-6 w-6 ${category.textColor}`} />
                      </div>
                    </div>
                  </div>

                  <CardHeader>
                    <CardTitle className="text-xl flex items-center justify-between">
                      {category.name}
                      <Badge variant="outline">{category.count} recipes</Badge>
                    </CardTitle>
                    <p className="text-gray-600">{category.description}</p>
                  </CardHeader>

                  <CardContent>
                    {/* Calories only: "Duration" (e.g. "1-3 days") read as a course, and "Guided" pointed at the removed programs. */}
                    <div className="grid grid-cols-1 gap-3 mb-4">
                      <div className={`text-center p-3 rounded-lg ${category.bgColor}`}>
                        <div className={`text-lg font-bold ${category.textColor}`}>{category.avgCalories}</div>
                        <div className="text-xs text-gray-600">Calories</div>
                      </div>
                    </div>

                    <div className={`flex items-center gap-2 p-2 rounded ${category.bgColor}`}>
                      <Target className={`h-4 w-4 ${category.textColor}`} />
                      <span className="text-sm font-medium">{category.topBenefit}</span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </div>

        {/* Detox picks (editorial, not a popularity ranking) */}
        <Card className="mb-8">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-6 w-6 text-green-500" />
              Detox Picks
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
              {popularDetoxes.map((detox, index) => (
                <Link key={index} href={detox.route}>
                  <div className="p-4 bg-gradient-to-br from-green-50 to-blue-50 rounded-lg border border-green-200 cursor-pointer hover:shadow-md hover:-translate-y-0.5 transition-all">
                    <div className="flex items-center justify-between mb-2">
                      <Badge className="bg-green-500 text-white">#{index + 1}</Badge>
                    </div>
                    <h3 className="font-bold mb-2">{detoxDisplayName(detox.name)}</h3>
                    <div className="flex items-center justify-between text-sm text-gray-600">
                      <span className="flex items-center gap-1">
                        <Leaf className="h-3 w-3" />
                        {detox.type}
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {detox.time}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Benefits Grid */}
        <Card className="mb-8 bg-gradient-to-br from-green-50 to-teal-50 border-green-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-6 w-6 text-green-600" />
              About These Drinks
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {cleanseBenefits.map((benefit, index) => (
                <div key={index} className="flex items-start gap-3">
                  <div className="p-3 bg-white rounded-lg shadow-sm">
                    <benefit.icon className="h-6 w-6 text-green-600" />
                  </div>
                  <div>
                    <h4 className="font-semibold mb-1">{benefit.title}</h4>
                    <p className="text-sm text-gray-600">{benefit.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* No cleanse programs and no cleanse tips. A 1-, 3- or 7-day plan of juices, "6 servings per day", a schedule, "Slowly reintroduce solid foods" and points for starting one read as a course of treatment (GPT, #1959 review, 2026-12-26 18:38 UTC). Members' stored activeCleanseProgramIds, XP already earned, and the stats API are unchanged; this page no longer offers to start one. */}
        {/* User Progress */}
        <Card className="bg-gradient-to-r from-green-50 to-teal-50 border-green-200">
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold mb-2 flex items-center gap-2">
                  <Activity className="h-5 w-5 text-green-600" />
                  Your Detox Progress
                </h3>
                <div className="flex items-center gap-4">
                  <Badge variant="outline" className="text-green-600">
                    Level {userProgress.level}
                  </Badge>
                  <Badge variant="outline" className="text-teal-600">
                    {userProgress.totalPoints} XP
                  </Badge>
                  <Badge variant="outline" className="text-blue-600">
                    {userProgress.totalDrinksMade} Detoxes Made
                  </Badge>
                </div>
              </div>
              <div className="text-center">
                <Progress value={userProgress.dailyGoalProgress} className="w-32 mb-2" />
                <div className="text-xs text-gray-500">Daily Goal Progress</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
