/** A ZIP archive (deflate, UTF-8 names). Word files are ZIPs too. */
import { crc32, deflateRawSync } from 'node:zlib';

export function zip(files: Array<{ name: string; bytes: Buffer }>, at = new Date()): Buffer {
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = deflateRawSync(f.bytes);
    const h = Buffer.alloc(26); // shared by both headers: version needed .. extra length
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x0800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8);
    h.writeUInt32LE(crc32(f.bytes), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(f.bytes.length, 18); h.writeUInt16LE(name.length, 22);
    local.push(Buffer.from('PK\x03\x04', 'latin1'), h, name, data);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, tail, name);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}
