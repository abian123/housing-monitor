const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const fs = require('fs');
const URL_ = 'https://airtable.com/appsseXTOVx59HC0W/pagcVengefPFQvMZC/form';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = { responses: [], options: [], error: null };
let clicked = false;

function records(node, found = []) {
  if (node && typeof node === 'object') {
    if (typeof node.id === 'string' && node.id.startsWith('rec')) found.push(node);
    Object.values(node).forEach(v => records(v, found));
  }
  return found;
}

(async () => {
  const browser = await puppeteer.launch({
    args: chromium.args, executablePath: await chromium.executablePath, headless: chromium.headless,
  });
  try {
    const page = await browser.newPage();
    page.on('response', async res => {
      if (!clicked || !['xhr', 'fetch'].includes(res.request().resourceType())) return;
      try {
        const u = new URL(res.url());
        const entry = { host: u.host, path: u.pathname, status: res.status(), type: res.headers()['content-type'] };
        out.responses.push(entry);
        const found = records(JSON.parse(await res.text()));
        entry.count = found.length;
        entry.sample = found.slice(0, 3);
      } catch (e) {}
    });
    await page.goto(URL_, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(5000);
    clicked = true;
    const ok = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button, [role="button"]')].find(e => e.textContent.includes('Add unit'));
      if (b) b.click();
      return !!b;
    });
    if (!ok) throw new Error('Add unit button not found');
    await sleep(8000);
    out.options = await page.$$eval('[role="option"]', els => els.map(e => e.textContent.trim()));
  } catch (e) {
    out.error = e.message;
  } finally {
    await browser.close();
    fs.writeFileSync('probe.json', JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
  }
})();
