import { expect, test } from "bun:test";
import { Router } from "./router";

function request(method: string, path: string): [Request, URL] {
  const url = new URL(`http://quirna.test${path}`);
  return [new Request(url.href, { method }), url];
}

test("matches literal paths by method", async () => {
  const router = new Router()
    .get("/health", () => Response.json({ ok: true }))
    .post("/health", () => Response.json({ posted: true }));
  const [getReq, getUrl] = request("GET", "/health");
  expect(await (await router.dispatch(getReq, getUrl))?.json()).toEqual({ ok: true });
  const [postReq, postUrl] = request("POST", "/health");
  expect(await (await router.dispatch(postReq, postUrl))?.json()).toEqual({ posted: true });
  const [patchReq, patchUrl] = request("PATCH", "/health");
  expect(await router.dispatch(patchReq, patchUrl)).toBeNull();
});

test("captures :params as raw segments and rejects extra or missing segments", async () => {
  const router = new Router().post("/v1/approvals/:id/decide", ({ params }) =>
    Response.json(params),
  );
  const [req, url] = request("POST", "/v1/approvals/apr_1%202/decide");
  expect(await (await router.dispatch(req, url))?.json()).toEqual({ id: "apr_1%202" });

  for (const path of ["/v1/approvals//decide", "/v1/approvals/x", "/v1/approvals/x/decide/y"]) {
    const [r, u] = request("POST", path);
    expect(await router.dispatch(r, u)).toBeNull();
  }
});

test("a more specific literal route wins over a param route when registered first", async () => {
  const router = new Router()
    .get("/v1/things/me", () => Response.json({ me: true }))
    .get("/v1/things/:id", ({ params }) => Response.json({ id: params.id }));
  const [meReq, meUrl] = request("GET", "/v1/things/me");
  expect(await (await router.dispatch(meReq, meUrl))?.json()).toEqual({ me: true });
  const [idReq, idUrl] = request("GET", "/v1/things/abc");
  expect(await (await router.dispatch(idReq, idUrl))?.json()).toEqual({ id: "abc" });
});

test("mounts own their prefix and run before pattern routes", async () => {
  const router = new Router()
    .mount("/v1/admin/", (_req, url) =>
      url.pathname === "/v1/admin/skip" ? null : Response.json({ admin: url.pathname }),
    )
    .get("/v1/admin/skip", () => Response.json({ fallthrough: true }));
  const [a, aUrl] = request("GET", "/v1/admin/orgs");
  expect(await (await router.dispatch(a, aUrl))?.json()).toEqual({ admin: "/v1/admin/orgs" });
  const [b, bUrl] = request("GET", "/v1/admin/skip");
  expect(await (await router.dispatch(b, bUrl))?.json()).toEqual({ fallthrough: true });
});
