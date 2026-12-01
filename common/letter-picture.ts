// (#600) A small round picture for a name: its first letter in white on a colour picked from the name, as a PNG file.
// Slack shows each agent of the team (Max, Ada, …) with its own picture, and needs a picture at a public address, so
// the relay draws them (relay/server.ts /avatar/<name>.png). Written by hand (a letter shape per capital A–Z, the PNG
// file put together here, packed with Node's own zlib), so Superpower carries no picture package. Knows nothing about
// Superpower. Behaviour checks: proof/checks/common.ts.
import { deflateSync } from "node:zlib";

/** Each capital as 7 rows of 5 dots ("#" is ink). */
const SHAPES: Record<string, string> = {
  A: ".###.#...##...#######...##...##...#", B: "####.#...##...#####.#...##...#####.", C: ".#####....#....#....#....#.....####",
  D: "####.#...##...##...##...##...#####.", E: "######....#....####.#....#....#####", F: "######....#....####.#....#....#....",
  G: ".#####....#....#.####...##...#.####", H: "#...##...##...#######...##...##...#", I: ".###...#....#....#....#....#...###.",
  J: "..###...#....#....#....##...#.###..", K: "#...##..#.#.#..##...#.#..#..#.#...#", L: "#....#....#....#....#....#....#####",
  M: "#...###.###.#.##...##...##...##...#", N: "#...###..##.#.##..###...##...##...#", O: ".###.#...##...##...##...##...#.###.",
  P: "####.#...##...#####.#....#....#....", Q: ".###.#...##...##...##.#.##..#..##.#", R: "####.#...##...#####.#.#..#..#.#...#",
  S: ".#####....#.....###.....#....#####.", T: "#####..#....#....#....#....#....#..", U: "#...##...##...##...##...##...#.###.",
  V: "#...##...##...##...##...#.#.#...#..", W: "#...##...##...##.#.##.#.###.###...#", X: "#...##...#.#.#...#...#.#.#...##...#",
  Y: "#...##...#.#.#...#....#....#....#..", Z: "#####....#...#...#...#...#....#####",
};
/** Calm colours a name is given one of, always the same one for the same name. */
const COLOURS = [[109, 74, 255], [31, 157, 92], [217, 119, 87], [18, 100, 163], [176, 74, 255], [232, 145, 45], [74, 21, 75], [0, 122, 90]] as const;

/** The colour `name` gets: the same each time. */
export function colourOf(name: string): readonly [number, number, number] {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return COLOURS[h % COLOURS.length]!;
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

/** The picture for `name`, `size` dots square (a PNG file's bytes): a round disc in its colour, its first letter. */
export function letterPicture(name: string, size = 128): Buffer {
  const [r, g, b] = colourOf(name);
  const letter = SHAPES[(name.trim()[0] ?? "").toUpperCase()] ?? "";
  const dot = Math.floor(size / 11), left = Math.floor((size - 5 * dot) / 2), top = Math.floor((size - 7 * dot) / 2);
  const rows: Buffer[] = [];
  const mid = (size - 1) / 2, radius = size / 2;
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - mid, y - mid);
      const cover = Math.max(0, Math.min(1, radius - d));
      const cx = Math.floor((x - left) / dot), cy = Math.floor((y - top) / dot);
      const ink = x >= left && y >= top && cx < 5 && cy < 7 && letter[cy * 5 + cx] === "#";
      const at = 1 + x * 4;
      row[at] = ink ? 255 : r; row[at + 1] = ink ? 255 : g; row[at + 2] = ink ? 255 : b; row[at + 3] = Math.round(cover * 255);
    }
    rows.push(row);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6; head[10] = 0; head[11] = 0; head[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
