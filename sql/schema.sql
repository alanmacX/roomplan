PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS studio(plan TEXT PRIMARY KEY, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage_daily(plan TEXT, day TEXT, device TEXT, room TEXT, kwh REAL, cost REAL, PRIMARY KEY(plan,day,device,room));
CREATE TABLE IF NOT EXISTS plans(
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS device_types(
    code TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scenes(
    plan TEXT NOT NULL,
    scene_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (plan, scene_id)
);
CREATE TABLE IF NOT EXISTS automations(
    plan TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (plan, rule_id)
);
CREATE TABLE IF NOT EXISTS events(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan TEXT NOT NULL,
    device TEXT,
    ts REAL NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'system',
    actor TEXT,
    message TEXT NOT NULL,
    state TEXT
);
CREATE INDEX IF NOT EXISTS event_lookup ON events(plan, device, id);
