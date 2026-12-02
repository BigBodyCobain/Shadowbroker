import { controlPlaneJson } from '@/lib/controlPlane';
import { getDHAlgo } from '@/mesh/meshIdentity';
import { deleteWorkerRatchetDatabase } from '@/mesh/meshDmWorkerVault';
import { ensureWormholeReadyForSecureAction, isWormholeReady } from '@/mesh/wormholeIdentityClient';

type WorkerRequest =
  | {
      id: string;
      action: 'encrypt';
      peerId: string;
      peerDhPub: string;
      plaintext: string;
      dhAlgo: string;
    }
  | {
      id: string;
      action: 'decrypt';
      peerId: string;
      ciphertext: string;
      dhAlgo: string;
    }
  | {
      id: string;
      action: 'reset';
      peerId?: string;
    };

type WorkerResponse = { id: string; ok: boolean; result?: string; error?: string };

let worker: Worker | null = null;
let reqCounter = 0;
const pending = new Map<string, { resolve: (v: string) => void; reject: (err: Error) => void }>();
let browserRatchetClearedForWormhole = false;

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./meshDm.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    const handler = pending.get(msg.id);
    if (!handler) return;
    pending.delete(msg.id);
    if (msg.ok) {
      handler.resolve(String(msg.result || ''));
    } else {
      handler.reject(new Error(msg.error || 'worker_error'));
    }
  };
  return worker;
}

function callWorker(payload: Omit<WorkerRequest, 'id'> & Record<string, unknown>): Promise<string> {
  const id = `dmw_${Date.now()}_${reqCounter++}`;
  const req = { ...payload, id } as WorkerRequest;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      ensureWorker().postMessage(req);
    } catch (err) {
      pending.delete(id);
      reject(err as Error);
    }
  });
}

type WormholeDmResult = {
  ok?: boolean;
  detail?: string;
  result?: string;
  ciphertext?: string;
  plaintext?: string;
  format?: string;
  session_welcome?: string;
};

/** A sealed DM as the send route needs it. Wormhole mode seals with MLS, and
 * the first message to a peer carries the session welcome the peer needs to
 * open it; dropping either leaves the peer unable to read the mail. */
export type DmCiphertext = {
  ciphertext: string;
  format?: 'mls1' | 'dm1';
  sessionWelcome?: string;
};

export type DmCiphertextMeta = {
  format?: string;
  sessionWelcome?: string;
};

async function callWormhole(path: string, body: Record<string, unknown>): Promise<WormholeDmResult> {
  const data = await controlPlaneJson<WormholeDmResult>(path, {
    method: 'POST',
    requireAdminSession: false,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return data || {};
}

async function clearBrowserRatchetForWormhole(): Promise<void> {
  if (browserRatchetClearedForWormhole) return;
  try {
    await callWorker({ action: 'reset' });
  } catch {
    /* ignore */
  }
  browserRatchetClearedForWormhole = true;
}

export async function ratchetEncryptDMEnvelope(
  peerId: string,
  theirDhPub: string,
  plaintext: string,
): Promise<DmCiphertext> {
  await ensureWormholeReadyForSecureAction('dm_encrypt');
  if (await isWormholeReady()) {
    await clearBrowserRatchetForWormhole();
    // The Wormhole answers {ciphertext, format, session_welcome}; it never
    // had a "result" field, so reading one sent every DM out empty.
    const data = await callWormhole('/api/wormhole/dm/encrypt', {
      peer_id: peerId,
      peer_dh_pub: theirDhPub,
      plaintext,
    });
    const ciphertext = String(data.ciphertext || data.result || '');
    if (!ciphertext) {
      throw new Error(String(data.detail || 'secure mail encrypt failed'));
    }
    return {
      ciphertext,
      format: String(data.format || '').toLowerCase() === 'dm1' ? 'dm1' : 'mls1',
      sessionWelcome: String(data.session_welcome || ''),
    };
  }
  const ciphertext = await callWorker({
    action: 'encrypt',
    peerId,
    peerDhPub: theirDhPub,
    plaintext,
    dhAlgo: getDHAlgo() || 'X25519',
  });
  return { ciphertext };
}

export async function ratchetEncryptDM(
  peerId: string,
  theirDhPub: string,
  plaintext: string,
): Promise<string> {
  await ensureWormholeReadyForSecureAction('dm_encrypt');
  if (await isWormholeReady()) {
    return (await ratchetEncryptDMEnvelope(peerId, theirDhPub, plaintext)).ciphertext;
  }
  return callWorker({
    action: 'encrypt',
    peerId,
    peerDhPub: theirDhPub,
    plaintext,
    dhAlgo: getDHAlgo() || 'X25519',
  });
}

export async function ratchetDecryptDM(
  peerId: string,
  ciphertext: string,
  meta?: DmCiphertextMeta,
): Promise<string> {
  await ensureWormholeReadyForSecureAction('dm_decrypt');
  if (await isWormholeReady()) {
    await clearBrowserRatchetForWormhole();
    const format = String(meta?.format || '').trim().toLowerCase();
    const sessionWelcome = String(meta?.sessionWelcome || '').trim();
    const data = await callWormhole('/api/wormhole/dm/decrypt', {
      peer_id: peerId,
      ciphertext,
      ...(format ? { format } : {}),
      ...(sessionWelcome ? { session_welcome: sessionWelcome } : {}),
    });
    return String(data.plaintext ?? data.result ?? '');
  }
  return callWorker({
    action: 'decrypt',
    peerId,
    ciphertext,
    dhAlgo: getDHAlgo() || 'X25519',
  });
}

export async function ratchetReset(peerId?: string): Promise<void> {
  await ensureWormholeReadyForSecureAction('dm_reset');
  if (await isWormholeReady()) {
    await callWormhole('/api/wormhole/dm/reset', {
      peer_id: peerId || '',
    });
    if (!peerId) browserRatchetClearedForWormhole = true;
    return;
  }
  await callWorker({ action: 'reset', peerId });
}

export async function purgeBrowserDmState(): Promise<void> {
  try {
    await callWorker({ action: 'reset' });
  } catch {
    /* ignore */
  }
  if (worker) {
    try {
      worker.terminate();
    } catch {
      /* ignore */
    }
    worker = null;
  }
  pending.clear();
  browserRatchetClearedForWormhole = true;
  await deleteWorkerRatchetDatabase();
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('sb_mesh_dm_ratchet');
      sessionStorage.removeItem('sb_mesh_dm_ratchet');
      localStorage.removeItem('sb_mesh_ratchet_telemetry');
      sessionStorage.removeItem('sb_mesh_ratchet_telemetry');
    } catch {
      /* ignore */
    }
  }
}
