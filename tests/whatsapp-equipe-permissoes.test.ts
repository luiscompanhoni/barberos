import { describe, expect, it } from "vitest";
import { PERFIS_WHATSAPP, permiteNoWhatsApp, type PermissaoWhatsApp } from "@/lib/whatsapp/equipe/permissoes";
import { interpretarComando, lerRespostaRemarcacao, resolverDia } from "@/lib/whatsapp/equipe/comandos";

const balcao: PermissaoWhatsApp[] = ["agenda_todos", "marcar", "cancelar", "propor_remarcacao", "audio"];
const gerencia: PermissaoWhatsApp[] = [...balcao, "indicadores", "estoque", "relatorios"];
const barbeiro: PermissaoWhatsApp[] = ["agenda_propria", "comissao_propria", "checklist", "bloquear", "liberar"];
const tudo = [...gerencia, ...barbeiro];

describe("permissões de atendimento interno pelo WhatsApp", () => {
  it.each(PERFIS_WHATSAPP)("restringe as operações do perfil %s", papel => {
    const esperado = papel === "LIMPEZA" ? ["checklist"] : papel === "BARBEIRO" ? barbeiro : papel === "RECEPCAO" ? balcao : gerencia;
    expect(tudo.filter(acao => permiteNoWhatsApp(papel, acao))).toEqual(esperado);
  });

  it("lê o comando de remarcação natural e distingue as confirmações", () => {
    expect(interpretarComando("Leonel, manda mensagem pro Ygor Bonfort remarcar o horário pra quinta às 15h.")).toEqual({
      tipo: "propor_remarcacao", cliente: "ygor bonfort", dia: "quinta", hora: "15h",
    });
    expect(interpretarComando("meus clientes de quinta")).toMatchObject({ tipo: "agenda_propria", dia: "quinta" });
    expect(interpretarComando("pode marcar, sim")).toBeNull();
    expect(interpretarComando("CONFIRMAR 982a768c")).toEqual({ tipo: "confirmar", codigo: "982A768C" });
    expect(lerRespostaRemarcacao("RECUSO 982A768C")).toEqual({ aceitou: false, codigo: "982A768C" });
    expect(lerRespostaRemarcacao("sim")).toBeNull();
    expect(resolverDia("quinta", "America/Sao_Paulo", Date.parse("2026-11-25T15:00:00Z"))).toBe("2026-11-26");
  });
});
