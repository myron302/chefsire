// server/routes/achievements.ts
import { Router } from "express";
import { eq, and, sql } from "drizzle-orm";
import { db } from "../db";
import { users, userDrinkStats, questProgress, posts, notifications } from "../../shared/schema";
import { requireAuth } from "../middleware";
import { sendAchievementUnlockedNotification } from "../services/notification-service";
import { hideServerError } from "../lib/server-error";

const router = Router();

// Define achievement criteria
export const ACHIEVEMENTS = {
  // XP Achievements
  first_steps: {
    id: "first_steps",
    name: "First Steps",
    description: "Earn your first 100 XP",
    icon: "⭐",
    category: "xp",
    requirement: (stats: any) => stats.totalPoints >= 100,
    xpReward: 50,
  },
  rising_star: {
    id: "rising_star",
    name: "Rising Star",
    description: "Reach 1,000 XP",
    icon: "🌟",
    category: "xp",
    requirement: (stats: any) => stats.totalPoints >= 1000,
    xpReward: 200,
  },
  master_chef: {
    id: "master_chef",
    name: "Master Chef",
    description: "Reach 10,000 XP",
    icon: "👨‍🍳",
    category: "xp",
    requirement: (stats: any) => stats.totalPoints >= 10000,
    xpReward: 1000,
  },

  // Quest Achievements
  quest_beginner: {
    id: "quest_beginner",
    name: "Quest Beginner",
    description: "Complete 5 quests",
    icon: "🎯",
    category: "quests",
    requirement: (stats: any) => stats.questsCompleted >= 5,
    xpReward: 100,
  },
  quest_master: {
    id: "quest_master",
    name: "Quest Master",
    description: "Complete 50 quests",
    icon: "🏆",
    category: "quests",
    requirement: (stats: any) => stats.questsCompleted >= 50,
    xpReward: 500,
  },
  quest_legend: {
    id: "quest_legend",
    name: "Quest Legend",
    description: "Complete 200 quests",
    icon: "⚡",
    category: "quests",
    requirement: (stats: any) => stats.questsCompleted >= 200,
    xpReward: 2000,
  },

  // Streak Achievements
  streak_starter: {
    id: "streak_starter",
    name: "Streak Starter",
    description: "Maintain a 7-day streak",
    icon: "🔥",
    category: "streaks",
    requirement: (stats: any) => stats.currentStreak >= 7 || stats.longestStreak >= 7,
    xpReward: 150,
  },
  streak_warrior: {
    id: "streak_warrior",
    name: "Streak Warrior",
    description: "Maintain a 30-day streak",
    icon: "💥",
    category: "streaks",
    requirement: (stats: any) => stats.currentStreak >= 30 || stats.longestStreak >= 30,
    xpReward: 500,
  },
  streak_legend: {
    id: "streak_legend",
    name: "Streak Legend",
    description: "Maintain a 100-day streak",
    icon: "🌟",
    category: "streaks",
    requirement: (stats: any) => stats.currentStreak >= 100 || stats.longestStreak >= 100,
    xpReward: 2000,
  },

  // Social Achievements
  social_butterfly: {
    id: "social_butterfly",
    name: "Social Butterfly",
    description: "Create 10 posts",
    icon: "🦋",
    category: "social",
    requirement: (stats: any) => stats.postsCount >= 10,
    xpReward: 100,
  },
  content_creator: {
    id: "content_creator",
    name: "Content Creator",
    description: "Create 50 posts",
    icon: "📸",
    category: "social",
    requirement: (stats: any) => stats.postsCount >= 50,
    xpReward: 500,
  },
  influencer: {
    id: "influencer",
    name: "Influencer",
    description: "Gain 100 followers",
    icon: "👥",
    category: "social",
    requirement: (stats: any) => stats.followersCount >= 100,
    xpReward: 1000,
  },

  // Recipe Achievements
  recipe_explorer: {
    id: "recipe_explorer",
    name: "Recipe Explorer",
    description: "Make 10 different recipes",
    icon: "🍳",
    category: "recipes",
    requirement: (stats: any) => stats.totalDrinksMade >= 10,
    xpReward: 150,
  },
  recipe_master: {
    id: "recipe_master",
    name: "Recipe Master",
    description: "Make 50 different recipes",
    icon: "👨‍🍳",
    category: "recipes",
    requirement: (stats: any) => stats.totalDrinksMade >= 50,
    xpReward: 750,
  },
};

/**
 * GET /api/achievements
 * Get all available achievements with user's unlock status
 */
router.get("/", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;

    // Get user stats
    const [userStats] = await db
      .select()
      .from(userDrinkStats)
      .where(eq(userDrinkStats.userId, userId))
      .limit(1);

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    // Get quest completion count
    const questCount = await db.execute(sql`
      SELECT COUNT(*) as count
      FROM quest_progress
      WHERE user_id = ${userId} AND status = 'completed'
    `);

    // Get post count
    const postCount = await db.execute(sql`
      SELECT COUNT(*) as count
      FROM posts
      WHERE user_id = ${userId}
    `);

    const stats = {
      totalPoints: userStats?.totalPoints || 0,
      questsCompleted: Number(questCount.rows[0]?.count || 0),
      currentStreak: userStats?.currentStreak || 0,
      longestStreak: userStats?.longestStreak || 0,
      totalDrinksMade: userStats?.totalDrinksMade || 0,
      postsCount: Number(postCount.rows[0]?.count || 0),
      followersCount: user?.followersCount || 0,
    };

    // Check which achievements are unlocked
    const achievements = Object.values(ACHIEVEMENTS).map(achievement => ({
      ...achievement,
      unlocked: achievement.requirement(stats),
      progress: getProgress(achievement, stats),
    }));

    return res.json({ achievements, stats });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

/**
 * POST /api/achievements/check
 * Check if user has unlocked new achievements and send notifications
 */
router.post("/check", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;

    // Get user stats (same as above)
    const [userStats] = await db
      .select()
      .from(userDrinkStats)
      .where(eq(userDrinkStats.userId, userId))
      .limit(1);

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const questCount = await db.execute(sql`
      SELECT COUNT(*) as count
      FROM quest_progress
      WHERE user_id = ${userId} AND status = 'completed'
    `);

    const postCount = await db.execute(sql`
      SELECT COUNT(*) as count
      FROM posts
      WHERE user_id = ${userId}
    `);

    const stats = {
      totalPoints: userStats?.totalPoints || 0,
      questsCompleted: Number(questCount.rows[0]?.count || 0),
      currentStreak: userStats?.currentStreak || 0,
      longestStreak: userStats?.longestStreak || 0,
      totalDrinksMade: userStats?.totalDrinksMade || 0,
      postsCount: Number(postCount.rows[0]?.count || 0),
      followersCount: user?.followersCount || 0,
    };

    // Check for newly unlocked achievements
    const newlyUnlocked = [];

    // An award is recorded in the stats row's `achievements`, in the same statement that pays it, and only if it is not there yet
    // (2026-12-27, `…KhTAw6`; achievement-award-once.postgres.test.ts). Its notification is not the record: the member can delete it,
    // and when it was, the next check paid the same XP again. The row lock makes a concurrent check find the entry and pay nothing.
    // An award from before this (a notification, no entry) is recorded with no XP. A member with no stats row has no points to pay;
    // the notification stays their record, as before.
    for (const achievement of Object.values(ACHIEVEMENTS)) {
      if (!achievement.requirement(stats)) continue;
      const notified = await db.execute(sql`
        SELECT id FROM notifications
        WHERE user_id = ${userId}
          AND type = 'achievement'
          AND metadata->>'achievementId' = ${achievement.id}
        LIMIT 1
      `);
      const alreadyNotified = notified.rows.length > 0;
      if (!userStats && alreadyNotified) continue;
      // The award and its notification commit together (Codex and Greptile on #2012): if the notification cannot be written, the
      // award is not recorded either, so the next check pays and notifies it, once.
      const unlocked = await db.transaction(async (tx: typeof db) => {
        if (userStats) {
          const entry = JSON.stringify([{ id: achievement.id, name: achievement.name, earnedAt: new Date().toISOString() }]);
          const marker = JSON.stringify([{ id: achievement.id }]);
          const xp = alreadyNotified ? 0 : achievement.xpReward;
          const recorded = await tx.execute(sql`
            UPDATE user_drink_stats
            SET achievements = COALESCE(achievements, '[]'::jsonb) || ${entry}::jsonb,
                total_points = COALESCE(total_points, 0) + ${xp}::int
            WHERE user_id = ${userId} AND NOT (COALESCE(achievements, '[]'::jsonb) @> ${marker}::jsonb)
            RETURNING id
          `);
          if (recorded.rows.length === 0 || alreadyNotified) return false;
        }
        await tx.insert(notifications).values({
          userId,
          type: "achievement",
          title: `Achievement Unlocked: ${achievement.name}! ${achievement.icon}`,
          message: `${achievement.description} (+${achievement.xpReward} XP)`,
          linkUrl: "/leaderboard",
          metadata: {
            achievementId: achievement.id,
            xpReward: achievement.xpReward,
          },
          priority: "high",
        });
        return true;
      });
      if (unlocked) newlyUnlocked.push(achievement);
    }

    return res.json({
      newlyUnlocked,
      count: newlyUnlocked.length,
    });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

// Helper function to calculate progress towards an achievement
function getProgress(achievement: any, stats: any): number {
  const id = achievement.id;

  // XP achievements
  if (id === "first_steps") return Math.min((stats.totalPoints / 100) * 100, 100);
  if (id === "rising_star") return Math.min((stats.totalPoints / 1000) * 100, 100);
  if (id === "master_chef") return Math.min((stats.totalPoints / 10000) * 100, 100);

  // Quest achievements
  if (id === "quest_beginner") return Math.min((stats.questsCompleted / 5) * 100, 100);
  if (id === "quest_master") return Math.min((stats.questsCompleted / 50) * 100, 100);
  if (id === "quest_legend") return Math.min((stats.questsCompleted / 200) * 100, 100);

  // Streak achievements
  const streakValue = Math.max(stats.currentStreak, stats.longestStreak);
  if (id === "streak_starter") return Math.min((streakValue / 7) * 100, 100);
  if (id === "streak_warrior") return Math.min((streakValue / 30) * 100, 100);
  if (id === "streak_legend") return Math.min((streakValue / 100) * 100, 100);

  // Social achievements
  if (id === "social_butterfly") return Math.min((stats.postsCount / 10) * 100, 100);
  if (id === "content_creator") return Math.min((stats.postsCount / 50) * 100, 100);
  if (id === "influencer") return Math.min((stats.followersCount / 100) * 100, 100);

  // Recipe achievements
  if (id === "recipe_explorer") return Math.min((stats.totalDrinksMade / 10) * 100, 100);
  if (id === "recipe_master") return Math.min((stats.totalDrinksMade / 50) * 100, 100);

  return 0;
}

export default router;
