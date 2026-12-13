// @vitest-environment jsdom
import { createElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_DEBOUNCE_MS, SourceCombobox, type ComboboxSource } from "@/components/ui/source-combobox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = () => {};

const SOURCES: ComboboxSource[] = [
  { id: "701A", name: "Spring Season Bulletin", badges: ["2,610 contacts", "250 leads"] },
  { id: "701B", name: "Fall Client Update", badges: ["2,140 contacts"] },
  { id: "701C", name: "East Region Webinar Invite", badges: ["180 contacts"] },
];

let container: HTMLDivElement;
afterEach(() => { container?.remove(); vi.useRealTimers(); });

function mount(onPick = vi.fn(), sources = SOURCES) {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(createElement(SourceCombobox, { sources, onPick, label: "Search Salesforce campaigns", noun: "campaigns" })));
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
  const type = (text: string) => {
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + 10); });
  };
  const key = (k: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  const options = () => [...container.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  return { input, type, key, options, onPick };
}

describe("SourceCombobox", () => {
  it("lists everything with badges, then filters as you type", () => {
    const { input, type, options } = mount();
    expect(input.placeholder).toBe("Search 3 campaigns");
    expect(options()).toHaveLength(3);
    expect(options()[0]).toContain("250 leads");
    type("update");
    expect(options()).toHaveLength(1);
    expect(options()[0]).toContain("Fall Client Update");
    expect(container.textContent).toContain("1 of 3 campaigns");
  });

  it("shows an empty state and clears with the X", () => {
    const { type, options, input } = mount();
    type("nothing like this");
    expect(options()).toHaveLength(0);
    expect(container.textContent).toContain("No matching campaigns found.");
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click());
    expect(input.value).toBe("");
    expect(options()).toHaveLength(3);
  });

  it("moves with the arrow keys and picks with Enter", () => {
    const { key, onPick, input } = mount();
    key("ArrowDown");
    key("ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toContain("701C");
    key("ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toContain("701A");
    key("ArrowUp");
    key("Enter");
    expect(onPick).toHaveBeenCalledWith(SOURCES[2]);
  });

  it("picks the first match when Enter comes before the pause", () => {
    const { key, onPick, input } = mount();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "east");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    key("Enter");
    expect(onPick).toHaveBeenCalledWith(SOURCES[2]);
  });

  it("picks on click", () => {
    const { onPick } = mount();
    act(() => container.querySelectorAll<HTMLElement>('[role="option"]')[1].click());
    expect(onPick).toHaveBeenCalledWith(SOURCES[1]);
  });
});
