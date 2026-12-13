import { createHmac, timingSafeEqual } from "node:crypto";
import { getConfig } from "@/lib/config";

const sign = (email: string, secret: string) =>
  createHmac("sha256", secret).update(email).digest("base64url").slice(0, 22);

export function unsubscribeToken(email: string, secret = getConfig().unsubscribeSecret) {
  return `${Buffer.from(email).toString("base64url")}.${sign(email, secret)}`;
}

export function readUnsubscribeToken(token: string, secret = getConfig().unsubscribeSecret) {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const email = Buffer.from(encoded, "base64url").toString("utf8");
  const expected = Buffer.from(sign(email, secret));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  return email;
}

export const unsubscribePageUrl = (baseUrl: string, email: string) =>
  `${baseUrl}/unsubscribe?t=${unsubscribeToken(email)}`;

export const oneClickUnsubscribeUrl = (baseUrl: string, email: string) =>
  `${baseUrl}/api/unsubscribe?t=${unsubscribeToken(email)}`;
