import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { fecharConversasAoPerder } from "@/lib/leads/fechar-conversas-ao-perder";

type AdminClient = SupabaseClient;

describe("fecharConversasAoPerder", () => {
  it("atualiza conversas open/claimed do contato na organização para closed", async () => {
    const inFn = vi.fn().mockResolvedValue({ error: null });
    const eqContact = vi.fn(() => ({ in: inFn }));
    const eqOrg = vi.fn(() => ({ eq: eqContact }));
    const updateFn = vi.fn(() => ({ eq: eqOrg }));
    const fromFn = vi.fn(() => ({ update: updateFn }));

    await fecharConversasAoPerder({ from: fromFn } as unknown as AdminClient, {
      organizationId: "11111111-1111-4111-8111-111111111111",
      contactId: "22222222-2222-4222-8222-222222222222",
      nowIso: "2026-12-07T22:00:00.000Z",
    });

    expect(fromFn).toHaveBeenCalledWith("conversations");
    expect(updateFn).toHaveBeenCalledWith({
      status: "closed",
      closed_at: "2026-12-07T22:00:00.000Z",
      updated_at: "2026-12-07T22:00:00.000Z",
    });
    expect(eqOrg).toHaveBeenCalledWith("organization_id", "11111111-1111-4111-8111-111111111111");
    expect(eqContact).toHaveBeenCalledWith("contact_id", "22222222-2222-4222-8222-222222222222");
    expect(inFn).toHaveBeenCalledWith("status", ["open", "claimed"]);
  });

  it("não lança erro quando o banco retorna falha (falha baixa)", async () => {
    const inFn = vi.fn().mockResolvedValue({ error: { message: "db error" } });
    const fromFn = vi.fn(() => ({
      update: () => ({ eq: () => ({ eq: () => ({ in: inFn }) }) }),
    }));

    await expect(
      fecharConversasAoPerder({ from: fromFn } as unknown as AdminClient, {
        organizationId: "11111111-1111-4111-8111-111111111111",
        contactId: "22222222-2222-4222-8222-222222222222",
      }),
    ).resolves.toBeUndefined();
  });
});
