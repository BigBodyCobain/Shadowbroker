import { controlPlaneJson } from '@/lib/controlPlane';
import { ensureWormholeReadyForSecureAction, isWormholeReady, isWormholeSecureRequired } from '@/mesh/wormholeIdentityClient';

export async function canUseWormholeBootstrap(): Promise<boolean> {
  const ready = await isWormholeReady();
  if (!ready && (await isWormholeSecureRequired())) {
    return false;
  }
  return ready;
}

/**
 * Seal a contact request (or its answer) to a peer's prekey bundle.
 * `lookupToken` is the peer's short address or invite lookup handle. Pass it
 * whenever the peer is not yet a saved contact: the node no longer looks
 * keys up by agent id, so without it a request to a new person fails.
 */
export async function bootstrapEncryptAccessRequest(
  peerId: string,
  plaintext: string,
  lookupToken = '',
): Promise<string> {
  await ensureWormholeReadyForSecureAction('bootstrap_encrypt');
  const token = String(lookupToken || '').trim();
  const data = await controlPlaneJson<{ result: string }>('/api/wormhole/dm/bootstrap-encrypt', {
    method: 'POST',
    requireAdminSession: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      peer_id: peerId,
      plaintext,
      ...(token ? { lookup_token: token } : {}),
    }),
  });
  return String(data.result || '');
}

export async function bootstrapDecryptAccessRequest(senderId: string, ciphertext: string): Promise<string> {
  await ensureWormholeReadyForSecureAction('bootstrap_decrypt');
  const data = await controlPlaneJson<{ result: string }>('/api/wormhole/dm/bootstrap-decrypt', {
    method: 'POST',
    requireAdminSession: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender_id: senderId,
      ciphertext,
    }),
  });
  return String(data.result || '');
}
