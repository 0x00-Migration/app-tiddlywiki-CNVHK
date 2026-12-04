// Dopame wrapper for TiddlyWiki5.
//
// TiddlyWiki is a CommonJS program that loads its own modules from disk by path at runtime, so it
// cannot be folded into the single backend file `acdev build` produces. This backend starts the
// unmodified TiddlyWiki server as a child process on loopback and proxies the window's requests to
// it. The wiki folder lives in the app data directory, so the install itself stays read-only.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, copyFileSync, readFileSync, cpSync } from "node:fs";
import { createServer, request } from "node:http";
import { createConnection } from "node:net";
import { join } from "node:path";

const data = process.env.ACDE_APP_DATA;
if (!data) throw new Error("TiddlyWiki needs $ACDE_APP_DATA");

const install = import.meta.dir; // backend/ once built
const root = join(install, "tiddlywiki");
const template = join(install, "wiki-template");
const wiki = join(data, "wiki");

let child: ChildProcess | null = null;
let port = 0;
let ready = false;
let stopping = false;
let booting: Promise<void> = Promise.resolve();

function ensureWiki() {
  const info = join(wiki, "tiddlywiki.info");
  if (existsSync(info)) return;
  mkdirSync(join(wiki, "tiddlers"), { recursive: true });
  copyFileSync(join(template, "tiddlywiki.info"), info);
  // Seed the wiki with the template's own tiddlers (the editor type: Dopame cannot use the
  // iframe-based "framed" editor engine, so the wiki starts with $:/config/EditorType = simple).
  const seed = join(template, "tiddlers");
  if (existsSync(seed)) {
    cpSync(seed, join(wiki, "tiddlers"), { recursive: true });
  }
}

// The runtime rewrites listen() inside the backend to a private socket, so "listen on port 0 and
// read the assigned port" does not work here. Pick a random high port for the child and retry when
// it turns out to be taken.
function nextPort() {
  port = 20000 + Math.floor(Math.random() * 20000);
  return port;
}

function start() {
  ensureWiki();
  child = spawn(
    process.execPath,
    // The positional arguments after --server are root-tiddler … password, host; the empty
    // strings keep the wiki unauthenticated and the server bound to loopback.
    ["tiddlywiki.js", wiki, "--server", String(port), "", "", "", "", "", "127.0.0.1"],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: data,
        TIDDLYWIKI_PLUGIN_PATH: join(wiki, "plugins"),
        TIDDLYWIKI_THEME_PATH: join(wiki, "themes"),
      },
      stdio: ["ignore", "inherit", "inherit"],
    }
  );
  child.on("error", (error) => {
    console.error(`could not start tiddlywiki: ${String(error)}`);
    ready = false;
  });
  child.on("exit", (code, signal) => {
    ready = false;
    if (stopping) return;
    console.error(`tiddlywiki exited (${signal || code}); starting it again`);
    setTimeout(() => {
      if (!stopping) booting = boot();
    }, 1000);
  });
}

function tcpUp(timeoutMs = 60000) {
  return new Promise<boolean>((resolve) => {
    const started = Date.now();
    const attempt = () => {
      const socket = createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) resolve(false);
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

async function boot() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    nextPort();
    start();
    if (await tcpUp()) {
      ready = true;
      console.log(`tiddlywiki is up on 127.0.0.1:${port}`);
      return;
    }
    child?.kill("SIGKILL");
    child = null;
  }
  console.error("tiddlywiki could not bind a free loopback port");
}

process.on("SIGTERM", () => {
  stopping = true;
  child?.kill("SIGTERM");
  setTimeout(() => process.exit(0), 1500);
});

// The window gets one request when it opens, before the wiki has finished booting (TiddlyWiki's
// first start writes its tiddler files, a few seconds). Wait for it here instead of answering with
// a "loading" page: a page that reloads itself makes the runtime stop and restart this backend.
const DOPAME_SCRIPT = join(install, "dopame.js");

const server = createServer(async (incoming, outgoing) => {
  if (incoming.url === "/__dopame.js") {
    // Injected into the wiki's page: replaces the unusable confirm() and declares the actions.
    outgoing.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    outgoing.end(readFileSync(DOPAME_SCRIPT));
    return;
  }
  if (!ready) {
    await Promise.race([booting, new Promise((resolve) => setTimeout(resolve, 25000))]);
  }
  if (!ready) {
    outgoing.writeHead(503, { "content-type": "text/plain; charset=utf-8", "retry-after": "2" });
    outgoing.end("TiddlyWiki 还没有启动完，请稍后重新打开应用。");
    return;
  }
  const upstream = request(
    {
      host: "127.0.0.1",
      port,
      method: incoming.method,
      path: incoming.url,
      headers: { ...incoming.headers, host: "acde.local" },
    },
    (reply) => {
      const contentType = String(reply.headers["content-type"] || "");
      if (!contentType.includes("text/html")) {
        outgoing.writeHead(reply.statusCode || 502, reply.headers);
        reply.pipe(outgoing);
        return;
      }
      // The window loads the wiki's page from TiddlyWiki itself; add our script to it.
      const chunks: Buffer[] = [];
      reply.on("data", (chunk: Buffer) => chunks.push(chunk));
      reply.on("end", () => {
        const html = Buffer.concat(chunks)
          .toString("utf8")
          .replace("</body>", '<script src="/__dopame.js"></script></body>');
        const headers = { ...reply.headers };
        delete headers["content-length"];
        delete headers["etag"];
        headers["cache-control"] = "no-store";
        outgoing.writeHead(reply.statusCode || 200, headers);
        outgoing.end(html);
      });
    }
  );
  upstream.on("error", (error) => {
    if (!outgoing.headersSent) outgoing.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    outgoing.end(`TiddlyWiki 后端没有响应：${String(error)}`);
  });
  incoming.pipe(upstream);
});

server.listen(3000, () => {
  booting = boot();
});

// Run the event loop while the wiki is idle: the rewritten listen() handle alone does not keep the
// process alive.
setInterval(() => {}, 60000);

