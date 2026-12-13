import { z } from "zod";

/** Company branding. Safe to import from the browser and the server. */

const hex = (example: string) => z.string().regex(/^#[0-9a-fA-F]{6}$/, `Enter a color like ${example}.`);

/** BlastLine's own look until a company adds its name, logo and colors in Settings. */
export const DEFAULT_BRANDING = {
  companyName: "Your Company",
  logoUrl: "",
  primaryColor: "#FFD400",
  secondaryColor: "#F5B400",
  neutralColor: "#16181D",
};

export const brandingSchema = z.object({
  companyName: z.string().trim().min(1, "Add a company name.").max(80),
  // Empty means no logo: the header shows the company name instead.
  logoUrl: z.string().regex(/^\/(brand|api\/assets)\/[\w./-]+$/, "Upload the logo again.").or(z.literal("")),
  primaryColor: hex("#FFD400"),
  // Settings saved before these existed still load.
  secondaryColor: hex("#F5B400").default(DEFAULT_BRANDING.secondaryColor),
  neutralColor: hex("#16181D").default(DEFAULT_BRANDING.neutralColor),
});

export type Branding = z.infer<typeof brandingSchema>;
export type BrandColors = Pick<Branding, "primaryColor" | "secondaryColor" | "neutralColor">;

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export const luminance = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((start) => channel(Number.parseInt(color.slice(start, start + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

/** White or the brand's dark gray, whichever reads better on the color. */
export function textOnColor(color: string, dark = "#16181d") {
  return contrast(color, "#ffffff") >= contrast(color, dark) ? "#ffffff" : dark;
}

/** The paper plane, the same shapes as the in-app mark. */
const PLANE = {
  wing: "M21.6 2.4 2.4 9.6l7.6 3.9z",
  body: "M21.6 2.4 10.7 14.2l3.8 7.4z",
  tail: "M9.8 14.4l.1 5.6 2.7-3.1z",
};

/** The browser-tab icon in the brand's two colors. Solid shapes only, so it reads on light and dark tabs. */
export function faviconSvg({ primaryColor, secondaryColor }: Pick<BrandColors, "primaryColor" | "secondaryColor">) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${primaryColor}" d="${PLANE.wing}"/><path fill="${secondaryColor}" d="${PLANE.body}"/><path fill="${secondaryColor}" d="${PLANE.tail}"/></svg>`;
}

export const faviconDataUrl = (colors: Pick<BrandColors, "primaryColor" | "secondaryColor">) =>
  `data:image/svg+xml,${encodeURIComponent(faviconSvg(colors))}`;

/** Everything else in the palette derives from these in globals.css. */
export const brandVariables = ({ primaryColor, secondaryColor, neutralColor }: BrandColors) => ({
  "--brand-primary": primaryColor,
  "--brand-secondary": secondaryColor,
  "--brand-neutral": neutralColor,
  "--brand-on-primary": textOnColor(primaryColor, neutralColor),
});
