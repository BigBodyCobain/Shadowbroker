import { beforeEach, describe, expect, it, vi } from 'vitest';

// The Wormhole signer answers max(its stored sequence, the one asked for)
// and does not step past a number it already used. This browser's counter
// restarts with the page, so after a reload every poll and count was signed
// with the node's last sequence, refused as a replay, and shown as
// "Mailbox unavailable" until the local counter crept past the node's.

let local = 0;
let nodeStored = 0;

vi.mock('@/mesh/meshDeadDrop', () => ({
  deadDropToken: vi.fn(async () => 'shared-token'),
  deadDropTokensForContacts: vi.fn(async () => []),
}));
vi.mock('@/mesh/meshMailbox', () => ({
  mailboxClaimToken: vi.fn(async (type: string) => `${type}-token`),
  mailboxDecoySharedToken: vi.fn(async (index: number) => `decoy-${index}`),
}));
vi.mock('@/mesh/meshIdentity', () => ({
  deriveSenderSealKey: vi.fn(),
  ensureDhKeysFresh: vi.fn(),
  deriveSharedKey: vi.fn(),
  encryptDM: vi.fn(),
  getDHAlgo: vi.fn(() => 'X25519'),
  getNodeIdentity: vi.fn(() => ({ nodeId: '!sb_self', publicKey: 'pub' })),
  getPublicKeyAlgo: vi.fn(() => 'Ed25519'),
  getSequence: () => local,
  setSequence: (value: number) => {
    local = value;
  },
  nextSequence: () => {
    local += 1;
    return local;
  },
  verifyNodeIdBindingFromPublicKey: vi.fn(async () => true),
}));
vi.mock('@/mesh/wormholeIdentityClient', () => ({
  buildWormholeSenderSeal: vi.fn(),
  getActiveSigningContext: vi.fn(async () => null),
  isWormholeSecureRequired: vi.fn(async () => false),
  issueWormholeDmSenderToken: vi.fn(),
  issueWormholeDmSenderTokens: vi.fn(async () => ({ tokens: [] })),
  registerWormholeDmKey: vi.fn(),
  signRawMeshMessage: vi.fn(),
  // Same rule as backend mesh_wormhole_persona._next_sequence.
  signMeshEvent: vi.fn(async (_type: string, _payload: unknown, requested: number) => {
    nodeStored = Math.max(nodeStored, requested);
    return {
      context: { nodeId: '!sb_self', publicKey: 'pub', publicKeyAlgo: 'Ed25519' },
      signature: 'sig',
      sequence: nodeStored,
      protocolVersion: 'infonet/2',
    };
  }),
}));

describe('mailbox signing after a page reload', () => {
  const fetchMock = vi.fn();
  const identity = { nodeId: '!sb_self', publicKey: 'pub', privateKey: 'priv' };

  beforeEach(() => {
    vi.resetModules();
    local = 0;
    nodeStored = 66;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ json: async () => ({ ok: true }) });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('gives each request a fresh sequence above the node and names it in the context', async () => {
    const { countDmMailboxes, pollDmMailboxes } = await import('@/mesh/meshDmClient');
    await Promise.all([
      pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]),
      countDmMailboxes('', identity, [{ type: 'self', token: 't' }]),
    ]);
    await pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]);

    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String((call[1] as { body: string }).body)));
    const sequences = bodies.map((body) => body.sequence);
    expect(new Set(sequences).size).toBe(sequences.length);
    for (const body of bodies) {
      expect(body.sequence).toBeGreaterThan(66);
      expect(body.signed_context.sequence).toBe(body.sequence);
    }
  });

  it('signs each request once after the first, so polling stays under the sign limit', async () => {
    // The node rate limits its sign route; two signatures per poll and
    // count ran into it within a minute and every send then failed.
    const { countDmMailboxes, pollDmMailboxes } = await import('@/mesh/meshDmClient');
    const { signMeshEvent } = await import('@/mesh/wormholeIdentityClient');
    await pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]);
    vi.mocked(signMeshEvent).mockClear();
    for (let i = 0; i < 5; i += 1) {
      await pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]);
      await countDmMailboxes('', identity, [{ type: 'self', token: 't' }]);
    }
    expect(vi.mocked(signMeshEvent).mock.calls.length).toBe(10);
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String((call[1] as { body: string }).body)));
    expect(new Set(bodies.map((body) => body.sequence)).size).toBe(bodies.length);
  });

  it('goes past a number something else used in between', async () => {
    const { pollDmMailboxes } = await import('@/mesh/meshDmClient');
    await pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]);
    nodeStored += 5; // another tab signed meanwhile
    await pollDmMailboxes('', identity, [{ type: 'self', token: 't' }]);
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String((call[1] as { body: string }).body)));
    const last = bodies[bodies.length - 1];
    expect(last.sequence).toBe(nodeStored);
    expect(last.signed_context.sequence).toBe(last.sequence);
  });
});
