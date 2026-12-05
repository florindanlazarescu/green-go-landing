const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

class Element {
    constructor() {
        this.children = [];
        this.textContent = '';
        this.hidden = false;
    }

    append(...children) {
        this.children.push(...children);
    }

    appendChild(child) {
        this.append(child);
    }

    replaceChildren(...children) {
        this.children = children;
    }
}

async function render(promotions) {
    const carousel = new Element();
    const status = new Element();
    const heading = new Element();
    const swiper = new Element();
    swiper.hidden = true;
    const errors = [];
    const urls = [];
    const nodes = { 'promo-carousel': carousel, 'promo-status': status, 'promo-heading': heading };
    vm.runInNewContext(source, {
        document: {
            addEventListener: (_event, callback) => callback(),
            querySelector: selector => selector === '.promo-swiper' ? swiper : null,
            querySelectorAll: () => [],
            getElementById: id => nodes[id] || null,
            createElement: () => new Element()
        },
        window: { matchMedia: () => ({ matches: false }) },
        navigator: { userAgent: '' },
        URLSearchParams,
        fetch: async url => {
            urls.push(url);
            if (promotions instanceof Error) throw promotions;
            return { ok: true, json: async () => promotions };
        },
        console: { error: (...args) => errors.push(args) }
    });
    await new Promise(resolve => setImmediate(resolve));
    const labels = carousel.children.map(slide => slide.children[0].children[1].children[1].textContent);
    return { carousel, status, heading, swiper, errors, urls, labels };
}

const promotion = {
    merchantId: 1,
    merchantName: 'Ograda Urbana',
    name: 'The best',
    discountPercent: 10,
    scope: 'ITEM',
    targets: ['68'],
    targetNames: ['CARNITAS']
};

test('ITEM promotion renders product names, not IDs, and keeps its merchant link', async () => {
    const { carousel, status, swiper, labels, urls } = await render([promotion]);
    assert.deepEqual(labels, ['CARNITAS']);
    assert.deepEqual(urls, ['https://app.green-go.ro/api/promotions/active']);
    assert.equal(carousel.children[0].children[0].href, 'https://app.green-go.ro/merchant/menu?id=1');
    assert.equal(status.hidden, true);
    assert.equal(swiper.hidden, false);
});

test('multiple ITEM names and CATEGORY labels retain their order', async () => {
    const { labels } = await render([
        { ...promotion, targets: ['68', '69'], targetNames: ['CARNITAS', 'HOT BEEF'] },
        { ...promotion, scope: 'CATEGORY', targets: ['BURGERI', 'GYROS PITA'], targetNames: ['BURGERI', 'GYROS PITA'] }
    ]);
    assert.deepEqual(labels, ['CARNITAS, HOT BEEF', 'BURGERI, GYROS PITA']);
});

test('ALL promotions display all products', async () => {
    const { labels } = await render([{ ...promotion, scope: 'ALL', targets: [], targetNames: [] }]);
    assert.deepEqual(labels, ['Toate produsele']);
});

for (const targetNames of [undefined, []]) {
    test(`missing ITEM labels (${JSON.stringify(targetNames)}) show the promotion name, never IDs`, async () => {
        const { labels } = await render([{ ...promotion, targetNames }]);
        assert.deepEqual(labels, ['The best']);
    });
}

test('CATEGORY labels still work with the older backend response', async () => {
    const { labels } = await render([
        { ...promotion, scope: 'CATEGORY', targets: ['TACOS & ENCHILADA'], targetNames: undefined }
    ]);
    assert.deepEqual(labels, ['TACOS & ENCHILADA']);
});

test('product names are inserted as text, not HTML', async () => {
    const { labels } = await render([{ ...promotion, targetNames: ['<b>CARNITAS</b>'] }]);
    assert.deepEqual(labels, ['<b>CARNITAS</b>']);
});

for (const targetNames of ['68', [68], null]) {
    test(`invalid targetNames (${JSON.stringify(targetNames)}) shows the load error`, async () => {
        const { carousel, status, swiper, errors } = await render([{ ...promotion, targetNames }]);
        assert.equal(carousel.children.length, 0);
        assert.equal(swiper.hidden, true);
        assert.equal(status.hidden, false);
        assert.match(status.textContent, /Nu am putut/);
        assert.equal(errors.length, 1);
    });
}

test('no promotions shows the empty state', async () => {
    const { carousel, heading, status } = await render([]);
    assert.equal(carousel.children.length, 0);
    assert.equal(heading.hidden, true);
    assert.match(status.textContent, /Momentan nu sunt/);
});

test('request failure shows the load error', async () => {
    const { status, errors } = await render(new Error('Network unavailable'));
    assert.equal(status.hidden, false);
    assert.match(status.textContent, /Nu am putut/);
    assert.equal(errors.length, 1);
});
