import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

test(
  "realtime microphone ticket is single-use and a reconnect rotates it on the same attempt",
  { timeout: 10000 },
  async (t) => {
    const secret = crypto.randomUUID();
    const relay = spawn(
      process.execPath,
      [fileURLToPath(new URL("./realtime-relay.mjs", import.meta.url))],
      {
        env: {
          ...process.env,
          NODE_ENV: "production",
          REALTIME_RELAY_HOST: "127.0.0.1",
          REALTIME_RELAY_PORT: "0",
          REALTIME_RELAY_SECRET: secret,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    t.after(() => relay.kill());
    const [line] = await once(relay.stdout, "data");
    const port = line.toString().match(/port (\d+)/)[1];
    const url = "ws://127.0.0.1:" + port;
    const headers = {
      authorization: "Bearer " + secret,
      "x-attempt-id": crypto.randomUUID(),
    };
    const host = new WebSocket(url + "/host", { headers });
    t.after(() => host.terminate());
    const nextHostMessage = async () =>
      JSON.parse((await once(host, "message"))[0].toString());
    const { ticket } = await nextHostMessage();
    const attached = nextHostMessage();
    const mic = new WebSocket(url + "/audio", ticket);
    await once(mic, "open");
    assert.equal((await attached).type, "attached");
    const second = new WebSocket(url + "/audio", ticket);
    assert.match((await once(second, "error"))[0].message, /403/);
    const duplicate = new WebSocket(url + "/host", { headers });
    assert.match((await once(duplicate, "error"))[0].message, /409/);
    const received = once(host, "message");
    mic.send(Buffer.from([1, 2]));
    const [frame, binary] = await received;
    assert(binary);
    assert.deepEqual(frame, Buffer.from([1, 2]));
    const replacement = nextHostMessage();
    mic.close();
    const fresh = await replacement;
    assert.notEqual(fresh.ticket, ticket);
    const reconnect = new WebSocket(url + "/audio", fresh.ticket);
    await once(reconnect, "open");
    const closed = once(reconnect, "close");
    host.close();
    await closed;
  },
);
