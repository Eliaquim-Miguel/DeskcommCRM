/**
 * Sincronizador automático Google Sheets → DeskcommCRM (Prospecção)
 *
 * Como configurar na sua planilha:
 * 1. Abra a planilha → Extensões → Apps Script.
 * 2. Cole este código e salve.
 * 3. Em Configurações do Projeto (ícone de engrenagem) → Propriedades do script, adicione:
 *    - CRM_URL      = https://seu-dominio-crm.com   (sem barra no final)
 *    - CRM_TOKEN    = dsk_...                       (token gerado no CRM com escopo mcp:write)
 *    - CAMPAIGN_ID  = <uuid-da-campanha-pausada>    (ID da campanha de Prospecção no CRM)
 *    - START_ROW    = 173                           (opcional; padrão 2 = após cabeçalho)
 *    - SHEET_NAME   = Página1                       (opcional; padrão = primeira aba)
 * 4. Rode uma vez manualmente pelo menu "CRM Prospecção → Sincronizar agora" para autorizar.
 * 5. Em Acionadores (ícone de relógio) → Adicionar acionador:
 *    - Função: sincronizarComCRM
 *    - Origem do evento: Baseado no tempo (ex.: Diariamente ou A cada hora)
 */

var MAX_POR_LOTE = 100;
var STATUS_ENVIADO_CRM = "Na fila do CRM";

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("CRM Prospecção")
    .addItem("Sincronizar agora", "sincronizarComCRM")
    .addToUi();
}

function sincronizarComCRM() {
  var props = PropertiesService.getScriptProperties();
  var crmUrl = (props.getProperty("CRM_URL") || "").replace(/\/+$/, "");
  var crmToken = props.getProperty("CRM_TOKEN") || "";
  var campaignId = props.getProperty("CAMPAIGN_ID") || "";
  var startRow = parseInt(props.getProperty("START_ROW") || "2", 10);
  var sheetName = props.getProperty("SHEET_NAME") || "";

  if (!crmUrl || !crmToken || !campaignId) {
    throw new Error("Configure CRM_URL, CRM_TOKEN e CAMPAIGN_ID nas Propriedades do script.");
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getSheets()[0];
  if (!sheet) throw new Error("Aba não encontrada: " + sheetName);

  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < startRow || lastCol < 1) return;

  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || "").trim();
  });
  var idx = {};
  headers.forEach(function (h, i) {
    if (h && idx[h] === undefined) idx[h] = i;
  });

  var colStatus = idx["Status de Envio"];
  var values = sheet.getRange(startRow, 1, lastRow - startRow + 1, lastCol).getValues();
  var pendentes = [];

  for (var i = 0; i < values.length; i++) {
    var rowNum = startRow + i;
    var r = values[i];
    var get = function (col) {
      return idx[col] !== undefined ? String(r[idx[col]] || "").trim() : "";
    };

    var nome = get("Nome");
    var whatsapp = normalizarTelefoneES(get("WhatsApp"));
    var status = get("Status de Envio");
    var obs = get("Observações");

    if (!nome || !whatsapp) continue;
    if (status !== "" && status !== "Não enviado") continue;
    if (/n[aã]o interessa/i.test(obs)) continue;

    var diagPartes = [];
    if (get("Tem site?")) diagPartes.push("Tem site: " + get("Tem site?"));
    if (get("Aparece no Google?")) diagPartes.push("Google: " + get("Aparece no Google?"));
    if (get("Origem")) diagPartes.push("Origem: " + get("Origem"));

    var ctxPartes = [];
    if (get("Canal principal")) ctxPartes.push("Canal: " + get("Canal principal"));
    if (get("Temperatura")) ctxPartes.push("Temperatura: " + get("Temperatura"));
    if (obs && !/^@[A-Za-z0-9_.]+$/.test(obs)) ctxPartes.push("Obs: " + obs);

    var linkBruto = get("Link");
    var site = /^https?:\/\//i.test(linkBruto) ? linkBruto : null;

    var igMatch = obs.match(/@([A-Za-z0-9_.]+)/);
    var instagram = igMatch ? "https://instagram.com/" + igMatch[1] : null;

    pendentes.push({
      rowNum: rowNum,
      payload: {
        linha: rowNum,
        nome: nome,
        telefone: whatsapp,
        site: site,
        segmento: get("Nicho") || null,
        cidade: get("Localidade") || null,
        email: get("E-mail") || null,
        instagram: instagram,
        diagnostico: diagPartes.join(" | ") || null,
        oferta: get("Serviço") || null,
        contexto: ctxPartes.join(" | ") || null,
      },
    });
  }

  for (var offset = 0; offset < pendentes.length; offset += MAX_POR_LOTE) {
    var lote = pendentes.slice(offset, offset + MAX_POR_LOTE);
    var res = UrlFetchApp.fetch(crmUrl + "/api/v1/prospecting/adicionar-json", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + crmToken },
      payload: JSON.stringify({
        campanha_id: campaignId,
        empresas: lote.map(function (item) {
          return item.payload;
        }),
      }),
      muteHttpExceptions: true,
    });

    var code = res.getResponseCode();
    if (code < 200 || code >= 300) {
      throw new Error("Erro do CRM (" + code + "): " + res.getContentText());
    }

    if (colStatus !== undefined) {
      lote.forEach(function (item) {
        sheet.getRange(item.rowNum, colStatus + 1).setValue(STATUS_ENVIADO_CRM);
      });
    }
  }
}

function normalizarTelefoneES(raw) {
  var digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 9) return "+34" + digits;
  if (digits.indexOf("34") === 0 && digits.length === 11) return "+" + digits;
  return raw.indexOf("+") === 0 ? "+" + digits : "+" + digits;
}
