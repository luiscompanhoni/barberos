import { afterEach, describe, expect, it, vi } from "vitest";

async function abrir(userAgent: string, opcoes: { standalone?: boolean; platform?: string; touch?: number } = {}) {
  vi.resetModules();
  const media = Object.assign(new EventTarget(), { matches: false });
  const janela = Object.assign(new EventTarget(), { isSecureContext: true, matchMedia: () => media });
  vi.stubGlobal("window", janela);
  vi.stubGlobal("navigator", { userAgent, standalone: opcoes.standalone, platform: opcoes.platform, maxTouchPoints: opcoes.touch ?? 0 });
  const instalacao = await import("@/lib/pwa/instalacao");
  instalacao.observarInstalacao();
  return { ...instalacao, janela };
}

describe("instalação na tela de cliente", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reconhece Instagram no iPhone e no Android, mesmo sem prompt nativo", async () => {
    const ios = await abrir("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Instagram 360.0");
    expect(ios.estadoInstalacao()).toMatchObject({ carregado: true, instalado: false, navegadorInterno: true, ios: true, podeInstalar: false });
    const android = await abrir("Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP4A.250205; wv) Instagram 360.0");
    expect(android.estadoInstalacao()).toMatchObject({ instalado: false, navegadorInterno: true, ios: false, podeInstalar: false });
  });

  it("distingue Safari e PWA no iPhone e reconhece o iPad com user agent de desktop", async () => {
    const ua = "Mozilla/5.0 (iPhone) Version/26.0 Mobile Safari/605.1.15";
    expect((await abrir(ua)).estadoInstalacao()).toMatchObject({ navegadorInterno: false, ios: true, instalado: false });
    expect((await abrir(ua, { standalone: true })).estadoInstalacao().instalado).toBe(true);
    expect((await abrir("Mozilla/5.0 (Macintosh) Safari/605.1", { platform: "MacIntel", touch: 5 })).estadoInstalacao().ios).toBe(true);
  });

  it("consome o prompt só no clique, e detecta o evento de instalação", async () => {
    const app = await abrir("Mozilla/5.0 (Linux; Android 15) Chrome/132.0 Mobile Safari/537.36");
    const prompt = vi.fn(async () => {});
    const evento = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt, userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    app.janela.dispatchEvent(evento);
    expect(evento.defaultPrevented).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    expect(app.estadoInstalacao()).toMatchObject({ navegadorInterno: false, podeInstalar: true });
    expect(await app.instalarApp()).toBe("accepted");
    expect(prompt).toHaveBeenCalledOnce();
    expect(await app.instalarApp()).toBeNull();
    app.janela.dispatchEvent(new Event("appinstalled"));
    expect(app.estadoInstalacao().instalado).toBe(true);
  });
});
