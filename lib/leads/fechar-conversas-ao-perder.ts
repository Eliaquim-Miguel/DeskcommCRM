import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

type AdminClient = SupabaseClient;

/**
 * Fecha conversas abertas/na fila do contato quando o negócio é movido para uma
 * etapa de perda (`is_lost`), evitando que o lead permaneça visível na caixa
 * ativa do Inbox. Falha baixa: nunca derruba a movimentação do negócio.
 */
export async function fecharConversasAoPerder(
  admin: AdminClient,
  params: { organizationId: string; contactId: string; nowIso?: string },
): Promise<void> {
  const agora = params.nowIso ?? new Date().toISOString();
  try {
    const { error } = await admin
      .from("conversations")
      .update({
        status: "closed",
        closed_at: agora,
        updated_at: agora,
      })
      .eq("organization_id", params.organizationId)
      .eq("contact_id", params.contactId)
      .in("status", ["open", "claimed"]);

    if (error) {
      logger.warn("[leads] falha ao fechar conversas ao mover para etapa perdida", {
        organization_id: params.organizationId,
        contact_id: params.contactId,
        error: error.message,
      });
    }
  } catch (err) {
    logger.warn("[leads] exceção ao fechar conversas ao mover para etapa perdida", {
      organization_id: params.organizationId,
      contact_id: params.contactId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
