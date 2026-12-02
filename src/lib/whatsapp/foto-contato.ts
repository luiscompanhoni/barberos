import { lerFotoChecklist, MAX_FOTO_BYTES } from "@/lib/checklist/foto-validacao";
import { ehHomologacao } from "@/lib/ambiente";
import { lerLimitado } from "./midia-baixar";

type Foto = ReturnType<typeof lerFotoChecklist>;
const cache = new Map<string, { expira: number; foto: Promise<Foto | null> }>();

export function urlFotoDoWhatsApp(valor: string) {
  const url = new URL(valor);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hostname !== "pps.whatsapp.net") {
    throw new Error("Origem da foto indisponível.");
  }
  return url;
}

async function carregar(telefone: string, base: string, chave: string, instancia: string) {
  const signal = AbortSignal.timeout(4_000);
  const perfil = await fetch(`${base.replace(/\/$/, "")}/chat/fetchProfilePictureUrl/${encodeURIComponent(instancia)}`, {
    method: "POST", headers: { apikey: chave, "Content-Type": "application/json" },
    body: JSON.stringify({ number: telefone }), redirect: "error", signal,
  });
  const { profilePictureUrl } = JSON.parse((await lerLimitado(perfil, 16_384)).toString()) as { profilePictureUrl?: string | null };
  if (!profilePictureUrl) return null;
  const imagem = await fetch(urlFotoDoWhatsApp(profilePictureUrl), { redirect: "error", signal });
  const dados = await lerLimitado(imagem, MAX_FOTO_BYTES);
  const tipo = imagem.headers.get("content-type")?.split(";")[0];
  return lerFotoChecklist(`data:${tipo};base64,${dados.toString("base64")}`);
}

/** A foto nunca é buscada em um link informado pelo cliente. */
export function fotoContatoEvolution(telefone: string) {
  const { EVOLUTION_URL: base, EVOLUTION_API_KEY: chave, EVOLUTION_INSTANCIA: instancia = "barberos" } = process.env;
  if (ehHomologacao() || process.env.WHATSAPP_PROVIDER !== "evolution" || !base || !chave || !/^55\d{10,11}$/.test(telefone)) {
    return Promise.resolve(null);
  }
  const agora = Date.now();
  const id = instancia + ":" + telefone;
  const anterior = cache.get(id);
  if (anterior && anterior.expira > agora) return anterior.foto;
  if (cache.size >= 40 && !anterior) cache.delete(cache.keys().next().value!);
  const foto = carregar(telefone, base, chave, instancia).catch(() => null);
  cache.set(id, { expira: agora + 120_000, foto });
  return foto;
}
