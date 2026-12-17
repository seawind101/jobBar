const router = require('express').Router();
const isAuthenticated = require('../middleware/isAuthenticated');

router.use(isAuthenticated, (req, res, next) => {
    if (req.method === 'POST' && req.get('Sec-Fetch-Site') === 'cross-site') {
        return res.sendStatus(403);
    }
    req.app.locals.db.get('SELECT fb_id, username FROM users WHERE fb_id = ?',
        [req.session.fb_id], (err, user) => {
            if (err) return next(err);
            if (!user) return res.status(404).send('User not found');
            res.locals.user = user;
            next();
        });
});

function renderBoard(req, res, next, error = '') {
    const viewer = res.locals.user.fb_id;
    // Only load individual signups for the owner of an open contract.
    req.app.locals.db.all(`
        SELECT m.id, m.title, m.terms, poster.username AS poster, m.owner_id = $viewer AS mine,
               m.chosen_id, partner.username AS partner, chosen.fb_id = $viewer AS selected,
               (SELECT COUNT(*) FROM marriage_candidates WHERE contract_id = m.id) AS total,
               EXISTS (SELECT 1 FROM marriage_candidates
                       WHERE contract_id = m.id AND fb_id = $viewer) AS signed_up,
               c.id AS candidate_id, u.username AS candidate, c.pitch
        FROM marriage_contracts m
        JOIN users poster ON poster.fb_id = m.owner_id
        LEFT JOIN marriage_candidates chosen ON chosen.id = m.chosen_id
        LEFT JOIN users partner ON partner.fb_id = chosen.fb_id
        LEFT JOIN marriage_candidates c ON c.contract_id = m.id
            AND m.owner_id = $viewer AND m.chosen_id IS NULL
        LEFT JOIN users u ON u.fb_id = c.fb_id
        ORDER BY m.id DESC, c.id
    `, { $viewer: viewer }, (err, rows) => {
        if (err) return next(err);
        const contracts = new Map();
        for (const { candidate_id, candidate, pitch, ...contract } of rows) {
            if (!contracts.has(contract.id)) {
                contracts.set(contract.id, { ...contract, candidates: [] });
            }
            if (candidate_id) {
                contracts.get(contract.id).candidates.push({ id: candidate_id, name: candidate, pitch });
            }
        }
        const all = [...contracts.values()];
        res.render('marriage', {
            open: all.filter(c => !c.chosen_id),
            matches: all.filter(c => c.chosen_id),
            error,
            draft: req.body || {}
        });
    });
}

router.get('/', renderBoard);

function field(value) {
    return typeof value === 'string' ? value.trim() : '';
}

router.post('/', (req, res, next) => {
    const title = field(req.body?.title);
    const terms = field(req.body?.terms);
    if (!title || title.length > 80 || !terms || terms.length > 600) {
        return renderBoard(req, res.status(400), next, 'Enter a title (up to 80 characters) and terms (up to 600 characters).');
    }
    req.app.locals.db.run('INSERT INTO marriage_contracts (owner_id, title, terms) VALUES (?, ?, ?)',
        [res.locals.user.fb_id, title, terms], function (err) {
            if (err) return next(err);
            res.redirect(303, '/marriage#contract-' + this.lastID);
        });
});

router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return res.sendStatus(400);
    next();
});

// Check eligibility in the write itself, so simultaneous submissions cannot reopen a match.
function changeContract(req, res, next, sql, params, failure) {
    req.app.locals.db.run(sql, {
        $contract: req.params.id,
        $viewer: res.locals.user.fb_id,
        ...params
    }, function (err) {
        if (err) return next(err);
        if (!this.changes) return renderBoard(req, res.status(409), next, failure);
        res.redirect(303, '/marriage#contract-' + req.params.id);
    });
}

router.post('/:id/signup', (req, res, next) => {
    const pitch = field(req.body?.pitch);
    if (pitch.length > 160) {
        return renderBoard(req, res.status(400), next, 'Keep your pitch to 160 characters or fewer.');
    }
    changeContract(req, res, next, `
        INSERT INTO marriage_candidates (contract_id, fb_id, pitch)
        SELECT id, $viewer, $pitch FROM marriage_contracts
        WHERE id = $contract AND owner_id <> $viewer AND chosen_id IS NULL
        ON CONFLICT (contract_id, fb_id) DO NOTHING
    `, { $pitch: pitch }, 'You can only sign up once on someone else’s open contract.');
});

router.post('/:id/withdraw', (req, res, next) => {
    changeContract(req, res, next, `
        DELETE FROM marriage_candidates WHERE contract_id = $contract AND fb_id = $viewer
          AND EXISTS (SELECT 1 FROM marriage_contracts WHERE id = $contract AND chosen_id IS NULL)
    `, {}, 'That signup is no longer open for withdrawal.');
});

router.post('/:id/choose', (req, res, next) => {
    const candidate = field(req.body?.candidate);
    if (!/^[1-9]\d*$/.test(candidate) || !Number.isSafeInteger(Number(candidate))) {
        return renderBoard(req, res.status(400), next, 'Select one candidate first.');
    }
    changeContract(req, res, next, `
        UPDATE marriage_contracts SET chosen_id = $candidate
        WHERE id = $contract AND owner_id = $viewer AND chosen_id IS NULL
          AND EXISTS (SELECT 1 FROM marriage_candidates
                      WHERE id = $candidate AND contract_id = $contract AND fb_id <> $viewer)
    `, { $candidate: candidate }, 'Only the poster can choose a current candidate on an open contract.');
});

module.exports = router;
