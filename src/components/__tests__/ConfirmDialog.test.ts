// @vitest-environment happy-dom
import { createElement, type ReactNode } from "react";
import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfirmProvider, useConfirm } from "../ConfirmDialog";

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(ConfirmProvider, null, children);

describe("useConfirm", () => {
  it("resolves true when the action is confirmed", async () => {
    const { result } = renderHook(() => useConfirm(), { wrapper });
    let answer!: Promise<boolean>;
    act(() => {
      answer = result.current({
        title: "Delete item?",
        confirmLabel: "Delete",
      });
    });

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    await expect(answer).resolves.toBe(true);
  });

  it("resolves false when cancelled", async () => {
    const { result } = renderHook(() => useConfirm(), { wrapper });
    let answer!: Promise<boolean>;
    act(() => {
      answer = result.current({ title: "Discard changes?" });
    });

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    await expect(answer).resolves.toBe(false);
  });

  it("cancels an open request when a second one arrives", async () => {
    const { result } = renderHook(() => useConfirm(), { wrapper });
    let first!: Promise<boolean>;
    act(() => {
      first = result.current({ title: "First?" });
    });
    act(() => {
      void result.current({ title: "Second?" });
    });

    await expect(first).resolves.toBe(false);
  });

  it("throws outside the provider", () => {
    expect(() => renderHook(() => useConfirm())).toThrow(
      "useConfirm must be used inside <ConfirmProvider>",
    );
  });
});
