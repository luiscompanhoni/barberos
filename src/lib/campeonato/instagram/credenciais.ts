import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { exigirConfiguracaoInstagram, InstagramCampeonatoErro } from "./configuracao";

export type ContaInstagram = { igId: string; tokenCifrado: string };

export const idInstagram = z.string().regex(/^\d{1,30}$/);
export const tokenInstagram = z.string().min(8).max(4096).regex(/^[\x21-\x7e]+$/);

const credencial = z.object({ token: tokenInstagram, appId: idInstagram.optional() });
const dadosVinculo = (igId: string) => Buffer.from(`barberos:campeonato:instagram:v1:${igId}`, "utf8");

export function cifrarTokenInstagram(igId: string, token: string, appId?: string) {
  const { chaveToken } = exigirConfiguracaoInstagram();
  const dados = credencial.safeParse({ token, appId });
  if (!idInstagram.safeParse(igId).success || !dados.success) throw new InstagramCampeonatoErro("resposta");

  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chaveToken, iv);
  cifra.setAAD(dadosVinculo(igId));
  const segredo = Buffer.concat([cifra.update(JSON.stringify(dados.data), "utf8"), cifra.final()]);
  return ["v1", iv.toString("base64url"), segredo.toString("base64url"), cifra.getAuthTag().toString("base64url")].join(".");
}

export function lerTokenInstagram(conta: ContaInstagram): z.infer<typeof credencial> {
  const { chaveToken } = exigirConfiguracaoInstagram();
  try {
    const envelope = /^v1\.([\w-]{16})\.([\w-]{1,15000})\.([\w-]{22})$/.exec(conta.tokenCifrado);
    if (!envelope || !idInstagram.safeParse(conta.igId).success) throw new InstagramCampeonatoErro("permissao");

    const [, iv, segredo, tag] = envelope;
    const cifra = createDecipheriv("aes-256-gcm", chaveToken, Buffer.from(iv, "base64url"));
    cifra.setAAD(dadosVinculo(conta.igId));
    cifra.setAuthTag(Buffer.from(tag, "base64url"));
    const texto = Buffer.concat([cifra.update(Buffer.from(segredo, "base64url")), cifra.final()]).toString("utf8");
    return credencial.parse(JSON.parse(texto));
  } catch {
    throw new InstagramCampeonatoErro("permissao");
  }
}
