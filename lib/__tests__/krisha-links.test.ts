import { describe, expect, it } from "vitest";
import { parseKrishaListingLink } from "@/lib/krisha-links";

describe("parseKrishaListingLink", () => {
  it.each([
    "https://krisha.kz/a/show/123456",
    " krisha.kz/a/show/123456/?utm_source=share#photos ",
    "https://www.krisha.kz/a/show/123456",
  ])("stores a canonical link for %s", (input) => {
    expect(parseKrishaListingLink(input)).toEqual({ id: 123456, url: "https://krisha.kz/a/show/123456" });
  });

  it.each([
    "https://krisha.kz.example.com/a/show/123456",
    "https://example.com/?url=https://krisha.kz/a/show/123456",
    "https://agent:password@krisha.kz/a/show/123456",
    "https://krisha.kz:1234/a/show/123456",
    "https://krisha.kz/prodazha/kvartiry/shymkent/",
    "https://krisha.kz/a/show/0",
    "https://krisha.kz/a/show/9007199254740992",
    "javascript:alert(1)",
  ])("rejects %s", (input) => {
    expect(parseKrishaListingLink(input)).toBeNull();
  });
});
