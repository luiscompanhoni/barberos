import { dataLocal, instanteLocal, somarDias } from "@/lib/agenda/tempo";
import type { TEMPERATURAS } from "@/lib/clientes/segmentos";

export type SegmentoLeonel = (typeof TEMPERATURAS)[number];
export type EtapaJornadaLeonel = "link" | "roleta" | "cadastro" | "agenda";

const mensagens: Record<Exclude<SegmentoLeonel, "quente">, string> = {
  morno: "A Black mudou de app. Agora dá pra escolher teu barbeiro, ver os horários e marcar pelo celular.",
  frio: "Faz tempo que tu não passa por aqui! Tem um presente pra tua volta. Abre o link e gira a roleta da Black. 🎁",
  muitoFrio: "Já faz um bom tempo desde tua última visita e a gente quer te convidar pra voltar. Preparamos uma jogada de presente pra ti. Abre o link e gira a roleta da Black. Depois tu entra com teu número pra agendar e usar o que sair.",
};

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0];

const PEDIR_LINK = "Posso te mandar o link por aqui?";
const AJUDAS_PARA_ENVIAR = [
  "Opa! Quer que eu te mande o link do app da Black?",
  "Se quiser uma mão com o app novo, tô por aqui. Posso te mandar o link?",
];
export const perguntouPeloLink = (texto: string) => texto === PEDIR_LINK || AJUDAS_PARA_ENVIAR.includes(texto);

export function aberturaDaJornada(segmento: SegmentoLeonel, nome: string, link: string) {
  const primeiro = primeiroNome(nome);
  const apresentacao = primeiro ? `Fala, ${primeiro}! Aqui é o Leonel da Black.` : "Fala! Aqui é o Leonel da Black.";
  if (segmento === "quente") return [
    apresentacao,
    "Tem uma novidade boa pra ti! A gente mudou de app e agora tu pode marcar e acompanhar teus horários pelo celular.",
    PEDIR_LINK,
  ] as const;
  const saudacao = segmento === "morno" ? apresentacao
    : primeiro ? `Fala, ${primeiro}, tudo bem? Aqui é o Leonel da Black.` : "Fala, tudo bem? Aqui é o Leonel da Black.";
  return [saudacao, mensagens[segmento], link] as const;
}

export function instanteDeAjudaQuente(ultimaAtividade: Date | number) {
  return new Date(+ultimaAtividade + 30 * 60_000);
}

export function segundaAjudaQuente(agora: number, fuso: string) {
  return new Date(instanteLocal(somarDias(dataLocal(agora, fuso), 1), 9 * 60, fuso));
}

export function mensagemDaAjudaQuente(tentativa: number, linkEnviado: boolean, abriuLink: boolean) {
  if (!linkEnviado) return AJUDAS_PARA_ENVIAR[tentativa];
  if (abriuLink) return tentativa === 0 ? "Conseguiu entrar no app? Se o código ou alguma tela travou, me conta que eu te ajudo."
    : "Se ficou travado pra entrar, me conta em que tela parou que eu te ajudo por aqui.";
  return tentativa === 0 ? AJUDA_APOS_LEITURA.join(" ") : "Se ainda precisar de ajuda com o app da Black, me chama por aqui que eu te ajudo a entrar.";
}

export function classificacaoDaPermissao(texto: string, perguntaFoiAUltimaSaida: boolean) {
  const limpo = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[.!?,]+/g, " ").trim().replace(/\s+/g, " ");
  if (recusouJornada(texto) || (perguntaFoiAUltimaSaida && /^(?:nao|nao (?:(?:pode |precisa )?(?:me )?(?:manda|mande|mandar|envia|envie|enviar)|precisa|quero)(?: o link)?)$/.test(limpo))) return "recusou";
  if (/^(?:(?:sim|opa) )?(?:(?:pode )?(?:me )?(?:manda|mande|mandar|envia|envie|enviar)|quero|queria) (?:o )?link (?:do app|do aplicativo)(?: por favor)?$/.test(limpo)) return "aceitou";
  if (perguntaFoiAUltimaSaida && /^(?:sim|claro|pode sim|(?:(?:sim|opa) )?(?:pode(?: (?:me )?(?:mandar|enviar)(?: o link| ai)?)?|(?:manda|mande|envia|envie)(?: ai| o link)?))(?: por favor| valeu)?$/.test(limpo)) return "aceitou";
  return null;
}

export function instanteDeRetomada(ultimaAtividade: Date | number) {
  return new Date(+ultimaAtividade + 5 * 3_600_000);
}

export function instanteDeAjudaAposLeitura(envio: Date, leitura: Date) {
  return new Date(Math.max(+envio, +leitura) + 3_600_000);
}

export const AJUDA_APOS_LEITURA = [
  "Opa! Conseguiu abrir o link que te mandei?",
  "Se precisar de ajuda, me chama por aqui.",
] as const;

export function mensagemDaRetomada(nome: string, etapa: EtapaJornadaLeonel): readonly [string, string] {
  const primeiro = primeiroNome(nome);
  const oi = primeiro ? `Oi, ${primeiro}!` : "Oi!";
  switch (etapa) {
    case "link": return [`${oi} Conseguiu abrir o link que te mandei?`, "Se quiser, te ajudo por aqui."];
    case "roleta": return [`${oi} Conseguiu girar a roleta da Black?`, "Se a tela travou, me diz o que apareceu."];
    case "cadastro": return [`${oi} Conseguiu terminar o cadastro?`, "Se travou em alguma etapa, me diz o que apareceu que eu te ajudo por aqui."];
    case "agenda": return [`${oi} Quer uma mão pra marcar teu próximo horário?`, "Me diz o serviço e o dia que fica bom pra ti."];
  }
}

export function recusouJornada(texto: string) {
  const limpo = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.!?,]+/g, " ").trim().replace(/\s+/g, " ");
  return /^(?:nao (?:quero|tenho interesse|obrigad[oa])|agora nao(?: obrigad[oa])?|sem interesse|deixa (?:pra|para) depois)$/.test(limpo);
}
