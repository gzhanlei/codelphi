import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RegisterForm } from "../components/register-form";

const { postAuth, useState, useEffect, useRef } = vi.hoisted(() => ({
  postAuth: vi.fn(),
  useState: vi.fn((initial: unknown) => [initial, vi.fn()]),
  useEffect: vi.fn(),
  useRef: vi.fn((initial: unknown) => ({ current: initial })),
}));

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState,
  useEffect,
  useRef,
}));
vi.mock("../components/auth-form-shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("../components/auth-form-shared")>(),
  postAuth,
}));

describe("registration continuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    postAuth.mockResolvedValue({ status: 200, data: { ok: true } });
  });

  it("redirects a successful registration to the validated invitation next", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    const next = `/invitations/accept?token=${"a".repeat(42)}_x`;
    const form = RegisterForm({ locale: "en", next }) as ReactElement<{
      onSubmit: (event: { preventDefault: () => void }) => Promise<void>;
    }>;

    await form.props.onSubmit({ preventDefault: vi.fn() });
    expect(postAuth).toHaveBeenCalledWith("/api/auth/register", expect.objectContaining({ email: "" }));
    expect(assign).toHaveBeenCalledWith(next);
    vi.unstubAllGlobals();
  });
});
