import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Readable } from "node:stream";
import tls from "node:tls";

import type { PrinterConfig } from "../config.js";
import type { PrinterState } from "./state.js";

// The Stream Deck+ face as one 800×450 picture (16:9, like the printers' cameras): eight 144 px keys on a
// 160 px pitch, and the 800×100 touch strip below. Each key and dial shows its own window of it.
const FACE = { width: 800, height: 450 };
export const KEY_TILES = Array.from({ length: 8 }, (_, index) => ({ x: 88 + (index % 4) * 160, y: 18 + Math.floor(index / 4) * 160, width: 144, height: 144 }));
export const DIAL_TILES = Array.from({ length: 4 }, (_, index) => ({ x: index * 200, y: 348, width: 200, height: 100 }));
const TILES = [...KEY_TILES, ...DIAL_TILES];

const FRAMES_PER_SECOND = 2;
const FIRST_FRAME_TIMEOUT_MS = 20_000;
const JPEG_PORT = 6000;
const JPEG_START = Buffer.from([0xff, 0xd8]);
const JPEG_END = Buffer.from([0xff, 0xd9]);

/** How a printer streams: RTSPS on 322 (X1, H2, P2S, with LAN live view on), JPEG frames on 6000 (P1, A1). */
export type CameraKind = PrinterState["camera"];

/** The live picture cut into tiles: `keys` by key index (row × 4 + column), `dials` by dial. */
export class CameraFeed {
  keys: Array<string | null> = KEY_TILES.map(() => null);
  dials: Array<string | null> = DIAL_TILES.map(() => null);
  private ffmpeg: ChildProcess | undefined;
  private socket: tls.TLSSocket | undefined;
  private firstFrame: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(
    private readonly printer: PrinterConfig,
    private readonly kind: CameraKind,
    private readonly onFrame: () => void,
    /** Called once when the feed can't start or stops on its own, with a short reason for the deck. */
    private readonly onError: (reason: string) => void,
    /** Where P1/A1 printers serve JPEG frames; tests point it at a stand-in printer. */
    private readonly jpegPort = JPEG_PORT
  ) {}

  start(): void {
    if (this.kind === "off") return this.fail("LIVE VIEW OFF");
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) return this.fail("NEEDS FFMPEG");
    const input = this.kind === "rtsp"
      ? ["-rtsp_transport", "tcp", "-i", `rtsps://bblp:${encodeURIComponent(this.printer.accessCode)}@${this.printer.host}:322/streaming/live/1`]
      // Frames arrive live: stamp them on arrival and start at once, or ffmpeg treats them as 25 fps video and
      // probes seconds' worth (many more of real time) before the first tile.
      : ["-use_wallclock_as_timestamps", "1", "-probesize", "32", "-analyzeduration", "0", "-f", "image2pipe", "-c:v", "mjpeg", "-i", "pipe:0"];
    const split = TILES.map((_, index) => `[s${index}]`).join("");
    const crops = TILES.map((tile, index) => `[s${index}]crop=${tile.width}:${tile.height}:${tile.x}:${tile.y}[o${index}]`).join(";");
    const graph = `[0:v]fps=${FRAMES_PER_SECOND},crop='min(iw,ih*16/9)':'min(ih,iw*9/16)',scale=${FACE.width}:${FACE.height},split=${TILES.length}${split};${crops}`;
    const outputs = TILES.flatMap((_, index) => ["-map", `[o${index}]`, "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", `pipe:${index + 3}`]);
    const child = spawn(ffmpeg, ["-hide_banner", "-nostdin", "-loglevel", "error", "-fflags", "nobuffer", ...input, "-filter_complex", graph, ...outputs], {
      stdio: ["pipe", "ignore", "pipe", ...TILES.map(() => "pipe" as const)]
    });
    this.ffmpeg = child;
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-500); });
    child.on("error", () => this.fail("NEEDS FFMPEG"));
    child.on("exit", () => this.fail(reasonFrom(stderr)));
    child.stdin?.on("error", () => {});
    TILES.forEach((_, index) => {
      const pipe = child.stdio[index + 3];
      if (isReadable(pipe)) readJpegs(pipe, (jpeg) => this.tile(index, jpeg));
    });
    if (this.kind === "jpeg") this.openJpegStream(child);
    this.firstFrame = setTimeout(() => this.fail("NO PICTURE"), FIRST_FRAME_TIMEOUT_MS);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.firstFrame);
    this.socket?.destroy();
    this.ffmpeg?.kill("SIGKILL");
  }

  private tile(index: number, jpeg: Buffer): void {
    clearTimeout(this.firstFrame);
    const uri = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    if (index < KEY_TILES.length) this.keys[index] = uri;
    else this.dials[index - KEY_TILES.length] = uri;
    this.onFrame();
  }

  /**
   * P1 and A1 printers send JPEG frames over TLS on 6000 after an 80-byte login: a fixed header,
   * then "bblp" and the access code, each in a zero-padded 32-byte field. Each frame has a 16-byte header
   * whose first bytes give its length.
   */
  private openJpegStream(child: ChildProcess): void {
    const socket = tls.connect({ host: this.printer.host, port: this.jpegPort, rejectUnauthorized: false }, () => {
      const login = Buffer.alloc(80);
      login.writeUInt32LE(0x40, 0);
      login.writeUInt32LE(0x3000, 4);
      login.write("bblp", 16, "ascii");
      login.write(this.printer.accessCode, 48, "ascii");
      socket.write(login);
    });
    this.socket = socket;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 16) {
        const size = buffer.readUInt32LE(0) & 0xffffff;
        if (buffer.length < 16 + size) break;
        const jpeg = buffer.subarray(16, 16 + size);
        buffer = buffer.subarray(16 + size);
        if (jpeg[0] === 0xff && jpeg[1] === 0xd8) child.stdin?.write(jpeg);
      }
    });
    socket.on("error", () => this.fail("NO CAMERA"));
    socket.on("close", () => this.fail("NO CAMERA"));
  }

  private fail(reason: string): void {
    if (this.stopped) return;
    this.stop();
    this.onError(reason);
  }
}

/** Splits a stream of concatenated JPEGs at their end-of-image markers. */
function readJpegs(stream: Readable, onJpeg: (jpeg: Buffer) => void): void {
  let buffer = Buffer.alloc(0);
  stream.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const start = buffer.indexOf(JPEG_START);
      if (start < 0) {
        buffer = Buffer.alloc(0);
        return;
      }
      const end = buffer.indexOf(JPEG_END, start + 2);
      if (end < 0) {
        buffer = buffer.subarray(start);
        return;
      }
      onJpeg(Buffer.from(buffer.subarray(start, end + 2)));
      buffer = buffer.subarray(end + 2);
    }
  });
}

function isReadable(value: unknown): value is Readable {
  return typeof value === "object" && value !== null && "on" in value && "read" in value;
}

/** Stream Deck starts plugins without your shell's PATH, so look where Homebrew puts ffmpeg too. */
function findFfmpeg(): string | null {
  const dirs = ["/opt/homebrew/bin", "/usr/local/bin", ...(process.env.PATH ?? "").split(delimiter)];
  return dirs.map((dir) => join(dir, "ffmpeg")).find((path) => existsSync(path)) ?? null;
}

function reasonFrom(stderr: string): string {
  if (/401|unauthor/i.test(stderr)) return "CODE REFUSED";
  if (/refused|timed out|no route/i.test(stderr)) return "LIVE VIEW OFF";
  return "NO CAMERA";
}
