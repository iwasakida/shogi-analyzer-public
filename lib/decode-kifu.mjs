import { detectRecordFormat, RecordFormatType, importKIF, importKI2, importCSA, importJKFString, exportKIF, RecordMetadataKey as Key } from "tsshogi";

function japaneseScore(text) {
  return [...text].filter((char) => /[ぁ-ゖァ-ヺ一-龯々ー]/u.test(char)).length;
}

function importText(text) {
  if (!text || text.includes("\uFFFD") || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text)) return null;
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  const format = detectRecordFormat(normalized);
  const importer = format === RecordFormatType.KIF ? importKIF : format === RecordFormatType.KI2 ? importKI2 : format === RecordFormatType.CSA ? importCSA : format === RecordFormatType.JKF ? importJKFString : null;
  if (!importer) return null;
  const record = importer(normalized);
  if (record instanceof Error || !record.length) return null;
  if (format === RecordFormatType.CSA) {
    const event = record.metadata.getStandardMetadata(Key.TITLE);
    if (event && !record.metadata.getStandardMetadata(Key.TOURNAMENT)) record.metadata.setStandardMetadata(Key.TOURNAMENT, event);
  }
  // Keep existing KIF/KI2 text; normalize other formats for history, replay and analysis.
  return format === RecordFormatType.CSA || format === RecordFormatType.JKF ? exportKIF(record) : text;
}

export function decodeKifuBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error("棋譜ファイルが空です。");
  const candidates = [];
  for (const encoding of ["utf-8", "shift_jis", "utf-16le", "utf-16be"]) {
    try {
      const decoded = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      const text = importText(decoded);
      if (text) candidates.push({ encoding, text, score: japaneseScore(decoded) });
    } catch {
      // Strict decoding and parsing reject corrupt files rather than saving replacement characters.
    }
  }
  candidates.sort((a, b) => b.score - a.score || (a.encoding === "utf-8" ? -1 : 1));
  if (!candidates.length) throw new Error("文字コードまたは棋譜形式を判定できません。KIF・KI2・CSA・JKF形式、UTF-8・CP932・UTF-16のファイルを確認してください。");
  return candidates[0];
}
