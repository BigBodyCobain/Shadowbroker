import { describe, expect, it } from 'vitest';

import { buildSignedContext, normalizePayload, payloadBodyHash } from '@/mesh/meshProtocol';
import { validateEventPayload } from '@/mesh/meshSchema';

// Reference hashes from backend services.mesh.mesh_protocol.payload_body_hash.
// The backend rejects private DM writes whose signed_context body_hash does
// not match its own, so the two must agree byte for byte.
const DM = {
  recipient_id: '!sb_peer',
  delivery_class: 'shared',
  recipient_token: '',
  ciphertext: 'c2VhbGVk',
  msg_id: 'dm-1',
  timestamp: 1764660000,
  format: 'mls1',
  sender_seal: 'v3:abc',
  relay_salt: '00ff',
  transport_lock: 'private_strong',
};
const POLL = {
  mailbox_claims: [
    { type: 'self', token: 't1' },
    { type: 'requests', token: 't2' },
  ],
  timestamp: 1764660000,
  nonce: 'abcd',
  transport_lock: 'private_strong',
};
const KEY = { dh_pub_key: 'ZGg=', dh_algo: 'X25519', timestamp: 1764660000, transport_lock: 'private_strong' };

describe('signed_context', () => {
  it('hashes payloads exactly like the backend', async () => {
    expect(await payloadBodyHash('dm_message', DM)).toBe(
      '76b0de23cd0e86ef18d451068474ccdc97a04ae5b939e712fb3bcce1e6a3262e',
    );
    expect(await payloadBodyHash('dm_poll', POLL)).toBe(
      '25ddd1874db336b688a933bc57407dcf6fb1b864224aca7dd3aec6450b927884',
    );
    expect(await payloadBodyHash('dm_key', KEY)).toBe(
      'bb6a7404098fe69d200e4865694c1ef5854ff7fe890c1955275d55db99f606e5',
    );
  });

  it('keeps the context through normalization so the send validates', async () => {
    const dm = { ...DM, recipient_token: 'shared-token' };
    const signed_context = await buildSignedContext({
      eventType: 'dm_message',
      kind: 'dm_send',
      endpoint: '/api/mesh/dm/send',
      sequenceDomain: 'dm_send',
      nodeId: '!sb_self',
      sequence: 7,
      payload: dm,
      recipientId: '!sb_peer',
    });
    const payload = { ...dm, signed_context };
    expect(normalizePayload('dm_message', payload)).toEqual(payload);
    expect(validateEventPayload('dm_message', payload)).toEqual({ ok: true });
    // The context never feeds its own hash.
    expect(await payloadBodyHash('dm_message', payload)).toBe(signed_context.body_hash);
  });
});
