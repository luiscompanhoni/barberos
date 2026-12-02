import { afterEach, describe, expect, it, vi } from "vitest";
import { fotoContatoEvolution, urlFotoDoWhatsApp } from "@/lib/whatsapp/foto-contato";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("foto privada do contato pela Evolution", () => {
  it.each(["http://pps.whatsapp.net/foto", "https://pps.whatsapp.net.example/foto",
    "https://pps.whatsapp.net:8443/foto", "https://chave@pps.whatsapp.net/foto"])("restringe a origem %s", url => {
    expect(() => urlFotoDoWhatsApp(url)).toThrow();
  });

  it("consulta o número e busca somente imagem raster no CDN, sem repassar a chave", async () => {
    vi.stubEnv("AMBIENTE", "teste");
    vi.stubEnv("WHATSAPP_PROVIDER", "evolution");
    vi.stubEnv("EVOLUTION_URL", "http://evolution.invalid");
    vi.stubEnv("EVOLUTION_API_KEY", "somente-teste");
    vi.stubEnv("EVOLUTION_INSTANCIA", "perfil");
    const dados = new Uint8Array([255, 216, 255, 0]);
    const buscar = vi.fn().mockResolvedValueOnce(Response.json({ profilePictureUrl: "https://pps.whatsapp.net/foto" }))
      .mockResolvedValueOnce(new Response(dados, { headers: { "Content-Type": "image/jpeg" } }));
    vi.stubGlobal("fetch", buscar);
    const numero = "5547999990199";
    expect(await fotoContatoEvolution(numero)).toEqual({ dados: Buffer.from(dados), tipo: "image/jpeg" });
    expect(await fotoContatoEvolution(numero)).toEqual({ dados: Buffer.from(dados), tipo: "image/jpeg" });
    expect(buscar).toHaveBeenCalledTimes(2);
    expect(buscar.mock.calls[0][1].body).toBe(JSON.stringify({ number: numero }));
    expect(buscar.mock.calls[1][0].hostname).toBe("pps.whatsapp.net");
    expect(buscar.mock.calls[1][1].headers).toBeUndefined();
  });

  it("retorna foto indisponível quando o contato restringiu a visibilidade", async () => {
    vi.stubEnv("AMBIENTE", "teste");
    vi.stubEnv("WHATSAPP_PROVIDER", "evolution");
    vi.stubEnv("EVOLUTION_URL", "http://evolution.invalid");
    vi.stubEnv("EVOLUTION_API_KEY", "somente-teste");
    const buscar = vi.fn().mockResolvedValueOnce(Response.json({ profilePictureUrl: null }));
    vi.stubGlobal("fetch", buscar);
    expect(await fotoContatoEvolution("5547999990299")).toBeNull();
    expect(buscar).toHaveBeenCalledOnce();
  });
});
