import type { Modelo } from "@/lib/bot/agente";
import { respostaAoPedidoDeLinkDoApp } from "@/lib/bot/convite-app-textos";
import { tempoDigitando, tempoLendo } from "@/lib/bot/bolhas";
import { textoDoAudio, type CarregarMidiaEntrada } from "@/lib/bot/midia-atendimento";
import { prepararMidia } from "@/lib/bot/multimodal";
import { pediuParar } from "@/lib/automacoes/regras";
import { pedidoDePessoa } from "@/lib/bot/triagem-atendimento";
import { db } from "@/lib/db";
import { ErroNegocio } from "@/lib/erros";
import { dentroJanela24h, enviarTexto, provedorWhatsApp } from "@/lib/whatsapp/canal";
import { instanteDaEntradaCloud } from "@/lib/whatsapp/horario-entrada";
import type { MidiaRecebida } from "@/lib/whatsapp/midia-tipos";
import { telefoneCanonico } from "@/lib/whatsapp/webhook";
import { naFila } from "@/lib/whatsapp/fila-conversa";
import { quarentenaRestauracao } from "@/lib/recuperacao/quarentena";
import { concluirComando, executarMudancaEquipe, guardarPrevia, reservarConfirmacao } from "./acoes";
import { identidadeWhatsAppEquipe, reconhecerEquipeWhatsApp, type IdentidadeWhatsAppEquipe } from "./acessos";
import { interpretarComando } from "./comandos";
import { consultarPeloWhatsApp } from "./consultas";
import { permiteNoWhatsApp } from "./permissoes";
import { CODIGO_ESCLARECIMENTO_EQUIPE, prepararAcaoEquipe } from "./preparar";
import { enviarPropostaEquipe } from "./remarcacao";
import { respostaDeConversa } from "./conversa";
import { entenderConversaEquipe } from "./intencao";
import { guardarContextoEquipe, lerContextoEquipe, limparContextoEquipe, mesmaIdentidadeEquipe } from "./contexto";
import { sinaisDeEquipe } from "./roteamento";

export type EntradaEquipe = {
  telefone: string; waId?: string; wamid?: string; texto: string | null; midia?: MidiaRecebida;
  whatsappAutenticado?: true; timestampCloud?: number; whatsappDirect?: true;
};

type RespostaEquipe = string | null | { mensagem: string; entrada?: string };

async function executarEntrada(e: EntradaEquipe, i: IdentidadeWhatsAppEquipe, modelo?: Modelo, carregarMidia?: CarregarMidiaEntrada): Promise<RespostaEquipe> {
  let texto = e.texto ?? "";
  const contexto = lerContextoEquipe(i);
  const legenda = sinaisDeEquipe(texto);
  if (!legenda.expresso && (legenda.pessoal || pedidoDePessoa(texto) || respostaAoPedidoDeLinkDoApp(texto))) return null;
  if (e.midia?.tipo === "audio") {
    try {
      const midia = await (carregarMidia ? carregarMidia() : prepararMidia(e.midia, e.waId!));
      const transcricao = textoDoAudio(midia.texto);
      if (pediuParar(transcricao)) return null;
      texto = [texto.trim(), transcricao].filter(Boolean).join("\n");
    } catch {
      return legenda.interno || contexto.length ? { mensagem: "Não consegui entender esse áudio. Me manda o pedido em texto." } : null;
    }
  }
  const sinais = sinaisDeEquipe(texto);
  if (!sinais.expresso && (sinais.pessoal || pedidoDePessoa(texto) || respostaAoPedidoDeLinkDoApp(texto))) return null;
  let p = interpretarComando(sinais.pedido, i.perfil);
  if (!p && !sinais.interno && (!contexto.length || (e.midia && e.midia.tipo !== "audio"))) return null;
  if (e.midia && (e.midia.tipo !== "audio" || !permiteNoWhatsApp(i.perfil, "audio"))) return { mensagem: "Escreve teu pedido em texto." };
  if (sinais.ajuda) return { mensagem: respostaDeConversa("comandos", i)! };
  if (!p) {
    const pedido = await entenderConversaEquipe(sinais.pedido, i, modelo, contexto).catch((erro: unknown) => {
      const status = erro && typeof erro === "object" && "status" in erro && typeof erro.status === "number" ? erro.status : undefined;
      console.warn("[whatsapp-equipe] interpretação indisponível", erro instanceof Error ? erro.name : "Erro", status);
      return null;
    });
    if (pedido?.tipo === "atendimento" && !sinais.interno) return null;
    if (pedido?.tipo === "conversa") return pedido.mensagem;
    if (pedido?.tipo === "esclarecer") return { mensagem: pedido.mensagem, entrada: texto };
    if (!pedido || pedido.tipo === "atendimento") {
      return { mensagem: contexto.length
        ? "Ainda tô com teu pedido. Pode me mandar só a última informação de novo?"
        : "Tive um problema pra entender esse pedido. Pode me mandar de novo?" };
    }
    p = pedido;
  }
  if (p.tipo === "confirmar") {
    if (e.midia) return { mensagem: "Pra confirmar, escreve o código em texto." };
    const { cmd, dados } = await reservarConfirmacao(p.codigo, i);
    try {
      return dados.tipo === "propor_remarcacao" ? await enviarPropostaEquipe(cmd, dados) : await executarMudancaEquipe(cmd, dados);
    } catch (e) {
      const motivo = e instanceof ErroNegocio ? e.message : "Não consegui confirmar o resultado. Confere o painel antes de tentar de novo.";
      await concluirComando(cmd, cmd.estado, "FALHOU", { motivo });
      return motivo;
    }
  }
  if (!permiteNoWhatsApp(i.perfil, p.tipo)) return "Teu perfil não tem acesso a esse comando.";
  if ("cliente" in p || "fim" in p) {
    try {
      return guardarPrevia(i, await prepararAcaoEquipe(p, i));
    } catch (erro) {
      if (erro instanceof ErroNegocio && erro.codigo === CODIGO_ESCLARECIMENTO_EQUIPE) {
        return { mensagem: erro.message, entrada: texto };
      }
      throw erro;
    }
  }
  return consultarPeloWhatsApp(p, i);
}

function dividirResposta(resposta: string) {
  const mensagens: string[] = [];
  let parte = "";
  for (const linha of resposta.split("\n")) {
    if (parte.length + linha.length + 1 > 3500 && parte) {
      mensagens.push(parte);
      parte = "";
    }
    parte = parte ? `${parte}\n${linha}` : linha.slice(0, 3500);
  }
  if (parte) mensagens.push(parte);
  return mensagens;
}

export function identificarEntradaEquipe(e: EntradaEquipe, optOut: boolean) {
  if (!e.whatsappAutenticado || !e.wamid || !e.waId || telefoneCanonico(e.waId) !== e.telefone || optOut || quarentenaRestauracao()) return null;
  return reconhecerEquipeWhatsApp(e.telefone);
}

/** As respostas internas não são gravadas na caixa de conversas dos clientes. */
export async function tratarEntradaEquipe(e: EntradaEquipe, i: IdentidadeWhatsAppEquipe, modelo?: Modelo, carregarMidia?: CarregarMidiaEntrada) {
  return naFila(`equipe:${e.telefone}`, async () => {
    const atual = await identidadeWhatsAppEquipe(e.telefone);
    if (!atual || !mesmaIdentidadeEquipe(atual, i) || atual.telefone !== e.telefone) return true;
    if ((e.timestampCloud !== undefined && !dentroJanela24h(instanteDaEntradaCloud(e.timestampCloud))) || process.env.WHATSAPP_ENVIOS_BLOQUEADOS === "true") {
      const sinais = sinaisDeEquipe(e.texto ?? "");
      return e.midia?.tipo === "audio" || sinais.interno || (!sinais.pessoal && (!!interpretarComando(sinais.pedido, atual.perfil) || !!lerContextoEquipe(atual).length));
    }
    const { count } = await db.entradaWhatsAppEquipe.createMany({ data: { wamid: e.wamid! }, skipDuplicates: true });
    if (!count) return true;
    const iniciouEm = Date.now();
    const simulado = !e.whatsappDirect && provedorWhatsApp() === "simulador";
    const pausaInicial = simulado ? 0 : tempoLendo();
    let resposta: RespostaEquipe;
    try { resposta = await executarEntrada(e, atual, modelo, carregarMidia); }
    catch (err) {
      resposta = err instanceof ErroNegocio && err.status !== 403 ? err.message : "Não consegui atender esse pedido com teu acesso. Confere pelo BarberOS.";
    }
    if (resposta === null) {
      limparContextoEquipe(atual);
      return false;
    }
    let atraso = Math.max(0, pausaInicial - (Date.now() - iniciouEm));
    let envioConfirmado = true;
    for (const parte of dividirResposta(typeof resposta === "string" ? resposta : resposta.mensagem)) {
      if (atraso) await new Promise<void>(resolve => setTimeout(resolve, atraso));
      if (e.timestampCloud !== undefined && !dentroJanela24h(instanteDaEntradaCloud(e.timestampCloud))) return true;
      const vigente = await identidadeWhatsAppEquipe(e.telefone);
      if (!vigente || !mesmaIdentidadeEquipe(vigente, atual)) return true;
      const envio = await enviarTexto(e.waId!, parte, 0, "ATENDIMENTO", false, e.whatsappDirect === true);
      envioConfirmado &&= simulado || Boolean(envio.wamid);
      atraso = simulado ? 0 : Math.min(4_000, tempoDigitando(parte));
    }
    if (typeof resposta === "string") limparContextoEquipe(atual);
    else if (envioConfirmado && resposta.entrada !== undefined) guardarContextoEquipe(atual, resposta.entrada, resposta.mensagem);
    return true;
  });
}
