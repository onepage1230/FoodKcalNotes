import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { NUTRIENTS, NUTRIENT_KEYS, nutrientTotals } from '../client/nutrients.js';
import { NUTRIENT_GOALS } from '../client/nutrient-goals.js';
import { WEIGHT_MIN, WEIGHT_MAX } from '../client/weight.js';
import { isUnresolved, unresolvedCount } from '../client/unresolved.js';

export const normalize = value => String(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
// 待填項目的 kcalPer100g 是 null，算出來是 0：總計只含已知項目，顯示時要另外標「至少」。
export const kcal = item => Math.round(item.grams * item.kcalPer100g / 100);
// 互斥詞：兩邊名稱分別出現同一組的左右兩側，就一定不是同一種食物（模型也不能推翻）。
const EXCLUSIVE = [
  [['無糖', '零糖', '0糖', '不加糖', '無加糖', '零卡'], ['有糖', '含糖', '加糖', '全糖', '半糖', '微糖', '少糖', '減糖']],
  [['全糖'], ['半糖', '微糖', '少糖', '減糖']],
  [['炸'], ['水煮', '清蒸', '蒸', '烤', '滷', '燙', '涼拌']],
  [['生食', '生的', '未煮'], ['熟', '煮', '蒸', '烤', '炸', '滷', '燙']],
  [['去皮'], ['帶皮', '連皮']],
  [['脫脂', '低脂'], ['全脂']],
];
export function conflicts(a, b) {
  const x = normalize(a); const y = normalize(b);
  const has = (s, words) => words.some(w => s.includes(w));
  // 左側優先：「不加糖」含「加糖」、「未煮」含「煮」，仍應歸在左側。
  const side = (s, left, right) => has(s, left) ? 'L' : has(s, right) ? 'R' : '';
  return EXCLUSIVE.some(([left, right]) => { const p = side(x, left, right); const q = side(y, left, right); return p && q && p !== q; });
}
// 字元雙字組相似度（Dice）；一方完整包含另一方（至少 3 字）也視為相近。
function similarity(a, b) {
  if (!a || !b) return 0;
  const shorter = a.length <= b.length ? a : b; const longer = shorter === a ? b : a;
  if (shorter.length >= 3 && longer.includes(shorter)) return 0.9;
  const grams = s => { const list = []; for (let i = 0; i < s.length - 1; i++) list.push(s.slice(i, i + 2)); return list; };
  const left = grams(a); const right = grams(b);
  if (!left.length || !right.length) return 0;
  const pool = [...right]; let shared = 0;
  for (const g of left) { const index = pool.indexOf(g); if (index >= 0) { shared++; pool.splice(index, 1); } }
  return 2 * shared / (left.length + right.length);
}
const foodText = food => [food.name, ...food.aliases].join(' ');
const bad = message => Object.assign(new Error(message), { status: 400 });
const text = (value, max = 200) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
// 餐點時間：HH:MM（24 小時制）。
export const validTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function safeUrl(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
}
// 條碼的標準形式：12 位（UPC-A）左補 0 成 13 位（EAN-13），其他長度不變；不驗證檢查碼。非字串或格式不符回傳空字串。
export const canonicalBarcode = value => { const code = typeof value === 'string' ? value.trim() : ''; return /^\d{8,14}$/.test(code) ? code.padStart(code.length === 12 ? 13 : 0, '0') : ''; };
export function validateFood(input) {
  const name = text(input?.name, 100);
  const energy = input?.kcalPer100g;
  if (!name || typeof energy !== 'number' || !Number.isFinite(energy) || energy < 0 || energy > 1000)
    throw bad('食物需要名稱，以及 0～1000 的每 100g 熱量。');
  const values = validNutrients(input);
  return { name, aliases: [...new Set((Array.isArray(input.aliases) ? input.aliases : []).map(a => text(a, 100)).filter(Boolean))].slice(0, 20),
    kcalPer100g: energy, source: ['manual', 'web', 'llm', 'label', 'barcode'].includes(input.source) ? input.source : 'manual',
    // barcode：包裝條碼（8～14 位數字），食物的識別欄位而非營養資料的證據；沒有或格式不符為空字串。
    barcode: canonicalBarcode(input.barcode),
    sourceUrl: safeUrl(input.sourceUrl), sourceTitle: text(input.sourceTitle), notes: text(input.notes, 1000), ...values,
    // estimated：哪些營養素是 AI 估算的；只保留有值的營養素欄位。
    estimated: [...new Set(Array.isArray(input.estimated) ? input.estimated : [])].filter(k => NUTRIENT_KEYS.includes(k) && values[k] !== null),
    // barcodeFilled：哪些營養素是條碼資料庫補進去的（等級低於 web／label，可被它們覆蓋）；只保留有值的營養素欄位。
    barcodeFilled: [...new Set(Array.isArray(input.barcodeFilled) ? input.barcodeFilled : [])].filter(k => NUTRIENT_KEYS.includes(k) && values[k] !== null),
    // 整包淨重與一份的克數（條碼商品用，讓下次掃同一條碼的預設克數不變）；0～5000，其他為 null。
    packageGrams: gramsOrNull(input.packageGrams), servingGrams: gramsOrNull(input.servingGrams) };
}
const gramsOrNull = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 5000 ? v : null;
// 營養素可為 null（未知）；有值就必須是範圍內的數字。
function validNutrients(input) {
  const values = {};
  for (const { key, label, unit, max } of NUTRIENTS) {
    const v = input[key];
    if (v === undefined || v === null) { values[key] = null; continue; }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw bad(`營養素「${label}」需為 0～${max} ${unit}（每 100g），或留空。`);
    values[key] = v;
  }
  // 三大營養素不可能超過 100 g；容許 1 g 的四捨五入誤差（例如純油脂類）。
  const macros = ['proteinPer100g', 'fatPer100g', 'carbsPer100g'].reduce((s, k) => s + (values[k] ?? 0), 0);
  if (macros > 101) throw bad('營養素不正確：蛋白質、脂肪、碳水化合物加總超過每 100g。');
  return values;
}
export function validateItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 30) throw bad('每餐需要 1～30 項食物。');
  return items.map(item => {
    const unresolved = isUnresolved(item); // 已有熱量的項目不留標記
    const { barcodeFilled: _filled, ...food } = validateFood(unresolved ? { ...item, kcalPer100g: 0 } : item); // barcodeFilled 只屬於食物庫的食物
    if (typeof item.grams !== 'number' || !Number.isFinite(item.grams) || item.grams <= 0 || item.grams > 5000)
      throw bad('食物重量需要介於 0～5000g 之間。');
    return { ...food, id: text(item.id, 100) || randomUUID(), grams: item.grams,
      foodId: text(item.foodId, 100), matched: !!item.matched, confidence: text(item.confidence, 30),
      portionNote: text(item.portionNote, 500), cache: !!item.cache, recognizedName: text(item.recognizedName, 100),
      // nutrientsEdited：使用者手動改過營養素；只存在餐點項目，不寫入食物庫，也不參與補值。
      nutrientsEdited: !!item.nutrientsEdited,
      // 待填：熱量未知，也不帶任何會寫入食物庫、加別名或補營養素的欄位。
      ...(unresolved && { kcalPer100g: null, unresolved: true, source: 'manual', sourceUrl: '', sourceTitle: '', foodId: '', matched: false, cache: false, recognizedName: '' }) };
  });
}
// today：伺服器本地今天（路由以注入的 now 傳入）。開始日由前端的「今天」決定，裝置時區比伺服器快時可能晚一兩天：
// 這種情況以伺服器今天為準（重新開始計劃不會 400）；更晚的日期仍拒絕。
const START_SLACK_DAYS = 2;
// 每日熱量目標與起點每日目標共用的範圍（kcal）。
const GOAL_MIN = 500, GOAL_MAX = 10000;
function validPlan(p, today) {
  const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (!p || !['f', 'm'].includes(p.sex) || !Number.isInteger(p.age) || !num(p.age, 10, 100) || !num(p.height, 100, 230)
    || !num(p.weight, WEIGHT_MIN, WEIGHT_MAX) || !num(p.target, WEIGHT_MIN, WEIGHT_MAX) || ![1.2, 1.375, 1.55, 1.725].includes(p.activity))
    throw bad('減重目標資料不正確，請檢查性別、年齡、身高、體重、目標與活動量。');
  if (!validDate(today)) throw new TypeError('updatePreferences：儲存計劃需要 today（YYYY-MM-DD，伺服器本地今天）');
  const latest = new Date(Date.parse(today) + START_SLACK_DAYS * 864e5).toISOString().slice(0, 10);
  if (p.startDate !== undefined && (!validDate(p.startDate) || p.startDate > latest)) throw bad('計劃開始日期不正確。');
  const startDate = p.startDate && (p.startDate > today ? today : p.startDate);
  // startGoal：起點設定當下的每日熱量目標（GLOSSARY：起點每日目標），範圍同每日目標；舊計劃沒有此欄位。
  if (p.startGoal !== undefined && !(Number.isInteger(p.startGoal) && p.startGoal >= GOAL_MIN && p.startGoal <= GOAL_MAX)) throw bad(`起點每日目標不正確，需為 ${GOAL_MIN}～${GOAL_MAX} kcal 的整數。`);
  return { sex: p.sex, age: p.age, height: p.height, weight: p.weight, target: p.target, activity: p.activity, ...(startDate && { startDate }), ...(p.startGoal !== undefined && { startGoal: p.startGoal }) };
}
// 營養目標覆寫：patch 合併到既有覆寫，單項 null 清除；欄位依類型（下限 min、上限 max、範圍兩者且 min ≤ max）。
function validNutrientGoals(patch, current) {
  const fail = () => { throw bad('營養目標不正確，請輸入合理範圍內的數字，範圍的下限不可大於上限。'); };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail();
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const goal = NUTRIENT_GOALS.find(g => g.total === key); if (!goal) fail();
    if (value === null) { delete next[key]; continue; }
    const fields = { min: ['min'], max: ['max'], range: ['min', 'max'] }[goal.type]; const [lo, hi] = goal.limit;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== [...fields].sort().join()
      || fields.some(f => typeof value[f] !== 'number' || !Number.isFinite(value[f]) || value[f] < lo || value[f] > hi)
      || (goal.type === 'range' && value.min > value.max)) fail();
    next[key] = Object.fromEntries(fields.map(f => [f, value[f]]));
  }
  return next;
}
export function validPhoto(photo) {
  if (!photo) return '';
  if (typeof photo !== 'string' || photo.length > 3_000_000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))
    throw bad('照片格式或大小不符，請重新選擇 JPG、PNG 或 WebP。');
  return photo;
}

// barcode：使用者看過才保存的社群資料，與自動查詢的來源一起走「保存時寫入食物庫」；補營養素時等級低於 web／label（見 mergeNutrients）。
const AUTOMATED = ['web', 'llm', 'label', 'barcode'];
// 條碼附到既有食物前的同一商品檢查：食物的每 100g 熱量與項目的差距在 max(5 kcal, 15%) 以內。同名但熱量差很多多半是另一個商品。
const kcalClose = (foodKcal, itemKcal) => typeof itemKcal === 'number' && Number.isFinite(itemKcal) && Math.abs(foodKcal - itemKcal) <= Math.max(5, 0.15 * foodKcal);
// ADR 0010 的快取例外：只改營養素欄位。null 可被任何值補上（估算值帶 estimated；條碼資料庫的值記在 barcodeFilled）；
// 估算欄位與 barcodeFilled 欄位只能被有出處（web／label、非命中、不在項目 estimated）的值覆蓋並移出這兩個清單；
// 條碼資料庫等級最低：只補 null，不取代估算值，也不覆蓋任何已有的值；有出處的欄位不動。
export function mergeNutrients(food, item) {
  const estimated = new Set(food.estimated || []); const filled = new Set(food.barcodeFilled || []); const itemEstimated = new Set(item.estimated || []);
  const sourced = !item.matched && ['web', 'label'].includes(item.source), fromBarcode = !item.matched && item.source === 'barcode';
  let changed = false;
  for (const key of NUTRIENT_KEYS) {
    const value = item[key] ?? null;
    if (value === null) continue;
    const guess = itemEstimated.has(key);
    if ((food[key] ?? null) === null) { food[key] = value; if (guess) estimated.add(key); else if (fromBarcode) filled.add(key); changed = true; }
    else if ((estimated.has(key) || filled.has(key)) && sourced && !guess) { food[key] = value; estimated.delete(key); filled.delete(key); changed = true; }
  }
  food.estimated = NUTRIENT_KEYS.filter(k => estimated.has(k)); food.barcodeFilled = NUTRIENT_KEYS.filter(k => filled.has(k));
  return changed;
}

// shared：主日誌。朋友日誌的食物相關方法都改用主日誌的共用食物庫；餐點、設定與 meta 各自保存。
// photoLimit：餐點照片最多保留幾張（0 不限，朋友日誌由 server.js 設定）；超過時清掉最早存入的照片，餐點與品項保留。
export function createJournal(filename, { foods: shared = null, photoLimit = 0 } = {}) {
  const db = new DatabaseSync(filename);
  // 有照片上限的日誌改為 incremental auto_vacuum，清掉的照片空間才能還給磁碟；舊檔需要 VACUUM 一次才能切換。
  if (photoLimit && db.prepare('PRAGMA auto_vacuum').get().auto_vacuum !== 2) db.exec('PRAGMA auto_vacuum=INCREMENTAL; VACUUM;');
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS foods (id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS meals (id TEXT PRIMARY KEY, day TEXT NOT NULL, time TEXT NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL, photo TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS meals_day ON meals(day);
    CREATE TABLE IF NOT EXISTS weights (day TEXT PRIMARY KEY, kg REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at TEXT NOT NULL, text TEXT NOT NULL, photo TEXT NOT NULL,
      steps TEXT NOT NULL DEFAULT '[]', result TEXT, error TEXT NOT NULL DEFAULT '');
  `);
  const jobColumns = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!jobColumns.includes('meal_id')) db.exec("ALTER TABLE jobs ADD COLUMN meal_id TEXT NOT NULL DEFAULT ''");
  if (!jobColumns.includes('kind')) db.exec("ALTER TABLE jobs ADD COLUMN kind TEXT NOT NULL DEFAULT 'analyze'");
  if (!jobColumns.includes('barcode')) db.exec("ALTER TABLE jobs ADD COLUMN barcode TEXT NOT NULL DEFAULT ''"); // 改拍營養標示時帶的條碼，重試沿用
  // 背景分析在伺服器重啟時中斷，無法續跑。
  db.prepare("UPDATE jobs SET status='error', error=? WHERE status='running'").run('伺服器重新啟動，請重試。');
  // 照片上限：依存入順序（created_at）保留最新的 photoLimit 張，keep 這筆（剛保存的餐點）一定保留；有清掉才回收空間。
  function trimPhotos(keep = '') {
    if (!photoLimit) return 0;
    const { changes } = db.prepare("UPDATE meals SET photo='' WHERE id IN (SELECT id FROM meals WHERE photo<>'' ORDER BY id=? DESC, created_at DESC, rowid DESC LIMIT -1 OFFSET ?)").run(keep, photoLimit);
    if (changes) db.exec('PRAGMA incremental_vacuum');
    return changes;
  }
  trimPhotos(); // 開啟時先整理（上限生效前存的照片）
  const getMeta = key => db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value ?? '';
  const setMeta = (key, value) => db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  // 日誌識別值：第一次開啟時產生的隨機值，之後不變、也跟著快照還原；前端用它確認換 session 後還是同一本日誌。已存在就不寫，另一個程序（維護腳本）同時開啟也不會換掉。
  db.prepare("INSERT OR IGNORE INTO meta VALUES('journalId',?)").run(randomUUID());
  // 營養目標上線日期（伺服器本地日期）：第一次開啟時寫入，已存在不覆蓋；之前的日子不套用目標與提示。各日誌（含朋友）各自記錄。
  if (!getMeta('nutrientGoalsSince')) { const now = new Date(); setMeta('nutrientGoalsSince', new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)); }
  function foods(query = '') {
    const all = db.prepare('SELECT id,data FROM foods ORDER BY name').all().map(row => ({ ...JSON.parse(row.data), id: row.id }));
    const q = normalize(query);
    return q ? all.filter(f => [f.name, ...f.aliases].some(s => normalize(s).includes(q))) : all;
  }
  function findFood(names) {
    const keys = names.map(normalize).filter(Boolean); const wanted = names.join(' ');
    // 同義名稱可能較籠統（例如「加多寶涼茶」），所以完全命中也要通過互斥詞檢查。
    const list = foods().filter(f => !conflicts(wanted, foodText(f)));
    // 依序比對：主名稱優先，模型給的同義名稱可能有誤（如把滷蛋當成茶葉蛋的別名），只在主名稱沒命中時才用。
    for (const key of keys) {
      const hit = list.find(f => normalize(f.name) === key) || list.find(f => f.aliases.some(alias => normalize(alias) === key));
      if (hit) return hit;
    }
    return null;
  }
  // 沒有完全命中時，找名稱相近、且沒有互斥詞的候選，交給模型判斷是否同一種。
  function candidates(names, limit = 5) {
    const keys = names.map(normalize).filter(Boolean); const wanted = names.join(' ');
    return foods().filter(f => !conflicts(wanted, foodText(f)))
      .map(f => ({ food: f, score: Math.max(...[f.name, ...f.aliases].flatMap(s => keys.map(k => similarity(k, normalize(s))))) }))
      .filter(c => c.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, limit).map(c => c.food);
  }
  // 使用者確認「是同一種」後，把模型這次取的名稱記成同義名稱，下次直接命中。
  function addAliases(id, names) {
    const row = db.prepare('SELECT data FROM foods WHERE id=?').get(id);
    if (!row) return;
    const food = JSON.parse(row.data); const known = new Set([food.name, ...food.aliases].map(normalize));
    const added = names.filter(n => typeof n === 'string' && n.trim() && !known.has(normalize(n)) && known.add(normalize(n)));
    if (!added.length || food.aliases.length >= 20) return;
    food.aliases = [...food.aliases, ...added.map(n => n.trim().slice(0, 100))].slice(0, 20);
    db.prepare('UPDATE foods SET data=? WHERE id=?').run(JSON.stringify(food), id);
  }
  // 保存餐點時補上或覆蓋既有食物的營養素（規則見 mergeNutrients）；熱量、名稱、來源與別名不動。
  function fillNutrients(id, item) {
    const row = db.prepare('SELECT data FROM foods WHERE id=?').get(id);
    if (!row) return;
    const food = JSON.parse(row.data);
    if (!mergeNutrients(food, item)) return;
    // 合併後不合格（例如三大營養素加總超過 100 g）就不補，不讓整餐保存失敗。
    try { db.prepare('UPDATE foods SET data=? WHERE id=?').run(JSON.stringify(validateFood(food)), id); } catch { /* 保留原資料 */ }
  }
  // 食物庫在 app 內不能手動修改；只有保存餐點時自動快取，以及維護者用腳本整理。
  function putFood(input, overwrite = true) {
    const food = validateFood(input);
    const existing = db.prepare('SELECT id FROM foods WHERE normalized=?').get(normalize(food.name));
    if (existing && !overwrite) return existing.id;
    const id = existing?.id || randomUUID();
    db.prepare('INSERT INTO foods(id,name,normalized,data) VALUES(?,?,?,?) ON CONFLICT(normalized) DO UPDATE SET name=excluded.name,data=excluded.data')
      .run(id, food.name, normalize(food.name), JSON.stringify(food));
    return id;
  }
  // 保存時要寫入食物庫的項目：同名已有食物就沿用（不覆蓋）。帶條碼的項目只有在能確認是同一商品（熱量在容差內）時才沿用，
  // 否則回傳空字串：不寫入、不指向那個食物（食物庫同名唯一，寫不進新食物就不寫）。
  function cacheFood(item) {
    const food = validateFood(item); const existing = db.prepare('SELECT id,data FROM foods WHERE normalized=?').get(normalize(food.name));
    if (!existing) return putFood(food);
    return food.barcode && !kcalClose(JSON.parse(existing.data).kcalPer100g, food.kcalPer100g) ? '' : existing.id;
  }
  // 使用者確認品名後把條碼附到既有食物：只有食物的熱量與項目的 kcalPer100g 在容差內（確認是同一商品）才附；
  // 還沒有條碼、且這個條碼不屬於任何食物時才附上，不改其他欄位。回傳是否確認為同一商品（呼叫端據此決定能不能補營養素）。
  function setBarcode(id, input, kcalPer100g) {
    const code = canonicalBarcode(input); const row = db.prepare('SELECT data FROM foods WHERE id=?').get(id);
    if (!row || !code) return false;
    const food = JSON.parse(row.data);
    if (!kcalClose(food.kcalPer100g, kcalPer100g)) return false;
    if (!food.barcode && !findByBarcode(code)) db.prepare('UPDATE foods SET data=? WHERE id=?').run(JSON.stringify({ ...food, barcode: code }), id);
    return true;
  }
  // 以條碼精確比對（12 位先補成 13 位）；同一條碼對應多個食物時取最早存入的（rowid 最小）。
  function findByBarcode(input) {
    const code = canonicalBarcode(input);
    const row = code ? db.prepare("SELECT id,data FROM foods WHERE json_extract(data,'$.barcode')=? ORDER BY rowid LIMIT 1").get(code) : null;
    return row ? { ...JSON.parse(row.data), id: row.id } : null;
  }
  const local = { foods, findFood, findByBarcode, setBarcode, candidates, addAliases, putFood, cacheFood, fillNutrients };
  const library = shared ? Object.fromEntries(Object.keys(local).map(key => [key, shared[key]])) : local;
  // 一次性搬移：朋友日誌原有的自動查詢食物（web/llm/label）複製到共用庫，同名不覆蓋；原表保留不動。
  if (shared && !getMeta('foodsMigrated')) {
    for (const food of foods()) if (AUTOMATED.includes(food.source)) try { shared.putFood(food, false); } catch { /* 不合格的舊資料留在原表 */ }
    setMeta('foodsMigrated', new Date().toISOString());
  }
  function preferences() {
    const values = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, JSON.parse(r.value)]));
    return { goal: 1800, fallback: 'web', model: '', name: '我', plan: null, nutrientGoals: {}, ...values };
  }
  function updatePreferences(input, { today } = {}) { // today：伺服器本地今天，只有儲存計劃時需要（路由以注入的時鐘傳入）
    const next = preferences();
    if ('goal' in input) {
      if (!Number.isInteger(input.goal) || input.goal < GOAL_MIN || input.goal > GOAL_MAX) throw bad(`每日目標需為 ${GOAL_MIN}～${GOAL_MAX} kcal。`);
      next.goal = input.goal;
    }
    if ('fallback' in input) {
      if (!['web', 'llm'].includes(input.fallback)) throw bad('缺資料處理方式不正確。');
      next.fallback = input.fallback;
    }
    if ('model' in input) next.model = text(input.model, 100);
    if ('name' in input) next.name = text(input.name, 12) || '我';
    if ('plan' in input) next.plan = input.plan === null ? null : validPlan(input.plan, today);
    if ('nutrientGoals' in input) next.nutrientGoals = input.nutrientGoals === null ? {} : validNutrientGoals(input.nutrientGoals, next.nutrientGoals);
    for (const [key, value] of Object.entries(next)) db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
    return next;
  }
  // 體重紀錄（spec weight-tracking）：每天最多一筆，同一天再記即覆蓋；公斤保存到小數一位。「不得晚於今天」由路由以注入的時鐘檢查。
  const weights = () => db.prepare('SELECT day,kg FROM weights ORDER BY day').all().map(r => ({ day: r.day, kg: r.kg }));
  function setWeight(day, kg) {
    if (!validDate(day)) throw bad('日期格式不正確。');
    if (typeof kg !== 'number' || !Number.isFinite(kg) || kg < WEIGHT_MIN || kg > WEIGHT_MAX) throw bad(`體重不正確，請輸入 ${WEIGHT_MIN}–${WEIGHT_MAX} 公斤。`);
    const value = Math.round(kg * 10) / 10;
    db.prepare('INSERT INTO weights VALUES(?,?) ON CONFLICT(day) DO UPDATE SET kg=excluded.kg').run(day, value);
    return { day, kg: value };
  }
  const deleteWeight = day => db.prepare('DELETE FROM weights WHERE day=?').run(day).changes;
  // 目前體重：最新一筆紀錄；沒有紀錄時用計劃裡的體重；都沒有為 null。
  function currentWeight() {
    const latest = db.prepare('SELECT day,kg FROM weights ORDER BY day DESC LIMIT 1').get();
    if (latest) return { kg: latest.kg, day: latest.day, source: 'record' };
    const planned = preferences().plan?.weight;
    return typeof planned === 'number' ? { kg: planned, day: null, source: 'plan' } : null;
  }
  const weightState = () => ({ weights: weights(), current: currentWeight() }); // 體重 API 共用的回應
  function readMeal(row, withPhoto = true) {
    const items = JSON.parse(row.items);
    return { id: row.id, day: row.day, time: row.time, name: row.name, items, kcal: items.reduce((s, i) => s + kcal(i), 0), nutrients: nutrientTotals(items),
      ...(withPhoto ? { photo: row.photo } : {}), hasPhoto: !!row.photo };
  }
  function meals(day) {
    if (!validDate(day)) throw bad('日期格式不正確。');
    return db.prepare('SELECT * FROM meals WHERE day=? ORDER BY time DESC,created_at DESC').all(day).map(row => readMeal(row, false));
  }
  // 候選餐點用：from（含）之後的所有餐點，新到舊；只取候選歸納需要的 id、day、time、name、items（不讀照片、不算總量）。
  function mealsSince(from) {
    if (!validDate(from)) throw bad('日期格式不正確。');
    return db.prepare('SELECT id,day,time,name,items FROM meals WHERE day>=? ORDER BY day DESC,time DESC,created_at DESC').all(from)
      .map(({ id, day, time, name, items }) => ({ id, day, time, name, items: JSON.parse(items) }));
  }
  // 當日營養素：所有餐點的所有項目一起算，未知數是項目數（與 nutrientTotals 一致）。
  function dayNutrients(day) { return nutrientTotals(meals(day).flatMap(m => m.items)); }
  function meal(id) { const row = db.prepare('SELECT * FROM meals WHERE id=?').get(id); return row ? readMeal(row) : null; }
  const barcodeOf = item => (item.matched || AUTOMATED.includes(item.source)) ? item.barcode : ''; // 使用者確認品名並保存：不論營養數字來源（含 llm 估算）都附條碼；改過的手動項目不附；附到既有食物時另看熱量是否相近
  function saveMeal(input, { shareFoods = true } = {}) {
    if (!validDate(input.day) || !validTime(input.time)) throw bad('日期或時間不正確。');
    const items = validateItems(input.items); const photo = validPhoto(input.photo);
    const name = text(input.name, 120) || text(items.map(i => i.name).join('、'), 120);
    const id = text(input.id, 100) || randomUUID();
    if (input.id && !meal(id)) throw Object.assign(new Error('找不到餐點。'), { status: 404 });
    db.exec('BEGIN IMMEDIATE');
    try {
      // 確認保存時，未修改的自動查詢結果寫入共用食物庫（可能在另一個檔案，不在這個交易內）；不覆蓋已有資料。
      // shareFoods=false（未開 FRIENDS_CACHE 的朋友）：完全不寫共用食物庫。
      if (shareFoods) {
        const same = new Set(); // 帶條碼且確認與食物庫的食物是同一商品的項目
        for (const item of items) {
          const code = barcodeOf(item);
          if (item.cache && !item.matched && AUTOMATED.includes(item.source)) item.foodId = (code && library.findByBarcode(code)?.id) || library.cacheFood({ ...item, barcode: code });
          if (code && item.foodId && library.setBarcode(item.foodId, code, item.kcalPer100g)) same.add(item);
        }
        for (const item of items) if (item.matched && item.foodId && item.recognizedName) library.addAliases(item.foodId, [item.recognizedName]);
        // 營養素補值（ADR 0010）：命中項目，或剛寫入／已存在的自動來源項目；改過營養素的項目不參與。帶條碼的項目還要確認是同一商品。
        // 改過名稱或熱量會變成 manual、非命中（不屬自動來源），背景存檔的 LLM 估算 cache=false，都不會進來。
        // 命中項目的 source 是食物庫的來源（可能是維護者匯入的 manual），不代表使用者改過。
        for (const item of items) if (item.foodId && (item.matched || (item.cache && AUTOMATED.includes(item.source))) && !item.nutrientsEdited && (!barcodeOf(item) || same.has(item)))
          library.fillNutrients(item.foodId, item);
      }
      db.prepare('INSERT INTO meals VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET day=excluded.day,time=excluded.time,name=excluded.name,items=excluded.items,photo=excluded.photo')
        .run(id, input.day, input.time, name, JSON.stringify(items), photo, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    if (photo) trimPhotos(id);
    return meal(id);
  }
  function week(day) {
    if (!validDate(day)) throw bad('日期格式不正確。');
    return Array.from({ length: 7 }, (_, index) => {
      const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - d.getUTCDay() + index);
      const key = d.toISOString().slice(0, 10); const list = meals(key), items = list.flatMap(m => m.items);
      return { day: key, kcal: list.reduce((sum, m) => sum + m.kcal, 0), count: list.length, items: items.length, unresolved: unresolvedCount(items) };
    });
  }
  // 連勝：從今天（今天還沒記錄則從昨天）往回數，連續「有記錄且總熱量不超過目前目標」的天數。
  // 有待填項目、已知熱量又沒超標的日子還不能確定，不計入也不中斷；已知熱量就超標則中斷。
  function streak(today) {
    const goal = preferences().goal, prev = d => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
    let n = 0, expect = today, day = null, total = 0, unresolved = 0;
    const ok = () => (day === expect || (expect === today && day === prev(today))) && total <= goal && (expect = prev(day), n += unresolved ? 0 : 1, true);
    for (const r of db.prepare('SELECT day, items FROM meals WHERE day <= ? ORDER BY day DESC').iterate(today)) {
      if (r.day !== day) { if (day && !ok()) return n; day = r.day; total = 0; unresolved = 0; }
      const items = JSON.parse(r.items); total += items.reduce((t, i) => t + kcal(i), 0); unresolved += unresolvedCount(items);
    }
    if (day) ok();
    return n;
  }
  // 管理員檢視用：日誌擁有者等中繼資料、統計與跨日期的最近餐點（不含照片）。
  function stats() {
    const m = db.prepare('SELECT COUNT(*) AS count, MIN(day) AS first, MAX(day) AS last, MAX(created_at) AS updated FROM meals').get();
    const items = db.prepare('SELECT items FROM meals').all().flatMap(r => JSON.parse(r.items));
    return { meals: m.count, firstDay: m.first || '', lastDay: m.last || '', updatedAt: m.updated || '',
      kcalTotal: items.reduce((sum, i) => sum + kcal(i), 0), items: items.length, unresolved: unresolvedCount(items),
      foods: library.foods().length, goal: preferences().goal };
  }
  function recentMeals(limit = 100) {
    return db.prepare('SELECT * FROM meals ORDER BY day DESC,time DESC,created_at DESC LIMIT ?').all(Math.min(Math.max(1, limit | 0), 500)).map(row => readMeal(row, false));
  }
  // 背景分析工作：每本日誌最多保留最新 20 筆。
  const readJob = (row, withPhoto) => ({ id: row.id, kind: row.kind, status: row.status, createdAt: row.created_at, text: row.text, hasPhoto: !!row.photo, barcode: row.barcode,
    steps: JSON.parse(row.steps), error: row.error, mealId: row.meal_id, ...(row.result ? { result: JSON.parse(row.result) } : {}), ...(withPhoto ? { photo: row.photo } : {}) });
  function createJob({ text: input, photo = '', kind = 'analyze', mealId = '', barcode = '' }) {
    const id = randomUUID();
    db.prepare("INSERT INTO jobs(id,kind,status,created_at,text,photo,meal_id,barcode) VALUES(?,?,'running',?,?,?,?,?)").run(id, kind, new Date().toISOString(), input, photo, mealId, barcode);
    db.prepare('DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT 20)').run();
    return id;
  }
  function updateJob(id, { status, steps, result, error, mealId }) {
    db.prepare('UPDATE jobs SET status=COALESCE(?,status), steps=COALESCE(?,steps), result=COALESCE(?,result), error=COALESCE(?,error), meal_id=COALESCE(?,meal_id) WHERE id=?')
      .run(status ?? null, steps ? JSON.stringify(steps) : null, result ? JSON.stringify(result) : null, error ?? null, mealId ?? null, id);
  }
  // 已完成的工作若對應餐點已被刪除，就一併移除，避免首頁一直顯示「已自動記錄」。
  const listJobs = () => {
    db.prepare("DELETE FROM jobs WHERE status='done' AND meal_id<>'' AND meal_id NOT IN (SELECT id FROM meals)").run();
    return db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT 20').all().map(row => readJob(row, false));
  };
  function getJob(id) { const row = db.prepare('SELECT * FROM jobs WHERE id=?').get(id); return row ? readJob(row, true) : null; }
  const deleteJob = id => db.prepare('DELETE FROM jobs WHERE id=?').run(id).changes;
  // 照片上限與目前張數（設定頁說明用）；沒有上限時為 null。
  const photoQuota = () => photoLimit ? { limit: photoLimit, count: db.prepare("SELECT COUNT(*) AS n FROM meals WHERE photo<>''").get().n } : null;
  return { close: () => db.close(), photoQuota, getMeta, setMeta, stats, recentMeals, ...library, preferences, updatePreferences, weights, setWeight, deleteWeight, currentWeight, weightState, meals, mealsSince, dayNutrients, meal, saveMeal, week, streak,
    createJob, updateJob, listJobs, getJob, deleteJob,
    deleteMeal: id => { db.prepare("DELETE FROM jobs WHERE status='done' AND meal_id=?").run(id); return db.prepare('DELETE FROM meals WHERE id=?').run(id).changes; },
    exportData: () => ({ version: 1, settings: preferences(), weights: weights(), foods: library.foods(), meals: db.prepare('SELECT * FROM meals ORDER BY day,time').all().map(row => readMeal(row)) }),
  };
}
