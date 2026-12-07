import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Calendar, Plus, Target, TrendingUp, Clock, ChefHat, Star, Lock, Crown,
  ShoppingCart, CheckCircle, BarChart3, Download, Filter, Save,
  AlertCircle, Package, Utensils, CalendarDays, Zap, ListChecks, Settings, Camera,
  DollarSign, Sparkles, Flame, Scale, Droplets, Ruler, Users, Globe, Copy, Share2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUser } from '@/contexts/UserContext';
import { useToast } from '@/hooks/use-toast';
import BarcodeScanner from '@/components/BarcodeScanner';
import AdvancedFeaturesPanel from '@/components/meal-planner/AdvancedFeaturesPanel';
import PlannerTabSection from '@/components/meal-planner/sections/PlannerTabSection';
import GroceryTabSection from '@/components/meal-planner/sections/GroceryTabSection';
import PrepTabSection, { type PrepSessionState } from '@/components/meal-planner/sections/PrepTabSection';
import WeeklyReadinessChecklist from '@/components/meal-planner/WeeklyReadinessChecklist';
import GoalCalculatorDialog from '@/components/meal-planner/modals/GoalCalculatorDialog';
import PantryModal from '@/components/meal-planner/modals/PantryModal';
import LoadTemplateModal from '@/components/meal-planner/modals/LoadTemplateModal';
import AddGroceryItemModal from '@/components/meal-planner/modals/AddGroceryItemModal';
import ShareFamilyDialog from '@/components/meal-planner/modals/ShareFamilyDialog';
import AddMealModal from '@/components/meal-planner/modals/AddMealModal';
import AIRecipeModal from '@/components/meal-planner/modals/AIRecipeModal';
import PlannerShareDialog from '@/components/meal-planner/social/PlannerShareDialog';
import PlannerShareCards, { generatePlannerMomentumCard } from '@/components/meal-planner/social/plannerShareCards';
import PlannerTemplateCard from '@/components/meal-planner/social/PlannerTemplateCard';
import PlannerSocialFeed from '@/components/meal-planner/social/PlannerSocialFeed';
import { createShareablePlanSnapshot, generatePlannerShareSummary } from '@/components/meal-planner/social/plannerSharingUtils';
import { applyTemplateToWeek, type PlannerTemplate } from '@/components/meal-planner/social/plannerTemplateUtils';
import { buildPlannerFeed } from '@/components/meal-planner/social/plannerFeedUtils';
import CookingToolsReference from '@/components/meal-planner/CookingToolsReference';
import { normalizeShoppingListItem } from '@/lib/shopping-list';
import {
  type PlannerGroceryDerivationState,
  type PlannerGrocerySuggestion,
} from '@/components/meal-planner/plannerGroceryUtils';
import NutritionCoachPanel from '@/components/meal-planner/coach/NutritionCoachPanel';
import NutritionCampaignPanel from '@/components/meal-planner/campaigns/NutritionCampaignPanel';
import { usePlannerHydration } from '@/components/meal-planner/hooks/usePlannerHydration';
import { usePlannerBodyMetrics } from '@/components/meal-planner/hooks/usePlannerBodyMetrics';
import { usePlannerHistory } from '@/components/meal-planner/hooks/usePlannerHistory';
import { usePlannerModalState } from '@/components/meal-planner/hooks/usePlannerModalState';
import { usePlannerReadiness } from '@/components/meal-planner/hooks/usePlannerReadiness';
import { usePlannerAnalytics } from '@/components/meal-planner/hooks/usePlannerAnalytics';
import { usePlannerDashboard } from '@/components/meal-planner/hooks/usePlannerDashboard';
import { usePlannerCampaigns } from '@/components/meal-planner/hooks/usePlannerCampaigns';
import { usePlannerGroceryActions, type BlockerItemSuggestion } from '@/components/meal-planner/hooks/usePlannerGroceryActions';
import { usePlannerPrepActions } from '@/components/meal-planner/hooks/usePlannerPrepActions';
import { usePlannerShareActions } from '@/components/meal-planner/hooks/usePlannerShareActions';
import {
  usePlannerTemplateActions,
  type PendingTemplateBridgePreview,
  type RecentPinnedTemplateUsage,
  type TemplateBridgePayload,
  type TemplateMergeMode,
  type RecentPinnedTemplateApplyResult,
} from '@/components/meal-planner/hooks/usePlannerTemplateActions';
import {
  usePlannerFixItActions,
  DEFAULT_FIX_IT_DETAILS_QUEUE_SKIP_REASON,
  FIX_IT_DETAILS_QUEUE_SKIP_REASONS,
  FIX_IT_DETAILS_QUEUE_SNOOZE_OPTIONS,
  type ActiveFixItTarget,
  type FixItDetailsQueueSkipReasonId,
  type FixItDetailsQueueSnoozeOptionId,
  type FixItIssueType,
  type FixItSlotRecommendation,
} from '@/components/meal-planner/hooks/usePlannerFixItActions';
import {
  buildFixItDataCompleteness,
  buildFixItDayCompletion,
  buildFixItProgressMiniState,
  buildFixItSlotSignals,
  formatMealTypeLabel,
} from '@/components/meal-planner/tab-domains/analyticsTabDomain';
import {
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  BarChart,
  Bar,
  Legend,
} from 'recharts';
import {
  DEFAULT_NUTRITION_GOALS,
  MEAL_TYPES,
  WEEK_DAYS,
  DAY_NAMES,
  formatLocalDate,
  parseDateOnly,
  getCurrentWeekAnchor as getWeekAnchorForDate,
  getDateForWeekday as getDateForWeekdayFromAnchor,
  getSlotItems as getMealSlotItems,
  getSlotTotals as getMealSlotTotals,
  calculateTodayNutritionTotals,
  getNutritionGrade,
  gradeClass,
  clientSideNutritionLookup,
  toGroceryExportItems,
  buildTemplateSlotDiff,
  moveMealBetweenSlots,
  copyMealToSlot,
  copyDayMeals,
  clearPlannerSlot,
  clearPlannerDay,
  type PlannerMealRef,
  type PlannerSlotRef,
} from '@/components/meal-planner/nutritionMealPlannerUtils';

const createMealItemRow = () => ({
  id: `meal-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  name: '',
  quantity: '',
  calories: '',
  protein: '',
  carbs: '',
  fat: '',
  notes: '',
});

const createInitialMealForm = () => ({
  name: '',
  calories: '',
  protein: '',
  carbs: '',
  fat: '',
  fiber: '',
  servingSize: '',
  servingQty: 1,
  mealItems: [createMealItemRow()],
  sourceRecipeId: undefined,
  sourceRecipeTitle: undefined,
  sourceRecipeImageUrl: undefined,
  sourceRecipeServings: undefined,
  sourceRecipeUrl: undefined,
});

const INITIAL_MEAL_FORM = createInitialMealForm();

const DEFAULT_PREP_SESSION_TASKS = [
  { id: 'review-plan', label: 'Review planned meals and serving counts', done: false },
  { id: 'portion-protein', label: 'Batch-cook and portion protein bases', done: false },
  { id: 'prep-produce', label: 'Prep vegetables, fruit, and grab-and-go snacks', done: false },
  { id: 'container-labels', label: 'Pack containers and label day/meal', done: false },
];

const DEFAULT_PREP_BLOCKERS = [
  { id: 'missing-ingredient', label: 'Missing ingredient', active: false },
  { id: 'missing-containers', label: 'Missing containers', active: false },
  { id: 'time-conflict', label: 'Time conflict', active: false },
  { id: 'waiting-on-grocery', label: 'Waiting on grocery', active: false },
  { id: 'kitchen-access', label: 'Kitchen access', active: false },
];
const GROCERY_LINKED_PREP_BLOCKER_IDS = ['missing-ingredient', 'waiting-on-grocery'];
type BlockerSuggestionResolutionLink = {
  suggestionId: string;
  name: string;
  category: string;
  reason: string;
  addedAt: string;
};

const normalizePrepSession = (session: any): PrepSessionState => {
  const normalizedTasks = Array.isArray(session?.tasks)
    ? DEFAULT_PREP_SESSION_TASKS.map((task) => {
        const match = session.tasks.find((candidate: any) => candidate?.id === task.id);
        return { ...task, done: Boolean(match?.done) };
      })
    : DEFAULT_PREP_SESSION_TASKS.map((task) => ({ ...task }));

  const normalizedBlockers = Array.isArray(session?.blockers)
    ? DEFAULT_PREP_BLOCKERS.map((blocker) => {
        const match = session.blockers.find((candidate: any) => candidate?.id === blocker.id);
        return { ...blocker, active: Boolean(match?.active) };
      })
    : DEFAULT_PREP_BLOCKERS.map((blocker) => ({ ...blocker }));

  const normalizedCarryoverIds = Array.isArray(session?.carryoverTaskIds)
    ? session.carryoverTaskIds.filter((taskId: string) => normalizedTasks.some((task) => task.id === taskId))
    : [];
  const normalizedGeneratedPrepTaskCompletions = session?.generatedPrepTaskCompletions && typeof session.generatedPrepTaskCompletions === 'object'
    ? Object.fromEntries(
        Object.entries(session.generatedPrepTaskCompletions)
          .filter(([taskId]) => typeof taskId === 'string' && taskId.startsWith('generated-prep-'))
          .map(([taskId, completed]) => [taskId, Boolean(completed)]),
      )
    : {};

  const normalizedSuggestionLinks = Array.isArray(session?.blockerSuggestionLinks)
    ? session.blockerSuggestionLinks
        .map((link: any) => ({
          suggestionId: typeof link?.suggestionId === 'string' ? link.suggestionId : '',
          name: typeof link?.name === 'string' ? link.name : '',
          category: typeof link?.category === 'string' ? link.category : 'Other',
          reason: typeof link?.reason === 'string' ? link.reason : 'from prep blocker',
          addedAt: typeof link?.addedAt === 'string' ? link.addedAt : '',
        }))
        .filter((link: BlockerSuggestionResolutionLink) => link.suggestionId && link.name)
    : [];

  return {
    scheduledAt: typeof session?.scheduledAt === 'string' ? session.scheduledAt : '',
    notes: typeof session?.notes === 'string' ? session.notes : '',
    tasks: normalizedTasks,
    blockers: normalizedBlockers,
    blockerNote: typeof session?.blockerNote === 'string' ? session.blockerNote : '',
    blockerSuggestionLinks: normalizedSuggestionLinks,
    carryoverTaskIds: normalizedCarryoverIds,
    generatedPrepTaskCompletions: normalizedGeneratedPrepTaskCompletions,
    completedAt: typeof session?.completedAt === 'string' ? session.completedAt : null,
  };
};

const createDefaultPrepSession = (): PrepSessionState => normalizePrepSession({});

type MealPlanVisibility = 'private' | 'friends' | 'public';
type ShareMetadataSaveState = 'idle' | 'saving' | 'saved' | 'error';
type TemplateMergePreferenceMap = Record<string, TemplateMergeMode>;
type FixItProgressMiniState = {
  unresolvedCount: number;
  message: string;
  tone: 'warning' | 'success' | 'neutral';
};
type FixItDayCompletionState = {
  totalIssues: number;
  resolvedIssues: number;
  remainingIssues: number;
  allResolved: boolean;
};
type FixItCompletionTrendChipState = {
  label: string;
  className: string;
};
type FixItDataCompletenessChipState = {
  label: string;
  detail: string;
  tone: 'success' | 'warning' | 'neutral';
};
type FixItConfidenceQuickAction = {
  label: string;
  detail: string;
  onClick: () => void;
};
type FixItDetailsQueueState = {
  totalMissingCount: number;
  remainingCount: number;
  skippedCount: number;
  snoozedCount?: number;
  completed: boolean;
  currentSlot: {
    key: string;
    mealType: string;
    mealTypeLabel: string;
    reasonHint: string;
  } | null;
};
const TEMPLATE_PINNED_STORAGE_KEY = 'meal-template-pinned-v1';
const RECENT_PINNED_TEMPLATE_STORAGE_KEY = 'meal-template-recent-pinned-v1';
const TEMPLATE_MERGE_PREFERENCES_STORAGE_KEY = 'meal-template-merge-preferences-v1';
const RECENT_PINNED_TEMPLATE_LIMIT = 3;

function resolveNutritionTrialState(
  sessionStatus: ReturnType<typeof useUser>["sessionStatus"],
  accountId: string | undefined,
  lookup: { accountId: string; eligible: boolean | null } | null,
) {
  if (sessionStatus === "anonymous") return "sign-in";
  if (sessionStatus === "checking") return "checking";
  if (sessionStatus !== "authenticated" || !accountId) return "unavailable";
  if (lookup?.accountId !== accountId) return "checking";
  if (lookup.eligible === true) return "eligible";
  if (lookup.eligible === false) return "used";
  return "unavailable";
}

const NUTRITION_TRIAL_COPY = {
  "sign-in": { label: "Sign in to check trial availability", description: "A ChefSire account is required for the free trial." },
  checking: { label: "Checking trial availability…", description: "We’ll confirm whether this account can start a trial." },
  unavailable: { label: "Trial availability unavailable", description: "We couldn’t confirm your eligibility. Refresh or try again later." },
  used: { label: "Free trial already used", description: "Your account’s free trial has been used. Paid Premium isn't open yet." },
  eligible: { label: "Start 30-Day Free Trial", description: "No credit card required • Cancel anytime" },
};

const NutritionMealPlanner = () => {
  const { user, updateUser, sessionStatus } = useUser();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('planner');
  const [selectedDate, setSelectedDate] = useState(formatLocalDate(new Date()));
  const [viewMode, setViewMode] = useState<'day' | 'week' | 'month'>('week');
  const [mealPlans, setMealPlans] = useState<any[]>([]);
  const [groceryList, setGroceryList] = useState<any[]>([]);
  const [dailyNutrition, setDailyNutrition] = useState<any>(null);
  const [nutritionGoals, setNutritionGoals] = useState<any>(null);
  const [isPremium, setIsPremium] = useState(false);
  // A cached profile is not confirmation that this is still the signed-in account.
  const trialAccountId = sessionStatus === "authenticated" ? user?.id : undefined;
  const [trialLookup, setTrialLookup] = useState<{ accountId: string; eligible: boolean | null } | null>(null);
  const [trialStarting, setTrialStarting] = useState(false);
  const trialRequest = useRef<AbortController | null>(null);
  const trialState = resolveNutritionTrialState(sessionStatus, trialAccountId, trialLookup);
  const canStartNutritionTrial = trialState === "eligible" && !trialStarting;
  const [loading, setLoading] = useState(true);
  const [weeklyMeals, setWeeklyMeals] = useState<Record<string, any>>({});
  const {
    showAddMealModal,
    setShowAddMealModal,
    showGoalsModal,
    setShowGoalsModal,
    selectedMealSlot,
    setSelectedMealSlot,
    showAIRecipeModal,
    setShowAIRecipeModal,
    showPantryModal,
    setShowPantryModal,
    showLoadTemplateModal,
    setShowLoadTemplateModal,
    showPlannerShareDialog,
    setShowPlannerShareDialog,
    showAddGroceryModal,
    setShowAddGroceryModal,
    showScanModal,
    setShowScanModal,
    showShareFamilyModal,
    setShowShareFamilyModal,
    showCalcModal,
    setShowCalcModal,
  } = usePlannerModalState();
  const [savingsReport, setSavingsReport] = useState<any>(null);
  const [familyMembers, setFamilyMembers] = useState<any[]>([]);
  const [weekRange, setWeekRange] = useState<{ weekStart: string; weekEnd: string } | null>(null);
  const [isGeneratingWeek, setIsGeneratingWeek] = useState(false);
  const [streak, setStreak] = useState<{ currentStreak: number; longestStreak: number; lastLoggedDate: string | null }>({ currentStreak: 0, longestStreak: 0, lastLoggedDate: null });
  const {
    bodyMetricsLog,
    bodyForm,
    setBodyForm,
    bodyMetricSummary,
    fetchBodyMetrics,
    saveBodyMetric,
  } = usePlannerBodyMetrics(toast);
  const {
    water,
    hydrationPct,
    fetchWater,
    saveWater,
    updateWaterTarget,
  } = usePlannerHydration();
  const {
    mealHistory,
    showRecentMeals,
    fetchMealHistory,
    toggleRecentMeals,
  } = usePlannerHistory();
  const [calcForm, setCalcForm] = useState({ age: 30, gender: 'male', heightUnit: 'ft', feet: 5, inches: 10, cm: 178, weightUnit: 'lbs', weight: 180, activity: 'moderately active', goal: 'maintain' });
  const [calcResult, setCalcResult] = useState<any>(null);
  const [prepSession, setPrepSession] = useState<PrepSessionState>(() => createDefaultPrepSession());
  const [shareVisibility, setShareVisibility] = useState<MealPlanVisibility>('private');
  const [sharePublicToken, setSharePublicToken] = useState<string | null>(null);
  const [shareMetadataLoaded, setShareMetadataLoaded] = useState(false);
  const [shareMetadataSaveState, setShareMetadataSaveState] = useState<ShareMetadataSaveState>('idle');
  const plannerTemplates = useMemo<PlannerTemplate[]>(() => ([
    { id: 'high-protein-week', title: 'High Protein Week', theme: 'Athletic recovery', creator: 'Coach Aria', nutritionFocus: 'High Protein', prepStyle: 'Batch Prep', tags: ['protein', 'recovery'], week: weeklyMeals },
    { id: 'budget-week', title: 'College Budget Week', theme: 'Budget first', creator: 'Chef Sam', nutritionFocus: 'Budget Friendly', prepStyle: 'Minimal Prep', tags: ['budget', 'pantry'], week: weeklyMeals },
  ]), [weeklyMeals]);
  const plannerFeedItems = useMemo(() => buildPlannerFeed(plannerTemplates), [plannerTemplates]);
  const plannerSnapshot = useMemo(() => createShareablePlanSnapshot(weeklyMeals, {
    visibility: shareVisibility,
    sharedBy: user?.displayName || user?.username || 'ChefSire Planner User',
    shareDescription: 'A shareable weekly nutrition snapshot from ChefSire Planner.',
    tags: ['weekly plan', 'meal prep', 'nutrition'],
    nutritionFocus: 'Balanced',
    prepStyle: 'Batch + Flexible',
    generatedByAIPlanner: true,
  }), [weeklyMeals, shareVisibility, user]);
  const plannerShareSummary = useMemo(() => generatePlannerShareSummary(plannerSnapshot), [plannerSnapshot]);
  const plannerMomentumCard = useMemo(() => generatePlannerMomentumCard({
    macroConsistency: 78,
    prepReadiness: 72,
    groceryReadiness: 81,
    hydrationStreak: 5,
    aiCoachHighlights: ['Consistent meal spacing', 'Strong protein cadence'],
  }), []);
  const [templateBridgeRequest, setTemplateBridgeRequest] = useState<TemplateBridgePayload | null>(null);
  const [pendingTemplateBridgePreview, setPendingTemplateBridgePreview] = useState<PendingTemplateBridgePreview | null>(null);
  const [recentPinnedTemplates, setRecentPinnedTemplates] = useState<RecentPinnedTemplateUsage[]>([]);
  const [activeFixItTarget, setActiveFixItTarget] = useState<ActiveFixItTarget | null>(null);
  const [activeFixItResolvedBaseline, setActiveFixItResolvedBaseline] = useState<number | null>(null);
  const [fixItDetailsQueueSkippedKeys, setFixItDetailsQueueSkippedKeys] = useState<string[]>([]);
  const [fixItDetailsQueueSkipReasonByKey, setFixItDetailsQueueSkipReasonByKey] = useState<Record<string, FixItDetailsQueueSkipReasonId>>({});
  const [fixItDetailsQueuePendingSkipReason, setFixItDetailsQueuePendingSkipReason] = useState<FixItDetailsQueueSkipReasonId>(DEFAULT_FIX_IT_DETAILS_QUEUE_SKIP_REASON);
  const [fixItDetailsQueueDone, setFixItDetailsQueueDone] = useState(false);
  const [fixItDetailsQueueSnoozedByKey, setFixItDetailsQueueSnoozedByKey] = useState<Record<string, FixItDetailsQueueSnoozeOptionId>>({});
  const [plannerGroceryState, setPlannerGroceryState] = useState<PlannerGroceryDerivationState>({});
  const [dismissedCoachInsightIds, setDismissedCoachInsightIds] = useState<string[]>([]);

  // Add Meal modal — controlled fields
  const [mealForm, setMealForm] = useState(INITIAL_MEAL_FORM);
  const [baseNutrition, setBaseNutrition] = useState<{ calories: number; protein: number; carbs: number; fat: number; fiber: number; servingSize: string } | null>(null);
  const [isLookingUpNutrition, setIsLookingUpNutrition] = useState(false);

  // AI Recipe Suggestions modal
  const [aiRecipes, setAiRecipes] = useState<any[]>([]);
  const [isLoadingAiRecipes, setIsLoadingAiRecipes] = useState(false);

  const mealTypes = MEAL_TYPES;
  const weekDays = WEEK_DAYS;

  const getCurrentWeekAnchor = () => getWeekAnchorForDate(selectedDate);

  const getDateForWeekday = (weekday: string) => getDateForWeekdayFromAnchor(getCurrentWeekAnchor(), weekday);
  const getPrepSessionStorageKey = () => `meal-planner-prep-session-v1:${user?.id || 'anon'}:${getCurrentWeekAnchor()}`;
  const getPrepSessionStorageKeyForAnchor = (anchorDate: string) => `meal-planner-prep-session-v1:${user?.id || 'anon'}:${anchorDate}`;
  const getShareVisibilityStorageKey = () => `meal-planner-share-visibility-v1:${user?.id || 'anon'}`;
  const getPlannerGroceryStorageKey = () => `meal-planner-derived-grocery-v1:${user?.id || 'anon'}:${getCurrentWeekAnchor()}`;
  const getNutritionCoachDismissalStorageKey = () => `meal-planner-nutrition-coach-dismissed-v1:${user?.id || 'anon'}:${getCurrentWeekAnchor()}`;
  const countMealEntries = (weekMeals: Record<string, any> | null | undefined) => {
    if (!weekMeals || typeof weekMeals !== 'object') return 0;
    return Object.values(weekMeals).reduce((weekTotal, dayValue) => {
      if (!dayValue || typeof dayValue !== 'object') return weekTotal;
      const dayTotal = Object.values(dayValue as Record<string, any>).reduce((slotTotal, slotValue) => {
        if (Array.isArray(slotValue)) return slotTotal + slotValue.length;
        if (slotValue && typeof slotValue === 'object') return slotTotal + 1;
        return slotTotal;
      }, 0);
      return weekTotal + dayTotal;
    }, 0);
  };

  const toMealItems = (value: any): any[] => {
    if (!value) return [];
    return Array.isArray(value) ? value.filter(Boolean) : [value].filter(Boolean);
  };

  const loadPinnedTemplateNames = () => {
    try {
      const raw = localStorage.getItem(TEMPLATE_PINNED_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return Array.from(new Set(parsed
        .map((name) => (typeof name === 'string' ? name.trim() : ''))
        .filter((name) => Boolean(name))));
    } catch {
      return [];
    }
  };

  const loadTemplateMergePreferences = (): TemplateMergePreferenceMap => {
    try {
      const raw = localStorage.getItem(TEMPLATE_MERGE_PREFERENCES_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const normalizedEntries = Object.entries(parsed).flatMap(([templateName, mergeMode]) => {
        const normalizedName = typeof templateName === 'string' ? templateName.trim() : '';
        if (!normalizedName) return [];
        return [[normalizedName, mergeMode === 'append' ? 'append' : 'replace'] as const];
      });
      return Object.fromEntries(normalizedEntries);
    } catch {
      return {};
    }
  };

  const setTemplateMergePreference = (templateName: string, mergeMode: TemplateMergeMode) => {
    const normalizedName = templateName.trim();
    if (!normalizedName) return;
    try {
      const existing = loadTemplateMergePreferences();
      const next = { ...existing, [normalizedName]: mergeMode };
      localStorage.setItem(TEMPLATE_MERGE_PREFERENCES_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      console.error('Error storing template merge preference:', error);
    }
  };

  const getTemplateMergePreference = (templateName: string): TemplateMergeMode => {
    const normalizedName = templateName.trim();
    if (!normalizedName) return 'replace';
    const preferences = loadTemplateMergePreferences();
    return preferences[normalizedName] === 'append' ? 'append' : 'replace';
  };

  const sanitizeRecentPinnedTemplates = (items: RecentPinnedTemplateUsage[]) => {
    const pinned = new Set(loadPinnedTemplateNames());
    return items
      .filter((item) => pinned.has(item.templateName) && Boolean(localStorage.getItem(`meal-template-${item.templateName}`)))
      .slice(0, RECENT_PINNED_TEMPLATE_LIMIT);
  };

  const buildLastAppliedSummary = (mergeMode: TemplateMergeMode, appliedMealCount: number, addedMealCount?: number) => {
    if (mergeMode === 'append') {
      return `Append, added ${addedMealCount || 0} meals`;
    }
    return `Replace, ${appliedMealCount} meals applied`;
  };

  const refreshRecentPinnedTemplates = () => {
    try {
      const raw = localStorage.getItem(RECENT_PINNED_TEMPLATE_STORAGE_KEY);
      if (!raw) {
        setRecentPinnedTemplates([]);
        return;
      }
      const mergePreferences = loadTemplateMergePreferences();
      const parsed = JSON.parse(raw);
      const normalized = Array.isArray(parsed)
        ? parsed
            .map((item) => ({
              templateName: typeof item?.templateName === 'string' ? item.templateName.trim() : '',
              lastUsedAt: typeof item?.lastUsedAt === 'string' ? item.lastUsedAt : '',
              mergeMode: mergePreferences[typeof item?.templateName === 'string' ? item.templateName.trim() : ''] === 'append'
                ? 'append'
                : item?.mergeMode === 'append'
                  ? 'append'
                  : 'replace',
              lastAppliedSummary: typeof item?.lastAppliedSummary === 'string' ? item.lastAppliedSummary : undefined,
              appliedMealCount: Number.isFinite(item?.appliedMealCount) ? Number(item.appliedMealCount) : undefined,
              addedMealCount: Number.isFinite(item?.addedMealCount) ? Number(item.addedMealCount) : undefined,
              targetWeekStart: typeof item?.targetWeekStart === 'string' ? item.targetWeekStart : undefined,
            }))
            .filter((item) => Boolean(item.templateName))
        : [];
      const sanitized = sanitizeRecentPinnedTemplates(normalized as RecentPinnedTemplateUsage[]);
      localStorage.setItem(RECENT_PINNED_TEMPLATE_STORAGE_KEY, JSON.stringify(sanitized));
      setRecentPinnedTemplates(sanitized);
    } catch (error) {
      console.error('Error loading recent pinned templates:', error);
      setRecentPinnedTemplates([]);
    }
  };

  const recordRecentPinnedTemplateUse = (
    templateName: string,
    mergeMode: TemplateMergeMode = 'replace',
    result: RecentPinnedTemplateApplyResult = {},
  ) => {
    const normalizedName = templateName.trim();
    if (!normalizedName) return;
    const pinned = new Set(loadPinnedTemplateNames());
    if (!pinned.has(normalizedName)) return;
    const appliedMealCount = Number.isFinite(result.appliedMealCount) ? Number(result.appliedMealCount) : 0;
    const normalizedAddedMealCount = Number.isFinite(result.addedMealCount) ? Number(result.addedMealCount) : undefined;
    const lastAppliedSummary = typeof result.lastAppliedSummary === 'string' && result.lastAppliedSummary.trim().length > 0
      ? result.lastAppliedSummary.trim()
      : buildLastAppliedSummary(mergeMode, appliedMealCount, normalizedAddedMealCount);

    try {
      const raw = localStorage.getItem(RECENT_PINNED_TEMPLATE_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      const existing = Array.isArray(parsed) ? parsed : [];
      const withoutCurrent = existing.filter((item) => item?.templateName !== normalizedName);
      const nextItems = sanitizeRecentPinnedTemplates([
        {
          templateName: normalizedName,
          lastUsedAt: new Date().toISOString(),
          mergeMode,
          lastAppliedSummary,
          appliedMealCount,
          addedMealCount: normalizedAddedMealCount,
          targetWeekStart: typeof result.targetWeekStart === 'string' ? result.targetWeekStart : undefined,
        },
        ...withoutCurrent,
      ]);
      localStorage.setItem(RECENT_PINNED_TEMPLATE_STORAGE_KEY, JSON.stringify(nextItems));
      setRecentPinnedTemplates(nextItems);
    } catch (error) {
      console.error('Error storing recent pinned template use:', error);
    }
  };

  const applyTemplateMeals = (
    currentWeek: Record<string, any>,
    templateWeek: Record<string, any>,
    mergeMode: TemplateMergeMode,
  ) => {
    if (mergeMode === 'replace') {
      return templateWeek && typeof templateWeek === 'object' ? templateWeek : currentWeek;
    }

    const mergedWeek: Record<string, any> = { ...currentWeek };
    for (const day of WEEK_DAYS) {
      const currentDayMeals = currentWeek?.[day] && typeof currentWeek[day] === 'object' ? currentWeek[day] : {};
      const nextDayMeals: Record<string, any> = { ...currentDayMeals };

      for (const mealType of MEAL_TYPES) {
        const currentItems = toMealItems(currentDayMeals?.[mealType]);
        if (currentItems.length > 0) continue;

        const templateItems = toMealItems(templateWeek?.[day]?.[mealType]);
        if (templateItems.length === 0) continue;

        nextDayMeals[mealType] = Array.isArray(templateWeek?.[day]?.[mealType])
          ? templateItems
          : templateItems[0];
      }

      if (Object.keys(nextDayMeals).length > 0) {
        mergedWeek[day] = nextDayMeals;
      }
    }

    return mergedWeek;
  };

  const estimateAppendAddedMeals = (currentWeek: Record<string, any>, templateWeek: Record<string, any>) => {
    let addedMeals = 0;
    for (const day of WEEK_DAYS) {
      for (const mealType of MEAL_TYPES) {
        const currentItems = toMealItems(currentWeek?.[day]?.[mealType]);
        if (currentItems.length > 0) continue;

        addedMeals += toMealItems(templateWeek?.[day]?.[mealType]).length;
      }
    }
    return addedMeals;
  };

  useEffect(() => {
    fetchUserData();
    if (isPremium) {
      fetchMealPlans();
      fetchDailyNutrition();
      fetchGroceryList();
      fetchSavingsReport();
      fetchStreak();
      fetchBodyMetrics();
      fetchWater();
    }
  }, [selectedDate, isPremium, user]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('meal-planner-template-bridge-v1');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.templateName !== 'string' || !parsed.templateName.trim()) {
        localStorage.removeItem('meal-planner-template-bridge-v1');
        return;
      }
      setTemplateBridgeRequest({
        templateName: parsed.templateName.trim(),
        targetWeekStart: typeof parsed.targetWeekStart === 'string' ? parsed.targetWeekStart : undefined,
        source: typeof parsed.source === 'string' ? parsed.source : undefined,
        requestedAt: typeof parsed.requestedAt === 'string' ? parsed.requestedAt : undefined,
        mergeMode: parsed.mergeMode === 'append' ? 'append' : 'replace',
      });
    } catch (error) {
      console.error('Error loading template bridge request:', error);
      localStorage.removeItem('meal-planner-template-bridge-v1');
    }
  }, []);

  useEffect(() => {
    refreshRecentPinnedTemplates();
  }, [showLoadTemplateModal]);

  useEffect(() => {
    if (isPremium) {
      fetchDailyNutrition();
    }
  }, [weeklyMeals]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(getPlannerGroceryStorageKey());
      if (!stored) {
        setPlannerGroceryState({});
        return;
      }

      const parsed = JSON.parse(stored);
      setPlannerGroceryState({
        dismissedIds: Array.isArray(parsed?.dismissedIds) ? parsed.dismissedIds : [],
        checkedIds: Array.isArray(parsed?.checkedIds) ? parsed.checkedIds : [],
        acceptedIds: Array.isArray(parsed?.acceptedIds) ? parsed.acceptedIds : [],
        editedById: parsed?.editedById && typeof parsed.editedById === 'object' ? parsed.editedById : {},
      });
    } catch (error) {
      console.error('Error loading planner grocery intelligence state:', error);
      setPlannerGroceryState({});
    }
  }, [user?.id, selectedDate]);

  useEffect(() => {
    try {
      localStorage.setItem(getPlannerGroceryStorageKey(), JSON.stringify(plannerGroceryState));
    } catch (error) {
      console.error('Error saving planner grocery intelligence state:', error);
    }
  }, [plannerGroceryState, user?.id, selectedDate]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(getNutritionCoachDismissalStorageKey());
      if (!stored) {
        setDismissedCoachInsightIds([]);
        return;
      }
      const parsed = JSON.parse(stored);
      setDismissedCoachInsightIds(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
    } catch (error) {
      console.error('Error loading nutrition coach dismissal state:', error);
      setDismissedCoachInsightIds([]);
    }
  }, [user?.id, selectedDate]);

  useEffect(() => {
    try {
      localStorage.setItem(getNutritionCoachDismissalStorageKey(), JSON.stringify(dismissedCoachInsightIds));
    } catch (error) {
      console.error('Error saving nutrition coach dismissal state:', error);
    }
  }, [dismissedCoachInsightIds, user?.id, selectedDate]);


  useEffect(() => {
    try {
      const stored = localStorage.getItem(getPrepSessionStorageKey());
      if (!stored) {
        setPrepSession(createDefaultPrepSession());
        return;
      }
      const parsed = JSON.parse(stored);
      setPrepSession(normalizePrepSession(parsed));
    } catch (error) {
      console.error('Error loading prep session:', error);
      setPrepSession(createDefaultPrepSession());
    }
  }, [user?.id, selectedDate]);

  useEffect(() => {
    try {
      localStorage.setItem(getPrepSessionStorageKey(), JSON.stringify(prepSession));
    } catch (error) {
      console.error('Error saving prep session:', error);
    }
  }, [prepSession, user?.id, selectedDate]);

  useEffect(() => {
    const loadShareMetadata = async () => {
      setShareMetadataLoaded(false);
      try {
        const response = await fetch(`/api/meal-planner/week/share-metadata?date=${getCurrentWeekAnchor()}`, {
          credentials: 'include',
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        const visibility = data?.visibility;
        if (visibility === 'private' || visibility === 'friends' || visibility === 'public') {
          setShareVisibility(visibility);
        } else {
          setShareVisibility('private');
        }
        setSharePublicToken(typeof data?.publicShareToken === 'string' ? data.publicShareToken : null);
        setShareMetadataSaveState('saved');
        setShareMetadataLoaded(true);
        return;
      } catch (error) {
        console.error('Error loading meal plan share metadata from backend, falling back to local:', error);
      }

      try {
        const stored = localStorage.getItem(getShareVisibilityStorageKey());
        if (stored === 'private' || stored === 'friends' || stored === 'public') {
          setShareVisibility(stored);
        } else {
          setShareVisibility('private');
        }
      } catch (error) {
        console.error('Error loading meal plan share visibility:', error);
        setShareVisibility('private');
      } finally {
        setSharePublicToken(null);
        setShareMetadataLoaded(true);
      }
    };

    loadShareMetadata();
  }, [user?.id, selectedDate]);

  useEffect(() => {
    try {
      localStorage.setItem(getShareVisibilityStorageKey(), shareVisibility);
    } catch (error) {
      console.error('Error saving meal plan share visibility:', error);
    }
  }, [shareVisibility, user?.id]);

  useEffect(() => {
    if (!shareMetadataLoaded) return;
    if (!user?.id) return;

    let cancelled = false;
    const persistShareMetadata = async () => {
      setShareMetadataSaveState('saving');
      try {
        const summaryFingerprint = [
          getCurrentWeekAnchor(),
          shareVisibility,
          Object.keys(weeklyMeals || {}).length,
          groceryList.length,
          prepSession.tasks.filter((task) => task.done).length,
          prepSession.blockers.filter((blocker) => blocker.active).length,
        ].join('|');

        const response = await fetch('/api/meal-planner/week/share-metadata', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: getCurrentWeekAnchor(),
            visibility: shareVisibility,
            summaryFingerprint,
          }),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        if (!cancelled) {
          const token = typeof data?.publicShareToken === 'string' ? data.publicShareToken : null;
          setSharePublicToken(token);
          setShareMetadataSaveState('saved');
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Error saving meal plan share metadata to backend:', error);
          setShareMetadataSaveState('error');
        }
      }
    };

    persistShareMetadata();

    return () => {
      cancelled = true;
    };
  }, [
    shareMetadataLoaded,
    shareVisibility,
    user?.id,
    selectedDate,
    weeklyMeals,
    groceryList,
    prepSession.tasks,
    prepSession.blockers,
  ]);

  const fetchSavingsReport = async () => {
    try {
      const response = await fetch('/api/meal-planner/grocery-list/savings-report', {
        credentials: 'include',
      });
      if (response.ok) {
        const data = await response.json();
        setSavingsReport(data);
      }
    } catch (error) {
      console.error('Error fetching savings report:', error);
    }
  };

  useEffect(() => {
    setTrialLookup(null);
    setTrialStarting(false);
    if (!trialAccountId) return;

    const request = new AbortController();
    trialRequest.current = request;
    const readTrialEligibility = async () => {
      let eligible: boolean | null = null;
      try {
        const response = await fetch("/api/nutrition/subscription", {
          credentials: "include",
          signal: request.signal,
        });
        if (response.ok) {
          const data = await response.json();
          if (typeof data?.trial?.eligible === "boolean") eligible = data.trial.eligible;
        }
      } catch {
        // Unreadable eligibility does not make a trial available.
      }
      if (!request.signal.aborted) setTrialLookup({ accountId: trialAccountId, eligible });
    };
    void readTrialEligibility();
    return () => {
      request.abort();
      trialRequest.current = null;
    };
  }, [trialAccountId]);

  const fetchUserData = async () => {
    try {
      // Check if user has nutrition premium (either through trial or paid subscription)
      const hasNutritionAccess = user?.nutritionPremium || false;

      // Check if trial is still valid
      if (hasNutritionAccess && user?.nutritionTrialEndsAt) {
        const trialEnd = new Date(user.nutritionTrialEndsAt);
        const now = new Date();
        if (now > trialEnd) {
          // Trial has expired
          setIsPremium(false);
          toast({
            variant: "destructive",
            title: "Trial Expired",
            description: "Your nutrition trial has ended. Paid Premium isn't open yet.",
          });
          return;
        }
      }

      setIsPremium(hasNutritionAccess);

      setNutritionGoals({
        dailyCalorieGoal: 2000,
        macroGoals: DEFAULT_NUTRITION_GOALS.macroGoals
      });
    } catch (error) {
      console.error('Error fetching user data:', error);
    }
  };

  const fetchMealPlans = async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/meal-planner/week?date=${getCurrentWeekAnchor()}`, {
        credentials: 'include',
      });

      if (response.ok) {
        const data = await response.json();
        setWeeklyMeals(data.weeklyMeals || {});
        setWeekRange({ weekStart: data.weekStart, weekEnd: data.weekEnd });
      }
    } catch (error) {
      console.error('Error fetching meal plans:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchDailyNutrition = async () => {
    // Default goals used if the API call fails
    const defaultGoals = DEFAULT_NUTRITION_GOALS;

    const calcTotals = (meals: Record<string, any>, goals: any) => {
      const totals = calculateTodayNutritionTotals(meals);
      setDailyNutrition({ ...totals, goal: goals });
    };

    // Try to fetch saved goals from server; calculate regardless of outcome
    try {
      const response = await fetch(`/api/meal-planner/settings`, { credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        const goals = data.settings || defaultGoals;
        setNutritionGoals(goals);
        calcTotals(weeklyMeals, goals);
      } else {
        calcTotals(weeklyMeals, nutritionGoals || defaultGoals);
      }
    } catch (error) {
      console.error('Error fetching daily nutrition:', error);
      calcTotals(weeklyMeals, nutritionGoals || defaultGoals);
    }
  };

  const generateWeekPlan = async () => {
    try {
      setIsGeneratingWeek(true);
      const response = await fetch('/api/meal-planner/week/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          date: getCurrentWeekAnchor(),
          days: 7,
          mealTypes: ['breakfast', 'lunch', 'dinner'],
          servings: 2,
          replaceExisting: true,
          alsoCreateGroceryList: true,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to generate week plan');
      }

      const data = await response.json();
      setWeeklyMeals(data.weeklyMeals || {});
      setWeekRange({ weekStart: data.weekStart, weekEnd: data.weekEnd });
      toast({
        description: `✅ Week generated and ${data.groceryList?.created || 0} grocery items added.`,
      });
      fetchGroceryList();
      fetchDailyNutrition();
    } catch (error) {
      console.error('Error generating week plan:', error);
      toast({ variant: 'destructive', description: 'Could not generate your week plan.' });
    } finally {
      setIsGeneratingWeek(false);
    }
  };

  const fetchGroceryList = async () => {
    try {
      const response = await fetch('/api/meal-planner/grocery-list?purchased=false', {
        credentials: 'include',
      });

      if (response.ok) {
        const data = await response.json();
        console.log('Grocery list API response:', data);
        // Map API response to component state format
        const mappedItems = data.items.map((item: any) => {
          const normalized = normalizeShoppingListItem({
            name: item.ingredientName,
            note: item.notes,
          });

          return ({
          id: item.id,
          item: normalized.name,
          name: normalized.name,
          amount: item.quantity && item.unit ? `${item.quantity} ${item.unit}` : item.quantity || '',
          category: item.category || 'Other',
          checked: item.purchased || false,
          notes: normalized.note,
          optional: normalized.optional,
          isPantryItem: item.isPantryItem || item.is_pantry_item || false,
          estimatedPrice: item.estimatedPrice || item.estimated_price || 0,
          });
        });
        console.log('Mapped grocery items:', mappedItems);
        setGroceryList(mappedItems);

        // Check for pending items from RecipeKit
        try {
          const pending = JSON.parse(localStorage.getItem('pendingShoppingListItems') || '[]');
          if (pending.length > 0) {
            // Add pending items to the database
            for (const item of pending) {
              await addGroceryListItem({
                ingredientName: item.name,
                quantity: item.quantity,
                unit: item.unit,
                category: item.category || 'From Recipe',
                notes: item.note,
              });
            }
            // Clear pending items and refetch
            localStorage.removeItem('pendingShoppingListItems');
            fetchGroceryList(); // Refetch to get the new items
          }
        } catch (err) {
          console.error('Error loading pending items:', err);
        }
      } else {
        const errorText = await response.text();
        console.error('Failed to fetch grocery list:', response.status, errorText);
        toast({
          variant: "destructive",
          title: "Failed to load grocery list",
          description: `Server error: ${response.status}`,
        });
      }
    } catch (error) {
      console.error('Error fetching grocery list:', error);
      toast({
        variant: "destructive",
        description: "Failed to load grocery list",
      });
    }
  };

  const fetchStreak = async () => {
    try {
      const response = await fetch('/api/meal-planner/streak', { credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        setStreak(data);
      }
    } catch (error) {
      console.error('Error fetching streak:', error);
    }
  };

  const startNutritionTrial = async () => {
    const request = trialRequest.current;
    if (!trialAccountId || !canStartNutritionTrial || !request || request.signal.aborted) return;

    setTrialStarting(true);
    try {
      const response = await fetch(`/api/users/${trialAccountId}/nutrition/trial`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        signal: request.signal,
      });
      const data = await response.json();
      if (request.signal.aborted) return;

      if (response.ok) {
        // Update user context with new trial data
        updateUser({
          nutritionPremium: true,
          nutritionTrialEndsAt: data.trialEndsAt
        });

        // Update local state
        setTrialLookup({ accountId: trialAccountId, eligible: false });
        setIsPremium(true);

        // Show confirmation toast
        toast({
          description: "🎉 30-day nutrition trial activated! Enjoy premium features.",
        });
      } else {
        if (response.status === 409 && data?.code === "NUTRITION_TRIAL_USED") {
          setTrialLookup({ accountId: trialAccountId, eligible: false });
        }
        toast({
          variant: "destructive",
          description: data?.message || "Failed to start trial",
        });
      }
    } catch (error) {
      if (request.signal.aborted) return;
      console.error('Error starting trial:', error);
      toast({
        variant: "destructive",
        description: "An error occurred. Please try again.",
      });
    } finally {
      if (!request.signal.aborted) setTrialStarting(false);
    }
  };

  const handleAddMeal = (day?: string, type?: string) => {
    if (day && type) {
      setSelectedMealSlot({ day, type });
    }
    setMealForm(createInitialMealForm());
    setBaseNutrition(null);
    setShowAddMealModal(true);
    fetchMealHistory();
  };

  const resetAddMealModalState = () => {
    setMealForm(createInitialMealForm());
    setBaseNutrition(null);
  };

  const closeAddMealModal = () => {
    setShowAddMealModal(false);
    setSelectedMealSlot(null);
    resetAddMealModalState();
  };

  const saveMealToSlot = async (mealData: any) => {
    if (!selectedMealSlot) {
      setShowAddMealModal(false);
      return;
    }

    try {
      const response = await fetch('/api/meal-planner/week/entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          date: getDateForWeekday(selectedMealSlot.day),
          mealType: selectedMealSlot.type,
          name: mealData.name,
          calories: mealData.calories,
          protein: mealData.protein,
          carbs: mealData.carbs,
          fat: mealData.fat,
          fiber: mealData.fiber,
          mealItems: mealData.mealItems || null,
          source: mealData.source || null,
          recipeId: mealData.recipeId || null,
          sourceRecipeId: mealData.sourceRecipeId || null,
          sourceRecipeTitle: mealData.sourceRecipeTitle || null,
          sourceRecipeImageUrl: mealData.sourceRecipeImageUrl || null,
          sourceRecipeServings: mealData.sourceRecipeServings || null,
          sourceRecipeUrl: mealData.sourceRecipeUrl || null,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to save meal entry');
      }

      const data = await response.json();
      await fetch('/api/meal-planner/streak/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ date: getDateForWeekday(selectedMealSlot.day) }),
      });
      fetchStreak();
      const savedMeal = { ...mealData, entryId: data?.entry?.id, source: mealData.source || null };

      setWeeklyMeals((prev: any) => {
        const existing = prev[selectedMealSlot.day]?.[selectedMealSlot.type];
        // Always store as an array so multiple items per slot work
        const currentItems = Array.isArray(existing) ? existing : existing ? [existing] : [];
        return {
          ...prev,
          [selectedMealSlot.day]: {
            ...prev[selectedMealSlot.day],
            [selectedMealSlot.type]: [...currentItems, savedMeal]
          }
        };
      });

      const savedDate = getDateForWeekday(selectedMealSlot.day);
      const isFutureMeal = savedDate > formatLocalDate(new Date());
      if (isFutureMeal) {
        toast({
          title: `📅 Planned for ${selectedMealSlot.day}`,
          description: `"${mealData.name}" is scheduled. Head to the Grocery tab to add what you'll need.`,
        });
      } else {
        toast({ description: "✅ Meal item added!" });
      }
    } catch (error) {
      console.error('Error saving meal item:', error);
      toast({ variant: 'destructive', description: 'Failed to save meal item' });
    } finally {
      setShowAddMealModal(false);
      setSelectedMealSlot(null);
    }
  };

  const updatePlannerArrangementLocally = (
    updater: (previousMeals: Record<string, any>) => Record<string, any>,
    description: string,
  ) => {
    setWeeklyMeals((previousMeals) => updater(previousMeals || {}));
    toast({ description: `${description} (local planner arrangement only)` });
  };

  const handleMovePlannerMeal = (from: PlannerMealRef, to: PlannerSlotRef) => {
    updatePlannerArrangementLocally(
      (previousMeals) => moveMealBetweenSlots(previousMeals, from, to),
      'Meal moved',
    );
  };

  const handleCopyPlannerMeal = (from: PlannerMealRef, to: PlannerSlotRef) => {
    updatePlannerArrangementLocally(
      (previousMeals) => copyMealToSlot(previousMeals, from, to),
      'Meal copied',
    );
  };

  const handleCopyPlannerDay = (fromDay: string, toDay: string) => {
    updatePlannerArrangementLocally(
      (previousMeals) => copyDayMeals(previousMeals, fromDay, toDay),
      'Day copied',
    );
  };

  const handleClearPlannerSlot = (day: string, mealType: string) => {
    updatePlannerArrangementLocally(
      (previousMeals) => clearPlannerSlot(previousMeals, day, mealType),
      'Slot cleared',
    );
  };

  const handleClearPlannerDay = (day: string) => {
    updatePlannerArrangementLocally(
      (previousMeals) => clearPlannerDay(previousMeals, day),
      'Day cleared',
    );
  };


  const applyAutoPlannerPreview = async (preview: any) => {
    if (!preview) return;
    const mode = preview.mode || 'balanced';
    const changes = Array.isArray(preview.changes) ? preview.changes : [];
    if (!changes.length) return;
    const previousMeals = weeklyMeals;
    try {
      const response = await fetch('/api/meal-planner/week/assistant-apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ operations: changes.map((change: any) => ({ date: getDateForWeekday(change.slot.day), mealType: change.slot.mealType, meal: change.meal, currentMealId: change.operation?.currentMealId })) }),
      });
      if (!response.ok) throw new Error('Assistant changes were not saved');
      await fetchMealPlans();
      fetchGroceryList();
      fetchDailyNutrition();
      toast({ title: 'AI Plan Assistant applied', description: `Saved ${changes.length} reviewed ${mode} planner change${changes.length === 1 ? '' : 's'}.` });
    } catch (error) {
      setWeeklyMeals(previousMeals);
      toast({ variant: 'destructive', description: 'Could not save the assistant changes. Your previous plan is still available.' });
    }
  };

  const removeMealItem = async (day: string, mealType: string, itemIndex: number) => {
    const items = getMealSlotItems(weeklyMeals, day, mealType);
    const target = items[itemIndex];

    try {
      if (target?.entryId) {
        const response = await fetch(`/api/meal-planner/week/entry/${target.entryId}`, {
          method: 'DELETE',
          credentials: 'include',
        });

        if (!response.ok) {
          throw new Error('Failed to delete meal entry');
        }
      }

      setWeeklyMeals((prev: any) => {
        const existing = prev[day]?.[mealType];
        const currentItems = Array.isArray(existing) ? existing : existing ? [existing] : [];
        const updated = currentItems.filter((_: any, i: number) => i !== itemIndex);
        return {
          ...prev,
          [day]: {
            ...prev[day],
            [mealType]: updated.length > 0 ? updated : undefined
          }
        };
      });
    } catch (error) {
      console.error('Error removing meal item:', error);
      toast({ variant: 'destructive', description: 'Failed to remove meal item' });
    }
  };


  const {
    saveTemplate,
    loadTemplate,
    handleLoadTemplate,
    handleApplyPendingTemplateBridge,
    handleCancelPendingTemplateBridge,
    handleUseRecentPinnedTemplate,
    handleChangeRecentPinnedTemplateMergePreference,
  } = usePlannerTemplateActions({
    weeklyMeals,
    setWeeklyMeals,
    setShowLoadTemplateModal,
    selectedDate,
    pendingTemplateBridgePreview,
    setPendingTemplateBridgePreview,
    setTemplateBridgeRequest,
    setRecentPinnedTemplates,
    getCurrentWeekAnchor,
    getTemplateMergePreference,
    setTemplateMergePreference,
    refreshRecentPinnedTemplates,
    countMealEntries,
    estimateAppendAddedMeals,
    applyTemplateMeals,
    recordRecentPinnedTemplateUse,
    pendingTemplateMealsCount: pendingTemplateBridgePreview ? countMealEntries(pendingTemplateBridgePreview.templateMeals) : 0,
    pendingTemplateAppendAddedMeals: pendingTemplateBridgePreview ? estimateAppendAddedMeals(weeklyMeals, pendingTemplateBridgePreview.templateMeals || {}) : 0,
    recentPinnedTemplateStorageKey: RECENT_PINNED_TEMPLATE_STORAGE_KEY,
    toast,
  });

  useEffect(() => {
    if (!templateBridgeRequest || loading || !isPremium) return;

    const targetWeek = templateBridgeRequest.targetWeekStart?.trim();
    if (targetWeek && targetWeek !== selectedDate) {
      setSelectedDate(targetWeek);
      return;
    }

    if (pendingTemplateBridgePreview?.templateName === templateBridgeRequest.templateName && pendingTemplateBridgePreview?.targetWeekStart === targetWeek) {
      return;
    }

    const saved = localStorage.getItem(`meal-template-${templateBridgeRequest.templateName}`);
    if (!saved) {
      toast({
        variant: 'destructive',
        description: `Template "${templateBridgeRequest.templateName}" was not found. Save it again and retry.`,
      });
      localStorage.removeItem('meal-planner-template-bridge-v1');
      setTemplateBridgeRequest(null);
      return;
    }

    try {
      const parsedTemplateMeals = JSON.parse(saved);
      if (!parsedTemplateMeals || typeof parsedTemplateMeals !== 'object') {
        throw new Error('Invalid template payload');
      }
      setPendingTemplateBridgePreview({
        ...templateBridgeRequest,
        targetWeekStart: targetWeek || selectedDate,
        mergeMode: templateBridgeRequest.mergeMode === 'append' ? 'append' : 'replace',
        templateMeals: parsedTemplateMeals,
      });
    } catch (error) {
      console.error('Error applying bridged template:', error);
      toast({
        variant: 'destructive',
        description: `Unable to apply "${templateBridgeRequest.templateName}".`,
      });
    } finally {
      localStorage.removeItem('meal-planner-template-bridge-v1');
      setTemplateBridgeRequest(null);
    }
  }, [templateBridgeRequest, loading, isPremium, selectedDate, pendingTemplateBridgePreview, toast]);

  const pendingTemplateCurrentWeekMealsCount = useMemo(
    () => countMealEntries(weeklyMeals),
    [weeklyMeals],
  );
  const pendingTemplateMealsCount = useMemo(
    () => countMealEntries(pendingTemplateBridgePreview?.templateMeals),
    [pendingTemplateBridgePreview],
  );
  const pendingTemplateAppendAddedMeals = useMemo(
    () => estimateAppendAddedMeals(weeklyMeals, pendingTemplateBridgePreview?.templateMeals || {}),
    [weeklyMeals, pendingTemplateBridgePreview],
  );
  const pendingTemplateSlotDiffPreview = useMemo(() => {
    if (!pendingTemplateBridgePreview) return [];
    return buildTemplateSlotDiff(
      weeklyMeals,
      pendingTemplateBridgePreview.templateMeals || {},
      pendingTemplateBridgePreview.mergeMode,
    );
  }, [weeklyMeals, pendingTemplateBridgePreview]);
  const pendingTemplateImpactBadge = useMemo(() => {
    if (!pendingTemplateBridgePreview) {
      return { label: '', className: '' };
    }
    if (pendingTemplateBridgePreview.mergeMode === 'replace') {
      return {
        label: `Will replace with ${pendingTemplateMealsCount} ${pendingTemplateMealsCount === 1 ? 'meal' : 'meals'}`,
        className: 'bg-amber-100 text-amber-800 border-amber-200',
      };
    }
    if (pendingTemplateAppendAddedMeals > 0) {
      return {
        label: `Will add ${pendingTemplateAppendAddedMeals} ${pendingTemplateAppendAddedMeals === 1 ? 'meal' : 'meals'}`,
        className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      };
    }
    return {
      label: 'No empty slots to fill',
      className: 'bg-slate-100 text-slate-700 border-slate-200',
    };
  }, [pendingTemplateBridgePreview, pendingTemplateMealsCount, pendingTemplateAppendAddedMeals]);
  const pendingTemplateAppendParityLine = useMemo(() => {
    if (!pendingTemplateBridgePreview) return '';
    if (pendingTemplateMealsCount === 0) {
      return 'Append parity: this template currently has no meals to add.';
    }
    if (pendingTemplateAppendAddedMeals === 0) {
      return 'Append parity: append mode would add 0 meals because this week has no open template slots.';
    }
    const estimatedAppendSkippedMeals = Math.max(pendingTemplateMealsCount - pendingTemplateAppendAddedMeals, 0);
    return `Append parity: append mode would add ${pendingTemplateAppendAddedMeals} ${pendingTemplateAppendAddedMeals === 1 ? 'meal' : 'meals'} and skip ${estimatedAppendSkippedMeals} already-filled ${estimatedAppendSkippedMeals === 1 ? 'slot' : 'slots'}.`;
  }, [pendingTemplateBridgePreview, pendingTemplateMealsCount, pendingTemplateAppendAddedMeals]);

  const formatRecentTemplateDate = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return 'recently';
    return parsed.toLocaleDateString();
  };

  const handleAIRecipe = () => {
    setShowAIRecipeModal(true);
    loadAIRecipeSuggestions();
  };

  const handleUsePantry = () => {
    setShowPantryModal(true);
  };

  const checkPantryFirst = async () => {
    try {
      const response = await fetch('/api/meal-planner/grocery-list/check-pantry', {
        method: 'POST',
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Failed to check pantry');
      }

      const data = await response.json();

      toast({
        description: `✅ Checked pantry! Found ${data.matched} items you already have.`,
      });

      // Refresh the grocery list to show updated items
      await fetchGroceryList();
    } catch (error) {
      console.error('Error checking pantry:', error);
      toast({
        variant: "destructive",
        description: "Failed to check pantry",
      });
    }
  };

  const fetchFamilyMembers = async () => {
    try {
      const response = await fetch('/api/allergies/family-members', {
        credentials: 'include',
      });

      if (!response.ok) {
        throw new Error('Failed to fetch family members');
      }

      const data = await response.json();
      setFamilyMembers(data.members || []);
      return data.members || [];
    } catch (error) {
      console.error('Error fetching family members:', error);
      toast({
        variant: "destructive",
        description: "Failed to fetch family members",
      });
      return [];
    }
  };

  const {
    addGroceryListItem,
    addBlockerSuggestionToGrocery,
    updatePlannerGroceryState,
    acceptPlannerGrocerySuggestion,
    dismissPlannerGrocerySuggestion,
    togglePlannerGrocerySuggestion,
    editPlannerGrocerySuggestion,
    toggleGroceryItem,
    shareWithFamily,
    copyGroceryListToClipboard,
    handleAddGroceryItem,
    exportGroceryList,
    optimizeShoppingList,
  } = usePlannerGroceryActions({
    groceryList,
    setGroceryList,
    setPlannerGroceryState,
    setPrepSession,
    setShowAddGroceryModal,
    setShowShareFamilyModal,
    fetchGroceryList,
    fetchFamilyMembers,
    toast,
  });

  const handleScanBarcode = async (barcode: string) => {
    console.log('Barcode scanned:', barcode);

    toast({
      title: 'Barcode scanned',
      description: 'Looking up product...',
    });

    try {
      // Look up product from barcode
      const res = await fetch(`/api/lookup/${barcode}`);

      let productData = null;
      if (res.ok) {
        productData = await res.json();
      }

      if (productData && productData.name) {
        // Add to grocery list via API
        const payload = {
          ingredientName: productData.name,
          quantity: productData.quantity || '1',
          unit: productData.unit || '',
          category: productData.category || 'Other',
          notes: productData.brand ? `Brand: ${productData.brand}` : undefined,
        };
        console.log('Adding scanned product to grocery list:', payload);

        const response = await addGroceryListItem(payload);

        if (response.ok) {
          const result = await response.json();
          console.log('Scanned item added successfully:', result);
          setShowScanModal(false);
          toast({
            description: `📷 Scanned: ${productData.name} added to grocery list!`,
          });
          // Refetch the list to get the new item
          await fetchGroceryList();
        } else {
          const errorText = await response.text();
          console.error('Failed to add scanned item:', response.status, errorText);
          throw new Error('Failed to add item');
        }
      } else {
        setShowScanModal(false);
        toast({
          variant: "destructive",
          title: "Product not found",
          description: `Barcode ${barcode} not found in database`,
        });
      }
    } catch (error) {
      console.error('Error scanning barcode:', error);
      setShowScanModal(false);
      toast({
        variant: "destructive",
        description: "Failed to add scanned item to grocery list",
      });
    }
  };


  const applyNutrition = (nutrition: { calories: number; protein: number; carbs: number; fat: number; fiber: number; servingSize: string }, qty?: number) => {
    const q = qty ?? 1;
    setBaseNutrition(nutrition);
    setMealForm(prev => {
      const scaled = {
        calories: String(Math.round(nutrition.calories * q)),
        protein: String(Math.round(nutrition.protein * q)),
        carbs: String(Math.round(nutrition.carbs * q)),
        fat: String(Math.round(nutrition.fat * q)),
      };
      const currentItems = prev.mealItems?.length ? prev.mealItems : [createMealItemRow()];
      return {
        ...prev,
        ...scaled,
        fiber: String(Math.round(nutrition.fiber * q)),
        servingSize: nutrition.servingSize || prev.servingSize,
        servingQty: q,
        mealItems: currentItems.map((item: any, index: number) => index === 0 ? {
          ...item,
          name: item.name || prev.name,
          quantity: nutrition.servingSize || prev.servingSize || item.quantity,
          ...scaled,
        } : item),
      };
    });
  };

  const changeServingQty = (qty: number) => {
    if (baseNutrition) {
      setMealForm(prev => {
        const scaled = {
          calories: String(Math.round(baseNutrition.calories * qty)),
          protein: String(Math.round(baseNutrition.protein * qty)),
          carbs: String(Math.round(baseNutrition.carbs * qty)),
          fat: String(Math.round(baseNutrition.fat * qty)),
        };
        const currentItems = prev.mealItems?.length ? prev.mealItems : [createMealItemRow()];
        return {
          ...prev,
          ...scaled,
          fiber: String(Math.round(baseNutrition.fiber * qty)),
          servingQty: qty,
          mealItems: currentItems.map((item: any, index: number) => index === 0 ? { ...item, ...scaled } : item),
        };
      });
    } else {
      // No base yet — just store the qty; user can still type macros manually
      setMealForm(prev => ({ ...prev, servingQty: qty }));
    }
  };

  // ── AI Nutrition Lookup ───────────────────────────────────────────────────
  // Fills fields IMMEDIATELY from built-in table (no network needed).
  // Then silently asks the server AI to refine if OpenAI key is configured.
  const lookupNutritionWithAI = async () => {
    if (!mealForm.name.trim()) {
      toast({ variant: 'destructive', description: 'Enter a meal name first.' });
      return;
    }
    setIsLookingUpNutrition(true);

    // Fill instantly from built-in database
    const clientResult = clientSideNutritionLookup(mealForm.name);
    applyNutrition(clientResult);
    toast({ description: '\u2728 Nutrition filled in \u2014 adjust any values as needed.' });
    setIsLookingUpNutrition(false);

    // Silently try the AI in background to refine accuracy (optional enhancement)
    try {
      const res = await fetch('/api/meal-planner/ai/nutrition-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mealName: mealForm.name, servingSize: mealForm.servingSize || undefined }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.calories === 'number' && data.calories > 0) {
          applyNutrition({ ...clientResult, ...data });
        }
      }
    } catch {
      // Silent fail — client-side data already showing, no action needed
    }
  };

  const loadAIRecipeSuggestions = async () => {
    setIsLoadingAiRecipes(true);
    setAiRecipes([]);
    try {
      const res = await fetch('/api/meal-planner/ai/recipe-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mealType: selectedMealSlot?.type,
          calorieGoal: nutritionGoals?.dailyCalorieGoal,
          count: 4,
        }),
      });
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setAiRecipes(data.recipes || []);
    } catch (err) {
      console.error(err);
      // Use fallback hardcoded recipes
      setAiRecipes([
        { name: 'High-Protein Chicken Bowl', calories: 520, protein: 45, carbs: 42, fat: 18, description: 'Grilled chicken with quinoa, roasted vegetables, and tahini dressing', prepTime: '25 min', difficulty: 'Easy', tags: ['High Protein'] },
        { name: 'Mediterranean Salmon', calories: 480, protein: 38, carbs: 35, fat: 22, description: 'Baked salmon with Greek salad and whole grain pita', prepTime: '20 min', difficulty: 'Medium', tags: ['Omega-3'] },
        { name: 'Turkey & Sweet Potato', calories: 450, protein: 42, carbs: 48, fat: 12, description: 'Lean ground turkey with roasted sweet potato and green beans', prepTime: '30 min', difficulty: 'Easy', tags: ['Low Fat'] },
      ]);
    } finally {
      setIsLoadingAiRecipes(false);
    }
  };

  const toggleMealHistoryFavorite = async (meal: any) => {
    await fetch('/api/meal-planner/history/favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ mealName: meal.name, isFavorite: !meal.isFavorite }),
    });
    fetchMealHistory();
  };

  const handleAddMealFromModal = () => {
    const normalizedMealItems = (mealForm.mealItems || [])
      .map((item: any) => ({
        id: item.id || `meal-item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: String(item.name || '').trim(),
        quantity: String(item.quantity || '').trim() || undefined,
        calories: Number(item.calories) || 0,
        protein: Number(item.protein) || 0,
        carbs: Number(item.carbs) || 0,
        fat: Number(item.fat) || 0,
        notes: String(item.notes || '').trim() || undefined,
      }))
      .filter((item: any) => item.name);

    if (!mealForm.name.trim()) {
      toast({ variant: 'destructive', description: 'Please enter a meal title.' });
      return;
    }

    if (normalizedMealItems.length === 0) {
      toast({ variant: 'destructive', description: 'Add at least one meal item/component.' });
      return;
    }

    const itemTotals = normalizedMealItems.reduce((acc: any, item: any) => ({
      calories: acc.calories + item.calories,
      protein: acc.protein + item.protein,
      carbs: acc.carbs + item.carbs,
      fat: acc.fat + item.fat,
    }), { calories: 0, protein: 0, carbs: 0, fat: 0 });
    const hasRecipeNutrition = Boolean(mealForm.sourceRecipeId) && (Number(mealForm.calories) > 0 || Number(mealForm.protein) > 0 || Number(mealForm.carbs) > 0 || Number(mealForm.fat) > 0);
    const mealTotals = hasRecipeNutrition ? {
      calories: Number(mealForm.calories) || 0,
      protein: Number(mealForm.protein) || 0,
      carbs: Number(mealForm.carbs) || 0,
      fat: Number(mealForm.fat) || 0,
    } : itemTotals;

    saveMealToSlot({
      name: mealForm.name.trim(),
      calories: mealTotals.calories,
      protein: mealTotals.protein,
      carbs: mealTotals.carbs,
      fat: mealTotals.fat,
      fiber: Number(mealForm.fiber) || 0,
      servingSize: normalizedMealItems.length === 1 ? (normalizedMealItems[0].quantity || mealForm.servingSize || '1 serving') : `${normalizedMealItems.length} items`,
      mealItems: normalizedMealItems,
      source: mealForm.sourceRecipeId ? 'recipe' : null,
      sourceRecipeId: mealForm.sourceRecipeId,
      sourceRecipeTitle: mealForm.sourceRecipeTitle,
      sourceRecipeImageUrl: mealForm.sourceRecipeImageUrl,
      sourceRecipeServings: mealForm.sourceRecipeServings,
      sourceRecipeUrl: mealForm.sourceRecipeUrl,
    });
    resetAddMealModalState();
  };

  const handleAddAIRecipe = (recipe: any) => {
    if (selectedMealSlot) {
      saveMealToSlot({ name: recipe.name, calories: recipe.calories, protein: recipe.protein, carbs: recipe.carbs, fat: recipe.fat });
    } else {
      toast({ description: `✅ ${recipe.name} saved!` });
    }
    setShowAIRecipeModal(false);
  };

  const {
    updatePrepSchedule,
    updatePrepNotes,
    togglePrepTask,
    togglePrepBlocker,
    updatePrepBlockerNote,
    resolvePrepGroceryBlockers,
    resolvePrepBlockersFromTrackedSuggestions,
    carryForwardUnfinishedPrepTasks,
    markPrepComplete,
    resetPrepCompletion,
    toggleGeneratedPrepTask,
  } = usePlannerPrepActions({
    prepSession,
    setPrepSession,
    getCurrentWeekAnchor,
    getPrepSessionStorageKeyForAnchor,
    normalizePrepSession,
    toast,
  });

  const PremiumUpgrade = () => (
    <div className="bg-gradient-to-r from-orange-500 via-red-500 to-pink-500 text-white rounded-xl shadow-2xl overflow-hidden">
      <div className="p-5 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-6">
          <div className="min-w-0">
            <div className="flex items-center mb-2">
              <Crown className="w-6 h-6 sm:w-8 sm:h-8 mr-2 sm:mr-3 shrink-0" />
              <h2 className="text-xl sm:text-3xl font-bold leading-tight">Nutrition Premium</h2>
            </div>
            <p className="text-orange-100 text-sm sm:text-lg">Unlock advanced meal planning & nutrition tracking</p>
          </div>
          <div className="sm:text-right shrink-0">
            <div className="text-sm text-orange-100">Paid upgrades unavailable</div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 mb-6">
          <FeatureItem icon={<CalendarDays />} text="Weekly & Monthly Meal Planning" />
          <FeatureItem icon={<ShoppingCart />} text="Auto-Generate Grocery Lists" />
          <FeatureItem icon={<BarChart3 />} text="Advanced Macro Tracking & Charts" />
          <FeatureItem icon={<Zap />} text="AI Recipe Suggestions" />
          <FeatureItem icon={<Clock />} text="Meal Prep Scheduling" />
          <FeatureItem icon={<Package />} text="Pantry Integration" />
          <FeatureItem icon={<ListChecks />} text="Shopping List by Aisle" />
          <FeatureItem icon={<Save />} text="Custom Meal Templates" />
          <FeatureItem icon={<TrendingUp />} text="Progress Analytics & Insights" />
          <FeatureItem icon={<Target />} text="Personalized Nutrition Goals" />
        </div>

        <div className="flex flex-col gap-3">
          <Button
            size="lg"
            variant={trialState === "eligible" ? "default" : "outline"}
            className="w-full bg-white text-orange-600 hover:bg-orange-50 font-semibold text-base sm:text-lg h-12 sm:h-14"
            disabled={!canStartNutritionTrial}
            onClick={startNutritionTrial}
          >
            {trialStarting ? "Starting trial…" : NUTRITION_TRIAL_COPY[trialState].label}
          </Button>
        </div>
        <p role="status" className="text-center text-sm text-orange-100 mt-4">
          {NUTRITION_TRIAL_COPY[trialState].description}
        </p>
      </div>
    </div>
  );

  const FeatureItem = ({ icon, text }) => (
    <div className="flex items-center gap-2 text-white min-w-0">
      <div className="w-5 h-5 shrink-0">{icon}</div>
      <span className="text-sm font-medium leading-snug">{text}</span>
    </div>
  );

  const calorieGoal = nutritionGoals?.dailyCalorieGoal || 2000;
  const macroGoals = nutritionGoals?.macroGoals || { protein: 150, carbs: 200, fat: 65 };
  const today = formatLocalDate(new Date());
  const caloriesCurrent = dailyNutrition?.calories || 0;
  const proteinCurrent = dailyNutrition?.protein || 0;
  const carbsCurrent = dailyNutrition?.carbs || 0;
  const fatCurrent = dailyNutrition?.fat || 0;
  const readinessViewModel = usePlannerReadiness({
    weeklyMeals,
    weekDays,
    mealTypes,
    groceryList,
    plannerGroceryState,
    prepSession,
    savingsReport,
  });
  const {
    plannedSlots,
    totalSlots,
    unplannedDays,
    plannerGrocerySuggestions,
    activePlannerGrocerySuggestions,
    pendingPlannerGrocerySuggestions,
    resolvedPlannerGrocerySuggestions,
    groceryPendingCount,
    groceryCompletedCount,
    groceryBuyItemCount,
    groceryListCreated,
    unplannedMealSlots,
    prepSessionPlanned,
    prepSessionCompleted,
    prepProgress,
    prepOrchestration,
    generatedPrepProgress,
    plannedBreakfasts,
    prepTasksCompleted,
    pantryIngredientsUsed,
    leftoverFriendlyMeals,
    prepActiveBlockersCount,
    prepOverloadReduction,
    blendedPrepProgress,
    prepRecommendationsAvailable,
    prepPlanMissing,
    prepGroceryBlockersCount,
    blockerItemSuggestions,
    blockerSuggestionResolution,
    blockerSuggestionConfidenceLabel,
    resolvedTrackedSuggestionNames,
    canResolvePrepGroceryBlockersFromSuggestions,
    prepResolvedViaTrackedSuggestions,
    prepCarryoverCount,
    prepExecutionState,
    prepReadyForWeek,
    weekReadyNow,
    canResolvePrepGroceryBlockers,
    normalizedSavingsReport,
  } = readinessViewModel;

  useEffect(() => {
    if (!canResolvePrepGroceryBlockers && !canResolvePrepGroceryBlockersFromSuggestions) {
      return;
    }

    setPrepSession((prev) => {
      const hasActiveLinkedBlocker = prev.blockers.some(
        (blocker) => blocker.active && GROCERY_LINKED_PREP_BLOCKER_IDS.includes(blocker.id),
      );

      if (!hasActiveLinkedBlocker) {
        return prev;
      }

      return {
        ...prev,
        blockers: prev.blockers.map((blocker) => (
          GROCERY_LINKED_PREP_BLOCKER_IDS.includes(blocker.id)
            ? { ...blocker, active: false }
            : blocker
        )),
      };
    });
  }, [canResolvePrepGroceryBlockers, canResolvePrepGroceryBlockersFromSuggestions]);

  const analyticsViewModel = usePlannerAnalytics({
    weeklyMeals,
    weekDays,
    mealTypes,
    calorieGoal,
    macroGoals,
    hydrationPct,
    bodyMetricSummary,
  });
  const {
    weeklyNutritionData,
    hasWeeklyNutritionData,
    weeklyNutritionInsights,
    weeklyMacroTotals,
    macroDistributionData,
    metricsTrendData,
    weeklyTotals,
    activeDays,
    avgCalories,
    avgProtein,
    calorieGoalHitDays,
    proteinGoalHitDays,
    weeklyMealsCount,
    latestBodyMetric,
    bodyWeightDelta,
  } = analyticsViewModel;
  void weeklyMacroTotals;
  void weeklyTotals;
  void activeDays;

  const focusPlannerDay = (day: string) => {
    setActiveTab('planner');
    setSelectedDate(getDateForWeekday(day));
  };

  const activeFixItSlotSignals = useMemo(() => buildFixItSlotSignals({
    activeFixItTarget,
    mealTypes: mealTypes as string[],
    weeklyMeals,
  }), [activeFixItTarget?.targetDay, mealTypes, weeklyMeals]);

  const {
    weeklyNutritionFixActions,
    handleQueueCompleteDetails,
    handleQueueSkipCurrent,
    handleQueueSnoozeCurrent,
    handleQueueRevisitSnoozed,
    handleQueueRevisitSkipped,
    activeFixItSkippedReasonSummary,
    activeFixItSlotRecommendations,
  } = usePlannerFixItActions({
    activeFixItTarget,
    setActiveFixItTarget,
    weeklyNutritionInsights,
    weeklyNutritionData,
    activeFixItSlotSignals,
    calorieGoal,
    fixItDetailsQueueSkippedKeys,
    fixItDetailsQueueSkipReasonByKey,
    setFixItDetailsQueueSkippedKeys,
    setFixItDetailsQueueSkipReasonByKey,
    setFixItDetailsQueuePendingSkipReason,
    setFixItDetailsQueueDone,
    setFixItDetailsQueueSnoozedByKey,
    getDateForWeekday,
    focusPlannerDay,
    handleAddMeal,
    handleAIRecipe,
    setActiveTab,
  });

  const activeFixItDataCompleteness = useMemo<FixItDataCompletenessChipState | null>(() => buildFixItDataCompleteness({
    activeFixItTarget,
    activeFixItSlotSignals,
    mealTypes: mealTypes as string[],
    weeklyMeals,
  }), [activeFixItSlotSignals, activeFixItTarget?.issueType, activeFixItTarget?.targetDay, mealTypes, weeklyMeals]);

  const activeFixItProgressMiniState = useMemo<FixItProgressMiniState | null>(() => buildFixItProgressMiniState({
    activeFixItTarget,
    activeFixItSlotSignals,
    calorieGoal,
    macroGoals,
    mealTypes: mealTypes as string[],
    weeklyMeals,
  }), [activeFixItSlotSignals, activeFixItTarget, calorieGoal, macroGoals.protein, mealTypes, weeklyMeals]);

  const activeFixItDayCompletion = useMemo<FixItDayCompletionState | null>(() => buildFixItDayCompletion({
    activeFixItTarget,
    activeFixItSlotSignals,
    calorieGoal,
    macroGoals,
    mealTypes: mealTypes as string[],
    weeklyMeals,
  }), [activeFixItSlotSignals, activeFixItTarget?.targetDay, calorieGoal, macroGoals.protein, mealTypes, weeklyMeals]);

  const activeFixItBaselineKey = activeFixItTarget
    ? `${activeFixItTarget.issueType}:${activeFixItTarget.targetDay ?? ''}:${activeFixItTarget.targetDate ?? ''}`
    : null;

  useEffect(() => {
    if (!activeFixItBaselineKey) {
      setActiveFixItResolvedBaseline(null);
      return;
    }
    setActiveFixItResolvedBaseline(activeFixItDayCompletion?.resolvedIssues ?? null);
  }, [activeFixItBaselineKey]);

  const activeFixItCompletionDeltaText = useMemo<string | null>(() => {
    if (!activeFixItDayCompletion || activeFixItResolvedBaseline === null) return null;
    const delta = activeFixItDayCompletion.resolvedIssues - activeFixItResolvedBaseline;
    if (delta > 0) return `+${delta} resolved since opening Fix It`;
    if (delta < 0) return `${Math.abs(delta)} new issues appeared`;
    return 'No change yet';
  }, [activeFixItDayCompletion, activeFixItResolvedBaseline]);

  const activeFixItCompletionTrendChip = useMemo<FixItCompletionTrendChipState | null>(() => {
    if (!activeFixItDayCompletion || activeFixItResolvedBaseline === null) return null;
    const delta = activeFixItDayCompletion.resolvedIssues - activeFixItResolvedBaseline;
    if (delta > 0) {
      return {
        label: 'Improving',
        className: 'border border-emerald-300 bg-emerald-100 text-emerald-800',
      };
    }
    if (delta < 0) {
      return {
        label: 'Needs attention',
        className: 'border border-rose-300 bg-rose-100 text-rose-800',
      };
    }
    return {
      label: 'No change',
      className: 'border border-slate-300 bg-slate-100 text-slate-700',
    };
  }, [activeFixItDayCompletion, activeFixItResolvedBaseline]);

  const activeFixItTrendReasonText = useMemo<string | null>(() => {
    if (!activeFixItTarget?.issueType || !activeFixItDayCompletion || activeFixItResolvedBaseline === null) return null;
    const delta = activeFixItDayCompletion.resolvedIssues - activeFixItResolvedBaseline;

    if (activeFixItTarget.issueType === 'missing-meals') {
      if (delta > 0) return 'You filled empty meal slots.';
      if (delta < 0) return 'New empty meal slots appeared.';
      return 'No changes to meal coverage.';
    }

    if (activeFixItTarget.issueType === 'missing-details') {
      if (delta > 0) return 'You completed missing nutrition details.';
      if (delta < 0) return 'More meals are missing details.';
      return 'No changes to nutrition details.';
    }

    if (activeFixItTarget.issueType === 'low-protein') {
      if (delta > 0) return 'Protein is closer to your target.';
      if (delta < 0) return 'Protein dropped further from target.';
      return 'No change in protein levels.';
    }

    if (activeFixItTarget.issueType === 'calorie-balance') {
      if (delta > 0) return 'Calories are more balanced.';
      if (delta < 0) return 'Calories moved further from target range.';
      return 'No change in calorie balance.';
    }

    return null;
  }, [activeFixItDayCompletion, activeFixItResolvedBaseline, activeFixItTarget?.issueType]);

  const activeFixItUnresolvedHint = useMemo<string | null>(() => {
    if (!activeFixItTarget || !activeFixItTarget.targetDay || !activeFixItProgressMiniState) return null;
    if (activeFixItProgressMiniState.unresolvedCount <= 0) return null;

    if (activeFixItTarget.issueType === 'missing-meals') {
      const emptySlots = activeFixItSlotSignals.filter((slot) => !slot.hasMeals);
      if (emptySlots.length === 0) return 'Some meal slots are still empty.';
      const labels = emptySlots.map((slot) => slot.mealTypeLabel);
      if (labels.length === 1) return `${labels[0]} is still empty.`;
      if (labels.length === 2) return `${labels[0]} and ${labels[1]} are still empty.`;
      return `${labels[0]}, ${labels[1]}, and ${labels.length - 2} other slots are still empty.`;
    }

    if (activeFixItTarget.issueType === 'low-protein') {
      const dayProtein = activeFixItSlotSignals.reduce((sum, slot) => sum + slot.protein, 0);
      const proteinGap = Math.max(0, Math.ceil(macroGoals.protein - dayProtein));
      if (proteinGap <= 0) return null;
      if (macroGoals.protein <= 0) return 'Protein is still below target.';
      return `Protein is still ${proteinGap}g below target.`;
    }

    if (activeFixItTarget.issueType === 'missing-details') {
      const firstMissingDetailsSlot = activeFixItSlotSignals.find((slot) => slot.missingDetails);
      if (firstMissingDetailsSlot) {
        return `${firstMissingDetailsSlot.mealTypeLabel} is missing calories or protein.`;
      }
      const firstEmptySlot = activeFixItSlotSignals.find((slot) => !slot.hasMeals);
      if (firstEmptySlot) {
        return `${firstEmptySlot.mealTypeLabel} is still empty.`;
      }
      return 'Some meals are still missing calories or protein.';
    }

    if (activeFixItTarget.issueType === 'calorie-balance') {
      if (calorieGoal <= 0) return 'This day is still outside your calorie range.';
      const dayTotals = calculateTodayNutritionTotals(weeklyMeals, activeFixItTarget.targetDay);
      const lowerBound = calorieGoal * 0.9;
      const upperBound = calorieGoal * 1.1;
      if (dayTotals.calories < lowerBound || dayTotals.calories > upperBound) {
        return 'This day is still outside the target calorie range.';
      }
    }

    return null;
  }, [activeFixItProgressMiniState, activeFixItSlotSignals, activeFixItTarget, calorieGoal, macroGoals.protein, weeklyMeals]);

  const activeFixItConfidenceQuickAction = useMemo<FixItConfidenceQuickAction | null>(() => {
    if (!activeFixItTarget || !activeFixItDataCompleteness) return null;
    if (activeFixItDataCompleteness.tone === 'success') return null;

    const targetDay = activeFixItTarget.targetDay;
    const firstMissingDetailsSlot = activeFixItSlotSignals.find((slot) => slot.missingDetails);
    const firstEmptySlot = activeFixItSlotSignals.find((slot) => !slot.hasMeals);
    const firstAffectedSlot = firstMissingDetailsSlot || firstEmptySlot;

    if (!targetDay) {
      return {
        label: 'Fill missing nutrition fields first',
        detail: 'Open Planner to complete missing meal details before applying deeper guidance.',
        onClick: () => setActiveTab('planner'),
      };
    }

    if (firstAffectedSlot) {
      return {
        label: `Complete ${firstAffectedSlot.mealTypeLabel} details`,
        detail: 'Focus this day and add a meal with calories + protein to improve confidence.',
        onClick: () => {
          focusPlannerDay(targetDay);
          handleAddMeal(targetDay, firstAffectedSlot.mealTypeLabel);
        },
      };
    }

    return {
      label: 'Review Planner details',
      detail: 'Go to Planner to complete missing fields before following deeper guidance.',
      onClick: () => setActiveTab('planner'),
    };
  }, [activeFixItDataCompleteness, activeFixItSlotSignals, activeFixItTarget]);

  useEffect(() => {
    setFixItDetailsQueueSkippedKeys([]);
    setFixItDetailsQueueSkipReasonByKey({});
    setFixItDetailsQueuePendingSkipReason(DEFAULT_FIX_IT_DETAILS_QUEUE_SKIP_REASON);
    setFixItDetailsQueueDone(false);
    setFixItDetailsQueueSnoozedByKey({});
  }, [activeFixItTarget?.issueType, activeFixItTarget?.targetDay, activeFixItTarget?.targetDate]);

  const activeFixItDetailsQueue = useMemo<FixItDetailsQueueState | null>(() => {
    if (!activeFixItTarget?.targetDay) return null;

    const queueSlots = activeFixItSlotSignals
      .filter((slot) => slot.missingDetails || !slot.hasMeals)
      .map((slot) => {
        let priority = 4;
        let reasonHint = 'This slot is empty, so details cannot be completed yet.';

        if (slot.hasMeals && slot.missingProtein) {
          priority = 1;
          reasonHint = 'Protein is missing here.';
        } else if (slot.hasMeals && slot.missingCalories) {
          priority = 2;
          reasonHint = 'Calories are missing here.';
        } else if (slot.hasMeals && slot.missingDetails) {
          priority = 3;
          reasonHint = 'This slot has food but incomplete details.';
        }

        return {
          key: `${activeFixItTarget.targetDay}-${slot.mealType}`,
          mealType: slot.mealType,
          mealTypeLabel: slot.mealTypeLabel,
          priority,
          reasonHint,
        };
      })
      .sort((a, b) => a.priority - b.priority);

    if (queueSlots.length <= 0) {
      return {
        totalMissingCount: 0,
        remainingCount: 0,
        skippedCount: 0,
        completed: true,
        currentSlot: null,
      };
    }

    const remainingSlots = queueSlots.filter((slot) => !fixItDetailsQueueSkippedKeys.includes(slot.key) && !fixItDetailsQueueSnoozedByKey[slot.key]);

    return {
      totalMissingCount: queueSlots.length,
      remainingCount: remainingSlots.length,
      skippedCount: fixItDetailsQueueSkippedKeys.filter((slotKey) => queueSlots.some((slot) => slot.key === slotKey)).length,
      snoozedCount: Object.keys(fixItDetailsQueueSnoozedByKey).filter((slotKey) => queueSlots.some((slot) => slot.key === slotKey)).length,
      completed: remainingSlots.length <= 0,
      currentSlot: remainingSlots[0] ?? null,
    };
  }, [activeFixItSlotSignals, activeFixItTarget?.targetDay, fixItDetailsQueueSkippedKeys, fixItDetailsQueueSnoozedByKey]);

  const dashboardViewModel = usePlannerDashboard({
    caloriesCurrent,
    proteinCurrent,
    carbsCurrent,
    fatCurrent,
    calorieGoal,
    macroGoals,
    shareVisibility,
    weekRange,
    weekAnchor: getCurrentWeekAnchor(),
    sharePublicToken,
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    plannedSlots,
    totalSlots,
    weeklyMealsCount,
    weekReadyNow,
    groceryCompletedCount,
    groceryBuyItemCount,
    prepProgress,
    prepTasksCompletedCount: prepSession.tasks.filter((task) => task.done).length,
    prepTasksCount: prepSession.tasks.length,
    prepActiveBlockersCount,
    avgCalories,
    avgProtein,
    proteinGoalHitDays,
    calorieGoalHitDays,
    water,
    hydrationPct,
    latestBodyMetric,
    bodyWeightDelta,
  });
  const {
    calorieProgress,
    remainingCalories,
    visibilitySummaryLabel,
    weeklyShareSummaryText,
    weekLabel,
    publicShareUrl,
    computedInsightSummaries,
  } = dashboardViewModel;

  const {
    copyWeeklyShareSummary,
    shareWeeklySummary,
    copyWeeklyPublicShareLink,
  } = usePlannerShareActions({
    weeklyShareSummaryText,
    weekLabel,
    publicShareUrl,
    toast,
  });

  const computedInsights = computedInsightSummaries.map((insight) => ({
    ...insight,
    icon: insight.kind === 'calories'
      ? <Flame className="w-6 h-6 text-orange-500" />
      : insight.kind === 'protein'
        ? <Target className="w-6 h-6 text-blue-500" />
        : <Droplets className="w-6 h-6 text-cyan-500" />,
  }));

  const campaigns = usePlannerCampaigns({
    weeklyMeals,
    mealTypes,
    weekDays,
    calorieGoal,
    macroGoals,
    water,
    groceryPendingCount,
    groceryCompletedCount,
    groceryBuyItemCount,
    activePlannerGrocerySuggestions,
    normalizedSavingsReport,
    groceryList,
    prepSessionPlanned,
    prepSessionCompleted,
    blendedPrepProgress,
    prepActiveBlockersCount,
    prepCarryoverCount,
    prepOrchestration,
    weekReadyNow,
    prepReadyForWeek,
    streak,
    plannedBreakfasts,
    prepTasksCompleted,
    prepOverloadReduction,
    leftoverFriendlyMeals,
    proteinGoalHitDays,
    pantryIngredientsUsed,
    userId: user?.id,
    dismissedCoachInsightIds,
  });
  const {
    nutritionCoachAnalysis,
    plannerMealCount,
    cadenceConsistency,
    stabilizationReadiness,
    activeCampaignProgress,
    visibleCoachInsights,
    activeCampaignId,
    lastActivatedCampaignId,
    activateCampaign,
    clearCampaign,
    campaignActionPending,
    campaignActionError,
  } = campaigns;
  void plannerMealCount;
  void cadenceConsistency;
  void stabilizationReadiness;
  const handleDismissCoachInsight = (insightId: string) => {
    setDismissedCoachInsightIds((prev) => prev.includes(insightId) ? prev : [...prev, insightId]);
  };
  const handleRestoreCoachInsights = () => setDismissedCoachInsightIds([]);

  const calculateGoals = () => {
    const weightKg = calcForm.weightUnit === 'kg' ? Number(calcForm.weight) : Number(calcForm.weight) * 0.453592;
    const weightLbs = calcForm.weightUnit === 'lbs' ? Number(calcForm.weight) : Number(calcForm.weight) * 2.20462;
    const heightCm = calcForm.heightUnit === 'cm'
      ? Number(calcForm.cm)
      : (Number(calcForm.feet) * 12 + Number(calcForm.inches)) * 2.54;
    const age = Number(calcForm.age);

    const bmr = calcForm.gender === 'male'
      ? 10 * weightKg + 6.25 * heightCm - 5 * age + 5
      : 10 * weightKg + 6.25 * heightCm - 5 * age - 161;

    const activityMap: Record<string, number> = {
      sedentary: 1.2,
      'lightly active': 1.375,
      'moderately active': 1.55,
      'very active': 1.725,
      'extra active': 1.9,
    };

    const tdee = bmr * (activityMap[calcForm.activity] || 1.55);
    const targetCalories = calcForm.goal === 'lose weight'
      ? tdee - 500
      : calcForm.goal === 'gain muscle'
        ? tdee + 300
        : tdee;
    const protein = calcForm.goal === 'lose weight' ? weightLbs * 0.8 : weightLbs;
    const carbs = (targetCalories * 0.4) / 4;
    const fat = (targetCalories * 0.3) / 9;

    setCalcResult({
      dailyCalorieGoal: Math.round(targetCalories),
      macroGoals: {
        protein: Math.round(protein),
        carbs: Math.round(carbs),
        fat: Math.round(fat),
      },
    });
  };

  const saveCalculatedGoals = async () => {
    if (!calcResult) return;
    try {
      const response = await fetch('/api/meal-planner/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(calcResult),
      });
      if (!response.ok) throw new Error('failed');
      setNutritionGoals(calcResult);
      setShowCalcModal(false);
      toast({ description: '✅ Goals updated' });
    } catch {
      toast({ variant: 'destructive', description: 'Failed to save goals' });
    }
  };

  if (!isPremium) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-orange-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="text-center mb-12">
            <h1 className="text-5xl font-bold text-gray-900 mb-4">Nutrition & Meal Planning</h1>
            <p className="text-xl text-gray-600">Take control of your health with intelligent meal planning</p>
          </div>

          <div className="mb-12">
            <PremiumUpgrade />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mb-12">
            <Card>
              <CardHeader>
                <div className="w-12 h-12 bg-orange-100 rounded-full flex items-center justify-center mb-4">
                  <Calendar className="w-6 h-6 text-orange-600" />
                </div>
                <CardTitle>Smart Meal Planning</CardTitle>
                <CardDescription>Plan your weekly meals with drag-and-drop simplicity</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm text-gray-600">
                  <li>• Visual weekly/monthly calendar</li>
                  <li>• Recipe integration</li>
                  <li>• Meal templates</li>
                  <li>• Batch cooking planner</li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mb-4">
                  <BarChart3 className="w-6 h-6 text-green-600" />
                </div>
                <CardTitle>Nutrition Tracking</CardTitle>
                <CardDescription>Track macros and hit your goals consistently</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm text-gray-600">
                  <li>• Real-time macro tracking</li>
                  <li>• Visual progress charts</li>
                  <li>• Goal recommendations</li>
                  <li>• Weekly analytics</li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center mb-4">
                  <ShoppingCart className="w-6 h-6 text-blue-600" />
                </div>
                <CardTitle>Grocery Lists</CardTitle>
                <CardDescription>Auto-generate shopping lists from your meal plan</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm text-gray-600">
                  <li>• One-click generation</li>
                  <li>• Organized by aisle</li>
                  <li>• Pantry integration</li>
                  <li>• Share with family</li>
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card className="bg-gradient-to-br from-purple-50 to-pink-50 border-purple-200">
            <CardHeader className="text-center">
              <CardTitle className="text-2xl">Still Not Sure?</CardTitle>
              <CardDescription className="text-base">See what our users are saying</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Testimonial
                  name="Sarah M."
                  text="Game changer for meal prep! Saved me hours every week."
                  rating={5}
                />
                <Testimonial
                  name="Mike R."
                  text="Hit my protein goals consistently for the first time ever."
                  rating={5}
                />
                <Testimonial
                  name="Jessica L."
                  text="The grocery list feature alone is worth the subscription."
                  rating={5}
                />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // Premium User View
  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2">Nutrition & Meal Planning</h1>
            <p className="text-gray-600">Plan smarter, eat better, reach your goals</p>
            <p className="text-sm text-orange-600 mt-1 font-medium">
              <Flame className="w-4 h-4 inline mr-1" />
              {streak.currentStreak > 0 ? `🔥 ${streak.currentStreak} day streak` : 'Start your streak today.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge variant="secondary" className="bg-orange-100 text-orange-800 px-3 py-1 whitespace-nowrap">
              <Crown className="w-4 h-4 mr-1 inline" />
              Premium Active
            </Badge>
            <Button variant="outline" size="sm" onClick={() => window.location.href = '/settings'}>
              <Settings className="w-4 h-4 mr-2" />
              Settings
            </Button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="mb-8 h-auto w-full flex flex-wrap gap-2">
            <TabsTrigger value="planner" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Calendar className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Planner</span>
            </TabsTrigger>
            <TabsTrigger value="nutrition" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Target className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Nutrition</span>
            </TabsTrigger>
            <TabsTrigger value="body" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Scale className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Body</span>
            </TabsTrigger>
            <TabsTrigger value="grocery" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <ShoppingCart className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Grocery</span>
            </TabsTrigger>
            <TabsTrigger value="prep" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Clock className="w-4 h-4" />
              <span className="text-xs sm:text-sm hidden sm:inline">Meal Prep</span>
              <span className="text-xs sm:hidden">Prep</span>
            </TabsTrigger>
            <TabsTrigger value="analytics" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <BarChart3 className="w-4 h-4" />
              <span className="text-xs sm:text-sm hidden sm:inline">Analytics</span>
              <span className="text-xs sm:hidden">Stats</span>
            </TabsTrigger>
            <TabsTrigger value="advanced" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Sparkles className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Advanced</span>
            </TabsTrigger>
            <TabsTrigger value="tools" className="flex-col sm:flex-row gap-1 sm:gap-2 py-3">
              <Ruler className="w-4 h-4" />
              <span className="text-xs sm:text-sm">Tools</span>
            </TabsTrigger>
          </TabsList>

          {/* Meal Planner Tab */}
          <TabsContent value="planner">
            <div className="space-y-6">
              {pendingTemplateBridgePreview ? (
                <Card className="border-orange-200 bg-orange-50/60">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-orange-900">
                      <AlertCircle className="w-5 h-5" />
                      Confirm template apply
                    </CardTitle>
                    <CardDescription className="text-orange-900/80">
                      Review the impact before applying this bridged template to your planner week.
                    </CardDescription>
                    <div>
                      <Badge variant="outline" className={`mt-2 ${pendingTemplateImpactBadge.className}`}>
                        {pendingTemplateImpactBadge.label}
                      </Badge>
                      <p className="mt-1 text-xs text-orange-900/80">{pendingTemplateAppendParityLine}</p>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="rounded-lg border border-orange-200 bg-white p-3">
                        <p className="text-xs text-gray-500 uppercase tracking-wide">Target week</p>
                        <p className="text-sm font-semibold text-gray-900 mt-1">
                          Week of {pendingTemplateBridgePreview.targetWeekStart || selectedDate}
                        </p>
                      </div>
                      <div className="rounded-lg border border-orange-200 bg-white p-3">
                        <p className="text-xs text-gray-500 uppercase tracking-wide">Current meals</p>
                        <p className="text-sm font-semibold text-gray-900 mt-1">{pendingTemplateCurrentWeekMealsCount} planned meals</p>
                      </div>
                      <div className="rounded-lg border border-orange-200 bg-white p-3">
                        <p className="text-xs text-gray-500 uppercase tracking-wide">Template meals</p>
                        <p className="text-sm font-semibold text-gray-900 mt-1">{pendingTemplateMealsCount} meals in template</p>
                      </div>
                    </div>
                    <div className="rounded-lg border border-orange-200 bg-white p-3">
                      <p className="text-xs text-gray-500 uppercase tracking-wide">Merge mode</p>
                      <div className="mt-2 inline-flex rounded-md border border-orange-200 bg-orange-100/50 p-1">
                        <button
                          type="button"
                          className={`px-3 py-1 text-xs font-medium rounded ${pendingTemplateBridgePreview.mergeMode === 'replace' ? 'bg-white text-orange-800 shadow-sm' : 'text-orange-700/80'}`}
                          onClick={() => setPendingTemplateBridgePreview((prev) => (prev ? { ...prev, mergeMode: 'replace' } : prev))}
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          className={`px-3 py-1 text-xs font-medium rounded ${pendingTemplateBridgePreview.mergeMode === 'append' ? 'bg-white text-orange-800 shadow-sm' : 'text-orange-700/80'}`}
                          onClick={() => setPendingTemplateBridgePreview((prev) => (prev ? { ...prev, mergeMode: 'append' } : prev))}
                        >
                          Append
                        </button>
                      </div>
                    </div>
                    {pendingTemplateBridgePreview.mergeMode === 'append' ? (
                      <p className="text-sm text-gray-700">
                        Append mode keeps existing meals and only fills empty slots. Estimated meals added: <span className="font-semibold text-emerald-700">{pendingTemplateAppendAddedMeals}</span>.
                      </p>
                    ) : (
                      <p className="text-sm text-gray-700">
                        Applying <span className="font-medium">"{pendingTemplateBridgePreview.templateName}"</span> will replace meals currently planned for this week.
                      </p>
                    )}
                    {pendingTemplateSlotDiffPreview.length > 0 ? (
                      <div className="rounded-lg border border-orange-200 bg-white p-3">
                        <p className="text-xs text-gray-500 uppercase tracking-wide mb-2">Slot-level pre-apply diff</p>
                        <div className="space-y-1.5">
                          {pendingTemplateSlotDiffPreview.slice(0, 10).map((slot) => (
                            <div key={slot.key} className="flex items-center justify-between text-xs">
                              <span className="text-gray-700">
                                {slot.day} • {slot.mealType}
                              </span>
                              <span
                                className={`font-medium ${
                                  slot.status === 'replace'
                                    ? 'text-amber-700'
                                    : slot.status === 'add'
                                      ? 'text-emerald-700'
                                      : slot.status === 'skip-existing'
                                        ? 'text-sky-700'
                                        : 'text-gray-500'
                                }`}
                              >
                                {slot.status === 'replace'
                                  ? `Replace ${slot.currentCount} → ${slot.templateCount}`
                                  : slot.status === 'add'
                                    ? `Add ${slot.templateCount}`
                                    : slot.status === 'skip-existing'
                                      ? `Keep current (${slot.currentCount})`
                                      : 'No change'}
                              </span>
                            </div>
                          ))}
                        </div>
                        {pendingTemplateSlotDiffPreview.length > 10 ? (
                          <p className="mt-2 text-[11px] text-gray-500">Showing 10 of {pendingTemplateSlotDiffPreview.length} template-filled slots.</p>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={handleApplyPendingTemplateBridge} className="bg-orange-600 hover:bg-orange-700">
                        Apply Template
                      </Button>
                      <Button variant="outline" onClick={handleCancelPendingTemplateBridge}>
                        Cancel
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : null}
              {recentPinnedTemplates.length > 0 ? (
                <Card className="border-indigo-200 bg-indigo-50/40">
                  <CardHeader>
                    <CardTitle className="text-base text-indigo-900">Recently used pinned templates</CardTitle>
                    <CardDescription className="text-indigo-900/80">
                      Reuse your latest pinned templates quickly. “Use” opens the same pre-apply preview before anything changes.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {recentPinnedTemplates.map((template) => (
                      <div key={template.templateName} className="rounded-lg border border-indigo-200 bg-white p-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-gray-900">{template.templateName}</p>
                          <p className="text-xs text-gray-500">
                            Last used {formatRecentTemplateDate(template.lastUsedAt)} • Default {template.mergeMode === 'append' ? 'Append' : 'Replace'} mode
                          </p>
                          <p className="mt-1 text-xs text-indigo-800/90">
                            Last result: {template.lastAppliedSummary || 'No recent apply result recorded yet'}
                          </p>
                          <div className="mt-2 inline-flex rounded-md border border-indigo-200 bg-indigo-50 p-1">
                            <button
                              type="button"
                              className={`px-2 py-1 text-[11px] font-medium rounded ${template.mergeMode === 'replace' ? 'bg-white text-indigo-800 shadow-sm' : 'text-indigo-700/80'}`}
                              onClick={() => handleChangeRecentPinnedTemplateMergePreference(template.templateName, 'replace')}
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              className={`px-2 py-1 text-[11px] font-medium rounded ${template.mergeMode === 'append' ? 'bg-white text-indigo-800 shadow-sm' : 'text-indigo-700/80'}`}
                              onClick={() => handleChangeRecentPinnedTemplateMergePreference(template.templateName, 'append')}
                            >
                              Append
                            </button>
                          </div>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => handleUseRecentPinnedTemplate(template.templateName)}>
                          Use
                        </Button>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ) : null}
              <Card className="border-emerald-200 bg-emerald-50/40">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-emerald-900">
                    <Sparkles className="w-5 h-5 text-emerald-600" />
                    Weekly Nutrition Insights
                  </CardTitle>
                  <CardDescription className="text-emerald-900/80">
                    Lightweight quality signals based on this week&apos;s planned meals.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  <ul className="space-y-1.5">
                    {weeklyNutritionInsights.insights.map((insight) => (
                      <li key={insight} className="flex items-start gap-2 text-sm text-gray-700">
                        <span className="mt-0.5">•</span>
                        <span>{insight}</span>
                      </li>
                    ))}
                  </ul>
                  {weeklyNutritionInsights.looksBalanced ? (
                    <div className="rounded-md border border-emerald-200 bg-white px-3 py-2 text-sm font-medium text-emerald-700">
                      Balanced week 👍
                    </div>
                  ) : null}
                  {weeklyNutritionFixActions.length > 0 ? (
                    <div className="rounded-md border border-emerald-200/70 bg-white px-3 py-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Fix It</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {weeklyNutritionFixActions.map((action) => (
                          <Button
                            key={action.key}
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                            onClick={action.onClick}
                          >
                            {action.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {activeFixItTarget ? (
                    <div className="rounded-md border border-orange-200 bg-orange-50/70 px-3 py-3 space-y-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">Fix It Guidance</p>
                          {activeFixItDataCompleteness ? (
                            <Badge
                              className={
                                activeFixItDataCompleteness.tone === 'success'
                                  ? 'border border-emerald-300 bg-emerald-100 text-emerald-800'
                                  : activeFixItDataCompleteness.tone === 'warning'
                                    ? 'border border-orange-300 bg-orange-100 text-orange-900'
                                    : 'border border-slate-300 bg-slate-100 text-slate-700'
                              }
                            >
                              {activeFixItDataCompleteness.label}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm font-medium text-orange-900">
                          {activeFixItTarget.targetDay
                            ? `${activeFixItTarget.targetDay} (${activeFixItTarget.targetDate})`
                            : 'Weekly nutrition target'}
                        </p>
                        <p className="mt-1 text-sm text-gray-700">{activeFixItTarget.reason}</p>
                        <p className="mt-1 text-sm text-gray-700">{activeFixItTarget.suggestedNextStep}</p>
                        {activeFixItDataCompleteness ? (
                          <p className="mt-1 text-xs text-gray-600">{activeFixItDataCompleteness.detail}</p>
                        ) : null}
                      </div>
                      <div className="space-y-2 border-t border-orange-200/70 pt-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">Progress & completion</p>
                        {activeFixItProgressMiniState ? (
                          <div className={`rounded-md border px-3 py-2 text-sm ${
                            activeFixItProgressMiniState.tone === 'success'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : activeFixItProgressMiniState.tone === 'warning'
                                ? 'border-orange-200 bg-white/90 text-orange-900'
                                : 'border-orange-200/80 bg-white/90 text-gray-700'
                          }`}>
                            <p className="text-xs font-semibold uppercase tracking-wide">Progress</p>
                            <p className="mt-1 font-medium">{activeFixItProgressMiniState.message}</p>
                          </div>
                        ) : null}
                        {activeFixItDayCompletion ? (
                          <div className={`rounded-md border px-3 py-2 text-sm ${
                            activeFixItDayCompletion.allResolved
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-orange-200 bg-white/90 text-orange-900'
                          }`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-xs font-semibold uppercase tracking-wide">Day completion</p>
                              {activeFixItCompletionTrendChip ? (
                                <Badge className={activeFixItCompletionTrendChip.className}>
                                  {activeFixItCompletionTrendChip.label}
                                </Badge>
                              ) : null}
                            </div>
                            <p className="mt-1 font-medium">
                              {activeFixItDayCompletion.allResolved
                                ? 'All issues resolved ✅'
                                : `${activeFixItDayCompletion.resolvedIssues} of ${activeFixItDayCompletion.totalIssues} issues resolved`}
                            </p>
                            {activeFixItDayCompletion.allResolved ? (
                              <p className="mt-1 text-xs text-emerald-700">Nice — this day looks balanced 👍</p>
                            ) : (
                              <p className="mt-1 text-xs text-gray-600">{activeFixItDayCompletion.remainingIssues} remaining for today.</p>
                            )}
                            {activeFixItCompletionDeltaText ? (
                              <p className="mt-1 text-xs text-gray-600">{activeFixItCompletionDeltaText}</p>
                            ) : null}
                            {activeFixItTrendReasonText ? (
                              <p className="mt-1 text-xs text-gray-500">{activeFixItTrendReasonText}</p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      {activeFixItConfidenceQuickAction ? (
                        <div className="rounded-md border border-orange-200/80 bg-white/90 px-3 py-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">
                            Confidence Quick Action
                          </p>
                          <p className="mt-1 text-sm text-gray-700">{activeFixItConfidenceQuickAction.detail}</p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="mt-2 border-orange-300 text-orange-900 hover:bg-orange-100"
                            onClick={activeFixItConfidenceQuickAction.onClick}
                          >
                            {activeFixItConfidenceQuickAction.label}
                          </Button>
                        </div>
                      ) : null}
                      {activeFixItTarget?.issueType === 'missing-details' && activeFixItDetailsQueue && !fixItDetailsQueueDone ? (
                        <div className={`rounded-md border px-3 py-2 ${
                          activeFixItDetailsQueue.completed
                            ? 'border-emerald-200 bg-emerald-50/80'
                            : 'border-orange-200/80 bg-white/90'
                        }`}>
                          <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">
                            Details Completion Queue
                          </p>
                          {activeFixItDetailsQueue.completed ? (
                            <>
                              <p className="mt-1 text-sm text-emerald-800">
                                {activeFixItDetailsQueue.skippedCount > 0
                                  ? `You skipped ${activeFixItDetailsQueue.skippedCount} ${activeFixItDetailsQueue.skippedCount === 1 ? 'item' : 'items'} for later.`
                                  : activeFixItDetailsQueue.snoozedCount && activeFixItDetailsQueue.snoozedCount > 0
                                    ? `You snoozed ${activeFixItDetailsQueue.snoozedCount} ${activeFixItDetailsQueue.snoozedCount === 1 ? 'item' : 'items'} for later.`
                                    : 'All detail gaps for this Fix It day are cleared.'}
                              </p>
                              {activeFixItSkippedReasonSummary ? (
                                <p className="mt-1 text-xs text-emerald-700">{activeFixItSkippedReasonSummary}</p>
                              ) : null}
                              <div className="mt-2 flex flex-wrap gap-2">
                                {activeFixItDetailsQueue.skippedCount > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="border-orange-300 text-orange-900 hover:bg-orange-100"
                                    onClick={handleQueueRevisitSkipped}
                                  >
                                    Revisit skipped
                                  </Button>
                                ) : null}
                                {activeFixItDetailsQueue.snoozedCount && activeFixItDetailsQueue.snoozedCount > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="border-orange-300 text-orange-900 hover:bg-orange-100"
                                    onClick={handleQueueRevisitSnoozed}
                                  >
                                    Revisit snoozed
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="border-emerald-300 text-emerald-900 hover:bg-emerald-100"
                                  onClick={() => setFixItDetailsQueueDone(true)}
                                >
                                  Done
                                </Button>
                              </div>
                            </>
                          ) : activeFixItDetailsQueue.currentSlot ? (
                            <>
                              <p className="mt-1 text-sm font-medium text-gray-800">
                                Complete {activeFixItDetailsQueue.currentSlot.mealTypeLabel} details
                              </p>
                              <p className="mt-1 text-xs text-gray-600">
                                {activeFixItDetailsQueue.currentSlot.reasonHint}
                              </p>
                              <p className="mt-1 text-xs text-gray-600">
                                {`${activeFixItDetailsQueue.totalMissingCount - activeFixItDetailsQueue.remainingCount + 1} of ${activeFixItDetailsQueue.totalMissingCount} detail gaps`}
                                {activeFixItDetailsQueue.skippedCount > 0
                                  ? ` • ${activeFixItDetailsQueue.skippedCount} skipped`
                                  : ''}
                                {activeFixItDetailsQueue.snoozedCount && activeFixItDetailsQueue.snoozedCount > 0
                                  ? ` • ${activeFixItDetailsQueue.snoozedCount} snoozed`
                                  : ''}
                              </p>
                              {activeFixItSkippedReasonSummary ? (
                                <p className="mt-1 text-xs text-gray-600">{activeFixItSkippedReasonSummary}</p>
                              ) : null}
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <span className="text-xs text-gray-600">Skip reason:</span>
                                {FIX_IT_DETAILS_QUEUE_SKIP_REASONS.map((skipReason) => (
                                  <Button
                                    key={skipReason.id}
                                    type="button"
                                    size="sm"
                                    variant={fixItDetailsQueuePendingSkipReason === skipReason.id ? 'default' : 'outline'}
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => setFixItDetailsQueuePendingSkipReason(skipReason.id)}
                                  >
                                    {skipReason.label}
                                  </Button>
                                ))}
                              </div>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  className="bg-orange-600 hover:bg-orange-700 text-white"
                                  onClick={() => handleQueueCompleteDetails(activeFixItDetailsQueue.currentSlot!.mealType)}
                                >
                                  Complete details
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleQueueSkipCurrent(activeFixItDetailsQueue.currentSlot!.key, fixItDetailsQueuePendingSkipReason)}
                                >
                                  Skip
                                </Button>
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="text-xs text-gray-600">Snooze:</span>
                                  {FIX_IT_DETAILS_QUEUE_SNOOZE_OPTIONS.map((snoozeOption) => (
                                    <Button
                                      key={snoozeOption.id}
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={() => handleQueueSnoozeCurrent(activeFixItDetailsQueue.currentSlot!.key, snoozeOption.id)}
                                    >
                                      {snoozeOption.label}
                                    </Button>
                                  ))}
                                </div>
                                {activeFixItDetailsQueue.skippedCount > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={handleQueueRevisitSkipped}
                                  >
                                    Revisit skipped
                                  </Button>
                                ) : null}
                                {activeFixItDetailsQueue.snoozedCount && activeFixItDetailsQueue.snoozedCount > 0 ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={handleQueueRevisitSnoozed}
                                  >
                                    Revisit snoozed
                                  </Button>
                                ) : null}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setFixItDetailsQueueDone(true)}
                                >
                                  Done
                                </Button>
                              </div>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                      {activeFixItUnresolvedHint ? (
                        <div className="rounded-md border border-orange-200/80 bg-white/90 px-3 py-2 text-sm text-gray-700">
                          <p className="truncate">{activeFixItUnresolvedHint}</p>
                        </div>
                      ) : null}
                      {activeFixItSlotRecommendations.length > 0 ? (
                        <div className="rounded-md border border-orange-200/80 bg-white/90 px-3 py-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">
                            Day-Slot Recommendations
                          </p>
                          <div className="mt-2 space-y-2">
                            {activeFixItSlotRecommendations.map((recommendation) => (
                              <div
                                key={recommendation.key}
                                className="flex flex-col gap-2 rounded-md border border-orange-100 bg-orange-50/40 p-2 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <p className="text-sm text-gray-700">{recommendation.text}</p>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="border-orange-300 text-orange-900 hover:bg-orange-100"
                                  onClick={recommendation.onClick}
                                >
                                  {recommendation.cta}
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setActiveTab('planner');
                                    if (activeFixItTarget.targetDay) {
                              focusPlannerDay(activeFixItTarget.targetDay);
                              handleAddMeal(activeFixItTarget.targetDay, 'Dinner');
                              return;
                            }
                            handleAddMeal();
                          }}
                                >
                                  Add Meal
                                </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setActiveTab('planner');
                            handleAIRecipe();
                          }}
                        >
                          Open AI Suggestions
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (activeFixItTarget.issueType === 'calorie-balance') {
                              setActiveTab('analytics');
                              return;
                            }
                            if (activeFixItTarget.targetDay) {
                              focusPlannerDay(activeFixItTarget.targetDay);
                              return;
                            }
                            setActiveTab('planner');
                          }}
                        >
                          {activeFixItTarget.issueType === 'calorie-balance' ? 'Review Analytics' : 'Review Planner'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setActiveFixItTarget(null)}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
              <WeeklyReadinessChecklist
                unplannedMealSlots={unplannedMealSlots}
                unplannedDaysCount={unplannedDays.length}
                totalSlots={totalSlots}
                groceryListCreated={groceryListCreated}
                groceryPendingCount={groceryPendingCount}
                groceryCompletedCount={groceryCompletedCount}
                prepPlanMissing={prepPlanMissing}
                prepRecommendationsAvailable={prepRecommendationsAvailable}
                prepSessionPlanned={prepSessionPlanned}
                prepSessionCompleted={prepSessionCompleted}
                prepExecutionState={prepExecutionState}
                prepActiveBlockersCount={prepActiveBlockersCount}
                prepGroceryBlockersCount={prepGroceryBlockersCount}
                blockerSuggestionResolvedCount={blockerSuggestionResolution.resolvedCount}
                blockerSuggestionTrackedCount={blockerSuggestionResolution.trackedCount}
                blockerSuggestionConfidenceLabel={blockerSuggestionConfidenceLabel}
                prepCarryoverCount={prepCarryoverCount}
                weekReadyNow={weekReadyNow}
                onGoToPlanner={() => setActiveTab('planner')}
                onGoToGrocery={() => setActiveTab('grocery')}
                onGoToPrep={() => setActiveTab('prep')}
              />
              <PlannerTabSection
                caloriesCurrent={caloriesCurrent}
                calorieGoal={calorieGoal}
                calorieProgress={calorieProgress}
                remainingCalories={remainingCalories}
                proteinCurrent={proteinCurrent}
                carbsCurrent={carbsCurrent}
                fatCurrent={fatCurrent}
                proteinGoal={macroGoals.protein}
                carbsGoal={macroGoals.carbs}
                fatGoal={macroGoals.fat}
                today={today}
                viewMode={viewMode}
                setViewMode={setViewMode}
                generateWeekPlan={generateWeekPlan}
                isGeneratingWeek={isGeneratingWeek}
                saveTemplate={saveTemplate}
                handleAddMeal={handleAddMeal}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                weekRange={weekRange}
                getCurrentWeekAnchor={getCurrentWeekAnchor}
                parseDateOnly={parseDateOnly}
                formatLocalDate={formatLocalDate}
                weekDays={weekDays}
                getDateForWeekday={getDateForWeekday}
                mealTypes={mealTypes}
                weeklyMeals={weeklyMeals}
                getMealSlotItems={getMealSlotItems}
                getMealSlotTotals={getMealSlotTotals}
                gradeClass={gradeClass}
                getNutritionGrade={getNutritionGrade}
                removeMealItem={removeMealItem}
                movePlannerMeal={handleMovePlannerMeal}
                copyPlannerMeal={handleCopyPlannerMeal}
                copyPlannerDay={handleCopyPlannerDay}
                clearPlannerSlot={handleClearPlannerSlot}
                clearPlannerDay={handleClearPlannerDay}
                dayNames={DAY_NAMES}
                handleAIRecipe={handleAIRecipe}
                handleUsePantry={handleUsePantry}
                handleLoadTemplate={handleLoadTemplate}
                plannedSlots={plannedSlots}
                totalSlots={totalSlots}
                unplannedDays={unplannedDays}
                groceryPendingCount={groceryPendingCount}
                groceryCompletedCount={groceryCompletedCount}
                switchToGroceryTab={() => setActiveTab('grocery')}
                switchToPrepTab={() => setActiveTab('prep')}
                switchToAnalyticsTab={() => setActiveTab('analytics')}
                applyAutoPlannerPreview={applyAutoPlannerPreview}
              />
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Share2 className="w-5 h-5 text-orange-600" />
                    Share This Week
                  </CardTitle>
                  <CardDescription>
                    Prepare a lightweight weekly summary you can keep private now and publish later when friend/public flows are connected.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <p className="text-sm font-medium text-gray-900 mb-2">Visibility</p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {([
                        { value: 'private', label: 'Private', help: 'Only you can see this summary.', icon: <Lock className="w-4 h-4" /> },
                        { value: 'friends', label: 'Friends', help: 'Ready for friend-only sharing later.', icon: <Users className="w-4 h-4" /> },
                        { value: 'public', label: 'Public', help: 'Ready for public discovery later.', icon: <Globe className="w-4 h-4" /> },
                      ] as Array<{ value: MealPlanVisibility; label: string; help: string; icon: React.ReactNode }>).map((option) => {
                        const active = shareVisibility === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => setShareVisibility(option.value)}
                            className={`block w-full text-left border rounded-lg p-3 transition ${active ? 'border-orange-500 bg-orange-50' : 'border-gray-200 hover:border-orange-300'}`}
                          >
                            <span className="flex items-center gap-2 text-sm font-medium text-gray-900">
                              {option.icon}
                              {option.label}
                            </span>
                            <span className="block text-xs text-gray-600 mt-1">{option.help}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-gray-500 mt-2">
                      {shareMetadataSaveState === 'saving'
                        ? 'Saving visibility to your account...'
                        : shareMetadataSaveState === 'saved'
                          ? 'Visibility preference saved to your account with local fallback.'
                          : shareMetadataSaveState === 'error'
                            ? 'Could not reach backend; using local fallback on this device.'
                            : 'Visibility preference is currently saved locally for this account on this device.'}
                    </p>
                  </div>

                  <div className="rounded-lg border bg-gray-50 p-3">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-sm font-medium text-gray-900">Weekly Share Preview</p>
                      <Badge variant="outline">{visibilitySummaryLabel}</Badge>
                    </div>
                    <div className="text-xs text-gray-700 whitespace-pre-wrap break-words font-sans leading-relaxed">
                      {weeklyShareSummaryText}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={copyWeeklyShareSummary}>
                      <Copy className="w-4 h-4 mr-2" />
                      Copy Summary
                    </Button>
                    <Button onClick={shareWeeklySummary}>
                      <Share2 className="w-4 h-4 mr-2" />
                      Share / Export
                    </Button>
                    <Button variant="secondary" onClick={() => setShowPlannerShareDialog(true)}>
                      <Camera className="w-4 h-4 mr-2" />
                      Share Snapshot
                    </Button>
                    {shareVisibility === 'public' && (
                      <Button variant="outline" onClick={copyWeeklyPublicShareLink} disabled={!publicShareUrl}>
                        <Globe className="w-4 h-4 mr-2" />
                        Copy Public Link
                      </Button>
                    )}
                    <Button variant="outline" onClick={() => window.location.assign('/meal-planner/shared')}>
                      <Sparkles className="w-4 h-4 mr-2" />
                      Browse Public Week Ideas
                    </Button>
                  </div>
                  {shareVisibility === 'public' && (
                    <p className="text-xs text-gray-500">
                      Public link foundation: {publicShareUrl || 'generating secure link token...'}
                    </p>
                  )}
                </CardContent>
              </Card>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <PlannerShareCards card={plannerMomentumCard} />
                <PlannerSocialFeed items={plannerFeedItems} />
              </div>
              <Card>
                <CardHeader>
                  <CardTitle>Featured Nutrition Templates</CardTitle>
                  <CardDescription>Discover creator plans, clone them, or partially apply day/meal groups.</CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {plannerTemplates.map((template) => (
                    <PlannerTemplateCard
                      key={template.id}
                      template={template}
                      onUse={() => setWeeklyMeals(applyTemplateToWeek(weeklyMeals, template.week, 'replace'))}
                      onApplyMonday={() => setWeeklyMeals(applyTemplateToWeek(weeklyMeals, template.week, 'append', 'Monday'))}
                      onCopyBreakfasts={() => setWeeklyMeals(applyTemplateToWeek(weeklyMeals, template.week, 'append', undefined, 'breakfast'))}
                    />
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* Nutrition Tracking Tab */}
          <TabsContent value="nutrition">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle>Today's Nutrition</CardTitle>
                    <CardDescription>{new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-sm font-medium">Calories</span>
                        <span className="text-sm text-gray-600">{caloriesCurrent} / {calorieGoal}</span>
                      </div>
                      <Progress value={calorieProgress} className="h-2" />
                    </div>
                    <div className="grid grid-cols-3 gap-4">
                      <MacroCard label="Protein" current={proteinCurrent} goal={macroGoals.protein || 150} unit="g" color="blue" />
                      <MacroCard label="Carbs" current={carbsCurrent} goal={macroGoals.carbs || 200} unit="g" color="orange" />
                      <MacroCard label="Fat" current={fatCurrent} goal={macroGoals.fat || 65} unit="g" color="purple" />
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Weekly Progress</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="h-64 flex items-center justify-center bg-gray-50 rounded-lg">
                      <div className="text-center text-gray-500">
                        <BarChart3 className="w-12 h-12 mx-auto mb-2" />
                        <p>{plannedSlots}/{totalSlots} weekly meal slots planned</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <div className="space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Nutrition Goals</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Daily Calories</span>
                      <span className="text-sm font-medium">{calorieGoal} kcal</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Protein</span>
                      <span className="text-sm font-medium">{macroGoals.protein || 150}g</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Carbs</span>
                      <span className="text-sm font-medium">{macroGoals.carbs || 200}g</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm">Fat</span>
                      <span className="text-sm font-medium">{macroGoals.fat || 65}g</span>
                    </div>
                    <Button variant="outline" size="sm" className="w-full mt-4" onClick={() => setShowCalcModal(true)}>
                      <Target className="w-4 h-4 mr-2" />
                      Calculate My Goals
                    </Button>
                  </CardContent>
                </Card>

                {/* Food Scanner Card */}
                <Card className="bg-gradient-to-br from-purple-50 to-pink-50 border-purple-200">
                  <CardHeader>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Camera className="w-5 h-5 text-purple-600" />
                      Food Scanner
                    </CardTitle>
                    <CardDescription>Scan food to track calories instantly</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm text-gray-600">Point your camera at any food item to automatically detect and log nutrition info.</p>
                    <div className="flex flex-col gap-2">
                      <Button
                        className="w-full bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white"
                        onClick={() => {
                          const input = document.getElementById('food-scanner-camera');
                          if (input) input.click();
                        }}
                      >
                        <Camera className="w-4 h-4 mr-2" />
                        Scan Food Now
                      </Button>
                      <input
                        id="food-scanner-camera"
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            // In production, this would call an AI vision API
                            toast({
                              description: "Food scanning detected: Chicken Breast (200g) - 330 calories, 62g protein",
                            });
                          }
                        }}
                      />
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          const input = document.getElementById('food-scanner-upload');
                          if (input) input.click();
                        }}
                      >
                        Upload Photo
                      </Button>
                      <input
                        id="food-scanner-upload"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            toast({
                              description: "Food scanning detected: Mixed Salad - 150 calories, 8g protein",
                            });
                          }
                        }}
                      />
                    </div>
                    <div className="bg-white rounded-lg p-3 space-y-2">
                      <p className="text-xs font-medium text-gray-700">Recently Scanned:</p>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gray-600">Grilled Chicken</span>
                        <span className="font-medium">330 cal</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-gray-600">Greek Yogurt</span>
                        <span className="font-medium">120 cal</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Quick Tips</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-start gap-2">
                      <CheckCircle className="w-5 h-5 text-green-500 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium">Great protein intake!</p>
                        <p className="text-xs text-gray-600">You're hitting your targets consistently</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-5 h-5 text-orange-500 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium">Low on vegetables</p>
                        <p className="text-xs text-gray-600">Try adding more greens to lunch</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>


                <Card>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-lg">Water Intake</CardTitle>
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={updateWaterTarget}><Settings className="w-4 h-4" /></Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-4 gap-2 mb-3">
                      {Array.from({ length: water.dailyTarget || 8 }).slice(0, 8).map((_, idx) => {
                        const filled = idx < water.glassesLogged;
                        return (
                          <button key={idx} onClick={() => saveWater(filled ? idx : idx + 1)} className={`p-2 rounded border ${filled ? 'bg-blue-100 border-blue-300' : 'bg-white border-gray-200'}`}>
                            <Droplets className={`w-5 h-5 mx-auto ${filled ? 'text-blue-600 fill-blue-500' : 'text-gray-300'}`} />
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-sm text-gray-600">{water.glassesLogged} / {water.dailyTarget} glasses</p>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="body">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle>Weight Trend</CardTitle>
                  </CardHeader>
                  <CardContent className="h-72">
                    {bodyMetricsLog.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={bodyMetricsLog.map((m: any) => ({ date: m.date, weight: Number(m.weightLbs) }))}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="date" />
                          <YAxis />
                          <Tooltip />
                          <Line type="monotone" dataKey="weight" stroke="#f97316" strokeWidth={2} />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-sm text-gray-500">No body metrics yet.</div>
                    )}
                  </CardContent>
                </Card>
              </div>
              <div className="space-y-6">
                <Card>
                  <CardHeader><CardTitle className="text-lg">Log Body Metrics</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <input type="date" className="w-full border rounded px-3 py-2 text-sm" value={bodyForm.date} onChange={(e) => setBodyForm((p) => ({ ...p, date: e.target.value }))} />
                    <div className="flex gap-2">
                      <input type="number" className="flex-1 border rounded px-3 py-2 text-sm" placeholder={`Weight (${bodyForm.unit})`} value={bodyForm.weight} onChange={(e) => setBodyForm((p) => ({ ...p, weight: e.target.value }))} />
                      <Button variant="outline" size="sm" onClick={() => setBodyForm((p) => ({ ...p, unit: p.unit === 'lbs' ? 'kg' : 'lbs' }))}>{bodyForm.unit.toUpperCase()}</Button>
                    </div>
                    <input type="number" className="w-full border rounded px-3 py-2 text-sm" placeholder="Body fat %" value={bodyForm.bodyFatPct} onChange={(e) => setBodyForm((p) => ({ ...p, bodyFatPct: e.target.value }))} />
                    <input type="number" className="w-full border rounded px-3 py-2 text-sm" placeholder="Waist (in)" value={bodyForm.waistIn} onChange={(e) => setBodyForm((p) => ({ ...p, waistIn: e.target.value }))} />
                    <input type="number" className="w-full border rounded px-3 py-2 text-sm" placeholder="Hips (in)" value={bodyForm.hipIn} onChange={(e) => setBodyForm((p) => ({ ...p, hipIn: e.target.value }))} />
                    <Button className="w-full" onClick={saveBodyMetric}>Save Metric</Button>
                  </CardContent>
                </Card>
                {bodyMetricsLog.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle className="text-lg">Latest Entry</CardTitle></CardHeader>
                    <CardContent>
                      <p className="text-sm">Weight: <span className="font-semibold">{Number(bodyMetricsLog[bodyMetricsLog.length - 1]?.weightLbs).toFixed(1)} lbs</span></p>
                      <p className="text-sm">Body Fat: <span className="font-semibold">{bodyMetricsLog[bodyMetricsLog.length - 1]?.bodyFatPct || '-'}%</span></p>
                      <p className="text-sm">Waist: <span className="font-semibold">{bodyMetricsLog[bodyMetricsLog.length - 1]?.waistIn || '-'} in</span></p>
                      <p className="text-sm">Hips: <span className="font-semibold">{bodyMetricsLog[bodyMetricsLog.length - 1]?.hipIn || '-'} in</span></p>
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          </TabsContent>

          {/* Grocery List Tab */}
          <TabsContent value="grocery">
            <div className="space-y-6">
              <WeeklyReadinessChecklist
                unplannedMealSlots={unplannedMealSlots}
                unplannedDaysCount={unplannedDays.length}
                totalSlots={totalSlots}
                groceryListCreated={groceryListCreated}
                groceryPendingCount={groceryPendingCount}
                groceryCompletedCount={groceryCompletedCount}
                prepPlanMissing={prepPlanMissing}
                prepRecommendationsAvailable={prepRecommendationsAvailable}
                prepSessionPlanned={prepSessionPlanned}
                prepSessionCompleted={prepSessionCompleted}
                prepExecutionState={prepExecutionState}
                prepActiveBlockersCount={prepActiveBlockersCount}
                prepGroceryBlockersCount={prepGroceryBlockersCount}
                blockerSuggestionResolvedCount={blockerSuggestionResolution.resolvedCount}
                blockerSuggestionTrackedCount={blockerSuggestionResolution.trackedCount}
                blockerSuggestionConfidenceLabel={blockerSuggestionConfidenceLabel}
                prepCarryoverCount={prepCarryoverCount}
                weekReadyNow={weekReadyNow}
                onGoToPlanner={() => setActiveTab('planner')}
                onGoToGrocery={() => setActiveTab('grocery')}
                onGoToPrep={() => setActiveTab('prep')}
              />
              <GroceryTabSection
                groceryList={groceryList}
                weekRange={weekRange}
                getCurrentWeekAnchor={getCurrentWeekAnchor}
                setShowAddGroceryModal={setShowAddGroceryModal}
                setShowScanModal={setShowScanModal}
                optimizeShoppingList={optimizeShoppingList}
                exportGroceryList={exportGroceryList}
                toggleGroceryItem={toggleGroceryItem}
                normalizedSavingsReport={normalizedSavingsReport}
                checkPantryFirst={checkPantryFirst}
                shareWithFamily={shareWithFamily}
                onGoToPlanner={() => setActiveTab('planner')}
                onGenerateWeekPlan={generateWeekPlan}
                isGeneratingWeek={isGeneratingWeek}
                onGoToPrep={() => setActiveTab('prep')}
                prepGroceryBlockersCount={prepGroceryBlockersCount}
                canResolvePrepGroceryBlockers={canResolvePrepGroceryBlockers}
                onResolvePrepGroceryBlockers={resolvePrepGroceryBlockers}
                blockerItemSuggestions={blockerItemSuggestions}
                onAddBlockerSuggestion={addBlockerSuggestionToGrocery}
                blockerSuggestionResolvedCount={blockerSuggestionResolution.resolvedCount}
                blockerSuggestionTrackedCount={blockerSuggestionResolution.trackedCount}
                unresolvedBlockerSuggestionNames={blockerSuggestionResolution.unresolvedNames}
                resolvedBlockerSuggestionNames={resolvedTrackedSuggestionNames}
                canResolveTrackedSuggestionBlockers={canResolvePrepGroceryBlockersFromSuggestions}
                onResolveTrackedSuggestionBlockers={resolvePrepBlockersFromTrackedSuggestions}
                plannerGrocerySuggestions={plannerGrocerySuggestions}
                pendingPlannerGroceryCount={pendingPlannerGrocerySuggestions.length}
                resolvedPlannerGroceryCount={resolvedPlannerGrocerySuggestions.length}
                onAcceptPlannerGrocerySuggestion={acceptPlannerGrocerySuggestion}
                onDismissPlannerGrocerySuggestion={dismissPlannerGrocerySuggestion}
                onTogglePlannerGrocerySuggestion={togglePlannerGrocerySuggestion}
                onEditPlannerGrocerySuggestion={editPlannerGrocerySuggestion}
              />
            </div>
          </TabsContent>

          {/* Meal Prep Tab */}
          <TabsContent value="prep">
            <div className="space-y-6">
              <WeeklyReadinessChecklist
                unplannedMealSlots={unplannedMealSlots}
                unplannedDaysCount={unplannedDays.length}
                totalSlots={totalSlots}
                groceryListCreated={groceryListCreated}
                groceryPendingCount={groceryPendingCount}
                groceryCompletedCount={groceryCompletedCount}
                prepPlanMissing={prepPlanMissing}
                prepRecommendationsAvailable={prepRecommendationsAvailable}
                prepSessionPlanned={prepSessionPlanned}
                prepSessionCompleted={prepSessionCompleted}
                prepExecutionState={prepExecutionState}
                prepActiveBlockersCount={prepActiveBlockersCount}
                prepGroceryBlockersCount={prepGroceryBlockersCount}
                blockerSuggestionResolvedCount={blockerSuggestionResolution.resolvedCount}
                blockerSuggestionTrackedCount={blockerSuggestionResolution.trackedCount}
                blockerSuggestionConfidenceLabel={blockerSuggestionConfidenceLabel}
                prepCarryoverCount={prepCarryoverCount}
                weekReadyNow={weekReadyNow}
                onGoToPlanner={() => setActiveTab('planner')}
                onGoToGrocery={() => setActiveTab('grocery')}
                onGoToPrep={() => setActiveTab('prep')}
              />
              <PrepTabSection
                prepSession={prepSession}
                prepProgress={prepProgress}
                prepSessionPlanned={prepSessionPlanned}
                prepSessionCompleted={prepSessionCompleted}
                prepRecommendationsAvailable={prepRecommendationsAvailable}
                onScheduleChange={updatePrepSchedule}
                onNotesChange={updatePrepNotes}
                onToggleTask={togglePrepTask}
                onToggleBlocker={togglePrepBlocker}
                onBlockerNoteChange={updatePrepBlockerNote}
                onCarryForwardUnfinished={carryForwardUnfinishedPrepTasks}
                onMarkPrepComplete={markPrepComplete}
                onResetPrepCompletion={resetPrepCompletion}
                onGoToChecklist={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                prepGroceryBlockersCount={prepGroceryBlockersCount}
                onResolveBlockersInGrocery={() => setActiveTab('grocery')}
                blockerItemSuggestions={blockerItemSuggestions}
                onAddBlockerSuggestion={addBlockerSuggestionToGrocery}
                onGoToGrocery={() => setActiveTab('grocery')}
                blockerSuggestionResolvedCount={blockerSuggestionResolution.resolvedCount}
                blockerSuggestionTrackedCount={blockerSuggestionResolution.trackedCount}
                unresolvedBlockerSuggestionNames={blockerSuggestionResolution.unresolvedNames}
                blockerSuggestionConfidenceLabel={blockerSuggestionConfidenceLabel}
                prepResolvedViaTrackedSuggestions={prepResolvedViaTrackedSuggestions}
                prepOrchestration={prepOrchestration}
                onToggleGeneratedPrepTask={toggleGeneratedPrepTask}
              />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card>
                <CardHeader>
                  <CardTitle>Batch Cooking Planner</CardTitle>
                  <CardDescription>Prepare multiple meals efficiently</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="p-4 bg-blue-50 rounded-lg">
                      <div className="flex items-start gap-3">
                        <Clock className="w-5 h-5 text-blue-600 mt-1" />
                        <div className="flex-1">
                          <h4 className="font-medium mb-1">Sunday Meal Prep</h4>
                          <p className="text-sm text-gray-600 mb-3">Prepare 5 meals in 2 hours</p>
                          <ul className="space-y-1 text-sm text-gray-700">
                            <li>• Cook 2lbs chicken breast</li>
                            <li>• Roast vegetables (carrots, broccoli)</li>
                            <li>• Prepare 3 cups quinoa</li>
                            <li>• Portion into containers</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 bg-green-50 rounded-lg">
                      <div className="flex items-start gap-3">
                        <Clock className="w-5 h-5 text-green-600 mt-1" />
                        <div className="flex-1">
                          <h4 className="font-medium mb-1">Wednesday Prep</h4>
                          <p className="text-sm text-gray-600 mb-3">Quick 30-minute session</p>
                          <ul className="space-y-1 text-sm text-gray-700">
                            <li>• Hard boil 6 eggs</li>
                            <li>• Prep overnight oats</li>
                            <li>• Cut fruit for snacks</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <Button className="w-full">
                      <Plus className="w-4 h-4 mr-2" />
                      Create Prep Session
                    </Button>
                  </div>
                </CardContent>
                </Card>

                <Card>
                <CardHeader>
                  <CardTitle>Storage Tips</CardTitle>
                  <CardDescription>Keep your meals fresh</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <StorageTip
                      icon={<ChefHat className="w-5 h-5 text-orange-500" />}
                      title="Chicken & Rice"
                      tip="Refrigerate up to 4 days, freeze up to 3 months"
                    />
                    <StorageTip
                      icon={<Utensils className="w-5 h-5 text-green-500" />}
                      title="Chopped Vegetables"
                      tip="Store in airtight container, use within 3-5 days"
                    />
                    <StorageTip
                      icon={<Package className="w-5 h-5 text-blue-500" />}
                      title="Cooked Grains"
                      tip="Refrigerate up to 5 days, freeze up to 6 months"
                    />
                  </div>
                </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* Analytics Tab */}
          <TabsContent value="analytics">
            <div className="space-y-6">
              <NutritionCoachPanel
                analysis={nutritionCoachAnalysis}
                visibleInsights={visibleCoachInsights}
                dismissedCount={dismissedCoachInsightIds.length}
                onDismissInsight={handleDismissCoachInsight}
                onRestoreInsights={handleRestoreCoachInsights}
                onOpenPlanner={() => setActiveTab('planner')}
                onOpenGrocery={() => setActiveTab('grocery')}
                onOpenPrep={() => setActiveTab('prep')}
              />
              <NutritionCampaignPanel
                activeCampaignId={activeCampaignId}
                lastActivatedCampaignId={lastActivatedCampaignId}
                progress={activeCampaignProgress}
                onActivateCampaign={activateCampaign}
                onClearCampaign={clearCampaign}
                campaignActionPending={campaignActionPending}
                campaignActionError={campaignActionError}
              />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Weekly Overview</CardTitle>
                </CardHeader>
                <CardContent>
                  {macroDistributionData.length > 0 ? (
                    <div className="h-64 bg-gray-50 rounded-lg p-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <RechartsPieChart>
                          <Pie
                            data={macroDistributionData}
                            dataKey="calories"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            outerRadius={78}
                            innerRadius={45}
                            paddingAngle={4}
                          >
                            {macroDistributionData.map((entry) => (
                              <Cell key={entry.name} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(value: number, _name, payload: any) => [`${Math.round(Number(value))} kcal`, `${payload?.payload?.name || 'Macro'}`]} />
                          <Legend />
                        </RechartsPieChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-64 flex items-center justify-center bg-gray-50 rounded-lg text-sm text-gray-500">
                      Add meals to see your weekly macro distribution.
                    </div>
                  )}
                  {macroDistributionData.length > 0 && (
                    <div className="grid grid-cols-3 gap-2 mt-3">
                      {macroDistributionData.map((macro) => (
                        <div key={macro.name} className="rounded-lg border bg-white p-2">
                          <p className="text-xs text-gray-500">{macro.name}</p>
                          <p className="text-sm font-semibold">{macro.grams.toFixed(0)}g</p>
                          <p className="text-xs" style={{ color: macro.color }}>{macro.percent}% of kcal</p>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Progress Trends</CardTitle>
                </CardHeader>
                <CardContent>
                  {hasWeeklyNutritionData ? (
                    <div className="h-64 bg-gray-50 rounded-lg p-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={metricsTrendData}>
                          <defs>
                            <linearGradient id="calorieFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#fb923c" stopOpacity={0.35} />
                              <stop offset="95%" stopColor="#fb923c" stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="day" />
                          <YAxis yAxisId="left" />
                          <YAxis yAxisId="right" orientation="right" />
                          <Tooltip />
                          <Area yAxisId="left" type="monotone" dataKey="calories" name="Calories" stroke="#ea580c" fill="url(#calorieFill)" strokeWidth={2} />
                          <Line yAxisId="left" type="monotone" dataKey="calorieGoal" name="Calorie Goal" stroke="#9ca3af" strokeDasharray="5 5" dot={false} />
                          <Bar yAxisId="right" dataKey="protein" name="Protein (g)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                          <Line yAxisId="right" type="monotone" dataKey="proteinGoal" name="Protein Goal" stroke="#1d4ed8" strokeDasharray="3 4" dot={false} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-64 flex items-center justify-center bg-gray-50 rounded-lg text-sm text-gray-500">
                      Log meals this week to unlock calorie and protein trends.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Weekly Compliance Snapshot</CardTitle>
                </CardHeader>
                <CardContent>
                  {hasWeeklyNutritionData ? (
                    <div className="h-64 bg-gray-50 rounded-lg p-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={weeklyNutritionData}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="shortDay" />
                          <YAxis />
                          <Tooltip />
                          <Legend />
                          <Bar dataKey="calories" name="Calories" fill="#f97316" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="protein" name="Protein (g)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="h-64 flex items-center justify-center bg-gray-50 rounded-lg text-sm text-gray-500">
                      Your weekly compliance snapshot appears once meal data is available.
                    </div>
                  )}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-gray-500">Meal Streak</p>
                      <p className="text-lg font-semibold">{streak.currentStreak} days</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-gray-500">Weekly Meals Logged</p>
                      <p className="text-lg font-semibold">{weeklyTotals.mealsLogged}</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-gray-500">Calorie Goal Days</p>
                      <p className="text-lg font-semibold">{calorieGoalHitDays}/7</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-xs text-gray-500">Hydration</p>
                      <p className="text-lg font-semibold">{water.glassesLogged}/{water.dailyTarget}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Insights & Recommendations</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {computedInsights.map((insight, idx) => (
                      <InsightCard
                        key={idx}
                        icon={insight.icon}
                        title={insight.title}
                        description={insight.description}
                        trend={insight.trend}
                      />
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
            </div>
          </TabsContent>

          <TabsContent value="advanced">
            <AdvancedFeaturesPanel />
          </TabsContent>

          <TabsContent value="tools">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Cooking Tools & Measurement Conversions</CardTitle>
                  <CardDescription>
                    Quick kitchen conversion tables you can use while planning meals.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <a
                    href="/pantry?tab=tools"
                    className="text-sm font-medium text-orange-600 hover:text-orange-700 underline underline-offset-2"
                  >
                    Open in My Pantry →
                  </a>
                </CardContent>
              </Card>
              <CookingToolsReference />
            </div>
          </TabsContent>
        </Tabs>

        <GoalCalculatorDialog
          open={showCalcModal}
          onOpenChange={setShowCalcModal}
          calcForm={calcForm}
          setCalcForm={setCalcForm}
          calcResult={calcResult}
          onCalculate={calculateGoals}
          onSave={saveCalculatedGoals}
        />

        <AddMealModal
          open={showAddMealModal}
          selectedMealSlot={selectedMealSlot}
          mealForm={mealForm}
          baseNutrition={baseNutrition}
          isLookingUpNutrition={isLookingUpNutrition}
          showRecentMeals={showRecentMeals}
          mealHistory={mealHistory}
          onClose={closeAddMealModal}
          onLookupNutrition={lookupNutritionWithAI}
          onMealFormChange={setMealForm}
          onSelectedMealTypeChange={(mealType) => setSelectedMealSlot((slot) => slot ? { ...slot, type: mealType } : slot)}
          onToggleRecentMeals={toggleRecentMeals}
          onToggleFavorite={toggleMealHistoryFavorite}
          onServingQtyChange={changeServingQty}
          onAddToPlanner={handleAddMealFromModal}
        />

        <AIRecipeModal
          open={showAIRecipeModal}
          selectedMealSlot={selectedMealSlot}
          isLoadingAiRecipes={isLoadingAiRecipes}
          aiRecipes={aiRecipes}
          onClose={() => setShowAIRecipeModal(false)}
          onRefresh={loadAIRecipeSuggestions}
          onAddRecipe={handleAddAIRecipe}
        />

        <PantryModal
          open={showPantryModal}
          onClose={() => setShowPantryModal(false)}
          onAddMeal={(meal) => {
            toast({
              description: `✅ ${meal.name} added to your planner!`,
            });
            setShowPantryModal(false);
          }}
        />

        <LoadTemplateModal
          open={showLoadTemplateModal}
          onClose={() => setShowLoadTemplateModal(false)}
          onLoadTemplate={loadTemplate}
          currentWeeklyMeals={weeklyMeals}
        />

        <AddGroceryItemModal
          open={showAddGroceryModal}
          onClose={() => setShowAddGroceryModal(false)}
          onAddItem={handleAddGroceryItem}
        />

        {/* Scan Barcode Modal */}
        {showScanModal && (
          <BarcodeScanner
            onDetected={(barcode) => {
              handleScanBarcode(barcode);
              setShowScanModal(false);
            }}
            onClose={() => setShowScanModal(false)}
          />
        )}

        <ShareFamilyDialog
          open={showShareFamilyModal}
          onOpenChange={setShowShareFamilyModal}
          familyMembers={familyMembers}
          groceryCount={groceryList.length}
          onCopyToClipboard={copyGroceryListToClipboard}
        />
        <PlannerShareDialog
          open={showPlannerShareDialog}
          onClose={() => setShowPlannerShareDialog(false)}
          summary={plannerShareSummary}
          onCopyLink={copyWeeklyPublicShareLink}
          onShareSnapshot={shareWeeklySummary}
          onExportWeek={copyWeeklyShareSummary}
        />
      </div>
    </div>
  );
};

// Helper Components
const MacroCard = ({ label, current, goal, unit, color }: { label: string; current: number; goal: number; unit: string; color: 'blue' | 'orange' | 'purple' }) => {
  const percentage = (current / goal) * 100;
  const colorClasses = {
    blue: 'text-blue-600 bg-blue-50',
    orange: 'text-orange-600 bg-orange-50',
    purple: 'text-purple-600 bg-purple-50'
  };

  return (
    <div className={`p-4 rounded-lg ${colorClasses[color]}`}>
      <div className="text-sm font-medium mb-2">{label}</div>
      <div className="text-2xl font-bold mb-1">{current}{unit}</div>
      <div className="text-xs opacity-75">of {goal}{unit} ({Math.round(percentage)}%)</div>
    </div>
  );
};

const StorageTip = ({ icon, title, tip }: { icon: React.ReactNode; title: string; tip: string }) => (
  <div className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg">
    {icon}
    <div>
      <h4 className="font-medium text-sm mb-1">{title}</h4>
      <p className="text-xs text-gray-600">{tip}</p>
    </div>
  </div>
);

const InsightCard = ({ icon, title, description, trend }: { icon: React.ReactNode; title: string; description: string; trend: 'positive' | 'neutral' }) => {
  const borderColor = trend === 'positive' ? 'border-green-200' : 'border-gray-200';

  return (
    <div className={`p-4 border-2 ${borderColor} rounded-lg`}>
      <div className="mb-2">{icon}</div>
      <h4 className="font-medium mb-1">{title}</h4>
      <p className="text-sm text-gray-600">{description}</p>
    </div>
  );
};

const Testimonial = ({ name, text, rating }: { name: string; text: string; rating: number }) => (
  <div className="bg-white p-4 rounded-lg border border-purple-200">
    <div className="flex gap-1 mb-2">
      {[...Array(rating)].map((_, i) => (
        <Star key={i} className="w-4 h-4 fill-yellow-400 text-yellow-400" />
      ))}
    </div>
    <p className="text-sm text-gray-700 mb-2">"{text}"</p>
    <p className="text-xs font-medium text-gray-900">- {name}</p>
  </div>
);

export default NutritionMealPlanner;
