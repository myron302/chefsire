// server/routes/wedding-rsvp.ts
import { Router } from "express";
import { requireWeddingTier } from "../lib/wedding-entitlement";
import {
  createWeddingInvitation,
  INVITATION_FAILURE_MESSAGES,
  invitationFailureReason,
  WeddingInvitationRefused,
} from "../lib/wedding-invitations";
import crypto from "node:crypto";
import { db } from "../db";
import { eq, and, gt, isNull } from "drizzle-orm";
import { weddingRsvpInvitations, users } from "../../shared/schema";
import { sendWeddingRsvpEmail, sendRsvpNotificationEmail } from "../utils/mailer";
import { sendWeddingRSVPNotification } from "../services/notification-service";
import { requireAuth } from "../middleware/auth";
import { escapeHtml, setServerPageHeaders } from "../lib/html-escape";
import { canonicalGuestEmail } from "../lib/guest-email";

const router = Router();

/**
 * Helper: Generate a random token
 */
function createToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Helper: Hash a token using SHA-256
 */
function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

const VALID_RESPONSES = ["accept", "decline", "accept-both", "ceremony-only", "reception-only"];
const ACCEPTING_RESPONSES = ["accept", "accept-both", "ceremony-only", "reception-only"];

/** The stored `rsvp_status` an answer in the invitation's links records. */
function rsvpStatusFor(response: string): string {
  if (response === "accept" || response === "accept-both") return "accepted";
  if (response === "ceremony-only" || response === "reception-only") return response;
  return "declined";
}

/** What the guest is asked to confirm, for each answer a link in the invitation carries. */
const CONFIRM_LABELS: Record<string, string> = {
  "accept": "Joyfully accept",
  "accept-both": "Attend the ceremony and the reception",
  "ceremony-only": "Attend the ceremony only",
  "reception-only": "Attend the reception only",
  "decline": "Regretfully decline",
};

const INVALID_LINK_PAGE = `
        <html>
          <head>
            <title>RSVP Invalid</title>
            <style>
              body { font-family: system-ui; text-align: center; padding: 50px; }
              h1 { color: #e74c3c; }
            </style>
          </head>
          <body>
            <h1>Invalid or Expired RSVP Link</h1>
            <p>This RSVP link is either invalid, expired, or has already been used.</p>
            <p>Please contact the couple if you need a new invitation.</p>
          </body>
        </html>
      `;

/**
 * POST /api/wedding/send-invitations
 * Send wedding RSVP invitations to multiple guests
 *
 * Body: {
 *   guests: Array<{ name: string; email: string; plusOne?: boolean }>,
 *   eventDetails?: {
 *     coupleName?: string;
 *     eventDate?: string;
 *     eventLocation?: string;
 *     message?: string;
 *     template?: string;
 *   }
 * }
 */
router.post("/send-invitations", requireAuth, requireWeddingTier("premium"), async (req, res) => {
  try {
    // Check if user is authenticated
    if (!req.user?.id) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const userId = req.user.id;
    const { guests, eventDetails } = req.body;

    if (!guests || !Array.isArray(guests) || guests.length === 0) {
      return res.status(400).json({ ok: false, error: "guests array is required" });
    }

    // Check wedding planner subscription (separate from marketplace subscription)
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }

    const appUrl = process.env.APP_URL || "http://localhost:5173";
    const sentInvitations = [];
    const errors = [];

    // Send invitation to each guest
    for (const guest of guests) {
      // Set once the invitation is stored and its email is being sent: from then on a failure is the mail server's answer.
      let mailing = false;
      try {
        const { name, email, plusOne = false, partnerName } = guest;

        if (!name || !email || typeof name !== "string" || typeof email !== "string") {
          errors.push({ email, error: "Name and email are required" });
          continue;
        }
        // Every invitation is mail from ChefSire's address, to exactly the one address stored (see canonicalGuestEmail).
        const address = canonicalGuestEmail(email);
        if (!address) {
          errors.push({ email, error: "Enter one valid email address" });
          continue;
        }

        // Generate token
        const token = createToken();
        const tokenHash = hashToken(token);

        // Create invitation record
        const invitation = await createWeddingInvitation(userId, {
            userId,
            guestName: name,
            guestEmail: address,
            tokenHash,
            plusOne,
            eventDate: eventDetails?.eventDate
              ? new Date(eventDetails.eventDate)
              : null,
            eventLocation: eventDetails?.eventLocation || null,
            eventMessage: eventDetails?.message || null,
          });

        // Generate RSVP links
        const acceptLink = `${appUrl}/api/wedding/rsvp?token=${token}&response=accept`;
        const declineLink = `${appUrl}/api/wedding/rsvp?token=${token}&response=decline`;

        mailing = true;
        const delivery = await sendWeddingRsvpEmail(address, name, acceptLink, declineLink, partnerName, {
          partner1Name: eventDetails?.partner1Name,
          partner2Name: eventDetails?.partner2Name,
          coupleName: eventDetails?.coupleName || `${user.displayName}'s Wedding`,
          eventDate: eventDetails?.eventDate,
          eventLocation: eventDetails?.eventLocation,
          receptionDate: eventDetails?.receptionDate,
          receptionLocation: eventDetails?.receptionLocation,
          useSameLocation: eventDetails?.useSameLocation,
          hasReception: eventDetails?.hasReception,
          message: eventDetails?.message,
          template: eventDetails?.template,
          coupleEmail: user.email, // Replies go to the couple's email
          plusOneAllowed: plusOne,
        }).catch(async (mailError) => {
          // Only definitive non-delivery releases the address for immediate retry.
          await db.delete(weddingRsvpInvitations)
            .where(and(eq(weddingRsvpInvitations.id, invitation.id), eq(weddingRsvpInvitations.userId, userId), eq(weddingRsvpInvitations.rsvpStatus, "pending")))
            .catch((cleanupError) => console.error(`Could not remove unsent invitation ${invitation.id}:`, cleanupError));
          throw mailError;
        });

        if (delivery === "uncertain") {
          errors.push({ email, reason: "delivery_uncertain", error: INVITATION_FAILURE_MESSAGES.delivery_uncertain });
          continue;
        }

        sentInvitations.push({
          id: invitation.id,
          name,
          email,
        });
      } catch (error) {
        console.error(`Failed to send invitation to ${guest.email}:`, error);
        // The couple is told why THIS guest was not invited: a refusal written for them, or one of the fixed mail categories (so they
        // can tell a refused address from a throttled server without being shown the mail server's own text, host or port:
        // wedding-invitation-volume V5, V7, V9, V10). Anything else -- the database failing while the invitation is stored -- is
        // the server's, and its text is for the log above, never the answer (routes/error-detail-sweep.test.ts).
        if (error instanceof WeddingInvitationRefused) {
          errors.push({ email: guest.email, error: error.message });
        } else if (mailing) {
          const reason = invitationFailureReason(error);
          errors.push({ email: guest.email, reason, error: INVITATION_FAILURE_MESSAGES[reason] });
        } else {
          errors.push({ email: guest.email, error: "The invitation could not be saved. Please try again." });
        }
      }
    }

    return res.json({
      ok: true,
      sent: sentInvitations.length,
      total: guests.length,
      invitations: sentInvitations,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    console.error("send-invitations error:", error);
    return res.status(500).json({
      ok: false,
      error: "Internal error", // logged above
    });
  }
});

/**
 * GET /api/wedding/rsvp?token=RAW&response=accept|decline|accept-both|ceremony-only|reception-only[&submitted=yes]
 *
 * The links in the invitation email land here. **This handler never records an answer and never notifies the couple.** Mail
 * security services (Outlook Safe Links, Mimecast, Proofpoint and the like) fetch every link in a message before the guest
 * sees it, so a GET that recorded the answer let a scanner answer for the guest: it fetched "accept" and "decline" alike, the
 * last fetch won, and the couple was emailed each time. So a GET shows the guest what they are about to send, as a form, and
 * only the form's POST records it. Every link already sent keeps working; the guest makes one more click.
 *
 * With `submitted=yes` (where the POST lands) it shows the answer the row holds, read-only.
 */
router.get("/rsvp", async (req, res) => {
  // Every answer here is a page on ChefSire's own origin that shows text a member typed (the guest's name).
  setServerPageHeaders(res);
  try {
    const token = String(req.query.token || "");
    const response = String(req.query.response || "");

    if (!token || !response) {
      return res.status(400).send("Missing token or response parameter.");
    }

    if (!VALID_RESPONSES.includes(response)) {
      return res.status(400).send("Invalid response.");
    }

    const tokenHash = hashToken(token);
    const now = new Date();

    // Find valid invitation
    const [invitation] = await db
      .select()
      .from(weddingRsvpInvitations)
      .where(
        and(
          eq(weddingRsvpInvitations.tokenHash, tokenHash),
          gt(weddingRsvpInvitations.expiresAt, now)
        )
      )
      .limit(1);

    if (!invitation) {
      return res.status(400).send(INVALID_LINK_PAGE);
    }

    // Where the POST lands: show what the row holds. A `submitted=yes` on an invitation nobody has answered is just a link
    // someone edited, and gets the confirm step like any other.
    if (req.query.submitted === "yes" && invitation.respondedAt) {
      return sendAnswerPage(res, invitation, response);
    }

    // An accepting answer on an invitation that allows a plus-one: the form also asks for the companion's name.
    if (ACCEPTING_RESPONSES.includes(response) && invitation.plusOne) {
      const nonce = setServerPageHeaders(res, { script: true });
      return res.send(`
        <html>
          <head>
            <title>RSVP for ${escapeHtml(invitation.guestName)}</title>
            <style>
              body {
                font-family: system-ui, -apple-system, sans-serif;
                padding: 40px;
                text-align: center;
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
              }
              .already-recorded{margin:0 0 12px 0;padding:10px;border:1px solid #f59e0b;background:#fffbeb;border-radius:10px;color:#92400e;font-size:14px;}
              .card {
                background: white;
                color: #333;
                padding: 30px;
                border-radius: 10px;
                max-width: 500px;
                margin: 0 auto;
              }
              label {
                display: block;
                margin-bottom: 10px;
                text-align: left;
                color: #333;
              }
              input[type="text"] {
                width: 100%;
                padding: 10px;
                border: 1px solid #ccc;
                border-radius: 4px;
                font-size: 16px;
              }
              button {
                margin-top: 20px;
                padding: 12px 24px;
                background-color: #27ae60;
                color: white;
                border: none;
                border-radius: 6px;
                font-size: 16px;
                cursor: pointer;
              }
            </style>
          </head>
          <body>
            <div class="card">
              <h2>RSVP for ${escapeHtml(invitation.guestName)}</h2>
              <p>You may bring a guest. Tell us below so the couple can plan accurately.</p>
              <form id="rsvpForm" method="post" action="/api/wedding/rsvp">
                <input type="hidden" name="token" value="${escapeHtml(token)}" />
                <input type="hidden" name="response" value="${escapeHtml(response)}" />
                <label style="display:flex;align-items:center;gap:10px;margin:16px 0 10px 0;">
                  <input type="checkbox" id="bringingGuest" name="bringingGuest" />
                  <span style="color:#333;">I’m bringing a guest</span>
                </label>
                <label for="plusOneName">Guest’s Name</label>
                <input type="text" id="plusOneName" name="plusOneName" placeholder="Enter your guest's full name" />
                <button type="submit">Submit RSVP</button>
              </form>
              <script nonce="${nonce}">
                (function(){
                  var cb = document.getElementById('bringingGuest');
                  var inp = document.getElementById('plusOneName');
                  function sync(){
                    var on = !!cb && cb.checked;
                    if (inp) {
                      inp.placeholder = on
                        ? "Enter your guest's full name"
                        : "Check ‘I’m bringing a guest’ if you'd like to add a name";
                      if (!on) inp.value = '';
                    }
                  }
                  if (cb) cb.addEventListener('change', sync);
                  if (inp) {
                    inp.addEventListener('input', function(){
                      if (cb && String(inp.value || '').trim()) cb.checked = true;
                    });
                    inp.addEventListener('focus', function(){
                      if (cb) cb.checked = true;
                    });
                  }
                  sync();
                  // Registered here, not as an onsubmit attribute: the CSP runs only this nonce'd element. Double quotes inside
                  // the message, because a backslash-escaped quote in the server's template literal reaches the browser bare.
                  var form = document.getElementById('rsvpForm');
                  if (form) form.addEventListener('submit', function(event){
                    if (cb && cb.checked && inp && !String(inp.value||'').trim()) {
                      event.preventDefault();
                      alert("Please enter your guest's name, or uncheck \u201cI'm bringing a guest\u201d.");
                    }
                  });
                })();
              </script>
            </div>
          </body>
        </html>
      `);
    }

    // Everything else: one button that sends the answer the link carried. No script, so the page's CSP allows none.
    return res.send(`
      <html>
        <head>
          <title>RSVP for ${escapeHtml(invitation.guestName)}</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 40px; text-align: center; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; }
            .card { background: white; color: #333; padding: 30px; border-radius: 10px; max-width: 500px; margin: 0 auto; }
            button { margin-top: 20px; padding: 12px 24px; background-color: ${response === "decline" ? "#e74c3c" : "#27ae60"}; color: white; border: none; border-radius: 6px; font-size: 16px; cursor: pointer; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>RSVP for ${escapeHtml(invitation.guestName)}</h2>
            <p>Your answer: <strong>${escapeHtml(CONFIRM_LABELS[response])}</strong></p>
            <form id="rsvpConfirm" method="post" action="/api/wedding/rsvp">
              <input type="hidden" name="token" value="${escapeHtml(token)}" />
              <input type="hidden" name="response" value="${escapeHtml(response)}" />
              <button type="submit">Send my RSVP</button>
            </form>
            <p style="margin-top: 20px; font-size: 14px; color: #999;">Nothing is sent to the couple until you press the button.</p>
          </div>
        </body>
      </html>
    `);
  } catch (error) {
    console.error("rsvp error:", error);
    return res.status(500).send("Internal server error.");
  }
});

/** The page a guest sees after answering: the answer the row holds, read-only. Records nothing and notifies nobody. */
function sendAnswerPage(res: import("express").Response, invitation: typeof weddingRsvpInvitations.$inferSelect, response: string) {
  const responseMap: Record<string, {color: string; icon: string; text: string; message: string}> = {
    "accept": { color: "#27ae60", icon: "✓", text: "Accepted", message: "We're thrilled you can join us!" },
    "accept-both": { color: "#27ae60", icon: "✓", text: "Accepted Both Events", message: "We're thrilled you can join us for both the ceremony and reception!" },
    "ceremony-only": { color: "#4ecdc4", icon: "✓", text: "Ceremony Only", message: "We're happy you can join us for the ceremony!" },
    "reception-only": { color: "#95a5a6", icon: "✓", text: "Reception Only", message: "We're happy you can join us for the reception!" },
    "decline": { color: "#e74c3c", icon: "✗", text: "Declined", message: "Thank you for letting us know. You'll be missed!" }
  };

  // Shown from the stored answer, never from the URL: the query string only picks the wording when it agrees with the row.
  const shown = rsvpStatusFor(response) === invitation.rsvpStatus
    ? response
    : ({ accepted: "accept", declined: "decline", "ceremony-only": "ceremony-only", "reception-only": "reception-only" } as Record<string, string>)[invitation.rsvpStatus] ?? "decline";
  const status = responseMap[shown];
  const statusColor = status.color;
  const statusIcon = status.icon;
  const statusText = status.text;
  const statusMessage = status.message;

  return res.send(`
    <html>
      <head>
        <title>RSVP ${statusText}</title>
        <style>
          body {
            font-family: system-ui, -apple-system, sans-serif;
            text-align: center;
            padding: 50px;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .card {
            background: white;
            color: #333;
            padding: 40px;
            border-radius: 15px;
            box-shadow: 0 10px 40px rgba(0,0,0,0.2);
            max-width: 500px;
          }
          .icon {
            font-size: 72px;
            margin-bottom: 20px;
            color: ${statusColor};
          }
          h1 { color: ${statusColor}; margin: 20px 0; }
          p { font-size: 16px; line-height: 1.6; color: #666; }
          .guest-name { font-weight: bold; color: #333; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">${statusIcon}</div>
          <h1>RSVP ${statusText}!</h1>
          <p><span class="guest-name">${escapeHtml(invitation.guestName)}</span></p>
          <p>${statusMessage}</p>
          <p>Your response has been recorded. The couple has been notified.</p>
          <p style="margin-top: 30px; font-size: 14px; color: #999;">
            Thank you for responding!
          </p>
        </div>
      </body>
    </html>
  `);
}

/**
 * POST /api/wedding/rsvp
 * Handle RSVP submission from guests who may provide a plus-one name.
 * The form is served when a guest accepts an invitation that allows
 * a plus-one. Guests can optionally supply a plus-one name, which will
 * be recorded in the weddingRsvpInvitations table. The response body
 * should include the token, the original response (accept, ceremony-only,
 * reception-only, etc.), and an optional plusOneName. The server
 * validates the token and records the RSVP status, respondedAt, and
 * plusOneName if provided.
 */
router.post("/rsvp", async (req, res) => {
  setServerPageHeaders(res);
  try {
    const token = String(req.body.token || "");
    const response = String(req.body.response || "");
    const bringingGuest = req.body.bringingGuest === "on" || req.body.bringingGuest === "true";
    const plusOneName = bringingGuest && typeof req.body.plusOneName === "string" && req.body.plusOneName.trim() !== ""
      ? req.body.plusOneName.trim()
      : null;

    if (!token || !response) {
      return res.status(400).send("Missing token or response parameter.");
    }

    if (!VALID_RESPONSES.includes(response)) {
      return res.status(400).send("Invalid response.");
    }

    const tokenHash = hashToken(token);
    const now = new Date();

    // Find valid invitation
    const [invitation] = await db
      .select()
      .from(weddingRsvpInvitations)
      .where(
        and(
          eq(weddingRsvpInvitations.tokenHash, tokenHash),
          gt(weddingRsvpInvitations.expiresAt, now)
        )
      )
      .limit(1);

    if (!invitation) {
      return res.status(400).send(INVALID_LINK_PAGE);
    }

    const rsvpStatus = rsvpStatusFor(response);
    // A companion is recorded only on an invitation that allows one, and only with an answer that attends. A decline clears it.
    const storedPlusOneName = invitation.plusOne && rsvpStatus !== "declined" ? plusOneName : null;

    // Update invitation status and optional plusOneName
    await db
      .update(weddingRsvpInvitations)
      .set({
        rsvpStatus,
        respondedAt: now,
        plusOneName: storedPlusOneName,
      })
      .where(eq(weddingRsvpInvitations.id, invitation.id));

    // Send notification email to the couple
    try {
      const [coupleUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, invitation.userId))
        .limit(1);

      if (coupleUser?.email) {
        const notificationStatus = response === "decline" ? "declined" : "accepted";
        await sendRsvpNotificationEmail(
          coupleUser.email,
          invitation.guestName,
          notificationStatus as any,
          {
            coupleName: coupleUser.displayName ? `${coupleUser.displayName}'s Wedding` : undefined,
            eventDate: invitation.eventDate ? invitation.eventDate.toLocaleDateString() : undefined,
          }
        );
      }

      if (coupleUser?.id) {
        const guestCount = storedPlusOneName ? 2 : 1;
        await sendWeddingRSVPNotification(
          coupleUser.id,
          invitation.guestName,
          rsvpStatus,
          guestCount
        );
      }
    } catch (notificationError) {
      // Don't fail the RSVP if notification fails
      console.error("Failed to send RSVP notification:", notificationError);
    }

    // Post/redirect/get: the GET with `submitted=yes` shows the recorded answer and writes nothing, so a reload or a
    // scanner fetching it cannot record or notify a second time.
    return res.redirect(`/api/wedding/rsvp?token=${encodeURIComponent(token)}&response=${encodeURIComponent(response)}&submitted=yes`);
  } catch (error) {
    console.error("rsvp submission error:", error);
    return res.status(500).send("Internal server error.");
  }
});

/**
 * GET /api/wedding/guest-list
 * Get the RSVP guest list for the authenticated user
 */
router.get("/guest-list", requireAuth, async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const guests = await db
      .select()
      .from(weddingRsvpInvitations)
      .where(eq(weddingRsvpInvitations.userId, req.user.id))
      .orderBy(weddingRsvpInvitations.createdAt);

    return res.json({
      ok: true,
      guests: guests.map((g) => ({
        id: g.id,
        name: g.guestName,
        email: g.guestEmail,
        rsvp: g.rsvpStatus,
        plusOne: g.plusOne,
        plusOneName: g.plusOneName || null,
        respondedAt: g.respondedAt,
        createdAt: g.createdAt,
      })),
    });
  } catch (error) {
    console.error("guest-list error:", error);
    return res.status(500).json({ ok: false, error: "Internal error" });
  }
});

/**
 * DELETE /api/wedding/guest/:id
 * Delete a guest from the wedding invitation list
 */
router.delete("/guest/:id", requireAuth, async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const guestId = req.params.id;

    // Verify the guest belongs to this user before deleting
    const [guest] = await db
      .select()
      .from(weddingRsvpInvitations)
      .where(
        and(
          eq(weddingRsvpInvitations.id, guestId),
          eq(weddingRsvpInvitations.userId, req.user.id)
        )
      )
      .limit(1);

    if (!guest) {
      return res.status(404).json({ ok: false, error: "Guest not found or unauthorized" });
    }

    // Delete the guest
    await db
      .delete(weddingRsvpInvitations)
      .where(eq(weddingRsvpInvitations.id, guestId));

    return res.json({ ok: true, message: "Guest deleted successfully" });
  } catch (error) {
    console.error("delete-guest error:", error);
    return res.status(500).json({ ok: false, error: "Internal error" });
  }
});

export default router;
