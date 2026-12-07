import { describe, expect, it } from "vitest";

import { campaignConfigSchema } from "@/lib/prospecting/schema";
import { SQL_CONTAR_ENVIO_AUTOMATICO } from "@/lib/prospecting/saida-configuravel";

const BASE_CONFIG = {
  channel_session_id: "11111111-1111-4111-8111-111111111111",
  agent_id: "22222222-2222-4222-8222-222222222222",
  pipeline_id: "33333333-3333-4333-8333-333333333333",
  stage_id: "44444444-4444-4444-8444-444444444444",
  qualified_stage_id: "55555555-5555-4555-8555-555555555555",
  instruction: "Apresentação natural da empresa em espanhol.",
  qualification: "Lead aceita receber proposta comercial.",
  legal_basis_ref: "LIA-2026-01",
};

describe("omitir_saida na campanha de prospecção", () => {
  it("mantém omitir_saida opcional no schema e aceita true/false", () => {
    const padrao = campaignConfigSchema.parse(BASE_CONFIG);
    expect(padrao.omitir_saida).toBeUndefined();
    expect(padrao.exit_offer).toBe("first_message");

    const semRodape = campaignConfigSchema.parse({ ...BASE_CONFIG, omitir_saida: true });
    expect(semRodape.omitir_saida).toBe(true);
    expect(semRodape.exit_offer).toBe("first_message");
  });

  it("SQL_CONTAR_ENVIO_AUTOMATICO não reserva saída na 2ª mensagem quando omitir_saida está ativo", () => {
    expect(SQL_CONTAR_ENVIO_AUTOMATICO).toContain("omitir_saida");
    expect(SQL_CONTAR_ENVIO_AUTOMATICO).toContain(
      "not coalesce((c.config->>'omitir_saida')::boolean, false)",
    );
  });
});
