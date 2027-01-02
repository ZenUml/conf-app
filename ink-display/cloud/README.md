# Cloud board: Worker and publisher

The cloud host renders the board (`board/cloud_render.py`), `board/cloud_publish.py` uploads it to this Worker, and the
tablet pulls it over HTTPS. The tablet script is unchanged; only the `URL=` line of `board.conf` changes.

| Request | Who | Answer |
|---|---|---|
| `GET /r/<READ_TOKEN>.png?b=0-100` | tablet | the PNG; the battery level is recorded. `503` before the first upload |
| `GET /r/<READ_TOKEN>.full` | tablet | `1` once after `cloud_publish.py --force-full`, else `0` |
| `GET /board-id` | anyone | `remarkable-board`, as the Mac server |
| `PUT /publish`, `GET /battery`, `POST /force-full` | publisher | need `Authorization: Bearer <UPLOAD_SECRET>` |

A wrong token answers `404`, a missing or wrong upload secret `401`. Unset secrets (or under 16 characters) refuse
everything. Not carried over from the Mac server: `/r/<token>/tokens.json` (the iPhone widget).

## Storage and free limits

One SQLite-backed Durable Object. It needs no card and no resource to create by hand: `wrangler deploy` makes it from
`wrangler.toml`. R2 was not used because it needs a subscription checkout. KV was not used: the free plan allows 1,000
writes a day for the whole account, and reads are eventually consistent.

| Per day, one publish every 5 minutes | Use | Free plan limit (whole account) |
|---|---|---|
| Rows written: 288 publishes + about 211 battery readings (day 5 min, night hourly) | about 500 | 100,000 |
| Worker requests, and the same number to the Durable Object | about 1,000 | 100,000 each |
| Stored: two PNGs, about 270 KB, overwritten | under 1 MB | 5 GB |

Sources, read 2026-12-28: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
(free plan: SQLite backend only, 100,000 requests and 100,000 rows written a day, `put()` is billed as rows written),
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) (100,000 requests a day, 10 ms CPU),
[KV limits](https://developers.cloudflare.com/kv/platform/limits/), [R2 get started](https://developers.cloudflare.com/r2/get-started/).

## Stale picture and battery

- Every upload holds the render time and a second copy with a black banner `NOT UPDATING / picture from <time>`.
  The Worker serves that copy once the render is over 20 minutes old, so a stopped renderer, publisher, cron or host all
  show. At night the tablet polls hourly, so the banner can arrive up to an hour later.
- If the tablet cannot reach the Worker it keeps its last picture with no banner, as with the Mac server today.
- The publisher reads the last `?b=` from the Worker and draws the battery icon in the header. It is at most one run
  behind. A reading over 2 hours old is not drawn, so the header then has no icon. The disk rows come from the renderer; the
  publisher does not draw or change them.
- Each publish line in `publish.jsonl` has `tablet_at`: unix seconds the Worker last recorded, at any age; `null` if it
  could not be read. The Worker records it only on a picture fetch that carries a battery level (`?b=0-100`), so a later
  fetch without one does not change it.

## Deploy

On a machine with a wrangler login, in `ink-display/cloud`:

1. `wrangler deploy` and note the `https://ink-board.<subdomain>.workers.dev` address.
2. Make two different random values (`openssl rand -hex 32`). Store them with `wrangler secret put READ_TOKEN` and
   `wrangler secret put UPLOAD_SECRET`. Do not print them in chat or logs. Make a new read token; do not reuse the
   Mac's, which has crossed the LAN over plain HTTP.
3. On the render host, write `~/.local/share/ink-board-cloud/publish.env` (mode 600):
   `BOARD_PUBLISH_URL=https://ink-board.<subdomain>.workers.dev` and `BOARD_UPLOAD_SECRET=<UPLOAD_SECRET>`.
4. Upload once: `~/.local/share/ink-board-cloud/venv/bin/python ink-display/board/cloud_publish.py --png <path to board.png>`.
   Check `curl -so /dev/null -w '%{http_code}'` on `/r/wrong.png` gives `404`, and on the real URL gives `200`.
5. Add the publisher after the renderer in the cron line. It runs whether or not the render succeeded (an old picture
   keeps its old render time). `<R>` is the checkout the cron renders in, `<P>` the checkout holding the publisher:

   ```
   */5 * * * * cd <R> && { timeout -k 10 280 <python> ink-display/board/cloud_render.py --cost-explorer >/dev/null 2>&1 || echo "$(date -u +\%FT\%TZ) exit $?" >> <R>/ink-display/.cloud-out/cron-exit.log; timeout 90 <python> <P>/ink-display/board/cloud_publish.py --png <R>/ink-display/.cloud-out/board.png --log <R>/ink-display/.cloud-out/publish.jsonl >/dev/null 2>&1; }
   ```

6. On the tablet, set `URL=https://ink-board.<subdomain>.workers.dev/r/<READ_TOKEN>.png` in `board.conf` and restart
   `remarkable-board.service`. Keep the old line to go back. `install.sh` writes the Mac URL, so do not rerun it.
   With an `https` URL the script's LAN search for a moved Mac does nothing.

Do not turn on Workers observability for this Worker, and treat `wrangler tail` output as secret: request URLs hold the
read token.

## Tests

```sh
pnpm exec vitest --run ink-display/cloud                 # also part of pnpm test:unit and CI
cd ink-display/board && python -m unittest test_cloud_publish   # needs Pillow
```
