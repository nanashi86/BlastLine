// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignLinkField, LINK_HINT, useAutoLinkCampaign, type CampaignLink } from "@/components/composer/campaign-link-field";
import { SalesforceConnectionProvider } from "@/components/salesforce-connection";
import { SEARCH_DEBOUNCE_MS } from "@/components/ui/source-combobox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = () => {};

const CAMPAIGNS = [
  { id: "701000000000001AAA", name: "Flu Season 2026", badges: ["2,400 contacts", "100 leads"] },
  { id: "701000000000002AAA", name: "East Region Webinar", badges: ["180 contacts"] },
];
const STATUS = { mode: "live", connected: true, problem: null, environment: "production", environments: [],
  session: { displayName: "Jordan Lee", username: "e", email: "", orgId: "00D", orgName: "Acme Labs", isSandbox: false, instanceUrl: "https://x", connectedAt: 1, expired: false } };

const wait = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
let container: HTMLDivElement;
let root: Root;
let changes: CampaignLink[];

beforeEach(() => {
  changes = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/status") ? STATUS : { sources: CAMPAIGNS }))));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

/** The Campaign field as the compose screen uses it, holding its own value. */
function Field({ initial }: { initial: CampaignLink }) {
  const [value, setValue] = useState(initial);
  return createElement(CampaignLinkField, { id: "campaign", value, onChange: (next: CampaignLink) => { changes.push(next); setValue(next); } });
}
const render = async (initial: CampaignLink) => {
  act(() => root.render(createElement(SalesforceConnectionProvider, null, createElement(Field, { initial }))));
  await wait();
};
const input = () => container.querySelector<HTMLInputElement>('[role="combobox"]');
const type = async (text: string) => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input()!, text);
    input()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(SEARCH_DEBOUNCE_MS + 20);
};
const key = (k: string) => act(() => { input()!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
const options = () => [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");

describe("Campaign link field", () => {
  it("starts unlinked and says it's optional", async () => {
    await render({ campaignName: "" });
    expect(input()?.placeholder).toBe("Optional");
    expect(input()?.title).toBe(LINK_HINT);
    expect(container.textContent).toContain(LINK_HINT);
  });

  it("searches campaigns and links one with the keyboard", async () => {
    await render({ campaignName: "" });
    act(() => input()!.focus());
    await wait();
    expect(options()).toHaveLength(2);
    expect(options()[0]).toContain("100 leads");
    await type("east");
    expect(options()).toEqual([expect.stringContaining("East Region Webinar"), expect.stringContaining("as a label")]);
    key("Enter");
    expect(changes.at(-1)).toEqual({ campaignName: "East Region Webinar", salesforceCampaignId: "701000000000002AAA" });
    expect(container.querySelector('[aria-label="Unlink campaign"]')).not.toBeNull();
    expect(container.textContent).toContain("East Region Webinar");
  });

  it("shows a linked campaign with an X that unlinks it", async () => {
    await render({ campaignName: "Flu Season 2026", salesforceCampaignId: "701000000000001AAA" });
    expect(input()).toBeNull();
    expect(container.querySelector("button#campaign")?.textContent).toContain("Flu Season 2026");
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Unlink campaign"]')!.click());
    expect(changes.at(-1)).toEqual({ campaignName: "" });
    expect(input()).not.toBeNull();
  });

  it("keeps a typed name as a plain label when it isn't a campaign", async () => {
    await render({ campaignName: "" });
    act(() => input()!.focus());
    await wait();
    await type("Q4 push");
    expect(container.textContent).not.toContain("No matching campaigns found.");
    expect(options().at(-1)).toContain("Use “Q4 push” as a label");
    key("Enter");
    expect(changes.at(-1)).toEqual({ campaignName: "Q4 push" });
    expect(container.querySelector('[aria-label="Clear campaign"]')).not.toBeNull();
  });

  it("offers a sign-in instead of campaigns when Salesforce is signed out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...STATUS, connected: false, session: null }))));
    await render({ campaignName: "" });
    act(() => input()!.focus());
    await wait();
    expect(container.textContent).toContain("Sign in with Salesforce");
    expect(options()).toHaveLength(0);
  });
});

describe("auto-linking from the audience", () => {
  type Source = { kind: string; sourceId: string } | undefined;
  let setSource: (source: Source, label?: string) => void = () => {};
  let setLinkOutside: (link: CampaignLink) => void = () => {};
  let latest: CampaignLink = { campaignName: "" };

  function Harness({ initial }: { initial: CampaignLink }) {
    const [audience, setAudience] = useState<{ source: Source; label?: string }>({ source: undefined });
    const [link, setLink] = useState(initial);
    setSource = (source, label) => setAudience({ source, label });
    setLinkOutside = setLink;
    latest = link;
    useAutoLinkCampaign({ source: audience.source, label: audience.label, current: link, ready: true, apply: setLink });
    return null;
  }
  const mount = async (initial: CampaignLink = { campaignName: "" }) => { act(() => root.render(createElement(Harness, { initial }))); await wait(); };
  const campaign = (n: number) => ({ kind: "salesforce-campaign", sourceId: `70100000000000${n}AAA` });

  it("links the campaign the recipients came from", async () => {
    await mount();
    act(() => setSource(campaign(1), "Flu Season 2026"));
    expect(latest).toEqual({ campaignName: "Flu Season 2026", salesforceCampaignId: "701000000000001AAA" });
    // Switching to another campaign follows along, since the link was automatic.
    act(() => setSource(campaign(2), "East Region Webinar"));
    expect(latest.salesforceCampaignId).toBe("701000000000002AAA");
  });

  it("leaves a cleared or hand-picked link alone", async () => {
    await mount();
    act(() => setSource(campaign(1), "Flu Season 2026"));
    act(() => setLinkOutside({ campaignName: "" }));
    await wait();
    expect(latest).toEqual({ campaignName: "" });
    act(() => setLinkOutside({ campaignName: "Q4 push" }));
    act(() => setSource(campaign(2), "East Region Webinar"));
    expect(latest).toEqual({ campaignName: "Q4 push" });
  });

  it("doesn't link saved lists or CSVs", async () => {
    await mount();
    act(() => setSource({ kind: "list", sourceId: "abc" }, "My list"));
    expect(latest).toEqual({ campaignName: "" });
  });
});
