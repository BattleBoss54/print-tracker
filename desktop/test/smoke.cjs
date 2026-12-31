/* smoke.cjs: opens the program, makes a product with an STL file and checks
   that everything is really saved and drawn. Run with "npm test". */
'use strict';
const { _electron } = require('playwright-core');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'print-tracker-test-'));
const library = path.join(temp, 'My Library');
fs.mkdirSync(library);

/* A pyramid as a small text STL. */
const corners = [[0, 0, 0], [40, 0, 0], [40, 30, 0], [0, 30, 0], [20, 15, 25]];
const faces = [[0, 2, 1], [0, 3, 2], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]];
const stl = 'solid p\n' + faces.map(f => 'facet normal 0 0 0\nouter loop\n' + f.map(i => 'vertex ' + corners[i].join(' ')).join('\n') + '\nendloop\nendfacet').join('\n') + '\nendsolid p\n';
fs.writeFileSync(path.join(temp, 'pyramid.stl'), stl);

let page;
const said = []; // everything the program wrote to its console
(async () => {
  const app = await _electron.launch({
    args: [path.join(__dirname, '..'), '--user-data-dir=' + path.join(temp, 'data'), '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  });
  page = await app.firstWindow();
  page.on('console', m => said.push(`${m.type()}: ${m.text()}`));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, library);
  await page.click('[data-act=choose]');
  await page.click('[data-act=new]');
  await page.fill('[name=name]', 'Test: pyramid?');
  await page.setInputFiles('#modelInput', path.join(temp, 'pyramid.stl'));
  await page.click('[data-pick]');
  await page.keyboard.type('10101 refill');
  await page.keyboard.press('Enter');
  await page.keyboard.type('100');
  await page.click('#productForm [type=submit]');
  await page.waitForSelector('#viewer canvas');
  await page.waitForFunction(() => document.querySelector('#modelSize').textContent.startsWith('40 × 30 × 25'));
  await page.click('.brush');
  await page.click('.part-list button');
  for (let i = 0; i < 5; i++) await page.click('#live .plus');
  await page.waitForFunction(() => !Library.hasUnsaved());

  const folder = path.join(library, 'Test pyramid');
  const saved = JSON.parse(fs.readFileSync(path.join(folder, 'product.json'), 'utf8'));
  assert.equal(saved.history.length, 5);
  assert.equal(saved.filaments[0].filamentId, 'bambu-10101-refill');
  assert.deepEqual(saved.partColors, [{ file: 'pyramid.stl', part: 'all', line: saved.filaments[0].id }]);
  assert.ok(fs.statSync(path.join(folder, 'thumbnail.png')).size > 1000, 'thumbnail');
  assert.match(await page.innerText('#live'), /\$1\.90/);
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), 'window is visible');
  // The welcome guide of a new Library saw what was done so far.
  await page.click('[data-nav=list]');
  await page.waitForSelector('.guide-steps .done');
  // Two rolls and an opened one, then one more item of 100 g.
  await page.click('[data-nav=filaments]');
  await page.click('.empty [data-act=countRolls]');
  await page.fill('dialog [name=f0]', '2');
  await page.fill('dialog [name=o0]', '340');
  await page.click('dialog .primary');
  assert.match(await page.innerText('.roll'), /2 full rolls \+ 340 g/);
  await page.evaluate(() => Library.addDone(Library.products[0], 1));
  await page.waitForFunction(() => !Library.hasUnsaved());
  await page.click('[data-nav=list]');
  await page.click('[data-nav=filaments]');
  assert.match(await page.innerText('.roll'), /2 full rolls \+ 240 g/);
  // A fair today: it is chosen by itself on the Sell screen.
  await page.click('[data-nav=fairs]');
  await page.click('[data-act=newFair]');
  await page.fill('dialog [name=name]', 'Test fair');
  await page.fill('dialog [name=boothFee]', '20');
  await page.click('dialog .primary');
  await page.click('[data-act=choosePack]');
  await page.click('[data-fill=onHand]');
  await page.click('dialog .primary');
  await page.waitForSelector('[data-pack-qty]');
  // Sell two of the five.
  await page.click('[data-nav=sell]');
  assert.match(await page.innerText('.sell-card'), /6 left here/);
  await page.click('[data-act=sellAdd]');
  await page.click('[data-act=cartMore]');
  await page.fill('[data-cart-price]', '7.50');
  await page.click('[data-act=recordSale]');
  await page.waitForFunction(() => !Library.hasUnsaved());
  const [sold] = JSON.parse(fs.readFileSync(path.join(folder, 'product.json'), 'utf8')).sales;
  assert.equal(sold.qty * sold.price, 15);
  await page.click('[data-nav=sales]');
  assert.match(await page.innerText('.tiles'), /\$15\.00/);
  assert.match(await page.innerText('.tiles'), /after \$20\.00 for fairs/);
  await page.click('[data-nav=list]');
  assert.match(await page.innerText('.stock-line'), /4 in stock, 2 sold/);
  await page.click('.card-link');

  await page.click('[data-act=delete]');
  await page.click('dialog .danger');
  await page.waitForSelector('.empty');
  assert.ok(!fs.existsSync(folder), 'deleted');
  assert.deepEqual(errors, []);
  await app.close();
  console.log('Everything works on ' + process.platform);
})().catch(async error => {
  console.error(error);
  console.error('Console:\n' + said.join('\n'));
  console.error('On screen:\n' + await page?.innerText('body').catch(String));
  process.exit(1);
});
