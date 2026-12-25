import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.CLASSROOM_BROWSER_ORIGIN ?? 'http://127.0.0.1:18140').origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const screenshotDirectory = process.argv[2];
if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });

try {
  for (const [label, width, height] of [['mobile', 390, 844], ['desktop', 1440, 1000]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(10_000);

      const homepage = await page.goto(origin, { waitUntil: 'load' });
      assert.equal(homepage.status(), 200);
      const mainHeading = page.getByRole('heading', { level: 1 });
      await mainHeading.waitFor();
      assert.match(await mainHeading.textContent(), /Your classroom/);
      assert.equal(await mainHeading.count(), 1);
      const signInLink = page.getByRole('link', { name: /Log in to my courses/ });
      await signInLink.focus();
      assert.equal(await signInLink.evaluate(link => link === document.activeElement), true);
      if (screenshotDirectory) await page.screenshot({ path: join(screenshotDirectory, label + '-home.png') });
      await signInLink.press('Enter');
      await page.waitForURL(origin + '/sign-in');

      const heading = page.getByRole('heading', { name: 'Sign in', exact: true });
      await heading.waitFor();
      const email = page.getByLabel('Email', { exact: true });
      const password = page.getByLabel('Password', { exact: true });
      assert.equal(await email.getAttribute('autocomplete'), 'username');
      assert.equal(await password.getAttribute('autocomplete'), 'current-password');
      await email.focus();
      await page.keyboard.press('Tab');
      assert.equal(await password.evaluate(input => input === document.activeElement), true);
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      if (screenshotDirectory) await page.screenshot({ path: join(screenshotDirectory, label + '-sign-in.png') });
      console.log(label + ': homepage headings, keyboard sign-in route, label association, focus sequence and layout passed');
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
