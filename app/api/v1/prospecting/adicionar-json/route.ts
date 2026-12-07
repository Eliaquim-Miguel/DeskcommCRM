import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ProspectingError } from "@/lib/prospecting/provider";
import { lerPlanilhaDeProspeccao, PLANILHA_MAX_LINHAS } from "@/lib/prospecting/planilha";
import { adicionarEmpresasDaPlanilha } from "@/lib/prospecting/store";
import type { SheetMatrix } from "@/lib/planilha/ler-arquivo";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const JSON_MAX_BYTES = 1024 * 1024; // 1 MB
const MAX_RECUSADAS_NA_RESPOSTA = 100;

const optionalText = (max = 1200) => z.string().max(max).nullish();

const empresaJsonSchema = z.object({
  linha: z.number().int().positive().optional(),
  nome: z.string().max(300),
  telefone: z.string().max(60),
  site: optionalText(500),
  segmento: optionalText(500),
  cidade: optionalText(500),
  email: optionalText(500),
  instagram: optionalText(500),
  diagnostico: optionalText(1200),
  oferta: optionalText(1200),
  contexto: optionalText(1200),
});

const adicionarEmpresasJsonSchema = z.object({
  campanha_id: z.string().uuid(),
  empresas: z.array(empresaJsonSchema).min(1).max(PLANILHA_MAX_LINHAS),
});

const CABECALHOS_DA_MATRIZ = [
  "empresa",
  "telefone",
  "site",
  "segmento",
  "cidade",
  "email",
  "instagram",
  "diagnostico",
  "oferta",
  "contexto",
];

function paraMatrizDePlanilha(empresas: z.infer<typeof empresaJsonSchema>[]): SheetMatrix {
  return {
    headers: CABECALHOS_DA_MATRIZ,
    rows: empresas.map((e) => [
      e.nome ?? "",
      e.telefone ?? "",
      e.site ?? "",
      e.segmento ?? "",
      e.cidade ?? "",
      e.email ?? "",
      e.instagram ?? "",
      e.diagnostico ?? "",
      e.oferta ?? "",
      e.contexto ?? "",
    ]),
    rowNumbers: empresas.map((e, i) => e.linha ?? i + 2),
  };
}

/**
 * POST /api/v1/prospecting/adicionar-json — acrescenta empresas em JSON a uma
 * campanha de Prospecção existente (pausada), aceitando sessão OU Bearer `dsk_...`.
 *
 * Reutiliza integralmente `lerPlanilhaDeProspeccao` e `adicionarEmpresasDaPlanilha`,
 * garantindo a mesma normalização, deduplicação e filtro LGPD da importação por planilha.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const support = await requireSupportWrite();
  if (support) return support;

  const requestId = randomUUID();
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:write",
  });
  if (!auth.ok) return auth.response;

  const teto = await tetoDeEscritaDoToken(auth, "prospecting", requestId);
  if (teto) return teto;

  const org = auth.organizationId;

  const corpo = await lerCorpoComTeto(req, JSON_MAX_BYTES, {
    requestId,
    headers,
    acimaDoTeto: "Corpo grande demais (máximo de 1 MB).",
  });
  if (!corpo.ok) return corpo.response;

  let jsonBruto: unknown;
  try {
    jsonBruto = await corpo.corpo.json();
  } catch {
    return fail("validation_failed", "Envie um JSON válido.", 422, { requestId, headers });
  }

  const parsed = adicionarEmpresasJsonSchema.safeParse(jsonBruto);
  if (!parsed.success) {
    return fail(
      "validation_failed",
      `Confira campanha_id (UUID) e empresas (1 a ${PLANILHA_MAX_LINHAS} itens com nome e telefone).`,
      422,
      { requestId, headers, details: parsed.error.flatten() },
    );
  }

  const planilha = lerPlanilhaDeProspeccao(paraMatrizDePlanilha(parsed.data.empresas));
  if ("erro" in planilha) {
    return fail("validation_failed", planilha.erro, 422, { requestId, headers });
  }

  const pool = getRequestPool();
  try {
    const resultado = await adicionarEmpresasDaPlanilha(
      pool,
      org,
      parsed.data.campanha_id,
      planilha,
      auth.actor.type === "user" ? auth.actor.id : null,
    );

    await audit({
      action: "prospecting.changed",
      organizationId: org,
      actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
      actorApiTokenId: auth.actor.type === "api_token" ? auth.actor.id : null,
      resourceType: "prospecting",
      resourceId: resultado.campaign_id,
      metadata: {
        operation: "adicionar_empresas_json",
        linhas: parsed.data.empresas.length,
        inseridos: resultado.inseridos,
        ja_na_base: resultado.ja_na_base,
        recusadas: resultado.fora.length,
        motivos: resultado.resumo,
      },
      requestId,
    });

    return ok(
      {
        campaign_id: resultado.campaign_id,
        inseridos: resultado.inseridos,
        ja_na_base: resultado.ja_na_base,
        recusadas: resultado.fora.slice(0, MAX_RECUSADAS_NA_RESPOSTA),
        total_recusadas: resultado.fora.length,
        total_linhas: resultado.total_linhas,
        resumo: resultado.resumo,
      },
      { requestId, headers },
    );
  } catch (error) {
    return fail(
      "prospecting_unavailable",
      error instanceof ProspectingError
        ? error.message
        : "Não foi possível adicionar as empresas. Tente novamente.",
      error instanceof ProspectingError ? error.status : 500,
      { requestId, headers },
    );
  }
}
