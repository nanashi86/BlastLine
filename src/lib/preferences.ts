import { z } from "zod";
import { DEFAULT_TIME_ZONE } from "@/lib/countdown";
import { isValidEmail } from "@/lib/recipients";

/** Workspace defaults. Safe to import from the browser and the server. */
export const preferencesSchema = z.object({
  senderName: z.string().trim().max(120),
  senderEmail: z.string().trim().refine((value) => !value || isValidEmail(value), "Enter a valid sender email, or leave it blank."),
  faxFromName: z.string().trim().max(120),
  callerId: z.string().trim().max(40),
  timeZone: z.string().min(1),
  sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a send time."),
});

export type Preferences = z.infer<typeof preferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = {
  senderName: "",
  senderEmail: "",
  faxFromName: "",
  callerId: "",
  timeZone: DEFAULT_TIME_ZONE,
  sendTime: "09:00",
};
