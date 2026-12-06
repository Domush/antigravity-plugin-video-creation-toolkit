import http from "node:http";

export class Response {
  constructor(body, { contentType = "text/plain", status = 200, headers } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

export class SidecarApp {
  #token;
  #port;
  #server;
  #pages = new Map();
  #apis = new Map();

  constructor() {
    if (
      !process.env.ANTIGRAVITY_LS_ADDRESS ||
      !process.env.ANTIGRAVITY_CSRF_TOKEN ||
      !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT
    ) {
      throw new Error("Missing sidecar env");
    }
    this.#token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
    this.#port = Number.parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT, 10);
  }

  page(p, h) {
    this.#pages.set(p, h);
  }

  api(p, h, m = "POST") {
    if (!this.#apis.has(p)) this.#apis.set(p, new Map());
    this.#apis.get(p).set(m.toUpperCase(), h);
  }

  run() {
    this.#pages.set("/preload.js", () => "// sidecar stub preload\n");
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (
        req.method !== "GET" &&
        this.#token &&
        (req.headers["x-sidecar-token"] || url.searchParams.get("token")) !== this.#token
      ) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      if (req.method === "GET" && this.#pages.has(url.pathname)) {
        const out = await this.#pages.get(url.pathname)();
        if (out instanceof Response) {
          res.writeHead(out.status || 200, { "Content-Type": out.contentType, ...out.headers });
          res.end(out.body);
          return;
        }
        res.writeHead(200, { "Content-Type": url.pathname.endsWith(".js") ? "application/javascript" : "text/html" });
        res.end(out);
        return;
      }
      if (this.#apis.has(url.pathname)) {
        const methodMap = this.#apis.get(url.pathname);
        if (!methodMap.has(req.method)) {
          res.writeHead(405, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Method Not Allowed" }));
          return;
        }
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", async () => {
          try {
            const data = {};
            for (const [k, v] of url.searchParams.entries()) {
              if (k.toLowerCase() !== "token") data[k] = v;
            }
            if (body) Object.assign(data, JSON.parse(body));
            const out = await methodMap.get(req.method)(data);
            if (out instanceof Response) {
              res.writeHead(out.status || 200, { "Content-Type": out.contentType, ...out.headers });
              res.end(typeof out.body === "string" ? out.body : Buffer.from(out.body));
              return;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(out));
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: err.message }));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    return new Promise((resolve) => {
      this.#server = server.listen(this.#port, "127.0.0.1", () => resolve(server));
    });
  }

  close() {
    return new Promise((resolve) => (this.#server ? this.#server.close(() => resolve()) : resolve()));
  }
}
