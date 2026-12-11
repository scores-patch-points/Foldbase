"""foldbase_transit: the transit-storage rules of the Matrix transport (the owner's rules, 2026-12-11).

  * An ACCOUNT may hold at most `account_bytes` (1 GB) of uploads nobody has collected yet. The count is what Synapse still stores for the uploader over `window_ms`
    (the longest an upload can live), so an upload that is delivered and deleted stops counting at once.
  * When transit storage is full (the offload job sets one flag file when the cold store and the local disk are out of room, and disk-guard.py sets another when the
    local disk is nearly full), every new upload is refused
    with Synapse's own "limit exceeded" answer; the app turns that into "transit storage is full, connect live".
  * A signed-in account says "delivered" for the uploads it has received (POST /_synapse/client/foldbase/delivered {"media_ids": [...]}), and they are deleted
    at once: once a file is on the person's device, it is not kept here.

This counts MATRIX accounts, which are doors, not Foldbase accounts: a Foldbase account is a set of nodes that only the person's own devices know, and the server
must not learn it. So the limit is per door; one person's ceiling is the number of doors they open times `account_bytes`. Do NOT share one Matrix sign-in across a
Foldbase account's nodes to make the two match: that gives the server the whole-account record, links the pockets, and keeps a revoked node's allowance alive.
Free sign-up makes the limit a courtesy, not a defence: the pool's disk is the hard limit. (foldbase-transport-addendum.md sections 7 and 8.)
"""
import os
import re

from synapse.api.errors import SynapseError
from synapse.http.server import DirectServeJsonResource, respond_with_json
from synapse.http.servlet import parse_json_object_from_request
from synapse.module_api import MediaUploadLimit, ModuleApi

MEDIA_ID = re.compile(r"^[A-Za-z0-9]{8,64}$")


class Transit:
    def __init__(self, config: dict, api: ModuleApi):
        self._cfg = config
        api.register_media_repository_callbacks(get_media_upload_limits_for_user=self._limits)
        api.register_web_resource("/_synapse/client/foldbase/delivered", Delivered(api))

    @staticmethod
    def parse_config(config: dict) -> dict:
        cfg = {"account_bytes": 1024**3, "window_ms": 7 * 24 * 3600 * 1000,
               "full_flags": ["/var/lib/matrix-synapse/transit-full", "/var/lib/matrix-synapse/transit-full-disk"]}      # either one means full
        cfg.update(config or {})
        if "full_flag" in cfg:      # the older single-file setting still works
            cfg["full_flags"] = list(cfg["full_flags"]) + [cfg.pop("full_flag")]
        return cfg

    async def _limits(self, user_id: str):
        if any(os.path.exists(f) for f in self._cfg["full_flags"]):
            return [MediaUploadLimit(max_bytes=0, time_period_ms=self._cfg["window_ms"])]      # full: nothing new is taken, for anyone
        return [MediaUploadLimit(max_bytes=self._cfg["account_bytes"], time_period_ms=self._cfg["window_ms"])]


class Delivered(DirectServeJsonResource):
    def __init__(self, api: ModuleApi):
        super().__init__()
        self._api = api

    async def _async_render_OPTIONS(self, request):
        respond_with_json(request, 200, {}, send_cors=True)

    async def _async_render_POST(self, request):
        await self._api.get_user_by_req(request)      # any signed-in account; the media id itself is the capability
        ids = parse_json_object_from_request(request).get("media_ids")
        if not isinstance(ids, list) or not 0 < len(ids) <= 100 or not all(isinstance(i, str) and MEDIA_ID.match(i) for i in ids):
            raise SynapseError(400, "media_ids must be a list of 1 to 100 media ids")
        repo = self._api._hs.get_media_repository()      # not exposed by the module API; the upload quota reads the same table this deletes from
        _, count = await repo.delete_local_media_ids(ids)
        respond_with_json(request, 200, {"deleted": count}, send_cors=True)
