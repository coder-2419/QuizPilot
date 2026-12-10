import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = process.env.QUIZPILOT_SCREENSHOT_DIR;

test.describe('QuizPilot end-to-end flows on local Cloudflare Worker', () => {
  test('navigates all pages without errors and completes bank -> scheduled quiz -> guest attempt -> analytics -> live DO session -> optional AI Studio', async ({
    browser,
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    // 1. Sign in as local Creator
    await page.goto('/login');
    await expect(page.getByText('Local Development Login')).toBeVisible();
    await page.getByRole('button', { name: /Quick Sign In/i }).click();
    await page.waitForURL('**/');
    await expect(page.getByRole('heading', { name: /Dashboard/i }).first()).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/01-dashboard.png`, fullPage: false });
    }

    // 2. Create a Question Bank and add a math-enabled MCQ question
    await page.goto('/banks');
    await expect(page.getByRole('heading', { name: 'Question Banks' })).toBeVisible();
    await page.getByRole('button', { name: /New Bank/i }).click();
    const bankTitle = `E2E Calculus ${Date.now()}`;
    await page.getByLabel(/Bank Title/i).fill(bankTitle);
    await page.getByRole('dialog').getByRole('button', { name: /^Create Bank$/i }).click();
    await expect(page.getByText(`Created bank "${bankTitle}"`)).toBeVisible();

    await page.getByRole('button', { name: /Add Question/i }).click();
    await page.getByPlaceholder(/Enter question text/i).fill('What is the derivative of $x^2$?');
    await page.getByPlaceholder('Option A text').fill('2x');
    await page.getByPlaceholder('Option B text').fill('x');
    await page.getByRole('button', { name: /^Create Question$/i }).click();
    await expect(page.getByText(/derivative of/i).first()).toBeVisible();
    // Verify KaTeX rendered math inside MathText
    await expect(page.locator('.katex').first()).toBeVisible();

    if (SCREENSHOT_DIR) {
      await expect(page.getByRole('dialog')).toBeHidden();
      await page.screenshot({ path: `${SCREENSHOT_DIR}/02-banks-math.png`, fullPage: false });
    }

    // 3. Verify Universal Importer & Optional AI Studio pages work cleanly (AI disabled state)
    await page.goto('/import');
    await expect(page.getByRole('heading', { name: /Universal Question Importer/i })).toBeVisible();

    await page.goto('/ai');
    await expect(page.getByRole('heading', { name: /AI Studio/i }).first()).toBeVisible();
    await expect(page.getByText(/AI is 100% Optional/i)).toBeVisible();
    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/03-ai-studio.png`, fullPage: false });
    }

    // 4. Create & Publish a Scheduled Exam via API inside creator browser session
    // and verify it renders in Quiz Builder UI + works for a Guest Participant in an isolated context
    const createdQuiz = await page.evaluate(async (bTitle) => {
      const banksRes = await fetch('/api/banks', { credentials: 'include' });
      const banksData = (await banksRes.json()) as {
        banks: Array<{ id: string; title: string }>;
      };
      const bank = banksData.banks.find((b) => b.title === bTitle)!;
      const qRes = await fetch(`/api/banks/${bank.id}/questions`, {
        credentials: 'include',
      });
      const qData = (await qRes.json()) as {
        items: Array<{ id: string; currentVersionId: string }>;
      };
      const createRes = await fetch('/api/quizzes', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'E2E Scheduled Calc Quiz',
          mode: 'scheduled',
          accessMode: 'open_guest',
          durationSec: 600,
          resultsReleaseMode: 'immediate',
        }),
      });
      if (!createRes.ok) throw new Error(`Create quiz failed: ${createRes.status}`);
      const { quiz } = (await createRes.json()) as {
        quiz: { id: string; joinCode: string };
      };
      const pubRes = await fetch(`/api/quizzes/${quiz.id}/publish`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionItems: [
            {
              questionId: qData.items[0]!.id,
              orderIndex: 0,
            },
          ],
        }),
      });
      if (!pubRes.ok) throw new Error(`Publish quiz failed: ${pubRes.status} ${await pubRes.text()}`);
      return quiz;
    }, bankTitle);

    await page.goto('/quizzes');
    await expect(page.getByText('E2E Scheduled Calc Quiz').first()).toBeVisible();

    // 5. Guest joins via /join in an isolated browser context, submits answer, and views deterministic score
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    guestPage.on('pageerror', (err) => errors.push(`guest pageerror: ${err.message}`));

    await guestPage.goto(`/join?code=${encodeURIComponent(createdQuiz.joinCode)}`);
    await guestPage.getByLabel(/Display Name/i).fill('Ada Lovelace');
    await guestPage.getByRole('button', { name: /Enter Quiz Session/i }).click();
    await guestPage.waitForURL(`**/attempt/${createdQuiz.id}`);

    const startBtn = guestPage.getByRole('button', {
      name: /Start Assessment|Resume Active Attempt/i,
    });
    await expect(startBtn).toBeVisible();
    await startBtn.click();

    await expect(guestPage.locator('.katex').first()).toBeVisible();
    await guestPage.getByRole('radio').filter({ hasText: '2x' }).first().click();
    await guestPage.getByRole('button', { name: /Finish & Submit/i }).click();
    await expect(guestPage.getByText(/1\s*\/\s*1|100%/i).first()).toBeVisible();
    await guestContext.close();

    // 6. Verify Live Quiz Durable Object WebSocket flow across Host & Guest contexts
    const liveQuiz = await page.evaluate(async (bTitle) => {
      const banksRes = await fetch('/api/banks', { credentials: 'include' });
      const banksData = (await banksRes.json()) as {
        banks: Array<{ id: string; title: string }>;
      };
      const bank = banksData.banks.find((b) => b.title === bTitle)!;
      const qRes = await fetch(`/api/banks/${bank.id}/questions`, {
        credentials: 'include',
      });
      const qData = (await qRes.json()) as {
        items: Array<{ id: string }>;
      };
      const createRes = await fetch('/api/quizzes', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'E2E Live Calc Showdown',
          mode: 'live',
          accessMode: 'open_guest',
          durationSec: 30,
          resultsReleaseMode: 'immediate',
        }),
      });
      if (!createRes.ok) throw new Error(`Create live quiz failed: ${createRes.status}`);
      const { quiz } = (await createRes.json()) as {
        quiz: { id: string; joinCode: string };
      };
      const pubRes = await fetch(`/api/quizzes/${quiz.id}/publish`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questionItems: [{ questionId: qData.items[0]!.id, orderIndex: 0 }],
        }),
      });
      if (!pubRes.ok) throw new Error(`Publish live quiz failed: ${pubRes.status} ${await pubRes.text()}`);
      return quiz;
    }, bankTitle);

    await page.goto(`/live?code=${encodeURIComponent(liveQuiz.joinCode)}`);
    await page.getByRole('button', { name: /Open Waiting Lobby/i }).click();
    await expect(page.getByRole('button', { name: /Start Live Quiz/i })).toBeVisible();

    const liveGuestContext = await browser.newContext();
    const liveGuestPage = await liveGuestContext.newPage();
    liveGuestPage.on('pageerror', (err) => errors.push(`live guest pageerror: ${err.message}`));

    await liveGuestPage.goto(`/join?code=${encodeURIComponent(liveQuiz.joinCode)}`);
    await liveGuestPage.getByLabel(/Display Name/i).fill('Live Euler');
    await liveGuestPage.getByRole('button', { name: /Enter Quiz Session/i }).click();
    await liveGuestPage.waitForURL(`**/live?code=${liveQuiz.joinCode}`);

    // Host sees participant in waiting room and starts quiz
    await expect(page.getByText('Live Euler').first()).toBeVisible();
    await page.getByRole('button', { name: /Start Live Quiz/i }).click();

    // Guest receives pushed question, submits answer, host reveals & ends
    await expect(liveGuestPage.getByText('2x').first()).toBeVisible();
    if (SCREENSHOT_DIR) {
      await liveGuestPage.screenshot({ path: `${SCREENSHOT_DIR}/03b-live-arena-tiles.png`, fullPage: false });
    }
    await liveGuestPage.locator('button').filter({ hasText: '2x' }).first().click();
    await liveGuestPage.getByRole('button', { name: /Lock In Answer/i }).click();
    await expect(liveGuestPage.getByText(/Answer locked/i).first()).toBeVisible();

    await page.getByRole('button', { name: /Reveal Answer/i }).click();
    await page
      .getByRole('button', { name: /Finish & Save Attempts|End Quiz Now/i })
      .first()
      .click();
    await expect(
      liveGuestPage.getByText(/Final Leaderboard|Quiz Ended|Final results/i).first()
    ).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/04-live-ended.png`, fullPage: false });
    }
    await liveGuestContext.close();

    // 7. Verify Creator Analytics displays completed attempts
    await page.goto('/analytics');
    await expect(page.getByRole('heading', { name: /Analytics/i }).first()).toBeVisible();
    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/05-analytics.png`, fullPage: false });
    }

    // 8. Quick mobile viewport smoke check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(hasOverflow).toBe(false);

    expect(errors).toEqual([]);
  });
});
