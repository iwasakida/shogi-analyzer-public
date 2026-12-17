import test from "node:test";
import assert from "node:assert/strict";
import { decodeKifuBytes } from "../lib/decode-kifu.mjs";

const source = `\uFEFF# ----  KIF形式  ----\n開始日時：2026/09/16 12:00:00\n手合割：平手\n先手：山田太郎\n後手：将棋AI\n手数----指手---------消費時間--\n   1 ７六歩(77)\n   2 ８四歩(83)`;

test("decodes UTF-8 with BOM without replacement characters", () => {
  const result = decodeKifuBytes(Buffer.from(source, "utf8"));
  assert.equal(result.encoding, "utf-8");
  assert.match(result.text, /先手：山田太郎/);
  assert.doesNotMatch(result.text, /�/u);
});

test("decodes an actual CP932 byte sequence exactly once", () => {
  const result = decodeKifuBytes(Buffer.from("IyAtLS0tICBLSUaMYI6uICAtLS0tCopKjm6T+o6egUYyMDI2LzA5LzE2IDEyOjAwOjAwCo7ojYeKhIFGlb2O6AqQ5o7ogUaOUpNjkb6YWQqM447ogUaPq4r7QUkKjuiQlC0tLS2Od47oLS0tLS0tLS0tj8GU746eitQtLQogICAxIIJWmFqV4Cg3NykKICAgMiCCV45sleAoODMp", "base64"));
  assert.equal(result.encoding, "shift_jis");
  assert.match(result.text, /後手：将棋AI/);
  assert.doesNotMatch(result.text, /�/u);
});

test("rejects bytes that cannot be safely decoded as a KIF", () => {
  assert.throws(() => decodeKifuBytes(Uint8Array.from([0xff, 0xfe, 0xfd])));
});

test('decodes UTF-16 LE/BE with and without BOM and CRLF',()=>{
  const text=source.replace(/^\uFEFF/,'').replaceAll('\n','\r\n');
  for(const bom of ['', '\uFEFF'])for(const encoding of ['utf-16le','utf-16be']){
    const bytes=Buffer.from(bom+text,'utf16le');if(encoding==='utf-16be')bytes.swap16();
    const result=decodeKifuBytes(bytes);assert.equal(result.encoding,encoding);assert.match(result.text,/先手：山田太郎/);assert.doesNotMatch(result.text,/�/);
  }
});
test('headerless KIF and KI2 moves can be read',()=>{
  for(const text of ['1 ７六歩(77)\n2 ３四歩(33)','▲７六歩 △３四歩'])assert(decodeKifuBytes(Buffer.from(text)).text);
});
