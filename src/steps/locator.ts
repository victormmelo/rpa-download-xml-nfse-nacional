import type { Locator, Page } from "playwright";

/**
 * Aceita CSS (`#id`, `.class`), ou XPath (`xpath=...` ou string começando com `//`).
 */
export function locatorFromSelector(page: Page, selector: string): Locator {
  const s = selector.trim();
  if (s.startsWith("xpath=")) {
    return page.locator(s);
  }
  if (s.startsWith("//") || s.startsWith("(//")) {
    return page.locator(`xpath=${s}`);
  }
  return page.locator(s);
}
