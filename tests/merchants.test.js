const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../merchants.js'), 'utf8');

class Element {
    constructor() {
        this.children = [];
        this.dataset = {};
        this.textContent = '';
        this.hidden = false;
        this.listeners = {};
    }

    appendChild(child) {
        this.children.push(child);
        child.parent = this;
    }

    replaceChildren(...children) {
        this.children = [];
        children.forEach(child => this.appendChild(child));
    }

    replaceWith(other) {
        const index = this.parent.children.indexOf(this);
        this.parent.children[index] = other;
        other.parent = this.parent;
    }

    addEventListener(event, callback) {
        this.listeners[event] = callback;
    }
}

async function render(layout, response, at = '2026-12-04T15:00:00Z') {
    const list = new Element();
    list.dataset.layout = layout;
    const status = new Element();
    const count = new Element();
    const errors = [];
    const urls = [];
    const nodes = { 'merchant-list': list, 'merchant-status': status, 'merchant-count': count };
    const document = {
        getElementById: id => nodes[id] || null,
        createElement: tag => Object.assign(new Element(), { tag })
    };
    vm.runInNewContext(source, {
        document,
        Date: class extends Date {
            constructor(...args) {
                super(...(args.length ? args : [at]));
            }
        },
        fetch: async url => {
            urls.push(url);
            if (response instanceof Error) throw response;
            return response;
        },
        console: { error: (...args) => errors.push(args) }
    });
    await new Promise(resolve => setImmediate(resolve));
    return { list, status, count, errors, urls };
}

const merchants = [
    { id: 1, name: '<Restaurant>', image: 'data:image/png;base64,abc', isTempClosed: false, isComingSoon: false, openingHours: [] },
    { id: 5, name: 'Restaurant nou', image: null, isTempClosed: false, isComingSoon: true, openingHours: [] }
];
const ok = data => ({ ok: true, json: async () => data });

for (const layout of ['landing', 'launch']) {
    test(`${layout} renders backend merchants and coming-soon badge`, async () => {
        const { list, status, count, urls } = await render(layout, ok({ merchants }));
        assert.deepEqual(urls, ['https://app.green-go.ro/api/merchant/name']);
        assert.equal(list.children.length, 2);
        assert.equal(status.hidden, true);
        assert.equal(count.textContent, '1');
        const first = list.children[0];
        const closed = list.children[1];
        assert.equal(closed.tag, 'div');
        assert.equal(closed.href, undefined);
        assert.equal(first.tag, layout === 'landing' ? 'a' : 'div');
        if (layout === 'landing') {
            assert.equal(first.href, 'https://app.green-go.ro/merchant/menu?id=1');
            assert.equal(first.children[0].children[0].src, merchants[0].image);
            assert.equal(first.children[1].textContent, '<Restaurant>');
            assert.equal(closed.children[0].children[0].textContent, 'Imagine indisponibilă');
        } else {
            assert.equal(first.children[0].src, merchants[0].image);
            assert.equal(first.children[1].textContent, '<Restaurant>');
            assert.equal(first.children[2].textContent, 'Partener GreenGO');
            assert.equal(closed.children[0].textContent, 'Imagine indisponibilă');
        }
        assert.equal(closed.children[2].textContent, 'În curând');
        const image = layout === 'landing' ? first.children[0].children[0] : first.children[0];
        image.listeners.error();
        const fallback = layout === 'landing' ? first.children[0].children[0] : first.children[0];
        assert.equal(fallback.textContent, 'Imagine indisponibilă');
    });

    for (const [label, overrides, at, expected] of [
        ['temporary closure', { isTempClosed: true }, undefined, 'Închis'],
        ['coming soon overrides closure', { isComingSoon: true, isTempClosed: true }, undefined, 'În curând'],
        ['before opening', {}, '2026-12-04T13:59:59Z', 'Închis'],
        ['at opening', {}, '2026-12-04T14:00:00Z', null],
        ['before closing', {}, '2026-12-04T19:59:59Z', null],
        ['at closing', {}, '2026-12-04T20:00:00Z', 'Închis'],
        ['day without hours', {}, '2026-12-05T15:00:00Z', 'Închis'],
        ['summer timezone', {}, '2026-07-03T13:00:00Z', null],
        ['summer closing', {}, '2026-07-03T19:00:00Z', 'Închis'],
        ['empty hours match backend unrestricted hours', { openingHours: [] }, undefined, null],
        ['second precision before opening', { openingHours: [{ dayOfWeek: 4, openTime: '16:00:30.5', closeTime: '22:00' }] }, '2026-12-04T14:00:30Z', 'Închis'],
        ['multiple slots', { openingHours: [
            { dayOfWeek: 4, openTime: '09:00', closeTime: '12:00' },
            { dayOfWeek: 4, openTime: '16:00', closeTime: '22:00' }
        ] }, undefined, null],
        ['between slots', { openingHours: [
            { dayOfWeek: 4, openTime: '09:00', closeTime: '12:00' },
            { dayOfWeek: 4, openTime: '18:00', closeTime: '22:00' }
        ] }, undefined, 'Închis'],
        ['Sunday hours', { openingHours: [{ dayOfWeek: 6, openTime: '16:00', closeTime: '22:00' }] }, '2026-12-06T15:00:00Z', null],
        ['midnight', { openingHours: [{ dayOfWeek: 4, openTime: '00:00', closeTime: '01:00' }] }, '2026-12-03T22:00:00Z', null]
    ]) {
        test(`${layout} handles ${label}`, async () => {
            const merchant = {
                ...merchants[0],
                openingHours: [{ dayOfWeek: 4, openTime: '16:00:00', closeTime: '22:00:00' }],
                ...overrides
            };
            const { list, count } = await render(layout, ok({ merchants: [merchant] }), at);
            const card = list.children[0];
            assert.equal(card.tag, layout === 'landing' && !merchant.isComingSoon ? 'a' : 'div');
            assert.equal(card.href, layout === 'landing' && !merchant.isComingSoon
                ? 'https://app.green-go.ro/merchant/menu?id=1' : undefined);
            assert.equal(count.textContent, merchant.isComingSoon ? '0' : '1');
            assert.equal(card.children[2]?.textContent, expected ?? (layout === 'launch' ? 'Partener GreenGO' : undefined));
        });
    }

    test(`${layout} keeps closed merchants active and coming-soon merchants last`, async () => {
        const { list, count } = await render(layout, ok({ merchants: [
            merchants[1],
            { ...merchants[0], id: 7, name: 'Krepe Cafe', isTempClosed: true },
            merchants[0]
        ] }));
        assert.deepEqual(list.children.map(card => card.children[1].textContent),
            ['<Restaurant>', 'Krepe Cafe', 'Restaurant nou']);
        assert.equal(count.textContent, '2');
    });

    test(`${layout} handles an empty merchant list`, async () => {
        const { list, status, count } = await render(layout, ok({ merchants: [] }));
        assert.equal(list.children.length, 0);
        assert.equal(count.textContent, '0');
        assert.equal(status.hidden, false);
        assert.match(status.textContent, /nu sunt restaurante/);
    });

    for (const [label, response] of [
        ['network failure', new Error('offline')],
        ['HTTP error', { ok: false, status: 500 }],
        ['malformed response', ok({ merchants: [{ id: 1 }] })],
        ['missing coming-soon flag', ok({ merchants: [{ ...merchants[0], isComingSoon: undefined }] })],
        ['missing opening hours', ok({ merchants: [{ ...merchants[0], openingHours: undefined }] })],
        ['invalid opening time', ok({ merchants: [{ ...merchants[0], openingHours: [{ dayOfWeek: 4, openTime: '25:00', closeTime: '22:00' }] }] })],
        ['invalid weekday', ok({ merchants: [{ ...merchants[0], openingHours: [{ dayOfWeek: 7, openTime: '16:00', closeTime: '22:00' }] }] })],
        ['null opening hours entry', ok({ merchants: [{ ...merchants[0], openingHours: [null] }] })]
    ]) {
        test(`${layout} reports ${label}`, async () => {
            const { list, status, count, errors } = await render(layout, response);
            assert.equal(list.children.length, 0);
            assert.equal(count.textContent, '—');
            assert.match(status.textContent, /Nu am putut/);
            assert.equal(errors.length, 1);
        });
    }
}
