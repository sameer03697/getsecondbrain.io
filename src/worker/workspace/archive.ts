interface ArchiveFile {
  path: string;
  body: string;
}

const encoder = new TextEncoder();
const utf8 = 1 << 11;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

/** Streams a ZIP of uncompressed UTF-8 files, holding only one file body and the directory in memory. */
export function zipFiles(files: Iterable<ArchiveFile>): ReadableStream<Uint8Array> {
  const chunks = zipChunks(files);
  return new ReadableStream({
    pull(controller) {
      const chunk = chunks.next();
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel() {
      chunks.return();
    },
  });
}

function* zipChunks(files: Iterable<ArchiveFile>): Generator<Uint8Array, void> {
  const directory: Uint8Array[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const body = encoder.encode(file.body);
    const crc = crc32(body);
    if (directory.length === 0xffff || offset + 30 + name.length + body.length > 0xffffffff) throw new Error("Archive is too large");

    const local = new Uint8Array(30 + name.length);
    const entry = new DataView(local.buffer);
    entry.setUint32(0, 0x04034b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, utf8, true);
    entry.setUint16(12, 33, true); // January 1, 1980, the minimum ZIP date.
    entry.setUint32(14, crc, true);
    entry.setUint32(18, body.length, true);
    entry.setUint32(22, body.length, true);
    entry.setUint16(26, name.length, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const record = new DataView(central.buffer);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    central.set(local.subarray(4, 28), 6); // Shared version, flags, dates, CRC, sizes and name length.
    record.setUint32(42, offset, true);
    central.set(name, 46);
    directory.push(central);
    directorySize += central.length;
    offset += local.length + body.length;

    yield local;
    if (body.length) yield body;
  }

  if (offset + directorySize > 0xffffffff) throw new Error("Archive is too large");
  yield* directory;
  const end = new Uint8Array(22);
  const footer = new DataView(end.buffer);
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, directory.length, true);
  footer.setUint16(10, directory.length, true);
  footer.setUint32(12, directorySize, true);
  footer.setUint32(16, offset, true);
  yield end;
}
