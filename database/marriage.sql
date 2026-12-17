CREATE TABLE IF NOT EXISTS marriage_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id TEXT NOT NULL REFERENCES users(fb_id),
    title TEXT NOT NULL,
    terms TEXT NOT NULL,
    chosen_id INTEGER REFERENCES marriage_candidates(id)
);

CREATE TABLE IF NOT EXISTS marriage_candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id INTEGER NOT NULL REFERENCES marriage_contracts(id),
    fb_id TEXT NOT NULL REFERENCES users(fb_id),
    pitch TEXT NOT NULL,
    UNIQUE (contract_id, fb_id)
);
