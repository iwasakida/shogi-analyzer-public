import { createHash, randomBytes } from "node:crypto";
import { passwordMatches, publicAccount } from "./user-accounts.mjs";

const COOKIE = "shogi_access";
const REGISTER_RETRY_MESSAGE = "登録できませんでした。もう一度お試しください。";
const REGISTER_SCRIPT = `
  const form = document.querySelector('form[action="/register"]');
  const button = form.querySelector('button');
  const status = document.getElementById('register-status');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      });
      if (response.status === 204) {
        window.location.replace('/');
        return;
      }
      const result = await response.json();
      status.textContent = result.message || ${JSON.stringify(REGISTER_RETRY_MESSAGE)};
    } catch {
      status.textContent = ${JSON.stringify(REGISTER_RETRY_MESSAGE)};
    }
    button.disabled = false;
  });
`;
const REGISTER_SCRIPT_HASH = createHash("sha256").update(REGISTER_SCRIPT).digest("base64");
const LOGIN_FORM = `<p>ユーザー名とパスワードを入力してください。</p>
  <form action="/login" method="post">
    <label for="username">ユーザー名</label>
    <input id="username" name="username" autocomplete="username" required maxlength="200">
    <label for="password">パスワード</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="200">
    <button type="submit">ログイン</button>
  </form>`;
const PASSWORD_RESET_HELP = `<details class="login-password-help">
  <summary>パスワードを忘れた場合</summary>
  <p>管理者にユーザー名を伝え、パスワードの再設定を依頼してください。</p>
</details>`;
const LOGIN_STYLES = `
  .login-password-help { margin: 0 0 12px; font-size: 14px; }
  .login-password-help summary { cursor: pointer; min-height: 44px; line-height: 44px; }
  .login-password-help summary:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
  .login-password-help p { margin-bottom: 0; }
`;
const KIFU_ACCOUNT_STYLES = `
  body { background: #f5f6f1; color: #162d30; }
  .page-heading {
    margin-bottom: 0;
    padding: 18px 24px;
    border: 0;
    border-radius: 10px 10px 0 0;
    background: #203b3d;
    color: #fcfdf9;
  }
  .brand { color: #f3d3a0; }
  h1, h2 { font-family: "Hiragino Mincho ProN", "Yu Mincho", serif; }
  .surface { border-color: #bac8c0; border-radius: 0 0 10px 10px; background: #fcfdf9; box-shadow: none; }
  p { color: #536562; }
  input { border-color: #879b92; color: #162d30; }
  a { color: #203b3d; }
  button { color: #fcfdf9; background: #203b3d; }
  button:hover { background: #315454; }
  input:focus-visible, button:focus-visible, a:focus-visible { outline-color: #955226; }
`;
// ログインの有効期間。既定30日（APP_SESSION_DAYS で変えられる）。以前は12時間で、スマホから毎日ログインし直す必要があった
const LIFETIME = Math.min(365, Math.max(1, Number(process.env.APP_SESSION_DAYS) || 30)) * 24 * 60 * 60 * 1000;
// アクセス元のアドレス。Tailscale Funnel（インターネット公開）や tailscale serve を通ると、すべての要求がこのMacの
// 127.0.0.1 から来たように見え、回数制限が全員でまとめて数えられていた（2026-11-28）。
// このMacの中の中継（ループバック）から来た要求に限り、中継が付ける X-Forwarded-For の最後の値（中継が見た相手）を使う。
// 外から直接来た要求の X-Forwarded-For は偽れるので使わない。
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export function clientAddress(req) {
  const socket = req.socket?.remoteAddress || "local";
  if (!LOOPBACK.has(socket)) return socket;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((value) => value.trim()).filter(Boolean).at(-1);
  return forwarded ? forwarded.slice(0, 100) : socket;
}
// 合言葉の総当たり対策: アクセス元を変えながら試されても、1時間に間違いが20回を超えたら新規登録をいったん止める
const PASSPHRASE_FAILURE_LIMIT = 20;
const PASSPHRASE_FAILURE_WINDOW = 60 * 60 * 1000;
const escape = (value) => String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);

// onDeleteAccount(user): 退会したときに利用者のデータを片付ける（server.mjs）。失敗したら退会しない
export function createAccessAuth({ username = process.env.APP_LOGIN_ID, passwordHash = process.env.APP_LOGIN_PASSWORD_HASH, registrationPassphrase = process.env.APP_REGISTRATION_PASSPHRASE, accounts, onDeleteAccount = async () => {} } = {}) {
  if (!accounts && (!username || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash || ""))) {
    throw new Error("APP_LOGIN_ID と APP_LOGIN_PASSWORD_HASH を設定してください（認証なしでは起動しません）。");
  }
  const passphraseMatches = value => Boolean(registrationPassphrase) && value === registrationPassphrase;
  const initial = { id:"owner", username, name:"オーナー", role:"admin", passwordHash };
  const dummyHash = passwordHash || accounts?.find(accounts.get("owner").username)?.passwordHash;
  // ログイン状態は users.sqlite に保存し、サービスを再起動してもログインしたままにする（lib/user-accounts.mjs の sessions）。
  // accounts がないとき（テスト用の1人構成）だけメモリーに持つ。
  const memory = new Map();
  const sessions = accounts?.sessions || {
    get: (value) => memory.get(value) || null,
    set: (value, session) => { memory.set(value, session); },
    delete: (value) => { memory.delete(value); },
    deleteUser: (userId, except = null) => { for (const [value, session] of memory) if (session.userId === userId && value !== except) memory.delete(value); },
    purge: (now = Date.now()) => { for (const [value, session] of memory) if (session.expires <= now) memory.delete(value); },
  };
  let purgedAt = 0;
  const failures = new Map();
  const registrations = new Map();
  let passphraseFailures = [];
  const sameOrigin = (req) => {
    try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
  };
  const token = (req) => String(req.headers.cookie || "").split(";").map((v) => v.trim()).find((v) => v.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const userFor = (req) => {
    const session = sessions.get(token(req));
    return session?.expires > Date.now() ? accounts ? accounts.get(session.userId) : publicAccount(initial) : null;
  };
  const authorized = (req) => Boolean(userFor(req));
  const cookie = (req, value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${req.socket.encrypted || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`;
  const renderPage = (res, useKifu, message = "", status = 200, user = null, managing = false, registering = false) => {
    const loggingIn = !user && !registering;
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" + (registering ? `; connect-src 'self'; script-src 'sha256-${REGISTER_SCRIPT_HASH}'` : ""),
    });
    const switchForm = '<form action="/logout" method="post"><button>ユーザーを切り替える</button></form>';
    const addForm = `${registering ? "" : "<h2>ユーザーを追加</h2>"}<form action="${registering ? "/register" : "/accounts"}" method="post"><label for="username">ユーザー名</label><input id="username" name="username" required maxlength="64" autocomplete="username"><label for="password">パスワード</label><input id="password" name="password" type="password" required minlength="8" maxlength="200" autocomplete="new-password" aria-describedby="password-help"><p id="password-help">ご自身で決めた8〜200文字のパスワードを入力してください。</p>${registering ? '<label for="passphrase">登録用の合言葉</label><input id="passphrase" name="passphrase" type="password" required maxlength="200" autocomplete="off">' : ""}<button>${registering ? "登録してログイン" : "ユーザーを追加"}</button></form>`;
    const resetForm = '<h2>パスワードを決め直す</h2><p>パスワードを忘れた人のために、管理者が新しいパスワードを決めます。その人のログインはすべて切れます。新しいパスワードは本人に直接伝えてください。</p><form action="/accounts" method="post"><input type="hidden" name="action" value="reset"><label for="reset-username">ユーザー名</label><input id="reset-username" name="username" required maxlength="64" autocomplete="off"><label for="reset-password">新しいパスワード</label><input id="reset-password" name="password" type="password" required minlength="8" maxlength="200" autocomplete="new-password"><button>パスワードを決め直す</button></form>';
    const users = managing && user?.role === "admin" ? '<h2>登録ユーザー</h2><ul>' + accounts.list().map(item => `<li>${escape(item.name)}（ユーザー名：${escape(item.username)}）</li>`).join("") + '</ul>' + addForm + resetForm : '';
    const content = registering ? `${addForm}<p><a href="/login">ログイン画面へ戻る</a></p>` : user ? `<p>ログインユーザー：<strong>${escape(user.name)}</strong></p><a href="/">アプリを開く</a>${switchForm}${managing ? users : user.role === "admin" ? '<p><a href="/accounts">ユーザー管理</a></p>' : ''}`
      : LOGIN_FORM + (accounts ? PASSWORD_RESET_HELP + '<p><a href="/register">新規ユーザー登録</a></p>' : '');
    res.end(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${managing ? "ユーザー管理" : "ログイン"} | 将棋アプリ</title><style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#f6f3ec;color:#272822;font:16px "Hiragino Sans","Yu Gothic",Meiryo,system-ui,sans-serif}main{width:100%;max-width:420px}.page-heading{padding-bottom:12px;margin-bottom:16px;border-bottom:1px solid #ded8cc}.brand{margin:0 0 6px;color:#777168;font-size:11px;letter-spacing:.04em}h1{font-size:28px;line-height:1.4;margin:0}.surface{padding:24px;background:#fffdfa;border:1px solid #ded8cc;border-radius:12px;box-shadow:0 8px 24px #43351c05}h2{font-size:20px;margin:0 0 12px}p{color:#777168;font-size:13px;line-height:1.6;margin:0 0 12px}label{display:block;margin:14px 0 6px;font-size:14px;font-weight:600}input,button{font:inherit;width:100%;min-height:44px;padding:10px 12px;border-radius:8px}input{border:1px solid #ded8cc;background:#fff;color:#272822}button{margin:16px 0 12px;border:0;background:#3c4938;color:white;font-weight:600;cursor:pointer}button:hover{background:#2e3b2b}a{color:#3c4938}.error{color:#a02b2b}#register-status:empty{margin:0}input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #71806a;outline-offset:3px}@media(max-width:720px){body{padding:16px}h1{font-size:22px}.surface{padding:20px}}@media(max-height:640px){body{padding:12px}.surface{padding:16px}label{margin-top:10px}.page-heading{margin-bottom:12px}}${useKifu ? KIFU_ACCOUNT_STYLES : ""}${loggingIn ? LOGIN_STYLES : ""}</style><main><header class="page-heading"><p class="brand">将棋解析</p><h1>${managing ? "ユーザー管理" : registering ? "新規ユーザー登録" : user ? "アカウント" : "ログイン"}</h1></header><section class="surface">${registering ? `<p id="register-status" role="status">${escape(message)}</p>` : message ? `<p role="status">${escape(message)}</p>` : ""}${content}</section></main>${registering ? `<script>${REGISTER_SCRIPT}</script>` : ""}</html>`);
  };
  const redirect = (res, location) => { res.writeHead(303, { Location: location, "Cache-Control": "no-store" }); res.end(); };
  const handle = async (req, res) => {
    const page = (response, ...options) => {
      const useKifu = String(req.headers.cookie || "").split(";").some(value => value.trim() === "shogi_ui=kifu");
      return renderPage(response, useKifu, ...options);
    };
    if (Date.now() - purgedAt > 60_000) { purgedAt = Date.now(); sessions.purge(Date.now()); }
    for (const [key, attempt] of failures) if(attempt.lastAt < Date.now() - 60_000) failures.delete(key);
    res.setHeader("Cache-Control", "no-store");
    const path = new URL(req.url, "http://localhost").pathname;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !sameOrigin(req)) {
      res.writeHead(403); res.end("Forbidden"); return true;
    }
    if (path === "/register" && accounts) {
      if (req.method === "GET") { page(res,"",200,null,false,true); return true; }
      if (req.method !== "POST") { res.writeHead(405); res.end(); return true; }
      const wantsJson = req.headers.accept === "application/json";
      const rejectRegistration = (message, status) => {
        if (wantsJson) {
          res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ message }));
        } else {
          page(res, message, status, null, false, true);
        }
        return true;
      };
      const address = clientAddress(req), now = Date.now();
      passphraseFailures = passphraseFailures.filter(time => time > now - PASSPHRASE_FAILURE_WINDOW);
      if (passphraseFailures.length >= PASSPHRASE_FAILURE_LIMIT) { res.setHeader("Retry-After","3600"); return rejectRegistration("新規登録を一時的に止めています。しばらくしてから再試行してください。",429); }
      for (const [key, attempts] of registrations) if(attempts.at(-1) < now - 60_000) registrations.delete(key);
      const attempts = (registrations.get(address) || []).filter(time => time > now - 60_000);
      if (attempts.length >= 5) { res.setHeader("Retry-After","60"); return rejectRegistration("登録が混み合っています。1分後に再試行してください。",429); }
      attempts.push(now); registrations.set(address,attempts);
      let body = ""; for await (const chunk of req) { body += chunk; if(Buffer.byteLength(body)>4096){res.writeHead(413);res.end();return true;} }
      const fields = new URLSearchParams(body);
      try {
        if (!passphraseMatches(fields.get("passphrase"))) {
          passphraseFailures.push(Date.now());
          if (passphraseFailures.length === PASSPHRASE_FAILURE_LIMIT) console.warn(`[Access] 合言葉の間違いが1時間に${PASSPHRASE_FAILURE_LIMIT}回を超えたため、新規登録を止めました`);
          throw new Error("登録できません。合言葉が違います。");
        }
        const user = accounts.add({username:fields.get("username") || fields.get("id"),name:fields.get("username") || fields.get("name"),password:fields.get("password")});
        sessions.delete(token(req));
        const value = randomBytes(32).toString("hex");
        sessions.set(value,{userId:user.id,expires:Date.now()+LIFETIME});
        res.setHeader("Set-Cookie",cookie(req,value,LIFETIME/1000));
        if (wantsJson) {
          res.writeHead(204);
          res.end();
        } else {
          redirect(res,"/");
        }
      } catch (error) { return rejectRegistration(error.message, 400); }
      return true;
    }
    if (path === "/login" && req.method === "GET") { if (userFor(req)) redirect(res, "/"); else page(res); return true; }
    if (path === "/login" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 2048) { res.writeHead(413); res.end(); return true; }
      }
      const fields = new URLSearchParams(body);
      const id = fields.get("username") || fields.get("id") || "", password = fields.get("password") || "";
      const key = `${clientAddress(req)}:${id}`;
      const attempt = failures.get(key) || { count:0, retryAt:0, lastAt:Date.now() };
      if (Date.now() < attempt.retryAt) { res.setHeader("Retry-After", "60"); page(res, "しばらく待ってから再試行してください。", 429); return true; }
      const user = accounts ? accounts.find(id) : id === username ? initial : null;
      // Verify a dummy hash too, so unknown IDs do not skip the password work.
      const valid = passwordMatches(password.slice(0, 200), user?.passwordHash || dummyHash);
      if (!user || !valid || password.length > 200) {
        attempt.lastAt = Date.now();
        if (++attempt.count >= 5) { attempt.retryAt = Date.now() + 60_000; attempt.count = 0; }
        failures.set(key, attempt);
        page(res, "ユーザー名またはパスワードが違います。", 401); return true;
      }
      failures.delete(key);
      sessions.delete(token(req));
      const value = randomBytes(32).toString("hex");
      sessions.set(value, { userId:user.id, expires:Date.now() + LIFETIME });
      res.setHeader("Set-Cookie", cookie(req, value, LIFETIME / 1000));
      redirect(res, "/"); return true;
    }
    if (path === "/logout" && req.method === "POST") {
      sessions.delete(token(req));
      res.setHeader("Set-Cookie", cookie(req, "", 0)); redirect(res, "/login"); return true;
    }
    const user = userFor(req);
    if (user) {
      const adminPath = path.replace(/\/+$/, "");
      // 詰将棋の作品作成（作成・検証・保存・削除・未操作時の作成）は管理者だけ。読み取りも含めて制限する。
      const adminOnly = adminPath === "/api/idle-analysis" || /^\/api\/tsume\/compose(?:-|\/|$)/.test(adminPath) ||
        (req.method !== "GET" && ["/api/next-move-problems", "/api/tsume/extraction", "/api/tsume/public-import"].includes(adminPath));
      if (adminOnly && (user.id !== "owner" || user.role !== "admin")) {
        res.writeHead(403, { "Content-Type":"application/json; charset=utf-8" });
        res.end(JSON.stringify({error:"管理者のみ利用できます。"})); return true;
      }
      if (path === "/api/account" && req.method === "GET") {
        res.writeHead(200, { "Content-Type":"application/json; charset=utf-8" }); res.end(JSON.stringify(user)); return true;
      }
      if (path === "/accounts") {
        if (!accounts || user.role !== "admin") { res.writeHead(403); res.end("ユーザー管理は管理者のみ利用できます。"); return true; }
        if (req.method === "GET") { page(res, "", 200, user, true); return true; }
        if (req.method !== "POST") { res.writeHead(405); res.end(); return true; }
        let body = ""; for await (const chunk of req) { body += chunk; if(Buffer.byteLength(body)>4096){res.writeHead(413);res.end();return true;} }
        const fields = new URLSearchParams(body);
        if (fields.get("action") === "reset") {
          try { accounts.resetPassword(fields.get("username") || "", fields.get("password") || ""); page(res,"パスワードを決め直しました。本人に新しいパスワードを伝えてください。",200,user,true); }
          catch (error) { page(res,error.message,400,user,true); }
          return true;
        }
        try { accounts.add({ username:fields.get("username") || fields.get("id"), name:fields.get("username") || fields.get("name"), password:fields.get("password") }); page(res,"ユーザーを追加しました。新しいユーザーは空の履歴・研究から始まります。",201,user,true); }
        catch (error) { page(res,error.message,400,user,true); }
        return true;
      }
      if ((path.startsWith("/api/") && !["GET","HEAD","OPTIONS"].includes(req.method) && req.headers["x-shogi-user"] !== user.id)
        || req.headers["x-shogi-user"] && req.headers["x-shogi-user"] !== user.id) {
        res.writeHead(409, { "Content-Type":"application/json" }); res.end(JSON.stringify({error:"ユーザーが切り替わりました。画面を開き直してください。",code:"ACCOUNT_CHANGED"})); return true;
      }
      if (path === "/api/account/password") {
        const send = (status, value) => { res.writeHead(status, {"Content-Type":"application/json; charset=utf-8"}); res.end(JSON.stringify(value)); return true; };
        if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(405, {error:"POSTのみ利用できます。"}); }
        if (!accounts) return send(503, {error:"パスワード変更を利用できません。"});
        const key = `password-change:${user.id}`, attempt = failures.get(key) || {count:0,retryAt:0,lastAt:Date.now()};
        if (Date.now() < attempt.retryAt) { res.setHeader("Retry-After", "60"); return send(429, {error:"確認に失敗した回数が多いため、1分後に再試行してください。"}); }
        let raw = "";
        for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 4096) return send(413, {error:"入力が長すぎます。"}); }
        let input; try { input = JSON.parse(raw); } catch { return send(400, {error:"入力形式が不正です。"}); }
        if (!input || typeof input !== "object" || Array.isArray(input)) return send(400, {error:"入力形式が不正です。"});
        const {currentPassword, passphrase, newPassword, confirmPassword} = input;
        if (typeof currentPassword !== "string" || !currentPassword.length || currentPassword.length > 200 || typeof passphrase !== "string" || !passphrase.length || passphrase.length > 200) return send(400, {error:"現在のパスワードと合言葉を入力してください。"});
        if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 200) return send(400, {error:"新しいパスワードは8〜200文字にしてください。"});
        if (newPassword !== confirmPassword) return send(400, {error:"新しいパスワードが一致しません。"});
        try {
          if (!passphraseMatches(passphrase) || !accounts.changePassword(user.id, currentPassword, newPassword)) {
            attempt.lastAt = Date.now();
            if (++attempt.count >= 5) { attempt.retryAt = Date.now() + 60_000; attempt.count = 0; }
            failures.set(key, attempt);
            return send(400, {error:"現在のパスワードまたは合言葉が違います。"});
          }
        } catch { return send(500, {error:"パスワードを変更できませんでした。時間をおいて再試行してください。"}); }
        failures.delete(key);
        sessions.deleteUser(user.id, token(req));
        return send(200, {ok:true});
      }
      // 退会（マイページの「退会する」）。パスワードと「退会」の入力で本人を確かめ、データを片付けてからアカウントを消す
      if (path === "/api/account/delete") {
        const send = (status, value) => { res.writeHead(status, {"Content-Type":"application/json; charset=utf-8"}); res.end(JSON.stringify(value)); return true; };
        if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(405, {error:"POSTのみ利用できます。"}); }
        if (!accounts) return send(503, {error:"退会を利用できません。"});
        if (user.id === "owner") return send(403, {error:"管理者は退会できません。"});
        const key = `account-delete:${user.id}`, attempt = failures.get(key) || {count:0,retryAt:0,lastAt:Date.now()};
        if (Date.now() < attempt.retryAt) { res.setHeader("Retry-After", "60"); return send(429, {error:"確認に失敗した回数が多いため、1分後に再試行してください。"}); }
        let raw = "";
        for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 4096) return send(413, {error:"入力が長すぎます。"}); }
        let input; try { input = JSON.parse(raw); } catch { return send(400, {error:"入力形式が不正です。"}); }
        if (input?.confirm !== "退会") return send(400, {error:"確認のため「退会」と入力してください。"});
        if (!accounts.verifyPassword(user.id, input.password)) {
          attempt.lastAt = Date.now();
          if (++attempt.count >= 5) { attempt.retryAt = Date.now() + 60_000; attempt.count = 0; }
          failures.set(key, attempt);
          return send(400, {error:"パスワードが違います。"});
        }
        failures.delete(key);
        try { await onDeleteAccount(user); accounts.remove(user.id); }
        catch (error) { console.error(`[Access] 退会の処理に失敗しました: ${error.message}`); return send(500, {error:"退会できませんでした。時間をおいて再試行してください。"}); }
        res.setHeader("Set-Cookie", cookie(req, "", 0));
        return send(200, {ok:true});
      }
      // Always overwrite client input with the authenticated public identity.
      req.headers["x-shogi-account"] = JSON.stringify(publicAccount(user));
      return false;
    }
    res.setHeader("Set-Cookie", cookie(req, "", 0));
    if (path.startsWith("/api/")) {
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "ログインが必要です。" }));
    } else redirect(res, "/login");
    return true;
  };
  return { handle, authorized, sameOrigin, userFor };
}
