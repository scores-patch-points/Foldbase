// matrix-chat.mjs: chatting with anyone on Matrix, from the person's own account on any server. Encrypted rooms included, so people on Element can
// be talked to. The protocol is matrix-js-sdk (Apache-2.0, vendor/matrix); nothing of Element's own code. The sign-in is kept on this device only.
import { homeserverBase } from './matrix-shelf.mjs';

const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
const loadSdk = () => import('./vendor/matrix/matrix.js');
const NAME = 'Foldbase';

/** where to send a browser to sign in on a server that signs people in on its own page; it comes back with ?loginToken= */
export const ssoUrl = (server, back) => `${homeserverBase(server)}/_matrix/client/v3/login/sso/redirect?redirectUrl=${encodeURIComponent(back)}`;

/** sign in once. -> a session to keep (never the password) */
export async function signIn({ server, user, password, loginToken, sdk, fetcher } = {}) {
  const S = sdk || await loadSdk(), hs = homeserverBase(server);
  const c = S.createClient({ baseUrl: hs, ...(fetcher ? { fetchFn: fetcher } : {}) });
  const r = loginToken
    ? await c.loginRequest({ type: 'm.login.token', token: loginToken, initial_device_display_name: NAME })
    : await c.loginRequest({ type: 'm.login.password', identifier: { type: 'm.id.user', user }, password, initial_device_display_name: NAME });
  return { hs, userId: r.user_id, deviceId: r.device_id, token: r.access_token, key: hex(globalThis.crypto.getRandomValues(new Uint8Array(32))) };
}

/**
 * openChat(session) -> the person's rooms. `password`, only just after a password sign-in, sets up encryption on an account that never had it,
 * and `recovery` then holds the recovery key to show once.
 */
export async function openChat(session, { password = '', sdk, onChange = () => {}, persist = true } = {}) {
  const S = sdk || await loadSdk();
  let unlock = null;   // the recovery key, only while verify() runs
  const client = S.createClient({
    baseUrl: session.hs, accessToken: session.token, userId: session.userId, deviceId: session.deviceId, timelineSupport: true,
    cryptoCallbacks: {
      getSecretStorageKey: async ({ keys }) => {
        if (unlock) for (const [id, info] of Object.entries(keys)) if (await client.secretStorage.checkKey(unlock, info)) return [id, unlock];
        return null;
      },
    },
  });
  await client.initRustCrypto({ useIndexedDB: persist, storageKey: unhex(session.key), cryptoDatabasePrefix: `foldbase-matrix-${session.deviceId}` });
  const crypto = client.getCrypto();
  let ready = false, recovery = '';
  const changed = () => { if (ready) onChange(); };
  for (const ev of [S.RoomEvent.Timeline, S.RoomEvent.MyMembership, S.RoomEvent.Name, S.RoomEvent.Receipt, S.MatrixEventEvent.Decrypted]) client.on(ev, changed);
  await new Promise((ok, no) => {
    client.on(S.ClientEvent.Sync, (state, _was, data) => {
      if (state === 'PREPARED') { ready = true; ok(); }
      else if (state === 'ERROR' && data?.error?.errcode === 'M_UNKNOWN_TOKEN') no(Object.assign(new Error('Signed out. Sign in again.'), { code: 'SIGNED_OUT' }));
    });
    client.startClient({ initialSyncLimit: 30 }).catch(no);
  });

  if (password && !(await crypto.userHasCrossSigningKeys(session.userId, true))) {
    const auth = { type: 'm.login.password', identifier: { type: 'm.id.user', user: session.userId }, password };
    await crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: (make) => make(auth) });
    await crypto.bootstrapSecretStorage({ setupNewKeyBackup: true, createSecretStorageKey: async () => { const k = await crypto.createRecoveryKeyFromPassphrase(); recovery = k.encodedPrivateKey; unlock = k.privateKey; return k; } });
    unlock = null;
  }

  const textOf = (e) => {
    if (e.isDecryptionFailure()) return '[can’t read]';
    const c = e.getContent();
    return e.getType() === 'm.room.message' && typeof c.body === 'string' ? (c.msgtype === 'm.text' || c.msgtype === 'm.notice' || c.msgtype === 'm.emote' ? c.body : `[file] ${c.body}`) : e.getType() === 'm.room.encrypted' ? '…' : null;
  };
  const messagesOf = (room) => room.getLiveTimeline().getEvents().filter((e) => !e.isRedacted?.()).map((e) => ({ id: e.getId(), who: e.getSender(), name: room.getMember(e.getSender())?.name || e.getSender(), mine: e.getSender() === session.userId, x: textOf(e), at: e.getTs() })).filter((m) => m.x !== null);
  const room = (id) => { const r = client.getRoom(id); if (!r) throw new Error('That chat is gone.'); return r; };

  return {
    me: session.userId,
    recovery: () => recovery,
    rooms() {
      return client.getRooms().filter((r) => ['join', 'invite'].includes(r.getMyMembership()) && !r.isSpaceRoom())
        .map((r) => { const m = messagesOf(r), last = m[m.length - 1]; return { id: r.roomId, name: r.name, invite: r.getMyMembership() === 'invite', last: last ? last.x : '', mine: !!last?.mine, at: last ? last.at : r.getLastActiveTimestamp() }; })
        .sort((a, b) => (b.at || 0) - (a.at || 0));
    },
    messages: (id) => messagesOf(room(id)),
    send: (id, text) => client.sendTextMessage(id, text),
    takeBack: (id, eventId) => client.redactEvent(id, eventId),
    older: (id) => client.scrollback(room(id), 30),
    join: async (idOrAlias) => (await client.joinRoom(idOrAlias)).roomId,
    leave: (id) => client.leave(id),
    /** a new encrypted chat with one person (@name:server) */
    async start(userId) {
      const r = await client.createRoom({ preset: 'trusted_private_chat', is_direct: true, invite: [userId], initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }] });
      try { const had = client.getAccountData('m.direct')?.getContent() || {}; await client.setAccountData('m.direct', { ...had, [userId]: [...(had[userId] || []), r.room_id] }); } catch { /* only a label */ }
      return r.room_id;
    },
    /** is this device verified by the account's own owner? Some people's apps only talk to verified devices */
    async verified() { const s = await crypto.getDeviceVerificationStatus(session.userId, session.deviceId); return !!s?.crossSigningVerified; },
    /** with the account's recovery key (from Element): this device is verified, and old messages open */
    async verify(text) {
      if (!(await crypto.userHasCrossSigningKeys(session.userId, true))) throw new Error('This account has no recovery key yet.');
      unlock = S.decodeRecoveryKey(String(text).trim());
      try {
        await crypto.bootstrapCrossSigning({});
        try { await crypto.loadSessionBackupPrivateKeyFromSecretStorage(); await crypto.checkKeyBackupAndEnable(); await crypto.restoreKeyBackup(); } catch { /* no backup of old messages */ }
      } finally { unlock = null; }
      changed();
    },
    stop: () => { ready = false; client.stopClient(); },
    async signOut() { ready = false; client.stopClient(); try { await client.logout(); } catch { /* already out */ } try { await client.clearStores({ cryptoDatabasePrefix: `foldbase-matrix-${session.deviceId}` }); } catch { /* nothing kept */ } },
  };
}
