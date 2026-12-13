/** Demo only: stands in for real email providers, which the demo never calls. */
class Unavailable {
  constructor() { throw new Error("Real sending isn't part of the demo."); }
}
export const Resend = Unavailable;
export const SESv2Client = Unavailable;
export const SendEmailCommand = Unavailable;
export const SendBulkEmailCommand = Unavailable;
export default Unavailable;
