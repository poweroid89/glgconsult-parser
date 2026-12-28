import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { JSDOM } from 'jsdom';

export async function parseOCBC() {
    const browser = await puppeteer.launch({
        args: [
            ...(chromium.args || []),
            '--disable-blink-features=AutomationControlled', // Відключаємо автоматизацію
            '--disable-dev-shm-usage', // Уникаємо проблем із пам’яттю в Docker
            '--no-sandbox', // Для сумісності з серверним середовищем
            '--disable-setuid-sandbox',
            '--disable-web-security', // Вимикаємо CORS для тестування
            '--disable-features=site-per-process', // Уникаємо ізоляції сайтів
            '--enable-features=NetworkService,NetworkServiceInProcess', // Увімкнення мережевих функцій
            '--window-size=1920,1080', // Реалістичний розмір вікна
        ],
        executablePath: await chromium.executablePath(),
        headless: true,
        defaultViewport: { width: 1920, height: 1080 },
    });

    try {
        const page = await browser.newPage();
        await page.setUserAgent( 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' );
        await page.setExtraHTTPHeaders({
            'Referer': 'https://www.google.com/',
            'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
            'Connection': 'keep-alive',
            'Cache-Control': 'no-cache',
            'Upgrade-Insecure-Requests': '1',
        });
        await page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => false });
        });

        const response = await page.goto('https://www.ocbc.id/en/kurs', {
            waitUntil: 'domcontentloaded',
        });

        await page.waitForSelector('div[x-data="widgetKursList"][data-array], .on-table-kurs tbody tr', {
            timeout: 15000,
        }).catch(() => null);

        const html = await page.content();
        const dom = new JSDOM(html);
        const document = dom.window.document;

        const exchangeRates: Record<string, { buy: number; sell: number }> = {};

        // 1. Primary: server-rendered JSON inside widgetKursList[data-array]
        const dataArrayAttr = document
            .querySelector('div[x-data="widgetKursList"][data-array]')
            ?.getAttribute('data-array');

        if (dataArrayAttr) {
            try {
                const items = JSON.parse(dataArrayAttr) as Array<{
                    CurrencyCode?: string;
                    BNBuyingRate?: number;
                    BNSellingRate?: number;
                }>;
                for (const item of items) {
                    const currency = item.CurrencyCode?.trim();
                    const buy = Number(item.BNBuyingRate);
                    const sell = Number(item.BNSellingRate);
                    if (
                        currency &&
                        currency !== 'IDR' &&
                        Number.isFinite(buy) &&
                        Number.isFinite(sell) &&
                        buy > 0 &&
                        sell > 0
                    ) {
                        exchangeRates[currency] = { buy, sell };
                    }
                }
            } catch {
                // Fallback to DOM table parsing below
            }
        }

        // 2. Fallback: rendered HTML table
        if (Object.keys(exchangeRates).length === 0) {
            const tableBody = document.querySelector('.on-table-kurs tbody');
            if (tableBody) {
                tableBody.querySelectorAll('tr').forEach((row) => {
                    const cells = row.querySelectorAll('td');
                    const currency = cells[0]?.textContent?.trim();
                    if (currency && currency !== 'IDR') {
                        const buy  = parseNumberSafe(cells[1]?.textContent ?? '0');
                        const sell = parseNumberSafe(cells[2]?.textContent ?? '0');
                        exchangeRates[currency] = { buy, sell };
                    }
                });
            }
        }

        // 3. Diagnostic error if nothing was extracted
        if (Object.keys(exchangeRates).length === 0) {
            const status = response?.status() ?? 'unknown';
            const finalUrl = page.url();
            const title = document.title?.trim() ?? '';
            const snippet = (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
            throw new Error(`OCBC rates empty (status=${status}, url=${finalUrl}, title="${title}", snippet="${snippet}")`);
        }

        return { bank: "ocbc.id", rates: exchangeRates };
    } finally {
        await browser.close();
    }
}

function parseNumberSafe(value: unknown): number {
    if (typeof value !== 'string') return 0;

    let v = value.trim();

    if (v.includes('.') && v.includes(',')) {
        v = v.replace(/\./g, '').replace(',', '.');
    }
    else if (v.includes(',')) {
        v = v.replace(',', '.');
    }
    else if (v.includes('.')) {
        v = v.replace(/\./g, '');
    }

    const num = Number(v);
    return isNaN(num) ? 0 : num;
}