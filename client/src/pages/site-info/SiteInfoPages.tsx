// client/src/pages/site-info/SiteInfoPages.tsx
//
// The four signed-out destinations the signup form, the verify-email page and the site footer link to. Before these
// routes existed, every one of those links fell through to NotFound (audit #1276 finding 2.7, reconfirmed in a public
// browser on 2026-12-19), including the Terms and Privacy links beside the checkbox signup requires.
//
// DELIBERATELY NOT POLICY TEXT. No owner-approved Terms of Service or Privacy Policy exists yet (searched 2026-12-19,
// see docs/ops/launch-campaign.md). These pages must not invent legal commitments, so Terms and Privacy say only that
// the document has not been published. Replace <NotYetPublished> with the approved text once Myron has signed it off;
// do not fill it in from a draft.
import type { ReactNode } from "react";
import { Link } from "wouter";

export const SUPPORT_EMAIL = "support@chefsire.com";

function InfoShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="max-w-2xl mx-auto px-4 py-10 sm:py-14">
      <h1 className="text-3xl font-bold text-foreground mb-6">{title}</h1>
      <div className="space-y-4 text-base leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}

function SupportLine() {
  return (
    <p>
      Questions? Email{" "}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="text-orange-600 underline underline-offset-2 break-all">
        {SUPPORT_EMAIL}
      </a>
      .
    </p>
  );
}

function NotYetPublished({ document }: { document: string }) {
  return (
    <>
      <p data-policy-status="unpublished">
        ChefSire&apos;s {document} has not been published yet. It will appear on this page once it is.
      </p>
      <SupportLine />
    </>
  );
}

export function TermsPage() {
  return (
    <InfoShell title="Terms of Service">
      <NotYetPublished document="Terms of Service" />
    </InfoShell>
  );
}

export function PrivacyPage() {
  return (
    <InfoShell title="Privacy Policy">
      <NotYetPublished document="Privacy Policy" />
    </InfoShell>
  );
}

export function AboutPage() {
  return (
    <InfoShell title="About ChefSire">
      <p>
        ChefSire is a cooking community. Members share recipes and posts, plan meals, explore drinks, and cook together.
      </p>
      <p>
        <Link href="/recipes" className="text-orange-600 underline underline-offset-2">Browse recipes</Link>
        {" "}or{" "}
        <Link href="/signup" className="text-orange-600 underline underline-offset-2">join ChefSire</Link>.
      </p>
      <SupportLine />
    </InfoShell>
  );
}

export function ContactPage() {
  return (
    <InfoShell title="Contact ChefSire">
      <p>
        Email{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="text-orange-600 underline underline-offset-2 break-all">
          {SUPPORT_EMAIL}
        </a>
        {" "}for help with your account, including signing in or a verification email that did not arrive.
      </p>
      <p>Please don&apos;t send passwords or payment card numbers by email.</p>
    </InfoShell>
  );
}
