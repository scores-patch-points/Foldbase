// A stand-in for the browser's peer connection (node has none), close enough to hold the code to what a real one does: nothing arrives until
// offer and answer have crossed, delivery is later and in order, a message over 256 KB is refused (as Chrome refuses it), and closing one
// end closes the other. `wire` keeps every message sent, so a test can see what actually travelled.
export const MESSAGE_LIMIT = 256 * 1024;
export const wire = [];
let muted = false, each = 0, failing = 0;
/** the next `n` connections are answered and then never open: a network that got in the way after the two ends had agreed */
export const failOpen = (n) => { failing = n; };
/** a slow wire: each message takes this long to get across */
export const slow = (ms) => { each = ms; };
/** while muted, what is sent never arrives: a peer that has stopped answering */
export const mute = (on) => { muted = on; };

const described = new Map();
let made = 0;

class Channel extends EventTarget {
  constructor() { super(); this.readyState = 'connecting'; this.bufferedAmount = 0; this.bufferedAmountLowThreshold = 0; this.onmessage = null; this.onopen = null; this.onclose = null; }
  send(data) {
    if (this.readyState !== 'open') throw new Error('InvalidStateError: the data channel is not open');
    if (data.length > MESSAGE_LIMIT) throw new TypeError('OperationError: message too large');
    wire.push(String(data));
    if (muted) return;
    const what = ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;   // bytes arrive as an ArrayBuffer of their own, as with binaryType 'arraybuffer'
    const to = this.other, arrive = () => { if (to.readyState === 'open' && to.onmessage) to.onmessage({ data: what }); };
    if (!each && !this.line) return void setImmediate(arrive);
    const line = (this.line || Promise.resolve()).then(() => new Promise((r) => setTimeout(r, each))).then(() => { arrive(); if (this.line === line) this.line = null; });
    this.line = line;
  }
  open() { if (this.readyState !== 'connecting') return; this.readyState = 'open'; if (this.onopen) this.onopen(); }
  close() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed'; setImmediate(() => { if (this.onclose) this.onclose(); });
    if (this.other) this.other.close();
  }
}

export class StandinPeerConnection extends EventTarget {
  constructor(config = {}) { super(); this.config = config; this.iceGatheringState = 'complete'; this.connectionState = 'new'; this.channels = []; this.onconnectionstatechange = null; this.ondatachannel = null; this.onicecandidate = null; }
  createDataChannel() { const c = new Channel(); this.channels.push(c); this.offering = c; return c; }
  async createOffer() { return { type: 'offer', sdp: `offer-${++made}` }; }
  async createAnswer() { return { type: 'answer', sdp: `answer-${++made}` }; }
  async setLocalDescription(d) { this.localDescription = d; described.set(d.sdp, this); }
  async setRemoteDescription(d) {
    const other = described.get(d.sdp);
    if (!other) throw new Error('no such description');
    if (d.type === 'offer') return;
    if (failing > 0) { failing--; return; }
    const mine = this.offering, theirs = new Channel(); mine.other = theirs; theirs.other = mine; other.channels.push(theirs);
    setImmediate(() => {
      for (const pc of [this, other]) { if (pc.connectionState === 'closed') return; pc.connectionState = 'connected'; }
      theirs.readyState = 'open'; if (other.ondatachannel) other.ondatachannel({ channel: theirs });
      mine.open();
    });
  }
  async addIceCandidate() {}
  async getStats() { return new Map(); }
  close() {
    if (this.connectionState === 'closed') return;
    this.connectionState = 'closed'; for (const c of this.channels) c.close();
  }
}

export function install() { globalThis.RTCPeerConnection = StandinPeerConnection; wire.length = 0; muted = false; each = 0; failing = 0; }
