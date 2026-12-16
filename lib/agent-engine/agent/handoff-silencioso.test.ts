import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { agentConfigSchema } from "@/lib/ai/guardrails-schema";
import { avisarLeadDaEscalacao } from "@/lib/agent-engine/agent/aviso-de-escalacao";
import type { ChannelAdapter } from "@/lib/agent-engine/channel-adapter";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const noopLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as Logger;

describe("handoff_silencioso", () => {
  it("aceita handoff_silencioso no agentConfigSchema", () => {
    const parsed = agentConfigSchema.parse({ handoff_silencioso: true });
    expect(parsed.handoff_silencioso).toBe(true);
  });

  it("avisarLeadDaEscalacao retorna sem enviar mensagem quando silencioso=true", async () => {
    const query = vi.fn();
    const sendMessage = vi.fn();
    const pool = { query } as unknown as pg.Pool;
    const channel = { sendMessage } as unknown as ChannelAdapter;

    const desfecho = await avisarLeadDaEscalacao(
      pool,
      {
        tenantId: "11111111-1111-4111-8111-111111111111",
        leadId: "22222222-2222-4222-8222-222222222222",
        conversationId: "33333333-3333-4333-8333-333333333333",
        channelSessionId: "44444444-4444-4444-8444-444444444444",
        jobId: "55555555-5555-4555-8555-555555555555",
        jobClaim: { worker_id: "claim-1", acquired_at: "2026-01-01T00:00:00.000000Z" },
      },
      {
        motivo: "pediu_humano",
        channel,
        optedOutThisTurn: false,
        now: new Date(),
        log: noopLog,
        silencioso: true,
      },
    );

    expect(desfecho).toEqual({ avisado: false, porque: "handoff_silencioso" });
    expect(query).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
