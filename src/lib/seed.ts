import { blankDocument, BODY_PLACEHOLDER, type EmailDocument } from "@/lib/email/document";
import { emptyCoverSheet, type FaxTemplateContent } from "@/lib/fax/document";

const body = (html: string): EmailDocument => ({ ...blankDocument(), body: html });

const bulletin: EmailDocument = {
  header: {
    enabled: true,
    preheader: "The numbers, the news, and what it means for you.",
    logoSrc: "",
    logoAlt: "Your Company",
    logoWidth: 180,
    bannerColor: "#353536",
  },
  hero: { enabled: true, imageSrc: "", alt: "", linkUrl: "", width: 640 },
  body: `<h2>Weekly update headline</h2><p>${BODY_PLACEHOLDER}</p><table style="border-collapse: collapse; width: 100%"><tbody><tr><td style="width: 50%; background-color: #14233C; border: 1px solid #14233C"><p><strong><span style="color: #ffffff">WHAT WE HEARD</span></strong></p></td><td style="width: 50%; background-color: #FFC72C; border: 1px solid #FFC72C"><p><strong>WHAT WE'RE DOING</strong></p></td></tr><tr><td><p>Challenge</p></td><td><p>How we're responding</p></td></tr></tbody></table>`,
  cta: {
    enabled: true,
    text: "View the Full Trends Report",
    url: "",
    backgroundColor: "#FFC72C",
    textColor: "#14233C",
    align: "center",
  },
  footer: {
    note: `<p><strong>QUESTIONS?</strong><br>Reply to this email or contact your account representative. We're here Monday to Friday, 8:00 a.m. to 6:00 p.m.</p><p>Find guides and answers anytime at <a href="https://example.com/help">example.com/help</a>.</p>`,
    noteBackground: "#353536",
    noteTextColor: "#ffffff",
    orgName: "Your Company",
    address: "",
    socialLinks: [
      { label: "LinkedIn", url: "" },
      { label: "Facebook", url: "" },
      { label: "X", url: "" },
      { label: "Website", url: "" },
    ],
  },
};

/** A simple shared frame for the two general presets. */
const withBanner = (html: string, preheader: string, ctaText: string): EmailDocument => ({
  ...bulletin,
  header: { ...bulletin.header, preheader },
  hero: { ...bulletin.hero, enabled: false },
  body: html,
  cta: { ...bulletin.cta, text: ctaText },
});

const clinicalBulletin = withBanner(
  `<h2>Clinical bulletin headline</h2><p>${BODY_PLACEHOLDER}</p><h3>What's changing</h3><ul><li><p>Key update</p></li><li><p>Who it affects</p></li><li><p>When it takes effect</p></li></ul><h3>What to do</h3><p>Describe any action your clients should take.</p>`,
  "An important clinical update for your practice.",
  "Read the Full Bulletin",
);

const operationalAnnouncement = withBanner(
  `<h2>Hi {{FirstName|there}},</h2><p>${BODY_PLACEHOLDER}</p><table style="border-collapse: collapse; width: 100%"><tbody><tr><th><p>Effective date</p></th><td><p>Add the date</p></td></tr><tr><th><p>What's changing</p></th><td><p>Add the change</p></td></tr><tr><th><p>Action needed</p></th><td><p>Add any action, or None</p></td></tr></tbody></table><p>Questions? Contact your local sales representative.</p>`,
  "An operational update for {{Company|your practice}}.",
  "View the Details",
);

const operationalFax: FaxTemplateContent = {
  fromName: "",
  includeCover: true,
  cover: { ...emptyCoverSheet(), department: "Client Services", memo: "Operational update enclosed. Please route to your office manager." },
};

type SeedTemplate = { id: string; name: string; subject: string } & (
  | { mode: "email"; document: EmailDocument }
  | { mode: "fax"; fax: FaxTemplateContent }
);

export const SEED_TEMPLATES: SeedTemplate[] = [
  {
    id: "tpl-trends-bulletin",
    name: "Client Bulletin / Trends Report",
    mode: "email",
    subject: "This month's trends for {{Company|your practice}}",
    document: bulletin,
  },
  {
    id: "tpl-clinical-bulletin",
    name: "Clinical Bulletin",
    mode: "email",
    subject: "Clinical bulletin for {{Company|your practice}}",
    document: clinicalBulletin,
  },
  {
    id: "tpl-operational-announcement",
    name: "Operational Announcement",
    mode: "email",
    subject: "Operational update for {{Company|your practice}}",
    document: operationalAnnouncement,
  },
  {
    id: "tpl-fax-operational",
    name: "Operational Announcement (Fax)",
    mode: "fax",
    subject: "Operational update",
    fax: operationalFax,
  },
  {
    id: "tpl-announcement",
    name: "Announcement",
    mode: "email",
    subject: "A quick update for {{Company|your team}}",
    document: body(`<h2>Hi {{FirstName|there}},</h2><p>We have some news we wanted you to hear from us first.</p><p>Write your main message here. Keep it to a few short lines, then tell people exactly what you'd like them to do next.</p><ul><li><p>What is changing</p></li><li><p>When it takes effect</p></li><li><p>Who to contact with questions</p></li></ul><p>Thanks,<br>The team</p>`),
  },
  {
    id: "tpl-event",
    name: "Event invite",
    mode: "email",
    subject: "{{FirstName|You're}} invited: join us next month",
    document: body(`<h2>You're invited, {{FirstName|friend}}.</h2><p>We'd love to have someone from {{Company|your team}} join us.</p><table style="border-collapse: collapse"><tbody><tr><th><p>Date</p></th><td><p>Add the date</p></td></tr><tr><th><p>Time</p></th><td><p>Add the time</p></td></tr><tr><th><p>Place</p></th><td><p>Add the location or link</p></td></tr></tbody></table><p>Reply to this email to save your seat.</p>`),
  },
];

export const SEED_LISTS = [
  {
    id: "list-sample",
    name: "Sample list (test addresses)",
    columns: ["Email", "First Name", "Last Name", "Company"],
    rows: [
      { Email: "ana.reyes@example.com", "First Name": "Ana", "Last Name": "Reyes", Company: "Northgate Clinic" },
      { Email: "sam.okafor@example.com", "First Name": "Sam", "Last Name": "Okafor", Company: "Lakeside Family Medicine" },
      { Email: "mei.tanaka@example.com", "First Name": "Mei", "Last Name": "Tanaka", Company: "Harbor Pediatrics" },
      { Email: "jon.fischer@example.com", "First Name": "Jon", "Last Name": "Fischer", Company: "Summit Urgent Care" },
      { Email: "priya.nair@example.com", "First Name": "Priya", "Last Name": "Nair", Company: "Riverbend Health" },
    ],
  },
];
