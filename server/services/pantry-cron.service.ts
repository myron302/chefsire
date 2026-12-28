// server/services/pantry-cron.service.ts
// Cron job service for pantry-related notifications

import { db } from "../db";
import { sql } from "drizzle-orm";
import {
  pantryExpiringMessage,
  pantryLowStockMessage,
  sendPantryExpiringNotification,
  sendPantryLowStockNotification,
} from "./notification-service";

/**
 * The duplicate checks below ask "was this ITEM already announced?", by the item id each notice now carries in its metadata. They used
 * to match the item's name as `message LIKE '%<name>%'`, so a notice about "Almond Milk" suppressed the one about "Milk", and a name
 * containing % or _ matched other items' notices; anchoring the pattern was not enough either, since an item can be NAMED
 * "Milk expires tomorrow" (Codex on #1685). A notice written before the id was recorded has `{}` metadata, and is matched only by the
 * exact message this item would produce, so one deploy cannot repeat a week's low-stock notices.
 */
function alreadyAnnounced(itemId: string, legacyMessage: string) {
  return sql`(metadata->>'pantryItemId' = ${itemId} OR (metadata->>'pantryItemId' IS NULL AND message = ${legacyMessage}))`;
}

/**
 * Check for items expiring soon and send notifications
 * Should run daily (e.g., at 9 AM)
 */
export async function checkExpiringPantryItems() {
  try {

    // Items expiring today through three days from now, by the database's own calendar day. The column is expiration_date (Drizzle's
    // pantryItems.expirationDate, and what every pantry route writes); this read used expiry_date, which pantry_items has never had, so
    // every run failed on this statement and no member was ever told (pantry-cron.postgres.test.ts).
    const expiringItems = await db.execute(sql`
      SELECT
        pi.id,
        pi.name,
        pi.user_id,
        pi.household_id,
        pi.expiration_date,
        (pi.expiration_date::date - CURRENT_DATE) AS days_until_expiry
      FROM pantry_items pi
      WHERE pi.expiration_date IS NOT NULL
        AND pi.expiration_date >= CURRENT_DATE
        AND pi.expiration_date < CURRENT_DATE + 4
      ORDER BY pi.expiration_date ASC
    `);

    const items = (expiringItems as any)?.rows || [];

    // Track which users we've already notified today (to avoid spam)
    const notifiedToday = new Set<string>();

    for (const item of items) {
      const daysUntil = Math.floor(Number(item.days_until_expiry));
      const userId = String(item.user_id);

      // Only notify on specific days (0, 1, 3 days before expiry)
      if (![0, 1, 3].includes(daysUntil)) continue;

      // Check if we already sent a notification for this item today
      const notificationKey = `${userId}-${item.id}-${daysUntil}`;
      if (notifiedToday.has(notificationKey)) continue;

      // Check if notification was already sent for this item at this urgency level
      const existingNotification = await db.execute(sql`
        SELECT id FROM notifications
        WHERE user_id = ${userId}
          AND type = 'pantry'
          AND title = 'Item Expiring Soon'
          AND ${alreadyAnnounced(String(item.id), pantryExpiringMessage(String(item.name), daysUntil))}
          AND created_at > CURRENT_DATE
        LIMIT 1
      `);

      if ((existingNotification as any)?.rows?.length > 0) {
        continue;
      }

      // Send notification
      await sendPantryExpiringNotification(userId, item.name, daysUntil, String(item.id));
      notifiedToday.add(notificationKey);

      // If it's a household item, notify all household members
      if (item.household_id) {
        const householdId: string = item.household_id; // a row's value, never SQL (raw-sql-catalog)
        const householdMembers = await db.execute(sql`
          SELECT user_id FROM pantry_household_members
          WHERE household_id = ${householdId}
            AND user_id != ${userId}
        `);

        const members = (householdMembers as any)?.rows || [];
        for (const member of members) {
          const memberKey = `${member.user_id}-${item.id}-${daysUntil}`;
          if (!notifiedToday.has(memberKey)) {
            await sendPantryExpiringNotification(
              String(member.user_id),
              item.name,
              daysUntil,
              String(item.id)
            );
            notifiedToday.add(memberKey);
          }
        }
      }
    }

    return { success: true, notificationsSent: notifiedToday.size };
  } catch (error) {
    console.error("❌ Error checking expiring pantry items:", error);
    return { success: false, error: String(error) };
  }
}

/**
 * Check for low stock items and send notifications
 * Should run daily or when items are updated
 */
export async function checkLowStockItems() {
  try {

    // Get items with low quantity (less than 2 units)
    const lowStockItems = await db.execute(sql`
      SELECT
        pi.id,
        pi.name,
        pi.user_id,
        pi.household_id,
        pi.quantity,
        pi.unit
      FROM pantry_items pi
      WHERE pi.quantity IS NOT NULL
        AND CAST(pi.quantity AS DECIMAL) > 0
        AND CAST(pi.quantity AS DECIMAL) < 2
    `);

    const items = (lowStockItems as any)?.rows || [];

    const notifiedToday = new Set<string>();

    for (const item of items) {
      const userId = String(item.user_id);
      const notificationKey = `${userId}-${item.id}-lowstock`;

      // Check if we already notified about this item being low today
      const existingNotification = await db.execute(sql`
        SELECT id FROM notifications
        WHERE user_id = ${userId}
          AND type = 'pantry'
          AND title = 'Low Stock Alert'
          AND ${alreadyAnnounced(String(item.id), pantryLowStockMessage(String(item.name), Math.floor(Number(item.quantity))))}
          AND created_at > CURRENT_DATE - INTERVAL '7 days'
        LIMIT 1
      `);

      // Only notify once per week for low stock
      if ((existingNotification as any)?.rows?.length > 0) {
        continue;
      }

      await sendPantryLowStockNotification(
        userId,
        item.name,
        Math.floor(Number(item.quantity)),
        String(item.id)
      );
      notifiedToday.add(notificationKey);

      // Notify household members
      if (item.household_id) {
        const householdId: string = item.household_id; // a row's value, never SQL (raw-sql-catalog)
        const householdMembers = await db.execute(sql`
          SELECT user_id FROM pantry_household_members
          WHERE household_id = ${householdId}
            AND user_id != ${userId}
        `);

        const members = (householdMembers as any)?.rows || [];
        for (const member of members) {
          const memberKey = `${member.user_id}-${item.id}-lowstock`;
          if (!notifiedToday.has(memberKey)) {
            await sendPantryLowStockNotification(
              String(member.user_id),
              item.name,
              Math.floor(Number(item.quantity)),
              String(item.id)
            );
            notifiedToday.add(memberKey);
          }
        }
      }
    }

    return { success: true, notificationsSent: notifiedToday.size };
  } catch (error) {
    console.error("❌ Error checking low stock items:", error);
    return { success: false, error: String(error) };
  }
}
