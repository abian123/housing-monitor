const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');
const nodemailer = require('nodemailer');
const fs = require('fs');

const FORM_URL = 'https://airtable.com/appsseXTOVx59HC0W/pagcVengefPFQvMZC/form';
const DATA_FILE = 'airtable-data.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function sendEmail(subject, text) {
  const { EMAIL_SERVICE, EMAIL_USER, EMAIL_PASSWORD, EMAIL_RECIPIENT } = process.env;
  const transporter = nodemailer.createTransport({
    service: EMAIL_SERVICE || 'gmail',
    auth: { user: EMAIL_USER, pass: EMAIL_PASSWORD },
  });
  await transporter.sendMail({ from: EMAIL_USER, to: EMAIL_RECIPIENT, subject, text });
}

// Opens "Add unit" and returns {recordId: name} from Airtable's own response
async function fetchUnits() {
  const browser = await puppeteer.launch({
    args: chromium.args, executablePath: await chromium.executablePath, headless: chromium.headless,
  });
  try {
    const page = await browser.newPage();
    await page.goto(FORM_URL, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(3000);
    const response = page.waitForResponse(
      r => r.url().includes('/listRowsMatchingNameAndFilters') && r.status() === 200, { timeout: 30000 });
    response.catch(() => {});
    const clicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button, [role="button"]')].find(e => e.textContent.includes('Add unit'));
      if (b) b.click();
      return !!b;
    });
    if (!clicked) throw new Error('"Add unit" button not found');
    const body = await (await response).json();

    const units = {};
    (function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (typeof node.id === 'string' && node.id.startsWith('rec') && node.cellValuesByColumnId) {
        const name = Object.values(node.cellValuesByColumnId).find(v => typeof v === 'string');
        units[node.id] = (name || node.id).replace(/[\s-]+$/, '');
      }
      Object.values(node).forEach(walk);
    })(body);
    if (!Object.keys(units).length) throw new Error('No units found in Airtable response');
    console.log('Response keys:', JSON.stringify(Object.keys(body.data || body)));
    return units;
  } finally {
    await browser.close();
  }
}

(async () => {
  let state = {};
  try { state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) {}
  const save = s => fs.writeFileSync(DATA_FILE, JSON.stringify(s, null, 2) + '\n');

  try {
    const units = await fetchUnits();
    const seen = state.units;
    const added = seen ? Object.keys(units).filter(id => !seen[id]) : [];
    console.log(`${Object.keys(units).length} units, ${seen ? added.length + ' new' : 'saving first baseline'}`);
    if (added.length) {
      await sendEmail(`${added.length} new unit(s) on Airtable`,
        added.map(id => units[id]).join('\n') + '\n\n' + FORM_URL);
    }
    // Saved only after the email succeeds, so a failed send is retried next run
    save({ units });
  } catch (error) {
    console.error(error);
    // Email once per outage, not on every run
    if (!state.failing) {
      try {
        await sendEmail('Airtable monitor is failing', String(error.message));
        save({ ...state, failing: true });
      } catch (e) {
        console.error('Could not send failure email:', e.message);
      }
    }
    process.exitCode = 1;
  }
})();
