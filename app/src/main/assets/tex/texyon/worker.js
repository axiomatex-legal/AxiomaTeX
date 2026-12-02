// node_modules/fflate/esm/browser.js
var u8 = Uint8Array;
var u16 = Uint16Array;
var i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = function(eb, start) {
  var b = new u16(31);
  for (var i2 = 0; i2 < 31; ++i2) {
    b[i2] = start += 1 << eb[i2 - 1];
  }
  var r = new i32(b[30]);
  for (var i2 = 1; i2 < 30; ++i2) {
    for (var j = b[i2]; j < b[i2 + 1]; ++j) {
      r[j] = j - b[i2] << 5 | i2;
    }
  }
  return { b, r };
};
var _a = freb(fleb, 2);
var fl = _a.b;
var revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
var fd = _b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (i = 0; i < 32768; ++i) {
  x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var x;
var i;
var hMap = (function(cd, mb, r) {
  var s = cd.length;
  var i2 = 0;
  var l = new u16(mb);
  for (; i2 < s; ++i2) {
    if (cd[i2])
      ++l[cd[i2] - 1];
  }
  var le = new u16(mb);
  for (i2 = 1; i2 < mb; ++i2) {
    le[i2] = le[i2 - 1] + l[i2 - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        var sv = i2 << 4 | cd[i2];
        var r_1 = mb - cd[i2];
        var v = le[cd[i2] - 1]++ << r_1;
        for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
          co[rev[v] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i2 = 0; i2 < s; ++i2) {
      if (cd[i2]) {
        co[i2] = rev[le[cd[i2] - 1]++] >> 15 - cd[i2];
      }
    }
  }
  return co;
});
var flt = new u8(288);
for (i = 0; i < 144; ++i)
  flt[i] = 8;
var i;
for (i = 144; i < 256; ++i)
  flt[i] = 9;
var i;
for (i = 256; i < 280; ++i)
  flt[i] = 7;
var i;
for (i = 280; i < 288; ++i)
  flt[i] = 8;
var i;
var fdt = new u8(32);
for (i = 0; i < 32; ++i)
  fdt[i] = 5;
var i;
var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
var max = function(a) {
  var m = a[0];
  for (var i2 = 1; i2 < a.length; ++i2) {
    if (a[i2] > m)
      m = a[i2];
  }
  return m;
};
var bits = function(d, p, m) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
};
var bits16 = function(d, p) {
  var o = p / 8 | 0;
  return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
};
var shft = function(p) {
  return (p + 7) / 8 | 0;
};
var slc = function(v, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  return new u8(v.subarray(s, e));
};
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  // determined by compression function
  "no callback",
  "invalid UTF-8 data",
  "extra field too long",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data"
  // determined by unknown compression method
];
var err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
};
var inflt = function(dat, st, buf, dict) {
  var sl = dat.length, dl = dict ? dict.length : 0;
  if (!sl || st.f && !st.l)
    return buf || new u8(0);
  var noBuf = !buf;
  var resize = noBuf || st.i != 2;
  var noSt = st.i;
  if (noBuf)
    buf = new u8(sl * 3);
  var cbuf = function(l2) {
    var bl = buf.length;
    if (l2 > bl) {
      var nbuf = new u8(Math.max(bl * 2, l2));
      nbuf.set(buf);
      buf = nbuf;
    }
  };
  var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
  var tbts = sl * 8;
  do {
    if (!lm) {
      final = bits(dat, pos, 1);
      var type = bits(dat, pos + 1, 3);
      pos += 3;
      if (!type) {
        var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
        if (t > sl) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + l);
        buf.set(dat.subarray(s, t), bt);
        st.b = bt += l, st.p = pos = t * 8, st.f = final;
        continue;
      } else if (type == 1)
        lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
      else if (type == 2) {
        var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
        var tl = hLit + bits(dat, pos + 5, 31) + 1;
        pos += 14;
        var ldt = new u8(tl);
        var clt = new u8(19);
        for (var i2 = 0; i2 < hcLen; ++i2) {
          clt[clim[i2]] = bits(dat, pos + i2 * 3, 7);
        }
        pos += hcLen * 3;
        var clb = max(clt), clbmsk = (1 << clb) - 1;
        var clm = hMap(clt, clb, 1);
        for (var i2 = 0; i2 < tl; ) {
          var r = clm[bits(dat, pos, clbmsk)];
          pos += r & 15;
          var s = r >> 4;
          if (s < 16) {
            ldt[i2++] = s;
          } else {
            var c = 0, n = 0;
            if (s == 16)
              n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i2 - 1];
            else if (s == 17)
              n = 3 + bits(dat, pos, 7), pos += 3;
            else if (s == 18)
              n = 11 + bits(dat, pos, 127), pos += 7;
            while (n--)
              ldt[i2++] = c;
          }
        }
        var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
        lbt = max(lt);
        dbt = max(dt);
        lm = hMap(lt, lbt, 1);
        dm = hMap(dt, dbt, 1);
      } else
        err(1);
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
    }
    if (resize)
      cbuf(bt + 131072);
    var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
    var lpos = pos;
    for (; ; lpos = pos) {
      var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
      pos += c & 15;
      if (pos > tbts) {
        if (noSt)
          err(0);
        break;
      }
      if (!c)
        err(2);
      if (sym < 256)
        buf[bt++] = sym;
      else if (sym == 256) {
        lpos = pos, lm = null;
        break;
      } else {
        var add = sym - 254;
        if (sym > 264) {
          var i2 = sym - 257, b = fleb[i2];
          add = bits(dat, pos, (1 << b) - 1) + fl[i2];
          pos += b;
        }
        var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
        if (!d)
          err(3);
        pos += d & 15;
        var dt = fd[dsym];
        if (dsym > 3) {
          var b = fdeb[dsym];
          dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
        }
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (resize)
          cbuf(bt + 131072);
        var end = bt + add;
        if (bt < dt) {
          var shift = dl - dt, dend = Math.min(dt, end);
          if (shift + bt < 0)
            err(3);
          for (; bt < dend; ++bt)
            buf[bt] = dict[shift + bt];
        }
        for (; bt < end; ++bt)
          buf[bt] = buf[bt - dt];
      }
    }
    st.l = lm, st.p = lpos, st.b = bt, st.f = final;
    if (lm)
      final = 1, st.m = lbt, st.d = dm, st.n = dbt;
  } while (!final);
  return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
};
var et = /* @__PURE__ */ new u8(0);
var gzs = function(d) {
  if (d[0] != 31 || d[1] != 139 || d[2] != 8)
    err(6, "invalid gzip data");
  var flg = d[3];
  var st = 10;
  if (flg & 4)
    st += (d[10] | d[11] << 8) + 2;
  for (var zs = (flg >> 3 & 1) + (flg >> 4 & 1); zs > 0; zs -= !d[st++])
    ;
  return st + (flg & 2);
};
var gzl = function(d) {
  var l = d.length;
  return (d[l - 4] | d[l - 3] << 8 | d[l - 2] << 16 | d[l - 1] << 24) >>> 0;
};
function gunzipSync(data, opts) {
  var st = gzs(data);
  if (st + 8 > data.length)
    err(6, "invalid gzip data");
  return inflt(data.subarray(st, -8), { i: 2 }, opts && opts.out || new u8(gzl(data)), opts && opts.dictionary);
}
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}

// src/cache.ts
var CACHE_PREFIX = "texyon-assets-";
var CACHE_NAME = `${CACHE_PREFIX}v1`;
var KEY_ORIGIN = "https://texyon.invalid/";
var AssetCache = class _AssetCache {
  #cache;
  constructor(cache) {
    this.#cache = cache;
  }
  /** Open the cache and drop older versions, or return null without usable storage. */
  static async open(storage) {
    if (!storage) return null;
    try {
      const cache = await storage.open(CACHE_NAME);
      const stale = (await storage.keys()).filter(
        (name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME
      );
      await Promise.all(stale.map((name) => storage.delete(name)));
      return new _AssetCache(cache);
    } catch {
      return null;
    }
  }
  /** Fetch `url`, answering from the cache when the server confirms it is current. */
  async revalidating(url) {
    const key = `${KEY_ORIGIN}url/${encodeURIComponent(url)}`;
    const cached = await this.#read(key);
    const conditional = {};
    const etag = cached?.headers.get("etag");
    const modified = cached?.headers.get("last-modified");
    if (etag) conditional["if-none-match"] = etag;
    else if (modified) conditional["if-modified-since"] = modified;
    let response;
    try {
      response = await fetch(url, { headers: conditional });
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
    if (response.status === 304 && cached && Object.keys(conditional).length > 0) return cached;
    if (!response.ok) return cached ?? response;
    await this.#write(key, response.clone());
    return response;
  }
  /** Store a file read out of `bundle`, which never changes under its URL. */
  async remember(bundle2, name, bytes) {
    await this.#write(this.#bundlePrefix(bundle2) + encodeURIComponent(name), new Response(bytes.slice()));
  }
  /** Every file stored for `bundle`, by name. */
  async restore(bundle2) {
    const prefix = this.#bundlePrefix(bundle2);
    const found = /* @__PURE__ */ new Map();
    let keys;
    try {
      keys = await this.#cache.keys();
    } catch {
      return found;
    }
    await Promise.all(
      keys.filter((key) => key.url.startsWith(prefix)).map(async (key) => {
        const response = await this.#read(key.url);
        if (!response) return;
        found.set(decodeURIComponent(key.url.slice(prefix.length)), new Uint8Array(await response.arrayBuffer()));
      })
    );
    return found;
  }
  #bundlePrefix(bundle2) {
    return `${KEY_ORIGIN}bundle/${encodeURIComponent(bundle2)}/`;
  }
  async #read(key) {
    try {
      return await this.#cache.match(key);
    } catch {
      return void 0;
    }
  }
  async #write(key, response) {
    try {
      await this.#cache.put(key, response);
    } catch {
    }
  }
};

// src/wasi.ts
var Wasi = class {
  /** The `wasi_snapshot_preview1` import object. */
  imports;
  #memory = null;
  #decoder = new TextDecoder();
  constructor(onOutput) {
    const view = () => new DataView(this.#bound().buffer);
    const bytes = () => new Uint8Array(this.#bound().buffer);
    const zeroCounts = (count, size) => {
      view().setUint32(count, 0, true);
      view().setUint32(size, 0, true);
      return 0 /* Success */;
    };
    const notcapable = () => 76 /* Notcapable */;
    const badf = () => 8 /* Badf */;
    const success = () => 0 /* Success */;
    this.imports = {
      fd_write: (fd2, iovs, count, written) => {
        const parts = [];
        for (let i2 = 0; i2 < count; i2++) {
          const ptr = view().getUint32(iovs + i2 * 8, true);
          const len = view().getUint32(iovs + i2 * 8 + 4, true);
          parts.push(bytes().slice(ptr, ptr + len));
        }
        const chunk = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        let at = 0;
        for (const part of parts) {
          chunk.set(part, at);
          at += part.length;
        }
        if (fd2 === 1 || fd2 === 2) {
          const text = this.#decoder.decode(chunk);
          if (text.length > 0) onOutput(fd2 === 1 ? "stdout" : "stderr", text);
        } else if (fd2 !== 0) {
          return 8 /* Badf */;
        }
        view().setUint32(written, chunk.length, true);
        return 0 /* Success */;
      },
      fd_read: (_fd, _iovs, _count, read) => {
        view().setUint32(read, 0, true);
        return 0 /* Success */;
      },
      fd_fdstat_get: (_fd, stat) => {
        const v = view();
        v.setUint8(stat, 2);
        v.setUint16(stat + 2, 0, true);
        v.setBigUint64(stat + 8, 0n, true);
        v.setBigUint64(stat + 16, 0n, true);
        return 0 /* Success */;
      },
      fd_fdstat_set_flags: success,
      fd_advise: success,
      environ_sizes_get: zeroCounts,
      environ_get: success,
      args_sizes_get: zeroCounts,
      args_get: success,
      clock_time_get: (id, _precision, out) => {
        const nanos = id === 1 /* Monotonic */ ? BigInt(Math.round(performance.now() * 1e6)) : 0n;
        view().setBigUint64(out, nanos, true);
        return 0 /* Success */;
      },
      clock_res_get: (_id, out) => {
        view().setBigUint64(out, 1000000n, true);
        return 0 /* Success */;
      },
      random_get: (ptr, len) => {
        const target = bytes().subarray(ptr, ptr + len);
        for (let i2 = 0; i2 < target.length; i2 += 65536) {
          crypto.getRandomValues(target.subarray(i2, i2 + 65536));
        }
        return 0 /* Success */;
      },
      proc_exit: (code) => {
        throw new WasiExit(code);
      },
      sched_yield: success,
      poll_oneoff: () => 52 /* Nosys */,
      fd_close: badf,
      fd_seek: badf,
      fd_tell: badf,
      fd_sync: badf,
      fd_datasync: badf,
      fd_readdir: badf,
      fd_pread: badf,
      fd_pwrite: badf,
      fd_allocate: badf,
      fd_renumber: badf,
      fd_filestat_get: badf,
      fd_filestat_set_size: badf,
      fd_filestat_set_times: badf,
      fd_prestat_get: badf,
      fd_prestat_dir_name: badf,
      sock_accept: badf,
      sock_recv: badf,
      sock_send: badf,
      sock_shutdown: badf,
      path_open: notcapable,
      path_filestat_get: notcapable,
      path_filestat_set_times: notcapable,
      path_create_directory: notcapable,
      path_remove_directory: notcapable,
      path_unlink_file: notcapable,
      path_rename: notcapable,
      path_link: notcapable,
      path_readlink: notcapable,
      path_symlink: notcapable
    };
  }
  /** Bind to the instantiated module's memory. */
  bind(memory) {
    this.#memory = memory;
  }
  #bound() {
    if (!this.#memory) throw new Error("the WASI shim was used before bind()");
    return this.#memory;
  }
};
var WasiExit = class extends Error {
  constructor(code) {
    super(`the engine exited with status ${code}`);
    this.name = "WasiExit";
  }
};

// src/engine.ts
var encoder = new TextEncoder();
var decoder = new TextDecoder();
var Engine = class _Engine {
  exports;
  constructor(exports) {
    this.exports = exports;
  }
  /** Instantiate the module with `host`'s imports. `instantiate` fetches and compiles it. */
  static async start(instantiate, host) {
    let engine2 = null;
    const bound = () => {
      if (!engine2) throw new Error("the module called its host before it was instantiated");
      return engine2;
    };
    const wasi = new Wasi((stream, text) => {
      if (host.output) host.output(stream, text);
      else host.log(stream === "stderr" ? "error" : "note", text);
    });
    const imports = {
      wasi_snapshot_preview1: wasi.imports,
      env: {
        texyon_host_read_file: (namePtr, nameLen, outPtr, outLen) => bound().#answer(host.readFile(bound().#string(namePtr, nameLen)), outPtr, outLen),
        texyon_host_read_source: (namePtr, nameLen, outPtr, outLen) => {
          const text = host.readSource(bound().#string(namePtr, nameLen));
          return bound().#answer(text == null ? null : encoder.encode(text), outPtr, outLen);
        },
        texyon_host_log: (kind, msgPtr, msgLen) => host.log(kind === 2 ? "error" : kind === 1 ? "warning" : "note", bound().#string(msgPtr, msgLen))
      }
    };
    const instance = await instantiate(imports);
    engine2 = new _Engine(instance.exports);
    wasi.bind(engine2.exports.memory);
    engine2.exports._initialize?.();
    return engine2;
  }
  /** Copy `bytes` into linear memory, for the module to take over. */
  intoModule(bytes) {
    const ptr = this.exports.texyon_wasm_alloc(bytes.length);
    if (ptr === 0 && bytes.length > 0) throw new Error("the engine is out of memory");
    new Uint8Array(this.exports.memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, len: bytes.length };
  }
  /** Copy bytes out of linear memory and free them there. */
  take({ ptr, len }) {
    const bytes = new Uint8Array(this.exports.memory.buffer, ptr, len).slice();
    this.exports.texyon_wasm_free(ptr, len);
    return bytes;
  }
  /** Send one JSON request and return the parsed response. Its buffers are the caller's to take. */
  call(request) {
    const input = this.intoModule(encoder.encode(JSON.stringify(request)));
    const out = this.exports.texyon_wasm_alloc(8);
    try {
      if (this.exports.texyon_request(input.ptr, input.len, out, out + 4) !== 0) {
        throw new Error("the engine could not produce a response");
      }
      const view = new DataView(this.exports.memory.buffer);
      const reply = this.take({ ptr: view.getUint32(out, true), len: view.getUint32(out + 4, true) });
      return JSON.parse(decoder.decode(reply));
    } finally {
      this.exports.texyon_wasm_free(out, 8);
      this.exports.texyon_wasm_free(input.ptr, input.len);
    }
  }
  /** The profile counters as a `.profraw` file, or null for a module that does not count. */
  profile() {
    if (!this.exports.texyon_pgo_profile) return null;
    const out = this.exports.texyon_wasm_alloc(8);
    try {
      if (this.exports.texyon_pgo_profile(out, out + 4) !== 0) return null;
      const view = new DataView(this.exports.memory.buffer);
      return this.take({ ptr: view.getUint32(out, true), len: view.getUint32(out + 4, true) });
    } finally {
      this.exports.texyon_wasm_free(out, 8);
    }
  }
  #answer(bytes, outPtr, outLen) {
    if (!bytes) return 1;
    const buffer = this.intoModule(bytes);
    const view = new DataView(this.exports.memory.buffer);
    view.setUint32(outPtr, buffer.ptr, true);
    view.setUint32(outLen, buffer.len, true);
    return 0;
  }
  #string(ptr, len) {
    return decoder.decode(new Uint8Array(this.exports.memory.buffer, ptr, len));
  }
};

// src/splice.ts
function applyEdit(text, edit) {
  return text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
}

// src/tar.ts
var BLOCK = 512;
var TarError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "TarError";
  }
};
function field(header, start, length) {
  const bytes = header.subarray(start, start + length);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end));
}
function isZero(block) {
  return block.every((byte) => byte === 0);
}
function untar(bytes) {
  const files = /* @__PURE__ */ new Map();
  let offset = 0;
  while (offset + BLOCK <= bytes.length) {
    const header = bytes.subarray(offset, offset + BLOCK);
    if (isZero(header)) return files;
    if (field(header, 257, 5) !== "ustar") {
      throw new TarError(`no ustar header at byte ${offset}`);
    }
    const prefix = field(header, 345, 155);
    const name = prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100);
    const size = parseInt(field(header, 124, 12).trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new TarError(`${name} has an unreadable size`);
    }
    const start = offset + BLOCK;
    if (start + size > bytes.length) throw new TarError(`${name} is truncated`);
    const type = String.fromCharCode(header[156]);
    if (type === "0" || type === "\0") files.set(name, bytes.subarray(start, start + size));
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new TarError("the archive has no end marker");
}
async function inflate(bytes) {
  if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// src/ttb.ts
var TTB_HEADER_BYTES = 66;
var MAGIC = "tectonicbundle";
function parseTtbHeader(bytes) {
  if (bytes.length < TTB_HEADER_BYTES) {
    throw new Error(`a ttb header is ${TTB_HEADER_BYTES} bytes; got ${bytes.length}`);
  }
  for (let i2 = 0; i2 < MAGIC.length; i2++) {
    if (bytes[i2] !== MAGIC.charCodeAt(i2)) {
      throw new Error("not a ttb bundle: the magic bytes are wrong");
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(14, true);
  if (version !== 1) {
    throw new Error(`ttb version ${version} is not supported; only version 1 is`);
  }
  const offset = view.getBigUint64(18, true);
  if (offset > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("the bundle index offset does not fit in a number");
  }
  return {
    indexOffset: Number(offset),
    indexGzLength: view.getUint32(26, true),
    indexRealLength: view.getUint32(30, true)
  };
}
var TtbIndex = class _TtbIndex {
  #byBasename = /* @__PURE__ */ new Map();
  #search = [];
  #resolved = /* @__PURE__ */ new Map();
  #size = 0;
  /** Parse the decompressed index text. */
  static parse(text) {
    const index = new _TtbIndex();
    const searchOrders = /* @__PURE__ */ new Map();
    let defaultSearch = "";
    let section = "";
    let sectionArg = "";
    for (const line of text.split("\n")) {
      if (line === "") continue;
      if (line.startsWith("[") && line.endsWith("]")) {
        const name = line.slice(1, -1);
        const colon = name.indexOf(":");
        section = colon === -1 ? name : name.slice(0, colon);
        sectionArg = colon === -1 ? "" : name.slice(colon + 1);
        continue;
      }
      switch (section) {
        case "DEFAULTSEARCH":
          defaultSearch = line;
          break;
        case "SEARCH": {
          let rules = searchOrders.get(sectionArg);
          if (!rules) {
            rules = [];
            searchOrders.set(sectionArg, rules);
          }
          rules.push(line);
          break;
        }
        case "FILELIST": {
          const entry = parseFileLine(line);
          if (entry === null) continue;
          const basename = entry.path.slice(entry.path.lastIndexOf("/") + 1);
          let list = index.#byBasename.get(basename);
          if (!list) {
            list = [];
            index.#byBasename.set(basename, list);
          }
          list.push(entry);
          index.#size++;
          break;
        }
      }
    }
    const search = searchOrders.get(defaultSearch);
    if (!search) {
      throw new Error(`the bundle index names no [SEARCH:${defaultSearch}] section`);
    }
    index.#search = search;
    return index;
  }
  /** How many files the bundle holds. */
  get size() {
    return this.#size;
  }
  /**
   * The file a name means. A bare name goes through the search rules, the first
   * rule with a match winning and the alphabetically first path among ties. A
   * relative path must match the tail of exactly one entry.
   */
  resolve(name) {
    const cached = this.#resolved.get(name);
    if (cached !== void 0) return cached;
    const found = this.#find(name);
    this.#resolved.set(name, found);
    return found;
  }
  #find(name) {
    if (name.startsWith("/")) return null;
    const basename = name.slice(name.lastIndexOf("/") + 1);
    const candidates = this.#byBasename.get(basename);
    if (!candidates) return null;
    if (basename !== name) {
      let matching = null;
      for (const entry of candidates) {
        if (entry.path.endsWith(name)) {
          if (matching !== null) return null;
          matching = entry;
        }
      }
      return matching?.location ?? null;
    }
    for (const rule of this.#search) {
      const bare = rule.slice(1);
      const picked = [];
      for (const entry of candidates) {
        if (bare.endsWith("//")) {
          if (entry.path.startsWith(bare.slice(0, -1))) picked.push(entry);
        } else if (entry.path.slice(0, entry.path.length - name.length) === bare) {
          picked.push(entry);
        }
      }
      if (picked.length > 0) {
        picked.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        return picked[0].location;
      }
    }
    return null;
  }
};
function parseFileLine(line) {
  const first = line.indexOf(" ");
  const second = line.indexOf(" ", first + 1);
  const third = line.indexOf(" ", second + 1);
  const fourth = line.indexOf(" ", third + 1);
  if (first < 0 || second < 0 || third < 0 || fourth < 0) return null;
  const offset = Number(line.slice(0, first));
  const gzLength = Number(line.slice(first + 1, second));
  const realLength = Number(line.slice(second + 1, third));
  const path = line.slice(fourth + 1);
  if (!Number.isFinite(offset) || !Number.isFinite(gzLength) || !Number.isFinite(realLength)) {
    return null;
  }
  if (path === "") return null;
  return { path, location: { offset, gzLength, realLength } };
}

// src/worker.ts
var ATTEMPTS = 3;
var decoder2 = new TextDecoder();
var engine = null;
var options = null;
var format = "";
var assets = null;
var resident = /* @__PURE__ */ new Map();
var missing = /* @__PURE__ */ new Set();
var unsaved = /* @__PURE__ */ new Map();
var projectResources = /* @__PURE__ */ new Map();
var projectSources = /* @__PURE__ */ new Map();
var bundle = null;
var bundleState = "none";
var missedAwaitingIndex = false;
var restartPending = false;
var compiledSinceOpen = false;
var rasterScale;
function wasm() {
  if (!engine) throw new Error("the engine is not running");
  return engine;
}
function post(message, transfer = []) {
  self.postMessage(message, transfer);
}
function log(level, message) {
  post({ kind: "log", line: { level, message } });
}
function fetchRangeSync(url, { offset, gzLength }) {
  const request = new XMLHttpRequest();
  request.open("GET", url, false);
  request.responseType = "arraybuffer";
  request.setRequestHeader("Range", `bytes=${offset}-${offset + gzLength - 1}`);
  try {
    request.send();
  } catch {
    return null;
  }
  if (request.status !== 206) return null;
  const body = request.response;
  return body ? new Uint8Array(body) : null;
}
async function fetchRange(url, offset, length) {
  const response = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new Error(`expected 206 for a range request, got HTTP ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}
function projectResource(name) {
  let path = name.startsWith("/doc/") ? name.slice("/doc/".length) : name;
  while (path.startsWith("./")) path = path.slice(2);
  return projectResources.get(path);
}
function readFile(name) {
  const hit = projectResource(name) ?? resident.get(name);
  if (hit) return hit;
  if (missing.has(name)) return null;
  const at = bundle?.resolve(name);
  if (!at) {
    if (bundleState === "pending") missedAwaitingIndex = true;
    missing.add(name);
    return null;
  }
  const bytes = fromBundle(name, at);
  if (bytes) resident.set(name, bytes);
  return bytes;
}
function fromBundle(name, at) {
  const url = options?.bundleUrl;
  if (!url) return null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const compressed = fetchRangeSync(url, at);
    if (compressed?.length !== at.gzLength) continue;
    try {
      const bytes = gunzipSync(compressed);
      if (bytes.length === at.realLength) {
        unsaved.set(name, bytes);
        return bytes;
      }
    } catch {
    }
  }
  log("error", `could not read ${name} from the bundle, it will be retried`);
  return null;
}
async function indexBundle(url) {
  post({ kind: "progress", progress: { phase: "indexing-bundle" } });
  try {
    const header = parseTtbHeader(await fetchRange(url, 0, TTB_HEADER_BYTES));
    const compressed = await fetchRange(url, header.indexOffset, header.indexGzLength);
    bundle = TtbIndex.parse(decoder2.decode(gunzipSync(compressed)));
    bundleState = "ready";
    missing.clear();
    log("note", `bundle ready: ${bundle.size.toLocaleString()} files available on demand`);
  } catch (error) {
    bundleState = "failed";
    log("error", `could not load the bundle index from ${url} (${errorMessage(error)}), only the pack is available`);
  }
  if (missedAwaitingIndex) {
    missedAwaitingIndex = false;
    if (compiledSinceOpen) restartPending = true;
    post({ kind: "recompile" });
  }
  post({ kind: "progress", progress: { phase: "ready" } });
}
async function flushUnsaved() {
  if (!assets || !options?.bundleUrl || unsaved.size === 0) return;
  const pending = [...unsaved];
  unsaved.clear();
  for (const [name, bytes] of pending) await assets.remember(options.bundleUrl, name, bytes);
}
function call(request) {
  return wasm().call(request);
}
function wallClock() {
  const now = /* @__PURE__ */ new Date();
  return Math.floor(now.getTime() / 1e3) - now.getTimezoneOffset() * 60;
}
function openSession() {
  const { primary, raster } = options;
  const opened = call({ op: "open", format, primary, raster, buildDate: wallClock() });
  if (opened.status === "error") throw new Error(opened.message);
  restartPending = false;
  compiledSinceOpen = false;
}
async function init(opts) {
  options = opts;
  if (opts.bundleUrl) bundleState = "pending";
  assets = await AssetCache.open(typeof caches === "undefined" ? void 0 : caches);
  post({ kind: "progress", progress: { phase: "fetching-module" } });
  const source = assets ? await assets.revalidating(opts.moduleUrl) : await fetch(opts.moduleUrl);
  if (!source.ok) throw new Error(`could not fetch ${opts.moduleUrl}: HTTP ${source.status}`);
  post({ kind: "progress", progress: { phase: "instantiating" } });
  engine = await Engine.start(
    async (imports) => (await WebAssembly.instantiateStreaming(source, imports).catch(
      // Servers that do not send application/wasm.
      async () => WebAssembly.instantiate(await (await fetch(opts.moduleUrl)).arrayBuffer(), imports)
    )).instance,
    {
      readFile,
      readSource: (path) => projectSources.get(path)?.text,
      log
    }
  );
  format = await loadPack(opts.packUrl);
  if (assets && opts.bundleUrl) {
    for (const [name, bytes] of await assets.restore(opts.bundleUrl)) {
      if (!resident.has(name)) resident.set(name, bytes);
    }
  }
  openSession();
  post({ kind: "progress", progress: { phase: "ready" } });
  if (opts.bundleUrl) void indexBundle(opts.bundleUrl);
}
async function loadPack(url) {
  const response = assets ? await assets.revalidating(url) : await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`could not fetch the support pack at ${url}: HTTP ${response.status}`);
  }
  const total = Number(response.headers.get("content-length")) || void 0;
  const chunks = [];
  let loaded = 0;
  post({ kind: "progress", progress: { phase: "fetching-pack", loaded, total } });
  const reader = response.body.getReader();
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    post({ kind: "progress", progress: { phase: "fetching-pack", loaded, total } });
  }
  const archive = new Uint8Array(loaded);
  let at = 0;
  for (const chunk of chunks) {
    archive.set(chunk, at);
    at += chunk.length;
  }
  let files;
  try {
    files = untar(await inflate(archive));
  } catch (error) {
    throw new Error(`${url} is not a TeXyoN support pack (${errorMessage(error)})`);
  }
  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) throw new Error(`the support pack at ${url} has no manifest`);
  const manifest = JSON.parse(decoder2.decode(manifestBytes));
  for (const [name, size] of Object.entries(manifest.files)) {
    const bytes = files.get(name);
    if (bytes?.length !== size) throw new Error(`the support pack at ${url} is missing ${name}`);
    resident.set(name, bytes);
  }
  return manifest.format;
}
async function takeRasters(raw, scale) {
  const { exports } = wasm();
  const pending = raw.map(({ index, ptr, len }) => {
    const header = new DataView(exports.memory.buffer, ptr, 8);
    const pixels = new Uint8ClampedArray(exports.memory.buffer, ptr + 8, len - 8);
    const bitmap = createImageBitmap(
      new ImageData(pixels, header.getUint32(0, true), header.getUint32(4, true))
    );
    exports.texyon_wasm_free(ptr, len);
    return { index, bitmap };
  });
  return Promise.all(pending.map(async ({ index, bitmap }) => ({ index, scale, bitmap: await bitmap })));
}
function collect(report, elapsedMs, rasters) {
  const pages = report.pages.map(({ index, ptr, len }) => ({
    index,
    svg: decoder2.decode(wasm().take({ ptr, len }))
  }));
  return {
    published: report.published,
    pages,
    rasters,
    changed: report.changed,
    removed: report.removed,
    pageSizes: report.pageSizes,
    pageOverlays: report.pageOverlays,
    pageCount: report.pageCount,
    log: report.log,
    outcome: report.outcome,
    aborted: report.aborted,
    provisional: missedAwaitingIndex,
    tailPending: report.tailPending,
    messages: report.messages,
    diagnostics: report.diagnostics,
    stats: {
      elapsedMs,
      texMs: report.texMs,
      analyzeMs: report.analyzeMs,
      renderMs: report.renderMs,
      checkpointRungs: report.checkpointRungs,
      checkpointBytes: report.checkpointBytes,
      replayRung: report.replayRung,
      replayCommands: report.replayCommands,
      reusedPrefix: report.reusedPrefix,
      shipouts: report.shipouts,
      pagesFingerprinted: report.pagesFingerprinted,
      pagesRendered: report.pagesRendered,
      unsupportedPages: report.unsupportedPages,
      supportFiles: report.supportFiles,
      supportBytes: report.supportBytes
    }
  };
}
function unexpected(reply) {
  return reply.status === "error" ? { kind: "error", message: reply.message } : { kind: "error", message: `the engine answered ${reply.status}` };
}
async function handle(request) {
  switch (request.kind) {
    case "init":
      await init(request.options);
      return [{ kind: "ok" }];
    case "resources":
      for (const [path, bytes] of Object.entries(request.upserts)) projectResources.set(path, bytes);
      for (const path of request.removed) projectResources.delete(path);
      missing.clear();
      if (compiledSinceOpen) restartPending = true;
      return [{ kind: "ok" }];
    case "compile":
    case "continueTail":
    case "fullPass": {
      let reply;
      const started = performance.now();
      if (request.kind === "compile") {
        for (const [path, edit] of Object.entries(request.edits)) {
          const held = projectSources.get(path);
          if (held?.revision !== edit.base) {
            throw new Error(`an edit to ${path} is against a revision the Worker does not hold`);
          }
          projectSources.set(path, { text: applyEdit(held.text, edit), revision: edit.revision });
        }
        for (const [path, source] of Object.entries(request.upserts)) projectSources.set(path, source);
        for (const path of request.removed) projectSources.delete(path);
        if (restartPending) {
          call({ op: "shutdown" });
          openSession();
        }
        const files = {};
        for (const [path, { revision }] of projectSources) files[path] = revision;
        rasterScale = request.scale;
        reply = call({
          op: "compile",
          files,
          edits: request.edits,
          viewport: request.viewport,
          scale: request.scale
        });
      } else {
        reply = call({ op: request.kind });
      }
      const elapsed = performance.now() - started;
      if (reply.status === "idle") return [{ kind: "idle" }];
      if (reply.status !== "compiled" && reply.status !== "passed") return [unexpected(reply)];
      compiledSinceOpen = true;
      const rasters = await takeRasters(reply.rasters, rasterScale ?? 0);
      const result = collect(reply, elapsed, rasters);
      void flushUnsaved();
      const bitmaps = rasters.map(({ bitmap }) => bitmap);
      return reply.status === "passed" ? [{ kind: "passed", result, changed: reply.rerun }, bitmaps] : [{ kind: "compiled", result }, bitmaps];
    }
    case "raster": {
      const reply = call({ op: "raster", pages: request.pages, scale: request.scale });
      if (reply.status !== "rastered") return [unexpected(reply)];
      const rasters = await takeRasters(reply.pages, request.scale);
      return [{ kind: "rastered", rasters }, rasters.map(({ bitmap }) => bitmap)];
    }
    case "export": {
      const started = performance.now();
      const reply = call({ op: "export", now: Math.floor(Date.now() / 1e3) });
      if (reply.status !== "exported") return [unexpected(reply)];
      const pdf = wasm().take(reply);
      return [{ kind: "exported", pdf, elapsedMs: performance.now() - started }, [pdf.buffer]];
    }
    case "commands": {
      const reply = call({ op: "commands" });
      if (reply.status !== "commands") return [unexpected(reply)];
      return [{ kind: "commands", commands: reply.commands }];
    }
    case "forwardSearch":
    case "backwardSearch": {
      const reply = request.kind === "forwardSearch" ? call({ op: request.kind, path: request.path, line: request.line }) : call({ op: request.kind, pageIndex: request.pageIndex, hBp: request.hBp, vBp: request.vBp });
      if (reply.status !== "located") return [unexpected(reply)];
      const located = reply.rect && { rect: reply.rect, boxes: reply.boxes ?? [] };
      return [{ kind: "located", located, source: reply.source }];
    }
    case "cancel":
    case "shutdown":
      call({ op: request.kind });
      return [{ kind: "ok" }];
  }
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
self.onmessage = async (event) => {
  const { id } = event.data;
  try {
    const [reply, transfer] = await handle(event.data);
    post({ ...reply, id }, transfer);
  } catch (error) {
    const message = error instanceof WasiExit ? `${error.message}, restart the engine` : errorMessage(error);
    post({ kind: "error", message, id });
  }
};
//# sourceMappingURL=worker.js.map
