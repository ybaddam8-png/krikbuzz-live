// Opens a running server in a real browser, as a phone and as a laptop, and goes through every screen.
// Usage: npm run check:browser -- <url> [chromium | firefox | webkit]   (webkit is Safari's engine)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium, firefox, webkit, type Page } from 'playwright';

const [url = 'http://localhost:8080', engine = 'chromium'] = process.argv.slice(2);
// Playwright loses the page in WebKit 26.6 as soon as a service worker starts. The page itself goes on, so only this check does without one.
const serviceWorkers = engine === 'webkit' ? 'block' : 'allow';
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const SCREENS = [
  { name: 'phone', viewport: { width: 375, height: 740 }, colorScheme: 'light' },
  { name: 'laptop', viewport: { width: 1280, height: 720 }, colorScheme: 'dark' },
] as const;

const BROKEN = 'This part of the page has stopped working'; // what web/src/Guard.tsx shows

/** No sideways scrolling, nothing broken, and no accessibility violations that axe can find. */
async function checkScreen(page: Page, what: string) {
  const overflow = await page.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth');
  if (overflow > 0) problems.push(`${what}: scrolls sideways by ${overflow} px`);
  if (await page.getByText(BROKEN).count()) problems.push(`${what}: ${BROKEN}`);
  await page.evaluate(AXE); // run this way, the page's security policy stays on for everything else
  const found = await page.evaluate<string[]>(
    `axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
       .then((r) => r.violations.map((v) => v.id + ' on ' + v.nodes.map((n) => n.target).join(', ')))`);
  problems.push(...found.map((violation) => `${what}: ${violation}`));
  console.log(`checked ${what}`);
}

const tab = (page: Page, name: string) => page.locator('nav').getByRole('button', { name, exact: true }).click();

/** Back from any tab returns to Live, and Back from Live leaves. A tab survives a refresh and can be shared as a link. */
async function checkBack(page: Page, what: string) {
  const isOn = (name: string) => page.locator('nav').getByRole('button', { name, exact: true }).and(page.locator('[aria-current="page"]')).waitFor({ timeout: 5000 });
  await page.goto('about:blank');
  await page.goto(url);
  await tab(page, 'Ask');
  await tab(page, 'Scorecard');
  await page.reload();
  await isOn('Scorecard');
  await page.goBack();
  await isOn('Live');
  await page.goForward();
  await isOn('Scorecard');
  await tab(page, 'Live');
  await isOn('Live');
  // The tab changes at once and the address a moment later, up to 27 ms in Safari's engine. No finger is that fast.
  await page.waitForURL((address) => !address.hash);
  await page.goBack();
  if (page.url() !== 'about:blank') problems.push(`${what}: Back from Live does not leave, it goes to ${page.url()}`);
  await page.goto(`${url}/#scorecard`);
  await isOn('Scorecard');
  await page.goto(`${url}/?a=1#nothing`);
  await isOn('Live');
  console.log(`checked ${what}`);
}

const problems: string[] = [];
const browser = await [chromium, firefox, webkit].find((type) => type.name() === engine)!.launch();
try {
  for (const { name, viewport, colorScheme } of SCREENS) {
    // No motion, so the scan never measures the colours of a ball that is still fading in
    const page = await (await browser.newContext({ viewport, colorScheme, serviceWorkers, reducedMotion: 'reduce' })).newPage();
    page.setDefaultTimeout(30_000);
    page.on('pageerror', (err) => problems.push(`${name}: ${err.message}`));
    page.on('console', (m) => { if (m.text().includes('Content Security Policy')) problems.push(`${name}: ${m.text()}`); });

    await page.goto(url);
    await page.locator('.ball').first().waitFor(); // the first ball of the feed
    await checkScreen(page, `${name} Live`);

    // On a phone, rewind and Test reconnect are behind one line, and the balls must start on the first screen.
    const tools = page.getByText('Rewind or test reconnect');
    if (await tools.isVisible()) {
      // Found and measured in one step, or a ball that arrives in between pushes the one being measured down.
      const top = await page.evaluate<number>('document.querySelector(".feed li").getBoundingClientRect().y');
      if (top > viewport.height - 130) problems.push(`${name}: the feed starts ${Math.round(top)} px down, below the first screen`);
      await tools.click();
    }
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Back one ball' }).click();
    await checkScreen(page, `${name} Rewound`);
    await page.getByRole('button', { name: 'Back to live' }).click();

    await page.getByRole('button', { name: 'Test reconnect' }).click();
    await page.getByText(/Disconnected on purpose/).waitFor();
    // A computer corrects its clock now and then. Seen in Firefox: the timer then rang a moment early, and the page stayed cut off.
    await page.evaluate('{ const now = Date.now; Date.now = () => now() - 50; }');
    await page.getByText(/missed balls arrived .*none missing or repeated/).waitFor();
    await checkScreen(page, `${name} Reconnected`);

    // On a laptop the ranges are beside the balls, and one tapped before the login goes in with it.
    const isLaptop = viewport.width >= 1000;
    const range = page.locator('.buckets button').nth(1);
    if (isLaptop) await range.click();
    else await tab(page, 'Play');
    await page.getByRole('button', { name: 'Try as a demo fan' }).click();
    if (!isLaptop) await range.click();
    // The list keeps a saved guess; the "Your guess is in" line goes as soon as that over starts.
    await page.locator('.guesses li').or(page.getByText(/already started|Too late/)).first().waitFor();
    await checkScreen(page, `${name} Play`);

    // On a laptop the chat sits beside the balls on Live. A phone gives it a tab.
    await tab(page, isLaptop ? 'Live' : 'Chat');
    const message = `Go team! (${name} check ${Date.now() % 10_000})`;
    await page.getByLabel('Your message').fill(message);
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('log').getByText(message).waitFor();
    await checkScreen(page, `${name} Chat`);

    await tab(page, 'Ask');
    await page.getByRole('button', { name: 'What is the score?' }).click();
    await page.getByText(/ are \d+\/\d+ after /).waitFor();
    await checkScreen(page, `${name} Ask`);

    await tab(page, 'Scorecard');
    await page.locator('main table').first().waitFor();
    await checkScreen(page, `${name} Scorecard`);
    for (const view of ['Overs', 'Graphs']) {
      await page.getByRole('group', { name: 'Scorecard view' }).getByRole('button', { name: view }).click();
      await checkScreen(page, `${name} ${view}`);
    }
    await checkBack(page, `${name} Back button`);
  }

  // Some office and college networks block WebSockets. The score must still load and move.
  const blocked = await browser.newContext({ viewport: SCREENS[0].viewport, serviceWorkers, reducedMotion: 'reduce' });
  await blocked.routeWebSocket(/\/ws/, (ws) => void ws.close());
  const page = await blocked.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (err) => problems.push(`blocked: ${err.message}`));
  await page.goto(url);
  await page.locator('.ball').first().waitFor({ timeout: 8000 });
  const overs = page.locator('.total .overs').first();
  await overs.filter({ hasNotText: (await overs.textContent())! }).waitFor({ timeout: 12_000 });
  await page.getByText(/blocks the live connection/).waitFor();
  await checkScreen(page, 'phone with the live connection blocked');

  // A fault in one panel must leave the rest standing. Here the server says something the page does not expect,
  // on a phone whose owner has blocked all site data.
  const faulty = await (await browser.newContext({ viewport: SCREENS[0].viewport, serviceWorkers: 'block' })).newPage();
  faulty.setDefaultTimeout(30_000);
  await faulty.addInitScript("Object.defineProperty(window, 'localStorage', { get() { throw new Error('refused'); } })");
  await faulty.route(/predictions\/split/, (route) => route.fulfill({ json: { split: {} } }));
  await faulty.goto(url);
  await tab(faulty, 'Play');
  await faulty.getByText(BROKEN).waitFor();
  await faulty.locator('.total').waitFor(); // the score is still there
  await tab(faulty, 'Live');
  await faulty.locator('.ball').first().waitFor();
  console.log('checked phone with a broken panel and no storage');
} catch (err) {
  problems.push((err as Error).message);
} finally {
  await browser.close();
}

for (const p of problems) console.error(`PROBLEM: ${p}`);
console.log(problems.length ? 'FAILED' : `PASSED in ${engine}: every screen works on a phone and a laptop`);
process.exit(problems.length ? 1 : 0);
