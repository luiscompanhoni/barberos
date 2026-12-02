import { describe, expect, it } from "vitest";
import { lerMensagensEvolution, lerSaidasEvolution } from "@/lib/whatsapp/webhook";

const evento = {
  event: "messages.upsert",
  data: {
    key: { fromMe: true, id: "3A123456789012345678", remoteJid: "5547991733607@s.whatsapp.net" },
    messageTimestamp: 1760000000,
    message: { extendedTextMessage: { text: "  Mensagem da recepção  " } },
  },
};

describe("saídas do dispositivo na Evolution", () => {
  it("mantém o texto, destinatário e horário do WhatsApp sem gerar entrada para o bot", () => {
    expect(lerSaidasEvolution(evento)).toEqual([{
      wamid: evento.data.key.id,
      waId: "5547991733607",
      texto: "Mensagem da recepção",
      quando: new Date(1760000000000),
    }]);
    expect(lerMensagensEvolution(evento)).toEqual([]);
  });

  it("usa o número alternativo do destinatário quando o WhatsApp envia um LID", () => {
    const key = { ...evento.data.key, remoteJid: "123456789@lid", senderPn: "5547999993536@s.whatsapp.net" };
    const data = { ...evento.data, key };
    expect(lerSaidasEvolution({ ...evento, data })).toEqual([]);
    expect(lerSaidasEvolution({ event: "MESSAGES_UPSERT", data: [{
      ...data, key: { ...key, remoteJidAlt: "5547991733607:2@s.whatsapp.net" },
    }] })[0]?.waId).toBe("5547991733607");
  });

  it("ignora envios da API, mensagens recebidas, grupos e status", () => {
    expect(lerSaidasEvolution({ ...evento, event: "send.message" })).toEqual([]);
    const data = [
      { ...evento.data, key: { ...evento.data.key, fromMe: false } },
      { ...evento.data, key: { ...evento.data.key, remoteJid: "123456789@g.us" } },
      { ...evento.data, key: { ...evento.data.key, remoteJid: "status@broadcast" } },
    ];
    expect(lerSaidasEvolution({ ...evento, data })).toEqual([]);
  });

  it("mantém legendas e identifica anexos sem legenda, omitindo eventos do protocolo", () => {
    const data = [
      { ...evento.data, message: { imageMessage: { caption: "Foto do corte" } } },
      { ...evento.data, message: { audioMessage: { mimetype: "audio/ogg" } } },
      { ...evento.data, message: { protocolMessage: { type: 0 } } },
    ];
    expect(lerSaidasEvolution({ ...evento, data }).map(m => m.texto)).toEqual([
      "Foto do corte", "[Mídia da recepção: áudio]",
    ]);
  });
});
