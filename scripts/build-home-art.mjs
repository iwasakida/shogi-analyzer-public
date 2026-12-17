import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { codecs } from "next/dist/server/lib/squoosh/codecs.js";
import pngCodec from "next/dist/server/lib/squoosh/png/squoosh_png.js";

// Keep the existing animal drawings; only normalize their presentation and tiles.
const folder = resolve("public/home-art");
const animals = [
  { name:"cat-pawn", label:"猫と歩", glyph:"歩", width:1431, height:1099, left:153, top:107, bottom:969, scale:.175, x:30, cutX:1040, cutY:725 },
  { name:"rabbit-knight", label:"うさぎと桂馬", glyph:"桂", width:1433, height:1098, left:164, top:104, bottom:987, scale:.17, x:48, cutX:1025, cutY:705 },
  { name:"fox-silver", label:"狐と銀", glyph:"銀", width:1433, height:1098, left:149, top:60, bottom:1060, scale:.16, x:45, cutX:1035, cutY:720 },
  { name:"dragon-dragon", label:"龍と龍", glyph:"龍", width:1433, height:1098, left:37, top:77, bottom:995, scale:.18, x:6, cutX:1177, cutY:755 },
  { name:"horse-horse", label:"馬と馬", glyph:"馬", width:1431, height:1099, left:76, top:101, bottom:1002, scale:.172, x:15, cutX:1125, cutY:735 },
  { name:"boar-lance", label:"イノシシと香車", glyph:"香", width:1536, height:1024, left:79, top:132, bottom:890, scale:.14, x:20, cutX:1536, cutY:1024, silhouette:true },
  { name:"chick-pawn", label:"ヒヨコと歩兵", glyph:"歩", width:1536, height:1024, left:449, top:197, bottom:862, scale:.185, x:52, cutX:1536, cutY:1024, silhouette:true },
  { name:"rooster-tokin", label:"雄鶏とと金", glyph:"と", width:1536, height:1024, left:281, top:89, bottom:966, scale:.165, x:40, cutX:1536, cutY:1024, silhouette:true },
  { name:"baby-penguin-pawn", label:"赤ちゃんペンギンと歩", glyph:"歩", width:1536, height:1024, left:376, top:88, bottom:943, scale:.14, x:60, cutX:1536, cutY:1024, silhouette:true },
  { name:"adult-penguin-tokin", label:"大人のペンギンとと金", glyph:"と", width:1536, height:1024, left:531, top:77, bottom:950, scale:.184, x:60, cutX:1536, cutY:1024, silhouette:true },
  { name:"falcon-rook", label:"ハヤブサと飛車", glyph:"飛", width:1536, height:1024, left:287, top:137, bottom:928, scale:.19, x:20, cutX:1536, cutY:1024, silhouette:true },
  { name:"lion-king", label:"ライオンと王将", glyph:"王", width:1536, height:1024, left:62, top:103, bottom:921, scale:.145, x:12, cutX:1536, cutY:1024, silhouette:true },
  { name:"falcon-flying-rook", label:"飛ぶハヤブサと飛車", glyph:"飛", width:1536, height:1024, left:63, top:24, bottom:951, scale:.145, x:10, cutX:1536, cutY:1024, silhouette:true },
  { name:"owl-flying-bishop", label:"飛ぶフクロウと角", glyph:"角", width:1536, height:1024, left:68, top:98, bottom:943, scale:.165, x:14, cutX:1536, cutY:1024, silhouette:true },
  { name:"whale-gold", label:"鯨と金", glyph:"金", width:1774, height:887, left:68, top:152, bottom:787, scale:.125, x:8, cutX:1774, cutY:887, silhouette:true },
  { name:"dolphin-gold", label:"イルカと金", glyph:"金", width:1536, height:1024, left:60, top:176, bottom:894, scale:.14, x:12, cutX:1536, cutY:1024, silhouette:true },
];


const catalog = [];
for (const a of animals) {
  let png = readFileSync(resolve(folder, `${a.name}.png`));
  if (a.silhouette) {
    // Resolve the alpha curve before resizing; display-time SVG filters alias on small screens.
    const decoder = await codecs.oxipng.dec();
    const bitmap = decoder.decode(png);
    const pixels = bitmap.data;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 185;
      pixels[i + 1] = 121;
      pixels[i + 2] = 94;
      pixels[i + 3] = Math.max(0, Math.min(255, 16 * pixels[i + 3] - 14 * 255));
    }
    await codecs.oxipng.dec();
    png = Buffer.from(pngCodec.encode(pixels, bitmap.width, bitmap.height));
  }
  const image = png.toString("base64");
  const tx = a.x - a.left * a.scale, ty = 205 - a.bottom * a.scale;
  const clip = `M${a.left} ${a.top}H${a.width}V${a.bottom}H${a.left}Z M${a.cutX} ${a.cutY}H${a.width}V${a.bottom}H${a.cutX}Z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="230" viewBox="0 0 300 230" role="img" aria-labelledby="title"><title id="title">${a.label}</title><defs><clipPath id="animal"><path d="${clip}" clip-rule="evenodd"/></clipPath></defs><g transform="translate(${tx} ${ty}) scale(${a.scale})"><image width="${a.width}" height="${a.height}" href="data:image/png;base64,${image}" clip-path="url(#animal)"/></g><g id="tile" transform="translate(0 -18)"><path d="M251 155 267 165 274 205H228L235 165Z" fill="#f1e2cd" stroke="#b98050" stroke-width="1.4" stroke-linejoin="round"/><text x="251" y="193" text-anchor="middle" font-family="Yu Mincho,Hiragino Mincho ProN,serif" font-size="29" fill="#805232">${a.glyph}</text></g></svg>`;
  const filename = `${a.name}-${a.silhouette ? "smooth" : "balanced"}.svg`;
  writeFileSync(resolve(folder, filename), svg);
  catalog.push({ src:`/home-art/${filename}`, alt:a.label });
}
writeFileSync(resolve(folder, "catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
console.log(`${animals.length} illustrations: identical tiles (46 × 50), common baseline 205.`);
