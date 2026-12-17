const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { promisify } = require('node:util');
const express = require('express');
const sqlite3 = require('sqlite3');
const marriage = require('../routes/marriage');

async function board(t) {
    const app = express();
    const db = app.locals.db = new sqlite3.Database(':memory:');
    const exec = promisify(db.exec.bind(db));
    await exec(readFileSync('database/database.sql', 'utf8'));
    await exec(`INSERT INTO users (fb_id, username) VALUES
        ('1', 'Avery'), ('2', 'Blair'), ('3', 'Casey'), ('4', 'Devon')`);
    await exec(readFileSync('database/marriage.sql', 'utf8'));
    app.set('view engine', 'ejs');
    app.use(express.urlencoded({ extended: true }));
    app.use((req, res, next) => {
        const id = Number(req.get('test-user'));
        req.session = { user: !!id, fb_id: id };
        Object.assign(res.locals, { fb_id: id, isManager: false, isAdmin: false });
        next();
    });
    app.use('/marriage', marriage);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
        server.close();
        await promisify(db.close.bind(db))();
    });
    return async (user, path = '', data) => {
        const result = await fetch(`http://127.0.0.1:${server.address().port}/marriage${path}`, {
            headers: { 'test-user': String(user) },
            method: data ? 'POST' : 'GET',
            body: data && new URLSearchParams(data),
            redirect: 'manual'
        });
        return { status: result.status, location: result.headers.get('location'), html: await result.text() };
    };
}

const draft = { title: 'Pizza <3', terms: 'Split the last slice.' };

test('only signed-in users can post, sign up once and withdraw before selection', async t => {
    const visit = await board(t);
    assert.equal((await visit(0)).location, '/login');
    assert.equal((await visit(0, '', draft)).location, '/login');
    assert.equal((await visit(1, '', { ...draft, terms: '  ' })).status, 400);
    assert.equal((await visit(1, '', draft)).location, '/marriage#contract-1');
    assert.match((await visit(2)).html, /Pizza &lt;3/);
    assert.equal((await visit(1, '/1/signup', {})).status, 409);
    assert.equal((await visit(2, '/1/signup', { pitch: 'Secret pitch' })).status, 303);
    assert.equal((await visit(2, '/1/signup', {})).status, 409);
    assert.match((await visit(1)).html, /Secret pitch/);
    assert.doesNotMatch((await visit(3)).html, /Secret pitch|Blair/);
    assert.equal((await visit(2, '/1/withdraw', {})).status, 303);
    assert.equal((await visit(1, '/1/choose', { candidate: 1 })).status, 409);
});

test('only the poster can pick one active candidate on this contract, even with concurrent choices', async t => {
    const visit = await board(t);
    await visit(1, '', draft);
    await visit(1, '', draft);
    await visit(2, '/1/signup', {});
    await visit(3, '/1/signup', {});
    assert.equal((await visit(2, '/1/choose', { candidate: 1 })).status, 409);
    assert.equal((await visit(1, '/2/choose', { candidate: 1 })).status, 409);
    const choices = await Promise.all([1, 2].map(candidate => visit(1, '/1/choose', { candidate })));
    assert.deepEqual(choices.map(r => r.status).sort(), [303, 409]);
    const [winner, other] = choices[0].status === 303 ? [2, 3] : [3, 2];
    assert.match((await visit(winner)).html, /You were chosen!/);
    assert.doesNotMatch((await visit(other)).html, /You were chosen!/);
    assert.equal((await visit(4, '/1/signup', {})).status, 409);
    assert.equal((await visit(winner, '/1/withdraw', {})).status, 409);
    assert.equal((await visit(1, '/1/choose', { candidate: 1 })).status, 409);
});
