import { describe, expect, it } from "vitest";
import { config } from "../../proxy";

function matches(pathname: string): boolean {
  const pattern = config.matcher[0];
  return new RegExp(`^${pattern}$`).test(pathname);
}

describe("proxy matcher", () => {
  it("keeps gate, public API and admin paths behind the gate", () => {
    expect(matches("/")).toBe(true);
    expect(matches("/zapis")).toBe(true);
    expect(matches("/api/public/slots")).toBe(true);
    expect(matches("/api/admin/dashboard")).toBe(true);
    expect(matches("/admin")).toBe(true);
  });

  it("excludes the gate page, gate API and Telegram webhook", () => {
    expect(matches("/gate")).toBe(false);
    expect(matches("/api/gate")).toBe(false);
    expect(matches("/api/telegram/webhook")).toBe(false);
    expect(matches("/api/telegram/webhook/extra")).toBe(false);
  });

  it("does not accidentally exclude lookalike webhook paths", () => {
    expect(matches("/api/telegram/webhookx")).toBe(true);
    expect(matches("/api/telegram/other")).toBe(true);
  });
});
