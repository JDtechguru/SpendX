// SPENDX v5.1 PUBLIC SOURCE
// Free, public Scriptable widget. Personal transaction data remains in iCloud/Scriptable.
// Repository code contains no transaction data.

const VERSION = "5.1.0";
const SCRIPT_NAME = "SpendX";
const MONTHLY_CAP = 40000;
const RESERVED_RENT = 14000;
const LEDGER_FILE = "expenses.txt";
const RULES_FILE = "financex_rules.json";
const SETTINGS_FILE = "spendcap_settings.json";
const INBOX_FILE = "spendcap_inbox.txt";
const INBOX_END = "@@END_SPENDCAP@@";
const URL_BASE = `scriptable:///run?scriptName=${encodeURIComponent(SCRIPT_NAME)}`;

const fm = FileManager.iCloud();
const docs = fm.documentsDirectory();
const paths = {
  ledger: fm.joinPath(docs, LEDGER_FILE),
  rules: fm.joinPath(docs, RULES_FILE),
  settings: fm.joinPath(docs, SETTINGS_FILE),
  inbox: fm.joinPath(docs, INBOX_FILE),
};

let ledger = [];
let rules = defaultRules();
let settings = defaultSettings();
let importReport = { received: 0, added: 0, duplicates: 0, ignored: 0, review: 0 };

async function main() {
  await ensureDataFiles();
  rules = await loadRules();
  settings = await loadSettings();
  ledger = await loadLedger();
  importReport = await processInbox();

  if (config.runsInWidget) {
    const widget = await buildWidget();
    Script.setWidget(widget);
    Script.complete();
    return;
  }

  const qp = args.queryParameters || {};
  const action = String(qp.action || "home");
  if (action === "add") await addMenu();
  else if (action === "history") await showHistory(monthKey(new Date()));
  else if (action === "past") await showPastMonths();
  else if (action === "review") await showNeedsReview();
  else if (action === "tx" && qp.id) await transactionMenu(String(qp.id));
  else if (action === "inbox") await showInboxReport(importReport);
  else await showHome();
  Script.complete();
}

function defaultSettings() {
  return {
    version: VERSION,
    monthlyCap: MONTHLY_CAP,
    reservedRent: RESERVED_RENT,
    initialCarry: 0,
    carryOverrides: {},
  };
}

function defaultRules() {
  return {
    include: [],
    exclude: [
      "credit card bill payment",
      "card bill payment",
      "payment towards credit card",
      "payment received towards card",
      "amount due paid",
    ],
    credit: ["refund", "reversal", "reversed", "cashback"],
  };
}

async function ensureDataFiles() {
  if (!fm.fileExists(paths.inbox)) fm.writeString(paths.inbox, "");
  if (!fm.fileExists(paths.settings)) fm.writeString(paths.settings, JSON.stringify(defaultSettings(), null, 2));
  if (!fm.fileExists(paths.rules)) fm.writeString(paths.rules, JSON.stringify(defaultRules(), null, 2));
  if (!fm.fileExists(paths.ledger)) fm.writeString(paths.ledger, "");
}

async function ensureLocal(path) {
  if (fm.fileExists(path) && !fm.isFileDownloaded(path)) await fm.downloadFileFromiCloud(path);
}

async function readText(path, fallback = "") {
  try {
    await ensureLocal(path);
    return fm.fileExists(path) ? fm.readString(path) : fallback;
  } catch (_) {
    return fallback;
  }
}

function readJSON(text, fallback) {
  try { return JSON.parse(text); } catch (_) { return fallback; }
}

async function loadSettings() {
  const stored = readJSON(await readText(paths.settings, "{}"), {});
  const out = Object.assign(defaultSettings(), stored || {});
  out.monthlyCap = positiveNumber(out.monthlyCap, MONTHLY_CAP);
  out.reservedRent = Math.max(0, finiteNumber(out.reservedRent, RESERVED_RENT));
  out.initialCarry = finiteNumber(out.initialCarry, 0);
  out.carryOverrides = out.carryOverrides && typeof out.carryOverrides === "object" ? out.carryOverrides : {};
  return out;
}

async function saveSettings() {
  settings.version = VERSION;
  fm.writeString(paths.settings, JSON.stringify(settings, null, 2));
}

async function loadRules() {
  const stored = readJSON(await readText(paths.rules, "{}"), {});
  const base = defaultRules();
  const out = Object.assign({}, stored || {});
  out.include = mergeKeywords(base.include, stored && (stored.include || stored.forceInclude));
  out.exclude = mergeKeywords(base.exclude, stored && (stored.exclude || stored.ignore));
  out.credit = mergeKeywords(base.credit, stored && (stored.credit || stored.refund));
  return out;
}

function mergeKeywords(a, b) {
  const second = Array.isArray(b) ? b : [];
  return Array.from(new Set(a.concat(second).map(x => String(x).trim().toLowerCase()).filter(Boolean)));
}

async function saveRules() {
  fm.writeString(paths.rules, JSON.stringify(rules, null, 2));
}

async function loadLedger() {
  const text = await readText(paths.ledger, "");
  if (!text.trim()) return [];
  let raw = [];
  const parsed = readJSON(text, null);
  if (Array.isArray(parsed)) raw = parsed;
  else if (parsed && Array.isArray(parsed.transactions)) raw = parsed.transactions;
  else if (parsed && Array.isArray(parsed.expenses)) raw = parsed.expenses;
  else if (parsed && typeof parsed === "object") {
    const grouped = [].concat(...Object.values(parsed).filter(Array.isArray));
    raw = grouped.length ? grouped : [parsed];
  } else {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const item = readJSON(line, null);
      if (item && typeof item === "object") raw.push(item);
      else {
        const row = parseStatementRow(line);
        if (row) raw.push(row);
      }
    }
  }
  const normalized = raw.map(normalizeRecord).filter(Boolean);
  return dedupeRecords(normalized);
}

async function saveLedger() {
  const clean = ledger.map(normalizeRecord).filter(Boolean).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  ledger = dedupeRecords(clean);
  const text = ledger.map(x => JSON.stringify(x)).join("\n") + (ledger.length ? "\n" : "");
  fm.writeString(paths.ledger, text);
}

function normalizeRecord(x) {
  if (!x || typeof x !== "object") return null;
  const signedAmount = finiteNumber(
    x.amount ?? x.value ?? x.amt ?? x.transactionAmount ?? x.Amount,
    NaN
  );
  const amount = Math.abs(signedAmount);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const rawDate = x.timestamp ?? x.date ?? x.datetime ?? x.time ?? x.transactionDate ?? x.Date;
  const date = parseFlexibleDate(rawDate) || new Date();
  const raw = String(x.raw ?? x.message ?? x.sms ?? x.email ?? x.original ?? "").trim();
  const merchant = String(x.merchant ?? x.payee ?? x.to ?? x.description ?? x.name ?? x.Merchant ?? "Transaction").trim() || "Transaction";
  let autoClass = String(x.autoClass ?? x.autoClassification ?? x.classification ?? x.kind ?? x.type ?? "").toLowerCase().replace(/[^a-z]/g, "");
  let override = String(x.override ?? x.manualOverride ?? x.manualClass ?? x.decision ?? "auto").toLowerCase().replace(/[^a-z]/g, "");

  if (["debit", "expense", "spend", "included", "forceinclude", "forcein"].includes(autoClass)) autoClass = "expense";
  else if (["refund", "reversal", "credit"].includes(autoClass)) autoClass = "credit";
  else if (["ignored", "exclude", "excluded", "transfer", "income"].includes(autoClass)) autoClass = "exclude";
  else if (x.excluded === true || x.include === false) autoClass = "exclude";
  else if (signedAmount < 0) autoClass = "credit";
  else autoClass = "review";

  if (["include", "included", "debit", "expense", "forceinclude", "forcein"].includes(override)) override = "expense";
  else if (["refund", "credit", "reversal"].includes(override)) override = "credit";
  else if (["ignore", "ignored", "excluded", "exclude", "forceout"].includes(override)) override = "exclude";
  else override = "auto";

  // Keep card-bill payments in history without double-counting the underlying purchases.
  if (isCreditCardBill(`${merchant} ${raw}`)) autoClass = "exclude";

  const capturedAt = isoDate(parseFlexibleDate(x.capturedAt) || date);
  const record = {
    id: String(x.id || x.uuid || stableId(`${isoDate(date)}|${amount}|${merchant}|${raw}`)),
    timestamp: isoDate(date),
    amount: round2(amount),
    merchant,
    note: String(x.note ?? x.memo ?? "").trim(),
    raw,
    source: String(x.source || "legacy"),
    autoClass,
    override,
    capturedAt,
  };
  if (x.needsReview === true && record.override === "auto") record.autoClass = "review";
  return record;
}

function dedupeRecords(items) {
  const out = [];
  const seenIds = new Set();
  const seenSignatures = new Set();
  for (const item of items) {
    if (!item || seenIds.has(item.id)) continue;
    const sig = recordSignature(item);
    if (seenSignatures.has(sig) && !item.forceDuplicate) continue;
    seenIds.add(item.id);
    seenSignatures.add(sig);
    out.push(item);
  }
  return out;
}

function recordSignature(r) {
  const raw = String(r.raw || "");
  const ref = raw.match(/\b(?:ref(?:erence)?|txn|transaction\s*id|utr)\s*[:#-]?\s*([a-z0-9]{6,})\b/i);
  if (ref) return `ref|${ref[1].toLowerCase()}|${round2(r.amount)}`;
  const minute = String(r.timestamp || "").slice(0, 16);
  const merchant = cleanText(r.merchant) || "transaction";
  const fallback = merchant === "transaction" ? `|${cleanText(raw).slice(0, 80)}` : "";
  return `${minute}|${round2(r.amount)}|${merchant}${fallback}`;
}

async function processInbox() {
  const report = { received: 0, added: 0, duplicates: 0, ignored: 0, review: 0 };
  const original = await readText(paths.inbox, "");
  if (!original.trim()) return report;

  const blocks = splitInbox(original);
  report.received = blocks.length;
  const existing = new Set(ledger.map(recordSignature));
  const additions = [];

  for (const block of blocks) {
    const parsed = parseAlert(block.text, block.source);
    if (!parsed) { report.ignored++; continue; }
    if (parsed.ignoredReason) { report.ignored++; continue; }
    const rec = normalizeRecord(parsed);
    if (!rec) { report.ignored++; continue; }
    const sig = recordSignature(rec);
    if (existing.has(sig)) { report.duplicates++; continue; }
    existing.add(sig);
    additions.push(rec);
    if (rec.autoClass === "review") report.review++;
  }

  if (additions.length) {
    ledger = ledger.concat(additions);
    await saveLedger();
    report.added = additions.length;
  }

  // Remove only the bytes processed. If Shortcuts appended during processing, keep the new tail.
  const current = await readText(paths.inbox, "");
  if (current === original) fm.writeString(paths.inbox, "");
  else if (current.startsWith(original)) fm.writeString(paths.inbox, current.slice(original.length));
  return report;
}

function splitInbox(text) {
  const blocks = [];
  if (text.includes(INBOX_END)) {
    for (const part of text.split(INBOX_END)) {
      const clean = part.trim();
      if (!clean) continue;
      let source = "shortcut";
      if (/@@SPENDCAP_EMAIL@@/i.test(clean)) source = "email";
      else if (/@@SPENDCAP_(SMS|MESSAGE)@@/i.test(clean)) source = "sms";
      const body = clean.replace(/@@SPENDCAP_(EMAIL|SMS|MESSAGE)@@/ig, "").trim();
      if (body) blocks.push({ source, text: body });
    }
  } else {
    const chunks = text.split(/\n\s*\n+/).map(x => x.trim()).filter(Boolean);
    if (chunks.length > 1) chunks.forEach(x => blocks.push({ source: "shortcut", text: x }));
    else text.split(/\r?\n/).map(x => x.trim()).filter(Boolean).forEach(x => blocks.push({ source: "shortcut", text: x }));
  }
  return blocks;
}

function parseAlert(rawInput, source = "shortcut") {
  const raw = String(rawInput || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (/\b(otp|one time password|verification code)\b/i.test(raw)) return { ignoredReason: "OTP" };
  if (/\b(failed|declined|unsuccessful|not processed|rejected)\b/i.test(raw)) return { ignoredReason: "Failed transaction" };
  if (/\b(payment due|minimum amount due|statement generated|reward points?|pre-approved|offer expires)\b/i.test(raw) && !hasCompletedVerb(lower)) {
    return { ignoredReason: "Reminder or promotion" };
  }

  const amount = extractAmount(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const timestamp = extractAlertDate(raw) || new Date();
  const merchant = extractMerchant(raw);
  const knownBill = isCreditCardBill(lower);
  const matchedRule = classifyByRules(lower);

  let autoClass = "review";
  if (matchedRule) autoClass = matchedRule;
  else if (knownBill) autoClass = "exclude";
  else if (/\b(refund(?:ed)?|reversal|reversed|cashback|chargeback)\b/i.test(raw)) autoClass = "credit";
  else if (/\b(credited|received|deposited)\b/i.test(raw)) autoClass = /refund|reversal|cashback/i.test(raw) ? "credit" : "exclude";
  else if (/\b(debited|spent|paid|purchase(?:d)?|withdrawn|sent|transferred|txn of|transaction of)\b/i.test(raw)) autoClass = "expense";

  return {
    id: stableId(`${isoDate(timestamp)}|${amount}|${merchant}|${raw}`),
    timestamp: isoDate(timestamp),
    amount,
    merchant,
    note: knownBill ? "Credit-card bill payment; excluded to avoid double-counting" : "",
    raw,
    source,
    autoClass,
    override: "auto",
    capturedAt: isoDate(new Date()),
  };
}

function hasCompletedVerb(s) {
  return /\b(debited|credited|spent|paid|received|withdrawn|transferred|refund(?:ed)?|reversed)\b/.test(s);
}

function isCreditCardBill(s) {
  return /credit\s*card.{0,30}(bill|payment|paid)|card.{0,20}(bill payment|payment received)|payment.{0,30}(towards|to).{0,20}(credit )?card|card outstanding.{0,20}paid/i.test(s);
}

function classifyByRules(lower) {
  if (rules.include.some(k => lower.includes(k))) return "expense";
  if (rules.credit.some(k => lower.includes(k))) return "credit";
  if (rules.exclude.some(k => lower.includes(k))) return "exclude";
  return null;
}

function extractAmount(text) {
  const patterns = [
    /(?:₹|inr\.?|rs\.?|rupees?)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/ig,
    /(?:amount|amt)\s*(?:of|:|-)?\s*(?:₹|inr\.?|rs\.?)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/ig,
    /([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:₹|inr|rs\.)/ig,
  ];
  const values = [];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const n = Number(String(m[1]).replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) values.push(n);
    }
    if (values.length) break;
  }
  return values.length ? round2(values[0]) : NaN;
}

function extractMerchant(text) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  const patterns = [
    /(?:paid|spent|purchase(?:d)?|debited)\s+(?:at|to|on)\s+(.+?)(?:\s+(?:on|using|via|ref|txn|avl|available|balance)\b|[.;]|$)/i,
    /(?:to|at)\s+(.+?)(?:\s+(?:on|using|via|ref|txn|avl|available|balance)\b|[.;]|$)/i,
    /(?:from)\s+(.+?)(?:\s+(?:on|using|via|ref|txn)\b|[.;]|$)/i,
    /(?:merchant|payee)\s*[:\-]\s*(.+?)(?:[.;]|$)/i,
  ];
  for (const re of patterns) {
    const m = flat.match(re);
    if (m && m[1]) return titleCase(m[1].replace(/\b(?:a\/c|acct|account|card)\b.*$/i, "").trim()).slice(0, 70) || "Transaction";
  }
  const bank = flat.match(/\b([A-Z][A-Za-z& ]{2,25}\sBank)\b/);
  return bank ? bank[1].trim() : "Transaction";
}

function extractAlertDate(text) {
  const now = new Date();
  const patterns = [
    /\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})(?:\s+at\s+|\s+)?(\d{1,2})?[:.]?(\d{2})?\s*(am|pm)?/i,
    /\b(\d{1,2})[\s-](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s-](\d{2,4})(?:\s+at\s+|\s+)?(\d{1,2})?[:.]?(\d{2})?\s*(am|pm)?/i,
  ];
  let m = text.match(patterns[0]);
  if (m) return buildDate(m[3], m[2], m[1], m[4], m[5], m[6]);
  m = text.match(patterns[1]);
  if (m) return buildDate(m[3], monthNumber(m[2]), m[1], m[4], m[5], m[6]);
  const time = text.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  if (time) {
    const d = new Date(now);
    d.setHours(to24(time[1], time[3]), Number(time[2]), 0, 0);
    return d;
  }
  return null;
}

function parseStatementRow(line) {
  const s = String(line || "").trim();
  if (!s) return null;
  const cols = splitDelimited(s);
  if (cols.length < 2) return null;
  let date = null;
  let amount = NaN;
  let amountIndex = -1;
  for (let i = 0; i < cols.length; i++) {
    if (!date) date = parseFlexibleDate(cols[i]);
    const n = parseMoney(cols[i]);
    if (!Number.isFinite(amount) && Number.isFinite(n) && n !== 0 && !looksLikeDate(cols[i])) {
      amount = n;
      amountIndex = i;
    }
  }
  if (!date || !Number.isFinite(amount)) return null;
  const description = cols.filter((_, i) => i !== amountIndex && !looksLikeDate(cols[i])).join(" ").trim() || "Imported transaction";
  const isCredit = amount < 0 || /\b(cr|credit|refund|reversal)\b/i.test(s);
  return {
    timestamp: isoDate(date),
    amount: Math.abs(amount),
    merchant: description.slice(0, 70),
    note: "Imported statement row",
    raw: s,
    source: "statement",
    autoClass: isCredit ? "credit" : "expense",
    override: "auto",
  };
}

function splitDelimited(s) {
  if (s.includes("|") || s.includes("\t") || s.includes(";")) return s.split(/[|\t;]/).map(x => x.trim()).filter(Boolean);
  const out = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { out.push(current.trim()); current = ""; }
    else current += ch;
  }
  out.push(current.trim());
  return out.filter(Boolean);
}

async function importPastedText(text) {
  const chunks = text.includes(INBOX_END)
    ? splitInbox(text).map(x => x.text)
    : text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const candidates = [];
  for (const chunk of chunks) {
    const alert = parseAlert(chunk, "paste");
    if (alert && !alert.ignoredReason) candidates.push(normalizeRecord(alert));
    else {
      const row = parseStatementRow(chunk);
      if (row) candidates.push(normalizeRecord(row));
    }
  }
  const existing = new Set(ledger.map(recordSignature));
  const fresh = [];
  let duplicates = 0;
  for (const rec of candidates.filter(Boolean)) {
    const sig = recordSignature(rec);
    if (existing.has(sig)) duplicates++;
    else { existing.add(sig); fresh.push(rec); }
  }
  return { candidates, fresh, duplicates };
}

function effectiveClass(r) {
  return r.override && r.override !== "auto" ? r.override : r.autoClass;
}

function effect(r) {
  const kind = effectiveClass(r);
  if (kind === "expense") return r.amount;
  if (kind === "credit") return -r.amount;
  return 0;
}

function monthSummary(targetKey) {
  const currentKey = targetKey || monthKey(new Date());
  const keys = ledger.map(r => monthKey(parseFlexibleDate(r.timestamp))).filter(Boolean).sort();
  const start = keys.length ? keys[0] : currentKey;
  let cursor = start > currentKey ? currentKey : start;
  let carryIn = finiteNumber(settings.initialCarry, 0);
  let result = null;
  let safety = 0;

  while (cursor <= currentKey && safety++ < 240) {
    if (Object.prototype.hasOwnProperty.call(settings.carryOverrides, cursor)) {
      carryIn = finiteNumber(settings.carryOverrides[cursor], carryIn);
    }
    const monthRecords = ledger.filter(r => monthKey(parseFlexibleDate(r.timestamp)) === cursor);
    const spent = round2(monthRecords.reduce((sum, r) => sum + effect(r), 0));
    const effectiveCap = round2(settings.monthlyCap + carryIn);
    const balance = round2(effectiveCap - spent);
    const needsReview = monthRecords.filter(r => effectiveClass(r) === "review").length;
    result = { key: cursor, records: monthRecords, baseCap: settings.monthlyCap, carryIn, effectiveCap, spent, balance, needsReview };
    carryIn = balance;
    cursor = addMonths(cursor, 1);
  }
  return result || { key: currentKey, records: [], baseCap: settings.monthlyCap, carryIn: 0, effectiveCap: settings.monthlyCap, spent: 0, balance: settings.monthlyCap, needsReview: 0 };
}

function allMonthSummaries() {
  const keys = Array.from(new Set(ledger.map(r => monthKey(parseFlexibleDate(r.timestamp))).filter(Boolean)));
  keys.push(monthKey(new Date()));
  return Array.from(new Set(keys)).sort().reverse().map(monthSummary);
}

function dailyAllowance(summary) {
  const now = new Date();
  const isCurrent = summary.key === monthKey(now);
  const y = Number(summary.key.slice(0, 4));
  const m = Number(summary.key.slice(5, 7));
  const dim = new Date(y, m, 0).getDate();
  const elapsedDay = isCurrent ? now.getDate() : dim;
  const daysLeft = Math.max(1, dim - elapsedDay + 1);
  const flexibleRemaining = Math.max(0, summary.balance - settings.reservedRent);
  return round2(flexibleRemaining / daysLeft);
}

function statusColor(summary) {
  if (summary.balance < 0) return new Color("ff5a67");
  const allowance = dailyAllowance(summary);
  const y = Number(summary.key.slice(0, 4));
  const m = Number(summary.key.slice(5, 7));
  const dim = new Date(y, m, 0).getDate();
  const normal = Math.max(1, (settings.monthlyCap - settings.reservedRent) / dim);
  if (allowance >= normal * 0.85) return new Color("44d17a");
  if (allowance >= normal * 0.60) return new Color("f5b942");
  return new Color("ff5a67");
}

async function buildWidget() {
  const s = monthSummary(monthKey(new Date()));
  const color = statusColor(s);
  const w = new ListWidget();
  w.backgroundColor = new Color("111318");
  w.setPadding(14, 16, 14, 16);
  w.url = `${URL_BASE}&action=history`;

  const header = w.addStack();
  header.centerAlignContent();
  const month = header.addText(monthLabel(s.key).toUpperCase());
  month.font = Font.semiboldSystemFont(12);
  month.textColor = new Color("d6d8de");
  header.addSpacer();
  const status = header.addText(s.balance < 0 ? "OVER CAP" : (s.needsReview ? `${s.needsReview} REVIEW` : "SPEND CAP"));
  status.font = Font.boldSystemFont(10);
  status.textColor = color;

  w.addSpacer(7);
  const main = w.addText(formatSignedMoney(s.balance));
  main.font = Font.boldSystemFont(config.widgetFamily === "small" ? 28 : 34);
  main.textColor = color;
  main.minimumScaleFactor = 0.65;
  const sub = w.addText(s.balance < 0 ? "balance after carry-forward" : "available after carry-forward");
  sub.font = Font.systemFont(10);
  sub.textColor = new Color("8e939e");

  w.addSpacer(8);
  const ratio = s.effectiveCap > 0 ? Math.max(0, Math.min(1, s.spent / s.effectiveCap)) : 1;
  const progress = w.addImage(progressImage(ratio, color));
  progress.imageSize = new Size(500, 8);
  const spentLine = w.addText(`${formatMoney(s.spent)} spent of ${formatMoney(s.effectiveCap)} adjusted`);
  spentLine.font = Font.mediumSystemFont(10);
  spentLine.textColor = new Color("c5c8cf");
  const carryLine = w.addText(`${formatMoney(s.baseCap)} base · ${formatSignedMoney(s.carryIn)} carried`);
  carryLine.font = Font.systemFont(9);
  carryLine.textColor = new Color("747985");

  if (config.widgetFamily === "small") {
    w.addSpacer();
    const allowance = w.addText(`${formatMoney(dailyAllowance(s))}/day`);
    allowance.font = Font.semiboldSystemFont(12);
    allowance.textColor = color;
    w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
    return w;
  }

  w.addSpacer(9);
  const info = w.addStack();
  const allowanceStack = info.addStack();
  allowanceStack.layoutVertically();
  const al = allowanceStack.addText("DAILY ALLOWANCE");
  al.font = Font.semiboldSystemFont(9);
  al.textColor = new Color("747985");
  const av = allowanceStack.addText(`${formatMoney(dailyAllowance(s))}/day`);
  av.font = Font.boldSystemFont(15);
  av.textColor = color;
  info.addSpacer();

  const last = latestRecord();
  const lastStack = info.addStack();
  lastStack.layoutVertically();
  if (last) lastStack.url = `${URL_BASE}&action=tx&id=${encodeURIComponent(last.id)}`;
  const lt = lastStack.addText("LAST CAPTURED");
  lt.font = Font.semiboldSystemFont(9);
  lt.textColor = new Color("747985");
  const lv = lastStack.addText(last ? `${formatMoney(last.amount)} · ${truncate(last.merchant, 22)}` : "No transactions");
  lv.font = Font.semiboldSystemFont(11);
  lv.textColor = new Color("e8e9ed");
  if (last) {
    const ld = lastStack.addText(formatShortDate(last.timestamp));
    ld.font = Font.systemFont(9);
    ld.textColor = new Color("8e939e");
  }

  w.addSpacer(8);
  const buttons = w.addStack();
  buttons.spacing = 8;
  widgetButton(buttons, "+ ADD", `${URL_BASE}&action=add`);
  widgetButton(buttons, "HISTORY", `${URL_BASE}&action=history`);
  if (s.needsReview) widgetButton(buttons, "REVIEW", `${URL_BASE}&action=review`, color);

  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  return w;
}

function progressImage(ratio, color) {
  const ctx = new DrawContext();
  ctx.size = new Size(500, 8);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const bg = new Path();
  bg.addRoundedRect(new Rect(0, 0, 500, 8), 4, 4);
  ctx.addPath(bg);
  ctx.setFillColor(new Color("30343d"));
  ctx.fillPath();
  if (ratio > 0) {
    const fg = new Path();
    fg.addRoundedRect(new Rect(0, 0, Math.max(8, 500 * ratio), 8), 4, 4);
    ctx.addPath(fg);
    ctx.setFillColor(color);
    ctx.fillPath();
  }
  return ctx.getImage();
}

function widgetButton(parent, label, url, tint) {
  const box = parent.addStack();
  box.url = url;
  box.setPadding(5, 9, 5, 9);
  box.backgroundColor = new Color("252832");
  box.cornerRadius = 6;
  const text = box.addText(label);
  text.font = Font.boldSystemFont(9);
  text.textColor = tint || new Color("dfe1e7");
}

async function showHome() {
  const s = monthSummary(monthKey(new Date()));
  const reportText = importReport.received
    ? `Inbox: ${importReport.added} added, ${importReport.duplicates} duplicate, ${importReport.ignored} ignored.`
    : "Inbox is empty.";
  const message = [
    `${monthLabel(s.key)}: ${formatSignedMoney(s.balance)} available`,
    `${formatMoney(s.spent)} spent of ${formatMoney(s.effectiveCap)} adjusted cap`,
    `${formatSignedMoney(s.carryIn)} carry-in · ${formatMoney(dailyAllowance(s))}/day`,
    s.needsReview ? `${s.needsReview} transaction(s) need review.` : "No transactions need review.",
    reportText,
  ].join("\n");

  const a = new Alert();
  a.title = `SpendX v${VERSION}`;
  a.message = message;
  a.addAction("Add / Import");
  a.addAction("Current month history");
  a.addAction("Past months");
  a.addAction("Needs review");
  a.addAction("Rules & settings");
  a.addCancelAction("Close");
  const n = await a.presentSheet();
  if (n === 0) await addMenu();
  else if (n === 1) await showHistory(s.key);
  else if (n === 2) await showPastMonths();
  else if (n === 3) await showNeedsReview();
  else if (n === 4) await settingsMenu();
}

async function addMenu() {
  const a = new Alert();
  a.title = "Add or import";
  a.message = "Manual entries and pasted alerts remain only in your Scriptable iCloud folder.";
  a.addAction("Add expense");
  a.addAction("Add credit / refund");
  a.addAction("Paste bank messages or statement rows");
  a.addAction("Process inbox now");
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n === 0) await addManual("expense");
  else if (n === 1) await addManual("credit");
  else if (n === 2) await pasteImport();
  else if (n === 3) await showInboxReport(await processInbox());
}

async function addManual(kind) {
  const a = new Alert();
  a.title = kind === "credit" ? "Add credit / refund" : "Add expense";
  a.message = "Use YYYY-MM-DD HH:MM for a past transaction.";
  a.addTextField("Amount", "");
  a.addTextField("Merchant / paid to", "");
  a.addTextField("Date and time", formatInputDate(new Date()));
  a.addTextField("Note (optional)", "");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0) return;
  const amount = Math.abs(parseMoney(a.textFieldValue(0)));
  const merchant = a.textFieldValue(1).trim() || "Manual transaction";
  const date = parseFlexibleDate(a.textFieldValue(2));
  if (!Number.isFinite(amount) || amount <= 0 || !date) return await errorAlert("Invalid entry", "Check the amount and date, then try again.");
  ledger.push(normalizeRecord({
    id: `${stableId(`${Date.now()}|${amount}|${merchant}`)}-${Date.now()}`,
    timestamp: isoDate(date), amount, merchant,
    note: a.textFieldValue(3).trim(), raw: "", source: "manual",
    autoClass: kind, override: kind, capturedAt: isoDate(new Date()),
  }));
  await saveLedger();
  await infoAlert("Saved", `${formatMoney(amount)} · ${merchant}`);
}

async function pasteImport() {
  const text = Pasteboard.pasteString() || "";
  if (!text.trim()) return await errorAlert("Clipboard is empty", "Copy bank messages or statement rows, then try again.");
  const result = await importPastedText(text);
  if (!result.candidates.length) return await errorAlert("Nothing recognized", "No completed transaction with an amount and usable date/message wording was found.");
  const preview = result.fresh.slice(0, 8).map(r => `${formatShortDate(r.timestamp)} · ${formatMoney(r.amount)} · ${truncate(r.merchant, 28)}`).join("\n");
  const a = new Alert();
  a.title = "Import preview";
  a.message = `${result.candidates.length} recognized\n${result.fresh.length} new\n${result.duplicates} duplicate\n\n${preview}${result.fresh.length > 8 ? "\n…" : ""}`;
  if (result.fresh.length) a.addAction(`Import ${result.fresh.length}`);
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0 || !result.fresh.length) return;
  ledger = ledger.concat(result.fresh);
  await saveLedger();
  await infoAlert("Import complete", `${result.fresh.length} transaction(s) added.`);
}

async function showInboxReport(report) {
  await infoAlert("Inbox processed", `${report.received} item(s) received\n${report.added} added\n${report.duplicates} duplicate\n${report.review} need review\n${report.ignored} ignored`);
}

async function showHistory(key, onlyReview = false) {
  const records = ledger
    .filter(r => monthKey(parseFlexibleDate(r.timestamp)) === key)
    .filter(r => !onlyReview || effectiveClass(r) === "review")
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  const s = monthSummary(key);
  const table = new UITable();
  table.showSeparators = true;

  const header = new UITableRow();
  header.isHeader = true;
  header.height = 56;
  const h = header.addText(`${monthLabel(key)} · ${formatSignedMoney(s.balance)}`, `${formatMoney(s.spent)} spent · ${formatSignedMoney(s.carryIn)} carried`);
  h.titleFont = Font.boldSystemFont(17);
  h.subtitleColor = new Color("7d828d");
  table.addRow(header);

  if (!records.length) {
    const row = new UITableRow();
    row.addText(onlyReview ? "Nothing needs review." : "No transactions in this month.");
    table.addRow(row);
  }

  for (const r of records) {
    const row = new UITableRow();
    row.height = 58;
    row.dismissOnSelect = false;
    const kind = effectiveClass(r);
    const prefix = kind === "credit" ? "−" : (kind === "exclude" ? "○" : (kind === "review" ? "?" : "+"));
    const c = row.addText(`${prefix} ${formatMoney(r.amount)} · ${truncate(r.merchant, 34)}`, `${formatShortDate(r.timestamp)} · ${classLabel(r)}${r.note ? " · " + truncate(r.note, 30) : ""}`);
    c.titleFont = Font.semiboldSystemFont(14);
    c.subtitleColor = kind === "review" ? new Color("f5b942") : new Color("7d828d");
    row.onSelect = async () => { await transactionMenu(r.id); table.reload(); };
    table.addRow(row);
  }
  await table.present(false);
}

async function showPastMonths() {
  const list = allMonthSummaries();
  const a = new Alert();
  a.title = "Past months";
  a.message = "Select a month to inspect or correct its transactions.";
  list.forEach(s => a.addAction(`${monthLabel(s.key)} · ${formatSignedMoney(s.balance)} · ${formatMoney(s.spent)} spent`));
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n >= 0 && n < list.length) await showHistory(list[n].key);
}

async function showNeedsReview() {
  const records = ledger.filter(r => effectiveClass(r) === "review").sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  if (!records.length) return await infoAlert("Needs review", "No transactions need review.");
  const table = new UITable();
  table.showSeparators = true;
  const header = new UITableRow();
  header.isHeader = true;
  header.addText(`Needs review · ${records.length}`, "These entries do not affect the budget until you classify them.");
  table.addRow(header);
  for (const r of records) {
    const row = new UITableRow();
    row.height = 58;
    row.dismissOnSelect = false;
    row.addText(`${formatMoney(r.amount)} · ${truncate(r.merchant, 34)}`, `${formatShortDate(r.timestamp)} · ${truncate(r.raw, 55)}`);
    row.onSelect = async () => { await transactionMenu(r.id); table.reload(); };
    table.addRow(row);
  }
  await table.present(false);
}

async function transactionMenu(id) {
  let index = ledger.findIndex(r => r.id === id);
  if (index < 0) return await errorAlert("Not found", "This transaction is no longer in the ledger.");
  const r = ledger[index];
  const a = new Alert();
  a.title = `${formatMoney(r.amount)} · ${r.merchant}`;
  a.message = `${formatShortDate(r.timestamp)}\nCurrent: ${classLabel(r)}${r.note ? "\n" + r.note : ""}`;
  a.addAction("Count in spend");
  a.addAction("Exclude from budget");
  a.addAction("Mark as credit / refund");
  a.addAction("Use automatic rules");
  a.addAction("Edit transaction");
  a.addAction("Force-add duplicate");
  a.addDestructiveAction("Delete permanently");
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n === 0) r.override = "expense";
  else if (n === 1) r.override = "exclude";
  else if (n === 2) r.override = "credit";
  else if (n === 3) r.override = "auto";
  else if (n === 4) return await editTransaction(id);
  else if (n === 5) {
    const copy = Object.assign({}, r, { id: `${r.id}-copy-${Date.now()}`, source: "forced-duplicate", capturedAt: isoDate(new Date()), forceDuplicate: true });
    ledger.push(copy);
  } else if (n === 6) {
    if (await confirmDelete(r)) ledger.splice(index, 1); else return;
  } else return;
  await saveLedger();
}

async function editTransaction(id) {
  const r = ledger.find(x => x.id === id);
  if (!r) return;
  const a = new Alert();
  a.title = "Edit transaction";
  a.addTextField("Amount", String(r.amount));
  a.addTextField("Merchant / paid to", r.merchant);
  a.addTextField("Date and time", formatInputDate(parseFlexibleDate(r.timestamp)));
  a.addTextField("Note", r.note || "");
  a.addAction("Save changes");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0) return;
  const amount = Math.abs(parseMoney(a.textFieldValue(0)));
  const date = parseFlexibleDate(a.textFieldValue(2));
  if (!Number.isFinite(amount) || amount <= 0 || !date) return await errorAlert("Invalid changes", "Check the amount and date.");
  r.amount = round2(amount);
  r.merchant = a.textFieldValue(1).trim() || "Transaction";
  r.timestamp = isoDate(date);
  r.note = a.textFieldValue(3).trim();
  await saveLedger();
}

async function confirmDelete(r) {
  const a = new Alert();
  a.title = "Delete permanently?";
  a.message = `${formatMoney(r.amount)} · ${r.merchant}\nThis cannot be undone from SpendX.`;
  a.addDestructiveAction("Delete");
  a.addCancelAction("Cancel");
  return await a.presentAlert() === 0;
}

async function settingsMenu() {
  const a = new Alert();
  a.title = "Rules & settings";
  a.message = `Base cap: ${formatMoney(settings.monthlyCap)}\nReserved rent: ${formatMoney(settings.reservedRent)}\nData files stay in iCloud Drive/Scriptable.`;
  a.addAction("Change monthly cap / rent reserve");
  a.addAction("Set current month carry-in override");
  a.addAction("Remove current carry override");
  a.addAction("Keyword rules");
  a.addAction("Show data file names");
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n === 0) await changeBudgetSettings();
  else if (n === 1) await setCarryOverride();
  else if (n === 2) await clearCarryOverride();
  else if (n === 3) await rulesMenu();
  else if (n === 4) await infoAlert("Private data files", `${LEDGER_FILE}\n${RULES_FILE}\n${SETTINGS_FILE}\n${INBOX_FILE}\n\nAll are in iCloud Drive/Scriptable and are never uploaded by the loader.`);
}

async function changeBudgetSettings() {
  const a = new Alert();
  a.title = "Budget settings";
  a.addTextField("Monthly base cap", String(settings.monthlyCap));
  a.addTextField("Rent reserve", String(settings.reservedRent));
  a.addAction("Save");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0) return;
  const cap = positiveNumber(parseMoney(a.textFieldValue(0)), NaN);
  const rent = Math.max(0, finiteNumber(parseMoney(a.textFieldValue(1)), NaN));
  if (!Number.isFinite(cap) || !Number.isFinite(rent)) return await errorAlert("Invalid values", "Enter valid positive numbers.");
  settings.monthlyCap = round2(cap);
  settings.reservedRent = round2(rent);
  await saveSettings();
}

async function setCarryOverride() {
  const key = monthKey(new Date());
  const computed = monthSummary(key).carryIn;
  const a = new Alert();
  a.title = `Set ${monthLabel(key)} carry-in`;
  a.message = `Computed carry-in is ${formatSignedMoney(computed)}. Use a negative value for overspend.`;
  a.addTextField("Carry-in", String(computed));
  a.addAction("Save override");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0) return;
  const value = parseMoney(a.textFieldValue(0));
  if (!Number.isFinite(value)) return await errorAlert("Invalid carry", "Enter a number such as -3175 or 2500.");
  settings.carryOverrides[key] = round2(value);
  await saveSettings();
}

async function clearCarryOverride() {
  const key = monthKey(new Date());
  if (Object.prototype.hasOwnProperty.call(settings.carryOverrides, key)) {
    delete settings.carryOverrides[key];
    await saveSettings();
    await infoAlert("Carry override removed", "SpendX will compute carry-in from the previous month again.");
  } else await infoAlert("No override", "The current month already uses computed carry-forward.");
}

async function rulesMenu() {
  const a = new Alert();
  a.title = "Keyword rules";
  a.message = "Manual transaction choices always override keyword rules.";
  a.addAction("Add force-include keyword");
  a.addAction("Add exclude keyword");
  a.addAction("Add refund / credit keyword");
  a.addAction("View or remove rules");
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n >= 0 && n <= 2) await addRule(["include", "exclude", "credit"][n]);
  else if (n === 3) await removeRule();
}

async function addRule(kind) {
  const a = new Alert();
  a.title = `Add ${kind} keyword`;
  a.addTextField("Keyword or phrase", "");
  a.addAction("Add");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() !== 0) return;
  const value = a.textFieldValue(0).trim().toLowerCase();
  if (!value) return;
  rules[kind] = mergeKeywords(rules[kind], [value]);
  await saveRules();
}

async function removeRule() {
  const rows = [];
  ["include", "exclude", "credit"].forEach(kind => rules[kind].forEach(value => rows.push({ kind, value })));
  if (!rows.length) return await infoAlert("Keyword rules", "There are no keyword rules.");
  const a = new Alert();
  a.title = "Remove a rule";
  rows.forEach(r => a.addAction(`${r.kind.toUpperCase()} · ${r.value}`));
  a.addCancelAction("Cancel");
  const n = await a.presentSheet();
  if (n >= 0 && n < rows.length) {
    const r = rows[n];
    rules[r.kind] = rules[r.kind].filter(x => x !== r.value);
    await saveRules();
  }
}

function latestRecord() {
  return ledger.slice().sort((a, b) => String(b.capturedAt || b.timestamp).localeCompare(String(a.capturedAt || a.timestamp)))[0] || null;
}

function classLabel(r) {
  const kind = effectiveClass(r);
  const manual = r.override && r.override !== "auto";
  if (kind === "expense") return manual ? "FORCED IN" : "EXPENSE";
  if (kind === "credit") return manual ? "FORCED CREDIT" : "CREDIT";
  if (kind === "exclude") return manual ? "EXCLUDED" : "AUTO EXCLUDED";
  return "NEEDS REVIEW";
}

function monthKey(date) {
  const d = parseFlexibleDate(date);
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function addMonths(key, amount) {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  const d = new Date(y, m - 1 + amount, 1, 12, 0, 0);
  return monthKey(d);
}

function monthLabel(key) {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7));
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function parseFlexibleDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return new Date(value);
  if (typeof value === "number") {
    const d = new Date(value < 1e12 ? value * 1000 : value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(value || "").trim();
  if (!s) return null;
  let d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d;
  let m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return buildDate(m[3], m[2], m[1], m[4], m[5]);
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return buildDate(m[1], m[2], m[3], m[4], m[5]);
  return null;
}

function buildDate(year, month, day, hour, minute, ampm) {
  let y = Number(year);
  if (y < 100) y += y >= 70 ? 1900 : 2000;
  let h = Number(hour || 0);
  if (ampm) h = to24(h, ampm);
  const d = new Date(y, Number(month) - 1, Number(day), h, Number(minute || 0), 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function monthNumber(name) {
  return ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(String(name).slice(0, 3).toLowerCase()) + 1;
}

function to24(hour, ampm) {
  let h = Number(hour || 0);
  const x = String(ampm || "").toLowerCase();
  if (x === "pm" && h < 12) h += 12;
  if (x === "am" && h === 12) h = 0;
  return h;
}

function looksLikeDate(s) {
  return /\d{1,4}[\/-]\d{1,2}[\/-]\d{1,4}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(String(s));
}

function parseMoney(value) {
  const s = String(value ?? "").replace(/[₹,\s]/g, "").replace(/^(inr|rs\.?)/i, "");
  const negative = /^-/.test(s) || /\bdr\b/i.test(String(value));
  const n = Number(s.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? (negative ? -Math.abs(n) : n) : NaN;
}

function finiteNumber(value, fallback) {
  const n = typeof value === "number" ? value : parseMoney(value);
  return Number.isFinite(n) ? n : fallback;
}

function positiveNumber(value, fallback) {
  const n = finiteNumber(value, fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function isoDate(d) { return new Date(d).toISOString(); }
function cleanText(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9₹]+/g, " ").trim(); }
function titleCase(s) { return String(s || "").toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); }
function truncate(s, n) { const x = String(s || ""); return x.length > n ? x.slice(0, n - 1) + "…" : x; }
function stableId(s) {
  let h = 2166136261;
  const x = String(s || "");
  for (let i = 0; i < x.length; i++) { h ^= x.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `sc-${(h >>> 0).toString(16)}`;
}

function formatMoney(n) {
  return `₹${Math.abs(round2(n)).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatSignedMoney(n) {
  const v = round2(n);
  return `${v < 0 ? "−" : v > 0 ? "+" : ""}${formatMoney(v)}`;
}

function formatShortDate(value) {
  const d = parseFlexibleDate(value);
  if (!d) return "Unknown date";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) + " " + d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function formatInputDate(d) {
  const x = parseFlexibleDate(d) || new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")} ${String(x.getHours()).padStart(2, "0")}:${String(x.getMinutes()).padStart(2, "0")}`;
}

async function infoAlert(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("OK");
  await a.presentAlert();
}

async function errorAlert(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("OK");
  await a.presentAlert();
}

await main();
