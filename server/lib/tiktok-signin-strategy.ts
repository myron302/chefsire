/**
 * passport-tiktok-auth, with its code exchange and profile read replaced.
 *
 * Two faults in the library (1.0.12) made it unusable as it ships:
 *  - It ran `JSON.parse(body)` inside a request callback without looking at the error argument. On any non-2xx or
 *    non-JSON answer the body is undefined or HTML, the parse throws outside every try/catch, and server/index.ts exits
 *    the process on an uncaught exception. One callback with a made-up `code` could have taken the site down.
 *  - It always asked for `username`, `follower_count` and others. Those need user.info.profile and user.info.stats; with
 *    only user.info.basic, which is all ChefSire asks for, TikTok refuses the whole profile request.
 *
 * The authorization redirect is still the library's. Only what follows TikTok's redirect back is here.
 */
// @ts-ignore -- the package ships no types
import { Strategy as TikTokStrategy } from "passport-tiktok-auth";

const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const PROFILE_URL = "https://open.tiktokapis.com/v2/user/info/";
/** Exactly the fields user.info.basic covers. */
export const TIKTOK_PROFILE_FIELDS = ["open_id", "union_id", "avatar_url", "display_name"];
const REQUEST_TIMEOUT_MS = 8_000;

/** Says which step failed and the HTTP status. Never the body: it can hold a token or the member's name. */
class TikTokSignInError extends Error {
  constructor(step: "token" | "profile", status?: number) {
    super(`TikTok ${step} request failed${status ? ` (HTTP ${status})` : ""}`);
    this.name = "TikTokSignInError";
  }
}

async function readJson(step: "token" | "profile", url: string, init: RequestInit): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), redirect: "error" });
  } catch {
    throw new TikTokSignInError(step);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object") throw new TikTokSignInError(step, response.status);
  return body;
}

export class TikTokSignInStrategy extends (TikTokStrategy as any) {
  constructor(options: Record<string, unknown>, verify: (...args: any[]) => unknown) {
    super(options, verify);
  }

  authenticate(req: any, options: any = {}) {
    const self = this as any;
    const code = req.query?.code;
    // The start of a sign-in, and TikTok's own "the member said no" answers.
    if (code === undefined || req.query?.error) return super.authenticate(req, options);
    if (typeof code !== "string" || !code) return self.fail({ message: "Malformed code" }, 400);

    this.signIn(code).then(
      (profile) => {
        const verified = (error: unknown, user?: unknown, info?: unknown) => {
          if (error) return self.error(error);
          if (!user) return self.fail(info);
          self.success(user, info);
        };
        // Tokens are not handed on: nothing in ChefSire keeps or uses one after sign-in.
        return self._verify("", "", profile, verified);
      },
    ).catch((error) => self.error(error));
  }

  private async signIn(code: string) {
    const { clientID, clientSecret, callbackURL } = (this as any).options;
    const token = await readJson("token", TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: clientID,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: callbackURL,
      }),
    });
    if (typeof token.access_token !== "string" || !token.access_token) throw new TikTokSignInError("token");

    const answer = await readJson("profile", `${PROFILE_URL}?fields=${TIKTOK_PROFILE_FIELDS.join(",")}`, {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const user = answer.data?.user;
    if (typeof user?.open_id !== "string" || !user.open_id) throw new TikTokSignInError("profile");
    return {
      provider: "tiktok",
      id: user.open_id,
      displayName: typeof user.display_name === "string" ? user.display_name : "",
      profileImage: typeof user.avatar_url === "string" ? user.avatar_url : "",
    };
  }
}
