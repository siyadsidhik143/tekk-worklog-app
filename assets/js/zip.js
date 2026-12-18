/**
 * zip.js — minimal, dependency-free ZIP support (works offline).
 *
 *   create(entries)   → Blob   Writes an uncompressed ("stored") ZIP. Files are already
 *                               compressed (images, PDF, Office) or small, so storing is
 *                               fast and avoids holding everything in memory at once.
 *   list(blob)        → [{ name, size, compressedSize, method, offset, dir }]
 *   extract(blob, e)  → Blob   Stored entries always; deflated entries where the browser
 *                               supports DecompressionStream('deflate-raw').
 * Reads use Blob.slice, so large archives are never loaded fully into memory.
 * ZIP64 (archives/entries over 4 GB) is not supported.
 */
OWT.zip = (() => {
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes, crc = 0xffffffff) {
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return crc;
  }

  function dosDateTime(d = new Date()) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
  }

  /** entries: [{ name, data: Blob | string | Uint8Array, date? }] */
  async function create(entries, onProgress) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const blob = e.data instanceof Blob ? e.data : new Blob([e.data]);
      const name = enc.encode(e.name);
      // CRC is computed in chunks so big files don't need one huge buffer.
      let crc = 0xffffffff;
      const CHUNK = 8 * 1024 * 1024;
      for (let pos = 0; pos < blob.size; pos += CHUNK) {
        crc = crc32(new Uint8Array(await blob.slice(pos, pos + CHUNK).arrayBuffer()), crc);
      }
      crc = (crc ^ 0xffffffff) >>> 0;
      const { time, date } = dosDateTime(e.date || new Date());
      const size = blob.size;

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
      local.setUint16(10, time, true); local.setUint16(12, date, true);
      local.setUint32(14, crc, true); local.setUint32(18, size, true); local.setUint32(22, size, true);
      local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      parts.push(local.buffer, name, blob);

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true);
      cd.setUint16(12, time, true); cd.setUint16(14, date, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, size, true); cd.setUint32(24, size, true);
      cd.setUint16(28, name.length, true);
      cd.setUint32(42, offset, true);
      central.push(cd.buffer, name);

      offset += 30 + name.length + size;
      if (offset > 0xffffffff) throw new Error('The archive would exceed 4 GB, which is not supported.');
      if (onProgress) onProgress(i + 1, entries.length);
    }
    const cdSize = central.reduce((a, p) => a + (p.byteLength ?? p.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }

  async function bytes(blob, start, end) { return new Uint8Array(await blob.slice(start, end).arrayBuffer()); }

  async function list(blob) {
    const tailLen = Math.min(blob.size, 22 + 0xffff);
    const tail = await bytes(blob, blob.size - tailLen, blob.size);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This is not a valid ZIP archive.');
    const dv = new DataView(tail.buffer, tail.byteOffset + eocd);
    const count = dv.getUint16(10, true);
    const cdSize = dv.getUint32(12, true);
    const cdOffset = dv.getUint32(16, true);
    if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('ZIP64 archives are not supported.');
    const cd = await bytes(blob, cdOffset, cdOffset + cdSize);
    const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const out = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) break;
      const flags = v.getUint16(p + 8, true);
      const nameLen = v.getUint16(p + 28, true);
      const extraLen = v.getUint16(p + 30, true);
      const commentLen = v.getUint16(p + 32, true);
      const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
      const name = (flags & 0x0800) ? new TextDecoder().decode(nameBytes) : Array.from(nameBytes, (b) => String.fromCharCode(b)).join('');
      out.push({
        name, method: v.getUint16(p + 10, true), compressedSize: v.getUint32(p + 20, true),
        size: v.getUint32(p + 24, true), offset: v.getUint32(p + 42, true), dir: name.endsWith('/'),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  async function extract(blob, entry, type = '') {
    const head = new DataView((await bytes(blob, entry.offset, entry.offset + 30)).buffer);
    if (head.getUint32(0, true) !== 0x04034b50) throw new Error('Corrupt ZIP entry.');
    const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = blob.slice(start, start + entry.compressedSize);
    if (entry.method === 0) return new Blob([data], { type });
    if (entry.method === 8 && typeof DecompressionStream !== 'undefined') {
      const stream = data.stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Blob([await new Response(stream).arrayBuffer()], { type });
    }
    throw new Error('This ZIP entry uses an unsupported compression method.');
  }

  return { create, list, extract, crc32 };
})();
