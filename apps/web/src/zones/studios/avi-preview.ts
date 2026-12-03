// Chromium does not decode RIFF/DIB AVI. Walk bounded chunks and display the actual uncompressed frames.
export function readAvi(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  const fail = (): never => {
    throw Error('当前宿主无法预览这种 AVI 编码');
  };
  const tag = (p: number) => String.fromCharCode(...bytes.subarray(p, p + 4));
  const word = (p: number) => view.getUint32(p, true);
  if (
    bytes.length < 12 ||
    bytes.length > 24 * 1024 * 1024 ||
    tag(0) !== 'RIFF' ||
    tag(8) !== 'AVI ' ||
    word(4) + 8 > bytes.length
  )
    fail();
  interface Chunk {
    name: string;
    data: number;
    end: number;
  }
  let seen = 0;
  function walk(start: number, end: number, visit: (c: Chunk) => void) {
    for (let p = start; p < end; ) {
      if (++seen > 120000 || p + 8 > end) fail();
      const size = word(p + 4),
        data = p + 8,
        next = data + size;
      if (next > end || next + (size % 2) > end) fail();
      visit({ name: tag(p), data, end: next });
      p = next + (size % 2);
    }
  }
  let fps = 0,
    width = 0,
    height = 0,
    topDown = false,
    stream = -1,
    streamCount = 0,
    frames: number[] = [];
  const indexMovie = (start: number, end: number, depth: number) => {
    if (depth > 4) fail();
    walk(start, end, (c) => {
      if (c.name === 'LIST' && c.end - c.data >= 4 && tag(c.data) === 'rec ')
        indexMovie(c.data + 4, c.end, depth + 1);
      if (c.name !== String(stream).padStart(2, '0') + 'db') return;
      if (c.end - c.data < Math.ceil((width * 3) / 4) * 4 * height || frames.length >= 40000) fail();
      frames.push(c.data);
    });
  };
  walk(12, 8 + word(4), (c) => {
    if (c.name !== 'LIST' || c.end - c.data < 4) return;
    if (tag(c.data) === 'hdrl')
      walk(c.data + 4, c.end, (h) => {
        if (h.name === 'avih' && h.end - h.data >= 4 && word(h.data)) fps = 1e6 / word(h.data);
        if (h.name !== 'LIST' || h.end - h.data < 4 || tag(h.data) !== 'strl') return;
        const index = streamCount++;
        let video = false;
        walk(h.data + 4, h.end, (v) => {
          if (v.name === 'strh' && v.end - v.data >= 8 && tag(v.data) === 'vids') video = true;
          if (v.name !== 'strf' || !video || stream >= 0 || v.end - v.data < 40 || word(v.data) < 40) return;
          const w = view.getInt32(v.data + 4, true),
            signed = view.getInt32(v.data + 8, true),
            bpp = view.getUint16(v.data + 14, true);
          if (
            w < 1 ||
            w > 4096 ||
            !signed ||
            Math.abs(signed) > 4096 ||
            w * Math.abs(signed) > 4194304 ||
            bpp !== 24 ||
            word(v.data + 16) !== 0
          )
            return;
          stream = index;
          width = w;
          height = Math.abs(signed);
          topDown = signed < 0;
        });
      });
    if (tag(c.data) === 'movi' && stream >= 0) indexMovie(c.data + 4, c.end, 0);
  });
  if (!frames.length || !fps || !Number.isFinite(fps)) fail();
  return {
    width,
    height,
    fps: Math.min(60, fps),
    count: frames.length,
    frame(index: number) {
      if (!Number.isInteger(index) || index < 0 || index >= frames.length) fail();
      const colors = new Uint8ClampedArray(width * height * 4),
        stride = Math.ceil((width * 3) / 4) * 4;
      for (let row = 0; row < height; row++) {
        let src = frames[index]! + (topDown ? row : height - row - 1) * stride;
        let dst = row * width * 4;
        for (let col = 0; col < width; col++, src += 3, dst += 4) {
          colors[dst] = bytes[src + 2]!;
          colors[dst + 1] = bytes[src + 1]!;
          colors[dst + 2] = bytes[src]!;
          colors[dst + 3] = 255;
        }
      }
      return colors;
    },
  };
}
