// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AuthDualModule from "@/lib/api/auth-dual";
import type * as McpAuthModule from "@/lib/mcp/auth";
import { NextResponse } from "next/server";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  requireRole: vi.fn(),
  validateBearerToken: vi.fn(),
  checkRateLimit: vi.fn(),
  adicionar: vi.fn(),
  pool: vi.fn(),
  teto: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.requireRole }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: deps.pool }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.checkRateLimit }));
vi.mock("@/lib/api/auth-dual", async () => {
  const actual = await vi.importActual<typeof AuthDualModule>("@/lib/api/auth-dual");
  return {
    ...actual,
    tetoDeEscritaDoToken: deps.teto,
  };
});
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof McpAuthModule>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: deps.validateBearerToken };
});
vi.mock("@/lib/prospecting/store", () => ({
  adicionarEmpresasDaPlanilha: deps.adicionar,
}));

import { POST } from "./route";
import { audit } from "@/lib/audit";
import { ProspectingError } from "@/lib/prospecting/provider";
import { resumoVazio } from "@/lib/prospecting/importacao-previa";

const ORG_TOKEN = "99999999-9999-4999-8999-999999999999";
const TOKEN_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const CAMPANHA = "22222222-2222-4222-8222-222222222222";

function post(body: string, headers: Record<string, string> = {}) {
  return pedidoComTamanho("http://localhost/api/v1/prospecting/adicionar-json", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.teto.mockResolvedValue(null);
  deps.pool.mockReturnValue({});
  deps.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 99, resetAt: 0 });
  deps.requireRole.mockResolvedValue({
    ok: false,
    response: NextResponse.json({ error: { code: "unauthenticated", message: "No session" } }, { status: 401 }),
  });
  deps.validateBearerToken.mockResolvedValue({
    ok: true,
    organizationId: ORG_TOKEN,
    tokenId: TOKEN_ID,
    scopes: ["mcp:write"],
    role: "admin",
    actor: { type: "api_token", id: TOKEN_ID },
  });
  deps.adicionar.mockResolvedValue({
    campaign_id: CAMPANHA,
    inseridos: 1,
    ja_na_base: 0,
    fora: [],
    resumo: resumoVazio(),
    total_linhas: 1,
  });
});

describe("POST /api/v1/prospecting/adicionar-json", () => {
  it("bloqueia quando requireSupportWrite retorna resposta", async () => {
    deps.support.mockResolvedValueOnce(
      NextResponse.json({ error: { code: "support_readonly", message: "readonly" } }, { status: 403 }),
    );
    const res = await POST(await post(JSON.stringify({ campanha_id: CAMPANHA, empresas: [] })));
    expect(res.status).toBe(403);
    expect(deps.adicionar).not.toHaveBeenCalled();
  });

  it("retorna 401 sem sessão e sem bearer token", async () => {
    const res = await POST(
      await post(
        JSON.stringify({
          campanha_id: CAMPANHA,
          empresas: [{ nome: "Setenil Garden", telefone: "+34 671 976 599" }],
        }),
      ),
    );
    expect(res.status).toBe(401);
    expect(deps.adicionar).not.toHaveBeenCalled();
  });

  it("aceita Bearer dsk_..., preserva diagnostico/oferta/contexto e emite audit do token", async () => {
    const res = await POST(
      await post(
        JSON.stringify({
          campanha_id: CAMPANHA,
          empresas: [
            {
              linha: 173,
              nome: "Setenil Garden",
              telefone: "+34 671 976 599",
              segmento: "Jardinagem",
              cidade: "Marbella",
              diagnostico: "Tem site: Não | Google: Sim - Maps, sem site",
              oferta: "Website",
              contexto: "Origem: Google Maps | Temperatura: Morno",
            },
          ],
        }),
        { authorization: "Bearer dsk_test_token_123" },
      ),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.inseridos).toBe(1);
    expect(json.data.campaign_id).toBe(CAMPANHA);

    expect(deps.adicionar).toHaveBeenCalledTimes(1);
    const [poolArg, orgArg, campArg, planilhaArg, adicionadoPorArg] = deps.adicionar.mock.calls[0]!;
    expect(poolArg).toEqual({});
    expect(orgArg).toBe(ORG_TOKEN);
    expect(campArg).toBe(CAMPANHA);
    expect(adicionadoPorArg).toBeNull();
    expect(planilhaArg.candidatos).toHaveLength(1);
    expect(planilhaArg.candidatos[0].linha).toBe(173);
    expect(planilhaArg.candidatos[0].prospect.phone).toBe("+34671976599");
    expect(planilhaArg.candidatos[0].prospect.contexto_da_equipe).toEqual({
      diagnostico: "Tem site: Não | Google: Sim - Maps, sem site",
      oferta: "Website",
      contexto: "Origem: Google Maps | Temperatura: Morno",
    });

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "prospecting.changed",
        organizationId: ORG_TOKEN,
        actorUserId: null,
        actorApiTokenId: TOKEN_ID,
        resourceType: "prospecting",
        resourceId: CAMPANHA,
      }),
    );
  });

  it("aceita sessão de usuário admin e registra actorUserId", async () => {
    deps.requireRole.mockResolvedValueOnce({
      ok: true,
      user: { id: USER_ID },
      org: { orgId: ORG_TOKEN, role: "admin" },
    });

    const res = await POST(
      await post(
        JSON.stringify({
          campanha_id: CAMPANHA,
          empresas: [{ nome: "Masermar", telefone: "+34 634 124 408" }],
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(deps.adicionar.mock.calls[0]![4]).toBe(USER_ID);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: USER_ID,
        actorApiTokenId: null,
      }),
    );
  });

  it("rejeita JSON inválido ou payload fora do schema com 422", async () => {
    const resBadJson = await POST(
      await post("{nao-json", { authorization: "Bearer dsk_test_token_123" }),
    );
    expect(resBadJson.status).toBe(422);

    const resEmpty = await POST(
      await post(JSON.stringify({ campanha_id: "nao-uuid", empresas: [] }), {
        authorization: "Bearer dsk_test_token_123",
      }),
    );
    expect(resEmpty.status).toBe(422);
    expect(deps.adicionar).not.toHaveBeenCalled();
  });

  it("propaga status de ProspectingError (ex.: 409 campanha não pausada)", async () => {
    deps.adicionar.mockRejectedValueOnce(new ProspectingError("Pause a campanha antes.", 409));

    const res = await POST(
      await post(
        JSON.stringify({
          campanha_id: CAMPANHA,
          empresas: [{ nome: "Masermar", telefone: "+34 634 124 408" }],
        }),
        { authorization: "Bearer dsk_test_token_123" },
      ),
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("prospecting_unavailable");
  });
});
