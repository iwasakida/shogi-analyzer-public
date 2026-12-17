import { Record, RecordMetadataKey, parseCSAMove, getSpecialMoveByName, exportKIF } from 'tsshogi';

const origin = 'https://shogidb2.com';
export function latestGameUrls(html) {
  return [...new Set([...html.matchAll(/href="(\/games\/[a-f0-9]+)"/g)].map(match => origin + match[1]))];
}

export function importShogiDb(data, sourceUrl, today) {
  if (!/^https:\/\/shogidb2\.com\/games\/[a-f0-9]+$/.test(sourceUrl)) throw Error('Invalid source URL');
  const rawDate = data.start_at?.slice(0, 10);
  const parsed = new Date(rawDate + 'T00:00:00Z');
  const started = new Date(data.start_at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate || '') || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== rawDate || !Number.isFinite(started.getTime())) throw Error('Invalid date');
  const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(started);
  if (date > today) throw Error('Future date');
  // shortcut: only ranked players in named tournaments; review this filter if untitled professional records are needed.
  const professional = name => typeof name === 'string' && /(?:[四五六七八九]段|竜王|名人|王位|叡王|王座|棋王|王将|棋聖|女流|白玲|清麗|女王)/.test(name);
  if (!data.tournament || !professional(data.player1) || !professional(data.player2) || data.handicap !== '平手') throw Error('Not an identified even-game professional match');
  if (!Array.isArray(data.moves) || !data.moves.length || !data.moves.at(-1).csa?.startsWith('%')) throw Error('Incomplete game');
  const record = new Record();
  let count = 0;
  for (const [index, item] of data.moves.entries()) {
    if (item.num !== index + 1) throw Error('Non-sequential moves');
    if (item.csa.startsWith('%')) {
      if (index !== data.moves.length - 1 || !['%TORYO', '%SENNICHITE', '%JISHOGI', '%TIME_UP', '%ILLEGAL_MOVE', '%+ILLEGAL_ACTION', '%-ILLEGAL_ACTION'].includes(item.csa)) throw Error('Invalid game ending');
      record.append(getSpecialMoveByName(item.csa.slice(1), record.position.color));
      break;
    }
    if (!/^[+-][0-9]{4}[A-Z]{2}$/.test(item.csa)) throw Error('Invalid CSA move');
    const move = parseCSAMove(record.position, item.csa);
    if (move instanceof Error || !record.position.isValidMove(move) || !record.append(move)) throw Error('Illegal move at ' + item.num);
    count++;
  }
  if (!count) throw Error('No played moves');
  for (const [key, value] of [[RecordMetadataKey.BLACK_NAME, data.player1], [RecordMetadataKey.WHITE_NAME, data.player2], [RecordMetadataKey.DATE, date], [RecordMetadataKey.TOURNAMENT, data.tournament_detail || data.tournament]]) record.metadata.setStandardMetadata(key, value);
  const result = {sente_win:'1-0', gote_win:'0-1', draw:'1/2-1/2'}[data.result] || '';
  const text = exportKIF(record);
  return {id:'shogidb2:' + sourceUrl.split('/').at(-1), blackName:data.player1, whiteName:data.player2, date, event:data.tournament_detail || data.tournament, result, moves:count, text, source:'将棋DB2', sourceUrl};
}
