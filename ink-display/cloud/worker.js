// The reMarkable board's picture, kept in one Durable Object and pulled by the tablet.
// Same paths as board/server.py: /r/<READ_TOKEN>.png?b=<0-100>, /r/<READ_TOKEN>.full, /board-id.
// The publisher (board/cloud_publish.py) uses /publish, /battery and /force-full with `Authorization: Bearer
// <UPLOAD_SECRET>`. The picture holds customer names and the read token is in the path: keep request logs off.

const STALE_SECONDS = 20 * 60; // older renders are served as the copy with the "not updating" banner
const MAX_BODY = 1_000_000;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const NO_STORE = { "cache-control": "no-store" };

const text = (body, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/plain", ...NO_STORE } });
const notFound = () => text("not found", 404);

// Constant time over the digests; a secret that is unset or short matches nothing.
async function matches(given, secret) {
  if (typeof secret !== "string" || secret.length < 16) return false;
  const digest = async (value) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(secret)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    const forward = (path, init) =>
      env.BOARD.get(env.BOARD.idFromName("board")).fetch(`https://board${path}`, init);

    const read = pathname.match(/^\/r\/([^/]+)\.(png|full)$/);
    if (request.method === "GET" && read) {
      if (!(await matches(read[1], env.READ_TOKEN))) return notFound();
      return forward(`/${read[2]}${search}`);
    }
    if (request.method === "GET" && pathname === "/board-id") return text("remarkable-board");

    const route = `${request.method} ${pathname}`;
    if (!["PUT /publish", "GET /battery", "POST /force-full"].includes(route)) return notFound();
    const bearer = (request.headers.get("authorization") ?? "").match(/^Bearer (.+)$/);
    if (!bearer || !(await matches(bearer[1], env.UPLOAD_SECRET))) return text("unauthorized", 401);
    if (pathname !== "/publish") return forward(pathname, { method: request.method });

    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return text("too large", 413);
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY) return text("too large", 413);
    const renderedAt = Number(request.headers.get("x-rendered-at"));
    const cut = Number(request.headers.get("x-fresh-length"));
    const isPng = (from, to) =>
      to - from > PNG_MAGIC.length && PNG_MAGIC.every((byte, i) => new Uint8Array(body)[from + i] === byte);
    if (!(renderedAt > 0) || !Number.isInteger(cut) || !isPng(0, cut) || !isPng(cut, body.byteLength))
      return text("bad request", 400);
    return forward(`/publish?rendered=${renderedAt}&cut=${cut}`, { method: "PUT", body });
  },
};

// Reached only through the Worker above, which has already checked the token or secret.
// Strongly consistent, so a publish, a battery reading and a forced refresh are seen by the next request.
export class BoardStore {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/publish") {
      const body = await request.arrayBuffer();
      const cut = Number(searchParams.get("cut"));
      await this.storage.put("board", // one row per publish
        { renderedAt: Number(searchParams.get("rendered")), fresh: body.slice(0, cut), stale: body.slice(cut) });
      return new Response(null, { status: 204 });
    }
    if (pathname === "/png") {
      const level = searchParams.get("b") ?? "";
      if (/^\d{1,3}$/.test(level) && Number(level) <= 100)
        await this.storage.put("battery", { battery: Number(level), at: Math.floor(Date.now() / 1000) });
      const board = await this.storage.get("board");
      if (!board) return text("nothing published yet", 503);
      const old = Date.now() / 1000 - board.renderedAt > STALE_SECONDS;
      const image = old ? board.stale : board.fresh;
      return new Response(image, {
        headers: { "content-type": "image/png", "content-length": String(image.byteLength), ...NO_STORE },
      });
    }
    if (pathname === "/full") {
      const asked = await this.storage.get("full");
      if (asked) await this.storage.delete("full");
      return text(asked ? "1" : "0");
    }
    if (pathname === "/force-full") {
      await this.storage.put("full", true);
      return new Response(null, { status: 204 });
    }
    if (pathname === "/battery") return Response.json((await this.storage.get("battery")) ?? {}, { headers: NO_STORE });
    return notFound();
  }
}
