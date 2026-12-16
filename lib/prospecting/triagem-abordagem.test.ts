import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({ llmEdgeConfigFromEnv: () => ({}) }));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({ loadPublishedAgentConfigById: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(), stageChangeReason: vi.fn() }));
vi.mock("@/lib/leads/posicao-de-entrada", () => ({ lerPosicaoDeEntrada: vi.fn() }));
vi.mock("@/lib/leads/campos-exigidos", () => ({ camposComAnexo: vi.fn(), settingsDoFunil: vi.fn(), validaCamposExigidos: vi.fn() }));

import { lerDecisaoDaTriagem, lerTriagemDaAbordagem, proximoPassoDaAbordagem, classificarRespostaDaAbordagem } from "./triagem-abordagem";
import type pg from "pg";
import { loadPublishedAgentConfigById } from "@/lib/agent-engine/agent/agent-config";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

describe("triagem da abordagem", () => {
  it("apresenta uma vez após a saudação e encerra após a resposta à oferta", () => {
    expect(proximoPassoDaAbordagem(false, "interessado")).toBe("apresentar");
    expect(proximoPassoDaAbordagem(false, "revisao")).toBe("revisao");
    expect(proximoPassoDaAbordagem(false, "nao_interessado")).toBe("nao_interessado");
    expect(proximoPassoDaAbordagem(true, "interessado")).toBe("interessado");
    expect(proximoPassoDaAbordagem(true, "nao_interessado")).toBe("nao_interessado");
    expect(proximoPassoDaAbordagem(true, "revisao")).toBe("revisao");
  });
  it.each(["interessado", "nao_interessado", "revisao"] as const)("aceita a decisão %s", (decisao) => {
    expect(lerDecisaoDaTriagem(JSON.stringify({ decisao }))).toBe(decisao);
  });
  it.each(["", "sim", '{"decisao":"talvez"}', '{"outra":"interessado"}'])("encaminha saída inválida para revisão", (texto) => {
    expect(lerDecisaoDaTriagem(texto)).toBe("revisao");
  });
  it("aceita JSON em bloco de código", () => {
    expect(lerDecisaoDaTriagem("```json\n{\"decisao\":\"interessado\"}\n```")).toBe("interessado");
  });
  it("classifica com o agente da campanha e encaminha falhas para revisão", async () => {
    const triagem = { campanhaId: "c", agenteId: "a", negocioId: "l", pipelineId: "p",
      etapaInicial: "i", etapaInteressado: "q", etapaNaoInteressado: "n", apresentou: true };
    vi.mocked(loadPublishedAgentConfigById).mockResolvedValue({ model: "modelo", provider: "provedor", credentialId: null } as never);
    vi.mocked(runModelCall).mockResolvedValue({ result: { text: '{"decisao":"interessado"}' } } as never);
    expect(await classificarRespostaDaAbordagem({} as pg.Pool, "org", "contato", triagem, "Sí, mándamela")).toBe("interessado");
    vi.mocked(runModelCall).mockRejectedValueOnce(new Error("indisponível"));
    expect(await classificarRespostaDaAbordagem({} as pg.Pool, "org", "contato", triagem, "Sí")).toBe("revisao");
    vi.mocked(loadPublishedAgentConfigById).mockRejectedValueOnce(new Error("indisponível"));
    expect(await classificarRespostaDaAbordagem({} as pg.Pool, "org", "contato", triagem, "Sí")).toBe("revisao");
  });
  it("limita a leitura à organização e conversa", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await lerTriagemDaAbordagem({ query } as unknown as pg.Pool, "org", "conversa")).toBeNull();
    expect(query.mock.calls[0]?.[1]).toEqual(["org", "conversa"]);
    expect(query.mock.calls[0]?.[0]).toContain("p.organization_id=$1");
  });
  it("recupera o destino e a fase da campanha", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ campaign_id: "c", agent_id: "a", lead_id: "l",
      pipeline_id: "p", initial_id: "i", qualified_id: "q", negative_id: "n", apresentou: true }] });
    expect(await lerTriagemDaAbordagem({ query } as unknown as pg.Pool, "org", "conversa")).toMatchObject({
      campanhaId: "c", negocioId: "l", etapaInteressado: "q", etapaNaoInteressado: "n", apresentou: true,
    });
  });
});
