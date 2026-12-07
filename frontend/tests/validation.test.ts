import { describe, expect, it } from "vitest";
import {
  changePasswordSchema,
  loginSchema,
  passwordSchema,
  passwordStrength,
  resetPasswordSchema,
} from "@/lib/validation/auth";

const messages = (r: {
  success: boolean;
  error?: { issues: { message: string; path: PropertyKey[] }[] };
}) => r.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("password policy (mirrors the API)", () => {
  it.each([
    ["short1", false],
    ["longenough", false], // no number
    ["12345678", false], // no letter
    ["goodpass1", true],
    ["a1" + "x".repeat(70), true], // 72 bytes
    ["a1" + "x".repeat(71), false], // 73 bytes
    ["pässwörd1" + "é".repeat(29), true], // 69 bytes
    ["pässwörd1" + "é".repeat(31), false], // 73 bytes: multi-byte characters count as bytes
  ])("%s → %s", (value, valid) => {
    expect(passwordSchema.safeParse(value).success).toBe(valid);
  });
});

describe("forms", () => {
  it("trims the login identifier", () => {
    expect(loginSchema.parse({ identifier: "  admin ", password: "x" }).identifier).toBe("admin");
  });

  it("requires matching confirmation", () => {
    const r = resetPasswordSchema.safeParse({
      newPassword: "goodpass1",
      confirmPassword: "goodpass2",
    });
    expect(messages(r)).toEqual(["confirmPassword: auth.validation.passwordsMismatch"]);
  });

  it("rejects reusing the current password", () => {
    const r = changePasswordSchema.safeParse({
      currentPassword: "goodpass1",
      newPassword: "goodpass1",
      confirmPassword: "goodpass1",
    });
    expect(messages(r)).toEqual(["newPassword: auth.validation.passwordSameAsCurrent"]);
  });
});

describe("passwordStrength", () => {
  it("scores length and variety", () => {
    expect(passwordStrength("")).toBe(0);
    expect(passwordStrength("abcdefg1")).toBe(1);
    expect(passwordStrength("Abcdefghijk1")).toBe(3);
    expect(passwordStrength("Abcdefghijk1!")).toBe(4);
  });
});
