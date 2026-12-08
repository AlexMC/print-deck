import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import tls from "node:tls";

import { CameraFeed, DIAL_TILES, KEY_TILES } from "../.preview/bambu/camera.js";

const ffmpeg = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find(existsSync);

// A stand-in A1 mini: checks the 80-byte login on its JPEG port, then streams 1280×720 frames in which
// key 1, key 6, and dial 4 each sit under their own coloured block, so every tile can be checked for its colour.
test("the camera mosaic gives every key and dial its own part of the picture", { skip: !ffmpeg && "needs ffmpeg" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "print-deck-camera-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"), "-days", "1", "-subj", "/CN=TEST"], { stdio: "ignore" });
    // Drawn at 800×450 (the deck face) and scaled up, so the feed has to scale it back down.
    const blocks = [[KEY_TILES[0], "red"], [KEY_TILES[5], "lime"], [DIAL_TILES[3], "blue"]]
      .map(([tile, color]) => `drawbox=x=${tile.x}:y=${tile.y}:w=${tile.width}:h=${tile.height}:color=${color}:t=fill`).join(",");
    const frame = execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", `color=c=black:s=800x450,${blocks},scale=1280:720`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "2", "pipe:1"]);
    const header = Buffer.alloc(16);
    header.writeUInt32LE(frame.length, 0);

    let login;
    const server = tls.createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (socket) => {
      socket.once("data", (data) => {
        login = Buffer.from(data);
        const timer = setInterval(() => socket.write(Buffer.concat([header, frame])), 150);
        socket.on("close", () => clearInterval(timer));
        socket.on("error", () => clearInterval(timer));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;

    const errors = [];
    let feed;
    const complete = new Promise((resolve) => {
      feed = new CameraFeed({ name: "A1 MINI", serial: "0309TEST", accessCode: "12345678", host: "127.0.0.1" }, "jpeg",
        () => { if ([...feed.keys, ...feed.dials].every(Boolean)) resolve(); }, (reason) => { errors.push(reason); resolve(); }, port);
    });
    feed.start();
    await Promise.race([complete, new Promise((resolve) => setTimeout(resolve, 15_000))]);
    feed.stop();
    server.close();

    assert.deepEqual(errors, []);
    assert.equal(login.length, 80);
    assert.deepEqual([login.readUInt32LE(0), login.readUInt32LE(4)], [0x40, 0x3000]);
    assert.equal(login.subarray(16, 48).toString("ascii").replace(/\0+$/, ""), "bblp");
    assert.equal(login.subarray(48, 80).toString("ascii").replace(/\0+$/, ""), "12345678");

    const color = (uri) => [...execFileSync(ffmpeg, ["-loglevel", "error", "-i", "pipe:0", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: Buffer.from(uri.split(",")[1], "base64") })];
    const size = (uri) => {
      const jpeg = Buffer.from(uri.split(",")[1], "base64");
      for (let index = 2; index < jpeg.length - 8; index++) {
        if (jpeg[index] === 0xff && jpeg[index + 1] >= 0xc0 && jpeg[index + 1] <= 0xc2) return [jpeg.readUInt16BE(index + 7), jpeg.readUInt16BE(index + 5)];
      }
      return null;
    };
    assert.deepEqual(feed.keys.map(size), KEY_TILES.map(() => [144, 144]));
    assert.deepEqual(feed.dials.map(size), DIAL_TILES.map(() => [200, 100]));
    const dominant = (rgb) => ["red", "lime", "blue"][rgb.indexOf(Math.max(...rgb))];
    const bright = (rgb) => Math.max(...rgb) > 160;
    assert.equal(dominant(color(feed.keys[0])), "red");
    assert.ok(bright(color(feed.keys[0])), "key 1 is filled by its block");
    assert.equal(dominant(color(feed.keys[5])), "lime");
    assert.equal(dominant(color(feed.dials[3])), "blue");
    assert.ok(bright(color(feed.dials[3])));
    for (const uri of [feed.keys[1], feed.keys[4], feed.dials[0]]) assert.ok(!bright(color(uri)), "tiles without a block stay dark");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
