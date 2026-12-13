import { SESv2Client } from "@aws-sdk/client-sesv2";
import { getConfig } from "@/lib/config";
import { MockTransport } from "./mock";
import { ResendTransport } from "./resend";
import { SesTransport } from "./ses";
import type { EmailTransportService } from "./types";

/** Add new providers here, such as Microsoft Graph or Amazon SES. */
export function createTransport(config = getConfig()): EmailTransportService {
  switch (config.emailProvider) {
    case "resend":
      return new ResendTransport(config.resendApiKey);
    case "ses":
      return new SesTransport({
        // Credentials come from AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, or the server's AWS role.
        // A blank region must show as a setup message, not crash the app. Sending stays blocked until it is set.
        client: new SESv2Client({ region: config.awsRegion || "us-east-1" }),
        maxPerSecond: config.sesMaxPerSecond,
        configurationSet: config.sesConfigurationSet,
      });
    default:
      return new MockTransport();
  }
}

export type { DeliveryEvent, EmailTransportService, OutboundEmail, DeliveryResult, InlineImage } from "./types";
export { SendFailure } from "./types";
