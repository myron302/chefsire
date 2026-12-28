/**
 * The bounds on every outbound call the server makes through an SDK client rather than `fetch`: OpenAI, R2 (S3) and SMTP.
 *
 * #1591 bounded every `fetch`, and its guard parses for `fetch(...)`, so these three were invisible to it. Each had a default that a
 * member's request could wait on far longer than anyone would:
 *  - OpenAI: 10 minutes per attempt, retried twice. Two meal-planner endpoints await it while the member waits.
 *  - S3 (R2 uploads and private files): no socket timeout at all. An endpoint that accepts the connection and goes quiet holds the
 *    upload, and the member, open indefinitely.
 *  - SMTP (nodemailer): 2 minutes to connect, 30 s for the greeting, then 10 minutes of socket silence. Sign-up awaits the verification
 *    email, so a stalled mail server hangs a new member's sign-up.
 *
 * Every construction of these clients goes through this file, and `outbound-clients.test.ts` both proves each bound against a local
 * server that never answers and fails CI on a `new OpenAI(`, `new S3Client(` or `createTransport(` anywhere else in the server.
 *
 * Each caller already handles a failure: the AI endpoints fall back to static data, uploads answer an error, and the mailer reports a
 * failed send. A timeout is just a failure that arrives on time.
 */
import OpenAI from "openai";
import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

/** Per attempt, and there is no second attempt: the member is waiting, and the caller falls back on failure. */
export const OPENAI_TIMEOUT_MS = 30_000;
export const OPENAI_MAX_RETRIES = 0;

export function openAIClient(apiKey: string, options: { baseURL?: string } = {}): OpenAI {
  return new OpenAI({ apiKey, ...options, timeout: OPENAI_TIMEOUT_MS, maxRetries: OPENAI_MAX_RETRIES });
}

/**
 * `socketTimeout` is socket INACTIVITY: a large upload that keeps moving is never cut off, only silence is. Not `requestTimeout`, which in
 * this SDK version is an elapsed-time deadline (and only logs, unless `throwOnRequestTimeout` is set) -- it would abort a slow but
 * progressing multipart part at the deadline, and again on every retry (Codex, #1597; B4 is that case). The SDK retries a timeout as
 * transient (three attempts by default), so the member's worst case on a silent peer is attempts x silence: capped at two, 40 s.
 */
export const S3_CONNECTION_TIMEOUT_MS = 5_000;
export const S3_SOCKET_TIMEOUT_MS = 20_000;
export const S3_MAX_ATTEMPTS = 2;

export function s3Client(config: Omit<S3ClientConfig, "requestHandler" | "maxAttempts">): S3Client {
  return new S3Client({ ...config, maxAttempts: S3_MAX_ATTEMPTS, requestHandler: { connectionTimeout: S3_CONNECTION_TIMEOUT_MS, socketTimeout: S3_SOCKET_TIMEOUT_MS } });
}

export const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 } as const;

/** The timeouts are applied last, so a caller's options cannot remove them. */
export function smtpTransport(options: SMTPTransport.Options) {
  return nodemailer.createTransport({ ...options, ...SMTP_TIMEOUTS });
}
