/* zip.js: make and read .zip files using what is built into the browser.
   Zip.create([{ name, data }]) -> Blob          (data is a Uint8Array)
   Zip.read(file, wanted)       -> [{ name, data }]  (wanted: optional name => true/false)
   Works with zips made by this app and by Windows' "Compress to ZIP file". */
'use strict';

const Zip = (() => {
  const MAX_UNPACKED = 1024 * 1024 * 1024; // refuse zips that unpack to more than 1 GB

  /* Checksum that the zip format uses to detect damaged files. */
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function pipe(bytes, transform) {
    const stream = new Blob([bytes]).stream().pipeThrough(transform);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* Build a block of little-endian numbers from [size in bytes, value] pairs. */
  function header(fields) {
    const out = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
    const view = new DataView(out.buffer);
    let pos = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(pos, value, true); else view.setUint32(pos, value, true);
      pos += size;
    }
    return out;
  }

  async function create(files) {
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [];
    const directory = [];
    let offset = 0;

    for (const file of files) {
      const name = new TextEncoder().encode(file.name);
      const packed = await pipe(file.data, new CompressionStream('deflate-raw'));
      // Fields shared by the entry itself and by the directory at the end.
      const common = [
        [2, 20], [2, 0x0800], [2, 8], [2, time], [2, date],
        [4, crc32(file.data)], [4, packed.length], [4, file.data.length],
        [2, name.length], [2, 0],
      ];
      parts.push(header([[4, 0x04034b50], ...common]), name, packed);
      directory.push(header([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
      offset += 30 + name.length + packed.length;
    }

    const directorySize = directory.reduce((sum, d) => sum + d.length, 0);
    const end = header([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length],
      [4, directorySize], [4, offset], [2, 0]]);
    return new Blob([...parts, ...directory, end], { type: 'application/zip' });
  }

  async function read(file, wanted = () => true) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer);

    // The directory's position is written in a record near the end of the file.
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('This is not a valid .zip file.');

    let count = view.getUint16(end + 10, true);
    let pos = view.getUint32(end + 16, true);
    // "Zip64" is a variant for large files. Bambu Studio uses it for every 3MF.
    // It keeps the real numbers in a second record and in an extra field.
    const big = at => Number(view.getBigUint64(at, true));
    if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
      const record = big(end - 12);
      if (record + 56 > bytes.length || view.getUint32(record, true) !== 0x06064b50) throw new Error('This .zip file is damaged.');
      count = big(record + 32);
      pos = big(record + 48);
    }

    const files = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) throw new Error('This .zip file is damaged.');
      const flags = view.getUint16(pos + 8, true);
      const method = view.getUint16(pos + 10, true);
      const crc = view.getUint32(pos + 16, true);
      let packedSize = view.getUint32(pos + 20, true);
      let size = view.getUint32(pos + 24, true);
      const nameLength = view.getUint16(pos + 28, true);
      let local = view.getUint32(pos + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLength)).replace(/\\/g, '/');
      const extraEnd = pos + 46 + nameLength + view.getUint16(pos + 30, true);
      for (let at = pos + 46 + nameLength; at + 4 <= extraEnd; at += 4 + view.getUint16(at + 2, true)) {
        if (view.getUint16(at, true) !== 1) continue; // 1 = the Zip64 field
        let next = at + 4;
        const real = value => { if (value !== 0xFFFFFFFF) return value; next += 8; return big(next - 8); };
        size = real(size);
        packedSize = real(packedSize);
        local = real(local);
      }
      pos = extraEnd + view.getUint16(pos + 32, true);

      if (name.endsWith('/') || !wanted(name)) continue; // folders end with a slash
      if (flags & 1) throw new Error('This .zip is password-protected.');
      total += size;
      if (total > MAX_UNPACKED) throw new Error('This .zip unpacks to more than 1 GB.');

      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const packed = bytes.subarray(start, start + packedSize);
      let data;
      if (method === 0) data = packed.slice();
      else if (method === 8) data = await pipe(packed, new DecompressionStream('deflate-raw'));
      else throw new Error('This .zip uses a compression type the app cannot read.');
      if (data.length !== size || crc32(data) !== crc) throw new Error(`"${name}" is damaged inside the .zip.`);
      files.push({ name, data });
    }
    return files;
  }

  return { create, read };
})();
