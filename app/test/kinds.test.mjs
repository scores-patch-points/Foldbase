// The entry kinds (hyphae/kinds.mjs and kinds.mjs): what each operation weaves, and the address it gives an entry. Pinned from the engine as it was when the table still lived in engine.mjs
// (10 Dec 2026, before the cut): all 86 operations (and since: the Splicer's agreement, the founder's rule, and `head=`, the writer's signed head: witness.mjs, 11 Dec 2026), each with the kind and cell it writes, and the address of an entry made from three bodies (every field set, none set, and every field but the
// ones that decide a branch: an event on a claim, a second signature on a pair). An address ends in a time and a counter for an entry that is always new; only its shape is pinned.
// What would show it wrong: a kind that moved and changed its address (an entry written after the cut would not be found where the ones before it are); an operation that was lost or gained; two
// operations weaving one kind; the engine knowing a kind it was not given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, OPS } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { kindTable, HYPHAE_KINDS } from '../hyphae/kinds.mjs';
import { APP_KINDS } from '../kinds.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const GOLDEN = {
 "hide+": {
  "kind": "hide",
  "cell": "DEF·Figure",
  "addr": {
   "full": "hide:v_of:<n>",
   "empty": "hide:undefined:<n>",
   "thin": "hide:v_of:<n>"
  }
 },
 "msg+": {
  "kind": "msg",
  "cell": "INS·Figure",
  "addr": {
   "full": "msg:v_id",
   "empty": "msg:undefined",
   "thin": "msg:v_id"
  }
 },
 "radio+": {
  "kind": "radio",
  "cell": "INS·Figure",
  "addr": {
   "full": "radio:v_id",
   "empty": "radio:undefined",
   "thin": "radio:v_id"
  }
 },
 "radio-out+": {
  "kind": "radio-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "radio-out:v_id",
   "empty": "radio-out:undefined",
   "thin": "radio-out:v_id"
  }
 },
 "radio-done+": {
  "kind": "radio-done",
  "cell": "INS·Figure",
  "addr": {
   "full": "radio-done:v_of",
   "empty": "radio-done:undefined",
   "thin": "radio-done:v_of"
  }
 },
 "mesh+": {
  "kind": "mesh",
  "cell": "INS·Figure",
  "addr": {
   "full": "mesh:v_id",
   "empty": "mesh:undefined",
   "thin": "mesh:v_id"
  }
 },
 "mesh-out+": {
  "kind": "mesh-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "mesh-out:v_id",
   "empty": "mesh-out:undefined",
   "thin": "mesh-out:v_id"
  }
 },
 "mesh-done+": {
  "kind": "mesh-done",
  "cell": "INS·Figure",
  "addr": {
   "full": "mesh-done:v_of",
   "empty": "mesh-done:undefined",
   "thin": "mesh-done:v_of"
  }
 },
 "mesh-key+": {
  "kind": "mesh-key",
  "cell": "INS·Figure",
  "addr": {
   "full": "mesh-key:v_id",
   "empty": "mesh-key:undefined",
   "thin": "mesh-key:v_id"
  }
 },
 "mesh-shake+": {
  "kind": "mesh-shake",
  "cell": "INS·Figure",
  "addr": {
   "full": "mesh-shake:v_id",
   "empty": "mesh-shake:undefined",
   "thin": "mesh-shake:v_id"
  }
 },
 "dm-pair+": {
  "kind": "dm-pair",
  "cell": "INS·Figure",
  "addr": {
   "full": "dm-pair:v_id",
   "empty": "dm-pair:undefined",
   "thin": "dm-pair:v_id"
  }
 },
 "dm-pair=": {
  "kind": "dm-pair-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "dm-pair:v_id:set",
   "empty": "dm-pair:undefined:set",
   "thin": "dm-pair:v_id:set"
  }
 },
 "dm-invite+": {
  "kind": "dm-invite",
  "cell": "INS·Figure",
  "addr": {
   "full": "dm-invite:v_id",
   "empty": "dm-invite:undefined",
   "thin": "dm-invite:v_id"
  }
 },
 "dm-invite=": {
  "kind": "dm-invite-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "dm-invite:v_id:set",
   "empty": "dm-invite:undefined:set",
   "thin": "dm-invite:v_id:set"
  }
 },
 "dm-find=": {
  "kind": "dm-find-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "dm-find:v_id:set",
   "empty": "dm-find:undefined:set",
   "thin": "dm-find:v_id:set"
  }
 },
 "dm-in+": {
  "kind": "dm-in",
  "cell": "INS·Figure",
  "addr": {
   "full": "dm-in:v_pair:v_id",
   "empty": "dm-in:undefined:undefined",
   "thin": "dm-in:v_pair:v_id"
  }
 },
 "dm-out+": {
  "kind": "dm-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "dm-out:v_pair:v_id",
   "empty": "dm-out:undefined:undefined",
   "thin": "dm-out:v_pair:v_id"
  }
 },
 "dm-done+": {
  "kind": "dm-done",
  "cell": "INS·Figure",
  "addr": {
   "full": "dm-done:v_pair:v_of:v_st",
   "empty": "dm-done:undefined:undefined:undefined",
   "thin": "dm-done:v_pair:v_of:v_st"
  }
 },
 "bigfolder+": {
  "kind": "bigfolder",
  "cell": "INS·Figure",
  "addr": {
   "full": "bigfolder:v_id",
   "empty": "bigfolder:undefined",
   "thin": "bigfolder:v_id"
  }
 },
 "bigfolder=": {
  "kind": "bigfolder-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "bigfolder:v_id",
   "empty": "bigfolder:undefined",
   "thin": "bigfolder:v_id"
  }
 },
 "ws+": {
  "kind": "ws",
  "cell": "INS·Figure",
  "addr": {
   "full": "ws:v_id",
   "empty": "ws:undefined",
   "thin": "ws:v_id"
  }
 },
 "tb+": {
  "kind": "tb",
  "cell": "INS·Figure",
  "addr": {
   "full": "tb:v_id",
   "empty": "tb:undefined",
   "thin": "tb:v_id"
  }
 },
 "fld+": {
  "kind": "fld",
  "cell": "INS·Figure",
  "addr": {
   "full": "fld:v_tb:v_id",
   "empty": "fld:undefined:undefined",
   "thin": "fld:v_tb:v_id"
  }
 },
 "fld=": {
  "kind": "fld-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "fld:v_tb:v_id",
   "empty": "fld:undefined:undefined",
   "thin": "fld:v_tb:v_id"
  }
 },
 "row+": {
  "kind": "row",
  "cell": "INS·Figure",
  "addr": {
   "full": "row:v_tb:v_id",
   "empty": "row:undefined:undefined",
   "thin": "row:v_tb:v_id"
  }
 },
 "rows+": {
  "kind": "rows",
  "cell": "INS·Figure",
  "addr": {
   "full": "rows:v_tb:<n>",
   "empty": "rows:undefined:<n>",
   "thin": "rows:v_tb:<n>"
  }
 },
 "cell=": {
  "kind": "cell-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "cell:v_tb:v_rid:v_fid",
   "empty": "cell:undefined:undefined:undefined",
   "thin": "cell:v_tb:v_rid:v_fid"
  }
 },
 "file+": {
  "kind": "file",
  "cell": "INS·Figure",
  "addr": {
   "full": "file:v_hash:<n>",
   "empty": "file:undefined:<n>",
   "thin": "file:v_hash:<n>"
  }
 },
 "doc+": {
  "kind": "doc",
  "cell": "INS·Figure",
  "addr": {
   "full": "doc:v_id",
   "empty": "doc:undefined",
   "thin": "doc:v_id"
  }
 },
 "dsg+": {
  "kind": "dsg",
  "cell": "INS·Figure",
  "addr": {
   "full": "dsg:v_id",
   "empty": "dsg:undefined",
   "thin": "dsg:v_id"
  }
 },
 "dsg=": {
  "kind": "dsg-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "dsg:v_id:v_k",
   "empty": "dsg:undefined:undefined",
   "thin": "dsg:v_id:v_k"
  }
 },
 "elm+": {
  "kind": "elm",
  "cell": "INS·Figure",
  "addr": {
   "full": "elm:undefined:v_id",
   "empty": "elm:undefined:undefined",
   "thin": "elm:undefined:v_id"
  }
 },
 "elm=": {
  "kind": "elm-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "elm:undefined:v_id:v_k",
   "empty": "elm:undefined:undefined:undefined",
   "thin": "elm:undefined:v_id:v_k"
  }
 },
 "elt+": {
  "kind": "elm-text",
  "cell": "INS·Figure",
  "addr": {
   "full": "elm:undefined:v_id:text:undefined",
   "empty": "elm:undefined:undefined:text:undefined",
   "thin": "elm:undefined:v_id:text:undefined"
  }
 },
 "doc=": {
  "kind": "doc-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "doc:v_id",
   "empty": "doc:undefined",
   "thin": "doc:v_id"
  }
 },
 "keep=": {
  "kind": "kept-at",
  "cell": "DEF·Figure",
  "addr": {
   "full": "keep:v_hash",
   "empty": "keep:undefined",
   "thin": "keep:v_hash"
  }
 },
 "cmt+": {
  "kind": "cmt",
  "cell": "INS·Figure",
  "addr": {
   "full": "cmt:v_doc:v_id",
   "empty": "cmt:undefined:undefined",
   "thin": "cmt:v_doc:v_id"
  }
 },
 "cmt=": {
  "kind": "cmt-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "cmt:v_doc:v_id",
   "empty": "cmt:undefined:undefined",
   "thin": "cmt:v_doc:v_id"
  }
 },
 "share+": {
  "kind": "share",
  "cell": "INS·Figure",
  "addr": {
   "full": "share:v_doc:<n>",
   "empty": "share:undefined:<n>",
   "thin": "share:v_doc:<n>"
  }
 },
 "blk+": {
  "kind": "blk",
  "cell": "INS·Figure",
  "addr": {
   "full": "blk:v_doc:v_id",
   "empty": "blk:undefined:undefined",
   "thin": "blk:v_doc:v_id"
  }
 },
 "blk=": {
  "kind": "blk-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "blk:v_doc:v_id",
   "empty": "blk:undefined:undefined",
   "thin": "blk:v_doc:v_id"
  }
 },
 "tomb+": {
  "kind": "tombstone",
  "cell": "NUL·Figure",
  "addr": {
   "full": "tomb:v_of",
   "empty": "tomb:undefined",
   "thin": "tomb:v_of"
  }
 },
 "voice+": {
  "kind": "voice",
  "cell": "INS·Figure",
  "addr": {
   "full": "voice:v_doc:<n>",
   "empty": "voice:undefined:<n>",
   "thin": "voice:v_doc:<n>"
  }
 },
 "voice-t=": {
  "kind": "voice-transcript",
  "cell": "DEF·Figure",
  "addr": {
   "full": "voice-t:v_hash",
   "empty": "voice-t:undefined",
   "thin": "voice-t:v_hash"
  }
 },
 "read": {
  "kind": "read",
  "cell": "EVA·Figure",
  "addr": {
   "full": "read:v_hash:<n>",
   "empty": "read:undefined:<n>",
   "thin": "read:v_hash:<n>"
  }
 },
 "map": {
  "kind": "map",
  "cell": "CON·Figure",
  "addr": {
   "full": "map:v_src:v_col",
   "empty": "map:undefined:undefined",
   "thin": "map:v_src:v_col"
  }
 },
 "retract": {
  "kind": "retract",
  "cell": "NUL·Figure",
  "addr": {
   "full": "retract:v_of",
   "empty": "retract:undefined",
   "thin": "retract:v_of"
  }
 },
 "form+": {
  "kind": "form",
  "cell": "INS·Figure",
  "addr": {
   "full": "form:v_tb:v_id",
   "empty": "form:undefined:undefined",
   "thin": "form:v_tb:v_id"
  }
 },
 "form=": {
  "kind": "form-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "form:v_tb:v_id",
   "empty": "form:undefined:undefined",
   "thin": "form:v_tb:v_id"
  }
 },
 "inbox+": {
  "kind": "inbox",
  "cell": "INS·Figure",
  "addr": {
   "full": "inbox:v_id",
   "empty": "inbox:undefined",
   "thin": "inbox:v_id"
  }
 },
 "inbox=": {
  "kind": "inbox-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "inbox:v_id",
   "empty": "inbox:undefined",
   "thin": "inbox:v_id"
  }
 },
 "auto+": {
  "kind": "auto",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto:<n>",
   "empty": "auto:<n>",
   "thin": "auto:<n>"
  }
 },
 "place+": {
  "kind": "place",
  "cell": "INS·Figure",
  "addr": {
   "full": "place:v_id",
   "empty": "place:undefined",
   "thin": "place:v_id"
  }
 },
 "auto-run+": {
  "kind": "auto-run",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto-run:v_id",
   "empty": "auto-run:undefined",
   "thin": "auto-run:v_id"
  }
 },
 "auto-node+": {
  "kind": "auto-node",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto-node:<n>",
   "empty": "auto-node:<n>",
   "thin": "auto-node:<n>"
  }
 },
 "auto-trigger+": {
  "kind": "auto-trigger",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto-trigger:v_id",
   "empty": "auto-trigger:undefined",
   "thin": "auto-trigger:v_id"
  }
 },
 "auto-event+": {
  "kind": "auto-event",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto-event:<n>",
   "empty": "auto-event:<n>",
   "thin": "auto-event:<n>"
  }
 },
 "auto-claim+": {
  "kind": "auto-claim",
  "cell": "INS·Figure",
  "addr": {
   "full": "auto-claim:v_trigger:v_event",
   "empty": "auto-claim:undefined",
   "thin": "auto-claim:v_trigger"
  }
 },
 "infer+": {
  "kind": "infer",
  "cell": "INS·Figure",
  "addr": {
   "full": "infer:v_id",
   "empty": "infer:undefined",
   "thin": "infer:v_id"
  }
 },
 "infer-node=": {
  "kind": "infer-node",
  "cell": "DEF·Figure",
  "addr": {
   "full": "infer-node:v_device",
   "empty": "infer-node:undefined",
   "thin": "infer-node:v_device"
  }
 },
 "infer-claim+": {
  "kind": "infer-claim",
  "cell": "INS·Figure",
  "addr": {
   "full": "infer-claim:v_req",
   "empty": "infer-claim:undefined",
   "thin": "infer-claim:v_req"
  }
 },
  "infer-done+": {
   "kind": "infer-done",
   "cell": "INS·Figure",
   "addr": {
    "full": "infer-done:v_req",
    "empty": "infer-done:undefined",
    "thin": "infer-done:v_req"
   }
  },
  "login-grant+": {
   "kind": "login-grant",
   "cell": "CON·Figure",
   "addr": {
    "full": "login-grant:v_id",
    "empty": "login-grant:undefined",
    "thin": "login-grant:v_id"
   }
  },
  "login-call+": {
   "kind": "login-call",
   "cell": "INS·Figure",
   "addr": {
    "full": "login-call:v_id",
    "empty": "login-call:undefined",
    "thin": "login-call:v_id"
   }
  },
  "login-done+": {
   "kind": "login-done",
   "cell": "INS·Figure",
   "addr": {
    "full": "login-done:v_req",
    "empty": "login-done:undefined",
    "thin": "login-done:v_req"
   }
  },
  "remote-ask+": {
   "kind": "remote-ask",
   "cell": "INS·Figure",
   "addr": {
    "full": "remote-ask:v_id",
    "empty": "remote-ask:undefined",
    "thin": "remote-ask:v_id"
   }
  },
  "remote-tell+": {
   "kind": "remote-tell",
   "cell": "INS·Figure",
   "addr": {
    "full": "remote-tell:v_req",
    "empty": "remote-tell:undefined",
    "thin": "remote-tell:v_req"
   }
  },
 "branch+": {
  "kind": "branch",
  "cell": "INS·Figure",
  "addr": {
   "full": "branch:v_id",
   "empty": "branch:undefined",
   "thin": "branch:v_id"
  }
 },
 "branch-merge+": {
  "kind": "branch-merge",
  "cell": "INS·Figure",
  "addr": {
   "full": "branch-merge:v_id",
   "empty": "branch-merge:undefined",
   "thin": "branch-merge:v_id"
  }
 },
 "project+": {
  "kind": "project",
  "cell": "INS·Figure",
  "addr": {
   "full": "project:v_id",
   "empty": "project:undefined",
   "thin": "project:v_id"
  }
 },
 "chat+": {
  "kind": "chat",
  "cell": "INS·Figure",
  "addr": {
   "full": "chat:v_id",
   "empty": "chat:undefined",
   "thin": "chat:v_id"
  }
 },
 "chatmsg+": {
  "kind": "chatmsg",
  "cell": "INS·Figure",
  "addr": {
   "full": "chatmsg:v_chat:v_id",
   "empty": "chatmsg:undefined:undefined",
   "thin": "chatmsg:v_chat:v_id"
  }
 },
 "chat=": {
  "kind": "chat-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "chat:v_id:set",
   "empty": "chat:undefined:set",
   "thin": "chat:v_id:set"
  }
 },
 "vfile+": {
  "kind": "vfile",
  "cell": "INS·Figure",
  "addr": {
   "full": "vfile:v_project:v_sequence",
   "empty": "vfile:undefined:undefined",
   "thin": "vfile:v_project:v_sequence"
  }
 },
 "media+": {
  "kind": "media",
  "cell": "INS·Figure",
  "addr": {
   "full": "media:v_id",
   "empty": "media:undefined",
   "thin": "media:v_id"
  }
 },
 "ws=": {
  "kind": "ws-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "ws:v_id",
   "empty": "ws:undefined",
   "thin": "ws:v_id"
  }
 },
 "tb=": {
  "kind": "tb-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "tb:v_id",
   "empty": "tb:undefined",
   "thin": "tb:v_id"
  }
 },
 "blkm=": {
  "kind": "blk-move",
  "cell": "DEF·Figure",
  "addr": {
   "full": "blk:v_doc:v_id:at",
   "empty": "blk:undefined:undefined:at",
   "thin": "blk:v_doc:v_id:at"
  }
 },
 "shc=": {
  "kind": "sheet-cells",
  "cell": "DEF·Figure",
  "addr": {
   "full": "sheet:v_doc:<n>",
   "empty": "sheet:undefined:<n>",
   "thin": "sheet:v_doc:<n>"
  }
 },
 "shs=": {
  "kind": "sheet-tabs",
  "cell": "DEF·Figure",
  "addr": {
   "full": "sheet:v_doc:tabs",
   "empty": "sheet:undefined:tabs",
   "thin": "sheet:v_doc:tabs"
  }
 },
 "site=": {
  "kind": "site-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "site:space",
   "empty": "site:space",
   "thin": "site:space"
  }
 },
"site-page=": {
  "kind": "site-page",
  "cell": "DEF·Figure",
  "addr": {
   "full": "site-page:v_doc",
   "empty": "site-page:undefined",
   "thin": "site-page:v_doc"
  }
 },
"link=": {
  "kind": "link-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "link:v_doc",
   "empty": "link:undefined",
   "thin": "link:v_doc"
  }
 },
"portal=": {
  "kind": "portal-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "portal:v_id",
   "empty": "portal:undefined",
   "thin": "portal:v_id"
  }
 },
"seat=": {
  "kind": "seat-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "seat:v_id",
   "empty": "seat:undefined",
   "thin": "seat:v_id"
  }
 },
"pool=": {
  "kind": "pool-key",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pool-key:undefined",
   "empty": "pool-key:undefined",
   "thin": "pool-key:undefined"
  }
 },
"madeapp=": {
  "kind": "made-app",
  "cell": "DEF·Figure",
  "addr": {
   "full": "made-app:v_id",
   "empty": "made-app:undefined",
   "thin": "made-app:v_id"
  }
 },
"madesay=": {
  "kind": "made-say",
  "cell": "DEF·Figure",
  "addr": {
   "full": "made-say:v_id",
   "empty": "made-say:undefined",
   "thin": "made-say:v_id"
  }
 },
"tie=": {
  "kind": "tie-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "tie:v_tb:v_rid",
   "empty": "tie:undefined:undefined",
   "thin": "tie:v_tb:v_rid"
  }
 },
"pdata=": {
  "kind": "person-data",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pdata:v_id",
   "empty": "pdata:undefined",
   "thin": "pdata:v_id"
  }
 },
"ice=": {
  "kind": "ice-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "ice:relay",
   "empty": "ice:relay",
   "thin": "ice:relay"
  }
 },
"head=": {
 "kind": "ack",
 "cell": "EVA·Pattern",
 "addr": {
  "full": "ack:v_writer",
  "empty": "ack:undefined",
  "thin": "ack:v_writer"
 }
},
"lock=": {
 "kind": "lock",
 "cell": "REC·Figure",
 "addr": {
  "full": "lock:v_addr",
  "empty": "lock:undefined",
  "thin": "lock:v_addr"
 }
},
"space=": {
 "kind": "space-set",
 "cell": "DEF·Figure",
 "addr": {
  "full": "space:name",
  "empty": "space:name",
  "thin": "space:name"
 }
},
 "rule=": {
  "kind": "rule-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "rule:v_rule",
   "empty": "rule:undefined",
   "thin": "rule:v_rule"
  }
 },
 "mail+": {
  "kind": "mail",
  "cell": "INS·Figure",
  "addr": {
   "full": "mail:v_id",
   "empty": "mail:undefined",
   "thin": "mail:v_id"
  }
 },
 "mail-out+": {
  "kind": "mail-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "mail-out:v_id",
   "empty": "mail-out:undefined",
   "thin": "mail-out:v_id"
  }
 },
 "cal+": {
  "kind": "cal",
  "cell": "INS·Figure",
  "addr": {
   "full": "cal:v_id:<n>",
   "empty": "cal:undefined:<n>",
   "thin": "cal:v_id:<n>"
  }
 },
 "cal-out+": {
  "kind": "cal-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "cal-out:v_id",
   "empty": "cal-out:undefined",
   "thin": "cal-out:v_id"
  }
 },
 "ct+": {
  "kind": "contact",
  "cell": "INS·Figure",
  "addr": {
   "full": "ct:v_id:<n>",
   "empty": "ct:undefined:<n>",
   "thin": "ct:v_id:<n>"
  }
 },
 "ct-out+": {
  "kind": "contact-out",
  "cell": "INS·Figure",
  "addr": {
   "full": "ct-out:v_id",
   "empty": "ct-out:undefined",
   "thin": "ct-out:v_id"
  }
 },
 "pim-claim+": {
  "kind": "pim-claim",
  "cell": "INS·Figure",
  "addr": {
   "full": "pim-claim:v_of",
   "empty": "pim-claim:undefined",
   "thin": "pim-claim:v_of"
  }
 },
 "pim-done+": {
  "kind": "pim-done",
  "cell": "INS·Figure",
  "addr": {
   "full": "pim-done:v_of",
   "empty": "pim-done:undefined",
   "thin": "pim-done:v_of"
  }
 },
 "pgp+": {
  "kind": "pgp-key",
  "cell": "INS·Figure",
  "addr": {
   "full": "pgp:v_fp",
   "empty": "pgp:undefined",
   "thin": "pgp:v_fp"
  }
 },
 "pgp-me=": {
  "kind": "pgp-mine",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pgp:mine",
   "empty": "pgp:mine",
   "thin": "pgp:mine"
  }
 },
 "mail-st+": {
  "kind": "mail-state",
  "cell": "INS·Figure",
  "addr": {
   "full": "mail-st:v_of:<n>",
   "empty": "mail-st:undefined:<n>",
   "thin": "mail-st:v_of:<n>"
  }
 },
 "rule+": {
  "kind": "mail-rule",
  "cell": "INS·Figure",
  "addr": {
   "full": "rule:v_id",
   "empty": "rule:undefined",
   "thin": "rule:v_id"
  }
 },
 "calsrc+": {
  "kind": "calendar-source",
  "cell": "INS·Figure",
  "addr": {
   "full": "calsrc:v_id",
   "empty": "calsrc:undefined",
   "thin": "calsrc:v_id"
  }
 },
 "play=": {
  "kind": "podcast-place",
  "cell": "DEF·Figure",
  "addr": {
   "full": "play:v_slot",
   "empty": "play:undefined",
   "thin": "play:v_slot"
  }
 },
 "feed+": {
  "kind": "feed",
  "cell": "INS·Figure",
  "addr": {
   "full": "feed:v_id",
   "empty": "feed:undefined",
   "thin": "feed:v_id"
  }
 },
 "feed=": {
  "kind": "feed-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "feed:v_id:set",
   "empty": "feed:undefined:set",
   "thin": "feed:v_id:set"
  }
 },
 "folder+": {
  "kind": "folder",
  "cell": "INS·Figure",
  "addr": {
   "full": "folder:v_id",
   "empty": "folder:undefined",
   "thin": "folder:v_id"
  }
 },
 "folder=": {
  "kind": "folder-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "folder:v_id:name",
   "empty": "folder:undefined:name",
   "thin": "folder:v_id:name"
  }
 },
 "in=": {
  "kind": "placed-in",
  "cell": "DEF·Figure",
  "addr": {
   "full": "in:v_ref",
   "empty": "in:undefined",
   "thin": "in:v_ref"
  }
 },
 "pos=": {
  "kind": "placed-at",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pos:v_ref",
   "empty": "pos:undefined",
   "thin": "pos:v_ref"
  }
 },
 "ficon=": {
  "kind": "folder-icon",
  "cell": "DEF·Figure",
  "addr": {
   "full": "ficon:v_ref",
   "empty": "ficon:undefined",
   "thin": "ficon:v_ref"
  }
 },
 "url-in+": {
  "kind": "url-in",
  "cell": "INS·Figure",
  "addr": {
   "full": "url-in:v_id",
   "empty": "url-in:undefined",
   "thin": "url-in:v_id"
  }
 },
 "pim-cred+": {
  "kind": "pim-cred",
  "cell": "INS·Figure",
  "addr": {
   "full": "pim-cred:v_id:<n>",
   "empty": "pim-cred:undefined:<n>",
   "thin": "pim-cred:v_id:<n>"
  }
 },
 "pim-key+": {
  "kind": "pim-key",
  "cell": "INS·Figure",
  "addr": {
   "full": "pim-key:v_kid:v_to:<n>",
   "empty": "pim-key:undefined:undefined:<n>",
   "thin": "pim-key:v_kid:v_to:<n>"
  }
 },
 "pim-acct=": {
  "kind": "pim-acct",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pim-acct:v_id",
   "empty": "pim-acct:undefined",
   "thin": "pim-acct:v_id"
  }
 },
 "pim-helper=": {
  "kind": "pim-helper",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pim-helper:v_dev",
   "empty": "pim-helper:undefined",
   "thin": "pim-helper:v_dev"
  }
 },
 "pim-ok=": {
  "kind": "pim-approve",
  "cell": "DEF·Figure",
  "addr": {
   "full": "pim-ok:v_dev",
   "empty": "pim-ok:undefined",
   "thin": "pim-ok:v_dev"
  }
 },
 "sinv+": {
  "kind": "sealed-invite",
  "cell": "INS·Figure",
  "addr": {
   "full": "sinv:v_id",
   "empty": "sinv:undefined",
   "thin": "sinv:v_id"
  }
 },
 "acct-pair+": {
  "kind": "acct-pair",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-pair:v_younger:v_elder:both",
   "empty": "acct-pair:undefined:undefined:half",
   "thin": "acct-pair:v_younger:v_elder:half"
  }
 },
 "splice+": {
  "kind": "splice",
  "cell": "SYN·Ground",
  "addr": {
   "full": "splice::",
   "empty": "splice::",
   "thin": "splice::"
  }
 },
 "splice-key+": {
  "kind": "splice-key",
  "cell": "CON·Figure",
  "addr": {
   "full": "splice-key:v_to:undefined",
   "empty": "splice-key:undefined:undefined",
   "thin": "splice-key:v_to:undefined"
  }
 },
 "acct-ask+": {
  "kind": "acct-ask",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-ask:v_node",
   "empty": "acct-ask:undefined",
   "thin": "acct-ask:v_node"
  }
 },
 "acct-rec+": {
  "kind": "acct-rec",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-rec:v_id",
   "empty": "acct-rec:undefined",
   "thin": "acct-rec:v_id"
  }
 },
 "acct-join+": {
  "kind": "acct-join",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-join:v_node:v_sponsor",
   "empty": "acct-join:undefined:undefined",
   "thin": "acct-join:v_node:v_sponsor"
  }
 },
 "acct-journal+": {
  "kind": "acct-journal",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-journal:undefined:grant",
   "empty": "acct-journal:undefined:grant",
   "thin": "acct-journal:undefined:grant"
  }
 },
 "acct-way+": {
  "kind": "acct-way",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-way:v_dev:undefined",
   "empty": "acct-way:undefined:undefined",
   "thin": "acct-way:v_dev:undefined"
  }
 },
 "acct-ai+": {
  "kind": "acct-ai",
  "cell": "INS·Figure",
  "addr": {
   "full": "acct-ai:v_id",
   "empty": "acct-ai:undefined",
   "thin": "acct-ai:v_id"
  }
 },
 "dev=": {
  "kind": "device-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "device:v_device",
   "empty": "device:undefined",
   "thin": "device:v_device"
  }
 },
 "browse+": {
  "kind": "browse",
  "cell": "INS·Figure",
  "addr": {
   "full": "browse:v_k:v_id",
   "empty": "browse:undefined:undefined",
   "thin": "browse:v_k:v_id"
  }
 },
 "browse=": {
  "kind": "browse-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "browse:v_key",
   "empty": "browse:undefined",
   "thin": "browse:v_key"
  }
 },
 "fork+": {
  "kind": "fork",
  "cell": "CON·Figure",
  "addr": {
   "full": "fork:v_doc",
   "empty": "fork:undefined",
   "thin": "fork:v_doc"
  }
 },
 "fork-part+": {
  "kind": "fork-part",
  "cell": "SEG·Figure",
  "addr": {
   "full": "fork:v_doc:part",
   "empty": "fork:undefined:part",
   "thin": "fork:v_doc:part"
  }
 },
 "fork-name=": {
  "kind": "fork-name",
  "cell": "DEF·Figure",
  "addr": {
   "full": "fork:v_doc:name",
   "empty": "fork:undefined:name",
   "thin": "fork:v_doc:name"
  }
 },
 "fork-flag=": {
  "kind": "fork-flag",
  "cell": "SIG·Figure",
  "addr": {
   "full": "fork:v_doc:ready",
   "empty": "fork:undefined:ready",
   "thin": "fork:v_doc:ready"
  }
 },
 "fork-hold+": {
  "kind": "fork-hold",
  "cell": "NUL·Figure",
  "addr": {
   "full": "fork:v_doc:hold:<n>",
   "empty": "fork:undefined:hold:<n>",
   "thin": "fork:v_doc:hold:<n>"
  }
 },
 "fork-judge+": {
  "kind": "fork-judge",
  "cell": "EVA·Figure",
  "addr": {
   "full": "fork:v_doc:judge:<n>",
   "empty": "fork:undefined:judge:<n>",
   "thin": "fork:v_doc:judge:<n>"
  }
 },
 "fork-merge+": {
  "kind": "fork-merge",
  "cell": "SYN·Figure",
  "addr": {
   "full": "fork:v_doc:merge:<n>",
   "empty": "fork:undefined:merge:<n>",
   "thin": "fork:v_doc:merge:<n>"
  }
 },
 "fork-rebase+": {
  "kind": "fork-rebase",
  "cell": "REC·Figure",
  "addr": {
   "full": "fork:v_doc:rebase:<n>",
   "empty": "fork:undefined:rebase:<n>",
   "thin": "fork:v_doc:rebase:<n>"
  }
 },
 "node-res=": {
  "kind": "node-res",
  "cell": "DEF·Figure",
  "addr": {
   "full": "node-res:v_device",
   "empty": "node-res:undefined",
   "thin": "node-res:v_device"
  }
 },
 "view+": {
  "kind": "view",
  "cell": "INS·Figure",
  "addr": {
   "full": "view:v_tb:v_id",
   "empty": "view:undefined:undefined",
   "thin": "view:v_tb:v_id"
  }
 },
 "view=": {
  "kind": "view-set",
  "cell": "DEF·Figure",
  "addr": {
   "full": "view:v_tb:v_id",
   "empty": "view:undefined:undefined",
   "thin": "view:v_tb:v_id"
   }
  },
 "app+": {
  "kind": "app-version",
  "cell": "INS·Figure",
  "addr": {
   "full": "app:<n>",
   "empty": "app:<n>",
   "thin": "app:<n>"
  }
 },
 "same=": {
  "kind": "same_referent",
  "cell": "CON·Figure",
  "addr": {
   "full": "same:v_key",
   "empty": "same:undefined",
   "thin": "same:v_key"
  }
 },
 "own=": {
  "kind": "own",
  "cell": "CON·Figure",
  "addr": {
   "full": "own:<n>",
   "empty": "own:<n>",
   "thin": "own:<n>"
  }
 },
 "step+": {
  "kind": "step",
  "cell": "SIG·Figure",
  "addr": {
   "full": "step:<n>",
   "empty": "step:<n>",
   "thin": "step:<n>"
  }
 },
 "at=": {
  "kind": "at",
  "cell": "SIG·Figure",
  "addr": {
   "full": "at:v_by",
   "empty": "at:undefined",
   "thin": "at:v_by"
  }
 },
 "vfile-check+": {
  "kind": "vfile-check",
  "cell": "EVA·Pattern",
  "addr": {
   "full": "vfile-check:undefined:v_by",
   "empty": "vfile-check:undefined:undefined",
   "thin": "vfile-check:undefined:v_by"
  }
 },
 "app=": {
  "kind": "app-run",
  "cell": "SIG·Figure",
  "addr": {
   "full": "app:v_by:undefined:v_k",
   "empty": "app:undefined:undefined:undefined",
   "thin": "app:v_by:undefined:v_k"
  }
 }
};
const KEYS = ['id', 'pair', 'st', 'tb', 'rid', 'fid', 'hash', 'name', 'doc', 'ws', 'of', 'src', 'col', 'auto', 'trigger', 'event', 'run', 'node', 'device', 'kid', 'to', 'w', 'req', 'dev', 'project', 'sequence', 'chat', 'ref', 'key', 'k', 'fp', 'sponsor', 'younger', 'elder', 'sigElder', 'textHash', 'label', 'rule', 'writer', 'addr', 'slot', 'by'];
const full = Object.fromEntries(KEYS.map((k) => [k, `v_${k}`]));
const without = (...ks) => Object.fromEntries(Object.entries(full).filter(([k]) => !ks.includes(k)));
const VARIANTS = { full, empty: {}, thin: without('event', 'sigElder', 'nodes') };
const table = kindTable(HYPHAE_KINDS, APP_KINDS);
const norm = (a, again) => (a === again ? a : a.replace(/:[0-9a-z]+$/, ':<n>'));   // regex-ok: a nonce at the end of an address

test('1. the table has the same 153 operations (one for the room one person has at a relay, two for apps a person makes, one for being found, five for a MeshCore radio: a message, one to send, one sent, the keys they are locked with, and a handshake, one for whether a made file came out as it was, one for what an app run here did, one for what a device has in hand, five for designs, one for where one\'s own computer is reached, one for what a person has hidden, two for the devices of one person: the sealed list and a step on a link, one for what an AI was shown, seven for talks between two people, one for a podcast place, four for messages and radio, two since for feeds, two for saved table views, two for big folders, the one-file app\'s version note) (the 86 it had, the three for sharing a login, the public website\'s two, the document link\'s one and the portals\' four, the Splicer\'s agreement and the key it then hands to each of the other pocket\'s devices, the founder\'s rule, the writer\'s head, what a person says is the same referent, the Resealer\'s lock card, the remote drive\'s ask and tell, and the account\'s access journal, what a device lends, a document\'s forks, minus the removed script link), each weaving the kind and cell it did before the cut', () => {
  assert.deepEqual(Object.keys(table.ops).sort(), Object.keys(GOLDEN).sort());
  for (const [op, g] of Object.entries(GOLDEN)) assert.deepEqual(table.ops[op], [g.kind, g.cell], op);
  assert.deepEqual(Object.keys(OPS).sort(), Object.keys(GOLDEN).sort(), 'and the default OPS the catalog reads is the same table');
});

test('2. every operation gives an entry the address it gave before the cut, for each of three bodies', () => {
  let n = 0;
  for (const [op, g] of Object.entries(GOLDEN)) for (const [vn, body] of Object.entries(VARIANTS)) {
    assert.equal(norm(table.addr(op, body), table.addr(op, body)), g.addr[vn], `${op} (${vn})`); n++;
  }
  assert.equal(n, 153 * 3);
});

test('3. the operations that are always new end in a nonce and the rest do not', () => {
  const fresh = Object.entries(GOLDEN).filter(([, g]) => g.addr.full.endsWith(':<n>')).map(([op]) => op).sort();
  assert.equal(fresh.length, 22);
  for (const op of fresh) assert.notEqual(table.addr(op, full), table.addr(op, full), `${op} is new each time`);
  for (const op of Object.keys(GOLDEN).filter((o) => !fresh.includes(o))) assert.equal(table.addr(op, full), table.addr(op, full), `${op} is the same each time`);
});

test('4. Hyphae writes twenty kinds of its own (the sealed list of own devices and a step on a link since connect-then-merge, erasing for good among them, since the second cut; the founder\'s rule since the rules list; the founders\' agreement since the Splicer, and what each then gives the other\'s devices to read it by; the writer\'s head since the Witness\'s second step; the Resealer\'s lock card since the fourth patch; the account\'s journal since the access journal; what an AI was shown since the AI gate; where one\'s own computer is reached since the line over IPFS), and Foldbase none of those', () => {
  assert.deepEqual(HYPHAE_KINDS.map((k) => k.op).sort(), ['acct-ai+', 'acct-ask+', 'acct-join+', 'acct-journal+', 'acct-pair+', 'acct-rec+', 'acct-way+', 'dev=', 'head=', 'keep=', 'lock=', 'own=', 'retract', 'rule=', 'sinv+', 'space=', 'splice+', 'splice-key+', 'step+', 'tomb+'].sort());
  const app = new Set(APP_KINDS.map((k) => k.op));
  for (const k of HYPHAE_KINDS) assert.equal(app.has(k.op), false, k.op);
  assert.equal(HYPHAE_KINDS.length + APP_KINDS.length, 153);
});

test('5. a table refuses what would make two entries mean one thing', () => {
  const k = (op, kind, cell = 'INS·Figure') => ({ op, kind, cell, addr: (b) => `${kind}:${b.id}` });
  assert.throws(() => kindTable([k('a+', 'a'), k('a+', 'b')]), (e) => e.code === 'BAD_KIND' && /two kinds/.test(e.message));
  assert.throws(() => kindTable([k('a+', 'a'), k('b+', 'a')]), (e) => e.code === 'BAD_KIND' && /both weave/.test(e.message));
  assert.throws(() => kindTable([{ op: 'x+', kind: 'x', cell: 'INS·Figure' }]), (e) => e.code === 'BAD_KIND');
  const t = kindTable([k('a+', 'a')]);
  assert.throws(() => t.addr('nope', {}), (e) => e.code === 'UNKNOWN_OP');
  assert.equal(t.ops.toString, undefined, 'an operation named like an object method is not one');
  assert.equal(t.kindOp.constructor, undefined);
});

test('6. a space built with an app of its own, a single kind, carries it: the engine knows nothing of Foldbase\'s', async () => {
  const note = { op: 'note+', kind: 'note', cell: 'INS·Figure', addr: (b) => `note:${b.id}` };
  const open = (extra) => openSpace({ name: 'Mini', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra });
  const s = await open({ kinds: [note] });
  try {
    const e = s.append('note+', { id: 'n1', text: 'hello' });
    assert.equal(e.op, 'note+'); assert.deepEqual(s.view().map((x) => x.op), ['note+']);
    s.append('retract', { of: e.id, why: 'changed my mind' });
    assert.throws(() => s.append('ws+', { id: 'w1', name: 'x' }), (err) => err.code === 'UNKNOWN_OP', 'Foldbase\'s kinds are not there unless the app brings them');
    assert.equal(s.append('dev=', { device: 'x', mine: true }).op, 'dev=', 'and Hyphae\'s are there, whatever the app is');
  } finally { s.close(); }
  const f = await open({});
  try { assert.equal(f.append('ws+', { id: 'w1', name: 'x' }).op, 'ws+', 'with no table given it is Foldbase\'s, as before'); } finally { f.close(); }
});
