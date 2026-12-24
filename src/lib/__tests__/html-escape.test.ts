import { describe, it, expect } from "vitest";
import { escapeHtml, htmlToText } from "@/lib/html-escape";

describe("escapeHtml", () => {
  it("escapes the five characters that matter in HTML text and attributes", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });

  it("escapes an ampersand once, before the other entities", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });

  it("leaves plain text alone", () => {
    expect(escapeHtml("Asset Tracker 1.0")).toBe("Asset Tracker 1.0");
  });
});

describe("htmlToText", () => {
  it("drops the tags and gives back escaped values as typed", () => {
    const value = `<b>O'Neil & "Co"</b> &lt;`;

    expect(htmlToText(`<p>${escapeHtml(value)} left</p>`)).toBe(
      `${value} left`,
    );
  });
});
