/**
 * A Facebook or TikTok sign-in that was understood and refused, with a reason the login page can explain. The code is
 * ours and fixed; it never carries anything from the provider's profile.
 */
export type SocialSignInRefusalCode = "email-required" | "account-exists";

export class SocialSignInRefusal extends Error {
  constructor(readonly refusal: SocialSignInRefusalCode, message: string) {
    super(message);
    this.name = "SocialSignInRefusal";
  }
}
