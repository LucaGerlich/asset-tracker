// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost:3000/assets?tab=x" }
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The router's view of the URL lags behind (pending navigation): it keeps
// returning the params from the first render.
let routerParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => routerParams,
  usePathname: () => "/assets",
}));

import { useUrlState } from "../useUrlState";

const useTableState = () => useUrlState({ search: "", page: "1" });

describe("useUrlState", () => {
  beforeEach(() => {
    routerParams = new URLSearchParams();
    window.history.replaceState(null, "", "/assets?tab=x");
  });

  it("keeps typed text while the router still reports the old URL", () => {
    const { result, rerender } = renderHook(useTableState);
    act(() => result.current[1]({ search: "K" }));
    act(() => result.current[1]({ search: "K9" }));
    act(() => result.current[1]({ search: "K9P" }));
    rerender();
    rerender();
    expect(result.current[0].search).toBe("K9P");
  });

  it("writes non-default values to the URL and keeps unrelated params", () => {
    const { result } = renderHook(useTableState);
    act(() => result.current[1]({ search: "K9P", page: "1" }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("search")).toBe("K9P");
    expect(params.get("tab")).toBe("x");
    expect(params.has("page")).toBe(false);
  });

  it("reads the initial value from the URL", () => {
    routerParams = new URLSearchParams("search=abc&page=3");
    const { result } = renderHook(useTableState);
    expect(result.current[0]).toEqual({ search: "abc", page: "3" });
  });

  it("follows back and forward navigation", () => {
    const { result } = renderHook(useTableState);
    act(() => {
      window.history.replaceState(null, "", "/assets?search=old");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current[0].search).toBe("old");
  });
});
