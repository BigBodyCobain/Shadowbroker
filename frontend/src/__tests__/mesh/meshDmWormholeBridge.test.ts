import { beforeEach, describe, expect, it, vi } from 'vitest';

// In Wormhole mode the browser seals and opens DMs through the local
// backend. The backend answers {ciphertext, format, session_welcome} and
// {plaintext}; the client used to read a "result" field that neither route
// returns, so every DM went out with an empty ciphertext and never arrived.

const controlPlaneJson = vi.fn();

vi.mock('@/lib/controlPlane', () => ({ controlPlaneJson: (...args: unknown[]) => controlPlaneJson(...args) }));
vi.mock('@/mesh/wormholeIdentityClient', () => ({
  ensureWormholeReadyForSecureAction: vi.fn(async () => undefined),
  isWormholeReady: vi.fn(async () => true),
}));
vi.mock('@/mesh/meshIdentity', () => ({ getDHAlgo: () => 'X25519' }));
vi.mock('@/mesh/meshDmWorkerVault', () => ({ deleteWorkerRatchetDatabase: vi.fn(async () => undefined) }));

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  postMessage(msg: { id: string }) {
    queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, ok: true } } as MessageEvent));
  }
  terminate() {}
}

describe('Wormhole DM bridge', () => {
  beforeEach(() => {
    controlPlaneJson.mockReset();
    vi.stubGlobal('Worker', FakeWorker);
  });

  it('keeps the ciphertext, MLS format and session welcome from encrypt', async () => {
    controlPlaneJson.mockResolvedValueOnce({
      ok: true,
      ciphertext: 'mls-ct',
      format: 'mls1',
      session_welcome: 'welcome-blob',
    });
    const { ratchetEncryptDMEnvelope } = await import('@/mesh/meshDmWorkerClient');
    const sealed = await ratchetEncryptDMEnvelope('!sb_peer', 'dh', 'hello');
    expect(sealed).toEqual({ ciphertext: 'mls-ct', format: 'mls1', sessionWelcome: 'welcome-blob' });
  });

  it('refuses to hand back an empty ciphertext', async () => {
    controlPlaneJson.mockResolvedValueOnce({ ok: true });
    const { ratchetEncryptDMEnvelope } = await import('@/mesh/meshDmWorkerClient');
    await expect(ratchetEncryptDMEnvelope('!sb_peer', 'dh', 'hello')).rejects.toThrow();
  });

  it('opens mail with its format and welcome and returns the plaintext', async () => {
    controlPlaneJson.mockResolvedValueOnce({ ok: true, plaintext: 'hello', format: 'mls1' });
    const { ratchetDecryptDM } = await import('@/mesh/meshDmWorkerClient');
    const text = await ratchetDecryptDM('!sb_peer', 'mls-ct', { format: 'mls1', sessionWelcome: 'welcome-blob' });
    expect(text).toBe('hello');
    const body = JSON.parse(String((controlPlaneJson.mock.calls[0][1] as { body: string }).body));
    expect(body).toEqual({ peer_id: '!sb_peer', ciphertext: 'mls-ct', format: 'mls1', session_welcome: 'welcome-blob' });
  });
});
