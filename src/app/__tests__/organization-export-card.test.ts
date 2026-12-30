// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrganizationExportCard } from "@/components/OrganizationExportCard";

const SUMMARY = {
  asOf: "2026-05-01T10:00:00.000Z",
  data: { rows: 1234 },
  files: { count: 3, bytes: 3 * 1024 * 1024 },
  parts: [
    { number: 1, files: 2, bytes: 2 * 1024 * 1024, after: "", until: "a_1" },
    { number: 2, files: 1, bytes: 1024 * 1024, after: "a_1", until: "b_2" },
  ],
};

function answer(body: unknown, status = 200) {
  const fetch = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function show(showRetention = false) {
  render(createElement(OrganizationExportCard, { showRetention }));
}

const load = () =>
  fireEvent.click(screen.getByRole("button", { name: "Show downloads" }));

const hrefOf = (name: RegExp) =>
  screen.getByRole("link", { name }).getAttribute("href");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the export card", () => {
  it("says what is in the export and asks nothing before it is wanted", () => {
    const fetch = answer(SUMMARY);

    show();

    expect(screen.getByText("Export everything")).toBeTruthy();
    expect(document.body.textContent).toContain(
      "passwords and access keys are not",
    );
    expect(document.body.textContent).not.toContain("30 days");
    expect(screen.queryByRole("link")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says on the hosted service how long the data stays", () => {
    show(true);

    expect(document.body.textContent).toContain("at least 30 days");
  });

  it("lists one plain download link for the data and each part", async () => {
    const fetch = answer(SUMMARY);
    show();

    load();
    await screen.findByRole("link", { name: /Data \(JSON\)/ });

    expect(fetch).toHaveBeenCalledWith("/api/organization-export");
    expect(hrefOf(/Data \(JSON\)/)).toBe(
      "/api/organization-export/download?part=data",
    );
    expect(hrefOf(/Files, part 1 of 2.*2 files.*2\.0 MB/)).toBe(
      "/api/organization-export/download?part=files&number=1&after=&until=a_1",
    );
    expect(hrefOf(/Files, part 2 of 2.*1 file\b.*1\.0 MB/)).toBe(
      "/api/organization-export/download?part=files&number=2&after=a_1&until=b_2",
    );
    for (const link of screen.getAllByRole("link")) {
      expect(link.hasAttribute("download")).toBe(true);
    }
    expect(screen.getByRole("status").textContent).toContain("3 downloads");
  });

  it("says when there are no uploaded files", async () => {
    answer({ ...SUMMARY, files: { count: 0, bytes: 0 }, parts: [] });
    show();

    load();
    await screen.findByRole("link", { name: /Data \(JSON\)/ });

    expect(screen.getByText("There are no uploaded files.")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("says when the list cannot be loaded, and can try again", async () => {
    answer({ error: "boom" }, 500);
    show();

    load();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not be loaded",
    );
    expect(screen.queryByRole("link")).toBeNull();
    answer(SUMMARY);
    load();
    await screen.findByRole("link", { name: /Data \(JSON\)/ });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
